//! What Git says about a folder, asked to the user's own `git`, and what the user asks it to do from the
//! panel of changes: to stage, commit, switch, push and pull. `GIT_OPTIONAL_LOCKS=0`: looking never gets in the way of a command being run.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::patch::{self, Hunk};

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    pub root: String,
    /// The branch, or the short commit when there is none.
    pub branch: String,
    /// The commit it is at. Empty before the first one.
    pub head: String,
    pub detached: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: usize,
    pub conflicts: usize,
    /// A linked worktree, not the main copy.
    pub worktree: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub path: String,
    pub from: Option<String>,
    /// `added`, `modified`, `deleted`, `renamed`, `untracked`, `conflict`.
    pub state: &'static str,
    pub staged: bool,
    /// Changed again after it was staged.
    pub partly: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub binary: bool,
    pub too_big: bool,
    pub hunks: Vec<Hunk>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub branch: String,
}

const MAX_DIFF: usize = 2 * 1024 * 1024;

fn prepared(dir: &Path, args: &[&str]) -> Result<Command, String> {
    let mut command = Command::new(crate::git_tool::program().ok_or("NO_GIT")?);
    command
        // A repository may name a program to be run by whoever looks at it: not by looking from here.
        .args(["-c", "core.fsmonitor=false"])
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        // A file called `*` is that file.
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("LC_ALL", "C")
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    Ok(command)
}

fn answer(out: std::process::Output) -> Result<Vec<u8>, String> {
    if out.status.success() {
        return Ok(out.stdout);
    }
    // Some of what goes wrong is said where what goes well is: "nothing to commit", or a hook.
    let said = [&out.stderr, &out.stdout].map(|text| String::from_utf8_lossy(text).trim().to_string());
    Err(said.into_iter().filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n"))
}

fn git(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    if let Some(far) = crate::far::at(dir) {
        return far.git(args, false);
    }
    answer(prepared(dir, args)?.output().map_err(|e| format!("git: {e}"))?)
}

/// The same where a hook may run: its programs are looked for in `path`.
fn git_with(dir: &Path, args: &[&str], path: &str) -> Result<Vec<u8>, String> {
    if let Some(far) = crate::far::at(dir) {
        return far.git(args, true);
    }
    answer(prepared(dir, args)?.env("PATH", path).output().map_err(|e| format!("git: {e}"))?)
}

/// The nearest folder above with a `.git`, without running anything.
pub fn root_of(path: &Path) -> Option<PathBuf> {
    path.ancestors().find(|dir| dir.join(".git").exists()).map(Path::to_path_buf)
}

pub fn read(root: &str, text: &str) -> (GitInfo, Vec<Changed>) {
    let mut info = GitInfo { root: root.into(), ..Default::default() };
    let mut files = vec![];
    let mut commit = String::new();
    let mut fields = text.split('\0');
    while let Some(line) = fields.next() {
        if let Some(head) = line.strip_prefix("# branch.oid ") {
            commit = head.chars().take(7).collect();
            if head != "(initial)" {
                info.head = head.into();
            }
        } else if let Some(head) = line.strip_prefix("# branch.head ") {
            info.detached = head == "(detached)";
            info.branch = head.into();
        } else if let Some(upstream) = line.strip_prefix("# branch.upstream ") {
            info.upstream = Some(upstream.into());
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut numbers = ab.split(' ').filter_map(|n| n.trim_start_matches(['+', '-']).parse().ok());
            info.ahead = numbers.next().unwrap_or(0);
            info.behind = numbers.next().unwrap_or(0);
        } else if let Some(path) = line.strip_prefix("? ") {
            files.push(Changed { path: path.into(), from: None, state: "untracked", staged: false, partly: false });
        } else if let Some(rest) = line.strip_prefix("u ") {
            info.conflicts += 1;
            if let Some(path) = rest.splitn(10, ' ').nth(9) {
                files.push(Changed { path: path.into(), from: None, state: "conflict", staged: false, partly: false });
            }
        } else if let Some((renamed, rest)) =
            line.strip_prefix("1 ").map(|r| (false, r)).or_else(|| line.strip_prefix("2 ").map(|r| (true, r)))
        {
            let from = if renamed { fields.next().map(str::to_string) } else { None };
            let Some(path) = rest.splitn(if renamed { 9 } else { 8 }, ' ').last() else { continue };
            let mut marks = rest.chars();
            let (index, tree) = (marks.next().unwrap_or('.'), marks.next().unwrap_or('.'));
            let state = match if tree == '.' { index } else { tree } {
                'A' => "added",
                'D' => "deleted",
                'R' | 'C' => "renamed",
                _ if index == 'A' => "added",
                _ => "modified",
            };
            files.push(Changed {
                path: path.into(),
                from,
                state,
                staged: index != '.',
                partly: index != '.' && tree != '.',
            });
        }
    }
    if info.detached {
        info.branch = commit;
    }
    info.changes = files.len();
    (info, files)
}

pub fn status(dir: &Path) -> Result<(GitInfo, Vec<Changed>), String> {
    if let Some(far) = crate::far::at(dir) {
        return crate::far::look(&far.name, Some(&far.dir), None)?.git.ok_or_else(|| "not a repository".into());
    }
    let root = root_of(dir).ok_or("not a repository")?;
    let out = git(&root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"])?;
    let (mut info, files) = read(&root.to_string_lossy(), &String::from_utf8_lossy(&out));
    info.worktree = root.join(".git").is_file();
    Ok((info, files))
}

/// One of the past.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Past {
    pub id: String,
    pub author: String,
    /// In milliseconds.
    pub at: i64,
    pub subject: String,
    /// The branches and tags that are at it.
    pub names: Vec<String>,
}

fn is_commit(id: &str) -> Result<&str, String> {
    if id.len() >= 7 && id.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(id)
    } else {
        Err("that is not a commit".into())
    }
}

