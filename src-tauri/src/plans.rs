//! How much of each subscription is used, as the program that holds the sign-in tells it.
//!
//! No credential is read and no message is sent to a model: each program is asked with the question its
//! own interface uses, and it answers with its own session.
//!
//! * **Claude Code**: `get_usage` of its control protocol, without a conversation.
//! * **Codex**: `account/rateLimits/read` of its app server.
//! * **Antigravity**: `agy usage --json`.
//!
//! The others publish nothing that can be asked without leaving a service running. Nothing here is worked
//! out from what was spent: a percentage is the provider's, or there is none.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};

use crate::{agents, procs};

pub const ASKED: &[&str] = &["claude", "codex", "agy"];
const PATIENCE: Duration = Duration::from_secs(25);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanLimit {
    /// `session` (some hours), `weekly`, `monthly` or `other`.
    pub kind: &'static str,
    /// The model or group it is about, when it is not about everything.
    pub scope: Option<String>,
    /// From 0 to 100.
    pub used: f64,
    /// Milliseconds since 1970; absent when it was not said.
    pub resets_at: Option<i64>,
    pub minutes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    /// Which of its accounts; empty for the main one.
    pub account: String,
    pub name: String,
    /// As the provider calls it: `max`, `plus`…
    pub plan: Option<String>,
    pub limits: Vec<PlanLimit>,
    /// `signedOut`, `none` (an account without limits), `failed`.
    pub problem: Option<&'static str>,
    pub detail: Option<String>,
    pub read_at: i64,
}

/// `2026-12-29T20:00:00+00:00` in milliseconds.
pub fn millis(text: &str) -> Option<i64> {
    let number = |from: usize, to: usize| text.get(from..to)?.parse::<i64>().ok();
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut rest = text.get(19..)?;
    let mut fraction = 0;
    if let Some(digits) = rest.strip_prefix('.') {
        let end = digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(digits.len());
        fraction = format!("{:0<3}", &digits[..end.min(3)]).parse().ok()?;
        rest = &digits[end..];
    }
    let away = match rest.as_bytes().first() {
        Some(sign @ (b'+' | b'-')) => {
            let minutes = rest.get(1..3)?.parse::<i64>().ok()? * 60 + rest.get(4..6)?.parse::<i64>().ok()?;
            if *sign == b'+' {
                minutes
            } else {
                -minutes
            }
        }
        _ => 0,
    };
    // Days since 1970, counting years from March so that the leap day is the last one.
    let (y, m) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    let days =
        y * 365 + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (m * 153 + 2) / 5 + day - 1 - 719_468;
    Some((((days * 24 + hour) * 60 + minute - away) * 60 + second) * 1000 + fraction)
}

fn kind_of(minutes: u64) -> &'static str {
    match minutes {
        0..=1440 => "session",
        1441..=20_160 => "weekly",
        20_161..=50_000 => "monthly",
        _ => "other",
    }
}

fn claude(answer: &Value) -> Result<(Option<String>, Vec<PlanLimit>), &'static str> {
    let plan = answer["subscription_type"].as_str().map(str::to_string);
    let rates = &answer["rate_limits"];
    if answer["rate_limits_available"] == false || rates.is_null() {
        return Err(if plan.is_some() { "none" } else { "signedOut" });
    }
    let used = |one: &Value, precise: &str, plain: &str| one[precise].as_f64().or(one[plain].as_f64());
    let mut limits: Vec<PlanLimit> = rates["limits"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|one| {
            Some(PlanLimit {
                kind: match one["group"].as_str().or(one["kind"].as_str())? {
                    "session" => "session",
                    "weekly" => "weekly",
                    "monthly" => "monthly",
                    _ => "other",
                },
                scope: one["scope"]["model"]["display_name"]
                    .as_str()
                    .or(one["scope"]["surface"].as_str())
                    .map(str::to_string),
                used: used(one, "percent_precise", "percent")?,
                resets_at: one["resets_at"].as_str().and_then(millis),
                minutes: None,
            })
        })
        .collect();
    for (key, kind) in [("five_hour", "session"), ("seven_day", "weekly")] {
        if !limits.iter().any(|limit| limit.kind == kind && limit.scope.is_none()) {
            if let Some(used) = used(&rates[key], "utilization_precise", "utilization") {
                limits.push(PlanLimit {
                    kind,
                    scope: None,
                    used,
                    resets_at: rates[key]["resets_at"].as_str().and_then(millis),
                    minutes: None,
                });
            }
        }
    }
    Ok((plan, limits))
}

