//! Preferences, projects, sessions and what the user allowed to be kept. No credential is ever here.

use std::sync::{Mutex, MutexGuard};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub struct Db(Mutex<Connection>);

type Result<T> = std::result::Result<T, String>;
fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// One step per version, applied in order inside a transaction. Never edited once released: add one.
/// `providers`, `favorites` and `transcripts` were of a chat that is no longer here. What a version made is not
/// changed afterwards, and nothing writes in them.
const MIGRATIONS: &[&str] = &[
    "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
     CREATE TABLE projects (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
       prefs TEXT NOT NULL DEFAULT '{}', last_used INTEGER NOT NULL);
     CREATE TABLE history (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       command TEXT NOT NULL, cwd TEXT NOT NULL, exit_code INTEGER, started_at INTEGER NOT NULL, duration_ms INTEGER);
     CREATE INDEX history_project ON history(project_id, started_at DESC);
     CREATE TABLE snippets (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
       name TEXT NOT NULL, command TEXT NOT NULL);
     CREATE TABLE layouts (id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL);
     CREATE TABLE providers (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, base_url TEXT NOT NULL,
       options TEXT NOT NULL DEFAULT '{}');
     CREATE TABLE favorites (provider_id TEXT NOT NULL, model TEXT NOT NULL, PRIMARY KEY (provider_id, model)) WITHOUT ROWID;
     CREATE TABLE transcripts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       title TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL);",
    // What the agents used, by the hour (`ledger.rs`).
    "CREATE TABLE usage_hours (hour INTEGER NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, input INTEGER NOT NULL,
       cached INTEGER NOT NULL, output INTEGER NOT NULL, prompts INTEGER NOT NULL, ms INTEGER NOT NULL,
       PRIMARY KEY (hour, agent, model)) WITHOUT ROWID;
     CREATE TABLE usage_files (path TEXT PRIMARY KEY, offset INTEGER NOT NULL, mark TEXT NOT NULL) WITHOUT ROWID;
     CREATE TABLE usage_seen (id INTEGER PRIMARY KEY);",
    // What each terminal showed, to show it again when the app opens.
    "CREATE TABLE screens (pane TEXT PRIMARY KEY, body TEXT NOT NULL, saved_at INTEGER NOT NULL) WITHOUT ROWID;",
    // What each command printed, and what was handed from one agent to another (Flow Time Machine).
    "ALTER TABLE history ADD COLUMN output TEXT;
     CREATE TABLE handoffs (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       at INTEGER NOT NULL, title TEXT NOT NULL, target TEXT NOT NULL, body TEXT NOT NULL);
     CREATE INDEX handoffs_project ON handoffs(project_id, at DESC);
     CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       recipe TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, outputs TEXT) WITHOUT ROWID;
     CREATE INDEX runs_recipe ON runs(project_id, recipe, at DESC);",
];

/// Only the last commands of a project keep what they printed: the rest stay in the line without it.
const OUTPUTS_KEPT: i64 = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub path: String,
    pub name: String,
    /// Accent, history consent, width of its panel: the window's to define.
    pub prefs: Value,
    pub last_used: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub command: String,
    pub cwd: String,
    pub exit_code: Option<i64>,
    pub started_at: i64,
    pub duration_ms: Option<i64>,
    /// The end of what it printed, when the user lets it be kept.
    #[serde(default)]
    pub output: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Handoff {
    pub at: i64,
    pub title: String,
    pub target: String,
    pub body: String,
}

/// One time a recipe ran. What each step printed goes apart: it can be forgotten by itself.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Run {
    pub id: String,
    pub recipe: String,
    pub at: i64,
    pub body: Value,
    pub outputs: Option<Value>,
}

/// Something that happened in a project: a command, or what was prepared for an agent.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub kind: String,
    pub id: i64,
    pub at: i64,
    pub title: String,
    pub cwd: Option<String>,
    pub exit_code: Option<i64>,
    pub duration_ms: Option<i64>,
    pub target: Option<String>,
    /// Whether there is something to open.
    pub evidence: bool,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    pub needle: String,
    /// `all`, `command`, `failed` or `handoff`.
    pub kind: String,
    pub keep_days: i64,
    pub limit: i64,
    /// With what each one left, to take it out in one go.
    pub full: bool,
}

