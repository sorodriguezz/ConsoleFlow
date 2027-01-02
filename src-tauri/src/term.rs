//! One pseudo-terminal per session, and the way its bytes reach the window.
//!
//! ```text
//! pty ──read──▶ pending (≤ 1 MiB) ──▶ channel (≤ 1 MiB unacknowledged) ──▶ xterm ──ack──┐
//!                    ▲                         ▲                                         │
//!                    └── the reader waits      └── the sender waits ◀────────────────────┘
//! ```
//!
//! Nothing is dropped and nothing grows: when the emulator falls behind, the reader stops reading and the
//! program's own writes block, as they do on any terminal. Input, resizing and closing never go through
//! that queue, so they answer during a flood. Bytes travel raw; the emulator is the only one that
//! decodes them.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::procs;

const MAX_PENDING: usize = 1024 * 1024;
const MAX_UNACKED: usize = 1024 * 1024;
/// One message: large enough for throughput, small enough for the emulator to parse within a frame.
const MAX_BATCH: usize = 128 * 1024;
/// Output that follows other output waits this long for company. The first byte after a pause never waits.
const GATHER: Duration = Duration::from_millis(6);
/// After the program ends, how long the terminal may stay silent before it is called closed.
const DRAIN: Duration = Duration::from_millis(400);

/// Set only by this app for a shell it opens; never handed on from the one it was started from.
const OWN_VARS: &[&str] = &[
    "TERM_PROGRAM",
    "TERM_PROGRAM_VERSION",
    "TERM_SESSION_ID",
    "CONSOLEFLOW_SESSION",
    crate::secret_run::WHERE_VAR,
    BATCH_LINE,
    crate::paths::PROFILE_VAR,
];

/// Where cmd.exe finds the line it has to run.
const BATCH_LINE: &str = "CONSOLEFLOW_LINE";

/// A `.cmd`, which is what npm leaves for each program on Windows, is run by cmd.exe, and cmd.exe does not read
/// quotes as programs do: a path with a space is cut, and an `&` in a message would start another command. This is
/// the line with everything between quotes and the inner ones doubled, which both read alike. It travels in a
/// variable because what comes out of one is not expanded again, so a `%` stays a `%`.
fn batch_line(program: &str, args: &[String]) -> Option<String> {
    let kind = program.rsplit_once('.')?.1;
    if !kind.eq_ignore_ascii_case("cmd") && !kind.eq_ignore_ascii_case("bat") {
        return None;
    }
    let mut line = format!("\"{program}\"");
    for arg in args {
        line.push_str(" \"");
        let mut slashes = 0;
        // For cmd.exe the line ends at a line break, whatever is around it.
        for c in arg.replace("\r\n", " ").replace(['\r', '\n'], " ").chars() {
            if c == '"' {
                line.extend(std::iter::repeat_n('\\', slashes));
                line.push('"');
            }
            slashes = if c == '\\' { slashes + 1 } else { 0 };
            line.push(c);
        }
        line.extend(std::iter::repeat_n('\\', slashes));
        line.push('"');
    }
    Some(line)
}

#[derive(Default)]
struct FlowState {
    pending: Vec<u8>,
    unacked: usize,
    read: u64,
    /// No more will be read.
    closed: bool,
    /// The session was closed from this side: whoever waits must leave.
    gone: bool,
}

#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

impl Flow {
    fn lock(&self) -> MutexGuard<'_, FlowState> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
    fn wait<'a>(&self, state: MutexGuard<'a, FlowState>) -> MutexGuard<'a, FlowState> {
        self.changed.wait(state).unwrap_or_else(|poisoned| poisoned.into_inner())
    }
    fn update(&self, change: impl FnOnce(&mut FlowState)) {
        change(&mut self.lock());
        self.changed.notify_all();
    }
}

