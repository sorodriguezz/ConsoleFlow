//! The files and the Git of another computer, asked to it through `ssh`, beside the terminal that is connected there.
//!
//! No server of ours is put there, and nothing is installed: each question is a short script for its own `sh`. On a
//! Mac and on Linux it goes through the connection of the terminal (`ControlMaster`), so nobody signs in again and
//! `ssh` asks nothing. On Windows, whose `ssh` does not share connections, each one signs in by itself, and only with
//! a key: what would ask for a password fails, and says so.
//!
//! A folder there is written `ssh://name/its/path`, and that is what the page gives where it would give a folder of
//! here. `files.rs` and `git.rs` see it and ask here. The name is the one the page gave when it opened the connection.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::files::{Entry, Found, Hits, Text};
use crate::git::{Changed, GitInfo};

/// Before what a script says: a server may greet whoever comes in, also here.
const MARK: &str = "=consoleflow=\n";
const PATIENCE: Duration = Duration::from_secs(20);
const LONG: Duration = Duration::from_secs(300);
/// More is not kept: a file is 5 MB at most, and a search is cut before.
const MOST: u64 = 12 * 1024 * 1024;

struct Line {
    pane: String,
    program: PathBuf,
    /// The ones of the terminal, up to the name of the server.
    args: Vec<String>,
    socket: Option<PathBuf>,
}
static LINES: Mutex<Option<HashMap<String, Vec<Line>>>> = Mutex::new(None);

fn lines<T>(work: impl FnOnce(&mut HashMap<String, Vec<Line>>) -> T) -> T {
    work(LINES.lock().unwrap_or_else(|broken| broken.into_inner()).get_or_insert_default())
}

/// A folder there.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub name: String,
    pub dir: String,
}

const SCHEME: &str = "ssh://";

pub fn at(root: &Path) -> Option<Place> {
    let rest = root.to_str()?.strip_prefix(SCHEME)?;
    let cut = rest.find('/')?;
    Some(Place { name: rest[..cut].into(), dir: rest[cut..].into() })
}
/// One of a connection that was opened from here.
pub fn known(root: &str) -> bool {
    at(Path::new(root)).is_some_and(|place| lines(|all| all.contains_key(&place.name)))
}

// ---------------------------------------------------------------------------------------------------
// The connection that is shared

/// Where the connections wait to be shared: a folder that only this user can go into, with a short name, because the
/// system takes about a hundred letters.
#[cfg(unix)]
fn sockets() -> Option<&'static Path> {
    use std::os::unix::fs::DirBuilderExt;
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| {
        let base = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
        let dir = base.join(format!("cf-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]));
        // `ssh` reads this as a line of its configuration, and adds 17 letters while it opens it.
        let text = dir.to_str()?;
        let plain = text.len() < 70 && text.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+".contains(c));
        (plain && std::fs::DirBuilder::new().mode(0o700).create(&dir).is_ok()).then_some(dir)
    })
    .as_deref()
}
#[cfg(not(unix))]
fn sockets() -> Option<&'static Path> {
    None
}
fn socket_of(pane: &str) -> Option<PathBuf> {
    let name: String = pane.chars().filter(char::is_ascii_alphanumeric).take(12).collect();
    (!name.is_empty()).then(|| sockets().map(|dir| dir.join(name))).flatten()
}

/// What `ssh` is told to let the questions of that terminal go through its connection.
pub fn share(pane: &str) -> Vec<String> {
    let Some(socket) = socket_of(pane) else { return vec![] };
    // One that ended badly leaves it behind.
    let _ = std::fs::remove_file(&socket);
    ["-o", "ControlMaster=yes", "-o", &format!("ControlPath={}", socket.display()), "-o", "ControlPersist=no"]
        .map(str::to_string)
        .into()
}
/// The same for who copies files beside it.
pub fn through(pane: &str) -> Vec<String> {
    match socket_of(pane).filter(|socket| socket.exists()) {
        Some(socket) => vec!["-o".into(), format!("ControlPath={}", socket.display())],
        None => vec![],
    }
}

