//! What the agents used, hour by hour, from the records they already keep on this machine.
//!
//! Only when the user says so. From each line these are taken: its date, the model, the token counts and
//! whether it is a message from a person. The text of the conversations is not kept, and nothing leaves.
//! The records only grow, so each one is read from where it was left.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use memchr::memmem;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::db::Db;
use crate::plans::millis;

type Result<T> = std::result::Result<T, String>;
const HOUR: i64 = 3_600_000;
/// A longer silence is not work: the machine slept, or a person was away.
const PAUSE: i64 = 5 * 60_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    /// Hours since 1970.
    pub hour: i64,
    pub agent: String,
    pub model: String,
    /// All that was read, with what came from the cache.
    pub input: i64,
    pub cached: i64,
    pub output: i64,
    pub prompts: i64,
    pub ms: i64,
}

/// What has to be remembered of a record to go on reading it.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Mark {
    model: String,
    last: i64,
    total: u64,
}

/// One answer of a model. `id` tells apart the ones that are written twice.
struct Answer {
    id: Option<i64>,
    row: UsageRow,
}

pub fn folders() -> Vec<(&'static str, PathBuf)> {
    let home = dirs::home_dir().unwrap_or_default();
    let own = |name: &str, usual: &str| std::env::var_os(name).map(PathBuf::from).unwrap_or_else(|| home.join(usual));
    vec![
        ("claude", own("CLAUDE_CONFIG_DIR", ".claude").join("projects")),
        ("codex", own("CODEX_HOME", ".codex").join("sessions")),
    ]
}

fn records(folder: &Path) -> Vec<PathBuf> {
    ignore::WalkBuilder::new(folder)
        .standard_filters(false)
        .follow_links(false)
        .build()
        .flatten()
        .filter(|entry| {
            entry.file_type().is_some_and(|kind| kind.is_file())
                && entry.path().extension().is_some_and(|ext| ext == "jsonl")
        })
        .map(|entry| entry.into_path())
        .collect()
}

#[derive(Deserialize)]
struct ClaudeLine<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    timestamp: Option<&'a str>,
    #[serde(default, rename = "isMeta")]
    meta: Option<bool>,
    #[serde(default, rename = "isSidechain")]
    side: Option<bool>,
    message: Option<ClaudeMessage>,
}
#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeUsage>,
}
#[derive(Deserialize)]
#[serde(default)]
#[derive(Default)]
struct ClaudeUsage {
    input_tokens: Option<i64>,
    cache_read_input_tokens: Option<i64>,
    cache_creation_input_tokens: Option<i64>,
    output_tokens: Option<i64>,
}

