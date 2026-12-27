//! Where the system's `ssh` is, and the servers its own configuration already knows.
//!
//! The connections are the system's: its keys, its agent, its `known_hosts` and its questions, which it asks in the
//! terminal. Nothing here opens one, and no key or password goes through the app. Of `~/.ssh/config` only the names
//! are read, to offer them: what each one means is for `ssh` to say.

use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct Ssh {
    pub program: Option<String>,
    /// The one that copies files, which comes with it.
    pub copier: Option<String>,
    pub hosts: Vec<Host>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Host {
    pub alias: String,
    /// As far as its own block says it; empty when it says nothing.
    pub address: String,
}

/// `path` is the one of the user's shell.
pub fn look(path: &str) -> Ssh {
    let (program, file) = own(path);
    let mut hosts = vec![];
    if let Some(file) = file {
        let base = file.parent().map(Path::to_path_buf).unwrap_or_default();
        read(&file, &base, 0, &mut hosts);
    }
    let copier =
        program.as_deref().and_then(Path::parent).and_then(|dir| crate::agents::on_path("scp", &dir.to_string_lossy()));
    let text = |found: PathBuf| found.to_string_lossy().into_owned();
    Ssh { program: program.map(text), copier: copier.map(text), hosts }
}

fn own(path: &str) -> (Option<PathBuf>, Option<PathBuf>) {
    // The suites bring a program and a configuration of their own, in one folder.
    #[cfg(feature = "test-bridge")]
    if let Some(told) = std::env::var_os("CONSOLEFLOW_TEST_SSH").map(PathBuf::from) {
        return (crate::agents::on_path("ssh", &told.to_string_lossy()), Some(told.join("config")));
    }
    (find(path), dirs::home_dir().map(|home| home.join(".ssh/config")))
}

fn find(path: &str) -> Option<PathBuf> {
    if let Some(found) = crate::agents::on_path("ssh", path) {
        return Some(found);
    }
    let mut usual: Vec<PathBuf> = vec![];
    if cfg!(windows) {
        // The one of Windows, and the one Git brings.
        let at = |name: &str, rest: &str| std::env::var_os(name).map(|root| PathBuf::from(root).join(rest));
        usual.extend(at("SystemRoot", r"System32\OpenSSH\ssh.exe"));
        usual.extend(at("ProgramFiles", r"Git\usr\bin\ssh.exe"));
        usual.extend(at("LOCALAPPDATA", r"Programs\Git\usr\bin\ssh.exe"));
    } else {
        usual.push("/usr/bin/ssh".into());
    }
    usual.into_iter().find(|file| file.is_file())
}

const MOST: usize = 500;

fn read(file: &Path, base: &Path, depth: usize, hosts: &mut Vec<Host>) {
    // A configuration is small: what is not is something else.
    if depth > 4 || !std::fs::metadata(file).is_ok_and(|m| m.is_file() && m.len() < 1024 * 1024) {
        return;
    }
    let Ok(text) = std::fs::read(file) else { return };
    let mut block: Vec<String> = vec![];
    let (mut name, mut user, mut port) = (String::new(), String::new(), String::new());
    let close =
        |block: &mut Vec<String>, name: &mut String, user: &mut String, port: &mut String, hosts: &mut Vec<Host>| {
            for alias in block.drain(..) {
                if hosts.len() >= MOST || hosts.iter().any(|one| one.alias == alias) {
                    continue;
                }
                let mut address = String::new();
                if !user.is_empty() {
                    address = format!("{user}@");
                }
                address += if name.is_empty() { &alias } else { name };
                if !port.is_empty() && port != "22" {
                    address += &format!(":{port}");
                }
                // One that is only its name says nothing new.
                let address = if address == alias { String::new() } else { address };
                hosts.push(Host { alias, address });
            }
            name.clear();
            user.clear();
            port.clear();
        };
    for line in String::from_utf8_lossy(&text).lines() {
        let line = line.trim();
        let Some(end) = line.find(|c: char| c.is_whitespace() || c == '=') else { continue };
        if line.starts_with('#') {
            continue;
        }
        let said = words(line[end..].trim_start().trim_start_matches('='));
        // What is said first is what counts, as for `ssh`.
        let first = |into: &mut String| {
            if into.is_empty() {
                *into = said.first().cloned().unwrap_or_default();
            }
        };
        match line[..end].to_ascii_lowercase().as_str() {
            "host" => {
                close(&mut block, &mut name, &mut user, &mut port, hosts);
                block = said.into_iter().filter(|one| is_name(one)).collect();
            }
            "match" => close(&mut block, &mut name, &mut user, &mut port, hosts),
            "hostname" => first(&mut name),
            "user" => first(&mut user),
            "port" => first(&mut port),
            "include" => {
                for one in said {
                    for file in included(&one, base) {
                        read(&file, base, depth + 1, hosts);
                    }
                }
            }
            _ => {}
        }
    }
    close(&mut block, &mut name, &mut user, &mut port, hosts);
}

/// A server, and not a pattern that many match.
fn is_name(word: &str) -> bool {
    !word.starts_with('-') && word.chars().all(|c| c.is_ascii_alphanumeric() || "._-:%@".contains(c))
}

fn words(text: &str) -> Vec<String> {
    let mut all = vec![];
    let mut now = String::new();
    let mut quoted = false;
    for c in text.chars() {
        match c {
            '"' => quoted = !quoted,
            '#' if !quoted && now.is_empty() => break,
            c if c.is_whitespace() && !quoted => {
                if !now.is_empty() {
                    all.push(std::mem::take(&mut now));
                }
            }
            c => now.push(c),
        }
    }
    if !now.is_empty() {
        all.push(now);
    }
    all
}

/// The files an `Include` names: from the folder of the configuration, and with `*` only in the last part.
fn included(said: &str, base: &Path) -> Vec<PathBuf> {
    let path = match said.strip_prefix("~/") {
        Some(rest) => dirs::home_dir().unwrap_or_default().join(rest),
        None => base.join(said),
    };
    let Some(name) = path.file_name().map(|name| name.to_string_lossy().into_owned()) else { return vec![] };
    if !name.contains(['*', '?']) {
        return vec![path];
    }
    let like = regex::escape(&name).replace(r"\*", ".*").replace(r"\?", ".");
    let Ok(like) = regex::Regex::new(&format!("^{like}$")) else { return vec![] };
    let Some(Ok(folder)) = path.parent().map(std::fs::read_dir) else { return vec![] };
    let mut all: Vec<PathBuf> = folder
        .flatten()
        .filter(|one| {
            let name = one.file_name().to_string_lossy().into_owned();
            // As a shell does: what is hidden has to be named.
            like.is_match(&name) && !name.starts_with('.')
        })
        .map(|one| one.path())
        .take(200)
        .collect();
    all.sort();
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts(files: &[(&str, &str)]) -> Vec<(String, String)> {
        let folder = std::env::temp_dir().join(format!("consoleflow-ssh-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(folder.join("mas")).unwrap();
        for (name, text) in files {
            std::fs::write(folder.join(name), text).unwrap();
        }
        let mut all = vec![];
        read(&folder.join("config"), &folder, 0, &mut all);
        std::fs::remove_dir_all(&folder).unwrap();
        all.into_iter().map(|one| (one.alias, one.address)).collect()
    }
    fn pair(alias: &str, address: &str) -> (String, String) {
        (alias.into(), address.into())
    }

    #[test]
    fn the_servers_of_a_configuration() {
        let text = "# mine\nUser nadie\n\nHost web web2 *.interno !otro\n  HostName 10.0.0.4\n  User ana\n  Port 2222\n\nhost=\"solo\"\nHost *\n  ServerAliveInterval 30\nMatch host x\n  User z\nHost git # the forge\n\tHostname = git.example.com\n\tPort 22\n";
        assert_eq!(
            hosts(&[("config", text)]),
            [
                pair("web", "ana@10.0.0.4:2222"),
                pair("web2", "ana@10.0.0.4:2222"),
                pair("solo", ""),
                pair("git", "git.example.com")
            ]
        );
    }

    #[test]
    fn the_ones_of_the_files_it_includes() {
        let files = [
            ("config", "Include mas/*.conf\nHost uno\n  HostName a\nHost dos\n  HostName repetido\n"),
            ("mas/b.conf", "Host dos\n  HostName b\n"),
            ("mas/c.txt", "Host tres\n"),
            // Itself, again: it ends.
            ("mas/a.conf", "Include mas/a.conf\nHost cero\n"),
        ];
        assert_eq!(hosts(&files), [pair("cero", ""), pair("dos", "b"), pair("uno", "a")]);
    }

    #[test]
    fn nothing_that_could_be_an_option_is_a_server() {
        assert_eq!(hosts(&[("config", "Host -oProxyCommand=x \"a b\" $(x) bien\n")]), [pair("bien", "")]);
        assert_eq!(hosts(&[]), []);
    }
}
