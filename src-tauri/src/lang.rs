//! The programs that know a language (`rust-analyzer`, `gopls`, `typescript-language-server`…), for the editor to say
//! what is wrong, complete, and go to where something is defined. They are the user's own: none comes with the app.
//!
//! Here one is found, started in the folder of the project it is about, and its messages are taken from one side to the
//! other as they are (Language Server Protocol: a length, an empty line and a JSON). What they mean is for the editor.
//!
//! To know a project, some of these programs run part of it (`build.rs`, the TypeScript it brings). That is why the
//! page asks once per project before starting any.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

struct Tongue {
    id: &'static str,
    /// Any of them, the best first.
    programs: &'static [(&'static str, &'static [&'static str])],
    /// What is in the folder that a project of this language starts at.
    marks: &'static [&'static str],
    /// How the first one is installed, to be left at the prompt.
    install: &'static str,
}

const STDIO: &[&str] = &["--stdio"];
const KNOWN: &[Tongue] = &[
    Tongue {
        id: "typescript",
        programs: &[("typescript-language-server", STDIO), ("vtsls", STDIO)],
        marks: &["tsconfig.json", "jsconfig.json", "package.json"],
        install: "npm install -g typescript-language-server typescript",
    },
    Tongue {
        id: "python",
        programs: &[
            ("basedpyright-langserver", STDIO),
            ("pyright-langserver", STDIO),
            ("pylsp", &[]),
            ("ruff", &["server"]),
        ],
        marks: &["pyproject.toml", "setup.py", "requirements.txt"],
        install: "npm install -g pyright",
    },
    Tongue {
        id: "rust",
        programs: &[("rust-analyzer", &[])],
        marks: &["Cargo.toml"],
        install: "rustup component add rust-analyzer",
    },
    Tongue {
        id: "go",
        programs: &[("gopls", &[])],
        marks: &["go.work", "go.mod"],
        install: "go install golang.org/x/tools/gopls@latest",
    },
    Tongue {
        id: "c",
        programs: &[("clangd", &[])],
        marks: &["compile_commands.json", "compile_flags.txt", ".clangd"],
        install: if cfg!(windows) {
            "winget install LLVM.LLVM"
        } else if cfg!(target_os = "macos") {
            "xcode-select --install"
        } else {
            "sudo apt install clangd"
        },
    },
    Tongue {
        id: "java",
        programs: &[("jdtls", &[])],
        marks: &["pom.xml", "build.gradle", "build.gradle.kts"],
        install: if cfg!(target_os = "macos") { "brew install jdtls" } else { "" },
    },
    Tongue {
        id: "csharp",
        programs: &[("csharp-ls", &[])],
        marks: &[],
        install: "dotnet tool install --global csharp-ls",
    },
    Tongue {
        id: "php",
        programs: &[("intelephense", STDIO), ("phpactor", &["language-server"])],
        marks: &["composer.json"],
        install: "npm install -g intelephense",
    },
    Tongue { id: "ruby", programs: &[("ruby-lsp", &[])], marks: &["Gemfile"], install: "gem install ruby-lsp" },
    Tongue { id: "swift", programs: &[("sourcekit-lsp", &[])], marks: &["Package.swift"], install: "" },
    Tongue {
        id: "html",
        programs: &[("vscode-html-language-server", STDIO)],
        marks: &[],
        install: "npm install -g vscode-langservers-extracted",
    },
    Tongue {
        id: "css",
        programs: &[("vscode-css-language-server", STDIO)],
        marks: &[],
        install: "npm install -g vscode-langservers-extracted",
    },
    Tongue {
        id: "json",
        programs: &[("vscode-json-language-server", STDIO)],
        marks: &[],
        install: "npm install -g vscode-langservers-extracted",
    },
    Tongue {
        id: "yaml",
        programs: &[("yaml-language-server", STDIO)],
        marks: &[],
        install: "npm install -g yaml-language-server",
    },
    Tongue {
        id: "bash",
        programs: &[("bash-language-server", &["start"])],
        marks: &[],
        install: "npm install -g bash-language-server",
    },
    Tongue {
        id: "lua",
        programs: &[("lua-language-server", &[])],
        marks: &[".luarc.json"],
        install: if cfg!(target_os = "macos") { "brew install lua-language-server" } else { "" },
    },
];

