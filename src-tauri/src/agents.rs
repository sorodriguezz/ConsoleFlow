//! The command-line agents: which are installed, how each is started in a terminal, and what they say
//! about themselves.
//!
//! An agent keeps its own interface and its own sign-in; no credential of theirs is read. What changes
//! from one to another is how much is known while it works:
//!
//! * **Claude Code** gets, for the sessions opened here and only those, hooks passed with `--settings`.
//!   Its own configuration is not touched. They arrive at a loopback server that exists while there are
//!   such sessions, each with a token of its own.
//! * **The others** run in the terminal as they are: only their start and their end are certain.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::OnceCell;

use crate::attention::{Attention, Kind, Source};
use crate::contracts::{Approval, ToolRequest};

pub struct CliAdapter {
    pub id: &'static str,
    pub name: &'static str,
    pub command: &'static str,
    /// Its events arrive through hooks when it runs in a terminal.
    pub hooks: bool,
}

pub const KNOWN: &[CliAdapter] = &[
    CliAdapter { id: "claude", name: "Claude Code", command: "claude", hooks: true },
    CliAdapter { id: "codex", name: "Codex CLI", command: "codex", hooks: false },
    CliAdapter { id: "opencode", name: "OpenCode", command: "opencode", hooks: false },
    CliAdapter { id: "agy", name: "Antigravity CLI", command: "agy", hooks: false },
    CliAdapter { id: "gemini", name: "Gemini CLI", command: "gemini", hooks: false },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cli {
    pub id: String,
    pub name: String,
    pub path: Option<String>,
    pub version: Option<String>,
    /// `hooks`, `terminal`: what is known while it runs in a terminal.
    pub terminal: &'static str,
    pub custom: bool,
}

/// `PATH` as the user's own shell leaves it: an app opened from an icon inherits almost nothing.
pub async fn login_path() -> &'static str {
    static PATH: OnceCell<String> = OnceCell::const_new();
    PATH.get_or_init(|| async {
        let inherited = std::env::var("PATH").unwrap_or_default();
        #[cfg(unix)]
        {
            const MARK: &str = "__CONSOLEFLOW_PATH__";
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            let ask = format!("printf '%s%s%s' {MARK} \"$PATH\" {MARK}");
            let ask = if shell.ends_with("fish") {
                format!("printf '%s%s%s' {MARK} (string join : $PATH) {MARK}")
            } else {
                ask
            };
            let run = tokio::process::Command::new(&shell)
                .args(["-l", "-i", "-c", &ask])
                .stdin(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true)
                .output();
            if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(6), run).await {
                let text = String::from_utf8_lossy(&out.stdout).into_owned();
                if let Some(path) = text.split(MARK).nth(1).filter(|path| !path.is_empty()) {
                    return path.to_string();
                }
            }
        }
        inherited
    })
    .await
}

/// The program a name stands for, in the order of `path`.
pub fn on_path(name: &str, path: &str) -> Option<PathBuf> {
    let names: Vec<String> = if cfg!(windows) {
        ["exe", "cmd", "bat"].iter().map(|ext| format!("{name}.{ext}")).collect()
    } else {
        vec![name.to_string()]
    };
    std::env::split_paths(path)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)).collect::<Vec<_>>())
        .find(|file| runs(file))
}

fn runs(file: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    file.is_file()
}

pub async fn version(program: &Path) -> Option<String> {
    let mut command = tokio::process::Command::new(program);
    command.arg("--version").stdin(std::process::Stdio::null()).kill_on_drop(true);
    command.env("PATH", login_path().await);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let out = tokio::time::timeout(Duration::from_secs(10), command.output()).await.ok()?.ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().find(|line| line.chars().any(|c| c.is_ascii_digit()))?;
    Some(line.trim().chars().take(60).collect())
}

