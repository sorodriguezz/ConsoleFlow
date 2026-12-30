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
];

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
            "INSERT INTO history (project_id, command, cwd, exit_code, started_at, duration_ms) VALUES (?1,?2,?3,?4,?5,?6)",
            params![project, entry.command, entry.cwd, entry.exit_code, entry.started_at, entry.duration_ms],
        )
        .map_err(text)?;
        if keep_days > 0 {
            conn.execute(
                "DELETE FROM history WHERE project_id = ?1 AND started_at < ?2",
                params![project, now() - keep_days * 86_400_000],
            )
            .map_err(text)?;
        }
        Ok(())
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
        self.conn().execute("DELETE FROM history WHERE project_id = ?1", [project]).map_err(text)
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

    pub fn save_layout(&self, id: &str, name: &str, body: &Value) -> Result<()> {
        self.conn()
            .execute(
                "INSERT INTO layouts (id, name, body) VALUES (?1,?2,?3)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, body = excluded.body",
                params![id, name, body.to_string()],
            )
            .map(drop)
            .map_err(text)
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
        HistoryEntry { command: command.into(), cwd: "/x".into(), exit_code: Some(0), started_at, duration_ms: Some(5) }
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
