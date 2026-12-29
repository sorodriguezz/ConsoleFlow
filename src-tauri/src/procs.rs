//! The processes a session started, and how they are ended.

use std::collections::HashMap;
use std::time::Duration;

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// A process named by pid *and* start time: a pid reused in the meantime is never signalled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcId {
    pub pid: u32,
    started: u64,
}

pub struct Table(System);

impl Table {
    pub fn read() -> Self {
        let mut system = System::new();
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        Table(system)
    }

    #[cfg(unix)]
    pub fn alive(&self, id: ProcId) -> bool {
        self.0.process(Pid::from_u32(id.pid)).is_some_and(|p| {
            p.start_time() == id.started
                && !matches!(p.status(), sysinfo::ProcessStatus::Zombie | sysinfo::ProcessStatus::Dead)
        })
    }

    pub fn name(&self, pid: u32) -> Option<String> {
        self.0.process(Pid::from_u32(pid)).map(|p| p.name().to_string_lossy().into_owned())
    }

    /// How each of these was started, word by word. Asked only for the few that matter: reading it for all is slow.
    pub fn commands(&mut self, pids: &[u32]) -> HashMap<u32, Vec<String>> {
        let pids: Vec<_> = pids.iter().map(|&pid| Pid::from_u32(pid)).collect();
        let kind = ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always);
        self.0.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), false, kind);
        let words = |pid: &Pid| {
            let process = self.0.process(*pid)?;
            Some((pid.as_u32(), process.cmd().iter().map(|word| word.to_string_lossy().into_owned()).collect()))
        };
        pids.iter().filter_map(words).collect()
    }

    /// `root` and everything below it, plus whatever still belongs to its terminal session although its
    /// parent is gone (a job of a shell that ended).
    pub fn tree(&self, root: u32) -> Vec<ProcId> {
        let mut found: Vec<u32> = vec![root];
        let mut at = 0;
        while at < found.len() {
            let parent = Pid::from_u32(found[at]);
            for (pid, process) in self.0.processes() {
                if process.thread_kind().is_none() && process.parent() == Some(parent) && !found.contains(&pid.as_u32())
                {
                    found.push(pid.as_u32());
                }
            }
            at += 1;
        }
        #[cfg(unix)]
        for pid in self.0.processes().keys() {
            let pid = pid.as_u32();
            // SAFETY: getsid only reads; an unknown pid answers -1.
            if !found.contains(&pid) && unsafe { libc::getsid(pid as i32) } == root as i32 {
                found.push(pid);
            }
        }
        found
            .into_iter()
            .filter_map(|pid| self.0.process(Pid::from_u32(pid)).map(|p| ProcId { pid, started: p.start_time() }))
            .collect()
    }
}

/// The folder each of these is in. On Windows PowerShell moves without telling the system: there it is not asked.
pub fn folders(pids: &[u32]) -> HashMap<u32, std::path::PathBuf> {
    if cfg!(windows) {
        return HashMap::new();
    }
    let pids: Vec<_> = pids.iter().map(|&pid| Pid::from_u32(pid)).collect();
    let mut system = System::new();
    let kind = ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always);
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, kind);
    pids.iter().filter_map(|pid| Some((pid.as_u32(), system.process(*pid)?.cwd()?.to_path_buf()))).collect()
}

/// Memory and processor of a set of processes, for the local diagnostics.
pub fn usage(roots: &[u32]) -> Vec<(u32, u64, f32)> {
    let mut system = System::new();
    let kind = ProcessRefreshKind::nothing().with_memory().with_cpu();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    let table = Table(system);
    roots
        .iter()
        .map(|&root| {
            table
                .tree(root)
                .iter()
                .filter_map(|id| table.0.process(Pid::from_u32(id.pid)))
                .fold((root, 0, 0.0), |(root, memory, cpu), p| (root, memory + p.memory(), cpu + p.cpu_usage()))
        })
        .collect()
}

#[cfg(unix)]
fn signal(pid: u32, signal: i32) {
    // SAFETY: a plain signal to a process this app started; an ended one answers ESRCH.
    unsafe { libc::kill(pid as i32, signal) };
}

/// Ends a tree: politely, then not. Returns when nothing of it is left or after two seconds.
pub fn end(tree: &[ProcId]) {
    if tree.is_empty() {
        return;
    }
    #[cfg(unix)]
    {
        // The hang-up a closing terminal sends, which shells pass on; SIGTERM for who ignores it.
        for id in tree {
            signal(id.pid, libc::SIGHUP);
            signal(id.pid, libc::SIGCONT);
        }
        for step in 0..20 {
            std::thread::sleep(Duration::from_millis(if step < 4 { 25 } else { 100 }));
            let table = Table::read();
            let left: Vec<_> = tree.iter().filter(|id| table.alive(**id)).collect();
            if left.is_empty() {
                return;
            }
            let hard = step >= 6;
            for id in left {
                signal(id.pid, if hard { libc::SIGKILL } else { libc::SIGTERM });
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        for id in tree {
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", &id.pid.to_string(), "/T", "/F"])
                .creation_flags(0x0800_0000)
                .status();
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}
