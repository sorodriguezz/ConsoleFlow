//! What somebody wants to use without anybody reading it: a key, a password, a token.
//!
//! * The value is in the keychain of the system and nowhere else. The database only has the names. The page can write a
//!   value and never read one.
//! * A terminal and an agent know the name. They ask with `cf-run --secret NAME -- command` (`secret_run.rs`), the person
//!   sees that exact command and allows it, and **it is started from here**: the one who asked gets what it prints, with
//!   the value covered. If the value went through whoever asks, asking for one thing would be enough to keep it.
//! * "Always" is for that command, in that folder, with the same `PATH` and the same files. If any of it changes it is
//!   asked again. It is kept beside the value, where writing in our database does not give it.
//!
//! What it cannot do: the command that was allowed has the value, and may write it, send it or print it in some other
//! shape. Reading what is asked for is still up to the person.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use base64::Engine;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::attention::{Attention, Source};
use crate::contracts::{Approval, ToolRequest};
use crate::db::Db;
use crate::procs;
use crate::secret_run::{read_frame, write_frame, NAME, WHERE_VAR};

const SETTING: &str = "secrets";
/// Shorter than this, covering it would cover half of what is printed, and it would not be a secret for long.
pub const SHORTEST: usize = 4;
const COVER: &[u8] = "••••".as_bytes();
/// The ones allowed for good, of each. The oldest leave: a keychain has little room for each thing.
const MOST_ALWAYS: usize = 20;
/// With one of these a program does something else before what it was asked to, so they are part of what is allowed.
const LOADERS: &[&str] = &[
    "BASH_ENV",
    "ENV",
    "NODE_OPTIONS",
    "NODE_PATH",
    "PERL5OPT",
    "PERL5LIB",
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "RUBYOPT",
    "RUBYLIB",
    "JAVA_TOOL_OPTIONS",
    "GIT_SSH",
    "GIT_SSH_COMMAND",
    "GIT_CONFIG_GLOBAL",
];
/// Names that would change how the command runs instead of giving it something.
const TAKEN: &[&str] =
    &["PATH", "HOME", "SHELL", "USER", "TMPDIR", "TEMP", "TMP", "TERM", "LANG", "SYSTEMROOT", "COMSPEC", "PATHEXT"];

// ---------------------------------------------------------------------------------------------------
// The keychain

#[derive(Default, Serialize, Deserialize)]
struct Kept {
    value: Zeroizing<String>,
    #[serde(default)]
    always: Vec<String>,
}

#[cfg(not(any(test, feature = "test-bridge")))]
mod keychain {
    use keyring_core::{Entry, Error};

