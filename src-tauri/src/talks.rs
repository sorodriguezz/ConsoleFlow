//! The conversations that the agents had on this computer, to go back to one.
//!
//! Each agent keeps its own. From them these are taken: which one it is, where it was, when it was last used and what it is
//! called (or how it began, when it has no name). It is read when somebody asks for the list, and none of it is kept.
//!
//! * **Claude Code**: `projects/<folder>/<id>.jsonl`, in every account.
//! * **Codex**: `sessions/<date>/rollout-*-<id>.jsonl`, in every account, and their names in `session_index.jsonl`.
//! * **Antigravity**: the list its own window has, `conversation_summaries.db`.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::plans::millis;

/// Of each agent: the ones before are found with its own list.
const MOST: usize = 200;
/// How it began is in its first lines, after what the agent notes down for itself.
const START: u64 = 4 * 1024 * 1024;
/// Its name is said again now and then, and the last one counts.
const END: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Talk {
    pub agent: String,
    /// Whose it is; empty for the main account.
    pub account: String,
    pub id: String,
    pub title: String,
    pub dir: String,
    /// Whether that folder is still there: without it, it cannot go on.
    pub there: bool,
    pub at: i64,
}

/// `homes` are the folders of each agent: its name, whose it is and where.
pub fn read(homes: &[(&str, String, PathBuf)]) -> Vec<Talk> {
    let mut all: Vec<Talk> = homes
        .iter()
        .flat_map(|(agent, account, home)| {
            let found = match *agent {
                "claude" => claude(home),
                "codex" => codex(home),
                _ => agy(home).unwrap_or_default(),
            };
            found.into_iter().map(|mut one| {
                (one.agent, one.account) = (agent.to_string(), account.clone());
                one
            })
        })
        .collect();
    all.sort_by_key(|one| std::cmp::Reverse(one.at));
    all
}

/// The name ends up as an argument of the agent: it is an id or it is nothing.
fn talk(id: &str, title: &str, dir: &str, at: i64) -> Option<Talk> {
    let id = uuid::Uuid::parse_str(id).ok()?.to_string();
    let title: String = title.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect();
    let there = Path::new(dir).is_dir();
    (!title.is_empty() && !dir.is_empty()).then(|| Talk {
        agent: String::new(),
        account: String::new(),
        id,
        title,
        dir: dir.into(),
        there,
        at,
    })
}

/// The last ones that were written to, with when.
fn latest(files: impl Iterator<Item = PathBuf>) -> Vec<(PathBuf, i64)> {
    let mut all: Vec<_> = files
        .filter(|file| file.extension().is_some_and(|ext| ext == "jsonl"))
        .filter_map(|file| {
            let at = file.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64;
            Some((file, at))
        })
        .collect();
    all.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
    all
}
pub fn inside(folder: &Path) -> impl Iterator<Item = PathBuf> {
    std::fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path())
}

/// Its first lines, until `enough`.
fn begin(file: &Path, mut enough: impl FnMut(Value) -> bool) {
    let Ok(file) = File::open(file) else { return };
    let mut lines = BufReader::with_capacity(64 * 1024, file.take(START));
    let mut line = vec![];
    while matches!(lines.read_until(b'\n', &mut line), Ok(1..)) {
        if serde_json::from_slice(&line).is_ok_and(&mut enough) {
            return;
        }
        line.clear();
    }
}
/// Its last lines, whole.
fn end(file: &Path) -> Vec<Value> {
    let mut bytes = vec![];
    let read = File::open(file).and_then(|mut file| {
        let size = file.metadata()?.len();
        file.seek(SeekFrom::Start(size.saturating_sub(END)))?;
        file.take(END).read_to_end(&mut bytes)
    });
    if read.is_err() {
        return vec![];
    }
    bytes.split(|byte| *byte == b'\n').filter_map(|line| serde_json::from_slice(line).ok()).collect()
}

/// What a person wrote. What starts like this is what a program put there for them.
fn written(content: &Value) -> Option<String> {
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|part| part["text"].as_str()).find(|text| own(text))?.into(),
        _ => return None,
    };
    own(&text).then_some(text)
}
fn own(text: &str) -> bool {
    let text = text.trim_start();
    !text.is_empty() && !["<", "Caveat:", "[Request interrupted", "# AGENTS.md"].iter().any(|one| text.starts_with(one))
}