struct Session {
    input: mpsc::Sender<(Vec<u8>, Option<tokio::sync::OwnedSemaphorePermit>)>,
    closed: tokio_util::sync::CancellationToken,
    remote_budget: std::sync::OnceLock<Arc<tokio::sync::Semaphore>>,
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
    flow: Arc<Flow>,
    ended: Arc<AtomicBool>,
    /// Runs when the session is over, whichever way: the agent bridge forgets it here.
    on_end: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

#[derive(Default)]
pub struct Terminals {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    bytes: AtomicU64,
}

/// What to run. Arguments stay apart all the way down: nothing here is ever a command line.
#[derive(Debug, Clone, Default)]
pub struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: Vec<(String, String)>,
    pub wait_for_jobs: bool,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Exit {
    /// `None` when the system did not say.
    exit_code: Option<u32>,
    signal: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Foreground {
    pub name: String,
    /// The shell itself: it is at its prompt, or running something of its own.
    pub is_shell: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub id: String,
    pub pid: Option<u32>,
    pub pending: usize,
    pub unacked: usize,
    pub read: u64,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(2, 2000), rows: rows.clamp(1, 1000), pixel_width: 0, pixel_height: 0 }
}

impl Terminals {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Arc<Session>>> {
        self.sessions.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn get(&self, id: &str) -> Result<Arc<Session>, String> {
        self.sessions().get(id).cloned().ok_or_else(|| "that terminal is closed".to_string())
    }

    pub fn open(
        self: &Arc<Self>,
        id: String,
        launch: Launch,
        output: Channel<InvokeResponseBody>,
        on_end: Option<Box<dyn FnOnce() + Send>>,
    ) -> Result<Option<u32>, String> {
        let pair = native_pty_system().openpty(size(launch.cols, launch.rows)).map_err(|e| e.to_string())?;
        let batch = if cfg!(windows) { batch_line(&launch.program, &launch.args) } else { None };
        let mut command = if batch.is_some() {
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let mut command = CommandBuilder::new(format!(r"{root}\System32\cmd.exe"));
            command.args(["/d", "/v:off", "/c", &format!("%{BATCH_LINE}%")]);
            command
        } else {
            let mut command = CommandBuilder::new(&launch.program);
            command.args(&launch.args);
            command
        };
        command.cwd(&launch.cwd);
        for key in OWN_VARS.iter().chain(crate::shell_integration::INTERNAL_VARS) {
            command.env_remove(key);
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "ConsoleFlow");
        command.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
        command.env("CONSOLEFLOW_SESSION", &id);
        if let Some(locale) = crate::shells::locale() {
            command.env("LANG", locale);
        }
        for (key, value) in &launch.env {
            command.env(key, value);
        }
        if let Some(line) = batch {
            command.env(BATCH_LINE, line);
        }
        let mut child = pair.slave.spawn_command(command).map_err(|e| format!("{}: {e}", launch.program))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let pid = child.process_id();
        let flow = Arc::new(Flow::default());
        let (input, typed) = mpsc::channel::<(Vec<u8>, Option<tokio::sync::OwnedSemaphorePermit>)>();
        let session = Arc::new(Session {
            input,
            closed: Default::default(),
            remote_budget: Default::default(),
            master: Arc::new(Mutex::new(Some(pair.master))),
            killer: Mutex::new(child.clone_killer()),
            pid,
            flow: flow.clone(),
            ended: Arc::default(),
            on_end: Mutex::new(on_end),
        });
        if let Some(old) = self.sessions().insert(id.clone(), session.clone()) {
            old.closed.cancel();
        }

        // A program that does not read its input blocks this thread and nobody else.
        std::thread::spawn(move || {
            while let Ok((data, _permit)) = typed.recv() {
                if writer.write_all(&data).and_then(|()| writer.flush()).is_err() {
                    break;
                }
            }
        });

        let reading = flow.clone();
        std::thread::spawn(move || {
            let mut buffer = vec![0u8; 64 * 1024];
            loop {
                let count = match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => count,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                };
                let mut state = reading.lock();
                while state.pending.len() >= MAX_PENDING && !state.gone {
                    state = reading.wait(state);
                }
                if state.gone {
                    break;
                }
                state.pending.extend_from_slice(&buffer[..count]);
                state.read += count as u64;
                drop(state);
                reading.changed.notify_all();
            }
            reading.update(|state| state.closed = true);
        });