fn codex(answer: &Value) -> (Option<String>, Vec<PlanLimit>) {
    let main = &answer["rateLimits"];
    let mut groups: Vec<(&Value, Option<String>)> = vec![(main, None)];
    for (id, other) in answer["rateLimitsByLimitId"].as_object().into_iter().flatten() {
        if Some(id.as_str()) != main["limitId"].as_str() {
            groups.push((other, Some(other["limitName"].as_str().unwrap_or(id).to_string())));
        }
    }
    let limits = groups
        .iter()
        .flat_map(|(group, scope)| {
            ["primary", "secondary"].iter().filter_map(move |key| {
                let window = &group[*key];
                let minutes = window["windowDurationMins"].as_u64();
                Some(PlanLimit {
                    kind: minutes.map_or("other", kind_of),
                    scope: scope.clone(),
                    used: window["usedPercent"].as_f64()?,
                    resets_at: window["resetsAt"].as_i64().map(|s| s * 1000),
                    minutes,
                })
            })
        })
        .collect();
    (main["planType"].as_str().map(str::to_string), limits)
}

fn agy(answer: &Value) -> Vec<PlanLimit> {
    let groups = answer["command"]["data"]["groups"].as_array();
    groups
        .into_iter()
        .flatten()
        .flat_map(|group| {
            group["buckets"].as_array().into_iter().flatten().filter_map(|one| {
                Some(PlanLimit {
                    kind: match one["window"].as_str().unwrap_or_default() {
                        "weekly" => "weekly",
                        "monthly" => "monthly",
                        "daily" | "hourly" | "five_hour" => "session",
                        _ => "other",
                    },
                    scope: group["name"].as_str().map(str::to_string),
                    used: ((1.0 - one["remaining_fraction"].as_f64()?) * 100.0).clamp(0.0, 100.0),
                    resets_at: one["reset_time"].as_str().and_then(millis),
                    minutes: None,
                })
            })
        })
        .collect()
}

type Env = [(String, String)];

/// A program with nothing to work on: an empty folder, so that no project's configuration takes part.
async fn start(program: &Path, args: &[&str], env: &Env) -> Result<Child, String> {
    let folder = crate::paths::temporary().join("empty");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(folder)
        .env("PATH", agents::login_path().await)
        .envs(env.iter().map(|(name, value)| (name, value)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    command.spawn().map_err(|e| e.to_string())
}

/// Says some lines and waits for the one that answers; then the program is let go with all it started.
async fn talk(
    mut child: Child,
    lines: &[Value],
    answer: impl Fn(&Value) -> Option<Result<Value, String>>,
) -> Result<Value, String> {
    let pid = child.id();
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err("no input or output".into());
    };
    let conversation = async {
        for line in lines {
            stdin.write_all(format!("{line}\n").as_bytes()).await.map_err(|e| e.to_string())?;
        }
        stdin.flush().await.map_err(|e| e.to_string())?;
        let mut said = BufReader::new(stdout).split(b'\n');
        while let Some(line) = said.next_segment().await.map_err(|e| e.to_string())? {
            if let Some(found) = serde_json::from_slice::<Value>(&line).ok().as_ref().and_then(&answer) {
                return found;
            }
        }
        Err("it ended without answering".to_string())
    };
    let found =
        tokio::time::timeout(PATIENCE, conversation).await.unwrap_or_else(|_| Err("it did not answer in time".into()));
    drop(stdin);
    if tokio::time::timeout(Duration::from_secs(2), child.wait()).await.is_err() {
        if let Some(pid) = pid {
            let _ = tokio::task::spawn_blocking(move || procs::end(&procs::Table::read().tree(pid))).await;
        }
    }
    found
}

fn signed_out(message: &str) -> bool {
    let message = message.to_lowercase();
    ["log in", "login", "logged", "sign in", "signed", "authenticat", "unauthorized"]
        .iter()
        .any(|word| message.contains(word))
}

pub async fn read(id: &str, name: &str, program: PathBuf, account: &str, env: &Env) -> Plan {
    let mut plan = Plan {
        id: id.into(),
        account: account.into(),
        name: name.into(),
        plan: None,
        limits: vec![],
        problem: None,
        detail: None,
        read_at: crate::db::now(),
    };
    let found = match id {
        "claude" => ask_claude(&program, env).await.map(|answer| claude(&answer)),
        "codex" => ask_codex(&program, env).await.map(|answer| Ok(codex(&answer))),
        _ => ask_agy(&program, env).await.map(|answer| Ok((None, agy(&answer)))),
    };
    match found {
        Ok(Ok((kind, limits))) => {
            plan.problem = limits.is_empty().then_some("none");
            (plan.plan, plan.limits) = (kind, limits);
        }
        Ok(Err(problem)) => plan.problem = Some(problem),
        Err(message) => {
            plan.problem = Some(if signed_out(&message) { "signedOut" } else { "failed" });
            plan.detail = Some(message.chars().take(300).collect());
        }
    }
    plan
}

async fn ask_claude(program: &Path, env: &Env) -> Result<Value, String> {
    // Without the user's settings: their hooks are for their conversations, and this is not one.
    let args = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--setting-sources=",
    ];
    let ask = |id: &str, request: Value| json!({ "type": "control_request", "request_id": id, "request": request });
    let lines = [
        ask("hello", json!({ "subtype": "initialize" })),
        ask("usage", json!({ "subtype": "get_usage", "skip_behaviors": true })),
    ];
    talk(start(program, &args, env).await?, &lines, |message| {
        let response = &message["response"];
        (message["type"] == "control_response" && response["request_id"] == "usage").then(|| {
            match response["subtype"].as_str() {
                Some("success") => Ok(response["response"].clone()),
                _ => Err(response["error"].as_str().unwrap_or("it did not say").to_string()),
            }
        })
    })
    .await
}