/// Where their installers leave them. One installed while the app is open may be in a folder that the
/// `PATH` read at the start does not have yet.
fn usual() -> Vec<PathBuf> {
    let home = dirs::home_dir().unwrap_or_default();
    let mut all: Vec<PathBuf> =
        [".local/bin", ".claude/local", ".opencode/bin", ".bun/bin"].iter().map(|dir| home.join(dir)).collect();
    if cfg!(windows) {
        all.extend(std::env::var_os("APPDATA").map(|dir| PathBuf::from(dir).join("npm")));
    } else {
        all.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    all
}

/// The program of an agent: the one the user said, and no other in its place; or the one there is.
pub async fn find(adapter: &CliAdapter, chosen: &HashMap<String, String>) -> Option<PathBuf> {
    if let Some(file) = chosen.get(adapter.id).filter(|p| !p.is_empty()) {
        return Some(PathBuf::from(file)).filter(|f| runs(f));
    }
    on_path(adapter.command, login_path().await).or_else(|| {
        let usual = std::env::join_paths(usual()).ok()?;
        on_path(adapter.command, &usual.to_string_lossy())
    })
}

/// `chosen` are the paths the user corrected, by agent. Without `ask` it only looks for the files: nothing
/// of theirs is run, and their version is not known.
pub async fn detect(chosen: &HashMap<String, String>, custom: &[(String, String)], ask: bool) -> Vec<Cli> {
    let known = KNOWN.iter().map(|adapter| async move {
        let file = find(adapter, chosen).await;
        let version = match &file {
            Some(file) if ask => version(file).await,
            _ => None,
        };
        Cli {
            id: adapter.id.into(),
            name: adapter.name.into(),
            path: file.map(|f| f.to_string_lossy().into_owned()),
            version,
            terminal: if adapter.hooks { "hooks" } else { "terminal" },
            custom: false,
        }
    });
    let mut all = futures_util::future::join_all(known).await;
    for (name, file) in custom {
        let there = runs(Path::new(file));
        all.push(Cli {
            id: format!("custom:{name}"),
            name: name.clone(),
            path: there.then(|| file.clone()),
            version: if there && ask { version(Path::new(file)).await } else { None },
            terminal: "terminal",
            custom: true,
        });
    }
    all
}

// ---------------------------------------------------------------------------------------------------
// Claude Code's hooks

const EVENTS: &[&str] = &[
    "PermissionRequest",
    "Notification",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
    "SubagentStart",
    "SubagentStop",
    "StopFailure",
    "Interrupt",
    "SessionEnd",
];

/// What a session is doing, as its agent tells it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub session_id: String,
    pub run_id: String,
    /// Its own name for the conversation, the one that brings it back.
    pub conversation: String,
    /// `ready`, `working`, `waiting`, `completed`, `failed`, `ended`.
    pub state: &'static str,
    pub task: String,
    pub since: i64,
    pub last_activity: i64,
    /// The tool it is using now, and on what.
    pub doing: Option<(String, String)>,
    /// What this turn has written, by file.
    pub edits: Vec<Edited>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Edited {
    pub path: String,
    pub added: usize,
    pub removed: usize,
}

/// What a tool works on, in a few words.
fn target(body: &Value) -> String {
    let input = &body["tool_input"];
    let found = ["description", "command", "file_path", "notebook_path", "pattern", "query", "url", "path", "skill"]
        .iter()
        .find_map(|key| input[*key].as_str());
    let line = found.unwrap_or_default().lines().next().unwrap_or_default();
    let inside = Path::new(line)
        .strip_prefix(body["cwd"].as_str().unwrap_or("/"))
        .ok()
        .map(|p| p.to_string_lossy().into_owned());
    inside.unwrap_or_else(|| line.to_string()).chars().take(160).collect()
}

/// The lines a tool put in and took out of a file. Its own account of it when there is one.
fn edited(body: &Value) -> Option<Edited> {
    let input = &body["tool_input"];
    let path = match body["tool_name"].as_str()? {
        "Edit" | "Write" | "MultiEdit" => input["file_path"].as_str()?,
        "NotebookEdit" => input["notebook_path"].as_str()?,
        _ => return None,
    };
    let count = |hunks: &mut dyn Iterator<Item = &str>| {
        hunks.fold((0, 0), |(more, less), line| {
            (more + usize::from(line.starts_with('+')), less + usize::from(line.starts_with('-')))
        })
    };
    let said = body["tool_response"]["structuredPatch"].as_array().filter(|patch| !patch.is_empty());
    let (added, removed) = match (said, input["old_string"].as_str(), input["new_string"].as_str()) {
        (Some(patch), ..) => count(
            &mut patch.iter().flat_map(|hunk| hunk["lines"].as_array().into_iter().flatten()).filter_map(Value::as_str),
        ),
        (None, Some(old), Some(new)) => {
            count(&mut crate::patch::hunks(old, new).iter().flat_map(|hunk| hunk.lines.iter().map(String::as_str)))
        }
        _ => (input["content"].as_str().or(input["new_source"].as_str()).map_or(0, |text| text.lines().count()), 0),
    };
    let path = Path::new(path)
        .strip_prefix(body["cwd"].as_str().unwrap_or("/"))
        .map_or_else(|_| path.to_string(), |p| p.to_string_lossy().into_owned());
    Some(Edited { path, added, removed })
}

struct Watched {
    project: String,
    session: String,
    status: AgentStatus,
    subagents: HashSet<String>,
    /// Requests on screen: the notice, the tool and its input, to recognise the one that went ahead.
    pending: Vec<(String, Value)>,
}

type StatusListener = Box<dyn Fn(&AgentStatus) + Send + Sync>;

pub struct Hooks {
    attention: Arc<Attention>,
    port: OnceCell<u16>,
    sessions: Mutex<HashMap<String, Watched>>,
    listener: OnceLock<StatusListener>,
}

/// What a session needs to be started with.
pub struct Hooked {
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub token: String,
}

const TOKEN_VAR: &str = "CONSOLEFLOW_HOOK_TOKEN";

/// The settings of one session. The token is not in them, only the name of the variable that has it.
fn settings(port: u16) -> Value {
    let hook = json!({
        "type": "http",
        "url": format!("http://127.0.0.1:{port}/hook"),
        "headers": { "Authorization": format!("Bearer ${TOKEN_VAR}") },
        "allowedEnvVars": [TOKEN_VAR],
        // A person may take a day to answer.
        "timeout": 86_400,
    });
    let events: serde_json::Map<String, Value> =
        EVENTS.iter().map(|event| (event.to_string(), json!([{ "hooks": [hook] }]))).collect();
    json!({ "hooks": events })
}

impl Hooks {
    pub fn new(attention: Arc<Attention>) -> Arc<Self> {
        Arc::new(Hooks { attention, port: OnceCell::new(), sessions: Mutex::default(), listener: OnceLock::new() })
    }

    pub fn listen(&self, listener: StatusListener) {
        let _ = self.listener.set(listener);
    }

    fn sessions(&self) -> std::sync::MutexGuard<'_, HashMap<String, Watched>> {
        self.sessions.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub async fn watch(self: &Arc<Self>, project: &str, session: &str) -> Result<Hooked, String> {
        let port = *self
            .port
            .get_or_try_init(|| async {
                let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
                let port = listener.local_addr().map_err(|e| e.to_string())?.port();
                let hooks = self.clone();
                tokio::spawn(async move {
                    while let Ok((stream, _)) = listener.accept().await {
                        let hooks = hooks.clone();
                        tokio::spawn(async move { hooks.serve(stream).await });
                    }
                });
                Ok::<u16, String>(port)
            })
            .await?;
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let now = crate::db::now();
        let status = AgentStatus {
            session_id: session.into(),
            run_id: String::new(),
            conversation: String::new(),
            state: "ready",
            task: String::new(),
            since: now,
            last_activity: now,
            doing: None,
            edits: vec![],
        };
        self.sessions().insert(
            token.clone(),
            Watched {
                project: project.into(),
                session: session.into(),
                status,
                subagents: HashSet::new(),
                pending: vec![],
            },
        );
        Ok(Hooked {
            args: vec!["--settings".into(), settings(port).to_string()],
            env: vec![(TOKEN_VAR.into(), token.clone())],
            token,
        })
    }

    /// The process ended: whatever it was asking for no longer matters.
    pub fn forget(&self, token: &str) {
        let Some(mut watched) = self.sessions().remove(token) else { return };
        watched.status.state = "ended";
        watched.status.last_activity = crate::db::now();
        if let Some(listener) = self.listener.get() {
            listener(&watched.status);
        }
        let session = watched.session;
        self.attention.resolve_where("ended", |n| n.source.session_id == session && n.request.is_some());
    }

    /// The user took that request off the tray: its agent is no longer one that waits for them.
    pub fn ignored(&self, notice: &str) {
        let whose = |(_, watched): &(&String, &Watched)| watched.pending.iter().any(|(id, _)| id == notice);
        let token = self.sessions().iter().find(whose).map(|(token, _)| token.clone());
        let Some(token) = token else { return };
        self.update(&token, |watched| {
            watched.pending.retain(|(id, _)| id != notice);
            if watched.pending.is_empty() && watched.status.state == "waiting" {
                watched.status.state = "working";
            }
        });
    }

    /// Changes a session's status and tells the window. Answers what a notice about it needs.
    fn update(&self, token: &str, change: impl FnOnce(&mut Watched)) -> Option<Source> {
        let mut sessions = self.sessions();
        let watched = sessions.get_mut(token)?;
        watched.status.last_activity = crate::db::now();
        change(watched);
        let status = watched.status.clone();
        let source = Source {
            project_id: watched.project.clone(),
            session_id: watched.session.clone(),
            run_id: watched.status.run_id.clone(),
            request_id: None,
            origin: "claude".into(),
        };
        drop(sessions);
        if let Some(listener) = self.listener.get() {
            listener(&status);
        }
        Some(source)
    }

    async fn serve(self: Arc<Self>, mut stream: TcpStream) {
        let read = tokio::time::timeout(Duration::from_secs(10), read_request(&mut stream)).await;
        let Ok(Some((token, body))) = read else {
            let _ =
                stream.write_all(b"HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
            return;
        };
        if !self.sessions().contains_key(&token) {
            let _ =
                stream.write_all(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
            return;
        }
        let answer = self.event(&token, &body, &mut stream).await;
        let body = answer.map(|value| value.to_string()).unwrap_or_default();
        let head = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = stream.write_all(head.as_bytes()).await;
    }

    async fn event(&self, token: &str, body: &Value, stream: &mut TcpStream) -> Option<Value> {
        let text = |key: &str| body[key].as_str().unwrap_or_default().to_string();
        let run = text("prompt_id");
        // It changes when the agent clears its screen or goes back to another one.
        let conversation = text("session_id");
        if !conversation.is_empty() {
            if let Some(watched) = self.sessions().get_mut(token) {
                watched.status.conversation = conversation;
            }
        }
        match body["hook_event_name"].as_str()? {
            "UserPromptSubmit" => {
                self.clear(token, "cli", |_| true);
                self.update(token, |watched| {
                    let status = &mut watched.status;
                    status.state = "working";
                    status.run_id = if run.is_empty() { uuid::Uuid::new_v4().to_string() } else { run };
                    status.task = text("prompt")
                        .lines()
                        .find(|l| !l.trim().is_empty())
                        .unwrap_or_default()
                        .chars()
                        .take(160)
                        .collect();
                    status.since = crate::db::now();
                    status.doing = None;
                    status.edits.clear();
                });
            }
            "PreToolUse" => {
                // A question stops whoever asked it. If it goes on to something else, it was answered, or left.
                let who = body["agent_id"].clone();
                self.clear(token, "cli", |asked| asked["question"].is_string() && asked["agent"] == who);
                self.update(token, |watched| {
                    watched.status.doing = Some((text("tool_name"), target(body)));
                    if watched.pending.is_empty() {
                        watched.status.state = "working";
                    }
                });
            }
            "PermissionRequest" => return self.permission(token, body, stream).await,
            "PostToolUse" | "PostToolUseFailure" => {
                // It ran, so it was allowed: here or in the terminal. With two alike, the older one.
                let ran = json!([body["tool_name"], body["tool_input"]]);
                let mut found = false;
                self.clear(token, "cli", |asked| {
                    // What was answered to a question comes back inside of it: it no longer reads the same.
                    let question = asked["question"].is_string()
                        && asked["question"] == body["tool_name"]
                        && asked["agent"] == body["agent_id"];
                    let this = !found && (question || *asked == ran);
                    found |= this;
                    this
                });
                let wrote = if body["hook_event_name"] == "PostToolUse" { edited(body) } else { None };
                self.update(token, |watched| {
                    let status = &mut watched.status;
                    status.state = if watched.pending.is_empty() { "working" } else { "waiting" };
                    status.doing = None;
                    if let Some(one) = wrote {
                        if let Some(before) = status.edits.iter_mut().find(|before| before.path == one.path) {
                            before.added += one.added;
                            before.removed += one.removed;
                        } else if status.edits.len() < 500 {
                            status.edits.push(one);
                        }
                    }
                });
            }
            "Notification"
                if text("notification_type").starts_with("elicitation")
                    && text("notification_type").ends_with("dialog") =>
            {
                let mut source = self.update(token, |watched| watched.status.state = "waiting")?;
                source.request_id = Some(uuid::Uuid::new_v4().to_string());
                if let Some(notice) = self.attention.point(source, Kind::Question, text("message"), None) {
                    self.update(token, |watched| watched.pending.push((notice.id, json!("elicitation"))));
                }
            }
            "Notification" if text("notification_type").starts_with("elicitation") => {
                self.clear(token, "cli", |asked| asked == "elicitation");
            }
            "SubagentStart" | "SubagentStop" => {
                if let Some(watched) = self.sessions().get_mut(token) {
                    if let Some(id) = body["agent_id"].as_str() {
                        if body["hook_event_name"] == "SubagentStart" {
                            watched.subagents.insert(id.to_string());
                        } else {
                            watched.subagents.remove(id);
                        }
                    }
                }
            }
            "Stop" => {
                self.clear(token, "cli", |_| true);
                let mut finished = false;
                let source = self.update(token, |watched| {
                    let active = body["background_tasks"]
                        .as_array()
                        .map_or_else(|| !watched.subagents.is_empty(), |tasks| !tasks.is_empty());
                    let status = &mut watched.status;
                    status.doing = None;
                    if active {
                        status.state = "working";
                    } else if !status.run_id.is_empty() && matches!(status.state, "working" | "waiting") {
                        status.state = "completed";
                        finished = true;
                    }
                })?;
                if finished {
                    self.attention.point(source, Kind::Finished, "Claude Code".into(), None);
                }
            }
            "StopFailure" => {
                self.clear(token, "cli", |_| true);
                let source =
                    self.update(token, |watched| (watched.status.state, watched.status.doing) = ("failed", None))?;
                self.attention.point(source, Kind::Failed, text("error"), None);
            }
            "Interrupt" => {
                self.clear(token, "cli", |_| true);
                self.update(token, |watched| (watched.status.state, watched.status.doing) = ("ready", None));
            }
            "SessionEnd" => {
                self.clear(token, "ended", |_| true);
            }
            _ => {}
        }
        None
    }

    /// Closes the requests that are no longer on the agent's screen.
    fn clear(&self, token: &str, how: &str, mut which: impl FnMut(&Value) -> bool) {
        let mut gone = vec![];
        if let Some(watched) = self.sessions().get_mut(token) {
            watched.pending.retain(|(notice, asked)| {
                let matches = which(asked);
                if matches {
                    gone.push(notice.clone());
                }
                !matches
            });
        }
        for notice in gone {
            self.attention.resolve(&notice, how);
        }
    }

    /// The request is on the agent's screen too: whoever answers first decides. Its connection is the
    /// request itself, so each one is a different request even when they read the same.
    async fn permission(&self, token: &str, body: &Value, stream: &mut TcpStream) -> Option<Value> {
        let tool = body["tool_name"].as_str().unwrap_or("?").to_string();
        let mut source = self.update(token, |watched| watched.status.state = "waiting")?;
        source.request_id = Some(uuid::Uuid::new_v4().to_string());
        let asked = json!([body["tool_name"], body["tool_input"]]);
        // These are not a yes or a no: they are answered in its own interface.
        if matches!(tool.as_str(), "AskUserQuestion" | "ExitPlanMode") {
            let title = body["tool_input"]["questions"][0]["question"].as_str().unwrap_or(&tool).to_string();
            if let Some(notice) = self.attention.point(source, Kind::Question, title, None) {
                let asked = json!({ "question": tool, "agent": body["agent_id"] });
                self.update(token, |watched| watched.pending.push((notice.id, asked)));
            }
            return None;
        }
        let input = &body["tool_input"];
        let request = ToolRequest {
            action: ["command", "file_path", "url", "path", "pattern"]
                .iter()
                .find_map(|key| input[*key].as_str())
                .map(str::to_string)
                .unwrap_or_else(|| input.to_string()),
            reason: input["description"].as_str().map(str::to_string),
            diff: match (input["old_string"].as_str(), input["new_string"].as_str()) {
                (Some(old), Some(new)) => Some(crate::patch::hunks(old, new)),
                _ => None,
            },
            arguments: input.clone(),
            cwd: body["cwd"].as_str().unwrap_or_default().to_string(),
            can_remember: false,
            tool: tool.clone(),
        };
        let (notice, answer) = self.attention.ask(source, tool, request)?;
        self.update(token, |watched| watched.pending.push((notice.id.clone(), asked)));
        let mut byte = [0u8; 1];
        let decision = tokio::select! {
            answer = answer => answer.ok(),
            // It hung up: answered with Esc or "No" on its own screen, or it is gone.
            _ = stream.read(&mut byte) => { self.attention.resolve(&notice.id, "cli"); None }
        };
        self.update(token, |watched| {
            watched.pending.retain(|(id, _)| *id != notice.id);
            if watched.pending.is_empty() && watched.status.state == "waiting" {
                watched.status.state = "working";
            }
        });
        let decision = match decision? {
            Approval::Allow | Approval::AllowSession => json!({ "behavior": "allow" }),
            Approval::Deny { message } => {
                json!({ "behavior": "deny", "message": message.unwrap_or_else(|| "The user denied this in ConsoleFlow.".into()) })
            }
        };
        Some(json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } }))
    }
}