        // Local sessions can still have work in their process tree once the main program exits.
        let (waiting, ended, master) = (flow.clone(), session.ended.clone(), session.master.clone());
        let (told, status) = mpsc::channel();
        let wait_for_jobs = launch.wait_for_jobs;
        std::thread::spawn(move || {
            let status = child.wait().ok();
            ended.store(true, Ordering::SeqCst);
            if let Some(pid) = pid.filter(|_| wait_for_jobs) {
                while !waiting.lock().gone {
                    let table = procs::Table::read();
                    if !table.tree(pid).into_iter().any(|job| job.pid != pid && table.alive(job)) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
            }
            let _ = told.send(status);
            // On Windows this is what ends the output; on Unix it only lets go of this side.
            drop(master.lock().unwrap_or_else(|p| p.into_inner()).take());
            let mut seen = u64::MAX;
            loop {
                let state = waiting.lock();
                if state.closed || state.gone {
                    return;
                }
                let stalled = state.pending.len() >= MAX_PENDING;
                if state.read == seen && !stalled {
                    break;
                }
                seen = state.read;
                drop(state);
                std::thread::sleep(DRAIN);
            }
            waiting.update(|state| state.closed = true);
        });

        let all = self.clone();
        std::thread::spawn(move || {
            let mut last = Instant::now() - GATHER;
            loop {
                let mut state = flow.lock();
                while !state.gone && (state.unacked >= MAX_UNACKED || (state.pending.is_empty() && !state.closed)) {
                    state = flow.wait(state);
                }
                if state.gone || (state.pending.is_empty() && state.closed) {
                    break;
                }
                let since = last.elapsed();
                if since < GATHER && state.pending.len() < MAX_BATCH && !state.closed {
                    drop(state);
                    std::thread::sleep(GATHER - since);
                    state = flow.lock();
                }
                let batch = if state.pending.len() <= MAX_BATCH {
                    std::mem::take(&mut state.pending)
                } else {
                    let rest = state.pending.split_off(MAX_BATCH);
                    std::mem::replace(&mut state.pending, rest)
                };
                state.unacked += batch.len();
                drop(state);
                flow.changed.notify_all();
                all.bytes.fetch_add(batch.len() as u64, Ordering::Relaxed);
                last = Instant::now();
                if output.send(InvokeResponseBody::Raw(batch)).is_err() {
                    break;
                }
            }
            // The last word, after every byte: how it ended.
            let status = if wait_for_jobs && !flow.lock().gone {
                status.recv().ok().flatten()
            } else {
                status.recv_timeout(Duration::from_secs(2)).ok().flatten()
            };
            let exit = Exit {
                exit_code: status.as_ref().map(|s| s.exit_code()),
                signal: status.as_ref().and_then(|s| s.signal().map(str::to_string)),
            };
            let _ = output.send(InvokeResponseBody::Json(serde_json::to_string(&exit).unwrap_or_default()));
            let mut sessions = all.sessions();
            if sessions.get(&id).is_some_and(|current| Arc::ptr_eq(current, &session)) {
                sessions.remove(&id);
            }
            drop(sessions);
            finish(&session);
        });
        Ok(pid)
    }

    /// A grant is for this process, never the next terminal to reuse its pane ID.
    pub fn share(&self, choice: consoleflow_remote::Choice) -> Result<consoleflow_remote::Share, String> {
        let session = self.get(&choice.id)?;
        let closed = session.closed.clone();
        let weak = Arc::downgrade(&session);
        Ok(consoleflow_remote::Share {
            choice,
            closed,
            input: Box::new(move |data| {
                let Some(session) = weak.upgrade() else { return false };
                if session.closed.is_cancelled() || session.ended.load(Ordering::Acquire) || data.len() > 65536 {
                    return false;
                }
                let budget = session.remote_budget.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(256 * 1024)));
                let Ok(permit) = budget.clone().try_acquire_many_owned(data.len() as u32 + 64) else { return false };
                session.input.send((data.to_vec(), Some(permit))).is_ok()
            }),
        })
    }

    pub fn write(&self, id: &str, data: Vec<u8>) -> Result<(), String> {
        self.get(id)?.input.send((data, None)).map_err(|_| "that terminal no longer reads".to_string())
    }

