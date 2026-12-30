//! Several accounts of the same agent, each signed in on its own.
//!
//! Claude Code and Codex keep their sign-in with their folder, and a variable says which one it is. An account that is
//! added here is a folder of ours with that variable pointing to it; the main one is the user's own folder, with no
//! variable at all, and nothing here touches it. Who signs in is the agent itself: no password or key is read or kept.
//!
//! What the user wrote for their agent (instructions, skills, settings) can be the same in all: it is linked and not
//! copied, so that a change is seen everywhere. What belongs to an account never is.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use serde::Deserialize;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use tokio::sync::oneshot;

use crate::db::Db;
use crate::{agents, files, paths, procs};

/// One that was added. The main one is not among them.
#[derive(Debug, Clone, Deserialize)]
pub struct Account {
    pub id: String,
    pub agent: String,
    #[serde(default)]
    pub share: bool,
}

struct Kind {
    agent: &'static str,
    variable: &'static str,
    usual: &'static str,
    /// Where its conversations are written down, for the activity.
    records: &'static str,
    login: &'static [&'static str],
    logout: &'static [&'static str],
    shared: &'static [&'static str],
}
const KINDS: &[Kind] = &[
    Kind {
        agent: "claude",
        variable: "CLAUDE_CONFIG_DIR",
        usual: ".claude",
        records: "projects",
        login: &["auth", "login"],
        logout: &["auth", "logout"],
        shared: &[
            "CLAUDE.md",
            "settings.json",
            "keybindings.json",
            "skills",
            "agents",
            "commands",
            "plugins",
            "rules",
            "output-styles",
        ],
    },
    Kind {
        agent: "codex",
        variable: "CODEX_HOME",
        usual: ".codex",
        records: "sessions",
        login: &["login"],
        logout: &["logout"],
        shared: &["AGENTS.md", "config.toml", "hooks.json", "skills", "prompts", "rules", "plugins"],
    },
];

fn kind(agent: &str) -> Result<&'static Kind, String> {
    KINDS.iter().find(|one| one.agent == agent).ok_or_else(|| "this agent has only one account".into())
}
impl Kind {
    /// The user's own folder.
    fn main(&self) -> PathBuf {
        std::env::var_os(self.variable)
            .map(PathBuf::from)
            .unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join(self.usual))
    }
    fn env(&self, folder: &Path) -> (String, String) {
        (self.variable.into(), folder.to_string_lossy().into_owned())
    }
}

/// The id comes from the page and ends up in a path that is deleted: it is one of ours or nothing.
fn folder(agent: &str, id: &str) -> Result<PathBuf, String> {
    let id = uuid::Uuid::parse_str(id).map_err(|_| "that is not an account".to_string())?;
    Ok(paths::data_dir().join("accounts").join(kind(agent)?.agent).join(id.to_string()))
}

pub fn all(db: &Db) -> Vec<Account> {
    db.setting("accounts").and_then(|value| serde_json::from_value(value).ok()).unwrap_or_default()
}

/// What makes an agent use that account; nothing for the main one.
pub fn env(agent: &str, account: &str) -> Result<Vec<(String, String)>, String> {
    if account.is_empty() {
        return Ok(vec![]);
    }
    let folder = folder(agent, account)?;
    if !folder.is_dir() {
        return Err("that account is no longer on this computer".into());
    }
    Ok(vec![kind(agent)?.env(&folder)])
}

/// The same when an agent is about to start: what the user wrote for it since the last time is there too.
pub fn ready(db: &Db, agent: &str, account: &str) -> Result<Vec<(String, String)>, String> {
    let env = env(agent, account)?;
    if !account.is_empty() && all(db).iter().any(|one| one.id == account && one.share) {
        let kind = kind(agent)?;
        link(&kind.main(), &folder(agent, account)?, kind.shared);
    }
    Ok(env)
}

/// The folder of every account of every agent, with whose it is.
pub fn homes(db: &Db) -> Vec<(&'static str, String, PathBuf)> {
    let added = all(db);
    KINDS
        .iter()
        .flat_map(|kind| {
            let own = added.iter().filter(|one| one.agent == kind.agent);
            let own = own.filter_map(|one| Some((one.id.clone(), folder(&one.agent, &one.id).ok()?)));
            std::iter::once((String::new(), kind.main())).chain(own).map(|(id, folder)| (kind.agent, id, folder))
        })
        .collect()
}
/// Where the agents write down what they did, of every account.
pub fn records(db: &Db) -> Vec<(&'static str, PathBuf)> {
    let at = |agent: &str| KINDS.iter().find(|kind| kind.agent == agent).map_or("", |kind| kind.records);
    homes(db).into_iter().map(|(agent, _, folder)| (agent, folder.join(at(agent)))).collect()
}
/// Antigravity keeps one sign-in for the whole computer, with the keys of the system and not in its folder: another
/// folder is the same account. That is why it is not among the ones above.
pub fn antigravity() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join(".gemini").join("antigravity-cli")
}

/// What is already there stays: it is of that account.
fn link(from: &Path, to: &Path, names: &[&str]) {
    for name in names {
        let (own, there) = (from.join(name), to.join(name));
        if !own.exists() || there.symlink_metadata().is_ok() {
            continue;
        }
        #[cfg(unix)]
        let _ = std::os::unix::fs::symlink(&own, &there);
        #[cfg(windows)]
        let _ = link_on_windows(&own, &there);
    }
}
/// Links need a permission there that few have. Folders can be joined without it, and files are copied.
#[cfg(windows)]
fn link_on_windows(own: &Path, there: &Path) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    if !own.is_dir() {
        return std::os::windows::fs::symlink_file(own, there).or_else(|_| std::fs::copy(own, there).map(drop));
    }
    std::os::windows::fs::symlink_dir(own, there).or_else(|_| {
        std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .args([there, own])
            .creation_flags(0x0800_0000)
            .output()
            .map(drop)
    })
}