    fn entry(name: &str) -> Result<Entry, String> {
        static READY: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
        READY
            .get_or_init(|| {
                #[cfg(target_os = "macos")]
                let store = apple_native_keyring_store::keychain::Store::new();
                #[cfg(windows)]
                let store = windows_native_keyring_store::Store::new();
                #[cfg(target_os = "linux")]
                let store = zbus_secret_service_keyring_store::Store::new();
                keyring_core::set_default_store(store.map_err(|e| e.to_string())?);
                Ok(())
            })
            .clone()?;
        // A profile of its own, as a portable one, has its own secrets too.
        let place = match crate::paths::profile_dir() {
            Some(dir) => format!("{} {}", crate::paths::APP_ID, dir.display()),
            None => crate::paths::app_id().to_string(),
        };
        Entry::new(&place, name).map_err(|e| e.to_string())
    }
    pub fn read(name: &str) -> Result<Option<Vec<u8>>, String> {
        match entry(name)?.get_secret() {
            Ok(data) => Ok(Some(data)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }
    pub fn write(name: &str, data: &[u8]) -> Result<(), String> {
        entry(name)?.set_secret(data).map_err(|e| match e {
            Error::TooLong(..) => "TOO_LONG".into(),
            other => other.to_string(),
        })
    }
    pub fn remove(name: &str) -> Result<(), String> {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}
/// The suites have one of their own: nobody's keychain is touched by a test.
#[cfg(any(test, feature = "test-bridge"))]
mod keychain {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static ALL: Mutex<Option<HashMap<String, Vec<u8>>>> = Mutex::new(None);

    fn with<T>(work: impl FnOnce(&mut HashMap<String, Vec<u8>>) -> T) -> Result<T, String> {
        Ok(work(ALL.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_default()))
    }
    pub fn read(name: &str) -> Result<Option<Vec<u8>>, String> {
        with(|all| all.get(name).cloned())
    }
    pub fn write(name: &str, data: &[u8]) -> Result<(), String> {
        with(|all| drop(all.insert(name.into(), data.into())))
    }
    pub fn remove(name: &str) -> Result<(), String> {
        with(|all| drop(all.remove(name)))
    }
}

/// Reserved outside the grammar for user-defined secret names. Never returned over IPC.
pub fn ssh_host() -> Result<consoleflow_remote::PrivateKey, String> {
    const NAME: &str = "consoleflow.ssh.host.v1";
    let _guard = turn();
    if let Some(bytes) = keychain::read(NAME)?.map(Zeroizing::new) {
        return consoleflow_remote::PrivateKey::from_bytes(&bytes).map_err(|e| e.to_string());
    }
    let key = consoleflow_remote::new_key()?;
    keychain::write(NAME, &key.to_bytes().map_err(|e| e.to_string())?)?;
    Ok(key)
}

/// The phones that may come in over SSH, and here for the same reason as what is allowed for good.
const SSH_DEVICES: &str = "consoleflow.ssh.devices.v1";
pub fn ssh_devices() -> Result<Option<Vec<u8>>, String> {
    let _guard = turn();
    keychain::read(SSH_DEVICES)
}
pub fn keep_ssh_devices(data: &[u8]) -> Result<(), String> {
    let _guard = turn();
    keychain::write(SSH_DEVICES, data)
}

fn read_kept(name: &str) -> Result<Option<Kept>, String> {
    let Some(data) = keychain::read(name)?.map(Zeroizing::new) else { return Ok(None) };
    serde_json::from_slice(&data).map(Some).map_err(|_| "what is kept there is not ours".into())
}
fn write_kept(name: &str, kept: &Kept) -> Result<(), String> {
    keychain::write(name, &Zeroizing::new(serde_json::to_vec(kept).map_err(|e| e.to_string())?))
}

// ---------------------------------------------------------------------------------------------------
// The names

/// A command that is allowed for good, as it is shown. What counts is its key beside the value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Always {
    pub key: String,
    pub line: String,
    pub cwd: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Secret {
    pub name: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub always: Vec<Always>,
}

pub fn list(db: &Db) -> Vec<Secret> {
    db.setting(SETTING).and_then(|all| serde_json::from_value(all).ok()).unwrap_or_default()
}
fn set_list(db: &Db, mut all: Vec<Secret>) -> Result<(), String> {
    all.sort_by(|a, b| a.name.cmp(&b.name));
    db.set_setting(SETTING, &json!(all))
}

fn is_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && name.len() <= 64
        && !name.to_ascii_uppercase().starts_with("CONSOLEFLOW")
        && !is_loader(&name.to_ascii_uppercase())
        && !TAKEN.contains(&name.to_ascii_uppercase().as_str())
}
fn is_loader(name: &str) -> bool {
    LOADERS.contains(&name) || name.starts_with("LD_") || name.starts_with("DYLD_")
}

/// One at a time: each of these reads what there is and writes it back.
fn turn() -> MutexGuard<'static, ()> {
    static TURN: Mutex<()> = Mutex::new(());
    TURN.lock().unwrap_or_else(|p| p.into_inner())
}

/// A new one, or `was` with another name, note or value. Without a value it keeps the one it had.
pub fn save(
    db: &Db,
    was: Option<&str>,
    name: &str,
    note: &str,
    value: Option<Zeroizing<String>>,
) -> Result<(), String> {
    let _turn = turn();
    if !is_name(name) {
        return Err("BAD_NAME".into());
    }
    if was.is_none() && value.is_none() {
        return Err("SHORT".into());
    }
    let mut all = list(db);
    // On Windows the names of variables, and of what is in its keychain, are the same in capitals or not.
    if all.iter().any(|one| one.name.eq_ignore_ascii_case(name) && Some(one.name.as_str()) != was) {
        return Err("TAKEN".into());
    }
    let mut one = was
        .and_then(|was| all.iter().position(|one| one.name == was).map(|at| all.remove(at)))
        .unwrap_or(Secret { name: String::new(), note: String::new(), always: vec![] });
    let renamed = was.filter(|was| *was != name);
    // What is allowed says the name, so with another one it would never match.
    if renamed.is_some() {
        one.always.clear();
    }
    if value.is_some() || renamed.is_some() {
        let mut kept = match was {
            Some(was) if value.is_none() || renamed.is_none() => read_kept(was)?.unwrap_or_default(),
            _ => Kept::default(),
        };
        if let Some(value) = value {
            kept.value = value;
        }
        if renamed.is_some() {
            kept.always.clear();
        }
        if kept.value.len() < SHORTEST {
            return Err("SHORT".into());
        }
        write_kept(name, &kept)?;
    }
    one.name = name.into();
    one.note = note.trim().chars().take(200).collect();
    all.push(one);
    set_list(db, all)?;
    // Last: whatever failed before, the value is still somewhere.
    if let Some(was) = renamed.filter(|was| !was.eq_ignore_ascii_case(name)) {
        keychain::remove(was)?;
    }
    Ok(())
}

pub fn remove(db: &Db, name: &str) -> Result<(), String> {
    let _turn = turn();
    keychain::remove(name)?;
    set_list(db, list(db).into_iter().filter(|one| one.name != name).collect())
}

/// Asks again for that command. From every secret it used, since it was allowed for all of them at once.
pub fn forget(db: &Db, key: &str) -> Result<(), String> {
    let _turn = turn();
    let mut all = list(db);
    for one in all.iter_mut().filter(|one| one.always.iter().any(|a| a.key == key)) {
        if let Some(mut kept) = read_kept(&one.name)? {
            kept.always.retain(|a| a != key);
            write_kept(&one.name, &kept)?;
        }
        one.always.retain(|a| a.key != key);
    }
    set_list(db, all)
}

fn remember(db: &Db, names: &[String], new: &Always) -> Result<(), String> {
    let _turn = turn();
    let mut all = list(db);
    for one in all.iter_mut().filter(|one| names.contains(&one.name)) {
        let Some(mut kept) = read_kept(&one.name)? else { continue };
        // The same command with something changed takes the place of the one it was.
        let old: Vec<String> =
            one.always.iter().filter(|a| a.line == new.line && a.cwd == new.cwd).map(|a| a.key.clone()).collect();
        kept.always.retain(|a| !old.contains(a) && *a != new.key);
        one.always.retain(|a| !old.contains(&a.key) && a.key != new.key);
        kept.always.push(new.key.clone());
        one.always.push(new.clone());
        let over = kept.always.len().saturating_sub(MOST_ALWAYS);
        kept.always.drain(..over);
        one.always.retain(|a| kept.always.contains(&a.key));
        write_kept(&one.name, &kept)?;
    }
    set_list(db, all)
}

// ---------------------------------------------------------------------------------------------------
// Covering

/// What goes by with the values covered, whatever pieces it comes in.
struct Cover {
    /// The longest first.
    shapes: Vec<Zeroizing<Vec<u8>>>,
    starts: [bool; 256],
    held: Vec<u8>,
}

impl Cover {
    fn new(values: &[Zeroizing<String>]) -> Self {
        let mut shapes: Vec<Zeroizing<Vec<u8>>> = vec![];
        let mut add = |shape: Vec<u8>, least: usize| {
            if shape.len() >= least && !shapes.iter().any(|one| **one == shape) {
                shapes.push(Zeroizing::new(shape));
            }
        };
        for value in values {
            let bytes = value.as_bytes();
            add(bytes.to_vec(), SHORTEST);
            add(value.trim().as_bytes().to_vec(), SHORTEST);
            // A screen changes the ends of the lines of one that has several.
            if value.trim().contains('\n') {
                value.lines().for_each(|line| add(line.trim().as_bytes().to_vec(), 8));
            }
            if let Ok(text) = serde_json::to_string(value.as_str()) {
                add(text.as_bytes()[1..text.len() - 1].to_vec(), SHORTEST);
            }
            add(url::form_urlencoded::byte_serialize(bytes).collect::<String>().into_bytes(), SHORTEST);
            add(percent(bytes), SHORTEST);
            add(hex::encode(bytes).into_bytes(), 8);
            // Inside something longer, as in `user:password`, it falls in one of three ways. Its ends mix with what is
            // beside it: those are left out.
            for before in 0..3usize {
                let mut padded = vec![0u8; before];
                padded.extend_from_slice(bytes);
                let from = (before * 8).div_ceil(6);
                let to = padded.len() * 8 / 6;
                for engine in [
                    &base64::engine::general_purpose::STANDARD_NO_PAD,
                    &base64::engine::general_purpose::URL_SAFE_NO_PAD,
                ] {
                    add(engine.encode(&padded).as_bytes()[from..to.max(from)].to_vec(), 8);
                }
            }
        }
        shapes.sort_by_key(|shape| std::cmp::Reverse(shape.len()));
        let mut starts = [false; 256];
        shapes.iter().for_each(|shape| starts[shape[0] as usize] = true);
        Cover { shapes, starts, held: vec![] }
    }