    /// The emulator has parsed this many bytes.
    pub fn ack(&self, id: &str, bytes: usize) {
        if let Ok(session) = self.get(id) {
            session.flow.update(|state| state.unacked = state.unacked.saturating_sub(bytes));
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = self.get(id)?;
        let master = session.master.lock().unwrap_or_else(|p| p.into_inner());
        master.as_ref().map_or(Ok(()), |master| master.resize(size(cols, rows)).map_err(|e| e.to_string()))
    }

    /// Ends the session and everything it started. Takes a moment: never on the window's thread.
    pub fn close(&self, id: &str) {
        let session = self.sessions().remove(id);
        if let Some(session) = session {
            end(&session);
        }
    }

    pub fn close_all(&self) {
        let sessions: Vec<_> = self.sessions().drain().map(|(_, session)| session).collect();
        std::thread::scope(|scope| {
            for session in &sessions {
                scope.spawn(|| end(session));
            }
        });
    }

    pub fn foreground(&self, id: &str) -> Option<Foreground> {
        let session = self.get(id).ok()?;
        let shell = session.pid?;
        #[cfg(unix)]
        let leader = {
            let master = session.master.lock().unwrap_or_else(|p| p.into_inner());
            master.as_ref()?.process_group_leader()? as u32
        };
        #[cfg(not(unix))]
        let leader = procs::Table::read().tree(shell).last()?.pid;
        Some(Foreground { name: procs::Table::read().name(leader)?, is_shell: leader == shell })
    }

    /// Waits for the local processes left by a command when its shell returned to the prompt.
    pub async fn wait_for_jobs(&self, id: &str, since: u64) -> Option<i64> {
        let session = self.get(id).ok()?;
        let shell = session.pid?;
        let mut jobs = None;
        loop {
            if session.flow.lock().gone {
                return None;
            }
            let previous: Option<Vec<procs::ProcId>> = jobs.take();
            let left = tokio::task::spawn_blocking(move || {
                let table = procs::Table::read();
                if let Some(previous) = previous {
                    previous
                        .into_iter()
                        .filter(|job| table.alive(*job))
                        .flat_map(|job| table.tree(job.pid))
                        .filter(|job| table.alive(*job))
                        .collect::<std::collections::HashSet<_>>()
                        .into_iter()
                        .collect()
                } else {
                    table
                        .tree(shell)
                        .into_iter()
                        .filter(|job| job.pid != shell && job.started >= since / 1000 && table.alive(*job))
                        .collect::<Vec<_>>()
                }
            })
            .await
            .ok()?;
            if left.is_empty() {
                return (!session.flow.lock().gone).then(crate::db::now);
            }
            jobs = Some(left);
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    pub fn stats(&self) -> Vec<Stats> {
        self.sessions()
            .iter()
            .map(|(id, session)| {
                let state = session.flow.lock();
                Stats {
                    id: id.clone(),
                    pid: session.pid,
                    pending: state.pending.len(),
                    unacked: state.unacked,
                    read: state.read,
                }
            })
            .collect()
    }
}

fn finish(session: &Session) {
    session.closed.cancel();
    if let Some(done) = session.on_end.lock().unwrap_or_else(|p| p.into_inner()).take() {
        done();
    }
}

fn end(session: &Session) {
    session.closed.cancel();
    // Read before the shell goes: afterwards nothing links its children to it.
    let tree = session.pid.map(|pid| procs::Table::read().tree(pid)).unwrap_or_default();
    session.flow.update(|state| state.gone = true);
    if tree.is_empty() && !session.ended.load(Ordering::SeqCst) {
        let _ = session.killer.lock().unwrap_or_else(|p| p.into_inner()).kill();
    }
    procs::end(&tree);
    drop(session.master.lock().unwrap_or_else(|p| p.into_inner()).take());
    finish(session);
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    enum Said {
        Bytes(Vec<u8>),
        Exit(serde_json::Value),
    }

    fn open(terminals: &Arc<Terminals>, script: &str) -> mpsc::Receiver<Said> {
        open_with_jobs(terminals, script, false)
    }

    fn open_with_jobs(terminals: &Arc<Terminals>, script: &str, wait_for_jobs: bool) -> mpsc::Receiver<Said> {
        let (tx, rx) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let _ = tx.send(match body {
                InvokeResponseBody::Raw(bytes) => Said::Bytes(bytes),
                InvokeResponseBody::Json(json) => Said::Exit(serde_json::from_str(&json).unwrap()),
            });
            Ok(())
        });
        let launch = Launch {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            cwd: "/tmp".into(),
            wait_for_jobs,
            cols: 80,
            rows: 24,
            ..Default::default()
        };
        terminals.open("t".into(), launch, channel, None).unwrap();
        rx
    }

    /// Everything until the end, acknowledging as an emulator would.
    fn read_all(terminals: &Terminals, rx: &mpsc::Receiver<Said>) -> (Vec<u8>, serde_json::Value) {
        let mut all = vec![];
        loop {
            match rx.recv_timeout(Duration::from_secs(20)).expect("the session went silent") {
                Said::Bytes(bytes) => {
                    terminals.ack("t", bytes.len());
                    all.extend(bytes);
                }
                Said::Exit(exit) => return (all, exit),
            }
        }
    }

    #[test]
    fn what_goes_through_cmd_stays_between_quotes() {
        let args = ["--settings", r#"{"a":"C:\x\"}"#, "uno & calc\n%PATH% ^", r"C:\fin\"].map(String::from);
        assert_eq!(
            batch_line(r"C:\Ana Pérez\claude.CMD", &args).unwrap(),
            r#""C:\Ana Pérez\claude.CMD" "--settings" "{""a"":""C:\x\\""}" "uno & calc %PATH% ^" "C:\fin\\""#
        );
        assert_eq!(batch_line(r"C:\Ana Pérez\claude.exe", &args), None);
        assert_eq!(batch_line("claude", &[]), None);
    }

    #[test]
    fn every_byte_arrives_in_order_and_then_the_exit() {
        let terminals = Arc::<Terminals>::default();
        let rx = open(&terminals, "seq 1 400000; printf 'ñ日本🎉'; exit 7");
        let (out, exit) = read_all(&terminals, &rx);
        let expected: String = (1..=400000).map(|n| format!("{n}\r\n")).collect::<String>() + "ñ日本🎉";
        // When its queue is full macOS itself writes some carriage returns twice: a bare pseudo terminal
        // does it too, and it moves nothing on screen. Nothing else may be different.
        let out = String::from_utf8(out).unwrap();
        let out = if cfg!(target_os = "macos") { out.replace("\r\r\n", "\r\n") } else { out };
        assert!(out == expected, "{} bytes of {}", out.len(), expected.len());
        assert_eq!(exit["exitCode"], 7);
        assert!(terminals.stats().is_empty());
    }

    #[test]
    fn a_window_that_does_not_keep_up_stops_the_program_and_not_the_input() {
        let terminals = Arc::<Terminals>::default();
        let rx = open(
            &terminals,
            "trap 'echo STOPPED; exit 3' INT; while :; do echo xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx; done",
        );
        // Until it stops by itself: how long that takes depends on what else the machine is doing.
        let mut before = terminals.stats().remove(0);
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(150));
            let now = terminals.stats().remove(0);
            if now.read == before.read && now.unacked >= MAX_UNACKED {
                break;
            }
            before = now;
        }
        assert!(before.unacked >= MAX_UNACKED && before.unacked <= MAX_UNACKED + MAX_BATCH, "{before:?}");
        assert!(before.pending <= MAX_PENDING + 64 * 1024, "{before:?}");
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(terminals.stats()[0].read, before.read, "it kept reading");
        terminals.resize("t", 100, 30).unwrap();
        terminals.write("t", vec![3]).unwrap();
        let (out, exit) = read_all(&terminals, &rx);
        assert!(String::from_utf8_lossy(&out).ends_with("STOPPED\r\n"));
        assert_eq!(exit["exitCode"], 3);
    }