/// The commits of where it is, the last one first; with `path`, the ones that touched that file, also by its old names.
pub fn log(root: &Path, path: Option<&str>, skip: usize, limit: usize) -> Result<Vec<Past>, String> {
    if git(root, &["rev-parse", "--verify", "-q", "HEAD"]).is_err() {
        return Ok(vec![]);
    }
    let (skip, limit) = (format!("--skip={skip}"), format!("--max-count={}", limit.min(200)));
    let mut args = vec![
        "log",
        "--no-show-signature",
        "--format=%H%x1f%an%x1f%at%x1f%D%x1f%s%x1e",
        "--decorate=short",
        &skip,
        &limit,
    ];
    if let Some(path) = path {
        args.extend(["--follow", "--no-patch", "--", inside(path)?]);
    }
    let out = git(root, &args)?;
    let read = |one: &str| {
        let mut parts = one.trim_start_matches('\n').splitn(5, '\u{1f}');
        Some(Past {
            id: parts.next().filter(|id| !id.is_empty())?.into(),
            author: parts.next()?.into(),
            at: parts.next()?.parse::<i64>().ok()? * 1000,
            names: parts
                .next()?
                .split(", ")
                .map(|name| name.trim_start_matches("HEAD -> ").trim_start_matches("tag: "))
                .filter(|name| !name.is_empty() && *name != "HEAD" && !name.ends_with("/HEAD"))
                .map(str::to_string)
                .collect(),
            subject: parts.next()?.into(),
        })
    };
    Ok(String::from_utf8_lossy(&out).split('\u{1e}').filter_map(read).collect())
}

/// What one of them says, and the files it changed from the one before. Of a merge, what it brought.
pub fn commit_files(root: &Path, id: &str) -> Result<(String, Vec<Changed>), String> {
    let id = is_commit(id)?;
    let message = git(root, &["show", "-s", "--no-show-signature", "--format=%B", id])?;
    let out = git(
        root,
        &["show", "--no-show-signature", "--first-parent", "-m", "--format=", "--name-status", "-z", "-M", id],
    )?;
    let text = String::from_utf8_lossy(&out).into_owned();
    let mut fields = text.split('\0').map(|one| one.trim_start_matches('\n'));
    let mut files = vec![];
    while let Some(mark) = fields.next().filter(|mark| !mark.is_empty()) {
        let moved = mark.starts_with(['R', 'C']);
        let from = if moved { fields.next().map(str::to_string) } else { None };
        let Some(path) = fields.next() else { break };
        let state = match &mark[..1] {
            "A" => "added",
            "D" => "deleted",
            "R" | "C" => "renamed",
            _ => "modified",
        };
        files.push(Changed { path: path.into(), from, state, staged: false, partly: false });
    }
    Ok((String::from_utf8_lossy(&message).trim().to_string(), files))
}