    fn feed(&mut self, data: &[u8]) -> Vec<u8> {
        let mut all = std::mem::take(&mut self.held);
        all.extend_from_slice(data);
        let mut out = Vec::with_capacity(all.len());
        let mut at = 0;
        while at < all.len() {
            let rest = &all[at..];
            if !self.starts[rest[0] as usize] {
                out.push(rest[0]);
                at += 1;
                continue;
            }
            // It may be the start of a longer one than the one that is there already.
            if self.shapes.iter().any(|shape| shape.len() > rest.len() && shape.starts_with(rest)) {
                self.held = rest.to_vec();
                break;
            }
            match self.shapes.iter().find(|shape| rest.starts_with(shape)) {
                Some(shape) => {
                    out.extend_from_slice(COVER);
                    at += shape.len();
                }
                None => {
                    out.push(rest[0]);
                    at += 1;
                }
            }
        }
        out
    }

    /// What was waiting to be known. A letter or two are given as they are; more than that is a piece of a value.
    fn flush(&mut self) -> Vec<u8> {
        let held = std::mem::take(&mut self.held);
        if held.len() < SHORTEST {
            held
        } else {
            COVER.to_vec()
        }
    }
}

fn percent(bytes: &[u8]) -> Vec<u8> {
    bytes.iter().fold(vec![], |mut out, b| {
        if b.is_ascii_alphanumeric() || b"-._~".contains(b) {
            out.push(*b);
        } else {
            out.extend_from_slice(format!("%{b:02X}").as_bytes());
        }
        out
    })
}

// ---------------------------------------------------------------------------------------------------
// What is asked for

#[derive(Deserialize)]
struct Hello {
    token: String,
    #[serde(default)]
    list: bool,
    #[serde(default)]
    secrets: Vec<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    cwd: String,
    #[serde(default)]
    env: Vec<(String, String)>,
    #[serde(default)]
    screen: bool,
    #[serde(default)]
    cols: u16,
    #[serde(default)]
    rows: u16,
}

/// What will run, resolved: the same that is shown.
struct Plan {
    program: PathBuf,
    args: Vec<String>,
    cwd: PathBuf,
    /// As it would be written at a prompt, with what changes how it runs before it.
    line: String,
    key: String,
}

fn var<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter()
        .find(|(k, _)| if cfg!(windows) { k.eq_ignore_ascii_case(name) } else { k == name })
        .map(|(_, v)| v.as_str())
}