fn claude(home: &Path) -> Vec<Talk> {
    // Only what is right inside each folder: below are the helpers of a conversation.
    let files = latest(inside(&home.join("projects")).flat_map(|folder| inside(&folder).collect::<Vec<_>>()));
    files.into_iter().filter_map(|(file, at)| claude_one(&file, at)).take(MOST).collect()
}
fn claude_one(file: &Path, at: i64) -> Option<Talk> {
    let (mut dir, mut first, mut program) = (String::new(), None, false);
    begin(file, |line| {
        if dir.is_empty() {
            dir = line["cwd"].as_str().unwrap_or_default().into();
        }
        // Asked by a program and not by a person.
        program |= line["entrypoint"].as_str().is_some_and(|from| from.starts_with("sdk"));
        if line["type"] == "user" && line["isMeta"] != true && line["isSidechain"] != true {
            first = first.take().or_else(|| written(&line["message"]["content"]));
        }
        program || (first.is_some() && !dir.is_empty())
    });
    if program {
        return None;
    }
    let last = end(file);
    let named = |kind: &str, key: &str| {
        last.iter().rev().find(|line| line["type"] == kind).and_then(|line| line[key].as_str().map(str::to_string))
    };
    let title = named("custom-title", "customTitle").or_else(|| named("ai-title", "aiTitle")).or(first)?;
    talk(file.file_stem()?.to_str()?, &title, &dir, at)
}

/// Where a conversation of Claude Code began, unless a program had it.
pub fn claude_dir(file: &Path) -> Option<String> {
    let mut found = None;
    begin(file, |line| {
        let program = line["entrypoint"].as_str().is_some_and(|from| from.starts_with("sdk"));
        found = line["cwd"].as_str().filter(|_| !program).map(str::to_string);
        program || found.is_some()
    });
    found
}
/// Which one of Codex it is and where, unless a program had it.
pub fn codex_meta(file: &Path) -> Option<(String, String)> {
    let mut found = None;
    begin(file, |line| {
        let what = &line["payload"];
        let program = what["source"] == "exec" || what["source"].is_object();
        if line["type"] == "session_meta" && !program {
            found = what["id"].as_str().zip(what["cwd"].as_str()).map(|(id, dir)| (id.into(), dir.into()));
        }
        // It is what they begin with.
        true
    });
    found
}

fn codex(home: &Path) -> Vec<Talk> {
    let names: HashMap<String, String> = std::fs::read_to_string(home.join("session_index.jsonl"))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let line: Value = serde_json::from_str(line).ok()?;
            Some((line["id"].as_str()?.into(), line["thread_name"].as_str()?.into()))
        })
        .collect();
    let files = ignore::WalkBuilder::new(home.join("sessions")).standard_filters(false).follow_links(false).build();
    let files = latest(files.flatten().map(|entry| entry.into_path()));
    files.into_iter().filter_map(|(file, at)| codex_one(&file, at, &names)).take(MOST).collect()
}
fn codex_one(file: &Path, at: i64, names: &HashMap<String, String>) -> Option<Talk> {
    let (mut id, mut dir, mut first, mut program) = (String::new(), String::new(), None, false);
    begin(file, |line| {
        let what = &line["payload"];
        if line["type"] == "session_meta" && id.is_empty() {
            id = what["id"].as_str().unwrap_or_default().into();
            dir = what["cwd"].as_str().unwrap_or_default().into();
            // `codex exec`, or a helper of another one, which says it with an object.
            program = what["source"] == "exec" || what["source"].is_object();
        }
        if line["type"] == "event_msg" && what["type"] == "user_message" {
            first = written(&what["message"]);
        } else if line["type"] == "response_item" && what["type"] == "message" && what["role"] == "user" {
            first = written(&what["content"]);
        }
        program || first.is_some()
    });
    // One that nobody wrote anything in has nothing to go back to.
    let first = first.filter(|_| !program)?;
    talk(&id, names.get(&id).unwrap_or(&first), &dir, at)
}

