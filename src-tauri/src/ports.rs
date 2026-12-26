//! The ports that what runs in a session is listening on: the web server somebody just started.
//! Only looked at, and only those of the processes of the sessions.

use std::collections::{HashMap, HashSet};

use crate::procs::Table;

/// By process, the TCP ports it listens on. `among` are the only ones that matter.
#[cfg(target_os = "macos")]
fn listening(among: &HashSet<u32>) -> Vec<(u32, u16)> {
    let pids = among.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let out = std::process::Command::new("/usr/sbin/lsof")
        .args(["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-Fpn", "-p", &pids])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    out.map(|out| fields(&String::from_utf8_lossy(&out.stdout))).unwrap_or_default()
}

/// `p123`, and under it one `n127.0.0.1:5173` for each.
#[cfg(any(target_os = "macos", test))]
fn fields(text: &str) -> Vec<(u32, u16)> {
    let mut pid = 0;
    let mut found = vec![];
    for line in text.lines() {
        if let Some(number) = line.strip_prefix('p') {
            pid = number.parse().unwrap_or(0);
        } else if let Some(port) = line.strip_prefix('n').and_then(|name| name.rsplit(':').next()?.parse().ok()) {
            found.push((pid, port));
        }
    }
    found
}

#[cfg(target_os = "linux")]
fn listening(among: &HashSet<u32>) -> Vec<(u32, u16)> {
    let mut sockets = HashMap::new();
    for file in ["/proc/net/tcp", "/proc/net/tcp6"] {
        for line in std::fs::read_to_string(file).unwrap_or_default().lines().skip(1) {
            let parts: Vec<_> = line.split_whitespace().collect();
            // The fourth is the state, 0A when it listens; the tenth, the socket.
            if let (Some(&"0A"), Some(inode), Some(port)) =
                (parts.get(3), parts.get(9), parts.get(1).and_then(|at| at.rsplit(':').next()))
            {
                if let Ok(port) = u16::from_str_radix(port, 16) {
                    sockets.insert(format!("socket:[{inode}]"), port);
                }
            }
        }
    }
    let mut found = vec![];
    for &pid in among {
        for file in std::fs::read_dir(format!("/proc/{pid}/fd")).into_iter().flatten().flatten() {
            if let Some(port) = std::fs::read_link(file.path()).ok().and_then(|to| sockets.get(to.to_str()?).copied()) {
                found.push((pid, port));
            }
        }
    }
    found
}

#[cfg(windows)]
fn listening(among: &HashSet<u32>) -> Vec<(u32, u16)> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("netstat")
        .args(["-ano", "-p", "TCP"])
        .stdin(std::process::Stdio::null())
        .creation_flags(0x0800_0000)
        .output();
    let all = out.map(|out| table(&String::from_utf8_lossy(&out.stdout))).unwrap_or_default();
    all.into_iter().filter(|(pid, _)| among.contains(pid)).collect()
}

/// The state is written in the language of the system; that nobody is at the other side is not.
#[cfg(any(windows, test))]
fn table(text: &str) -> Vec<(u32, u16)> {
    text.lines()
        .filter_map(|line| {
            let parts: Vec<_> = line.split_whitespace().collect();
            let nobody = matches!(*parts.get(2)?, "0.0.0.0:0" | "[::]:0");
            let port = parts.get(1)?.rsplit(':').next()?.parse().ok()?;
            (parts[0] == "TCP" && nobody).then_some((parts.last()?.parse().ok()?, port))
        })
        .collect()
}

/// An agent itself, by itself or run by Node: `codex`, `node /opt/bin/gemini`. It listens to speak with its own
/// parts, and nobody else has anything to do there. What it starts is another matter.
fn is_agent(command: &[String]) -> bool {
    command.iter().take(2).any(|word| {
        let name = word.rsplit(['/', '\\']).next().unwrap_or_default().to_lowercase();
        let name = [".exe", ".cmd", ".js"].iter().find_map(|end| name.strip_suffix(end)).unwrap_or(&name);
        ["claude", "codex", "opencode", "agy", "gemini"].contains(&name.trim_start_matches('.'))
    })
}

/// By session, the ports of its shell and of everything it started, in order.
pub fn of(sessions: &[(String, u32)]) -> HashMap<String, Vec<u16>> {
    if sessions.is_empty() {
        return HashMap::new();
    }
    let mut processes = Table::read();
    let mut owner = HashMap::new();
    for (id, root) in sessions {
        for one in processes.tree(*root) {
            owner.insert(one.pid, id);
        }
    }
    let mut found: HashMap<String, Vec<u16>> = HashMap::new();
    let all = listening(&owner.keys().copied().collect());
    let commands = processes.commands(&all.iter().map(|(pid, _)| *pid).collect::<Vec<_>>());
    for (pid, port) in all {
        if commands.get(&pid).is_some_and(|words| is_agent(words)) {
            continue;
        }
        if let Some(id) = owner.get(&pid) {
            found.entry((*id).clone()).or_default().push(port);
        }
    }
    for ports in found.values_mut() {
        ports.sort_unstable();
        ports.dedup();
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_each_system_says() {
        assert_eq!(fields("p12\nf3\nn127.0.0.1:5173\nn[::1]:5173\np40\nn*:80\n"), [(12, 5173), (12, 5173), (40, 80)]);
        let windows = "\r\nConexiones activas\r\n\r\n  Proto  Dirección local  Dirección remota  Estado  PID\r\n  TCP    0.0.0.0:3000   0.0.0.0:0   LISTENING   77\r\n  TCP    127.0.0.1:3000   127.0.0.1:50000   ESTABLISHED   77\r\n  TCP    [::1]:8080   [::]:0   ABHÖREN   9\r\n";
        assert_eq!(table(windows), [(77, 3000), (9, 8080)]);
    }

    #[test]
    fn an_agent_is_not_a_server_of_somebody() {
        let agent = |line: &str| is_agent(&line.split(' ').map(String::from).collect::<Vec<_>>());
        for line in
            ["codex", "/opt/bin/codex app-server", "claude --resume x", "node /opt/bin/gemini", r"C:\bin\opencode.exe"]
        {
            assert!(agent(line), "{line}");
        }
        for line in ["node server.js codex", "python3 -m http.server", "node /src/codex/vite.js", "-zsh", ""] {
            assert!(!agent(line), "{line}");
        }
    }

    #[test]
    fn finds_the_port_of_a_session() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let found = of(&[("mine".into(), std::process::id())]);
        assert!(found["mine"].contains(&port), "{found:?}");
        drop(listener);
        assert!(!of(&[("mine".into(), std::process::id())]).get("mine").is_some_and(|all| all.contains(&port)));
        assert!(of(&[]).is_empty());
    }
}