fn find_program(name: &str, cwd: &Path, env: &[(String, String)]) -> Option<PathBuf> {
    let endings: Vec<String> = if cfg!(windows) {
        let known = var(env, "PATHEXT").unwrap_or(".COM;.EXE;.BAT;.CMD");
        std::iter::once(String::new()).chain(known.split(';').map(str::to_string)).collect()
    } else {
        vec![String::new()]
    };
    let there = |path: PathBuf| {
        endings.iter().map(|end| PathBuf::from(format!("{}{end}", path.display()))).find(|file| {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                file.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            }
            #[cfg(not(unix))]
            {
                // Without an ending, Windows would not run it.
                file.is_file() && file.extension().is_some()
            }
        })
    };
    if name.contains('/') || (cfg!(windows) && name.contains('\\')) {
        // Without the `./` it was written with.
        return there(cwd.join(name).components().collect());
    }
    std::env::split_paths(var(env, "PATH")?)
        .filter(|dir| !dir.as_os_str().is_empty())
        .find_map(|dir| there(cwd.join(dir).join(name)))
}

fn quoted(arg: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_./:=@%+,~".contains(c) || (cfg!(windows) && c == '\\');
    if !arg.is_empty() && arg.chars().all(plain) {
        arg.into()
    } else {
        format!("'{}'", arg.replace('\'', r"'\''"))
    }
}

/// What a command reads to know what to do, besides the program. Not all of it: what a script calls is not known.
const RECIPES: &[&str] = &[
    "package.json",
    "Makefile",
    "makefile",
    "GNUmakefile",
    "justfile",
    "Justfile",
    "Taskfile.yml",
    "deno.json",
    "composer.json",
    "Rakefile",
    "build.gradle",
    "pyproject.toml",
    ".envrc",
];

fn plan(hello: &Hello) -> Result<Plan, (&'static str, String)> {
    let cwd = std::fs::canonicalize(&hello.cwd).map_err(|_| ("other", hello.cwd.clone()))?;
    // A whole line in one piece is for a shell, which is who puts the variable in its place.
    let shell = matches!(&hello.args[..], [one] if one.chars().any(|c| c.is_whitespace()));
    let args: Vec<String> = if !shell {
        hello.args.clone()
    } else if cfg!(windows) {
        ["powershell.exe", "-NoProfile", "-Command", &hello.args[0]].map(String::from).to_vec()
    } else {
        ["/bin/sh", "-c", &hello.args[0]].map(String::from).to_vec()
    };
    let program = find_program(&args[0], &cwd, &hello.env).ok_or(("missing", args[0].clone()))?;
    let loaders: Vec<&(String, String)> = hello.env.iter().filter(|(k, v)| is_loader(k) && !v.is_empty()).collect();
    let said =
        if shell { hello.args[0].clone() } else { hello.args.iter().map(|a| quoted(a)).collect::<Vec<_>>().join(" ") };
    // The ones this app was started with are nobody's trick: they are in every terminal, and would only be in the way.
    let odd = loaders.iter().filter(|(k, v)| std::env::var(k).ok().as_ref() != Some(v));
    let line = odd.map(|(k, v)| format!("{k}={} ", quoted(v))).collect::<String>() + &said;

    let mut hash = Sha256::new();
    let mut add = |part: &[u8]| {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    };
    let mut names = hello.secrets.clone();
    names.sort();
    names.iter().for_each(|name| add(name.as_bytes()));
    add(b"\0args");
    args.iter().for_each(|arg| add(arg.as_bytes()));
    add(cwd.to_string_lossy().as_bytes());
    add(var(&hello.env, "PATH").unwrap_or_default().as_bytes());
    let mut loaders: Vec<_> = loaders.iter().map(|(k, v)| format!("{k}={v}")).collect();
    loaders.sort();
    loaders.iter().for_each(|one| add(one.as_bytes()));
    let words = args[1..].iter().flat_map(|arg| arg.split(|c: char| c.is_whitespace() || "'\";|&()<>=".contains(c)));
    let mut files: Vec<PathBuf> = std::iter::once(program.clone())
        .chain(words.filter(|w| !w.is_empty()).map(|w| cwd.join(w)))
        .chain(RECIPES.iter().map(|name| cwd.join(name)))
        .filter(|file| file.is_file())
        .collect();
    files.sort();
    files.dedup();
    for file in files {
        add(file.to_string_lossy().as_bytes());
        add(&digest(&file));
    }
    let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&hash.finalize()[..18]);
    Ok(Plan { program, args: args[1..].to_vec(), cwd, line, key })
}

/// What a file says. A very large one, by its size and its date: reading it would keep everybody waiting.
fn digest(file: &Path) -> Vec<u8> {
    let about = std::fs::metadata(file).map(|m| (m.len(), m.modified().ok())).ok();
    if about.is_some_and(|(size, _)| size > 32 * 1024 * 1024) {
        return format!("{about:?}").into_bytes();
    }
    Sha256::digest(std::fs::read(file).unwrap_or_default()).to_vec()
}

// ---------------------------------------------------------------------------------------------------
// Whoever asks

struct Asker {
    project: String,
    session: String,
}

type Access = Box<dyn Fn(&mut dyn FnMut(&Db)) + Send + Sync>;

pub struct Secrets {
    attention: Arc<Attention>,
    db: Access,
    port: OnceLock<Option<u16>>,
    askers: Mutex<HashMap<String, Asker>>,
}

/// What is known of a request while it lives, for when whoever made it hangs up.
#[derive(Default)]
struct Life {
    gone: bool,
    notice: Option<String>,
    pid: Option<u32>,
}

enum Said {
    Typed(Vec<u8>),
    End,
    Size(u16, u16),
}