type Launch = (PathBuf, &'static str, &'static [&'static str]);

/// The `PATH` of the user's shell, and where these are left by who installs them even if it is not in it.
fn reach(path: &str) -> String {
    #[cfg(feature = "test-bridge")]
    if let Some(told) = std::env::var_os("CONSOLEFLOW_TEST_LANG") {
        // The suites bring their own, and never find one of this computer.
        return told.to_string_lossy().into_owned();
    }
    let home = dirs::home_dir().unwrap_or_default();
    let more = ["go/bin", ".cargo/bin", ".dotnet/tools"].iter().map(|dir| home.join(dir));
    std::env::join_paths(std::env::split_paths(path).chain(more))
        .map_or_else(|_| path.into(), |all| all.to_string_lossy().into_owned())
}

async fn program(tongue: &Tongue, path: &str) -> Option<Launch> {
    for (name, args) in tongue.programs {
        let Some(found) = crate::agents::on_path(name, path) else { continue };
        // macOS has ones that only open the installer of Apple's tools, until they are there.
        if cfg!(target_os = "macos") && found.starts_with("/usr/bin") && !apple_tools().await {
            continue;
        }
        // `rustup` leaves one with this name that only says that it is not installed.
        if *name == "rust-analyzer" && !answers(&found, path).await {
            continue;
        }
        return Some((found, name, args));
    }
    None
}
async fn apple_tools() -> bool {
    let mut ask = tokio::process::Command::new("/usr/bin/xcode-select");
    ask.arg("-p").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    ask.status().await.is_ok_and(|status| status.success())
}
async fn answers(program: &Path, path: &str) -> bool {
    let mut command = tokio::process::Command::new(program);
    command.arg("--version").env("PATH", path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    matches!(tokio::time::timeout(Duration::from_secs(5), command.status()).await, Ok(Ok(status)) if status.success())
}

#[derive(Debug, Serialize)]
pub struct Listed {
    pub id: &'static str,
    /// The one there is.
    pub program: Option<&'static str>,
    pub install: &'static str,
}
pub async fn list(path: &str) -> Vec<Listed> {
    let path = reach(path);
    let mut all = vec![];
    for tongue in KNOWN {
        let program = program(tongue, &path).await.map(|(_, name, _)| name);
        all.push(Listed { id: tongue.id, program, install: tongue.install });
    }
    all
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Place {
    pub program: &'static str,
    /// The folder it is started in: the highest above the file that is a project of its language, or the whole one.
    pub base: String,
}
/// Whether there is who knows that file, and from where.
pub async fn find(root: &Path, file: &str, id: &str, path: &str) -> Option<Place> {
    let tongue = KNOWN.iter().find(|one| one.id == id)?;
    let (_, program, _) = program(tongue, &reach(path)).await?;
    Some(Place { program, base: base(root, file, tongue.marks)?.to_string_lossy().into_owned() })
}
fn base(root: &Path, file: &str, marks: &[&str]) -> Option<PathBuf> {
    let file = Path::new(file);
    if !file.components().all(|part| matches!(part, Component::Normal(_))) {
        return None;
    }
    // The highest one: the packages of a workspace share the same program, which knows how to tell them apart.
    let highest =
        file.ancestors().skip(1).filter(|now| marks.iter().any(|mark| root.join(now).join(mark).is_file())).last();
    // `join("")` leaves a bar at the end, and it would be another folder for who compares them.
    Some(highest.filter(|now| !now.as_os_str().is_empty()).map_or_else(|| root.to_path_buf(), |now| root.join(now)))
}

// ---------------------------------------------------------------------------------------------------
// The ones that run

struct Running {
    into: UnboundedSender<String>,
    pid: Option<u32>,
}
static RUNNING: Mutex<Option<HashMap<String, Running>>> = Mutex::new(None);
fn running<T>(work: impl FnOnce(&mut HashMap<String, Running>) -> T) -> T {
    work(RUNNING.lock().unwrap_or_else(|broken| broken.into_inner()).get_or_insert_default())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Said {
    Message(String),
    /// It ended, with the last thing it said on the side.
    Ended(String),
}

/// Bigger is not a message of these programs.
const MOST: usize = 64 * 1024 * 1024;

pub async fn start(session: String, base: &Path, id: &str, path: &str, tell: Channel<Said>) -> Result<(), String> {
    let tongue = KNOWN.iter().find(|one| one.id == id).ok_or("NO_LANGUAGE")?;
    let path = reach(path);
    let (program, _, args) = program(tongue, &path).await.ok_or("NO_LANGUAGE")?;
    let mut command = tokio::process::Command::new(program);
    command.args(args).current_dir(base).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // In the suites its folder is the only one, and what they are written in is elsewhere.
    #[cfg(not(feature = "test-bridge"))]
    command.env("PATH", &path);
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let (Some(mut into), Some(out), Some(err)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return Err("no pipes".into());
    };
    let (sender, mut all) = unbounded_channel::<String>();
    running(|now| now.insert(session.clone(), Running { into: sender, pid: child.id() }));
    // It ends when nobody is left to write: `stop` lets go of the other side.
    tokio::spawn(async move {
        while let Some(message) = all.recv().await {
            let whole = format!("Content-Length: {}\r\n\r\n{message}", message.len());
            if into.write_all(whole.as_bytes()).await.is_err() || into.flush().await.is_err() {
                break;
            }
        }
    });
    let last = tokio::spawn(async move {
        let mut lines = BufReader::new(err).lines();
        let mut last = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            if !line.trim().is_empty() {
                last = line.trim().chars().take(400).collect();
            }
        }
        last
    });
    tokio::spawn(async move {
        let mut out = BufReader::new(out);
        while let Some(message) = message(&mut out).await {
            if tell.send(Said::Message(message)).is_err() {
                break;
            }
        }
        let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
        // Whoever holds the other end of this may be a child of its own that stays.
        let last =
            tokio::time::timeout(Duration::from_secs(1), last).await.ok().and_then(Result::ok).unwrap_or_default();
        running(|now| now.remove(&session));
        let _ = tell.send(Said::Ended(last));
    });
    Ok(())
}

/// The next one, or nothing when it ended or does not speak like this.
async fn message(from: &mut (impl AsyncBufReadExt + Unpin)) -> Option<String> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if from.take(8 * 1024).read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            if length.is_some() {
                break;
            }
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse::<usize>().ok().filter(|length| *length <= MOST);
            }
        }
    }
    let mut bytes = vec![0; length?];
    from.read_exact(&mut bytes).await.ok()?;
    String::from_utf8(bytes).ok()
}