/// A request small enough to be a hook's. `None` for anything else.
async fn read_request(stream: &mut TcpStream) -> Option<(String, Value)> {
    const MAX: usize = 16 * 1024 * 1024;
    let mut data = Vec::new();
    let head = loop {
        if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if data.len() > 32 * 1024 || stream.read_buf(&mut data).await.ok()? == 0 {
            return None;
        }
    };
    let text = std::str::from_utf8(&data[..head]).ok()?.to_string();
    let mut lines = text.lines();
    if !lines.next()?.starts_with("POST /hook ") {
        return None;
    }
    let (mut length, mut token) = (0, String::new());
    for line in lines {
        let (name, value) = line.split_once(':')?;
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = value.trim().parse().ok()?,
            "authorization" => token = value.trim().strip_prefix("Bearer ")?.to_string(),
            // A page in a browser cannot leave this out; a hook never sends it.
            "origin" => return None,
            _ => {}
        }
    }
    if length > MAX {
        return None;
    }
    while data.len() < head + 4 + length {
        if stream.read_buf(&mut data).await.ok()? == 0 {
            return None;
        }
    }
    Some((token, serde_json::from_slice(&data[head + 4..head + 4 + length]).ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attention::State;

    async fn post(port: u16, token: &str, body: Value) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let body = body.to_string();
        let head = format!(
            "POST /hook HTTP/1.1\r\nhost: x\r\nauthorization: Bearer {token}\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        );
        // Split on purpose: nothing says a request comes in one piece.
        let (a, b) = head.as_bytes().split_at(head.len() / 2);
        stream.write_all(a).await.unwrap();
        tokio::time::sleep(Duration::from_millis(5)).await;
        stream.write_all(b).await.unwrap();
        stream
    }
    async fn read(mut stream: TcpStream) -> String {
        let mut out = String::new();
        stream.read_to_string(&mut out).await.unwrap();
        out
    }
    fn ask(command: &str) -> Value {
        json!({ "hook_event_name": "PermissionRequest", "prompt_id": "r1", "cwd": "/w", "tool_name": "Bash", "tool_input": { "command": command } })
    }
    async fn wait_for(tray: &Attention, open: usize) {
        for _ in 0..200 {
            if tray.list().iter().filter(|n| n.state == State::Open && n.request.is_some()).count() == open {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("expected {open} open: {:#?}", tray.list());
    }
    async fn start() -> (Arc<Attention>, Arc<Hooks>, u16, String) {
        let tray = Arc::<Attention>::default();
        let hooks = Hooks::new(tray.clone());
        let hooked = hooks.watch("p", "s").await.unwrap();
        let port = *hooks.port.get().unwrap();
        assert!(!hooked.args[1].contains(&hooked.token), "the token is on the command line");
        post(
            port,
            &hooked.token,
            json!({ "hook_event_name": "UserPromptSubmit", "prompt_id": "r1", "prompt": "\nfix it\nplease" }),
        )
        .await;
        (tray, hooks, port, hooked.token)
    }

    #[tokio::test]
    async fn stop_keeps_waiting_for_background_work() {
        let (tray, hooks, port, token) = start().await;
        let event = |tasks: Value| json!({ "hook_event_name": "Stop", "background_tasks": tasks });
        read(
            post(
                port,
                &token,
                event(json!([
                    { "id": "shell", "type": "shell", "status": "running" },
                    { "id": "agent", "type": "subagent", "status": "running" }
                ])),
            )
            .await,
        )
        .await;
        assert_eq!(hooks.sessions()[&token].status.state, "working");
        assert!(tray.list().is_empty());

        read(post(port, &token, event(json!([]))).await).await;
        assert_eq!(hooks.sessions()[&token].status.state, "completed");
        assert_eq!(tray.list().iter().filter(|n| n.kind == Kind::Finished).count(), 1);
    }

    #[tokio::test]
    async fn an_answer_here_reaches_the_agent() {
        let (tray, _hooks, port, token) = start().await;
        let stream = post(port, &token, ask("ls")).await;
        wait_for(&tray, 1).await;
        let notice = tray.list().pop().unwrap();
        tray.answer(&notice.id, notice.fingerprint.as_deref().unwrap(), Approval::Allow).unwrap();
        assert!(read(stream).await.contains(r#""behavior":"allow""#));
    }

    #[tokio::test]
    async fn two_alike_are_two_and_the_terminal_can_answer_first() {
        let (tray, _hooks, port, token) = start().await;
        let first = post(port, &token, ask("ls")).await;
        wait_for(&tray, 1).await;
        let _second = post(port, &token, ask("ls")).await;
        wait_for(&tray, 2).await;
        // Allowed on the agent's own screen: it ran.
        post(
            port,
            &token,
            json!({ "hook_event_name": "PostToolUse", "tool_name": "Bash", "tool_input": { "command": "ls" } }),
        )
        .await;
        wait_for(&tray, 1).await;
        assert_eq!(tray.list()[0].how.as_deref(), Some("cli"));
        drop(first);
        drop(_second);
        wait_for(&tray, 0).await;
    }

    #[tokio::test]
    async fn a_question_is_over_once_it_is_answered_or_left() {
        let (tray, hooks, port, token) = start().await;
        let input = json!({ "questions": [{ "question": "¿Cuál?" }] });
        let event = |name: &str, tool: &str, input: &Value, agent: Value| {
            let mut body = json!({ "hook_event_name": name, "tool_name": tool, "tool_input": input, "cwd": "/w" });
            if !agent.is_null() {
                body["agent_id"] = agent;
            }
            post(port, &token, body)
        };
        let open = || tray.list().iter().filter(|n| n.kind == Kind::Question && n.state == State::Open).count();
        let state = || hooks.sessions()[&token].status.state;
        let none = Value::Null;
        read(event("PermissionRequest", "AskUserQuestion", &input, none.clone()).await).await;
        assert_eq!((open(), state()), (1, "waiting"));
        // Another agent of the same session goes on meanwhile.
        read(event("PreToolUse", "Bash", &json!({ "command": "ls" }), json!("sub")).await).await;
        read(event("PostToolUse", "Bash", &json!({ "command": "ls" }), json!("sub")).await).await;
        assert_eq!((open(), state()), (1, "waiting"));
        // The answer comes inside of what was asked.
        let mut answered = input.clone();
        answered["answers"] = json!({ "¿Cuál?": "Esa" });
        read(event("PostToolUse", "AskUserQuestion", &answered, none.clone()).await).await;
        assert_eq!((open(), state()), (0, "working"));

        // Ignored from the tray: it is not one that waits any more.
        read(event("PermissionRequest", "AskUserQuestion", &input, none.clone()).await).await;
        let asked = tray.list().into_iter().find(|n| n.state == State::Open).unwrap();
        tray.dismiss(&asked.id).unwrap();
        hooks.ignored(&asked.id);
        assert_eq!((open(), state()), (0, "working"));

        // Left without an answer: nothing says so, but it goes on.
        read(event("PermissionRequest", "AskUserQuestion", &input, none.clone()).await).await;
        assert_eq!(open(), 1);
        read(event("PreToolUse", "Bash", &json!({ "command": "ls" }), none).await).await;
        assert_eq!((open(), state()), (0, "working"));
    }

    #[tokio::test]
    async fn a_session_that_ends_leaves_nothing_to_answer() {
        let (tray, hooks, port, token) = start().await;
        let _stream = post(port, &token, ask("ls")).await;
        wait_for(&tray, 1).await;
        hooks.forget(&token);
        wait_for(&tray, 0).await;
        assert!(read(post(port, &token, ask("ls")).await).await.starts_with("HTTP/1.1 401"));
    }

    #[tokio::test]
    async fn it_is_known_what_it_does_and_what_it_wrote() {
        let (_tray, hooks, port, token) = start().await;
        let status = || hooks.sessions()[&token].status.clone();
        let input = json!({ "file_path": "/w/src/a.rs", "old_string": "uno\ndos", "new_string": "uno\ntres\ncuatro" });
        let send = |event: &str, extra: Value| {
            let mut body = json!({ "hook_event_name": event, "tool_name": "Edit", "tool_input": input, "cwd": "/w" });
            body["tool_response"] = extra;
            post(port, &token, body)
        };
        read(send("PreToolUse", Value::Null).await).await;
        assert_eq!(status().doing, Some(("Edit".into(), "src/a.rs".into())));
        read(send("PostToolUse", Value::Null).await).await;
        read(send("PostToolUse", json!({ "structuredPatch": [{ "lines": [" a", "+b", "+c", "-d"] }] })).await).await;
        assert_eq!(
            (status().doing, status().edits),
            (None, vec![Edited { path: "src/a.rs".into(), added: 4, removed: 2 }])
        );
        read(post(port, &token, json!({ "hook_event_name": "UserPromptSubmit", "prompt": "otra" })).await).await;
        assert!(status().edits.is_empty());
    }

    #[tokio::test]
    async fn nobody_else_can_speak_for_a_session() {
        let (tray, _hooks, port, _token) = start().await;
        assert!(read(post(port, "guess", ask("ls")).await).await.starts_with("HTTP/1.1 401"));
        assert!(tray.list().is_empty());
    }
}