impl Secrets {
    pub fn new(attention: Arc<Attention>, db: Access) -> Arc<Self> {
        Arc::new(Secrets { attention, db, port: OnceLock::new(), askers: Mutex::default() })
    }

    fn askers(&self) -> MutexGuard<'_, HashMap<String, Asker>> {
        self.askers.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn with<T>(&self, work: impl FnOnce(&Db) -> T) -> T {
        let (mut work, mut out) = (Some(work), None);
        (self.db)(&mut |db| out = work.take().map(|work| work(db)));
        out.expect("the database is always there")
    }

    /// What a terminal is started with to be able to ask, and the key to forget it by. Nothing if `cf-run` is not there.
    pub fn watch(
        self: &Arc<Self>,
        project: &str,
        session: &str,
        spanish: bool,
        path: Option<String>,
    ) -> Option<(Vec<(String, String)>, String)> {
        let dir = helper()?;
        let port = (*self.port.get_or_init(|| {
            let listener = TcpListener::bind(("127.0.0.1", 0)).ok()?;
            let port = listener.local_addr().ok()?.port();
            let own = self.clone();
            std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let own = own.clone();
                    std::thread::spawn(move || own.serve(stream));
                }
            });
            Some(port)
        }))?;
        // Last: a program of theirs with that name is still theirs.
        let path = path.or_else(|| std::env::var("PATH").ok()).unwrap_or_default();
        let path = std::env::join_paths(std::env::split_paths(&path).chain([dir])).ok()?.to_string_lossy().into_owned();
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        self.askers().insert(token.clone(), Asker { project: project.into(), session: session.into() });
        let place = format!("{port}:{token}:{}", if spanish { "es" } else { "en" });
        Some((vec![("PATH".into(), path), (WHERE_VAR.into(), place)], token))
    }

    pub fn forget(&self, token: &str) {
        self.askers().remove(token);
    }

    fn serve(&self, mut stream: TcpStream) {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
        let Ok((b'h', data)) = read_frame(&mut stream) else { return };
        let Ok(hello) = serde_json::from_slice::<Hello>(&data) else { return };
        let Some(source) = self.askers().get(&hello.token).map(|asker| Source {
            project_id: asker.project.clone(),
            session_id: asker.session.clone(),
            run_id: uuid::Uuid::new_v4().to_string(),
            request_id: Some(uuid::Uuid::new_v4().to_string()),
            origin: "secret".into(),
        }) else {
            return;
        };
        let _ = stream.set_read_timeout(None);
        let to = Arc::new(Mutex::new(stream));
        if hello.list {
            let line = |one: Secret| format!("{}  {}", one.name, one.note).trim_end().to_string() + "\n";
            send(&to, b'o', self.with(list).into_iter().map(line).collect::<String>().as_bytes());
            send(&to, b'x', b"0");
        } else if let Err((code, what)) = self.run(hello, source, &to) {
            send(&to, b'f', json!({ "code": code, "what": what }).to_string().as_bytes());
        }
    }

    fn run(&self, hello: Hello, source: Source, to: &Arc<Mutex<TcpStream>>) -> Result<(), (&'static str, String)> {
        let known = self.with(list);
        if hello.args.is_empty() || hello.secrets.is_empty() {
            return Err(("other", String::new()));
        }
        if let Some(name) = hello.secrets.iter().find(|name| !known.iter().any(|one| one.name == **name)) {
            return Err(("unknown", name.clone()));
        }
        let plan = plan(&hello)?;
        let life = Arc::new(Mutex::new(Life::default()));
        let heard = self.listen(to, &life);
        let mut kept = self.open(&hello.secrets)?;
        if !kept.iter().all(|one| one.always.contains(&plan.key)) {
            let changed = known
                .iter()
                .filter(|one| hello.secrets.contains(&one.name))
                .any(|one| one.always.iter().any(|a| a.line == plan.line && Path::new(&a.cwd) == plan.cwd));
            // Not in memory while somebody makes up their mind.
            drop(kept);
            let request = ToolRequest {
                tool: "secret".into(),
                action: plan.line.clone(),
                arguments: json!({ "secrets": hello.secrets, "program": plan.program, "changed": changed }),
                cwd: plan.cwd.to_string_lossy().into_owned(),
                reason: None,
                diff: None,
                can_remember: true,
            };
            let (notice, answer) =
                self.attention.ask(source, hello.secrets.join(", "), request).ok_or(("expired", String::new()))?;
            {
                let mut life = lock(&life);
                life.notice = Some(notice.id.clone());
                if life.gone {
                    drop(life);
                    self.attention.resolve(&notice.id, "expired");
                }
            }
            send(to, b'w', &[]);
            let answer = answer.blocking_recv().map_err(|_| ("expired", String::new()))?;
            lock(&life).notice = None;
            // What was read is what runs: between the question and the answer it could have been changed.
            let now = self::plan(&hello)?;
            if now.key != plan.key || now.program != plan.program {
                return Err(("expired", String::new()));
            }
            match answer {
                Approval::Deny { .. } => return Err(("denied", String::new())),
                Approval::Allow => {}
                Approval::AllowSession => {
                    let new = Always {
                        key: plan.key.clone(),
                        line: plan.line.clone(),
                        cwd: plan.cwd.to_string_lossy().into_owned(),
                    };
                    self.with(|db| remember(db, &hello.secrets, &new)).map_err(|e| ("keychain", e))?;
                }
            }
            kept = self.open(&hello.secrets)?;
        }
        let values: Vec<Zeroizing<String>> = kept.into_iter().map(|one| one.value).collect();
        start(&hello, &plan, &values, to, heard, &life).map_err(|e| ("other", e))
    }

    fn open(&self, names: &[String]) -> Result<Vec<Kept>, (&'static str, String)> {
        names
            .iter()
            .map(|name| read_kept(name).map_err(|e| ("keychain", e))?.ok_or(("keychain", name.clone())))
            .collect()
    }

    /// The other side of the conversation, until it hangs up. Then what it asked for no longer matters.
    fn listen(&self, to: &Arc<Mutex<TcpStream>>, life: &Arc<Mutex<Life>>) -> mpsc::Receiver<Said> {
        let (tell, heard) = mpsc::channel();
        let (attention, life) = (self.attention.clone(), life.clone());
        let from = to.lock().unwrap_or_else(|p| p.into_inner()).try_clone();
        std::thread::spawn(move || {
            if let Ok(mut from) = from {
                while let Ok((kind, data)) = read_frame(&mut from) {
                    let said = match kind {
                        b'i' => Said::Typed(data),
                        b'z' => Said::End,
                        b'r' => match serde_json::from_slice(&data) {
                            Ok((cols, rows)) => Said::Size(cols, rows),
                            Err(_) => continue,
                        },
                        _ => continue,
                    };
                    let _ = tell.send(said);
                }
            }
            let mut life = lock(&life);
            life.gone = true;
            let (notice, pid) = (life.notice.take(), life.pid.take());
            drop(life);
            if let Some(notice) = notice {
                attention.resolve(&notice, "expired");
            }
            if let Some(pid) = pid {
                procs::end(&procs::Table::read().tree(pid));
            }
        });
        heard
    }
}