/// Takes back the last commit and leaves what it changed staged, as it was before it; answers its message. Only the
/// one that was seen, and only while nobody else can have it.
pub fn undo_commit(root: &Path, id: &str) -> Result<String, String> {
    let id = is_commit(id)?;
    let head = git(root, &["rev-parse", "HEAD"])?;
    if String::from_utf8_lossy(&head).trim() != id {
        return Err("MOVED".into());
    }
    if !git(root, &["for-each-ref", "--count=1", "--contains", id, "--format=%(refname)", "refs/remotes"])?.is_empty() {
        return Err("PUBLISHED".into());
    }
    let parents = git(root, &["show", "-s", "--no-show-signature", "--format=%P", id])?;
    match String::from_utf8_lossy(&parents).split_whitespace().count() {
        0 => return Err("FIRST".into()),
        1 => {}
        _ => return Err("MERGED".into()),
    }
    let message = git(root, &["show", "-s", "--no-show-signature", "--format=%B", id])?;
    git(root, &["reset", "-q", "--soft", "HEAD~1"])?;
    Ok(String::from_utf8_lossy(&message).trim().to_string())
}

/// What one commit did to a file.
pub fn diff_in(root: &Path, path: &str, from: Option<&str>, id: &str) -> Result<FileDiff, String> {
    let (id, path) = (is_commit(id)?, inside(path)?);
    let there = |at: String| git(root, &["cat-file", "blob", &at]).unwrap_or_default();
    let old = there(format!("{id}^:{}", from.map_or(Ok(path), inside)?));
    Ok(compared(path, &old, &there(format!("{id}:{path}"))))
}

fn compared(path: &str, old: &[u8], new: &[u8]) -> FileDiff {
    let mut result = FileDiff {
        path: path.into(),
        binary: old.contains(&0) || new.contains(&0),
        too_big: old.len().max(new.len()) > MAX_DIFF,
        hunks: vec![],
    };
    if !result.binary && !result.too_big {
        result.hunks = patch::hunks(&String::from_utf8_lossy(old), &String::from_utf8_lossy(new));
    }
    result
}

/// A file as it was in the last commit, or in the one `since` says, against how it is now.
pub fn diff(root: &Path, path: &str, from: Option<&str>, since: Option<&str>) -> Result<FileDiff, String> {
    let file = root.join(path);
    if Path::new(path).components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return Err("outside the project".into());
    }
    let too_big = || FileDiff { path: path.into(), binary: false, too_big: true, hunks: vec![] };
    let new = match std::fs::symlink_metadata(&file) {
        _ if crate::far::at(root).is_some() => {
            match crate::far::at(root).map_or(Ok(None), |far| far.bytes(path, MAX_DIFF)) {
                Err(code) if code == "TOO_BIG" => return Ok(too_big()),
                bytes => bytes?.unwrap_or_default(),
            }
        }
        Ok(meta) if meta.is_symlink() => {
            std::fs::read_link(&file).map(|t| t.to_string_lossy().into_owned().into_bytes()).unwrap_or_default()
        }
        Ok(meta) if meta.len() as usize > MAX_DIFF => {
            return Ok(too_big());
        }
        Ok(_) => std::fs::read(&file).map_err(|e| e.to_string())?,
        Err(_) => vec![],
    };
    let since = since.unwrap_or("HEAD");
    if since != "HEAD" && !since.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("that is not a commit".into());
    }
    let old = git(root, &["show", &format!("{since}:{}", from.unwrap_or(path))]).unwrap_or_default();
    Ok(compared(path, &old, &new))
}

fn inside(path: &str) -> Result<&str, String> {
    let plain = Path::new(path).components().all(|c| matches!(c, std::path::Component::Normal(_)));
    if plain && !path.is_empty() {
        Ok(path)
    } else {
        Err("outside the project".into())
    }
}

pub fn stage(root: &Path, paths: &[String], on: bool) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let first = !on && git(root, &["rev-parse", "--verify", "-q", "HEAD"]).is_err();
    let mut args = match (on, first) {
        (true, _) => vec!["add", "-A", "--"],
        (false, false) => vec!["reset", "-q", "--"],
        // Before the first commit there is nothing to go back to.
        (false, true) => vec!["rm", "-r", "-q", "--cached", "--"],
    };
    // A command line only takes so much, and least of all the one that goes to another computer.
    let fixed = args.len();
    let mut length = 0;
    for path in paths {
        if length + path.len() > 20_000 {
            git(root, &args)?;
            args.truncate(fixed);
            length = 0;
        }
        args.push(inside(path)?);
        length += path.len() + 3;
    }
    git(root, &args).map(drop)
}

/// Back to how it was in the last commit. Only for what is in it: a new file would be lost for good.
pub fn discard(root: &Path, path: &str) -> Result<(), String> {
    git(root, &["cat-file", "-e", &format!("HEAD:{}", inside(path)?)])?;
    git(root, &["restore", "--source=HEAD", "--staged", "--worktree", "--", path]).map(drop)
}

