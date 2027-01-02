//! Everything the window can ask for. Thin on purpose: each one hands over to the module that knows.
//!
//! A terminal's window can already type any command, so paths are not policed here as if that were a
//! boundary. What is policed is what leaves the machine (`net.rs`) and the agents' requests
//! (`attention.rs`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody, Response};
use tauri::{AppHandle, Manager, State};
use tokio_util::sync::CancellationToken;

use crate::agents::{self, Hooks};
use crate::attach::{Attachment, Attachments, DocBlock};
use crate::attention::{Attention, Certainty, Kind, Notice, Source};
use crate::contracts::Approval;
use crate::db::{Asked, Db, Event, Handoff, HistoryEntry, Project, Run, Snippet, Suggestion};
use crate::ledger::{self, UsageRow};
use crate::net::Failure;
use crate::term::{self, Terminals};
use crate::{
    accounts, answers, far, files, git, git_tool, lang, plans, prompt, secret_scan, secrets, shell_integration, shells,
    talks,
};

type Result<T> = std::result::Result<T, String>;

/// Off the window's thread: a slow disk or a program that does not end must not freeze anything.
async fn away<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------------------------------
// The app

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Boot {
    pub settings: serde_json::Map<String, Value>,
    pub projects: Vec<Project>,
    pub shells: Vec<shells::Profile>,
    pub layouts: Vec<(String, String, Value)>,
    pub home: String,
    pub version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub locale: Option<String>,
    /// Milliseconds since the process started, for the benchmark.
    pub started_ms: u64,
    /// Driven by the desktop suite, which may then reach the terminals of the page.
    pub test: bool,
    /// Whether it can put its next version in its own place.
    pub updates: bool,
}

pub fn started() -> std::time::Instant {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    *START.get_or_init(std::time::Instant::now)
}

fn home() -> String {
    dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_else(|| "/".into())
}

#[tauri::command]
pub async fn boot(db: State<'_, Db>) -> Result<Boot> {
    Ok(Boot {
        settings: db.settings()?,
        projects: db.projects()?,
        shells: shells::discover(),
        layouts: db.layouts()?,
        home: home(),
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        locale: sys_locale::get_locale(),
        started_ms: started().elapsed().as_millis() as u64,
        test: cfg!(feature = "test-bridge"),
        updates: crate::updates::enabled(),
    })
}

#[tauri::command]
pub async fn set_setting(db: State<'_, Db>, key: String, value: Value) -> Result<()> {
    db.set_setting(&key, &value)
}

#[tauri::command]
pub async fn app_quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = url::Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https" | "mailto") {
        return Err("only web addresses are opened".into());
    }
    // The suites are told; whoever is at the machine does not get a tab.
    #[cfg(feature = "test-bridge")]
    if true {
        let _ = &app;
        println!("{}", serde_json::json!({ "browser": url }));
        return Ok(());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reveal_path(app: AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

/// What helps to understand a problem, without anything of the user's: no paths, commands or keys.
#[tauri::command]
pub async fn diagnostics(app: AppHandle) -> Result<Value> {
    let terminals = app.state::<Arc<Terminals>>().stats();
    let notices = app.state::<Arc<Attention>>().list();
    let pids: Vec<u32> = terminals.iter().filter_map(|t| t.pid).collect();
    let usage = away(move || Ok(crate::procs::usage(&pids))).await?;
    let own = away(|| Ok(crate::procs::usage(&[std::process::id()]))).await?;
    Ok(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "osVersion": sysinfo::System::os_version(),
        "arch": std::env::consts::ARCH,
        "uptimeMs": started().elapsed().as_millis() as u64,
        "terminals": terminals.iter().map(|t| json!({ "pending": t.pending, "unacked": t.unacked, "read": t.read })).collect::<Vec<_>>(),
        "terminalsUsage": usage.iter().map(|(_, memory, cpu)| json!({ "memory": memory, "cpu": cpu })).collect::<Vec<_>>(),
        "appUsage": own.first().map(|(_, memory, cpu)| json!({ "memory": memory, "cpu": cpu })),
        "openNotices": notices.iter().filter(|n| n.state == crate::attention::State::Open).count(),
    }))
}

