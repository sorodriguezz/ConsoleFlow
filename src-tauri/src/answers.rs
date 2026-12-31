//! What an agent said at the end of each turn, as it wrote it.
//!
//! On its screen an answer is cut to the width of the terminal, and where it begins and ends can only be guessed. Each agent
//! also keeps its conversation, and there an answer is whole and marked as the last of its turn. It is read when somebody
//! wants to read an answer, never written to, and nothing of it is kept.
//!
//! * **Claude Code**: `projects/<folder>/<id>.jsonl`, the message that ended its turn (`end_turn`).
//! * **Codex**: `sessions/<date>/rollout-*.jsonl`, what `task_complete` says that was last.
//! * **Antigravity**: `brain/<id>/.system_generated/logs/transcript_full.jsonl`, its last words before the next message.
//!
//! The conversation is the one that is named, or the ones of that folder that said something since then. When there is more
//! than one, whoever asked knows which one is on its screen (`src/state/reader.ts`).

use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::plans::millis;
use crate::talks;

/// The last answers are at the end of a file that may be of hundreds of megabytes.
const END: u64 = 8 * 1024 * 1024;
const MOST: usize = 30;
/// One of them writes down when it began to answer, in whole seconds.
const SLACK: i64 = 1000;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Answer {
    pub id: String,
    pub at: i64,
    /// Exactly as it was written.
    pub text: String,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Answers {
    pub conversation: String,
    /// The last one goes last.
    pub all: Vec<Answer>,
}

pub fn read(agent: &str, homes: &[PathBuf], dir: &str, conversation: Option<&str>, since: i64) -> Vec<Answers> {
    // It ends up in a path.
    let named = conversation.filter(|id| {
        !id.is_empty() && id.len() < 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    });
    let mut found: Vec<Answers> = vec![];
    for home in homes {
        for (id, file) in files(agent, home, dir, named, since) {
            let all = last(match agent {
                "claude" => claude(&tail(&file)),
                "codex" => codex(&tail(&file)),
                _ => agy(&tail(&file)),
            });
            if all.last().is_some_and(|one| one.at >= since - SLACK) && !found.iter().any(|one| one.conversation == id)
            {
                found.push(Answers { conversation: id, all });
            }
        }
    }
    found
}

/// The ones of that folder where something was written since then, by whoever: a turn that is not over says it too.
pub fn written(agent: &str, homes: &[PathBuf], dir: &str, since: i64) -> Vec<String> {
    let mut ids: Vec<String> =
        homes.iter().flat_map(|home| files(agent, home, dir, None, since)).map(|(id, _)| id).collect();
    ids.sort();
    ids.dedup();
    ids
}

fn last(mut all: Vec<Answer>) -> Vec<Answer> {
    all.retain(|one| !one.text.trim().is_empty());
    all.split_off(all.len().saturating_sub(MOST))
}

fn written_since(file: &Path, since: i64) -> bool {
    let at = file.metadata().and_then(|meta| meta.modified()).ok();
    at.and_then(|at| at.duration_since(UNIX_EPOCH).ok()).is_some_and(|at| at.as_millis() as i64 >= since - SLACK)
}

/// The conversations that may be the one, with their names.
fn files(agent: &str, home: &Path, dir: &str, named: Option<&str>, since: i64) -> Vec<(String, PathBuf)> {
    let stem = |file: &Path| file.file_stem().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    match agent {
        "claude" => talks::inside(&home.join("projects"))
            .flat_map(|folder| match named {
                Some(id) => {
                    Some(folder.join(format!("{id}.jsonl"))).filter(|file| file.is_file()).into_iter().collect()
                }
                None => talks::inside(&folder).collect::<Vec<_>>(),
            })
            .filter(|file| file.extension().is_some_and(|ext| ext == "jsonl") && written_since(file, since))
            .filter(|file| named.is_some() || talks::claude_dir(file).is_some_and(|at| same(&at, dir)))
            .map(|file| (stem(&file), file))
            .collect(),
        "codex" => {
            let all =
                ignore::WalkBuilder::new(home.join("sessions")).standard_filters(false).follow_links(false).build();
            all.flatten()
                .map(|entry| entry.into_path())
                .filter(|file| file.extension().is_some_and(|ext| ext == "jsonl") && written_since(file, since))
                .filter_map(|file| Some((talks::codex_meta(&file)?, file)))
                .filter(|((id, at), _)| named.map_or_else(|| same(at, dir), |name| name == id))
                .map(|((id, _), file)| (id, file))
                .collect()
        }
        "agy" => {
            let log = |id: &str| home.join("brain").join(id).join(".system_generated/logs/transcript_full.jsonl");
            let ids: Vec<String> = match named {
                Some(id) => vec![id.into()],
                None => talks::agy(home)
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|one| same(&one.dir, dir))
                    .map(|one| one.id)
                    .collect(),
            };
            ids.into_iter()
                .map(|id| (log(&id), id))
                .filter(|(file, _)| written_since(file, since))
                .map(|(file, id)| (id, file))
                .collect()
        }
        _ => vec![],
    }
}
/// A folder may be told through a link: on a Mac, `/tmp` always is.
fn same(a: &str, b: &str) -> bool {
    let real = |path: &str| Path::new(path).canonicalize().unwrap_or_else(|_| PathBuf::from(path));
    a == b || real(a) == real(b)
}