pub fn commit(root: &Path, message: &str, all: bool, path: &str) -> Result<(), String> {
    if message.trim().is_empty() {
        return Err("a commit needs a message".into());
    }
    if all {
        git(root, &["add", "-A"])?;
    }
    git_with(root, &["commit", "-q", "-m", message.trim()], path).map(drop)
}

pub fn branches(root: &Path) -> Result<Vec<String>, String> {
    let out = git(root, &["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"])?;
    Ok(String::from_utf8_lossy(&out).lines().map(str::to_string).collect())
}

fn valid_branch(root: &Path, branch: &str) -> Result<(), String> {
    let wrong = || "that is not a valid branch name".to_string();
    if branch.starts_with('-') {
        return Err(wrong());
    }
    git(root, &["check-ref-format", "--branch", branch]).map(drop).map_err(|_| wrong())
}

pub fn switch(root: &Path, branch: &str, create: bool, path: &str) -> Result<(), String> {
    valid_branch(root, branch)?;
    let args: &[&str] = if create { &["switch", "-q", "-c", branch] } else { &["switch", "-q", "--no-guess", branch] };
    git_with(root, args, path).map(drop)
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sync {
    Push,
    Pull,
    Fetch,
}

/// With the user's own sign-in. Nobody is there to be asked for a password: what would ask fails, and
/// says so. Pulling never merges: two histories that went apart are for the user to put together.
pub async fn sync(root: &Path, what: Sync, path: &str) -> Result<(), String> {
    let (info, _) = status(root)?;
    let remotes = String::from_utf8_lossy(&git(root, &["remote"])?).into_owned();
    let remote = remotes.lines().find(|name| *name == "origin").or(remotes.lines().next()).ok_or("NO_REMOTE")?;
    let args: Vec<&str> = match what {
        Sync::Fetch => vec!["fetch", "-q", "--prune", remote],
        Sync::Pull => vec!["pull", "-q", "--ff-only"],
        Sync::Push if info.detached => return Err("DETACHED".into()),
        Sync::Push if info.upstream.is_some() => vec!["push", "-q"],
        Sync::Push => vec!["push", "-q", "-u", remote, &info.branch],
    };
    if let Some(far) = crate::far::at(root) {
        let args: Vec<String> = args.into_iter().map(str::to_string).collect();
        let work = move || far.git(&args.iter().map(String::as_str).collect::<Vec<_>>(), true).map(drop);
        return tokio::task::spawn_blocking(work).await.map_err(|e| e.to_string())?;
    }
    let mut command = prepared(root, &args)?;
    command.env("PATH", path);
    if std::env::var_os("SSH_ASKPASS").is_none() {
        command.env("SSH_ASKPASS", "false").env("SSH_ASKPASS_REQUIRE", "force");
    }
    let mut command = tokio::process::Command::from(command);
    command.kill_on_drop(true);
    let out = tokio::time::timeout(std::time::Duration::from_secs(300), command.output()).await;
    answer(out.map_err(|_| "TIMEOUT".to_string())?.map_err(|e| format!("git: {e}"))?).map(drop)
}

pub fn worktrees(dir: &Path) -> Result<Vec<Worktree>, String> {
    let out = git(dir, &["worktree", "list", "--porcelain"])?;
    let text = String::from_utf8_lossy(&out).into_owned();
    Ok(text
        .split("\n\n")
        .filter_map(|entry| {
            let path = entry.lines().find_map(|l| l.strip_prefix("worktree "))?.to_string();
            let branch =
                entry.lines().find_map(|l| l.strip_prefix("branch refs/heads/")).unwrap_or_default().to_string();
            Some(Worktree { path, branch })
        })
        .collect())
}

/// A copy beside the project, on a new branch: two agents that would touch the same files do not.
pub fn add_worktree(dir: &Path, branch: &str) -> Result<Worktree, String> {
    let root = root_of(dir).ok_or("not a repository")?;
    valid_branch(&root, branch)?;
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let safe: String = branch.chars().map(|c| if c.is_alphanumeric() || "-_.".contains(c) { c } else { '-' }).collect();
    let path = root.parent().unwrap_or(&root).join(format!("{name}-{safe}"));
    if path.exists() {
        return Err(format!("{} already exists", path.display()));
    }
    let text = path.to_string_lossy().into_owned();
    git(&root, &["worktree", "add", "-b", branch, &text])?;
    Ok(Worktree { path: text, branch: branch.into() })
}

/// What a branch has done since it left the one it comes from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    /// The main copy of the project, when this one is apart.
    pub main: Option<String>,
    /// The branch it would go back to.
    pub base: String,
    /// The server has that branch too.
    pub base_published: bool,
    /// The commit where they parted.
    pub since: String,
    pub commits: u32,
    /// What the other one did meanwhile.
    pub behind: u32,
    /// Everything that is different since then, committed or not.
    pub files: Vec<Changed>,
    /// Where the server is, as Git has it.
    pub remote: Option<String>,
}