pub fn clean() {
    if let Some(dir) = sockets() {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// The page says with what a terminal is connected. `program` is the system's `ssh`.
pub fn open(name: &str, pane: &str, program: PathBuf, args: Vec<String>) -> Result<(), String> {
    if name.is_empty() || name.contains(['/', '\\']) || name.chars().any(char::is_control) {
        return Err("that is not a name".into());
    }
    // The server is the last one, after what says that no option comes behind.
    if args.len() < 2 || args[args.len() - 2] != "--" {
        return Err("that is not a connection".into());
    }
    let line = Line { pane: pane.into(), program, args, socket: socket_of(pane) };
    lines(|all| {
        let mine = all.entry(name.into()).or_default();
        mine.retain(|one| one.pane != pane && one.socket.as_ref().is_none_or(|socket| socket.exists()));
        mine.push(line);
    });
    Ok(())
}

// ---------------------------------------------------------------------------------------------------
// Asking

/// As any shell reads one word: `sh`, `zsh` and also `fish`, for which `\` counts between simple quotes.
fn quoted(text: &str) -> String {
    let mut all = String::from("'");
    for c in text.chars() {
        match c {
            '\'' => all += "'\"'\"'",
            '\\' => all += "'\"\\\\\"'",
            c => all.push(c),
        }
    }
    all + "'"
}

/// What the scripts have in common. How they end says what went wrong.
const TOOLS: &str = "echo =consoleflow=; \
    PATH=$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin; export PATH; \
    real() { cd -P -- \"$1\" 2>/dev/null && pwd -P; }; \
    within() { d=$(real \"$1\") || exit 41; \
        case \"${d%/}/\" in \"${r%/}\"/*) ;; *) exit 42 ;; esac; \
        case \"${d#\"$r\"}/\" in */.git/*|.git/*) exit 42 ;; esac; }; \
    root() { r=$(real \"$1\") || exit 41; }; \
    file() { f=$1/$2; within \"${f%/*}\"; f=${d%/}/${f##*/}; \
        if [ -L \"$f\" ]; then f=$(readlink -f -- \"$f\") || exit 41; within \"${f%/*}\"; fi; }; \
    above() { p=$1; while [ ! -d \"$p\" ]; do if [ -e \"$p\" ] || [ -L \"$p\" ]; then exit 43; fi; p=${p%/*}; [ -n \"$p\" ] || p=/; done; within \"$p\"; }; \
    there() { [ -e \"$1\" ] || [ -L \"$1\" ]; }; ";

fn code(status: i32) -> Option<&'static str> {
    Some(match status {
        41 => "GONE",
        42 => "OUTSIDE",
        43 => "EXISTS",
        44 => "DENIED",
        45 => "NOT_TEXT",
        46 => "TOO_BIG",
        47 => "CHANGED",
        48 => "CUT",
        _ => return None,
    })
}

struct Answer {
    status: i32,
    out: Vec<u8>,
    said: String,
}

fn command(name: &str, script: &str, args: &[&str]) -> Result<Command, String> {
    let mut whole = format!("exec sh -c {} sh", quoted(&format!("{TOOLS}{script}")));
    for one in args {
        if one.contains('\0') {
            return Err("OUTSIDE".into());
        }
        whole += " ";
        whole += &quoted(one);
    }
    let (program, args) = lines(|all| {
        let mine = all.get(name).ok_or("UNREACHABLE")?;
        // The connection of any terminal that is there; and where none is shared, a new one.
        let line = mine
            .iter()
            .rev()
            .find(|one| one.socket.as_ref().is_none_or(|socket| socket.exists()))
            .ok_or_else(|| "WAITING".to_string())?;
        let mut args: Vec<String> = vec!["-T".into()];
        if let Some(socket) = &line.socket {
            args.extend([
                "-o".into(),
                "ControlMaster=no".into(),
                "-o".into(),
                format!("ControlPath={}", socket.display()),
            ]);
        }
        // Nobody is there to answer, and nothing that the terminal opened is opened twice.
        for one in [
            "BatchMode=yes",
            "ConnectTimeout=10",
            "ClearAllForwardings=yes",
            "ForwardAgent=no",
            "RemoteCommand=none",
            "LogLevel=ERROR",
        ] {
            args.extend(["-o".into(), one.into()]);
        }
        args.extend(line.args.iter().cloned());
        Ok::<_, String>((line.program.clone(), args))
    })?;
    let mut command = Command::new(program);
    command.args(args).arg(whole).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    Ok(command)
}

/// A server takes so many at once through one connection (`MaxSessions`, ten if nobody says otherwise), and the terminal
/// is one of them. The rest wait for their turn.
const AT_ONCE: usize = 6;
static ASKING: Mutex<Option<HashMap<String, usize>>> = Mutex::new(None);
static ANSWERED: Condvar = Condvar::new();
struct Turn(String);
impl Turn {
    fn take(name: &str) -> Self {
        let mut all = ASKING.lock().unwrap_or_else(|broken| broken.into_inner());
        while all.get_or_insert_default().get(name).is_some_and(|now| *now >= AT_ONCE) {
            all = ANSWERED.wait(all).unwrap_or_else(|broken| broken.into_inner());
        }
        *all.get_or_insert_default().entry(name.into()).or_default() += 1;
        Self(name.into())
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        let mut all = ASKING.lock().unwrap_or_else(|broken| broken.into_inner());
        if let Some(now) = all.get_or_insert_default().get_mut(&self.0) {
            *now -= 1;
        }
        ANSWERED.notify_all();
    }
}

fn ask(name: &str, script: &str, args: &[&str], give: Option<&[u8]>, patience: Duration) -> Result<Answer, String> {
    let _turn = Turn::take(name);
    let mut command = command(name, script, args)?;
    if let Some(path) = PATH.get() {
        command.env("PATH", path);
    }
    let mut child = command
        .stdin(if give.is_some() { Stdio::piped() } else { Stdio::null() })
        .spawn()
        .map_err(|e| format!("ssh: {e}"))?;
    let (mut into, out, err) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let start = Instant::now();
    std::thread::scope(|all| {
        if let (Some(mut into), Some(give)) = (into.take(), give) {
            // It may end before it reads it all: it says why.
            all.spawn(move || drop(into.write_all(give)));
        }
        let read = |from: Option<Box<dyn Read + Send>>, most: u64| {
            all.spawn(move || {
                let mut bytes = vec![];
                if let Some(mut from) = from {
                    let _ = from.by_ref().take(most).read_to_end(&mut bytes);
                    let _ = std::io::copy(&mut from, &mut std::io::sink());
                }
                bytes
            })
        };
        let out = read(out.map(|one| Box::new(one) as _), MOST);
        let err = read(err.map(|one| Box::new(one) as _), 64 * 1024);
        let mut wait = 2;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) if start.elapsed() < patience => std::thread::sleep(Duration::from_millis(wait)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
            }
            wait = (wait * 2).min(40);
        };
        let (out, said) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
        let status = status.ok_or("TIMEOUT")?.code().unwrap_or(-1);
        let said = String::from_utf8_lossy(&said).trim().to_string();
        let mark = MARK.as_bytes();
        match out.windows(mark.len()).position(|part| part == mark) {
            Some(from) => Ok(Answer { status, out: out[from + mark.len()..].to_vec(), said }),
            // It did not get to begin: `ssh` could not, or there is no `sh` there.
            None if status == 255 => Err(format!("UNREACHABLE {said}")),
            None => Err(format!("NO_SHELL {said}")),
        }
    })
}
/// Where the user's shell finds what the configuration of `ssh` may name.
static PATH: OnceLock<String> = OnceLock::new();
pub fn reach(path: &str) {
    let _ = PATH.set(path.into());
}