async fn ask_codex(program: &Path, env: &Env) -> Result<Value, String> {
    let lines = [
        json!({ "id": 0, "method": "initialize", "params": { "clientInfo": { "name": "consoleflow", "title": "ConsoleFlow", "version": env!("CARGO_PKG_VERSION") } } }),
        json!({ "method": "initialized" }),
        json!({ "id": 1, "method": "account/rateLimits/read" }),
    ];
    talk(start(program, &["app-server"], env).await?, &lines, |message| {
        (message["id"] == 1 && message.get("method").is_none()).then(|| match message.get("error") {
            Some(error) => Err(error["message"].as_str().unwrap_or("it did not say").to_string()),
            None => Ok(message["result"].clone()),
        })
    })
    .await
}

async fn ask_agy(program: &Path, env: &Env) -> Result<Value, String> {
    let mut child = start(program, &["usage", "--json"], env).await?;
    drop(child.stdin.take());
    let mut said = String::new();
    let mut out = child.stdout.take().ok_or("no output")?.take(1024 * 1024);
    tokio::time::timeout(PATIENCE, out.read_to_string(&mut said))
        .await
        .map_err(|_| "it did not answer in time")?
        .map_err(|e| e.to_string())?;
    let answer: Value =
        serde_json::from_str(said.trim()).map_err(|_| said.trim().chars().take(300).collect::<String>())?;
    if answer["status"] == "SUCCESS" {
        Ok(answer)
    } else {
        Err(answer["error"].as_str().or(answer["response"].as_str()).unwrap_or("it did not say").to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_read_as_they_are_written() {
        assert_eq!(millis("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(millis("2024-02-29T12:30:15.250Z"), Some(1_709_209_815_250));
        assert_eq!(millis("2026-12-29T20:00:00+00:00"), millis("2026-12-29T17:00:00-03:00"));
        assert_eq!(millis("mañana"), None);
    }

    #[test]
    fn each_program_says_it_its_own_way() {
        // Trimmed from what the real ones answered on 2026-12-25.
        let (plan, limits) = claude(&json!({ "subscription_type": "max", "rate_limits_available": true, "rate_limits": { "limits": [
            { "kind": "session", "group": "session", "percent": 10, "percent_precise": 9.2, "resets_at": "2026-12-25T22:30:00+00:00", "scope": null },
            { "kind": "weekly_scoped", "group": "weekly", "percent": 4, "resets_at": null, "scope": { "model": { "id": null, "display_name": "Fable" }, "surface": null } },
        ] } }))
        .unwrap();
        assert_eq!(plan.as_deref(), Some("max"));
        assert_eq!((limits[0].kind, limits[0].used), ("session", 9.2));
        assert_eq!((limits[1].kind, limits[1].scope.as_deref(), limits[1].resets_at), ("weekly", Some("Fable"), None));
        assert_eq!(claude(&json!({ "subscription_type": null, "rate_limits": null })).unwrap_err(), "signedOut");

        let window = |used: u64, minutes: u64| json!({ "usedPercent": used, "windowDurationMins": minutes, "resetsAt": 1_798_245_335 });
        let main = json!({ "limitId": "codex", "planType": "plus", "primary": window(22, 300), "secondary": window(61, 10_080) });
        let (plan, limits) = codex(&json!({ "rateLimits": main, "rateLimitsByLimitId": { "codex": main } }));
        assert_eq!(plan.as_deref(), Some("plus"));
        assert_eq!(limits.iter().map(|l| (l.kind, l.used)).collect::<Vec<_>>(), [("session", 22.0), ("weekly", 61.0)]);
        assert_eq!(limits[0].resets_at, Some(1_798_245_335_000));

        let limits = agy(
            &json!({ "command": { "data": { "groups": [{ "name": "Gemini Models", "buckets": [{ "window": "weekly", "remaining_fraction": 0.75, "reset_time": "2026-12-29T12:45:03Z" }] }] } } }),
        );
        assert_eq!((limits[0].kind, limits[0].used), ("weekly", 25.0));
    }

    /// Against the programs of this machine and their own sessions. It reads limits; it asks nothing to a model.
    #[tokio::test]
    #[ignore]
    async fn the_real_ones() {
        for id in ASKED {
            let Some(program) = agents::on_path(id, agents::login_path().await) else { continue };
            let start = std::time::Instant::now();
            let plan = read(id, id, program, "", &[]).await;
            println!("{id} in {:?}: {:?} {:?} {:?}", start.elapsed(), plan.problem, plan.detail, plan.limits);
        }
    }
}