fn line(dir: &Path, args: &[&str]) -> Option<String> {
    let out = git(dir, args).ok()?;
    Some(String::from_utf8_lossy(&out).trim().to_string()).filter(|text| !text.is_empty())
}

/// The main copy is the first that Git lists.
fn main_copy(root: &Path) -> Result<Worktree, String> {
    worktrees(root)?.into_iter().next().ok_or_else(|| "not a repository".into())
}

/// `None` where there is nothing to compare with: the main branch itself, or no branch at all.
pub fn work(root: &Path) -> Result<Option<Work>, String> {
    // The copies apart are for the agents of this computer.
    if crate::far::at(root).is_some() {
        return Ok(None);
    }
    let (info, dirty) = status(root)?;
    if info.detached {
        return Ok(None);
    }
    let remotes = line(root, &["remote"]).unwrap_or_default();
    let remote = remotes.lines().find(|name| *name == "origin").or(remotes.lines().next()).map(str::to_string);
    let there = |name: &str| git(root, &["rev-parse", "--verify", "-q", name]).is_ok();
    let main = if info.worktree { Some(main_copy(root)?) } else { None };
    let base = match &main {
        Some(main) => Some(main.branch.clone()).filter(|name| !name.is_empty()),
        None => remote
            .as_ref()
            .and_then(|remote| {
                let head = line(root, &["symbolic-ref", "-q", "--short", &format!("refs/remotes/{remote}/HEAD")])?;
                head.strip_prefix(&format!("{remote}/")).map(str::to_string)
            })
            .into_iter()
            .chain(["main".to_string(), "master".to_string()])
            .find(|name| there(&format!("refs/heads/{name}"))),
    };
    let Some(base) = base.filter(|base| *base != info.branch) else { return Ok(None) };
    let tip = format!("refs/heads/{base}");
    // Two histories that never met have nothing to go back to.
    let Some(since) = line(root, &["merge-base", &tip, "HEAD"]) else { return Ok(None) };
    let counts = line(root, &["rev-list", "--left-right", "--count", &format!("{tip}...HEAD")]).unwrap_or_default();
    let mut counts = counts.split_whitespace().filter_map(|n| n.parse().ok());
    let (behind, commits) = (counts.next().unwrap_or(0), counts.next().unwrap_or(0));
    let mut files = named(&String::from_utf8_lossy(&git(root, &["diff", "--name-status", "-z", "-M", &since])?));
    files.extend(dirty.into_iter().filter(|one| one.state == "untracked"));
    Ok(Some(Work {
        base_published: remote.as_ref().is_some_and(|remote| there(&format!("refs/remotes/{remote}/{base}"))),
        remote: remote.and_then(|remote| line(root, &["remote", "get-url", &remote])),
        main: main.map(|main| main.path),
        base,
        since,
        commits,
        behind,
        files,
    }))
}

/// `M\0path\0`, and `R100\0from\0to\0` for what changed its name.
fn named(text: &str) -> Vec<Changed> {
    let mut fields = text.split('\0').filter(|field| !field.is_empty());
    let mut files = vec![];
    while let Some(mark) = fields.next() {
        let moved = mark.starts_with(['R', 'C']);
        let from = if moved { fields.next().map(str::to_string) } else { None };
        let Some(path) = fields.next() else { break };
        let state = match mark.as_bytes()[0] {
            b'A' => "added",
            b'D' => "deleted",
            b'R' | b'C' => "renamed",
            b'U' => "conflict",
            _ => "modified",
        };
        files.push(Changed { path: path.into(), from, state, staged: false, partly: false });
    }
    files
}