impl Place {
    fn run(&self, script: &str, args: &[&str], give: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let mut all = vec![self.dir.as_str()];
        all.extend(args);
        let answer = ask(&self.name, script, &all, give, PATIENCE)?;
        match (answer.status, code(answer.status)) {
            (0, _) => Ok(answer.out),
            (_, Some(code)) => Err(code.into()),
            _ => Err(if answer.said.is_empty() { format!("sh: {}", answer.status) } else { answer.said }),
        }
    }

    /// Its own `git`, there. `long` is for what goes to another server or may run a hook.
    pub fn git(&self, args: &[&str], long: bool) -> Result<Vec<u8>, String> {
        let mut all = vec![self.dir.as_str()];
        all.extend(args);
        let script = "d=$1; shift; command -v git >/dev/null || exit 40; \
            GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_LITERAL_PATHSPECS=1 LC_ALL=C; \
            GIT_SSH_COMMAND=\"${GIT_SSH_COMMAND:-ssh} -oBatchMode=yes\"; \
            export GIT_OPTIONAL_LOCKS GIT_TERMINAL_PROMPT GIT_LITERAL_PATHSPECS GIT_SSH_COMMAND LC_ALL; \
            exec git -c core.fsmonitor=false -C \"$d\" \"$@\"";
        let answer = ask(&self.name, script, &all, None, if long { LONG } else { PATIENCE })?;
        match answer.status {
            0 => Ok(answer.out),
            40 => Err("NO_GIT".into()),
            _ => {
                let out = String::from_utf8_lossy(&answer.out).trim().to_string();
                Err([answer.said, out].into_iter().filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n"))
            }
        }
    }
    pub fn root(&self) -> String {
        format!("{SCHEME}{}{}", self.name, self.dir)
    }
}

// ---------------------------------------------------------------------------------------------------
// Where the terminal is, and its Git

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    pub home: String,
    /// Where the terminal is, or the folder that was asked for.
    pub dir: String,
    /// Whether that is where the terminal is.
    pub followed: bool,
    pub git: Option<(GitInfo, Vec<Changed>)>,
}

/// The shell of the terminal is the other child of who attends this connection, the one with a screen. Where there is
/// no `/proc`, `ps` and `lsof` say the same. When what is on that screen is `tmux`, it knows where it is inside.
const LOOK: &str = "c=; y=; w=$1; \
    if [ -z \"$w\" ]; then \
      if [ -r /proc/self/status ]; then \
        for p in $(grep -l \"^PPid:[[:space:]]*$PPID\\$\" /proc/[0-9]*/status 2>/dev/null); do \
          p=${p%/status}; case $(readlink \"$p/fd/0\" 2>/dev/null) in /dev/pts/*|/dev/tty*) y=$(readlink \"$p/fd/0\"); c=$(readlink \"$p/cwd\" 2>/dev/null); break ;; esac; \
        done; \
      else \
        p=$(ps -A -o pid=,ppid=,tty= 2>/dev/null | while read -r a b t; do case $b/$t in ($PPID/\\?*|$PPID/-) ;; ($PPID/*) echo \"$a\"; break ;; esac; done); \
        [ -n \"$p\" ] && y=/dev/$(ps -o tty= -p \"$p\" | tr -d \" \"); \
        [ -n \"$p\" ] && c=$(lsof -a -d cwd -p \"$p\" -Fn 2>/dev/null | sed -n \"s/^n//p\"); \
      fi; \
      if [ -n \"$y\" ] && PATH=$PATH:/usr/local/bin:/opt/homebrew/bin && command -v tmux >/dev/null; then \
        m=$(tmux -u list-clients -F \"#{client_tty} #{pane_current_path}\" 2>/dev/null | while read -r a b; do if [ \"$a\" = \"$y\" ]; then printf %s \"$b\"; break; fi; done); \
        [ -n \"$m\" ] && c=$m; \
      fi; \
    fi; \
    if [ -n \"$w\" ]; then cd -- \"$w\" 2>/dev/null || exit 41; \
    elif [ -n \"$c\" ] && cd -- \"$c\" 2>/dev/null; then :; \
    else c=; { [ -n \"$2\" ] && cd -- \"$2\" 2>/dev/null; } || cd; fi; \
    [ -n \"$c\" ] && echo y || echo n; (cd && pwd -P); pwd -P; \
    t=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0; \
    echo \"$t\"; [ -f \"$t/.git\" ] && echo y || echo n; \
    export GIT_OPTIONAL_LOCKS=0 LC_ALL=C; \
    exec git -c core.fsmonitor=false -C \"$t\" status --porcelain=v2 --branch -z --untracked-files=all";

/// `dir` is the folder somebody chose; without it, where the terminal is, and if that cannot be known, `last`.
pub fn look(name: &str, dir: Option<&str>, last: Option<&str>) -> Result<Seen, String> {
    look_with(LOOK, name, dir, last)
}
fn look_with(script: &str, name: &str, dir: Option<&str>, last: Option<&str>) -> Result<Seen, String> {
    let answer = ask(name, script, &[dir.unwrap_or(""), last.unwrap_or("")], None, PATIENCE)?;
    if let Some(code) = code(answer.status) {
        return Err(code.into());
    }
    let mut parts = answer.out.splitn(6, |byte| *byte == b'\n').map(|part| String::from_utf8_lossy(part).into_owned());
    let mut next = || parts.next().unwrap_or_default();
    let (followed, home, dir, top, apart, status) = (next(), next(), next(), next(), next(), next());
    if !dir.starts_with('/') {
        return Err(format!("NO_SHELL {}", answer.said));
    }
    let git = (!top.is_empty() && answer.status == 0).then(|| {
        let place = Place { name: name.into(), dir: top };
        let (mut info, files) = crate::git::read(&place.root(), &status);
        info.worktree = apart == "y";
        (info, files)
    });
    Ok(Seen { home, dir, followed: followed == "y", git })
}