    #[test]
    fn a_program_that_leaves_something_behind_still_ends() {
        let terminals = Arc::<Terminals>::default();
        let started = Instant::now();
        let rx = open(&terminals, "(trap '' HUP; sleep 8) & echo bye");
        let (out, exit) = read_all(&terminals, &rx);
        assert!(String::from_utf8_lossy(&out).contains("bye"));
        assert_eq!(exit["exitCode"], 0);
        assert!(started.elapsed() < Duration::from_secs(4));
    }

    #[test]
    fn exit_waits_for_local_jobs_when_requested() {
        let terminals = Arc::<Terminals>::default();
        let done = std::path::Path::new("/tmp").join(format!("consoleflow-job-{}", uuid::Uuid::new_v4()));
        let script = format!("(trap '' HUP; sleep 2; touch '{}') & sleep .2", done.display());
        let rx = open_with_jobs(&terminals, &script, true);
        let (_, exit) = read_all(&terminals, &rx);
        assert!(std::fs::remove_file(done).is_ok(), "the background job must finish before exit");
        assert_eq!(exit["exitCode"], 0);
    }

    #[test]
    fn closing_ends_the_whole_tree_even_what_ignores_the_hang_up() {
        let terminals = Arc::<Terminals>::default();
        let rx = open(&terminals, "(trap '' HUP TERM; sleep 61 & sleep 62) & echo ready; wait");
        while !matches!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), Said::Bytes(b) if String::from_utf8_lossy(&b).contains("ready"))
        {
        }
        std::thread::sleep(Duration::from_millis(150));
        let pid = terminals.stats()[0].pid.unwrap();
        let tree = procs::Table::read().tree(pid);
        assert!(tree.len() >= 3, "{tree:?}");
        terminals.close("t");
        let table = procs::Table::read();
        assert!(tree.iter().all(|id| !table.alive(*id)), "something survived");
    }
}