/// Takes what was done in a copy apart to the branch the main copy is on. If they cannot be put together
/// without somebody choosing, the main copy is left as it was.
pub fn merge(root: &Path, path: &str) -> Result<(), String> {
    let (info, files) = status(root)?;
    if !info.worktree {
        return Err("not a copy apart".into());
    }
    if info.detached {
        return Err("DETACHED".into());
    }
    if !files.is_empty() {
        return Err("UNCOMMITTED".into());
    }
    let main = PathBuf::from(main_copy(root)?.path);
    let (there, _) = status(&main)?;
    if there.detached {
        return Err("DETACHED".into());
    }
    // Somebody is in the middle of another one: ending ours would end theirs.
    if there.conflicts > 0 || line(&main, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_some() {
        return Err("MERGING".into());
    }
    let name = format!("refs/heads/{}", info.branch);
    let message = format!("Merge branch '{}'", info.branch);
    git_with(&main, &["merge", "-q", "--no-edit", "-m", &message, &name], path).map(drop).map_err(|said| {
        let clash = status(&main).is_ok_and(|(info, _)| info.conflicts > 0);
        if line(&main, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_some() {
            let _ = git(&main, &["merge", "--abort"]);
        }
        if clash {
            "CONFLICTS".into()
        } else {
            said
        }
    })
}

/// Never by force: with something that is not in a commit, Git says no and so does this.
pub fn remove_worktree(root: &Path) -> Result<bool, String> {
    let (info, files) = status(root)?;
    if !info.worktree {
        return Err("not a copy apart".into());
    }
    if !files.is_empty() {
        return Err("UNCOMMITTED".into());
    }
    let main = PathBuf::from(main_copy(root)?.path);
    git(&main, &["worktree", "remove", &root.to_string_lossy()])?;
    Ok(!info.detached && git(&main, &["branch", "-q", "-d", "--", &info.branch]).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cf git {}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = PathBuf::from(crate::attach::readable(&dir.canonicalize().unwrap()));
        git(&dir, &["init", "-q", "-b", "principal"]).unwrap();
        git(&dir, &["config", "core.autocrlf", "false"]).unwrap();
        std::fs::write(dir.join("a ñ.txt"), "one\ntwo\n").unwrap();
        git(&dir, &["add", "."]).unwrap();
        git(
            &dir,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "first",
            ],
        )
        .unwrap();
        dir
    }

    #[test]
    fn says_what_changed() {
        let dir = repo();
        std::fs::write(dir.join("a ñ.txt"), "one\nthree\n").unwrap();
        std::fs::write(dir.join("new file"), "x").unwrap();
        let inside = dir.join("sub");
        std::fs::create_dir(&inside).unwrap();
        let (info, files) = status(&inside).unwrap();
        assert_eq!((info.branch.as_str(), info.changes, info.detached, info.worktree), ("principal", 2, false, false));
        assert_eq!(
            files[0],
            Changed { path: "a ñ.txt".into(), from: None, state: "modified", staged: false, partly: false }
        );
        assert_eq!(files[1].state, "untracked");
        let diff = diff(&dir, "a ñ.txt", None, None).unwrap();
        assert!(
            diff.hunks[0].lines.contains(&"-two".to_string()) && diff.hunks[0].lines.contains(&"+three".to_string())
        );
        assert!(super::diff(&dir, "../x", None, None).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn from_a_change_to_the_server_and_back() {
        let (dir, path) = (repo(), std::env::var("PATH").unwrap_or_default());
        for (key, value) in [("user.name", "t"), ("user.email", "t@example.invalid"), ("commit.gpgsign", "false")] {
            git(&dir, &["config", key, value]).unwrap();
        }
        let one = |name: &str| status(&dir).unwrap().1.into_iter().find(|f| f.path == name);
        std::fs::write(dir.join("a ñ.txt"), "one\nthree\n").unwrap();
        // A name that, read as a pattern, is the other one.
        std::fs::write(dir.join("[a] ñ.txt"), "x").unwrap();
        stage(&dir, &["[a] ñ.txt".into()], true).unwrap();
        assert!(one("[a] ñ.txt").unwrap().staged && !one("a ñ.txt").unwrap().staged);
        std::fs::write(dir.join("[a] ñ.txt"), "xy").unwrap();
        assert!(one("[a] ñ.txt").unwrap().partly);
        stage(&dir, &["[a] ñ.txt".into()], false).unwrap();
        assert_eq!(one("[a] ñ.txt").unwrap().state, "untracked");
        // What is new is not thrown away, nor what is outside.
        assert!(discard(&dir, "[a] ñ.txt").is_err() && dir.join("[a] ñ.txt").exists());
        assert!(discard(&dir, "../x").is_err() && stage(&dir, &["../x".into()], true).is_err());
        discard(&dir, "a ñ.txt").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a ñ.txt")).unwrap(), "one\ntwo\n");

        assert!(commit(&dir, "  ", true, &path).is_err());
        switch(&dir, "otra", true, &path).unwrap();
        commit(&dir, "-m raro", true, &path).unwrap();
        assert!(status(&dir).unwrap().1.is_empty());
        assert!(commit(&dir, "nada", false, &path).unwrap_err().contains("nothing to commit"));
        assert_eq!(branches(&dir).unwrap().len(), 2);
        assert!(switch(&dir, "--detach", false, &path).is_err() && switch(&dir, "no-existe", false, &path).is_err());

        assert_eq!(sync(&dir, Sync::Push, &path).await.unwrap_err(), "NO_REMOTE");
        let server = dir.with_file_name(format!("cf server {}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&server).unwrap();
        git(&server, &["init", "-q", "--bare"]).unwrap();
        git(&dir, &["remote", "add", "origin", &server.to_string_lossy()]).unwrap();
        sync(&dir, Sync::Push, &path).await.unwrap();
        assert_eq!(status(&dir).unwrap().0.upstream.as_deref(), Some("origin/otra"));
        std::fs::write(dir.join("a ñ.txt"), "more").unwrap();
        commit(&dir, "segundo", true, &path).unwrap();
        assert_eq!(status(&dir).unwrap().0.ahead, 1);
        sync(&dir, Sync::Push, &path).await.unwrap();
        git(&dir, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        sync(&dir, Sync::Fetch, &path).await.unwrap();
        assert_eq!(status(&dir).unwrap().0.behind, 1);
        sync(&dir, Sync::Pull, &path).await.unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a ñ.txt")).unwrap(), "more");
        std::fs::remove_dir_all(server).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn what_was_done_is_told_and_the_last_of_it_taken_back() {
        let (dir, path) = (repo(), std::env::var("PATH").unwrap_or_default());
        for (key, value) in [("user.name", "Ana Ñ"), ("user.email", "t@example.invalid"), ("commit.gpgsign", "false")]
        {
            git(&dir, &["config", key, value]).unwrap();
        }
        std::fs::write(dir.join("a ñ.txt"), "one\nthree\n").unwrap();
        commit(&dir, "segundo: con, comas\n\nY su porqué.", true, &path).unwrap();
        git(&dir, &["tag", "v1"]).unwrap();
        git(&dir, &["mv", "a ñ.txt", "b.txt"]).unwrap();
        std::fs::write(dir.join("nuevo"), "x\n").unwrap();
        commit(&dir, "tercero", true, &path).unwrap();

        let all = log(&dir, None, 0, 50).unwrap();
        assert_eq!(
            all.iter().map(|one| one.subject.as_str()).collect::<Vec<_>>(),
            ["tercero", "segundo: con, comas", "first"]
        );
        assert_eq!(
            (all[0].names.join(" "), all[1].names.join(" "), all[1].author.as_str()),
            ("principal".into(), "v1".into(), "Ana Ñ")
        );
        assert!(all[0].at > 1_600_000_000_000);
        assert_eq!(log(&dir, None, 1, 1).unwrap(), all[1..2]);
        // The file by the name it has now, from before it had it.
        assert_eq!(log(&dir, Some("b.txt"), 0, 50).unwrap().len(), 3);
        assert_eq!(log(&dir, Some("nuevo"), 0, 50).unwrap().len(), 1);
        assert!(log(&dir, Some("../x"), 0, 50).is_err());

        let (message, files) = commit_files(&dir, &all[1].id).unwrap();
        assert_eq!(
            (message.as_str(), files.len(), files[0].path.as_str()),
            ("segundo: con, comas\n\nY su porqué.", 1, "a ñ.txt")
        );
        let changed = diff_in(&dir, "a ñ.txt", None, &all[1].id).unwrap();
        assert!(
            changed.hunks[0].lines.contains(&"-two".to_string())
                && changed.hunks[0].lines.contains(&"+three".to_string())
        );
        let (_, files) = commit_files(&dir, &all[0].id).unwrap();
        assert_eq!(
            files.iter().map(|one| (one.path.as_str(), one.state)).collect::<Vec<_>>(),
            [("b.txt", "renamed"), ("nuevo", "added")]
        );
        assert!(diff_in(&dir, "b.txt", files[0].from.as_deref(), &all[0].id).unwrap().hunks.is_empty());
        // The first of all has nothing before it.
        assert_eq!(commit_files(&dir, &all[2].id).unwrap().1[0].state, "added");
        assert_eq!(diff_in(&dir, "a ñ.txt", None, &all[2].id).unwrap().hunks[0].lines.len(), 2);
        assert!(commit_files(&dir, "--output=x").is_err() && diff_in(&dir, "../x", None, &all[0].id).is_err());

        assert_eq!(undo_commit(&dir, &all[1].id).unwrap_err(), "MOVED");
        assert_eq!(undo_commit(&dir, &all[0].id).unwrap(), "tercero");
        assert!(status(&dir).unwrap().1.iter().all(|one| one.staged) && dir.join("nuevo").exists());
        // One that somebody else can have stays.
        git(&dir, &["update-ref", "refs/remotes/origin/principal", "HEAD"]).unwrap();
        assert_eq!(undo_commit(&dir, &all[1].id).unwrap_err(), "PUBLISHED");
        git(&dir, &["update-ref", "-d", "refs/remotes/origin/principal"]).unwrap();
        undo_commit(&dir, &all[1].id).unwrap();
        assert_eq!(undo_commit(&dir, &all[2].id).unwrap_err(), "FIRST");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_worktree_is_made_beside_the_project() {
        let dir = repo();
        let made = add_worktree(&dir, "agente/uno").unwrap();
        assert!(made.path.ends_with("-agente-uno"));
        assert_eq!(worktrees(&dir).unwrap().len(), 2);
        assert!(status(Path::new(&made.path)).unwrap().0.worktree);
        assert!(add_worktree(&dir, "agente/uno").is_err());
        assert!(add_worktree(&dir, "--force").is_err());
        std::fs::remove_dir_all(&made.path).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn from_a_copy_apart_back_to_the_project() {
        let (dir, path) = (repo(), std::env::var("PATH").unwrap_or_default());
        for (key, value) in [("user.name", "t"), ("user.email", "t@example.invalid"), ("commit.gpgsign", "false")] {
            git(&dir, &["config", key, value]).unwrap();
        }
        assert!(work(&dir).unwrap().is_none());
        assert!(merge(&dir, &path).is_err() && remove_worktree(&dir).is_err());
        let copy = PathBuf::from(add_worktree(&dir, "agente/uno").unwrap().path);
        std::fs::write(copy.join("a ñ.txt"), "one\nthree\n").unwrap();
        std::fs::write(copy.join("new"), "x").unwrap();

        let seen = work(&copy).unwrap().unwrap();
        assert_eq!((seen.base.as_str(), seen.commits, seen.behind, seen.files.len()), ("principal", 0, 0, 2));
        assert_eq!(seen.main.as_deref().map(Path::new), Some(dir.as_path()));
        assert!(seen.remote.is_none() && !seen.base_published);
        // What is not in a commit is neither taken nor thrown away.
        assert_eq!(merge(&copy, &path).unwrap_err(), "UNCOMMITTED");
        assert_eq!(remove_worktree(&copy).unwrap_err(), "UNCOMMITTED");
        commit(&copy, "uno", true, &path).unwrap();
        assert_eq!(work(&copy).unwrap().unwrap().commits, 1);
        let changed = diff(&copy, "a ñ.txt", None, Some(&seen.since)).unwrap();
        assert!(changed.hunks[0].lines.contains(&"+three".to_string()));
        assert!(diff(&copy, "a ñ.txt", None, Some("--output=x")).is_err());

        // The same line on both sides: the project is left as it was.
        std::fs::write(dir.join("a ñ.txt"), "one\nfour\n").unwrap();
        commit(&dir, "otro", true, &path).unwrap();
        assert_eq!(merge(&copy, &path).unwrap_err(), "CONFLICTS");
        assert!(status(&dir).unwrap().1.is_empty());
        assert_eq!(std::fs::read_to_string(dir.join("a ñ.txt")).unwrap(), "one\nfour\n");
        git(&dir, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();

        merge(&copy, &path).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a ñ.txt")).unwrap(), "one\nthree\n");
        assert_eq!(work(&copy).unwrap().unwrap().commits, 0);
        assert!(remove_worktree(&copy).unwrap() && !copy.exists());
        assert_eq!(branches(&dir).unwrap(), ["principal"]);

        // One whose work is nowhere else keeps its branch.
        let other = PathBuf::from(add_worktree(&dir, "dos").unwrap().path);
        std::fs::write(other.join("new"), "y").unwrap();
        commit(&other, "dos", true, &path).unwrap();
        assert!(!remove_worktree(&other).unwrap() && !other.exists());
        assert_eq!(branches(&dir).unwrap().len(), 2);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