/// Before that, it is as if it had been deleted: it will be, with the next one that is kept.
fn oldest(keep_days: i64) -> i64 {
    if keep_days > 0 {
        now() - keep_days * 86_400_000
    } else {
        0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub command: String,
    pub uses: i64,
    pub last_used: i64,
    pub last_exit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub project_id: Option<String>,
    pub name: String,
    pub command: String,
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// These data are of a version that came after this one: they are left as they are.
pub const NEWER: &str = "NEWER";

impl Db {
    pub fn open(path: &std::path::Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(text)?;
        }
        Self::prepare(Connection::open(path).map_err(text)?)
    }

    fn prepare(mut conn: Connection) -> Result<Self> {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
            .map_err(text)?;
        let version = conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0)).map_err(text)? as usize;
        if version > MIGRATIONS.len() {
            return Err(NEWER.into());
        }
        for (at, step) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = conn.transaction().map_err(text)?;
            tx.execute_batch(step).map_err(text)?;
            tx.pragma_update(None, "user_version", at as i64 + 1).map_err(text)?;
            tx.commit().map_err(text)?;
        }
        Ok(Db(Mutex::new(conn)))
    }

    #[cfg(test)]
    pub fn memory() -> Self {
        Self::prepare(Connection::open_in_memory().unwrap()).unwrap()
    }

    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn setting(&self, key: &str) -> Option<Value> {
        let raw: Option<String> = self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0))
            .optional()
            .ok()?;
        serde_json::from_str(&raw?).ok()
    }

    pub fn set_setting(&self, key: &str, value: &Value) -> Result<()> {
        self.conn()
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value.to_string()],
            )
            .map(drop)
            .map_err(text)
    }

    pub fn settings(&self) -> Result<serde_json::Map<String, Value>> {
        let conn = self.conn();
        let mut query = conn.prepare("SELECT key, value FROM settings").map_err(text)?;
        let rows = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).map_err(text)?;
        Ok(rows.flatten().filter_map(|(key, value)| Some((key, serde_json::from_str(&value).ok()?))).collect())
    }

    /// The project a folder belongs to, remembered from now on.
    pub fn project_for(&self, path: &str) -> Result<Project> {
        let name = std::path::Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        self.conn()
            .execute(
                "INSERT INTO projects (id, path, name, last_used) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path) DO UPDATE SET last_used = excluded.last_used",
                params![uuid::Uuid::new_v4().to_string(), path, name, now()],
            )
            .map_err(text)?;
        self.projects_where("path = ?1", path)?.pop().ok_or_else(|| "the project was not kept".into())
    }

    fn projects_where(&self, filter: &str, value: &str) -> Result<Vec<Project>> {
        let conn = self.conn();
        let mut query = conn
            .prepare(&format!(
                "SELECT id, path, name, prefs, last_used FROM projects WHERE {filter} ORDER BY last_used DESC"
            ))
            .map_err(text)?;
        let rows = query
            .query_map([value], |row| {
                Ok(Project {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    name: row.get(2)?,
                    prefs: serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default(),
                    last_used: row.get(4)?,
                })
            })
            .map_err(text)?;
        Ok(rows.flatten().collect())
    }

    pub fn projects(&self) -> Result<Vec<Project>> {
        self.projects_where("?1 = ''", "")
    }

    pub fn update_project(&self, id: &str, name: &str, prefs: &Value) -> Result<()> {
        self.conn()
            .execute("UPDATE projects SET name = ?2, prefs = ?3 WHERE id = ?1", params![id, name, prefs.to_string()])
            .map(drop)
            .map_err(text)
    }

    pub fn forget_project(&self, id: &str) -> Result<()> {
        self.conn().execute("DELETE FROM projects WHERE id = ?1", [id]).map(drop).map_err(text)
    }

    pub fn add_history(&self, project: &str, entry: &HistoryEntry, keep_days: i64) -> Result<()> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO history (project_id, command, cwd, exit_code, started_at, duration_ms, output) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                project,
                entry.command,
                entry.cwd,
                entry.exit_code,
                entry.started_at,
                entry.duration_ms,
                entry.output
            ],
        )
        .map_err(text)?;
        if entry.output.is_some() {
            conn.execute(
                "UPDATE history SET output = NULL WHERE project_id = ?1 AND output IS NOT NULL AND id NOT IN
                   (SELECT id FROM history WHERE project_id = ?1 AND output IS NOT NULL ORDER BY id DESC LIMIT ?2)",
                params![project, OUTPUTS_KEPT],
            )
            .map_err(text)?;
        }
        Self::prune(&conn, project, keep_days)
    }

    pub fn add_handoff(&self, project: &str, one: &Handoff, keep_days: i64) -> Result<()> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO handoffs (project_id, at, title, target, body) VALUES (?1,?2,?3,?4,?5)",
            params![project, one.at, one.title, one.target, one.body],
        )
        .map_err(text)?;
        Self::prune(&conn, project, keep_days)
    }

    fn prune(conn: &Connection, project: &str, keep_days: i64) -> Result<()> {
        let from = oldest(keep_days);
        conn.execute("DELETE FROM history WHERE project_id = ?1 AND started_at < ?2", params![project, from])
            .map_err(text)?;
        conn.execute("DELETE FROM handoffs WHERE project_id = ?1 AND at < ?2", params![project, from]).map_err(text)?;
        conn.execute("DELETE FROM runs WHERE project_id = ?1 AND at < ?2", params![project, from])
            .map(drop)
            .map_err(text)
    }

    /// What happened in a project, the newest first. It only reads.
    pub fn timeline(&self, project: &str, asked: &Asked) -> Result<Vec<Event>> {
        let conn = self.conn();
        let mut query = conn
            .prepare(
                "SELECT * FROM (
                   SELECT 'command' AS kind, id, started_at AS at, command AS title, cwd, exit_code, duration_ms,
                     NULL AS target, output IS NOT NULL AS evidence, CASE WHEN ?5 THEN output END AS body
                   FROM history WHERE project_id = ?1 AND started_at >= ?2
                   UNION ALL
                   SELECT 'handoff', id, at, title, NULL, NULL, NULL, target, 1, CASE WHEN ?5 THEN body END
                   FROM handoffs WHERE project_id = ?1 AND at >= ?2)
                 WHERE (?3 = '' OR instr(lower(title), lower(?3)) > 0)
                   AND (?4 = 'all' OR kind = ?4 OR (?4 = 'failed' AND exit_code <> 0))
                 ORDER BY at DESC, kind, id DESC LIMIT ?6",
            )
            .map_err(text)?;
        let rows = query
            .query_map(
                params![project, oldest(asked.keep_days), asked.needle, asked.kind, asked.full, asked.limit],
                |row| {
                    Ok(Event {
                        kind: row.get(0)?,
                        id: row.get(1)?,
                        at: row.get(2)?,
                        title: row.get(3)?,
                        cwd: row.get(4)?,
                        exit_code: row.get(5)?,
                        duration_ms: row.get(6)?,
                        target: row.get(7)?,
                        evidence: row.get(8)?,
                        body: row.get(9)?,
                    })
                },
            )
            .map_err(text)?;
        rows.collect::<std::result::Result<_, _>>().map_err(text)
    }

    /// What one of them left, only for its own project and while it is to be kept.
    pub fn evidence(&self, project: &str, kind: &str, id: i64, keep_days: i64) -> Result<Option<String>> {
        let sql = match kind {
            "command" => "SELECT output FROM history WHERE project_id = ?1 AND id = ?2 AND started_at >= ?3",
            "handoff" => "SELECT body FROM handoffs WHERE project_id = ?1 AND id = ?2 AND at >= ?3",
            _ => return Err("there is no such kind".into()),
        };
        self.conn()
            .query_row(sql, params![project, id, oldest(keep_days)], |row| row.get(0))
            .optional()
            .map(Option::flatten)
            .map_err(text)
    }

    pub fn add_run(&self, project: &str, run: &Run, keep_days: i64) -> Result<()> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO runs (id, project_id, recipe, at, body, outputs) VALUES (?1,?2,?3,?4,?5,?6)",
            params![
                run.id,
                project,
                run.recipe,
                run.at,
                run.body.to_string(),
                run.outputs.as_ref().map(Value::to_string)
            ],
        )
        .map_err(text)?;
        conn.execute(
            "DELETE FROM runs WHERE project_id = ?1 AND recipe = ?2 AND id NOT IN
               (SELECT id FROM runs WHERE project_id = ?1 AND recipe = ?2 ORDER BY at DESC LIMIT 50)",
            params![project, run.recipe],
        )
        .map_err(text)?;
        Self::prune(&conn, project, keep_days)
    }

    pub fn runs(&self, project: &str, recipe: &str, keep_days: i64) -> Result<Vec<Run>> {
        let conn = self.conn();
        let mut query = conn
            .prepare(
                "SELECT id, recipe, at, body, outputs FROM runs WHERE project_id = ?1 AND recipe = ?2 AND at >= ?3 ORDER BY at DESC",
            )
            .map_err(text)?;
        let rows = query
            .query_map(params![project, recipe, oldest(keep_days)], |row| {
                Ok(Run {
                    id: row.get(0)?,
                    recipe: row.get(1)?,
                    at: row.get(2)?,
                    body: serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default(),
                    outputs: row.get::<_, Option<String>>(4)?.and_then(|raw| serde_json::from_str(&raw).ok()),
                })
            })
            .map_err(text)?;
        rows.collect::<std::result::Result<_, _>>().map_err(text)
    }

    /// The user no longer wants what the terminals showed to be kept.
    pub fn forget_outputs(&self) -> Result<()> {
        self.conn()
            .execute_batch(
                "UPDATE history SET output = NULL WHERE output IS NOT NULL;
                 UPDATE runs SET outputs = NULL WHERE outputs IS NOT NULL;",
            )
            .map_err(text)
    }

    /// What was typed before in this project and starts like this, the most used and recent first.
    pub fn suggest(&self, project: &str, prefix: &str, limit: usize) -> Result<Vec<Suggestion>> {
        self.grouped(project, "substr(command, 1, length(?2)) = ?2 AND command <> ?2", prefix, limit)
    }

    /// The same, for text anywhere in the command.
    pub fn search_history(&self, project: &str, needle: &str, limit: usize) -> Result<Vec<Suggestion>> {
        self.grouped(project, "instr(lower(command), lower(?2)) > 0", needle, limit)
    }

    fn grouped(&self, project: &str, filter: &str, value: &str, limit: usize) -> Result<Vec<Suggestion>> {
        let conn = self.conn();
        let mut query = conn
            .prepare(&format!(
                "SELECT command, COUNT(*) AS uses, MAX(started_at) AS last, exit_code FROM history
                 WHERE project_id = ?1 AND ({filter} OR ?2 = '') GROUP BY command
                 ORDER BY (uses * 1.0) / (1 + (?3 - last) / 604800000.0) DESC, last DESC LIMIT ?4"
            ))
            .map_err(text)?;
        let rows = query
            .query_map(params![project, value, now(), limit as i64], |row| {
                Ok(Suggestion {
                    command: row.get(0)?,
                    uses: row.get(1)?,
                    last_used: row.get(2)?,
                    last_exit: row.get(3)?,
                })
            })
            .map_err(text)?;
        Ok(rows.flatten().collect())
    }

    pub fn clear_history(&self, project: &str) -> Result<usize> {
        let conn = self.conn();
        conn.execute("DELETE FROM handoffs WHERE project_id = ?1", [project]).map_err(text)?;
        conn.execute("DELETE FROM runs WHERE project_id = ?1", [project]).map_err(text)?;
        conn.execute("DELETE FROM history WHERE project_id = ?1", [project]).map_err(text)
    }

    /// The project's own and the ones for every project.
    pub fn snippets(&self, project: &str) -> Result<Vec<Snippet>> {
        let conn = self.conn();
        let mut query = conn
            .prepare("SELECT id, project_id, name, command FROM snippets WHERE project_id IS NULL OR project_id = ?1 ORDER BY name")
            .map_err(text)?;
        let rows = query
            .query_map([project], |row| {
                Ok(Snippet { id: row.get(0)?, project_id: row.get(1)?, name: row.get(2)?, command: row.get(3)? })
            })
            .map_err(text)?;
        Ok(rows.flatten().collect())
    }

    pub fn save_snippet(&self, snippet: &Snippet) -> Result<()> {
        self.conn()
            .execute(
                "INSERT INTO snippets (id, project_id, name, command) VALUES (?1,?2,?3,?4)
                 ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, name = excluded.name, command = excluded.command",
                params![snippet.id, snippet.project_id, snippet.name, snippet.command],
            )
            .map(drop)
            .map_err(text)
    }

    pub fn delete_snippet(&self, id: &str) -> Result<()> {
        self.conn().execute("DELETE FROM snippets WHERE id = ?1", [id]).map(drop).map_err(text)
    }

    pub fn layouts(&self) -> Result<Vec<(String, String, Value)>> {
        let conn = self.conn();
        let mut query = conn.prepare("SELECT id, name, body FROM layouts ORDER BY name").map_err(text)?;
        let rows = query
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, serde_json::from_str(&row.get::<_, String>(2)?).unwrap_or_default()))
            })
            .map_err(text)?;
        Ok(rows.flatten().collect())
    }

    /// What is open, and with which conversations. The rest may wait for its turn to reach the disk; this is what a power
    /// cut must not take, so it is there when this returns.
    pub fn save_layout(&self, id: &str, name: &str, body: &Value) -> Result<()> {
        let conn = self.conn();
        conn.execute_batch("PRAGMA fullfsync = ON; PRAGMA synchronous = FULL;").map_err(text)?;
        let done = conn.execute(
            "INSERT INTO layouts (id, name, body) VALUES (?1,?2,?3)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, body = excluded.body",
            params![id, name, body.to_string()],
        );
        conn.execute_batch("PRAGMA synchronous = NORMAL; PRAGMA fullfsync = OFF;").map_err(text)?;
        done.map(drop).map_err(text)
    }

    /// What the terminals show, and since when. Of the ones that are not in `open` nothing is kept.
    pub fn save_screens(&self, screens: &[(String, String)], open: &[String]) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(text)?;
        tx.execute(
            "DELETE FROM screens WHERE pane NOT IN (SELECT value FROM json_each(?1))",
            [serde_json::to_string(open).map_err(text)?],
        )
        .map_err(text)?;
        for (pane, body) in screens.iter().filter(|(pane, _)| open.contains(pane)) {
            tx.execute(
                "INSERT OR REPLACE INTO screens (pane, body, saved_at) VALUES (?1,?2,?3)",
                params![pane, body, now()],
            )
            .map_err(text)?;
        }
        tx.commit().map_err(text)
    }

    pub fn screens(&self, panes: &[String]) -> Result<Vec<(String, String, i64)>> {
        let conn = self.conn();
        let mut query = conn
            .prepare("SELECT pane, body, saved_at FROM screens WHERE pane IN (SELECT value FROM json_each(?1))")
            .map_err(text)?;
        let rows = query
            .query_map([serde_json::to_string(panes).map_err(text)?], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .map_err(text)?;
        Ok(rows.flatten().collect())
    }

    pub fn delete_layout(&self, id: &str) -> Result<()> {
        self.conn().execute("DELETE FROM layouts WHERE id = ?1", [id]).map(drop).map_err(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(command: &str, started_at: i64) -> HistoryEntry {
        HistoryEntry {
            command: command.into(),
            cwd: "/x".into(),
            exit_code: Some(0),
            started_at,
            duration_ms: Some(5),
            output: None,
        }
    }

    #[test]
    fn the_line_of_a_project_is_its_own_and_respects_what_is_to_be_kept() {
        let db = Db::memory();
        let (a, b) = (db.project_for("/w/a").unwrap().id, db.project_for("/w/b").unwrap().id);
        let day = 86_400_000;
        let failed =
            HistoryEntry { exit_code: Some(1), output: Some("boom".into()), ..entry("pnpm test", now() - 2 * day) };
        db.add_history(&a, &failed, 0).unwrap();
        db.add_history(&a, &entry("ls", now() - 40 * day), 0).unwrap();
        db.add_history(&b, &entry("other", now()), 0).unwrap();
        let handoff =
            Handoff { at: now() - day, title: "Review".into(), target: "Codex".into(), body: "## Objective".into() };
        db.add_handoff(&a, &handoff, 0).unwrap();
        let ask = |kind: &str, needle: &str, keep_days, full| {
            db.timeline(&a, &Asked { needle: needle.into(), kind: kind.into(), keep_days, limit: 10, full }).unwrap()
        };
        let titles = |all: Vec<Event>| all.into_iter().map(|one| one.title).collect::<Vec<_>>();
        assert_eq!(titles(ask("all", "", 0, false)), ["Review", "pnpm test", "ls"]);
        // Looking respects the days even before anything is deleted.
        assert_eq!(titles(ask("all", "", 30, false)), ["Review", "pnpm test"]);
        assert_eq!(titles(ask("failed", "", 0, false)), ["pnpm test"]);
        assert_eq!(titles(ask("handoff", "", 0, false)), ["Review"]);
        assert_eq!(titles(ask("all", "PNPM", 0, false)), ["pnpm test"]);
        let one = &ask("failed", "", 0, false)[0];
        assert!(one.evidence && one.body.is_none());
        assert_eq!(ask("failed", "", 0, true)[0].body.as_deref(), Some("boom"));
        assert_eq!(db.evidence(&a, "command", one.id, 30).unwrap().as_deref(), Some("boom"));
        assert_eq!(db.evidence(&a, "command", one.id, 1).unwrap(), None);
        assert_eq!(db.evidence(&b, "command", one.id, 30).unwrap(), None);
        db.forget_outputs().unwrap();
        assert!(!ask("failed", "", 0, false)[0].evidence);
        db.clear_history(&a).unwrap();
        assert!(ask("all", "", 0, false).is_empty());
    }

    #[test]
    fn the_runs_of_a_recipe_are_of_their_project_and_go_with_its_history() {
        let db = Db::memory();
        let (a, b) = (db.project_for("/w/a").unwrap().id, db.project_for("/w/b").unwrap().id);
        let run = |id: &str, at| Run {
            id: id.into(),
            recipe: "r".into(),
            at,
            body: serde_json::json!({ "steps": [] }),
            outputs: Some(serde_json::json!(["x"])),
        };
        for n in 0..52 {
            db.add_run(&a, &run(&format!("n{n}"), now() + n), 0).unwrap();
        }
        assert_eq!(db.runs(&a, "r", 0).unwrap().len(), 50);
        assert_eq!(db.runs(&a, "r", 0).unwrap()[0], run("n51", db.runs(&a, "r", 0).unwrap()[0].at));
        assert!(db.runs(&b, "r", 0).unwrap().is_empty() && db.runs(&a, "other", 0).unwrap().is_empty());
        db.forget_outputs().unwrap();
        assert!(db.runs(&a, "r", 0).unwrap().iter().all(|one| one.outputs.is_none()));
        db.clear_history(&a).unwrap();
        assert!(db.runs(&a, "r", 0).unwrap().is_empty());
    }

    #[test]
    fn only_the_last_commands_keep_what_they_printed() {
        let db = Db::memory();
        let p = db.project_for("/w/a").unwrap().id;
        for at in 0..OUTPUTS_KEPT + 3 {
            db.add_history(&p, &HistoryEntry { output: Some("x".into()), ..entry("c", now() + at) }, 0).unwrap();
        }
        let asked = Asked { needle: String::new(), kind: "all".into(), keep_days: 0, limit: 10_000, full: false };
        let all = db.timeline(&p, &asked).unwrap();
        assert_eq!(all.len() as i64, OUTPUTS_KEPT + 3);
        assert_eq!(all.iter().filter(|one| one.evidence).count() as i64, OUTPUTS_KEPT);
        assert!(all[0].evidence && !all.last().unwrap().evidence);
    }

    #[test]
    fn nothing_of_a_project_reaches_another() {
        let db = Db::memory();
        let (a, b) = (db.project_for("/w/a").unwrap(), db.project_for("/w/b").unwrap());
        db.add_history(&a.id, &entry("pnpm test", now()), 0).unwrap();
        db.save_snippet(&Snippet {
            id: "s".into(),
            project_id: Some(a.id.clone()),
            name: "n".into(),
            command: "c".into(),
        })
        .unwrap();
        assert_eq!(db.suggest(&a.id, "pnpm", 5).unwrap().len(), 1);
        assert!(db.suggest(&b.id, "", 5).unwrap().is_empty());
        assert!(db.snippets(&b.id).unwrap().is_empty());
        db.forget_project(&a.id).unwrap();
        assert!(db.suggest(&a.id, "", 5).unwrap().is_empty() && db.snippets(&a.id).unwrap().is_empty());
    }

    #[test]
    fn what_a_newer_one_wrote_is_left_as_it_is() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", MIGRATIONS.len() as i64 + 1).unwrap();
        assert_eq!(Db::prepare(conn).err().as_deref(), Some(NEWER));
    }

    #[test]
    fn what_a_terminal_showed_goes_with_it() {
        let db = Db::memory();
        let screen = |id: &str, body: &str| (id.to_string(), body.to_string());
        let all = ["a", "b", "gone"].map(String::from);
        let kept =
            || db.screens(&all).unwrap().into_iter().map(|(id, body, _)| format!("{id}{body}")).collect::<Vec<_>>();
        let both = ["a".to_string(), "b".to_string()];
        db.save_screens(&[screen("a", "1"), screen("b", "1"), screen("gone", "1")], &both).unwrap();
        assert_eq!(kept(), ["a1", "b1"]);
        assert_eq!(db.screens(&both[1..]).unwrap().len(), 1);
        // Only what changed is sent; the rest stays while its terminal is open.
        db.save_screens(&[screen("b", "2")], &both).unwrap();
        assert_eq!(kept(), ["a1", "b2"]);
        db.save_screens(&[], &both[1..]).unwrap();
        assert_eq!(kept(), ["b2"]);
        db.save_screens(&[], &[]).unwrap();
        assert!(kept().is_empty());
    }

    #[test]
    fn suggestions_weigh_use_and_age_and_retention_applies() {
        let db = Db::memory();
        let p = db.project_for("/w/a").unwrap().id;
        for _ in 0..3 {
            db.add_history(&p, &entry("git status", now()), 0).unwrap();
        }
        db.add_history(&p, &entry("git stash", now()), 0).unwrap();
        db.add_history(&p, &entry("git push_100%", now() - 40 * 86_400_000), 0).unwrap();
        let found: Vec<_> = db.suggest(&p, "git ", 9).unwrap().into_iter().map(|s| s.command).collect();
        assert_eq!(found, ["git status", "git stash", "git push_100%"]);
        assert_eq!(db.search_history(&p, "100%", 9).unwrap().len(), 1);
        db.add_history(&p, &entry("ls", now()), 30).unwrap();
        assert!(db.search_history(&p, "100%", 9).unwrap().is_empty());
    }

    #[test]
    fn a_profile_from_a_newer_version_is_refused_and_an_old_one_is_brought_up() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", 99).unwrap();
        assert!(Db::prepare(conn).is_err());
        assert_eq!(
            Db::memory().conn().query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(),
            MIGRATIONS.len() as i64
        );
    }
}