// ---------------------------------------------------------------------------------------------------
// The sessions that stay there

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub name: String,
    pub attached: u32,
    pub idle: i64,
    pub doing: String,
    pub dir: String,
}

/// Its clock may not be the one here: it says what time it is there too.
const SESSIONS: &str = "PATH=$PATH:/usr/local/bin:/opt/homebrew/bin; command -v tmux >/dev/null || exit 40; \
    if [ -n \"$1\" ]; then tmux kill-session -t \"=$1\" 2>/dev/null || exit 41; fi; date +%s; \
    tmux -u list-sessions -F \"#{session_attached} #{session_activity} #{session_name}=|=#{pane_current_command}=|=#{pane_current_path}\" 2>/dev/null; exit 0";

/// The sessions of its `tmux`, whoever made them. `end` is one to finish first, with what runs in it.
pub fn sessions(name: &str, end: Option<&str>) -> Result<Vec<Session>, String> {
    let answer = ask(name, SESSIONS, &[end.unwrap_or("")], None, PATIENCE)?;
    match answer.status {
        0 => Ok(read_sessions(&String::from_utf8_lossy(&answer.out))),
        40 => Err("NO_TMUX".into()),
        other => Err(code(other).map_or(format!("sh: {other}"), str::to_string)),
    }
}
fn read_sessions(text: &str) -> Vec<Session> {
    let mut lines = text.lines();
    let now: i64 = lines.next().and_then(|line| line.trim().parse().ok()).unwrap_or_default();
    lines
        .filter_map(|line| {
            let mut parts = line.splitn(3, ' ');
            let (attached, at, rest) = (parts.next()?.parse().ok()?, parts.next()?.parse::<i64>().ok()?, parts.next()?);
            let mut parts = rest.splitn(3, "=|=").map(str::to_string);
            let (name, doing, dir) = (parts.next()?, parts.next()?, parts.next()?);
            Some(Session { name, attached, idle: (now - at).max(0) * 1000, doing, dir })
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------------
// Its files

fn relative(path: &str) -> Result<&str, String> {
    let good = |part: Component| matches!(part, Component::Normal(name) if !name.eq_ignore_ascii_case(".git"));
    // `\` is a letter like any other there.
    if path.starts_with('/') || path.chars().any(char::is_control) || !Path::new(path).components().all(good) {
        return Err("OUTSIDE".into());
    }
    Ok(path)
}
fn named(path: &str) -> Result<&str, String> {
    relative(path).and_then(|path| if path.is_empty() { Err("OUTSIDE".into()) } else { Ok(path) })
}

/// What `cksum` says of a text. With it a file is known by what it has, wherever its clock is.
fn cksum(bytes: &[u8]) -> String {
    let mut length = vec![];
    let mut left = bytes.len();
    while left > 0 {
        length.push((left & 0xff) as u8);
        left >>= 8;
    }
    let mut sum: u32 = 0;
    for byte in bytes.iter().chain(&length) {
        sum ^= u32::from(*byte) << 24;
        for _ in 0..8 {
            sum = if sum & 0x8000_0000 == 0 { sum << 1 } else { (sum << 1) ^ 0x04c1_1db7 };
        }
    }
    format!("{} {}", !sum, bytes.len())
}

impl Place {
    pub fn list(&self, dir: &str) -> Result<Vec<Entry>, String> {
        // Names cannot have `/`, so it parts them. After the empty one, the ones Git ignores.
        let out = self.run(
            "root \"$1\"; within \"$1/$2\"; cd -- \"$d\" 2>/dev/null || exit 44; [ -r . ] || exit 44; \
             for f in .* *; do case $f in .|..|.git) continue ;; esac; \
               if [ -d \"$f\" ]; then printf %s/ \"d$f\"; elif there \"$f\"; then printf %s/ \"f$f\"; fi; done; echo /; \
             for f in .* *; do case $f in .|..) ;; *) printf %s/ \"$f\" ;; esac; done | tr / \"\\000\" | git check-ignore -z --stdin 2>/dev/null; exit 0",
            &[relative(dir)?],
            None,
        )?;
        let text = String::from_utf8_lossy(&out);
        let (names, ignored) = text.split_once("/\n").unwrap_or((&text, ""));
        let ignored: std::collections::HashSet<&str> = ignored.split('\0').collect();
        let mut all: Vec<Entry> = names
            .split('/')
            .filter_map(|one| {
                let (kind, name) = one.split_at_checked(1)?;
                // What is not text, or takes two lines, could not be asked for again.
                (!name.is_empty() && !name.contains(|c: char| c.is_control() || c == '\u{fffd}')).then(|| Entry {
                    name: name.into(),
                    is_dir: kind == "d",
                    ignored: ignored.contains(name),
                })
            })
            .collect();
        all.sort_by_cached_key(|one| (!one.is_dir, one.name.to_lowercase()));
        all.truncate(crate::files::MAX_ENTRIES);
        Ok(all)
    }

    pub fn find(&self, query: &str, limit: usize) -> Result<Vec<Found>, String> {
        // One list serves for all the letters of a name.
        static LAST: Mutex<Option<(String, Instant, Vec<(String, bool)>)>> = Mutex::new(None);
        let root = self.root();
        let kept = LAST
            .lock()
            .unwrap()
            .as_ref()
            .filter(|(of, at, _)| *of == root && at.elapsed().as_secs() < 15)
            .map(|(.., all)| all.clone());
        let all = match kept {
            Some(all) => all,
            None => {
                let out = self.run(
                    "cd -- \"$1\" 2>/dev/null || exit 41; \
                     if git rev-parse --git-dir >/dev/null 2>&1; then git ls-files -z --cached --others --exclude-standard | head -c 8000000; \
                     else find . -name .git -prune -o -type d -exec printf \"%s/\\000\" {} + -o -print0 2>/dev/null | head -c 8000000; fi; exit 0",
                    &[],
                    None,
                )?;
                let text = String::from_utf8_lossy(&out);
                let mut all = std::collections::BTreeSet::new();
                for one in text.split('\0').map(|one| one.trim_start_matches("./")) {
                    let (path, is_dir) = one.strip_suffix('/').map_or((one, false), |path| (path, true));
                    if path.is_empty() || path == "." || path.contains(|c: char| c.is_control() || c == '\u{fffd}') {
                        continue;
                    }
                    all.insert((path.to_string(), is_dir));
                    let mut up = path;
                    while let Some((above, _)) = up.rsplit_once('/') {
                        if !all.insert((above.to_string(), true)) {
                            break;
                        }
                        up = above;
                    }
                }
                let all: Vec<_> = all.into_iter().collect();
                *LAST.lock().unwrap() = Some((root, Instant::now(), all.clone()));
                all
            }
        };
        let mut found = crate::files::Closest::new(query);
        for (path, is_dir) in all {
            found.look(path, is_dir, false);
        }
        Ok(found.first(limit))
    }

    pub fn search(&self, text: &str) -> Result<Hits, String> {
        if text.trim().is_empty() || text.contains(['\n', '\r']) {
            return Ok(Hits::default());
        }
        let any = if text.chars().any(char::is_uppercase) { "" } else { "i" };
        const CUT: usize = 4_000_000;
        let out = self.run(
            "cd -- \"$1\" 2>/dev/null || exit 41; o=-nIF$2; \
             if git rev-parse --git-dir >/dev/null 2>&1; then git -c core.fsmonitor=false grep --untracked --no-color -z $o -e \"$3\" | head -c \"$4\"; \
             else grep -r --null --exclude-dir=.git $o -e \"$3\" . 2>/dev/null | head -c \"$4\"; fi; exit 0",
            &[any, text, &CUT.to_string()],
            None,
        )?;
        Ok(crate::files::told_by_grep(&out, text, out.len() >= CUT))
    }

    pub fn read(&self, path: &str, unless: Option<&str>) -> Result<Option<Text>, String> {
        let out = self.run(
            "root \"$1\"; file \"$1\" \"$2\"; there \"$f\" || exit 41; [ -f \"$f\" ] || exit 45; [ -r \"$f\" ] || exit 44; \
             [ $(wc -c <\"$f\") -le $4 ] || exit 46; \
             if [ -n \"$3\" ] && [ \"$(cksum <\"$f\")\" = \"$3\" ]; then echo =; exit 0; fi; \
             if [ -w \"$f\" ]; then echo w; else echo r; fi; cat -- \"$f\"",
            &[named(path)?, unless.unwrap_or(""), &crate::files::MAX_TEXT.to_string()],
            None,
        )?;
        let (how, bytes) = out.split_at_checked(2).ok_or("CUT")?;
        if how == b"=\n" {
            return Ok(None);
        }
        if bytes.contains(&0) {
            return Err("NOT_TEXT".into());
        }
        let stamp = cksum(bytes);
        if unless == Some(stamp.as_str()) {
            return Ok(None);
        }
        let text = String::from_utf8(bytes.to_vec()).map_err(|_| "NOT_TEXT")?;
        Ok(Some(Text { text, stamp, read_only: how != b"w\n" }))
    }

    /// The bytes of one, as it is now; nothing when it is not there. Of a link, where it leads to.
    pub fn bytes(&self, path: &str, most: usize) -> Result<Option<Vec<u8>>, String> {
        let done = self.run(
            "f=$1/$2; if [ -L \"$f\" ]; then printf %s \"$(readlink \"$f\")\"; exit 0; fi; [ -f \"$f\" ] || exit 41; \
             [ $(wc -c <\"$f\") -le $3 ] || exit 46; cat -- \"$f\"",
            &[named(path)?, &most.to_string()],
            None,
        );
        match done {
            Err(code) if code == "GONE" => Ok(None),
            done => done.map(Some),
        }
    }

    /// Whole or not at all, as here: beside it, counted, and then in its place.
    pub fn save(&self, path: &str, text: &str, known: Option<&str>) -> Result<String, String> {
        let beside = format!(".{}.tmp", uuid::Uuid::new_v4());
        self.run(
            "root \"$1\"; file \"$1\" \"$2\"; t=${f%/*}/$4; \
             whole() { [ $(wc -c <\"$t\") -eq $5 ] || { rm -f -- \"$t\"; exit 48; }; }; \
             if [ ! -e \"$f\" ]; then [ -z \"$3\" ] || exit 41; \
               (umask 077; cat >\"$t\") 2>/dev/null || { rm -f -- \"$t\"; exit 44; }; whole \"$@\"; \
               (set -C; : >\"$f\") 2>/dev/null || { rm -f -- \"$t\"; exit 47; }; \
               cat \"$t\" >\"$f\"; rm -f -- \"$t\"; exit 0; fi; \
             [ -f \"$f\" ] || exit 45; [ \"$(cksum <\"$f\")\" = \"$3\" ] || exit 47; [ -w \"$f\" ] || exit 44; \
             cp -p -- \"$f\" \"$t\" 2>/dev/null && cat >\"$t\" || { rm -f -- \"$t\"; exit 44; }; whole \"$@\"; \
             [ \"$(cksum <\"$f\")\" = \"$3\" ] || { rm -f -- \"$t\"; exit 47; }; \
             if [ -n \"$(find \"$f\" -prune -links +1 2>/dev/null)\" ]; then cat \"$t\" >\"$f\" && rm -f -- \"$t\"; \
             else mv -f -- \"$t\" \"$f\" || { rm -f -- \"$t\"; exit 44; }; fi",
            &[named(path)?, known.unwrap_or(""), &beside, &text.len().to_string()],
            Some(text.as_bytes()),
        )?;
        Ok(cksum(text.as_bytes()))
    }

    pub fn create(&self, path: &str, folder: bool) -> Result<(), String> {
        self.run(
            "root \"$1\"; f=$1/$2; above \"${f%/*}\"; there \"$f\" && exit 43; \
             if [ \"$3\" = d ]; then mkdir -p -- \"$f\" 2>/dev/null || exit 44; exit 0; fi; \
             mkdir -p -- \"${f%/*}\" 2>/dev/null || exit 44; (set -C; : >\"$f\") 2>/dev/null || exit 44",
            &[named(path)?, if folder { "d" } else { "f" }],
            None,
        )
        .map(drop)
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<(), String> {
        self.run(
            "root \"$1\"; f=$1/$2; t=$1/$3; within \"${f%/*}\"; above \"${t%/*}\"; there \"$f\" || exit 41; there \"$t\" && exit 43; \
             mkdir -p -- \"${t%/*}\" 2>/dev/null || exit 44; mv -- \"$f\" \"$t\" 2>/dev/null || exit 44",
            &[named(from)?, named(to)?],
            None,
        )
        .map(drop)
    }

    /// For good: there is no trash there. Of a link, only the link.
    pub fn remove(&self, path: &str) -> Result<(), String> {
        self.run(
            "root \"$1\"; f=$1/$2; within \"${f%/*}\"; there \"$f\" || exit 41; rm -rf -- \"$f\" 2>/dev/null || exit 44",
            &[named(path)?],
            None,
        )
        .map(drop)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_server_is_asked_a_few_things_at_once() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let (now, most) = (AtomicUsize::new(0), AtomicUsize::new(0));
        std::thread::scope(|all| {
            for _ in 0..AT_ONCE * 3 {
                all.spawn(|| {
                    let _turn = Turn::take("turnos");
                    most.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(10));
                    now.fetch_sub(1, Ordering::SeqCst);
                });
            }
            // Another server does not wait for that one.
            drop(Turn::take("otro"));
        });
        assert_eq!(most.load(Ordering::SeqCst), AT_ONCE);
    }
    use std::os::unix::fs::PermissionsExt;

    /// A program to be run at once. Another process writes it: a file open here for writing goes along with whatever the
    /// other tests start meanwhile, and Linux does not run it until they let go of it ("Text file busy").
    fn program(at: &Path, script: &str) {
        let text = at.with_extension("txt");
        std::fs::write(&text, script).unwrap();
        assert!(std::process::Command::new("cp").arg(&text).arg(at).status().unwrap().success());
        std::fs::set_permissions(at, PermissionsExt::from_mode(0o755)).unwrap();
    }

    /// An `ssh` that is only the shell of this computer: what comes after the server is run as it would be there.
    struct Fake(PathBuf, Place);
    impl Fake {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("cf far {}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(dir.join("pro yecto")).unwrap();
            let dir = dir.canonicalize().unwrap();
            let ssh = dir.join("ssh");
            let script =
                "#!/bin/sh\nwhile [ \"$1\" != -- ]; do shift; done\nshift 2\necho Bienvenido\nexec sh -c \"$*\"\n";
            program(&ssh, script);
            let name = format!("ana@{}", uuid::Uuid::new_v4().simple());
            lines(|all| {
                all.insert(
                    name.clone(),
                    vec![Line { pane: "p".into(), program: ssh, args: vec!["--".into(), "x".into()], socket: None }],
                )
            });
            let place = Place { name, dir: dir.join("pro yecto").to_string_lossy().into_owned() };
            Self(dir, place)
        }
        fn path(&self, name: &str) -> PathBuf {
            Path::new(&self.1.dir).join(name)
        }
        fn git(&self, args: &[&str]) {
            let who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];
            self.1.git(&[&who[..], args].concat(), false).unwrap();
        }
    }
    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_folder_there_is_told_from_one_here() {
        assert_eq!(
            at(Path::new("ssh://ana@web:22/srv/a b")),
            Some(Place { name: "ana@web:22".into(), dir: "/srv/a b".into() })
        );
        assert_eq!(at(Path::new("/srv")), None);
        assert_eq!(at(Path::new("ssh://ana")), None);
        assert!(!known("ssh://nadie/srv"));
        assert!(open("a/b", "p", "ssh".into(), vec!["--".into(), "x".into()]).is_err());
        assert!(open("a", "p", "ssh".into(), vec!["-oProxyCommand=x".into(), "x".into()]).is_err());
    }

    #[test]
    fn the_sum_is_the_one_cksum_says() {
        for text in ["", "a", "hola\nqué tal\n", &"x".repeat(70_000)] {
            let mut child = Command::new("cksum").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
            child.stdin.take().unwrap().write_all(text.as_bytes()).unwrap();
            let said = String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap();
            assert_eq!(cksum(text.as_bytes()), said.trim());
        }
    }

    #[test]
    fn a_file_is_read_and_written_whole() {
        let far = Fake::new();
        let place = &far.1;
        let odd = "it's \"a\" \\ $HOME `x` ñ!.txt";
        std::fs::write(far.path(odd), "uno\n").unwrap();
        std::fs::set_permissions(far.path(odd), PermissionsExt::from_mode(0o640)).unwrap();
        let found = place.read(odd, None).unwrap().unwrap();
        assert_eq!((found.text.as_str(), found.read_only), ("uno\n", false));
        assert_eq!(place.read(odd, Some(&found.stamp)).unwrap(), None);
        let stamp = place.save(odd, "dos\n'\\\n", Some(&found.stamp)).unwrap();
        assert_eq!(std::fs::read_to_string(far.path(odd)).unwrap(), "dos\n'\\\n");
        assert_eq!(far.path(odd).metadata().unwrap().permissions().mode() & 0o777, 0o640);
        assert_eq!(place.read(odd, Some(&stamp)).unwrap(), None);
        // Somebody wrote meanwhile.
        std::fs::write(far.path(odd), "tres\n").unwrap();
        assert_eq!(place.save(odd, "x", Some(&stamp)), Err("CHANGED".into()));
        assert_eq!(std::fs::read_to_string(far.path(odd)).unwrap(), "tres\n");
        // One that is gone is made again only when it is said so.
        std::fs::remove_file(far.path(odd)).unwrap();
        assert_eq!(place.read(odd, None), Err("GONE".into()));
        assert_eq!(place.save(odd, "x", Some(&stamp)), Err("GONE".into()));
        place.save(odd, "otra", None).unwrap();
        assert_eq!(std::fs::read_to_string(far.path(odd)).unwrap(), "otra");
        // A file with two names keeps both.
        std::fs::hard_link(far.path(odd), far.path("dos")).unwrap();
        place.save(odd, "las dos", Some(&cksum(b"otra"))).unwrap();
        assert_eq!(std::fs::read_to_string(far.path("dos")).unwrap(), "las dos");
        std::fs::write(far.path("bin"), b"a\0b").unwrap();
        assert_eq!(place.read("bin", None), Err("NOT_TEXT".into()));
        assert_eq!(place.read("", None), Err("OUTSIDE".into()));
        let left: Vec<_> = std::fs::read_dir(&place.dir)
            .unwrap()
            .flatten()
            .filter(|one| one.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(left.is_empty());
    }

    #[test]
    fn nothing_out_of_the_folder_is_touched() {
        let far = Fake::new();
        let place = &far.1;
        std::fs::write(far.0.join("secreto"), "x").unwrap();
        std::os::unix::fs::symlink(&far.0, far.path("fuera")).unwrap();
        std::os::unix::fs::symlink(far.0.join("secreto"), far.path("enlace")).unwrap();
        std::fs::create_dir_all(far.path(".git")).unwrap();
        std::fs::write(far.path(".git/config"), "x").unwrap();
        for path in ["../secreto", "fuera/secreto", "enlace", "/etc/hosts", ".git/config", "a/../../secreto"] {
            assert_eq!(place.read(path, None), Err("OUTSIDE".into()), "{path}");
            assert_eq!(place.save(path, "y", None), Err("OUTSIDE".into()), "{path}");
        }
        assert_eq!(place.create("fuera/nuevo", false), Err("OUTSIDE".into()));
        assert_eq!(place.rename("fuera/secreto", "mio"), Err("OUTSIDE".into()));
        for path in ["fuera/secreto", "../secreto", ".git/config", ".git", "", "."] {
            assert_eq!(place.remove(path), Err("OUTSIDE".into()), "{path}");
        }
        place.remove("enlace").unwrap();
        assert_eq!(place.list("fuera").map(|_| ()), Err("OUTSIDE".into()));
        assert_eq!(std::fs::read_to_string(far.0.join("secreto")).unwrap(), "x");
    }

    #[test]
    fn its_tree_and_what_is_made_in_it() {
        let far = Fake::new();
        let place = &far.1;
        assert_eq!(place.list("").unwrap(), []);
        far.git(&["init", "-q", "-b", "principal"]);
        place.create("src/lib/a.ts", false).unwrap();
        place.create("node_modules/x", true).unwrap();
        place.create(".gitignore", false).unwrap();
        std::fs::write(far.path(".gitignore"), "node_modules\n").unwrap();
        assert_eq!(place.create("src", true), Err("EXISTS".into()));
        assert_eq!(place.create("src/lib/a.ts/b", false), Err("EXISTS".into()));
        let names: Vec<_> =
            place.list("").unwrap().into_iter().map(|one| (one.name, one.is_dir, one.ignored)).collect();
        assert_eq!(
            names,
            [("node_modules".into(), true, true), ("src".into(), true, false), (".gitignore".into(), false, false)]
        );
        assert_eq!(place.rename("src/lib/a.ts", ".gitignore"), Err("EXISTS".into()));
        place.rename("src/lib/a.ts", "docs/b c.ts").unwrap();
        assert!(far.path("docs/b c.ts").is_file());
        assert_eq!(place.rename("nada", "x"), Err("GONE".into()));
        let found = place.find("bc", 10).unwrap();
        assert_eq!(found[0].path, "docs/b c.ts");
        assert!(place.find("docs", 10).unwrap().iter().any(|one| one.is_dir && one.path == "docs"));
        std::fs::write(far.path("docs/b c.ts"), "uno\n  Buscado aquí: 3\n").unwrap();
        for _ in 0..2 {
            let hits = place.search("buscado").unwrap().all;
            assert_eq!((hits.len(), hits[0].path.as_str(), hits[0].line, hits[0].from), (1, "docs/b c.ts", 2, 0));
            // And where there is no Git.
            let _ = std::fs::remove_dir_all(far.path(".git"));
        }
        assert_eq!(place.search("-e").unwrap().all, []);
        place.remove("docs").unwrap();
        assert!(!far.path("docs").exists());
        assert_eq!(place.remove("docs"), Err("GONE".into()));
    }

    #[test]
    fn its_git_as_the_one_here() {
        let far = Fake::new();
        let root = PathBuf::from(far.1.root());
        assert!(look(&far.1.name, Some(&far.1.dir), None).unwrap().git.is_none());
        far.git(&["init", "-q", "-b", "principal"]);
        std::fs::write(far.path("a ñ.txt"), "uno\ndos\n").unwrap();
        far.git(&["add", "-A"]);
        far.git(&["commit", "-qm", "primera"]);
        std::fs::write(far.path("a ñ.txt"), "uno\ntres\n").unwrap();
        std::fs::create_dir(far.path("sub")).unwrap();
        let seen = look(&far.1.name, Some(&format!("{}/sub", far.1.dir)), None).unwrap();
        let (info, files) = seen.git.unwrap();
        assert_eq!((info.branch.as_str(), info.root.as_str(), files.len()), ("principal", far.1.root().as_str(), 1));
        assert_eq!(seen.dir, format!("{}/sub", far.1.dir));
        let diff = crate::git::diff(&root, "a ñ.txt", None, None).unwrap();
        assert!(diff.hunks[0].lines.contains(&"+tres".to_string()));
        crate::git::stage(&root, &["a ñ.txt".into()], true).unwrap();
        assert!(crate::git::status(&root).unwrap().1[0].staged);
        far.git(&["config", "user.name", "t"]);
        far.git(&["config", "user.email", "t@example.invalid"]);
        far.git(&["config", "commit.gpgsign", "false"]);
        crate::git::commit(&root, "segunda, con \"comillas\" y\n\nmás 'líneas'", true, "").unwrap();
        let past = crate::git::log(&root, None, 0, 10).unwrap();
        assert_eq!(
            past.iter().map(|one| one.subject.as_str()).collect::<Vec<_>>(),
            ["segunda, con \"comillas\" y", "primera"]
        );
        crate::git::switch(&root, "otra", true, "").unwrap();
        assert_eq!(crate::git::branches(&root).unwrap().len(), 2);
        assert!(crate::git::work(&root).unwrap().is_none());
        assert_eq!(crate::git::undo_commit(&root, &past[0].id).unwrap(), "segunda, con \"comillas\" y\n\nmás 'líneas'");
    }

    /// As it is on Linux, with a `/proc` made for it: the shell is the child of who attends that has a screen.
    #[test]
    fn where_the_terminal_is_on_linux() {
        let far = Fake::new();
        let proc = std::env::temp_dir().join(format!("cf-proc-{}", uuid::Uuid::new_v4()));
        let put = |pid: &str, above: u32, screen: &str| {
            let dir = proc.join(pid);
            std::fs::create_dir_all(dir.join("fd")).unwrap();
            std::fs::write(dir.join("status"), format!("Name:\tzsh\nPPid:\t{above}\nTracerPid:\t0\n")).unwrap();
            std::os::unix::fs::symlink(screen, dir.join("fd/0")).unwrap();
            std::os::unix::fs::symlink(&far.1.dir, dir.join("cwd")).unwrap();
        };
        put("self", 1, "/dev/null");
        put("70", 1, "/dev/pts/1");
        put("71", std::process::id(), "pipe:[88]");
        let script = LOOK
            .replace("/proc", "$q")
            .replace("c=; y=; w=$1;", &format!("c=; y=; w=$1; q={};", quoted(&proc.to_string_lossy())));
        assert!(!look_with(&script, &far.1.name, None, None).unwrap().followed);
        put("72", std::process::id(), "/dev/pts/3");
        std::fs::remove_dir_all(proc.join("71")).unwrap();
        let seen = look_with(&script, &far.1.name, None, Some("/")).unwrap();
        std::fs::remove_dir_all(proc).unwrap();
        assert_eq!((seen.dir, seen.followed), (far.1.dir.clone(), true));
    }

    #[test]
    fn the_sessions_of_a_server() {
        let all =
            read_sessions("1000\n1 990 cf-1a2b=|=node=|=/srv/mi tienda\n0 400 mi trabajo=|=zsh=|=/home/ana\nruido\n");
        let seen: Vec<_> =
            all.iter().map(|one| (one.name.as_str(), one.attached, one.idle, one.dir.as_str())).collect();
        assert_eq!(seen, [("cf-1a2b", 1, 10_000, "/srv/mi tienda"), ("mi trabajo", 0, 600_000, "/home/ana")]);
        assert!(read_sessions("1000\n").is_empty());
    }

    #[test]
    fn what_goes_wrong_says_why() {
        let far = Fake::new();
        assert_eq!(look(&far.1.name, Some("/no/existe"), None).map(|_| ()), Err("GONE".into()));
        // A folder that is not there any more is not a reason to be left without one.
        assert!(look(&far.1.name, None, Some("/no/existe")).is_ok());
        let put = |text: &str| program(&far.0.join("ssh"), text);
        put("#!/bin/sh\necho 'Permission denied (publickey).' >&2\nexit 255\n");
        assert_eq!(far.1.list("").map(|_| ()), Err("UNREACHABLE Permission denied (publickey).".into()));
        put("#!/bin/sh\necho \"'exec' is not recognized\"\nexit 1\n");
        assert_eq!(far.1.list("").map(|_| ()), Err("NO_SHELL ".into()));
        assert_eq!(Place { name: "nadie".into(), dir: "/".into() }.list("").map(|_| ()), Err("UNREACHABLE".into()));
    }
}