/// Its database may be open, with the last of it still apart: a copy is read, with both.
pub fn agy(home: &Path) -> Option<Vec<Talk>> {
    let from = home.join("conversation_summaries.db");
    if !from.is_file() {
        return None;
    }
    let copy = crate::paths::temporary().join(format!("agy-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&copy).ok()?;
    let found = agy_copy(&from, &copy.join("all.db"));
    let _ = std::fs::remove_dir_all(&copy);
    found.ok()
}
fn agy_copy(from: &Path, to: &Path) -> Result<Vec<Talk>, Box<dyn std::error::Error>> {
    std::fs::copy(from, to)?;
    let apart = |file: &Path| PathBuf::from(format!("{}-wal", file.display()));
    if apart(from).is_file() {
        std::fs::copy(apart(from), apart(to))?;
    }
    let all = rusqlite::Connection::open(to)?;
    let mut ask = all.prepare(
        "SELECT conversation_id, title, preview, workspace_uris, last_modified_time FROM conversation_summaries \
         WHERE non_top_level = 0 AND parent_conversation_id = '' ORDER BY last_modified_time DESC LIMIT ?1",
    )?;
    let rows = ask.query_map([MOST as i64], |row| {
        let text = |at: usize| row.get::<_, String>(at);
        Ok((text(0)?, text(1)?, text(2)?, text(3)?, text(4)?))
    })?;
    let found = rows.flatten().filter_map(|(id, title, preview, folders, at)| {
        let folders: Vec<String> = serde_json::from_str(&folders).ok()?;
        talk(&id, if title.trim().is_empty() { &preview } else { &title }, &path_of(folders.first()?)?, millis(&at)?)
    });
    Ok(found.collect())
}
/// `file:///Users/ana/mi%20tienda`, as a path.
fn path_of(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?.as_bytes();
    let (mut bytes, mut at) = (Vec::with_capacity(rest.len()), 0);
    while at < rest.len() {
        let coded = (rest[at] == b'%').then(|| rest.get(at + 1..at + 3)).flatten();
        let byte = coded.and_then(|two| u8::from_str_radix(std::str::from_utf8(two).ok()?, 16).ok());
        bytes.push(byte.unwrap_or(rest[at]));
        at += if byte.is_some() { 3 } else { 1 };
    }
    let path = String::from_utf8(bytes).ok()?;
    // `/C:/tienda`
    let disk = path.as_bytes().get(2) == Some(&b':');
    Some(if disk { path[1..].replace('/', "\\") } else { path })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ONE: &str = "380e5a9a-6d86-4833-b918-475901e5344b";
    const TWO: &str = "480e5a9a-6d86-4833-b918-475901e5344b";
    const THREE: &str = "580e5a9a-6d86-4833-b918-475901e5344b";

    fn home() -> PathBuf {
        let home = std::env::temp_dir().join(format!("cf-talks-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        home
    }
    fn put(file: PathBuf, lines: &[Value]) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, lines.iter().map(|line| format!("{line}\n")).collect::<String>()).unwrap();
    }
    fn seen(all: &[Talk]) -> Vec<(&str, &str, &str)> {
        let mut all: Vec<_> = all.iter().map(|one| (one.id.as_str(), one.title.as_str(), one.dir.as_str())).collect();
        all.sort();
        all
    }

    #[test]
    fn the_ones_of_claude_code() {
        let home = home();
        let says = |text: &str, from: &str| json!({ "type": "user", "cwd": "/srv/tienda", "entrypoint": from, "message": { "content": text } });
        let of = |id: &str| home.join("projects/-srv-tienda").join(format!("{id}.jsonl"));
        put(
            of(ONE),
            &[
                json!({ "type": "mode" }),
                says("<command-name>/clear</command-name>", "cli"),
                says("arregla  el\ncarrito", "cli"),
            ],
        );
        put(
            of(TWO),
            &[
                says("hola", "cli"),
                json!({ "type": "ai-title", "aiTitle": "Uno" }),
                json!({ "type": "ai-title", "aiTitle": "Pagos con tarjeta" }),
            ],
        );
        put(of(THREE), &[says("de un programa", "sdk-cli")]);
        put(of("no-es-un-id"), &[says("hola", "cli")]);
        put(home.join("projects/-srv-tienda").join(ONE).join("subagents/x.jsonl"), &[says("ayudante", "cli")]);
        let all = read(&[("claude", "otra".into(), home.clone())]);
        std::fs::remove_dir_all(home).unwrap();
        assert_eq!(seen(&all), [(ONE, "arregla el carrito", "/srv/tienda"), (TWO, "Pagos con tarjeta", "/srv/tienda")]);
        assert!(all.iter().all(|one| one.agent == "claude" && one.account == "otra" && !one.there && one.at > 0));
    }

    #[test]
    fn the_ones_of_codex() {
        let home = home();
        let meta = |id: &str, source: Value| json!({ "type": "session_meta", "payload": { "id": id, "cwd": "/srv/api", "source": source } });
        let item = |text: &str| json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": text }] } });
        let of = |id: &str| home.join("sessions/2026/12/29").join(format!("rollout-2026-12-29T10-00-00-{id}.jsonl"));
        put(of(ONE), &[meta(ONE, json!("vscode")), item("<environment_context>"), item("mira los índices")]);
        put(of(TWO), &[meta(TWO, json!("cli")), item("hola")]);
        put(of(THREE), &[meta(THREE, json!({ "subagent": {} })), item("ayudante")]);
        put(of("4"), &[meta("680e5a9a-6d86-4833-b918-475901e5344b", json!("exec")), item("de un programa")]);
        put(of("5"), &[meta("780e5a9a-6d86-4833-b918-475901e5344b", json!("cli"))]);
        put(home.join("session_index.jsonl"), &[json!({ "id": TWO, "thread_name": "Migrar la base" })]);
        let all = read(&[("codex", String::new(), home.clone())]);
        std::fs::remove_dir_all(home).unwrap();
        assert_eq!(seen(&all), [(ONE, "mira los índices", "/srv/api"), (TWO, "Migrar la base", "/srv/api")]);
    }

    #[test]
    fn the_ones_of_antigravity_with_its_window_open() {
        let home = home();
        let db = rusqlite::Connection::open(home.join("conversation_summaries.db")).unwrap();
        db.execute_batch(&format!(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE conversation_summaries (conversation_id text, title text, preview text, workspace_uris text, last_modified_time datetime, non_top_level numeric, parent_conversation_id text);
             INSERT INTO conversation_summaries VALUES
               ('{ONE}', '', 'hola', '[\"file:///srv/mi%20tienda\"]', '2026-12-29 21:50:21.064406+00:00', 0, ''),
               ('{TWO}', 'Ayudante', '', '[\"file:///srv\"]', '2026-12-29 21:50:21+00:00', 1, '{ONE}'),
               ('{THREE}', 'Sin carpeta', '', '[]', '2026-12-29 21:50:21+00:00', 0, '');"
        ))
        .unwrap();
        let all = read(&[("agy", String::new(), home.clone())]);
        drop(db);
        std::fs::remove_dir_all(home).unwrap();
        assert_eq!(seen(&all), [(ONE, "hola", "/srv/mi tienda")]);
        assert_eq!(all[0].at, millis("2026-12-29T21:50:21.064Z").unwrap());
        assert_eq!(path_of("file:///C:/mi%20tienda").as_deref(), Some("C:\\mi tienda"));
        assert_eq!(path_of("https://web"), None);
    }

    /// The ones of this computer: how many and how long it takes, and nothing of what they say.
    #[test]
    #[ignore]
    fn the_real_ones() {
        let home = dirs::home_dir().unwrap();
        for (agent, dir) in [("claude", ".claude"), ("codex", ".codex"), ("agy", ".gemini/antigravity-cli")] {
            let start = std::time::Instant::now();
            let all = read(&[(agent, String::new(), home.join(dir))]);
            let there = all.iter().filter(|one| one.there).count();
            println!("{agent}: {} in {:?}, {there} with their folder", all.len(), start.elapsed());
        }
    }
}
