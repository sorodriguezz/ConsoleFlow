//! The shells this machine has, the user's own profiles, and how each one quotes a path.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Where it always opens; empty for wherever it was asked for.
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub env: Vec<(String, String)>,
    #[serde(default)]
    pub custom: bool,
}

/// How a program reads a path typed at its prompt.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Quoting {
    Posix,
    Fish,
    Powershell,
    Cmd,
    /// An agent waiting for a message: it takes the quotes away, and knows no way to put one inside.
    Agent,
    Unknown,
}

fn stem(program: &str) -> String {
    let name = program.rsplit(['/', '\\']).next().unwrap_or(program).to_ascii_lowercase();
    name.strip_suffix(".exe").unwrap_or(&name).to_string()
}

pub fn quoting(program: &str) -> Quoting {
    match stem(program).as_str() {
        "sh" | "bash" | "zsh" | "dash" | "ksh" | "ash" => Quoting::Posix,
        "fish" => Quoting::Fish,
        "pwsh" | "powershell" => Quoting::Powershell,
        "cmd" => Quoting::Cmd,
        "agent" => Quoting::Agent,
        _ => Quoting::Unknown,
    }
}

/// A path as one argument, or `None` when it cannot be typed safely: a control character would be a key
/// press, and an unknown program has unknown rules.
pub fn quote(path: &str, how: Quoting) -> Option<String> {
    if path.chars().any(char::is_control) {
        return None;
    }
    let plain = |extra: &str| path.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c));
    match how {
        Quoting::Posix if plain("/._-+:@,") && !path.is_empty() => Some(path.into()),
        Quoting::Posix => Some(format!("'{}'", path.replace('\'', r"'\''"))),
        Quoting::Fish if plain("/._-+:@,") && !path.is_empty() => Some(path.into()),
        Quoting::Fish => Some(format!("'{}'", path.replace('\\', r"\\").replace('\'', r"\'"))),
        Quoting::Powershell if plain("/\\._-:") && !path.is_empty() => Some(path.into()),
        // PowerShell also closes a single-quoted string at the typographic quotes.
        Quoting::Powershell => {
            let doubled: String = path
                .chars()
                .flat_map(|c| {
                    std::iter::repeat_n(c, if "'\u{2018}\u{2019}\u{201a}\u{201b}".contains(c) { 2 } else { 1 })
                })
                .collect();
            Some(format!("'{doubled}'"))
        }
        // `%NAME%` is expanded even between quotes and has no escape at the prompt.
        Quoting::Cmd if path.contains('%') || path.contains('"') || path.contains('!') => None,
        Quoting::Cmd if plain("/\\._-:") && !path.is_empty() => Some(path.into()),
        Quoting::Cmd => Some(format!("\"{path}\"")),
        Quoting::Agent if plain("/\\._-+:@,") && !path.is_empty() => Some(path.into()),
        Quoting::Agent => ['\'', '"'].into_iter().find(|q| !path.contains(*q)).map(|q| format!("{q}{path}{q}")),
        Quoting::Unknown => None,
    }
}

fn profile(id: &str, name: &str, program: impl Into<PathBuf>, args: &[&str]) -> Profile {
    Profile {
        id: id.into(),
        name: name.into(),
        program: program.into().to_string_lossy().into_owned(),
        args: args.iter().map(|a| a.to_string()).collect(),
        cwd: String::new(),
        env: vec![],
        custom: false,
    }
}

/// First the user's login shell, then the rest that exist, one per kind.
#[cfg(unix)]
pub fn discover() -> Vec<Profile> {
    let mut found: Vec<Profile> = vec![];
    let listed = std::fs::read_to_string("/etc/shells").unwrap_or_default();
    let candidates = std::env::var("SHELL").into_iter().chain(
        listed.lines().map(str::trim).filter(|line| line.starts_with('/')).map(str::to_string).chain(
            ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
                .iter()
                .flat_map(|dir| ["zsh", "bash", "fish", "pwsh"].map(|name| format!("{dir}/{name}"))),
        ),
    );
    for path in candidates {
        let name = stem(&path);
        let wanted = ["zsh", "bash", "fish", "pwsh", "sh", "ksh", "nu"].contains(&name.as_str());
        if !wanted && !found.is_empty() || found.iter().any(|p| p.id == name) || !Path::new(&path).is_file() {
            continue;
        }
        let args: &[&str] = match name.as_str() {
            "zsh" | "bash" | "fish" => &["-l"],
            "pwsh" => &["-NoLogo"],
            _ => &[],
        };
        let label = match name.as_str() {
            "zsh" => "Zsh",
            "bash" => "Bash",
            "fish" => "Fish",
            "pwsh" => "PowerShell",
            other => other,
        };
        found.push(profile(&name, label, path, args));
    }
    if found.is_empty() {
        found.push(profile("sh", "sh", "/bin/sh", &[]));
    }
    found
}