fn lock(life: &Mutex<Life>) -> MutexGuard<'_, Life> {
    life.lock().unwrap_or_else(|p| p.into_inner())
}
fn send(to: &Mutex<TcpStream>, kind: u8, data: &[u8]) -> bool {
    write_frame(&mut *to.lock().unwrap_or_else(|p| p.into_inner()), kind, data).is_ok()
}

/// Runs it, with the values in its environment and in nobody else's, and tells how it ended.
fn start(
    hello: &Hello,
    plan: &Plan,
    values: &[Zeroizing<String>],
    to: &Arc<Mutex<TcpStream>>,
    heard: mpsc::Receiver<Said>,
    life: &Arc<Mutex<Life>>,
) -> Result<(), String> {
    let env: Vec<(&str, &str)> = hello
        .env
        .iter()
        .filter(|(k, _)| k != WHERE_VAR)
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .chain(hello.secrets.iter().zip(values).map(|(k, v)| (k.as_str(), v.as_str())))
        .collect();
    let failed = |e: String| format!("{}: {e}", plan.program.display());
    let began = |pid: Option<u32>| {
        let mut life = lock(life);
        life.pid = pid;
        let gone = life.gone;
        drop(life);
        if let (true, Some(pid)) = (gone, pid) {
            procs::end(&procs::Table::read().tree(pid));
        }
        send(to, b's', &[]);
    };
    let code = if hello.screen {
        let size = |cols: u16, rows: u16| PtySize {
            cols: cols.clamp(2, 2000),
            rows: rows.clamp(1, 1000),
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system().openpty(size(hello.cols, hello.rows)).map_err(|e| failed(e.to_string()))?;
        let mut command = CommandBuilder::new(&plan.program);
        command.args(&plan.args);
        command.cwd(&plan.cwd);
        command.env_clear();
        env.iter().for_each(|(k, v)| command.env(k, v));
        let mut child = pair.slave.spawn_command(command).map_err(|e| failed(e.to_string()))?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(|e| failed(e.to_string()))?;
        let mut writer = pair.master.take_writer().map_err(|e| failed(e.to_string()))?;
        began(child.process_id());
        let output = Output::follow(reader, b'o', values, to);
        std::thread::spawn(move || {
            for said in heard {
                match said {
                    Said::Typed(data) => drop(writer.write_all(&data).and_then(|()| writer.flush())),
                    Said::Size(cols, rows) => drop(pair.master.resize(size(cols, rows))),
                    Said::End => {}
                }
            }
        });
        let status = child.wait().map_err(|e| failed(e.to_string()))?;
        output.finish();
        status.exit_code() as i32
    } else {
        let mut command = Command::new(&plan.program);
        command.args(&plan.args).current_dir(&plan.cwd).env_clear().envs(env.iter().copied());
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let mut child = command.spawn().map_err(|e| failed(e.to_string()))?;
        began(Some(child.id()));
        let mut input = child.stdin.take();
        let outputs = [
            child.stdout.take().map(|out| Output::follow(out, b'o', values, to)),
            child.stderr.take().map(|out| Output::follow(out, b'e', values, to)),
        ];
        std::thread::spawn(move || {
            for said in heard {
                match said {
                    Said::Typed(data) => {
                        if input.as_mut().is_some_and(|input| input.write_all(&data).is_err()) {
                            input = None;
                        }
                    }
                    Said::End => input = None,
                    Said::Size(..) => {}
                }
            }
        });
        let status = child.wait().map_err(|e| failed(e.to_string()))?;
        outputs.into_iter().flatten().for_each(Output::finish);
        #[cfg(unix)]
        let signal = std::os::unix::process::ExitStatusExt::signal(&status).map(|s| 128 + s);
        #[cfg(not(unix))]
        let signal = None;
        status.code().or(signal).unwrap_or(1)
    };
    lock(life).pid = None;
    send(to, b'x', code.to_string().as_bytes());
    Ok(())
}

/// What it prints, on its way covered to whoever asked.
struct Output {
    done: mpsc::Receiver<()>,
    read: Arc<AtomicU64>,
    /// It has nothing to give and waits for more.
    idle: Arc<AtomicBool>,
}

impl Output {
    fn follow(
        mut from: impl Read + Send + 'static,
        kind: u8,
        values: &[Zeroizing<String>],
        to: &Arc<Mutex<TcpStream>>,
    ) -> Self {
        let (piece, pieces) = mpsc::sync_channel::<Vec<u8>>(8);
        let (over, done) = mpsc::channel();
        let (read, idle) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicBool::new(false)));
        let (count, waits) = (read.clone(), idle.clone());
        std::thread::spawn(move || {
            let mut buffer = vec![0u8; 32 * 1024];
            loop {
                waits.store(true, Ordering::SeqCst);
                let got = from.read(&mut buffer);
                waits.store(false, Ordering::SeqCst);
                match got {
                    Ok(0) => break,
                    Ok(n) => {
                        count.fetch_add(n as u64, Ordering::SeqCst);
                        if piece.send(buffer[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(_) => break,
                }
            }
        });
        let (mut cover, to) = (Cover::new(values), to.clone());
        std::thread::spawn(move || {
            loop {
                // A letter somebody types may be how a value starts: it is not kept from them for long.
                let next = if cover.held.is_empty() || cover.held.len() >= SHORTEST {
                    pieces.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                } else {
                    pieces.recv_timeout(Duration::from_millis(80))
                };
                let (out, last) = match next {
                    Ok(data) => (cover.feed(&data), false),
                    Err(mpsc::RecvTimeoutError::Timeout) => (cover.flush(), false),
                    Err(mpsc::RecvTimeoutError::Disconnected) => (cover.flush(), true),
                };
                if (!out.is_empty() && !send(&to, kind, &out)) || last {
                    break;
                }
            }
            let _ = over.send(());
        });
        Output { done, read, idle }
    }

    /// All of it. One that it left running may keep this open for ever: with nothing new for a moment, that is all.
    fn finish(self) {
        let mut last = u64::MAX;
        while let Err(mpsc::RecvTimeoutError::Timeout) = self.done.recv_timeout(Duration::from_millis(400)) {
            let now = self.read.load(Ordering::SeqCst);
            if now == last && self.idle.load(Ordering::SeqCst) {
                break;
            }
            last = now;
        }
    }
}

/// The folder where terminals find `cf-run`. On Windows it is a program of its own, installed beside this one, because one
/// with a window has no console to write in. Elsewhere it is a link to this one.
fn helper() -> Option<PathBuf> {
    let own = std::env::current_exe().ok()?;
    #[cfg(windows)]
    {
        let dir = own.parent()?.to_path_buf();
        dir.join(format!("{NAME}.exe")).is_file().then_some(dir)
    }
    #[cfg(unix)]
    {
        let dir = crate::paths::data_dir().join("bin");
        let link = dir.join(NAME);
        if std::fs::read_link(&link).ok()? != own {
            return None;
        }
        Some(dir)
    }
}

/// Leaves it there, when the app starts: it may have been moved or updated.
pub fn install() {
    #[cfg(unix)]
    if let Ok(own) = std::env::current_exe() {
        let dir = crate::paths::data_dir().join("bin");
        let link = dir.join(NAME);
        if std::fs::read_link(&link).is_ok_and(|to| to == own) {
            return;
        }
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::remove_file(&link);
        let _ = std::os::unix::fs::symlink(own, link);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn covered(values: &[&str], pieces: &[&str]) -> String {
        let values: Vec<_> = values.iter().map(|v| Zeroizing::new(v.to_string())).collect();
        let mut cover = Cover::new(&values);
        let mut out: Vec<u8> = pieces.iter().flat_map(|piece| cover.feed(piece.as_bytes())).collect();
        out.extend(cover.flush());
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn a_value_is_covered_however_it_comes() {
        assert_eq!(covered(&["s3cr3to!"], &["antes s3cr3to! después"]), "antes •••• después");
        // In every pair of pieces, and letter by letter.
        let line = "a s3cr3to! b s3cr3 c";
        for at in 0..=line.len() {
            assert_eq!(covered(&["s3cr3to!"], &[&line[..at], &line[at..]]), "a •••• b s3cr3 c");
        }
        let letters: Vec<String> = line.chars().map(String::from).collect();
        assert_eq!(covered(&["s3cr3to!"], &letters.iter().map(String::as_str).collect::<Vec<_>>()), "a •••• b s3cr3 c");
        // One that starts like itself, two together, and one inside another.
        assert_eq!(covered(&["aaab"], &["aaaab"]), "a••••");
        assert_eq!(covered(&["abcd", "abcdefgh"], &["abcdefgh abcd abcdefg"]), "•••• •••• ••••");
        // Cut short, a long piece is not given either.
        assert_eq!(covered(&["s3cr3to!"], &["x s3cr3"]), "x ••••");
    }

    #[test]
    fn it_is_covered_in_other_shapes_too() {
        let value = "p@ss wörd/\"1\"";
        let base = |text: &str| base64::engine::general_purpose::STANDARD.encode(text);
        for before in ["", "u", "ab", "ana:"] {
            let whole = base(&format!("{before}{value}"));
            let seen = covered(&[value], &[&whole]);
            assert!(seen.contains("••••") && seen.len() < 24, "{before}: {seen}");
        }
        for shape in [
            hex::encode(value),
            String::from_utf8(percent(value.as_bytes())).unwrap(),
            serde_json::to_string(value).unwrap(),
            url::form_urlencoded::byte_serialize(value.as_bytes()).collect(),
        ] {
            let seen = covered(&[value], &[&shape]);
            assert!(seen.trim_matches('"') == "••••", "{shape}: {seen}");
        }
        // The lines of a key, with the ends a screen gives them.
        assert_eq!(
            covered(&["-----BEGIN-----\nMIIEowIBAAKCAQ\n-----END-----\n"], &["-----BEGIN-----\r\nMIIEowIBAAKCAQ\r\n"]),
            "••••\r\n••••\r\n"
        );
    }

    #[test]
    fn names_that_change_how_things_run_are_not_taken() {
        assert!(["API_KEY", "_x", "db2"].iter().all(|name| is_name(name)));
        assert!([
            "",
            "2A",
            "A-B",
            "A B",
            "PATH",
            "path",
            "LD_PRELOAD",
            "DYLD_INSERT_LIBRARIES",
            "NODE_OPTIONS",
            "CONSOLEFLOW_RUN",
            "ñ"
        ]
        .iter()
        .all(|name| !is_name(name)));
    }

    #[test]
    fn the_database_never_has_the_value() {
        let db = Db::memory();
        let value = |text: &str| Some(Zeroizing::new(text.to_string()));
        save(&db, None, "ONE_A", " de pruebas ", value("valor-secreto")).unwrap();
        assert_eq!(save(&db, None, "one_a", "", value("otro")), Err("TAKEN".into()));
        assert_eq!(save(&db, None, "ONE_B", "", value("abc")), Err("SHORT".into()));
        assert_eq!(save(&db, None, "ONE_B", "", None), Err("SHORT".into()));
        let new = Always { key: "k".into(), line: "x".into(), cwd: "/".into() };
        remember(&db, &["ONE_A".into()], &new).unwrap();
        assert_eq!(list(&db), [Secret { name: "ONE_A".into(), note: "de pruebas".into(), always: vec![new.clone()] }]);
        assert!(!db.settings().unwrap().iter().any(|(_, v)| v.to_string().contains("valor-secreto")));
        // Another note leaves the value; another name takes it along, and what was allowed was for the other name.
        save(&db, Some("ONE_A"), "ONE_A", "", None).unwrap();
        assert_eq!(read_kept("ONE_A").unwrap().unwrap().always, ["k"]);
        save(&db, Some("ONE_A"), "ONE_C", "", None).unwrap();
        assert!(read_kept("ONE_A").unwrap().is_none());
        let kept = read_kept("ONE_C").unwrap().unwrap();
        assert_eq!((kept.value.as_str(), kept.always.len()), ("valor-secreto", 0));
        remember(&db, &["ONE_C".into()], &new).unwrap();
        // The same line with something changed takes its place.
        remember(&db, &["ONE_C".into()], &Always { key: "k2".into(), ..new }).unwrap();
        assert_eq!(read_kept("ONE_C").unwrap().unwrap().always, ["k2"]);
        forget(&db, "k2").unwrap();
        assert!(list(&db)[0].always.is_empty() && read_kept("ONE_C").unwrap().unwrap().always.is_empty());
        remove(&db, "ONE_C").unwrap();
        assert!(list(&db).is_empty() && read_kept("ONE_C").unwrap().is_none());
    }

    #[cfg(unix)]
    #[test]
    fn always_is_for_that_command_with_those_files() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("consoleflow-secrets-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("sube.sh");
        std::fs::write(&script, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let hello = |args: &[&str], env: &[(&str, &str)]| Hello {
            token: String::new(),
            list: false,
            screen: false,
            cols: 0,
            rows: 0,
            secrets: vec!["A".into()],
            args: args.iter().map(|a| a.to_string()).collect(),
            cwd: dir.to_string_lossy().into_owned(),
            env: [("PATH", "/usr/bin:/bin")].iter().chain(env).map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        };
        let key = |args: &[&str], env: &[(&str, &str)]| plan(&hello(args, env)).ok().unwrap().key;
        let first = key(&["./sube.sh", "uno"], &[]);
        assert_eq!(first, key(&["./sube.sh", "uno"], &[("OTRA", "x")]));
        assert_ne!(first, key(&["./sube.sh", "dos"], &[]));
        assert_ne!(first, key(&["./sube.sh", "uno"], &[("NODE_OPTIONS", "--require ./x.js")]));
        let line = key(&["sh sube.sh; true"], &[]);
        std::fs::write(&script, "#!/bin/sh\necho $A\n").unwrap();
        assert_ne!(first, key(&["./sube.sh", "uno"], &[]));
        assert_ne!(line, key(&["sh sube.sh; true"], &[]));
        let before = key(&["true"], &[]);
        std::fs::write(dir.join("package.json"), "{}").unwrap();
        assert_ne!(before, key(&["true"], &[]));

        // What would run something else first is in what is read.
        let shown = plan(&hello(&["echo", "a b"], &[("NODE_OPTIONS", "--require ./x.js")])).ok().unwrap();
        assert_eq!(shown.line, "NODE_OPTIONS='--require ./x.js' echo 'a b'");
        assert_eq!(plan(&hello(&["no-existe"], &[])).err().unwrap(), ("missing", "no-existe".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