pub fn send(session: &str, message: String) -> Result<(), String> {
    running(|now| now.get(session).map(|one| one.into.send(message))).and_then(Result::ok).ok_or_else(|| "ENDED".into())
}

/// Asked to end, and ended if it does not.
pub fn stop(session: &str) {
    let Some(one) = running(|now| now.remove(session)) else { return };
    let tree = one.pid.map(|pid| crate::procs::Table::read().tree(pid)).unwrap_or_default();
    let _ = one.into.send(r#"{"jsonrpc":"2.0","id":"end","method":"shutdown"}"#.into());
    let _ = one.into.send(r#"{"jsonrpc":"2.0","method":"exit"}"#.into());
    drop(one);
    std::thread::sleep(Duration::from_millis(300));
    crate::procs::end(&tree);
}
pub fn stop_all() {
    let all: Vec<u32> = running(|now| now.drain().filter_map(|(_, one)| one.pid).collect());
    if !all.is_empty() {
        let table = crate::procs::Table::read();
        crate::procs::end(&all.into_iter().flat_map(|pid| table.tree(pid)).collect::<Vec<_>>());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_a_project_starts() {
        let root = std::env::temp_dir().join(format!("cf-lang-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("web/src")).unwrap();
        std::fs::create_dir_all(root.join("suelto")).unwrap();
        std::fs::write(root.join("web/package.json"), "{}").unwrap();
        let at = |file: &str| base(&root, file, &["package.json"]);
        assert_eq!(at("web/src/a.ts"), Some(root.join("web")));
        assert_eq!(at("suelto/a.ts"), Some(root.clone()));
        std::fs::write(root.join("package.json"), "{}").unwrap();
        assert_eq!(at("web/src/a.ts").unwrap().to_string_lossy(), root.to_string_lossy());
        assert_eq!(at("a.ts").unwrap().to_string_lossy(), root.to_string_lossy());
        assert_eq!(at("../a.ts"), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn its_messages_are_taken_apart() {
        let text = "Content-Length: 7\r\nContent-Type: x\r\n\r\n{\"a\":1}content-length: 5\r\n\r\n\"ñu\"\n\r\nContent-Length: 2\r\n\r\n{";
        let mut from = BufReader::with_capacity(4, text.as_bytes());
        assert_eq!(message(&mut from).await.as_deref(), Some("{\"a\":1}"));
        assert_eq!(message(&mut from).await.as_deref(), Some("\"ñu\""));
        // The last one was cut.
        assert_eq!(message(&mut from).await, None);
    }

    #[tokio::test]
    async fn who_is_not_there_is_not_asked() {
        assert!(send("nadie", "x".into()).is_err());
        assert!(find(Path::new("/"), "a.x", "klingon", "").await.is_none());
        let ids: std::collections::HashSet<_> = KNOWN.iter().map(|one| one.id).collect();
        assert_eq!(ids.len(), KNOWN.len());
    }
}