/// Its last lines, whole. The one that is being written is not one yet.
fn tail(file: &Path) -> Vec<Value> {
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
fn when(line: &Value, key: &str) -> i64 {
    line[key].as_str().and_then(millis).unwrap_or_default()
}

fn claude(lines: &[Value]) -> Vec<Answer> {
    let mut all: Vec<Answer> = vec![];
    for line in lines {
        let message = &line["message"];
        // What was said between one tool and the next is not the answer, nor is what a helper said.
        if line["type"] != "assistant" || line["isSidechain"] == true || message["stop_reason"] != "end_turn" {
            continue;
        }
        let texts = message["content"].as_array().into_iter().flatten().filter(|part| part["type"] == "text");
        let text = texts.filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join("\n\n");
        let Some(id) = message["id"].as_str().filter(|_| !text.is_empty()) else { continue };
        // Each part of a message goes in a line of its own.
        match all.last_mut().filter(|one| one.id == id) {
            Some(one) if one.text != text => one.text = format!("{}\n\n{text}", one.text),
            Some(_) => {}
            None => all.push(Answer { id: id.into(), at: when(line, "timestamp"), text }),
        }
    }
    all
}

fn codex(lines: &[Value]) -> Vec<Answer> {
    let ended = lines.iter().filter(|line| line["type"] == "event_msg" && line["payload"]["type"] == "task_complete");
    ended
        .filter_map(|line| {
            let what = &line["payload"];
            Some(Answer {
                id: what["turn_id"].as_str()?.into(),
                at: when(line, "timestamp"),
                text: what["last_agent_message"].as_str()?.into(),
            })
        })
        .collect()
}

fn agy(lines: &[Value]) -> Vec<Answer> {
    let mut all: Vec<Answer> = vec![];
    let mut turns = HashSet::new();
    let mut turn = 0;
    for line in lines {
        if line["type"] == "USER_INPUT" {
            turn += 1;
        }
        // While it still has something to do, or to finish saying, it is not the last of its turn.
        let said = line["type"] == "PLANNER_RESPONSE" && line["status"] == "DONE";
        let uses = line["tool_calls"].as_array().is_some_and(|calls| !calls.is_empty());
        if line["type"] != "USER_INPUT" && line["source"] == "MODEL" && turns.remove(&turn) {
            all.pop();
        }
        let Some(text) = line["content"].as_str().filter(|_| said && !uses) else { continue };
        let id = line["response_id"].as_str().map_or_else(|| line["step_index"].to_string(), str::to_string);
        all.push(Answer { id, at: when(line, "created_at"), text: text.into() });
        turns.insert(turn);
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ONE: &str = "380e5a9a-6d86-4833-b918-475901e5344b";
    const TWO: &str = "480e5a9a-6d86-4833-b918-475901e5344b";
    const AT: &str = "2026-12-29T10:00:00.500Z";

    fn home() -> PathBuf {
        let home = std::env::temp_dir().join(format!("cf-answers-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        home
    }
    fn put(file: PathBuf, lines: &[Value]) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, lines.iter().map(|line| format!("{line}\n")).collect::<String>()).unwrap();
    }
    fn texts(found: Vec<Answers>) -> Vec<String> {
        found.into_iter().flat_map(|one| one.all).map(|one| one.text).collect()
    }
    fn names(found: Vec<Answers>) -> Vec<String> {
        found.into_iter().map(|one| one.conversation).collect()
    }

    #[test]
    fn of_claude_only_what_ended_a_turn() {
        let home = home();
        let says = |id: &str, stop: Value, text: &str| json!({ "type": "assistant", "timestamp": AT, "message": { "id": id, "stop_reason": stop, "content": [{ "type": "text", "text": text }] } });
        let mut helper = says("m4", json!("end_turn"), "de un ayudante");
        helper["isSidechain"] = json!(true);
        let lines = [
            json!({ "type": "user", "cwd": "/srv/tienda", "message": { "content": "hola" } }),
            says("m1", json!("tool_use"), "Voy a mirar"),
            says("m2", json!("end_turn"), "# Listo\n\nTodo **pasa**."),
            says("m2", json!("end_turn"), "Y algo más."),
            helper,
            says("m5", json!(null), "a medias"),
        ];
        let of = |id: &str| home.join("projects/-srv-tienda").join(format!("{id}.jsonl"));
        put(of(ONE), &lines);
        let since = millis(AT).unwrap();
        let homes = [home.clone()];
        let ask = |dir: &str, id: Option<&str>, since: i64| read("claude", &homes, dir, id, since);
        assert_eq!(texts(ask("/srv/tienda", None, since)), ["# Listo\n\nTodo **pasa**.\n\nY algo más."]);
        assert_eq!(ask("/srv/otra", None, since), [], "it is of another folder");
        assert_eq!(ask("/srv/tienda", None, since + 60_000), [], "it is of before");
        assert_eq!(names(ask("/srv/otra", Some(ONE), since)), [ONE]);
        assert_eq!(names(ask("/srv/tienda", Some("../../x"), since)), [ONE], "not a name");
        put(of(TWO), &lines);
        assert_eq!(ask("/srv/tienda", None, since).len(), 2, "both could be");
        assert_eq!(names(ask("/srv/tienda", Some(TWO), since)), [TWO]);
        assert_eq!(written("claude", &homes, "/srv/tienda", since).len(), 2);
        assert_eq!(written("claude", &homes, "/srv/nada", since), [""; 0]);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn of_codex_what_each_task_ended_with() {
        let home = home();
        let done = |turn: &str, text: Value| json!({ "timestamp": AT, "type": "event_msg", "payload": { "type": "task_complete", "turn_id": turn, "last_agent_message": text } });
        put(
            home.join("sessions/2026/12/29").join(format!("rollout-2026-12-29T10-00-00-{ONE}.jsonl")),
            &[
                json!({ "type": "session_meta", "payload": { "id": ONE, "cwd": "/srv/api", "source": "cli" } }),
                json!({ "timestamp": AT, "type": "response_item", "payload": { "type": "message", "role": "assistant", "phase": "commentary" } }),
                done("t1", json!("Primero")),
                done("t2", json!(null)),
                done("t3", json!("Después")),
            ],
        );
        let found = read("codex", std::slice::from_ref(&home), "/srv/api", None, millis(AT).unwrap());
        std::fs::remove_dir_all(home).unwrap();
        assert_eq!(texts(found), ["Primero", "Después"]);
    }

    #[test]
    fn of_antigravity_its_last_words_of_each_turn() {
        let line = |kind: &str, source: &str, text: &str| json!({ "type": kind, "source": source, "status": "DONE", "created_at": AT, "content": text, "step_index": text.len() });
        let mut uses = line("PLANNER_RESPONSE", "MODEL", "con herramienta");
        uses["tool_calls"] = json!([{ "name": "x" }]);
        let mut half = line("PLANNER_RESPONSE", "MODEL", "a medias");
        half["status"] = json!("RUNNING");
        let all = agy(&[
            line("USER_INPUT", "USER_EXPLICIT", "hola"),
            line("PLANNER_RESPONSE", "MODEL", "miro"),
            uses,
            line("PLANNER_RESPONSE", "MODEL", "Hecho"),
            line("USER_INPUT", "USER_EXPLICIT", "otra"),
            line("SYSTEM_MESSAGE", "SYSTEM", "nada"),
            line("PLANNER_RESPONSE", "MODEL", "También"),
            line("USER_INPUT", "USER_EXPLICIT", "y otra"),
            half,
        ]);
        assert_eq!(all.iter().map(|one| one.text.as_str()).collect::<Vec<_>>(), ["Hecho", "También"]);
    }

    /// The ones of this computer: how many there are and how long it takes, and nothing of what they say.
    #[test]
    #[ignore]
    fn the_real_ones() {
        let home = dirs::home_dir().unwrap();
        for (agent, dir) in [("claude", ".claude"), ("codex", ".codex"), ("agy", ".gemini/antigravity-cli")] {
            for talk in talks::read(&[(agent, String::new(), home.join(dir))]).iter().take(3) {
                let start = std::time::Instant::now();
                let found = read(agent, &[home.join(dir)], &talk.dir, Some(&talk.id), 0);
                let sizes: Vec<_> = texts(found).iter().map(String::len).collect();
                println!("{agent}: {} in {:?}, {sizes:?}", sizes.len(), start.elapsed());
            }
        }
    }
}