#[tauri::command]
pub async fn save_text(app: AppHandle, name: String, text: String) -> Result<Option<String>> {
    let Some(path) = pick(&app, move |dialog| dialog.set_file_name(name).blocking_save_file()).await? else {
        return Ok(None);
    };
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn open_text(app: AppHandle) -> Result<Option<String>> {
    let Some(path) = pick(&app, |dialog| dialog.blocking_pick_file()).await? else { return Ok(None) };
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 1024 * 1024 {
        return Err("that file is too big".into());
    }
    std::fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

async fn pick(
    app: &AppHandle,
    ask: impl FnOnce(tauri_plugin_dialog::FileDialogBuilder<tauri::Wry>) -> Option<tauri_plugin_dialog::FilePath>
        + Send
        + 'static,
) -> Result<Option<PathBuf>> {
    use tauri_plugin_dialog::DialogExt;
    #[cfg(feature = "test-bridge")]
    if let Some(path) = crate::test_bridge::chosen() {
        return Ok(Some(path.into()));
    }
    let dialog = app.dialog().file();
    let dialog = match app.get_webview_window("main") {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    };
    away(move || Ok(ask(dialog).and_then(|p| p.into_path().ok()))).await
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>> {
    Ok(pick(&app, |dialog| dialog.blocking_pick_folder()).await?.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_file(app: AppHandle) -> Result<Option<String>> {
    Ok(pick(&app, |dialog| dialog.blocking_pick_file()).await?.map(|p| p.to_string_lossy().into_owned()))
}

/// Several at once, of any kind or only pictures.
#[tauri::command]
pub async fn pick_files(app: AppHandle, pictures: bool) -> Result<Vec<String>> {
    use tauri_plugin_dialog::DialogExt;
    #[cfg(feature = "test-bridge")]
    if let Some(path) = crate::test_bridge::chosen() {
        return Ok(vec![path]);
    }
    let mut dialog = app.dialog().file();
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    if pictures {
        dialog = dialog
            .add_filter("PNG, JPEG, GIF, WebP, SVG", &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic"]);
    }
    away(move || {
        let all = dialog.blocking_pick_files().unwrap_or_default();
        Ok(all
            .into_iter()
            .filter_map(|one| one.into_path().ok())
            .map(|one| one.to_string_lossy().into_owned())
            .collect())
    })
    .await
}

// ---------------------------------------------------------------------------------------------------
// Terminals

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTerminal {
    pub id: String,
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub cwd: String,
    #[serde(default)]
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
    pub project_id: String,
    /// `claude` and the like, when what runs is an agent and not a shell.
    #[serde(default)]
    pub agent: Option<String>,
    /// Which account each agent uses there, for the ones that do not use the main one.
    #[serde(default)]
    pub accounts: HashMap<String, String>,
    /// A connection to another computer.
    #[serde(default)]
    pub remote: bool,
    /// It goes through the connection that this other terminal has open.
    #[serde(default)]
    pub via: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub pid: Option<u32>,
    pub cwd: String,
    /// The shell will mark its prompts and commands.
    pub integrated: bool,
    /// The agent tells what it is doing.
    pub hooked: bool,
}

fn says_spanish(db: &Db) -> bool {
    match db.setting("language").as_ref().and_then(|v| v.as_str()) {
        Some("es") => true,
        Some("auto") => sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("es")),
        _ => false,
    }
}

#[tauri::command]
pub async fn term_open(
    terminals: State<'_, Arc<Terminals>>,
    hooks: State<'_, Arc<Hooks>>,
    secrets: State<'_, Arc<secrets::Secrets>>,
    db: State<'_, Db>,
    spec: OpenTerminal,
    output: Channel<InvokeResponseBody>,
) -> Result<Opened> {
    // A folder that is gone is not a reason to be left without a terminal.
    let cwd = if Path::new(&spec.cwd).is_dir() { spec.cwd.clone() } else { home() };
    let mut launch = term::Launch {
        program: spec.program,
        args: spec.args,
        cwd: cwd.clone(),
        env: spec.env,
        wait_for_jobs: !spec.remote,
        cols: spec.cols,
        rows: spec.rows,
    };
    let mut integrated = false;
    let mut on_end: Option<Box<dyn FnOnce() + Send>> = None;
    let mut hooked = false;
    match spec.agent.as_deref() {
        // Its configuration may name programs to go through, which are where the user's shell finds them.
        None if spec.remote => {
            launch.env.insert(0, ("PATH".into(), agents::login_path().await.into()));
            let ours = match &spec.via {
                Some(other) => far::through(other),
                None => far::share(&spec.id),
            };
            launch.args.splice(0..0, ours);
        }
        None => {
            // For who types the agent's name. A terminal opens even if one of them is gone.
            for (agent, account) in &spec.accounts {
                launch.env.extend(accounts::ready(&db, agent, account).unwrap_or_default());
            }
            if let Some(ours) = shell_integration::prepare(&launch.program, &launch.args, &launch.env) {
                integrated = true;
                launch.program = ours.program;
                launch.args = ours.args;
                launch.env.extend(ours.env);
            }
        }
        Some(agent) => {
            launch.env.insert(0, ("PATH".into(), git_tool::reach(agents::login_path().await)));
            if let Some(account) = spec.accounts.get(agent) {
                launch.env.extend(accounts::ready(&db, agent, account)?);
            }
            if agents::KNOWN.iter().any(|k| k.id == agent && k.hooks) {
                let watch = hooks.watch(&spec.project_id, &spec.id).await?;
                hooked = true;
                launch.args.splice(0..0, watch.args);
                launch.env.extend(watch.env);
                let (hooks, token) = (hooks.inner().clone(), watch.token);
                on_end = Some(Box::new(move || hooks.forget(&token)));
            }
        }
    }
    // On another computer there is no `cf-run`, and the value would have to travel there.
    if !spec.remote {
        let spanish = says_spanish(&db);
        let path = launch.env.iter().rev().find(|(name, _)| name.eq_ignore_ascii_case("path")).map(|(_, v)| v.clone());
        if let Some((env, token)) = secrets.watch(&spec.project_id, &spec.id, spanish, path) {
            launch.env.extend(env);
            let (secrets, before) = (secrets.inner().clone(), on_end.take());
            on_end = Some(Box::new(move || {
                secrets.forget(&token);
                if let Some(before) = before {
                    before();
                }
            }));
        }
    }
    let terminals = terminals.inner().clone();
    let pid = away(move || terminals.open(spec.id, launch, output, on_end)).await?;
    Ok(Opened { pid, cwd, integrated, hooked })
}

/// Synchronous: keys arrive in the order they were pressed.
#[tauri::command]
pub fn term_write(terminals: State<'_, Arc<Terminals>>, id: String, data: String) -> Result<()> {
    terminals.write(&id, data.into_bytes())
}

#[tauri::command]
pub fn term_ack(terminals: State<'_, Arc<Terminals>>, id: String, bytes: usize) {
    terminals.ack(&id, bytes);
}

#[tauri::command]
pub fn term_resize(terminals: State<'_, Arc<Terminals>>, id: String, cols: u16, rows: u16) -> Result<()> {
    terminals.resize(&id, cols, rows)
}

#[tauri::command]
pub async fn term_close(terminals: State<'_, Arc<Terminals>>, id: String) -> Result<()> {
    let terminals = terminals.inner().clone();
    away(move || {
        terminals.close(&id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn term_foreground(terminals: State<'_, Arc<Terminals>>, id: String) -> Result<Option<term::Foreground>> {
    let terminals = terminals.inner().clone();
    away(move || Ok(terminals.foreground(&id))).await
}

#[tauri::command]
pub async fn term_wait_for_jobs(terminals: State<'_, Arc<Terminals>>, id: String, since: u64) -> Result<Option<i64>> {
    Ok(terminals.wait_for_jobs(&id, since).await)
}

#[tauri::command]
pub async fn term_stats(terminals: State<'_, Arc<Terminals>>) -> Result<Vec<term::Stats>> {
    Ok(terminals.stats())
}

/// The folder each of these shells is in, by the system, when it is not the one that is known: a shell says it at its
/// prompt, and `cd project && claude` does not go back to it for hours.
#[tauri::command]
pub async fn term_folders(
    terminals: State<'_, Arc<Terminals>>,
    known: HashMap<String, String>,
) -> Result<HashMap<String, String>> {
    let sessions: Vec<_> = terminals.stats().into_iter().filter_map(|one| Some((one.id, one.pid?))).collect();
    away(move || {
        let pids: Vec<_> = sessions.iter().filter(|(id, _)| known.contains_key(id)).map(|(_, pid)| *pid).collect();
        let found = crate::procs::folders(&pids);
        let moved = sessions.into_iter().filter_map(|(id, pid)| {
            let (is, was) = (found.get(&pid)?, known.get(&id)?);
            // The same one through a link is not another: the shell's own name for it is better.
            let same = std::fs::canonicalize(was).is_ok_and(|was| std::fs::canonicalize(is).is_ok_and(|is| is == was));
            (!same && is.is_dir()).then(|| (id, is.to_string_lossy().into_owned()))
        });
        Ok(moved.collect())
    })
    .await
}

/// What each of these sessions listens on.
#[tauri::command]
pub async fn term_ports(terminals: State<'_, Arc<Terminals>>) -> Result<HashMap<String, Vec<u16>>> {
    let sessions: Vec<_> = terminals.stats().into_iter().filter_map(|one| Some((one.id, one.pid?))).collect();
    away(move || Ok(crate::ports::of(&sessions))).await
}

/// The paths as that program reads them, or an error naming what cannot be typed safely.
#[tauri::command]
pub async fn quote_paths(program: String, paths: Vec<String>) -> Result<String> {
    let how = shells::quoting(&program);
    let quoted: Option<Vec<String>> = paths.iter().map(|p| shells::quote(p, how)).collect();
    quoted.map(|all| all.join(" ")).ok_or_else(|| "UNQUOTABLE".into())
}

// ---------------------------------------------------------------------------------------------------
// Projects, history and layouts

/// A project is the repository a folder is in, or the folder itself.
#[tauri::command]
pub async fn project_for(db: State<'_, Db>, path: String) -> Result<Project> {
    let folder = PathBuf::from(&path);
    let root = away(move || Ok(git::root_of(&folder).unwrap_or(folder))).await?;
    db.project_for(&root.to_string_lossy())
}

#[tauri::command]
pub async fn projects(db: State<'_, Db>) -> Result<Vec<Project>> {
    db.projects()
}

#[tauri::command]
pub async fn update_project(db: State<'_, Db>, id: String, name: String, prefs: Value) -> Result<()> {
    db.update_project(&id, &name, &prefs)
}

#[tauri::command]
pub async fn forget_project(db: State<'_, Db>, id: String) -> Result<()> {
    db.forget_project(&id)
}

#[tauri::command]
pub async fn history_add(db: State<'_, Db>, project_id: String, entry: HistoryEntry, keep_days: i64) -> Result<()> {
    let entry = away(move || {
        let output = entry.output.as_deref().map(secret_scan::hide);
        Ok(HistoryEntry { command: secret_scan::hide(&entry.command), output, ..entry })
    })
    .await?;
    db.add_history(&project_id, &entry, keep_days)
}

#[tauri::command]
pub async fn handoff_add(db: State<'_, Db>, project_id: String, handoff: Handoff, keep_days: i64) -> Result<()> {
    let handoff = away(move || {
        Ok(Handoff { title: secret_scan::hide(&handoff.title), body: secret_scan::hide(&handoff.body), ..handoff })
    })
    .await?;
    db.add_handoff(&project_id, &handoff, keep_days)
}

#[tauri::command]
pub async fn timeline(db: State<'_, Db>, project_id: String, asked: Asked) -> Result<Vec<Event>> {
    db.timeline(&project_id, &asked)
}

#[tauri::command]
pub async fn timeline_evidence(
    db: State<'_, Db>,
    project_id: String,
    kind: String,
    id: i64,
    keep_days: i64,
) -> Result<Option<String>> {
    db.evidence(&project_id, &kind, id, keep_days)
}

/// What is in it was already hidden, text by text (`hide_secrets`).
#[tauri::command]
pub async fn run_add(db: State<'_, Db>, project_id: String, run: Run, keep_days: i64) -> Result<()> {
    db.add_run(&project_id, &run, keep_days)
}

#[tauri::command]
pub async fn runs(db: State<'_, Db>, project_id: String, recipe: String, keep_days: i64) -> Result<Vec<Run>> {
    db.runs(&project_id, &recipe, keep_days)
}

/// The same texts with what looks like a credential hidden: what goes to a file is looked at first.
#[tauri::command]
pub async fn hide_secrets(texts: Vec<String>) -> Result<Vec<String>> {
    away(move || Ok(texts.iter().map(|one| secret_scan::hide(one)).collect())).await
}

#[tauri::command]
pub async fn history_forget_outputs(db: State<'_, Db>) -> Result<()> {
    db.forget_outputs()
}

#[tauri::command]
pub async fn history_suggest(
    db: State<'_, Db>,
    project_id: String,
    prefix: String,
    limit: usize,
) -> Result<Vec<Suggestion>> {
    db.suggest(&project_id, &prefix, limit)
}

#[tauri::command]
pub async fn history_search(
    db: State<'_, Db>,
    project_id: String,
    needle: String,
    limit: usize,
) -> Result<Vec<Suggestion>> {
    db.search_history(&project_id, &needle, limit)
}

#[tauri::command]
pub async fn history_clear(db: State<'_, Db>, project_id: String) -> Result<usize> {
    db.clear_history(&project_id)
}

#[tauri::command]
pub async fn snippets(db: State<'_, Db>, project_id: String) -> Result<Vec<Snippet>> {
    db.snippets(&project_id)
}

#[tauri::command]
pub async fn snippet_save(db: State<'_, Db>, snippet: Snippet) -> Result<()> {
    db.save_snippet(&snippet)
}

#[tauri::command]
pub async fn snippet_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.delete_snippet(&id)
}

#[tauri::command]
pub async fn layout_save(db: State<'_, Db>, id: String, name: String, body: Value) -> Result<()> {
    db.save_layout(&id, &name, &body)
}

/// What each terminal shows, in runs with their style. `open` are all there are: of the others nothing is kept.
#[tauri::command]
pub async fn screens_save(
    app: AppHandle,
    screens: Vec<(String, Vec<(Option<String>, String)>)>,
    open: Vec<String>,
) -> Result<()> {
    away(move || {
        let drawn: Vec<_> = screens.into_iter().map(|(id, runs)| (id, secret_scan::hide_drawn(&runs))).collect();
        app.state::<Db>().save_screens(&drawn, &open)
    })
    .await
}

#[tauri::command]
pub async fn screens_read(db: State<'_, Db>, panes: Vec<String>) -> Result<Vec<(String, String, i64)>> {
    db.screens(&panes)
}

#[tauri::command]
pub async fn layout_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.delete_layout(&id)
}

// ---------------------------------------------------------------------------------------------------
// The prompt, Git and files

#[derive(Default)]
pub struct ShownPrompt(Mutex<Option<prompt::Prompt>>);

/// The files of the prompt, as the settings and the Git there is now ask for.
fn write_prompt(app: &AppHandle) -> Result<()> {
    let Some(shown) = lock(&app.state::<ShownPrompt>().0).clone() else { return Ok(()) };
    let own = git_tool::uses_own().then(git_tool::bin);
    prompt::write(&crate::paths::shell_scripts(), &shown, git_tool::program().is_some(), own.as_deref())
}

#[tauri::command]
pub async fn prompt_set(app: AppHandle, prompt: prompt::Prompt) -> Result<()> {
    *lock(&app.state::<ShownPrompt>().0) = Some(prompt);
    away(move || write_prompt(&app)).await
}

#[tauri::command]
pub async fn git_tool_status(app: AppHandle) -> Result<git_tool::Status> {
    away(move || {
        let status = git_tool::status();
        // It may have been installed by hand since the prompt was written.
        write_prompt(&app)?;
        Ok(status)
    })
    .await
}

#[tauri::command]
pub async fn git_tool_install(app: AppHandle, progress: Channel<(u64, u64)>) -> std::result::Result<bool, Failure> {
    let stop = CancellationToken::new();
    if lock(&app.state::<Fetching>().0).replace(stop.clone()).is_some() {
        return Err(Failure::new("busy", "Git is already being brought"));
    }
    let result = git_tool::install(stop, |done, total| {
        let _ = progress.send((done, total));
    })
    .await;
    lock(&app.state::<Fetching>().0).take();
    let _ = away(move || write_prompt(&app)).await;
    result
}

#[tauri::command]
pub async fn git_tool_cancel(fetching: State<'_, Fetching>) -> Result<()> {
    if let Some(stop) = &*lock(&fetching.0) {
        stop.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn git_tool_remove(app: AppHandle) -> Result<()> {
    away(move || {
        git_tool::remove()?;
        write_prompt(&app)
    })
    .await
}

#[tauri::command]
pub async fn git_status(path: String) -> Result<Option<(git::GitInfo, Vec<git::Changed>)>> {
    away(move || {
        if git::root_of(Path::new(&path)).is_none() {
            return Ok(None);
        }
        git::status(Path::new(&path)).map(Some)
    })
    .await
}

#[tauri::command]
pub async fn git_diff(
    root: String,
    path: String,
    from: Option<String>,
    since: Option<String>,
) -> Result<git::FileDiff> {
    away(move || git::diff(Path::new(&root), &path, from.as_deref(), since.as_deref())).await
}

/// The commits of the past, or the ones of a file.
#[tauri::command]
pub async fn git_log(root: String, path: Option<String>, skip: usize, limit: usize) -> Result<Vec<git::Past>> {
    away(move || git::log(Path::new(&root), path.as_deref(), skip, limit)).await
}

/// Its whole message, and the files it changed.
#[tauri::command]
pub async fn git_commit_files(root: String, id: String) -> Result<(String, Vec<git::Changed>)> {
    away(move || git::commit_files(Path::new(&root), &id)).await
}

#[tauri::command]
pub async fn git_commit_diff(root: String, path: String, from: Option<String>, id: String) -> Result<git::FileDiff> {
    away(move || git::diff_in(Path::new(&root), &path, from.as_deref(), &id)).await
}

#[tauri::command]
pub async fn git_undo_commit(root: String, id: String) -> Result<String> {
    away(move || git::undo_commit(Path::new(&root), &id)).await
}

/// The hooks of a repository look for their programs where the user's shell does.
async fn with_git<T: Send + 'static>(
    root: String,
    work: impl FnOnce(&Path, &str) -> Result<T> + Send + 'static,
) -> Result<T> {
    let path = agents::login_path().await;
    away(move || work(Path::new(&root), path)).await
}

#[tauri::command]
pub async fn git_stage(root: String, paths: Vec<String>, on: bool) -> Result<()> {
    with_git(root, move |root, _| git::stage(root, &paths, on)).await
}

#[tauri::command]
pub async fn git_discard(root: String, path: String) -> Result<()> {
    with_git(root, move |root, _| git::discard(root, &path)).await
}

#[tauri::command]
pub async fn git_commit(root: String, message: String, all: bool) -> Result<()> {
    with_git(root, move |root, path| git::commit(root, &message, all, path)).await
}

/// `push`, `pull` or `fetch`, with the user's own Git and its own sign-in.
#[tauri::command]
pub async fn git_sync(root: String, what: git::Sync) -> Result<()> {
    let path = agents::login_path().await;
    git::sync(Path::new(&root), what, path).await
}

#[tauri::command]
pub async fn git_branches(root: String) -> Result<Vec<String>> {
    with_git(root, |root, _| git::branches(root)).await
}

#[tauri::command]
pub async fn git_switch(root: String, branch: String, create: bool) -> Result<()> {
    with_git(root, move |root, path| git::switch(root, &branch, create, path)).await
}

#[tauri::command]
pub async fn git_worktrees(path: String) -> Result<Vec<git::Worktree>> {
    away(move || git::worktrees(Path::new(&path))).await
}

#[tauri::command]
pub async fn git_worktree_add(path: String, branch: String) -> Result<git::Worktree> {
    away(move || git::add_worktree(Path::new(&path), &branch)).await
}

/// What a branch has that the one it comes from does not.
#[tauri::command]
pub async fn git_work(root: String) -> Result<Option<git::Work>> {
    away(move || git::work(Path::new(&root))).await
}

#[tauri::command]
pub async fn git_merge(root: String) -> Result<()> {
    with_git(root, git::merge).await
}

/// The copy goes away; its branch, only when nothing of it would be lost. Says whether it did.
#[tauri::command]
pub async fn git_worktree_remove(root: String) -> Result<bool> {
    away(move || git::remove_worktree(Path::new(&root))).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    pub is_dir: bool,
    pub line: Option<u32>,
}

/// What a piece of text under the pointer names, if it exists: `src/app.ts:12:4`, `~/x`, `"a b.txt"`.
#[tauri::command]
pub async fn resolve_path(cwd: String, text: String) -> Result<Option<Found>> {
    away(move || Ok(resolve(&cwd, &text))).await
}

fn resolve(cwd: &str, text: &str) -> Option<Found> {
    let text = text.trim().trim_matches(['"', '\'', '`', '(', ')', '[', ']', '<', '>', ',', ';']);
    let text = text.strip_prefix("file://").unwrap_or(text);
    if text.is_empty() {
        return None;
    }
    let at = |text: &str| {
        let path = match text.strip_prefix("~/") {
            Some(rest) => PathBuf::from(home()).join(rest),
            None => Path::new(cwd).join(text),
        };
        path.exists().then_some(path)
    };
    let done = |path: PathBuf, line| Found { is_dir: path.is_dir(), path: path.to_string_lossy().into_owned(), line };
    if let Some(path) = at(text) {
        return Some(done(path, None));
    }
    let (name, rest) = text.split_once(':').filter(|(name, _)| name.len() > 1).or_else(|| {
        // `C:\x\y.rs:12` keeps its first colon.
        let from = text.get(2..)?.find(':')? + 2;
        Some((&text[..from], &text[from + 1..]))
    })?;
    let line = rest.split(':').next()?.trim_end_matches('.').parse().ok();
    at(name).map(|path| done(path, line))
}

/// What there is in the project whose path has these letters in this order.
#[tauri::command]
pub async fn find_files(root: String, query: String, limit: usize) -> Result<Vec<files::Found>> {
    away(move || files::find(Path::new(&root), &query, limit)).await
}

/// The folder of a project the user opened: the page cannot name another one.
async fn in_project<T: Send + 'static>(
    db: &Db,
    root: String,
    work: impl FnOnce(&Path) -> Result<T> + Send + 'static,
) -> Result<T> {
    if !far::known(&root) && !db.projects()?.iter().any(|one| one.path == root) {
        return Err("OUTSIDE".into());
    }
    away(move || work(Path::new(&root))).await
}

#[tauri::command]
pub async fn list_folder(db: State<'_, Db>, root: String, path: String) -> Result<Vec<files::Entry>> {
    in_project(&db, root, move |root| files::list(root, &path)).await
}

/// The lines of its files that have a text.
#[tauri::command]
pub async fn search_text(db: State<'_, Db>, root: String, dir: String, text: String) -> Result<files::Hits> {
    in_project(&db, root, move |root| files::search_in(root, &dir, &text)).await
}

#[tauri::command]
pub async fn file_read(
    db: State<'_, Db>,
    root: String,
    path: String,
    unless: Option<String>,
) -> Result<Option<files::Text>> {
    in_project(&db, root, move |root| files::read(root, &path, unless.as_deref())).await
}

#[tauri::command]
pub async fn file_save(
    db: State<'_, Db>,
    root: String,
    path: String,
    text: String,
    stamp: Option<String>,
) -> Result<String> {
    in_project(&db, root, move |root| files::save(root, &path, &text, stamp.as_deref())).await
}

#[tauri::command]
pub async fn file_create(db: State<'_, Db>, root: String, path: String, folder: bool) -> Result<()> {
    in_project(&db, root, move |root| files::create(root, &path, folder)).await
}

#[tauri::command]
pub async fn file_rename(db: State<'_, Db>, root: String, from: String, to: String) -> Result<()> {
    in_project(&db, root, move |root| files::rename(root, &from, &to)).await
}

#[tauri::command]
pub async fn file_browse(app: AppHandle, db: State<'_, Db>, root: String, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let page = in_project(&db, root, move |root| files::page(root, &path)).await?;
    let page = url::Url::from_file_path(&page).map_err(|()| "OUTSIDE")?.to_string();
    #[cfg(feature = "test-bridge")]
    if true {
        let _ = &app;
        println!("{}", json!({ "browser": page }));
        return Ok(());
    }
    app.opener().open_url(page, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_remove(db: State<'_, Db>, root: String, path: String) -> Result<()> {
    in_project(&db, root, move |root| files::remove(root, &path)).await
}

// ---------------------------------------------------------------------------------------------------
// Attachments

/// With `keep`, for a program that may read it later (`add_dropped`).
#[tauri::command]
pub async fn attach_path(all: State<'_, Arc<Attachments>>, path: String, keep: bool) -> Result<Attachment> {
    let all = all.inner().clone();
    away(move || if keep { all.add_dropped(Path::new(&path)) } else { all.add_file(Path::new(&path), "file") }).await
}

/// The bytes travel as the body of the call and not as a list of numbers; the rest, in the headers.
#[tauri::command]
pub async fn attach_bytes(all: State<'_, Arc<Attachments>>, request: tauri::ipc::Request<'_>) -> Result<Attachment> {
    let header = |name: &str| {
        let raw = request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
        url::form_urlencoded::parse(format!("v={raw}").as_bytes())
            .next()
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    };
    let (name, origin) = (header("x-name"), header("x-origin"));
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no bytes".into()) };
    let (all, bytes) = (all.inner().clone(), bytes.clone());
    away(move || all.add_bytes(&name, &bytes, &origin)).await
}

#[tauri::command]
pub async fn attach_remove(all: State<'_, Arc<Attachments>>, id: String) -> Result<()> {
    all.remove(&id);
    Ok(())
}

#[tauri::command]
pub async fn attach_read(all: State<'_, Arc<Attachments>>, id: String, from: u64, count: u64) -> Result<Response> {
    let all = all.inner().clone();
    away(move || all.read(&id, from, count)).await.map(Response::new)
}

#[tauri::command]
pub async fn attach_thumbnail(all: State<'_, Arc<Attachments>>, id: String, side: u32) -> Result<Response> {
    let all = all.inner().clone();
    away(move || all.thumbnail(&id, side)).await.map(Response::new)
}

#[tauri::command]
pub async fn attach_docx(all: State<'_, Arc<Attachments>>, id: String) -> Result<Vec<DocBlock>> {
    let all = all.inner().clone();
    away(move || all.docx(&id)).await
}

// ---------------------------------------------------------------------------------------------------
// What is waiting for the user

#[tauri::command]
pub async fn notices(attention: State<'_, Arc<Attention>>) -> Result<Vec<Notice>> {
    Ok(attention.list())
}

#[tauri::command]
pub async fn secrets_list(db: State<'_, Db>) -> Result<Vec<secrets::Secret>> {
    Ok(secrets::list(&db))
}

/// The value goes in and never comes back: there is no call that gives it.
#[tauri::command]
pub async fn secret_save(
    app: AppHandle,
    was: Option<String>,
    name: String,
    note: String,
    value: Option<String>,
) -> Result<()> {
    let value = value.map(zeroize::Zeroizing::new);
    away(move || secrets::save(&app.state::<Db>(), was.as_deref(), &name, &note, value)).await
}

#[tauri::command]
pub async fn secret_remove(app: AppHandle, name: String) -> Result<()> {
    away(move || secrets::remove(&app.state::<Db>(), &name)).await
}

#[tauri::command]
pub async fn secret_forget(app: AppHandle, key: String) -> Result<()> {
    away(move || secrets::forget(&app.state::<Db>(), &key)).await
}

#[tauri::command]
pub async fn notice_answer(
    attention: State<'_, Arc<Attention>>,
    id: String,
    fingerprint: String,
    approval: Approval,
) -> Result<()> {
    crate::notify::clear(&id);
    attention.answer(&id, &fingerprint, approval)
}

#[tauri::command]
pub async fn notice_report(
    attention: State<'_, Arc<Attention>>,
    source: Source,
    kind: Kind,
    certainty: Certainty,
    title: String,
    block_id: Option<String>,
) -> Result<Option<Notice>> {
    attention.report(source, kind, certainty, title, block_id)
}

#[tauri::command]
pub async fn notice_dismiss(
    attention: State<'_, Arc<Attention>>,
    hooks: State<'_, Arc<Hooks>>,
    id: String,
) -> Result<()> {
    crate::notify::clear(&id);
    attention.dismiss(&id)?;
    hooks.ignored(&id);
    Ok(())
}

#[tauri::command]
pub async fn notices_seen(attention: State<'_, Arc<Attention>>, session_id: String) -> Result<()> {
    attention.seen(&session_id);
    Ok(())
}

/// One of the past ones, or all of them and the news that ask for nothing.
#[tauri::command]
pub async fn notices_clear(attention: State<'_, Arc<Attention>>, id: Option<String>) -> Result<()> {
    for gone in attention.clear(id.as_deref()) {
        crate::notify::clear(&gone);
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------------
// Agents and what they use

/// The Git that is being brought, to be able to stop it.
#[derive(Default)]
pub struct Fetching(Mutex<Option<CancellationToken>>);

fn lock<T>(what: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    what.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[tauri::command]
pub async fn agents_detect(db: State<'_, Db>, versions: bool) -> Result<Vec<agents::Cli>> {
    let (chosen, custom) = own_agents(&db);
    Ok(agents::detect(&chosen, &custom, versions).await)
}

/// What can be written next where that command line is.
#[tauri::command]
pub async fn offers(cwd: String, kind: crate::offers::Kind) -> Result<Vec<crate::offers::Offer>> {
    Ok(crate::offers::look(Path::new(&cwd), kind).await)
}

/// Where `ssh` is, and the servers of its own configuration.
/// Where the terminal of a connection is, on its server, and its Git. `name` is how the server is called from here on.
#[tauri::command]
pub async fn far_look(
    pane: String,
    name: String,
    args: Vec<String>,
    dir: Option<String>,
    last: Option<String>,
) -> Result<far::Seen> {
    let path = agents::login_path().await;
    away(move || {
        far::reach(path);
        let program = crate::ssh::look(path).program.ok_or("NO_SSH")?;
        far::open(&name, &pane, program.into(), args)?;
        far::look(&name, dir.as_deref(), last.as_deref())
    })
    .await
}

/// The sessions of the `tmux` of a server, after ending one if it is said.
#[tauri::command]
pub async fn far_sessions(
    pane: String,
    name: String,
    args: Vec<String>,
    end: Option<String>,
) -> Result<Vec<far::Session>> {
    let path = agents::login_path().await;
    away(move || {
        far::reach(path);
        let program = crate::ssh::look(path).program.ok_or("NO_SSH")?;
        far::open(&name, &pane, program.into(), args)?;
        far::sessions(&name, end.as_deref())
    })
    .await
}

/// The languages the editor can be helped with, and who does it if it is installed.
#[tauri::command]
pub async fn lang_list() -> Result<Vec<lang::Listed>> {
    Ok(lang::list(agents::login_path().await).await)
}

fn is_project(db: &Db, root: &str) -> Result<()> {
    db.projects()?.iter().any(|one| one.path == root).then_some(()).ok_or_else(|| "OUTSIDE".into())
}

#[tauri::command]
pub async fn lang_find(db: State<'_, Db>, root: String, path: String, id: String) -> Result<Option<lang::Place>> {
    is_project(&db, &root)?;
    Ok(lang::find(Path::new(&root), &path, &id, agents::login_path().await).await)
}

/// `path` is any file of what it has to know.
#[tauri::command]
pub async fn lang_start(
    db: State<'_, Db>,
    session: String,
    root: String,
    path: String,
    id: String,
    tell: Channel<lang::Said>,
) -> Result<()> {
    is_project(&db, &root)?;
    let reach = agents::login_path().await;
    let place = lang::find(Path::new(&root), &path, &id, reach).await.ok_or("NO_LANGUAGE")?;
    lang::start(session, Path::new(&place.base), &id, reach, tell).await
}

/// Synchronous: they arrive in the order they were sent.
#[tauri::command]
pub fn lang_send(session: String, message: String) -> Result<()> {
    lang::send(&session, message)
}

#[tauri::command]
pub async fn lang_stop(session: String) -> Result<()> {
    away(move || {
        lang::stop(&session);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn ssh_look() -> Result<crate::ssh::Ssh> {
    let path = agents::login_path().await;
    away(move || Ok(crate::ssh::look(path))).await
}

/// The latest version of each one asked for: `app`, or an agent that is here.
#[tauri::command]
pub async fn versions_latest(ids: Vec<String>) -> Result<HashMap<String, String>> {
    Ok(crate::versions::latest(&ids).await)
}

/// How much of each subscription is used. Asks only the ones named, or every one that is installed.
#[tauri::command]
pub async fn plans_read(app: AppHandle, ids: Option<Vec<String>>) -> Result<Vec<plans::Plan>> {
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;
    let (chosen, _) = own_agents(&app.state::<Db>());
    let asked = agents::KNOWN.iter().filter(|one| {
        plans::ASKED.contains(&one.id) && ids.as_ref().is_none_or(|ids| ids.iter().any(|id| id == one.id))
    });
    let added = accounts::all(&app.state::<Db>());
    let (chosen, added) = (&chosen, &added);
    let reads = asked.map(|one| async move {
        let program = agents::find(one, chosen).await?;
        let of = added.iter().filter(|account| account.agent == one.id).map(|account| account.id.as_str());
        let all =
            std::iter::once("").chain(of).filter_map(|account| Some((account, accounts::env(one.id, account).ok()?)));
        let reads = all.map(|(account, env)| {
            let program = program.clone();
            async move { plans::read(one.id, one.name, program, account, &env).await }
        });
        Some(futures_util::future::join_all(reads).await)
    });
    Ok(futures_util::future::join_all(reads).await.into_iter().flatten().flatten().collect())
}

async fn program_of(app: &AppHandle, agent: &str) -> Option<PathBuf> {
    let (chosen, _) = own_agents(&app.state::<Db>());
    agents::find(agents::KNOWN.iter().find(|one| one.id == agent)?, &chosen).await
}

/// The conversations that those agents had here, of every account, the last ones first.
#[tauri::command]
pub async fn agent_talks(app: AppHandle, agents: Vec<String>) -> Result<Vec<talks::Talk>> {
    away(move || {
        let mut homes = accounts::homes(&app.state::<Db>());
        homes.push(("agy", String::new(), accounts::antigravity()));
        homes.retain(|(agent, ..)| agents.iter().any(|one| one == agent));
        Ok(talks::read(&homes))
    })
    .await
}

/// The last answers, whole, of the conversations that an agent may have in a terminal: the ones with some since then.
#[tauri::command]
pub async fn agent_answers(
    app: AppHandle,
    agent: String,
    account: String,
    dir: String,
    conversation: Option<String>,
    since: i64,
) -> Result<Vec<answers::Answers>> {
    away(move || {
        let homes = homes_of(&app, &agent, &account);
        Ok(answers::read(&agent, &homes, &dir, conversation.as_deref(), since))
    })
    .await
}
fn homes_of(app: &AppHandle, agent: &str, account: &str) -> Vec<PathBuf> {
    let mut homes = accounts::homes(&app.state::<Db>());
    homes.push(("agy", String::new(), accounts::antigravity()));
    homes.into_iter().filter(|(of, whose, _)| *of == agent && *whose == account).map(|(.., home)| home).collect()
}

/// Which conversations of that folder were written to since then, to know which one a terminal has.
#[tauri::command]
pub async fn agent_conversations(
    app: AppHandle,
    agent: String,
    account: String,
    dir: String,
    since: i64,
) -> Result<Vec<String>> {
    away(move || Ok(answers::written(&agent, &homes_of(&app, &agent, &account), &dir, since))).await
}

/// A new account: its agent opens the browser to sign in, and this answers when it is done. False when it was given up.
#[tauri::command]
pub async fn account_sign_in(app: AppHandle, agent: String, id: String, share: bool) -> Result<bool> {
    let program = program_of(&app, &agent).await.ok_or("NO_AGENT")?;
    accounts::sign_in(&program, &agent, &id, share).await
}

#[tauri::command]
pub fn account_give_up(id: String) {
    accounts::give_up(&id);
}

#[tauri::command]
pub async fn account_remove(app: AppHandle, agent: String, id: String) -> Result<()> {
    accounts::remove(program_of(&app, &agent).await, &agent, &id).await
}

/// Brings the count up to date with the agents' own records, and answers it. With `read` off, as it was.
#[tauri::command]
pub async fn usage_rows(app: AppHandle, read: bool, progress: Channel<(usize, usize)>) -> Result<Vec<UsageRow>> {
    away(move || {
        static TURN: Mutex<()> = Mutex::new(());
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let db = app.state::<Db>();
        if read {
            // It can be turned off half way.
            let stop = || db.setting("usageLogs") == Some(Value::Bool(false));
            ledger::read(&db, &accounts::records(&db), &stop, &|done, all| {
                if done % 25 == 0 || done == all {
                    let _ = progress.send((done, all));
                }
            })?;
        }
        ledger::rows(&db)
    })
    .await
}

#[tauri::command]
pub async fn usage_forget(app: AppHandle) -> Result<()> {
    away(move || ledger::forget(&app.state::<Db>())).await
}

fn own_agents(db: &Db) -> (HashMap<String, String>, Vec<(String, String)>) {
    let read = |key: &str| db.setting(key).unwrap_or(Value::Null);
    (
        serde_json::from_value(read("agentPaths")).unwrap_or_default(),
        serde_json::from_value(read("customAgents")).unwrap_or_default(),
    )
}

/// Everything this app started ends with it.
pub fn end_all(app: &AppHandle) {
    app.state::<Arc<Terminals>>().close_all();
    crate::attach::clean();
    lang::stop_all();
    far::clean();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_under_the_pointer_becomes_a_file() {
        let dir = std::env::temp_dir().join(format!("cf resolve {}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/a b.ts"), "").unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        let found = |text: &str| resolve(&cwd, text).map(|f| (f.is_dir, f.line));
        assert_eq!(found("src/a b.ts"), Some((false, None)));
        assert_eq!(found("'src/a b.ts:12:4'"), Some((false, Some(12))));
        assert_eq!(found("(src)"), Some((true, None)));
        assert_eq!(found("src/nothing.ts:3"), None);
        assert_eq!(found(""), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