fn claude_line(line: &[u8], mark: &mut Mark) -> Option<Answer> {
    let assistant = memmem::find(line, br#""type":"assistant""#).is_some();
    if !assistant && memmem::find(line, br#""type":"user""#).is_none() {
        return None;
    }
    let read: ClaudeLine = serde_json::from_slice(line).ok()?;
    let at = millis(read.timestamp?)?;
    let message = read.message?;
    let prompt = read.kind == "user"
        && read.meta != Some(true)
        && read.side != Some(true)
        && memmem::find(line, br#""type":"tool_result""#).is_none();
    if read.kind != "assistant" && read.kind != "user" {
        return None;
    }
    if let Some(model) = message.model.filter(|model| !model.starts_with('<')) {
        mark.model = model;
    }
    let mut row = moment("claude", at, prompt, mark);
    let usage = message.usage.unwrap_or_default();
    row.cached = usage.cache_read_input_tokens.unwrap_or(0);
    row.input = usage.input_tokens.unwrap_or(0) + row.cached + usage.cache_creation_input_tokens.unwrap_or(0);
    row.output = usage.output_tokens.unwrap_or(0);
    let id = message.id.filter(|_| row.input + row.output > 0).map(|id| short(&id));
    Some(Answer { id, row })
}

fn codex_line(line: &[u8], mark: &mut Mark) -> Option<Answer> {
    let has = |what: &[u8]| memmem::find(line, what).is_some();
    if !has(br#""token_count""#)
        && !has(br#""turn_context""#)
        && !has(br#""task_started""#)
        && !has(br#""response_item""#)
        && !has(br#""task_complete""#)
    {
        return None;
    }
    let read: Value = serde_json::from_slice(line).ok()?;
    let at = millis(read["timestamp"].as_str()?)?;
    let payload = &read["payload"];
    if read["type"] == "turn_context" {
        mark.model = payload["model"].as_str().unwrap_or_default().into();
        return None;
    }
    let what = payload["type"].as_str().unwrap_or_default();
    let mut row = moment("codex", at, read["type"] == "event_msg" && what == "task_started", mark);
    if read["type"] == "event_msg" && what == "token_count" {
        let (total, last) = (
            payload["info"]["total_token_usage"]["total_tokens"].as_u64().unwrap_or(0),
            &payload["info"]["last_token_usage"],
        );
        // Said again when only the limits changed.
        if total != mark.total {
            mark.total = total;
            row.input = last["input_tokens"].as_i64().unwrap_or(0);
            row.cached = last["cached_input_tokens"].as_i64().unwrap_or(0);
            row.output = last["output_tokens"].as_i64().unwrap_or(0);
        }
    }
    Some(Answer { id: None, row })
}

/// The time since the line before counts as work, unless it was a person who took it.
fn moment(agent: &str, at: i64, prompt: bool, mark: &mut Mark) -> UsageRow {
    let since = at - mark.last;
    let worked = !prompt && mark.last > 0 && (0..PAUSE).contains(&since);
    mark.last = mark.last.max(at);
    UsageRow {
        hour: at / HOUR,
        agent: agent.into(),
        model: mark.model.clone(),
        prompts: prompt.into(),
        ms: if worked { since } else { 0 },
        ..Default::default()
    }
}

fn short(id: &str) -> i64 {
    let hash = Sha256::digest(id.as_bytes());
    i64::from_le_bytes([hash[0], hash[1], hash[2], hash[3], hash[4], hash[5], hash[6], hash[7]])
}

/// Goes over what is new. `tell` hears how many records are done, of how many.
pub fn read(
    db: &Db,
    folders: &[(&'static str, PathBuf)],
    stop: &dyn Fn() -> bool,
    tell: &dyn Fn(usize, usize),
) -> Result<()> {
    let known: HashMap<String, (u64, String)> = {
        let conn = db.conn();
        let mut ask = conn.prepare("SELECT path, offset, mark FROM usage_files").map_err(|e| e.to_string())?;
        let rows = ask
            .query_map([], |r| Ok((r.get(0)?, (r.get::<_, i64>(1)? as u64, r.get(2)?))))
            .map_err(|e| e.to_string())?;
        rows.flatten().collect()
    };
    let mut pending = vec![];
    for (agent, folder) in folders {
        for path in records(folder) {
            let size = path.metadata().map(|m| m.len()).unwrap_or(0);
            let (from, mark) = known.get(&*path.to_string_lossy()).cloned().unwrap_or_default();
            if size > from {
                pending.push((*agent, path, from, mark));
            }
        }
    }
    let all = pending.len();
    for (at, (agent, path, from, mark)) in pending.into_iter().enumerate() {
        if stop() {
            break;
        }
        // One that cannot be read is left for the next time; the rest still count.
        if let Ok((answers, to, mark)) = one(agent, &path, from, serde_json::from_str(&mark).unwrap_or_default()) {
            keep(db, &path, answers, to, &mark)?;
        }
        tell(at + 1, all);
    }
    Ok(())
}

fn one(agent: &str, path: &Path, from: u64, mut mark: Mark) -> std::io::Result<(Vec<Answer>, u64, Mark)> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(from))?;
    let mut lines = BufReader::with_capacity(256 * 1024, file);
    let (mut at, mut line, mut answers) = (from, Vec::new(), Vec::new());
    loop {
        line.clear();
        let read = lines.read_until(b'\n', &mut line)?;
        // The last one may still be being written.
        if read == 0 || line.last() != Some(&b'\n') {
            return Ok((answers, at, mark));
        }
        at += read as u64;
        answers.extend(if agent == "codex" { codex_line(&line, &mut mark) } else { claude_line(&line, &mut mark) });
    }
}

fn keep(db: &Db, path: &Path, answers: Vec<Answer>, to: u64, mark: &Mark) -> Result<()> {
    let text = |e: rusqlite::Error| e.to_string();
    let mut conn = db.conn();
    let tx = conn.transaction().map_err(text)?;
    let mut sums: HashMap<(i64, String, String), UsageRow> = HashMap::new();
    for Answer { id, mut row } in answers {
        if let Some(id) = id {
            let fresh = tx
                .prepare_cached("INSERT OR IGNORE INTO usage_seen (id) VALUES (?1)")
                .and_then(|mut add| add.execute([id]))
                .map_err(text)?;
            if fresh == 0 {
                (row.input, row.cached, row.output) = (0, 0, 0);
            }
        }
        add(sums.entry((row.hour, row.agent.clone(), row.model.clone())).or_default(), &row);
    }
    for ((hour, agent, model), sum) in sums {
        save(&tx, &UsageRow { hour, agent, model, ..sum })?;
    }
    tx.execute(
        "INSERT INTO usage_files (path, offset, mark) VALUES (?1, ?2, ?3) ON CONFLICT(path) DO UPDATE SET offset = excluded.offset, mark = excluded.mark",
        params![path.to_string_lossy(), to as i64, serde_json::to_string(mark).unwrap_or_default()],
    )
    .map_err(text)?;
    tx.commit().map_err(text)
}

fn add(sum: &mut UsageRow, row: &UsageRow) {
    sum.input += row.input;
    sum.cached += row.cached;
    sum.output += row.output;
    sum.prompts += row.prompts;
    sum.ms += row.ms;
}

fn save(conn: &rusqlite::Connection, row: &UsageRow) -> Result<()> {
    if row.input + row.output + row.prompts + row.ms == 0 {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT INTO usage_hours (hour, agent, model, input, cached, output, prompts, ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(hour, agent, model) DO UPDATE SET input = input + excluded.input, cached = cached + excluded.cached,
         output = output + excluded.output, prompts = prompts + excluded.prompts, ms = ms + excluded.ms",
    )
    .and_then(|mut add| add.execute(params![row.hour, row.agent, row.model, row.input, row.cached, row.output, row.prompts, row.ms]))
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn rows(db: &Db) -> Result<Vec<UsageRow>> {
    let conn = db.conn();
    let mut ask = conn
        .prepare("SELECT hour, agent, model, input, cached, output, prompts, ms FROM usage_hours ORDER BY hour")
        .map_err(|e| e.to_string())?;
    let rows = ask
        .query_map([], |r| {
            Ok(UsageRow {
                hour: r.get(0)?,
                agent: r.get(1)?,
                model: r.get(2)?,
                input: r.get(3)?,
                cached: r.get(4)?,
                output: r.get(5)?,
                prompts: r.get(6)?,
                ms: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn forget(db: &Db) -> Result<()> {
    db.conn()
        .execute_batch("DELETE FROM usage_hours; DELETE FROM usage_files; DELETE FROM usage_seen;")
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn folder() -> PathBuf {
        let path = std::env::temp_dir().join(format!("consoleflow-ledger-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }
    fn total(db: &Db) -> UsageRow {
        rows(db).unwrap().iter().fold(UsageRow::default(), |mut sum, row| {
            add(&mut sum, row);
            sum
        })
    }

    #[test]
    fn what_claude_wrote_counts_once_and_only_what_is_new_is_read() {
        let (dir, db) = (folder(), Db::memory());
        let answer = |id: &str, at: &str| {
            format!(
                r#"{{"type":"assistant","timestamp":"2026-12-25T10:{at}Z","message":{{"id":"{id}","model":"claude-opus-5-6","content":[{{"type":"text","text":"SECRETO"}}],"usage":{{"input_tokens":2,"cache_read_input_tokens":100,"cache_creation_input_tokens":8,"output_tokens":5}}}}}}"#
            )
        };
        let mut file = File::create(dir.join("a.jsonl")).unwrap();
        writeln!(file, r#"{{"type":"user","timestamp":"2026-12-25T10:00:00.000Z","message":{{"content":"hola \"type\":\"tool_result\""}}}}"#).unwrap();
        // One line for each piece of the same answer.
        writeln!(file, "{}\n{}", answer("m1", "00:10.000"), answer("m1", "00:11.000")).unwrap();
        writeln!(file, r#"{{"type":"user","timestamp":"2026-12-25T10:00:20.000Z","message":{{"content":[{{"type":"tool_result","content":"x"}}]}}}}"#).unwrap();
        // A person came back an hour later.
        writeln!(file, r#"{{"type":"user","timestamp":"2026-12-25T11:00:00.000Z","message":{{"content":"otra"}}}}"#)
            .unwrap();
        write!(file, "{}", &answer("m2", "59:59.000")[..40]).unwrap();
        let folders = [("claude", dir.clone())];
        read(&db, &folders, &|| false, &|_, _| {}).unwrap();
        let sum = total(&db);
        assert_eq!((sum.input, sum.cached, sum.output, sum.prompts, sum.ms), (110, 100, 5, 2, 20_000));

        // The line that was half written is finished, and another record repeats the first answer.
        writeln!(file, "{}", &answer("m2", "59:59.000")[40..]).unwrap();
        std::fs::write(dir.join("b.jsonl"), answer("m1", "00:10.000") + "\n").unwrap();
        read(&db, &folders, &|| false, &|_, _| {}).unwrap();
        assert_eq!((total(&db).input, total(&db).output), (220, 10));
        assert!(rows(&db).unwrap().iter().all(|row| !format!("{row:?}").contains("SECRETO")));
        forget(&db).unwrap();
        assert!(rows(&db).unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn what_codex_wrote() {
        let (dir, db) = (folder(), Db::memory());
        let count = |total: u64| {
            format!(
                r#"{{"timestamp":"2026-12-25T10:00:30.000Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"total_tokens":{total}}},"last_token_usage":{{"input_tokens":50,"cached_input_tokens":40,"output_tokens":7}}}}}}}}"#
            )
        };
        let lines = [
            r#"{"timestamp":"2026-12-25T10:00:00.000Z","type":"event_msg","payload":{"type":"task_started"}}"#
                .to_string(),
            r#"{"timestamp":"2026-12-25T10:00:00.000Z","type":"turn_context","payload":{"model":"gpt-6.2-sol"}}"#
                .to_string(),
            count(57),
            count(57),
            count(114),
        ];
        std::fs::write(dir.join("r.jsonl"), lines.join("\n") + "\n").unwrap();
        read(&db, &[("codex", dir.clone())], &|| false, &|_, _| {}).unwrap();
        let sum = total(&db);
        assert_eq!((sum.input, sum.cached, sum.output, sum.prompts, sum.ms), (100, 80, 14, 1, 30_000));
        assert!(rows(&db).unwrap().iter().any(|row| row.model == "gpt-6.2-sol"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Against this machine's own records, into a database that is thrown away: only the sums are shown.
    #[test]
    #[ignore]
    fn the_real_ones() {
        let (db, start) = (Db::memory(), std::time::Instant::now());
        read(&db, &folders(), &|| false, &|_, _| {}).unwrap();
        let first = start.elapsed();
        read(&db, &folders(), &|| false, &|_, _| {}).unwrap();
        println!(
            "{} rows, first {first:?}, again {:?}, {:?}",
            rows(&db).unwrap().len(),
            start.elapsed() - first,
            total(&db)
        );
    }
}