/// The ones that are signing in now, and how to stop them.
fn waiting() -> MutexGuard<'static, HashMap<String, oneshot::Sender<()>>> {
    static ALL: OnceLock<Mutex<HashMap<String, oneshot::Sender<()>>>> = OnceLock::new();
    ALL.get_or_init(Mutex::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

async fn command(program: &Path, args: &[&str], env: (String, String)) -> Command {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(dirs::home_dir().unwrap_or_else(std::env::temp_dir))
        .env("PATH", agents::login_path().await)
        .env(env.0, env.1)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    command
}

/// The last thing it said, for when it goes wrong. It is read to the end: a full pipe would stop it.
async fn said(mut from: impl AsyncRead + Unpin) -> String {
    let mut all = vec![];
    let mut some = [0; 4096];
    while let Ok(read @ 1..) = from.read(&mut some).await {
        all.extend_from_slice(&some[..read]);
        let extra = all.len().saturating_sub(16 * 1024);
        all.drain(..extra);
    }
    let text = String::from_utf8_lossy(&all).into_owned();
    let line = text.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or_default();
    line.trim().chars().take(300).collect()
}

/// Makes the account and lets its agent sign in, in the browser. False when somebody gave up waiting. One that did not
/// get to sign in leaves nothing behind.
pub async fn sign_in(program: &Path, agent: &str, id: &str, share: bool) -> Result<bool, String> {
    let (kind, folder) = (kind(agent)?, folder(agent, id)?);
    let fresh = !folder.exists();
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700));
    }
    if share {
        link(&kind.main(), &folder, kind.shared);
    }
    let (stop, stopped) = oneshot::channel();
    waiting().insert(id.into(), stop);
    let done = wait(command(program, kind.login, kind.env(&folder)).await, stopped).await;
    waiting().remove(id);
    if fresh && !matches!(done, Ok(true)) {
        // Only the links go, and not what they lead to.
        let _ = std::fs::remove_dir_all(&folder);
    }
    done
}
async fn wait(mut command: Command, stopped: oneshot::Receiver<()>) -> Result<bool, String> {
    // Some end when there is nobody to write to them: it is kept open, and nothing goes there.
    let mut child = command.stdin(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let _stdin = child.stdin.take();
    let (out, err) = (child.stdout.take().ok_or("no output")?, child.stderr.take().ok_or("no output")?);
    let pid = child.id();
    let talk = async {
        let (out, err, status) = tokio::join!(said(out), said(err), child.wait());
        match status {
            Ok(status) if status.success() => Ok(true),
            Ok(_) => Err(if err.is_empty() { out } else { err }),
            Err(error) => Err(error.to_string()),
        }
    };
    let done = tokio::select! {
        done = talk => return done,
        _ = stopped => Ok(false),
        _ = tokio::time::sleep(Duration::from_secs(600)) => Err("TIMED_OUT".into()),
    };
    if let Some(pid) = pid {
        let _ = tokio::task::spawn_blocking(move || procs::end(&procs::Table::read().tree(pid))).await;
    }
    done
}
pub fn give_up(id: &str) {
    if let Some(stop) = waiting().remove(id) {
        let _ = stop.send(());
    }
}

/// Signs it out here and takes its folder to the trash, with the conversations it had.
pub async fn remove(program: Option<PathBuf>, agent: &str, id: &str) -> Result<(), String> {
    let (kind, folder) = (kind(agent)?, folder(agent, id)?);
    if !folder.is_dir() {
        return Ok(());
    }
    // Without its program there is no one to ask; what it kept in its folder goes with it anyway.
    if let Some(program) = program {
        let mut command = command(&program, kind.logout, kind.env(&folder)).await;
        let _ = tokio::time::timeout(Duration::from_secs(20), command.stdin(Stdio::null()).output()).await;
    }
    tokio::task::spawn_blocking(move || files::discard(&folder)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_account_is_one_of_ours_or_nothing() {
        assert!(folder("claude", "../../..").is_err() && folder("claude", "").is_err());
        assert!(folder("agy", &uuid::Uuid::new_v4().to_string()).is_err());
        assert_eq!(env("claude", ""), Ok(vec![]));
        assert!(env("claude", &uuid::Uuid::new_v4().to_string()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn what_is_shared_is_the_same_and_what_the_account_has_stays() {
        let base = std::env::temp_dir().join(format!("cf accounts {}", uuid::Uuid::new_v4()));
        let (own, other) = (base.join("own"), base.join("other"));
        std::fs::create_dir_all(own.join("skills/one")).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        for name in ["CLAUDE.md", "settings.json", ".credentials.json"] {
            std::fs::write(own.join(name), "own").unwrap();
        }
        std::fs::write(other.join("settings.json"), "other").unwrap();
        link(&own, &other, KINDS[0].shared);
        std::fs::write(own.join("CLAUDE.md"), "later").unwrap();
        assert_eq!(std::fs::read_to_string(other.join("CLAUDE.md")).unwrap(), "later");
        assert_eq!(std::fs::read_to_string(other.join("settings.json")).unwrap(), "other");
        assert!(other.join("skills/one").is_dir() && !other.join(".credentials.json").exists());
        // Taking the account away does not take what it was sharing.
        std::fs::remove_dir_all(&other).unwrap();
        assert!(own.join("skills/one").is_dir() && own.join("CLAUDE.md").is_file());
        std::fs::remove_dir_all(base).unwrap();
    }
}