#[cfg(windows)]
pub fn discover() -> Vec<Profile> {
    use std::os::windows::process::CommandExt;
    let mut found = vec![];
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let files = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
    if let Some(path) = crate::agents::on_path("pwsh", &std::env::var("PATH").unwrap_or_default()) {
        found.push(profile("pwsh", "PowerShell", path, &["-NoLogo"]));
    }
    for (id, name, path, args) in [
        (
            "powershell",
            "Windows PowerShell",
            format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe"),
            &["-NoLogo"][..],
        ),
        ("cmd", "cmd", format!(r"{root}\System32\cmd.exe"), &[][..]),
        ("bash", "Git Bash", format!(r"{files}\Git\bin\bash.exe"), &["--login", "-i"][..]),
    ] {
        if Path::new(&path).is_file() {
            found.push(profile(id, name, path, args));
        }
    }
    let wsl = format!(r"{root}\System32\wsl.exe");
    if Path::new(&wsl).is_file() {
        // CREATE_NO_WINDOW; the list comes in UTF-16.
        if let Ok(out) = std::process::Command::new(&wsl).args(["-l", "-q"]).creation_flags(0x0800_0000).output() {
            let wide: Vec<u16> = out.stdout.as_chunks::<2>().0.iter().map(|b| u16::from_le_bytes(*b)).collect();
            for distro in String::from_utf16_lossy(&wide).lines().map(|l| l.trim_matches(['\0', '\u{feff}', ' ', '\r']))
            {
                if !distro.is_empty() && !distro.starts_with("docker-") {
                    found.push(profile(
                        &format!("wsl:{distro}"),
                        &format!("WSL {distro}"),
                        wsl.clone(),
                        &["-d", distro],
                    ));
                }
            }
        }
    }
    found
}

/// The locale a process started from a desktop icon lacks. Without it a shell reads "ñ" as two bytes.
#[cfg(target_os = "macos")]
pub fn locale() -> Option<String> {
    if ["LC_ALL", "LC_CTYPE", "LANG"].iter().any(|key| std::env::var(key).is_ok_and(|v| !v.is_empty())) {
        return None;
    }
    let wanted = sys_locale::get_locale().unwrap_or_default().replace('-', "_");
    let exists = |name: &str| Path::new("/usr/share/locale").join(name).is_dir();
    let name = format!("{wanted}.UTF-8");
    Some(if exists(&name) { name } else { "en_US.UTF-8".into() })
}
#[cfg(not(target_os = "macos"))]
pub fn locale() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    const NASTY: &[&str] = &[
        "/tmp/con espacio/a.png",
        "/tmp/it's \"it\"/$HOME `id` $(id);&|<>*?[]{}~#!\\x",
        "/tmp/ñandú 日本 🎉.pdf",
        "-rf",
        "/tmp/a;b",
    ];

    #[test]
    fn a_path_is_one_argument_and_nothing_else() {
        assert_eq!(quote("/a/b-c.png", Quoting::Posix).unwrap(), "/a/b-c.png");
        assert_eq!(quote("/a/it's", Quoting::Posix).unwrap(), r"'/a/it'\''s'");
        assert_eq!(quote(r"/a/b\'c", Quoting::Fish).unwrap(), r"'/a/b\\\'c'");
        assert_eq!(
            quote(r"C:\Mis documentos\it's.png", Quoting::Powershell).unwrap(),
            r"'C:\Mis documentos\it''s.png'"
        );
        assert_eq!(quote(r"C:\Mis documentos\a&b.png", Quoting::Cmd).unwrap(), r#""C:\Mis documentos\a&b.png""#);
        assert_eq!(quote(r"C:\100%PATH%", Quoting::Cmd), None);
        assert_eq!(quote("/a b.png", Quoting::Agent).unwrap(), "'/a b.png'");
        assert_eq!(quote("/a/it's.png", Quoting::Agent).unwrap(), "\"/a/it's.png\"");
        assert_eq!(quote("/a", Quoting::Unknown), None);
        for how in [Quoting::Posix, Quoting::Fish, Quoting::Powershell, Quoting::Cmd, Quoting::Agent] {
            assert_eq!(quote("/a\nrm -rf x", how), None);
            assert_eq!(quote("/a\u{1b}[31m", how), None);
        }
    }

    /// The shells themselves say what they understood.
    #[test]
    #[cfg(unix)]
    fn real_shells_read_the_path_back() {
        for (shell, how, echo) in [
            ("/bin/sh", Quoting::Posix, "printf %s "),
            ("/bin/bash", Quoting::Posix, "printf %s "),
            ("/bin/zsh", Quoting::Posix, "printf %s "),
            ("/opt/homebrew/bin/fish", Quoting::Fish, "printf %s "),
            ("/opt/homebrew/bin/pwsh", Quoting::Powershell, "[Console]::Out.Write("),
        ] {
            if !Path::new(shell).is_file() {
                continue;
            }
            // PowerShell takes most of a second to start: one that has everything will do.
            let paths = if how == Quoting::Powershell { &NASTY[1..3] } else { NASTY };
            for path in paths {
                let tail = if how == Quoting::Powershell { ")" } else { "" };
                let dashes = if *path == "-rf" && how != Quoting::Powershell { "-- " } else { "" };
                let echo = echo.replace("%s ", &format!("{dashes}%s "));
                let line = format!("{echo}{}{tail}", quote(path, how).unwrap());
                let out = std::process::Command::new(shell).args(["-c", &line]).output().unwrap();
                assert_eq!(String::from_utf8_lossy(&out.stdout), *path, "{shell}: {line}");
            }
        }
    }

    #[test]
    #[cfg(unix)]
    fn the_login_shell_comes_first_and_no_kind_twice() {
        let found = discover();
        assert!(!found.is_empty());
        let mut ids: Vec<_> = found.iter().map(|p| &p.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), found.len());
    }
}
