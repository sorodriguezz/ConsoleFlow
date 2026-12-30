//! The files of a project, for its tree and its editor. The page says a project and a path inside it;
//! nothing out of that project, nor inside its `.git`, is read or written from here.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    /// By the project's `.gitignore`: shown, but dimmed.
    pub ignored: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Text {
    pub text: String,
    /// What the file was when it was read. Saving gives it back, to know whether somebody else wrote.
    pub stamp: String,
    pub read_only: bool,
}

/// More is not something a person edits by hand.
pub const MAX_TEXT: u64 = 5 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 5_000;
/// What a search goes through before it settles for what it has.
const MAX_WALK: usize = 200_000;

fn told(e: std::io::Error) -> String {
    match e.kind() {
        ErrorKind::NotFound => "GONE".into(),
        ErrorKind::AlreadyExists => "EXISTS".into(),
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => "DENIED".into(),
        _ => e.to_string(),
    }
}

fn is_git(name: &std::ffi::OsStr) -> bool {
    name.eq_ignore_ascii_case(".git")
}

/// Where that path is once its links are followed, if that is still inside. What does not exist yet is
/// placed by the nearest folder above that does.
fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(path);
    if relative.components().any(|part| !matches!(part, Component::Normal(name) if !is_git(name))) {
        return Err("OUTSIDE".into());
    }
    let root = root.canonicalize().map_err(told)?;
    let whole = if path.is_empty() { root.clone() } else { root.join(relative) };
    let mut there = whole.as_path();
    let mut missing: Vec<OsString> = vec![];
    let mut real = loop {
        match there.canonicalize() {
            Ok(real) => break real,
            // A link to nowhere: writing through it would create a file who knows where.
            Err(_) if there.symlink_metadata().is_ok() => return Err("GONE".into()),
            Err(_) => {
                missing.push(there.file_name().ok_or("GONE")?.to_os_string());
                there = there.parent().ok_or("GONE")?;
            }
        }
    };
    let within = real.strip_prefix(&root).map_err(|_| "OUTSIDE")?;
    if within.components().any(|part| is_git(part.as_os_str())) {
        return Err("OUTSIDE".into());
    }
    real.extend(missing.into_iter().rev());
    Ok(real)
}

/// The same, without following the last part: to rename a link and not what it leads to.
fn itself(root: &Path, path: &str) -> Result<PathBuf, String> {
    let name = Path::new(path).file_name().filter(|name| !is_git(name)).ok_or("OUTSIDE")?;
    let above = Path::new(path).parent().unwrap_or(Path::new("")).to_string_lossy();
    Ok(inside(root, &above)?.join(name))
}

pub fn list(root: &Path, dir: &str) -> Result<Vec<Entry>, String> {
    if let Some(far) = crate::far::at(root) {
        return far.list(dir);
    }
    let dir = inside(root, dir)?;
    // What a walk that honours the rules goes through; the rest is there too, and is ignored.
    let kept: HashSet<OsString> = ignore::WalkBuilder::new(&dir)
        .max_depth(Some(1))
        .hidden(false)
        .build()
        .flatten()
        .filter(|entry| entry.depth() == 1)
        .map(|entry| entry.file_name().to_os_string())
        .collect();
    let mut all: Vec<Entry> = std::fs::read_dir(&dir)
        .map_err(told)?
        .flatten()
        .filter(|entry| !is_git(&entry.file_name()))
        // A name that is not text could not be asked for again.
        .filter_map(|entry| {
            let name = entry.file_name();
            let is_dir =
                entry
                    .file_type()
                    .is_ok_and(|kind| if kind.is_symlink() { entry.path().is_dir() } else { kind.is_dir() });
            Some(Entry { ignored: !kept.contains(&name), name: name.into_string().ok()?, is_dir })
        })
        .collect();
    all.sort_by_cached_key(|one| (!one.is_dir, one.name.to_lowercase()));
    all.truncate(MAX_ENTRIES);
    Ok(all)
}

/// Something in the project whose name is being looked for.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    pub is_dir: bool,
    pub ignored: bool,
}

/// As it is compared: `DISEÑO`, `diseño` and the same with its tilde apart, as some disks keep it, are `diseno`.
fn plain(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c => c,
        })
        .collect()
}

/// Files and folders whose path has these letters in this order, the closest first.
pub struct Closest {
    text: String,
    found: Vec<(usize, usize, String, Found)>,
}
impl Closest {
    pub fn new(query: &str) -> Self {
        Self { text: plain(query).chars().filter(|c| !c.is_whitespace()).collect(), found: vec![] }
    }
    pub fn look(&mut self, path: String, is_dir: bool, ignored: bool) {
        let text = &self.text;
        let low = plain(&path);
        let mut letters = low.chars();
        if low.is_empty() || !text.chars().all(|c| letters.any(|l| l == c)) {
            return;
        }
        let name = low.rsplit('/').next().unwrap_or(&low);
        // `.dockerignore` begins with «docker» for whoever looks for it.
        let rank = if name.trim_start_matches('.').starts_with(text) || name.starts_with(text) {
            0
        } else if name.contains(text) {
            1
        } else if low.contains(text) {
            2
        } else {
            3
        };
        self.found.push((rank * 2 + usize::from(ignored), path.len(), path.clone(), Found { path, is_dir, ignored }));
    }
    pub fn first(mut self, limit: usize) -> Vec<Found> {
        self.found.sort_by(|a, b| (a.0, a.1, &a.2).cmp(&(b.0, b.1, &b.2)));
        self.found.into_iter().take(limit).map(|(.., one)| one).collect()
    }
}

/// The same that the tree shows: also the hidden ones, and what Git ignores, but not what there is inside an ignored
/// folder.
pub fn find(root: &Path, query: &str, limit: usize) -> Result<Vec<Found>, String> {
    if let Some(far) = crate::far::at(root) {
        return far.find(query, limit);
    }
    let mut found = Closest::new(query);
    let mut look = |path: &Path, is_dir: bool, ignored: bool| {
        if let Some(path) = path.strip_prefix(root).ok().and_then(Path::to_str) {
            found.look(path.replace('\\', "/"), is_dir, ignored);
        }
    };
    let mut kept = HashSet::new();
    let mut folders = vec![root.to_path_buf()];
    let walk = ignore::WalkBuilder::new(root).hidden(false).filter_entry(|entry| !is_git(entry.file_name())).build();
    for entry in walk.flatten().filter(|entry| entry.depth() > 0).take(MAX_WALK) {
        let is_dir = entry.file_type().is_some_and(|kind| kind.is_dir());
        look(entry.path(), is_dir, false);
        if is_dir {
            folders.push(entry.path().to_path_buf());
        }
        kept.insert(entry.into_path());
    }
    // What the walk left out is ignored. With the walk cut short, that could not be told.
    if kept.len() < MAX_WALK {
        for entry in folders.iter().filter_map(|dir| std::fs::read_dir(dir).ok()).flatten().flatten() {
            let path = entry.path();
            if !is_git(&entry.file_name()) && !kept.contains(&path) {
                look(&path, entry.file_type().is_ok_and(|kind| kind.is_dir()), true);
            }
        }
    }
    Ok(found.first(limit))
}

/// A line of a file that has what is looked for.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    pub line: usize,
    pub text: String,
    /// Where it is in `text`, counted as JavaScript does.
    pub from: usize,
    pub to: usize,
}
#[derive(Debug, Default, Serialize)]
pub struct Hits {
    pub all: Vec<Hit>,
    /// There are more than these.
    pub cut: bool,
}

const MOST_HITS: usize = 1_000;
/// Of one file: a list where only one is seen is of no use.
const MOST_HERE: usize = 100;
const MOST_TIME: std::time::Duration = std::time::Duration::from_secs(8);
/// Before what was found, so that it is in sight in a long line.
const BEFORE: usize = 40;
const AFTER: usize = 200;
/// The last search asked for: the ones before it give up.
static LAST: AtomicUsize = AtomicUsize::new(0);

/// The same in one of its folders. What is found is told from there.
pub fn search_in(root: &Path, dir: &str, text: &str) -> Result<Hits, String> {
    if dir.is_empty() {
        return search(root, text);
    }
    search(&inside(root, dir)?, text)
}

/// The lines that have that text, as it is written, in the files of the project that Git does not ignore. Capitals
/// count only when there are some in it.
pub fn search(root: &Path, text: &str) -> Result<Hits, String> {
    if let Some(far) = crate::far::at(root) {
        return far.search(text);
    }
    let turn = LAST.fetch_add(1, Ordering::SeqCst) + 1;
    let any = !text.chars().any(char::is_uppercase);
    let wanted = wanted(text, any)?;
    if text.trim().is_empty() {
        return Ok(Hits::default());
    }
    let start = std::time::Instant::now();
    let (found, cut, over) = (Mutex::new(Vec::<Hit>::new()), AtomicBool::new(false), AtomicBool::new(false));
    let threads = std::thread::available_parallelism().map_or(2, |n| n.get().min(6));
    let walk = ignore::WalkBuilder::new(root)
        .hidden(false)
        .threads(threads)
        .filter_entry(|entry| !is_git(entry.file_name()))
        .build_parallel();
    walk.run(|| {
        Box::new(|entry| {
            if LAST.load(Ordering::SeqCst) != turn {
                return ignore::WalkState::Quit;
            }
            if over.load(Ordering::Relaxed) || start.elapsed() > MOST_TIME {
                cut.store(true, Ordering::Relaxed);
                return ignore::WalkState::Quit;
            }
            let Ok(entry) = entry else { return ignore::WalkState::Continue };
            // Links are left out: what they lead to may be outside.
            if !entry.file_type().is_some_and(|kind| kind.is_file())
                || entry.metadata().map_or(true, |meta| meta.len() > MAX_TEXT)
            {
                return ignore::WalkState::Continue;
            }
            let Some(path) = entry.path().strip_prefix(root).ok().and_then(Path::to_str) else {
                return ignore::WalkState::Continue;
            };
            let Ok(bytes) = std::fs::read(entry.path()) else { return ignore::WalkState::Continue };
            if bytes[..bytes.len().min(8192)].contains(&0) || !wanted.is_match(&bytes) {
                return ignore::WalkState::Continue;
            }
            let path = path.replace('\\', "/");
            let mut here: Vec<Hit> = bytes
                .split(|byte| *byte == b'\n')
                .enumerate()
                .filter_map(|(at, line)| {
                    wanted.find(line).map(|hit| shown(&path, at + 1, line, hit.start(), hit.end()))
                })
                .take(MOST_HERE + 1)
                .collect();
            if here.len() > MOST_HERE {
                here.truncate(MOST_HERE);
                cut.store(true, Ordering::Relaxed);
            }
            let mut found = found.lock().unwrap();
            found.extend(here);
            if found.len() >= MOST_HITS {
                over.store(true, Ordering::Relaxed);
                cut.store(true, Ordering::Relaxed);
                return ignore::WalkState::Quit;
            }
            ignore::WalkState::Continue
        })
    });
    let mut all = found.into_inner().unwrap();
    all.sort_by(|a, b| (&a.path, a.line).cmp(&(&b.path, b.line)));
    all.truncate(MOST_HITS);
    Ok(Hits { all, cut: cut.into_inner() })
}

fn wanted(text: &str, any: bool) -> Result<regex::bytes::Regex, String> {
    regex::bytes::RegexBuilder::new(&regex::escape(text)).case_insensitive(any).build().map_err(|e| e.to_string())
}

/// The lines that a `grep` of another computer found: the file, a zero, and its number apart from the text by a zero
/// too or by `:`.
pub fn told_by_grep(out: &[u8], text: &str, cut: bool) -> Hits {
    let mut hits = Hits { all: vec![], cut };
    let Ok(wanted) = wanted(text, !text.chars().any(char::is_uppercase)) else { return hits };
    let mut here = (String::new(), 0);
    for line in out.split(|byte| *byte == b'\n') {
        let Some(end) = line.iter().position(|byte| *byte == 0) else { continue };
        let Ok(path) = std::str::from_utf8(&line[..end]) else { continue };
        let rest = &line[end + 1..];
        let digits = rest.iter().take_while(|byte| byte.is_ascii_digit()).count();
        let Some(number) = std::str::from_utf8(&rest[..digits]).ok().and_then(|text| text.parse().ok()) else {
            continue;
        };
        let line = rest.get(digits + 1..).unwrap_or_default();
        let Some(hit) = wanted.find(line) else { continue };
        let path = path.trim_start_matches("./");
        if here.0 != path {
            here = (path.to_string(), 0);
        }
        here.1 += 1;
        if here.1 > MOST_HERE || hits.all.len() >= MOST_HITS {
            hits.cut = true;
            continue;
        }
        hits.all.push(shown(path, number, line, hit.start(), hit.end()));
    }
    hits.all.sort_by(|a, b| (&a.path, a.line).cmp(&(&b.path, b.line)));
    hits
}

fn shown(path: &str, number: usize, line: &[u8], start: usize, end: usize) -> Hit {
    let before = String::from_utf8_lossy(&line[..start]).into_owned();
    let before = before.trim_start();
    let long = before.chars().count();
    let before = if long > BEFORE {
        format!("…{}", before.chars().skip(long - BEFORE).collect::<String>())
    } else {
        before.into()
    };
    let it = String::from_utf8_lossy(&line[start..end]).into_owned();
    let after: String = String::from_utf8_lossy(&line[end..]).trim_end().chars().take(AFTER).collect();
    let from = before.encode_utf16().count();
    Hit { path: path.into(), line: number, from, to: from + it.encode_utf16().count(), text: before + &it + &after }
}

fn stamp(meta: &std::fs::Metadata) -> String {
    let at = meta.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_nanos());
    format!("{at}-{}", meta.len())
}

/// Nothing when it is still what it was at `unless`.
pub fn read(root: &Path, path: &str, unless: Option<&str>) -> Result<Option<Text>, String> {
    if let Some(far) = crate::far::at(root) {
        return far.read(path, unless);
    }
    let path = inside(root, path)?;
    let meta = path.metadata().map_err(told)?;
    // A pipe or a device would never end.
    if !meta.is_file() {
        return Err("NOT_TEXT".into());
    }
    let stamp = stamp(&meta);
    if unless == Some(stamp.as_str()) {
        return Ok(None);
    }
    if meta.len() > MAX_TEXT {
        return Err("TOO_BIG".into());
    }
    let mut bytes = vec![];
    File::open(&path).map_err(told)?.take(MAX_TEXT + 1).read_to_end(&mut bytes).map_err(told)?;
    if bytes.contains(&0) {
        return Err("NOT_TEXT".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "NOT_TEXT")?;
    Ok(Some(Text { text, stamp, read_only: meta.permissions().readonly() }))
}

/// Whole or not at all, and only over what was read: with another stamp somebody wrote meanwhile.
/// Without one, the file is not there and is made again.
pub fn save(root: &Path, path: &str, text: &str, known: Option<&str>) -> Result<String, String> {
    if let Some(far) = crate::far::at(root) {
        return far.save(path, text, known);
    }
    let path = inside(root, path)?;
    let meta = match path.metadata() {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound && known.is_none() => {
            let mut file = OpenOptions::new().write(true).create_new(true).open(&path).map_err(told)?;
            file.write_all(text.as_bytes()).map_err(told)?;
            return file.metadata().map(|meta| stamp(&meta)).map_err(told);
        }
        Err(e) => return Err(told(e)),
    };
    if known != Some(stamp(&meta).as_str()) {
        return Err("CHANGED".into());
    }
    if meta.permissions().readonly() {
        return Err("DENIED".into());
    }
    if other_names(&meta) {
        // Putting another file in its place would part it from its other names.
        std::fs::write(&path, text).map_err(told)?;
    } else {
        let beside = path.with_file_name(format!(".{}.tmp", uuid::Uuid::new_v4()));
        let done = (|| {
            let mut file = OpenOptions::new().write(true).create_new(true).open(&beside)?;
            file.set_permissions(meta.permissions())?;
            file.write_all(text.as_bytes())?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&beside, &path)
        })();
        if let Err(e) = done {
            let _ = std::fs::remove_file(&beside);
            return Err(told(e));
        }
    }
    path.metadata().map(|meta| stamp(&meta)).map_err(told)
}

#[cfg(unix)]
fn other_names(meta: &std::fs::Metadata) -> bool {
    std::os::unix::fs::MetadataExt::nlink(meta) > 1
}
#[cfg(not(unix))]
fn other_names(_: &std::fs::Metadata) -> bool {
    false
}

pub fn create(root: &Path, path: &str, folder: bool) -> Result<(), String> {
    if let Some(far) = crate::far::at(root) {
        return far.create(path, folder);
    }
    let path = itself(root, path)?;
    if path.symlink_metadata().is_ok() {
        return Err("EXISTS".into());
    }
    if folder {
        return std::fs::create_dir_all(&path).map_err(told);
    }
    std::fs::create_dir_all(path.parent().ok_or("OUTSIDE")?).map_err(told)?;
    OpenOptions::new().write(true).create_new(true).open(&path).map(drop).map_err(told)
}

/// Never over something that is there.
pub fn rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    if let Some(far) = crate::far::at(root) {
        return far.rename(from, to);
    }
    let (from, to) = (itself(root, from)?, itself(root, to)?);
    from.symlink_metadata().map_err(told)?;
    if to.symlink_metadata().is_ok() {
        // On most Macs and on Windows `readme` and `README` are the same file, and that is a rename.
        let same = to.to_string_lossy().to_lowercase() == from.to_string_lossy().to_lowercase()
            && to != from
            && to.canonicalize().ok() == from.canonicalize().ok();
        if !same {
            return Err("EXISTS".into());
        }
    }
    std::fs::create_dir_all(to.parent().ok_or("OUTSIDE")?).map_err(told)?;
    std::fs::rename(from, to).map_err(told)
}

/// A page of the project, for the browser: nothing else is opened with whatever the system has for it.
pub fn page(root: &Path, path: &str) -> Result<PathBuf, String> {
    let real = inside(root, path)?;
    let name = real.extension().map(|one| one.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !real.is_file() || !matches!(name.as_str(), "html" | "htm" | "xhtml") {
        return Err("NOT_TEXT".into());
    }
    Ok(real)
}

/// To the trash of this computer, from where it can come back. A server has none.
pub fn remove(root: &Path, path: &str) -> Result<(), String> {
    if let Some(far) = crate::far::at(root) {
        return far.remove(path);
    }
    let path = itself(root, path)?;
    path.symlink_metadata().map_err(told)?;
    discard(&path)
}

/// Without asking the Finder, which would want a permission of its own.
#[cfg(not(any(test, feature = "test-bridge")))]
pub fn discard(path: &Path) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut bin = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    trash::macos::TrashContextExtMacos::set_delete_method(&mut bin, trash::macos::DeleteMethod::NsFileManager);
    bin.delete(path).map_err(|_| "NO_TRASH".into())
}
/// The suites do not fill the trash of whoever runs them.
#[cfg(any(test, feature = "test-bridge"))]
pub fn discard(path: &Path) -> Result<(), String> {
    let gone = if path.symlink_metadata().map_err(told)?.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    };
    gone.map_err(told)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("consoleflow-files-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn project() -> Folder {
        let dir = Folder::new();
        for folder in [".git", "src", "node_modules/x"] {
            std::fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        for (name, text) in [
            (".gitignore", "node_modules\n*.log\n"),
            ("a.log", ""),
            ("README.md", "hola\n"),
            ("src/b.ts", "1"),
            (".git/config", "x"),
        ] {
            std::fs::write(dir.path().join(name), text).unwrap();
        }
        dir
    }

    #[test]
    fn folders_go_first_and_what_git_ignores_is_told_apart() {
        let dir = project();
        let all: Vec<_> = list(dir.path(), "").unwrap().into_iter().map(|e| (e.name, e.is_dir, e.ignored)).collect();
        let expected = [
            ("node_modules", true, true),
            ("src", true, false),
            (".gitignore", false, false),
            ("a.log", false, true),
            ("README.md", false, false),
        ];
        assert_eq!(all, expected.map(|(name, is_dir, ignored)| (name.to_string(), is_dir, ignored)));
        assert_eq!(list(dir.path(), "src").unwrap().len(), 1);
    }

    #[test]
    fn what_the_tree_shows_is_found() {
        let dir = project();
        std::fs::create_dir_all(dir.path().join("docker/base")).unwrap();
        for name in [
            ".dockerignore",
            "docker/base/Dockerfile",
            "src/linux.Dockerfile",
            "node_modules/x/docker.js",
            ".env",
            "src/Disen\u{303}o.md",
        ] {
            std::fs::write(dir.path().join(name), "").unwrap();
        }
        std::fs::write(dir.path().join(".gitignore"), "node_modules\n.env\n").unwrap();
        let look =
            |query: &str| find(dir.path(), query, 50).unwrap().into_iter().map(|one| one.path).collect::<Vec<_>>();
        assert_eq!(
            look("docker"),
            ["docker", ".dockerignore", "docker/base/Dockerfile", "src/linux.Dockerfile", "docker/base"]
        );
        assert_eq!(find(dir.path(), "env", 1).unwrap(), [Found { path: ".env".into(), is_dir: false, ignored: true }]);
        assert_eq!(look("node_modules"), ["node_modules"]);
        assert_eq!(look("diseño"), look("DISENO"));
        assert_eq!(look("diseño").len(), 1);
        assert!(look("config").is_empty(), "nothing of .git");
        assert_eq!(find(dir.path(), "docker", 2).unwrap().len(), 2);
    }

    #[test]
    fn nothing_outside_the_project_nor_in_its_git_folder() {
        let dir = project();
        let root = dir.path();
        for path in ["../x", "/etc/hosts", ".git/config", ".GIT/config", "src/../../x", "src/.git/hooks/pre-commit"] {
            assert_eq!(read(root, path, None).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(save(root, path, "x", None).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(create(root, path, false).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(rename(root, "README.md", path).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(remove(root, path).unwrap_err(), "OUTSIDE", "{path}");
        }
        assert_eq!(rename(root, ".git", "git").unwrap_err(), "OUTSIDE");
        assert_eq!(create(root, "", true).unwrap_err(), "OUTSIDE");
        for path in ["", ".", ".git", "src/.."] {
            assert_eq!(remove(root, path).unwrap_err(), "OUTSIDE", "{path}");
        }
    }

    #[test]
    fn a_file_or_a_whole_folder_goes_and_a_link_goes_alone() {
        let (dir, other) = (project(), Folder::new());
        let root = dir.path();
        create(root, "docs/guide/one.md", false).unwrap();
        std::fs::write(other.path().join("mine"), "x").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(other.path(), root.join("docs/out")).unwrap();
            assert_eq!(remove(root, "docs/out/mine").unwrap_err(), "OUTSIDE");
        }
        remove(root, "README.md").unwrap();
        remove(root, "docs").unwrap();
        assert!(!root.join("README.md").exists() && !root.join("docs").exists());
        assert!(other.path().join("mine").exists(), "what a link points to stays");
        assert_eq!(remove(root, "docs").unwrap_err(), "GONE");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_followed_only_if_it_stays_inside() {
        use std::os::unix::fs::symlink;
        let (dir, other) = (project(), Folder::new());
        let root = dir.path();
        std::fs::write(other.path().join("secret"), "s").unwrap();
        symlink(other.path(), root.join("out")).unwrap();
        symlink(other.path().join("new"), root.join("nowhere")).unwrap();
        symlink(root.join(".git"), root.join("hidden")).unwrap();
        symlink(root.join("README.md"), root.join("src/link.md")).unwrap();
        assert_eq!(read(root, "out/secret", None).unwrap_err(), "OUTSIDE");
        assert_eq!(list(root, "out").unwrap_err(), "OUTSIDE");
        assert_eq!(create(root, "out/new", false).unwrap_err(), "OUTSIDE");
        assert_eq!(read(root, "hidden/config", None).unwrap_err(), "OUTSIDE");
        assert!(save(root, "nowhere", "x", None).is_err());
        assert!(!other.path().join("new").exists());
        let seen = read(root, "src/link.md", None).unwrap().unwrap();
        save(root, "src/link.md", "otra", Some(&seen.stamp)).unwrap();
        assert!(root.join("src/link.md").symlink_metadata().unwrap().is_symlink());
        assert_eq!(std::fs::read_to_string(root.join("README.md")).unwrap(), "otra");
    }

    #[test]
    fn saving_keeps_what_somebody_else_wrote_and_leaves_nothing_behind() {
        let dir = project();
        let root = dir.path();
        let first = read(root, "README.md", None).unwrap().unwrap();
        assert_eq!(read(root, "README.md", Some(&first.stamp)).unwrap(), None);
        let second = save(root, "README.md", "mía, más larga", Some(&first.stamp)).unwrap();
        assert_eq!(read(root, "README.md", None).unwrap().unwrap().stamp, second);
        assert_eq!(save(root, "README.md", "vieja", Some(&first.stamp)).unwrap_err(), "CHANGED");
        assert_eq!(save(root, "README.md", "vieja", None).unwrap_err(), "CHANGED");
        assert_eq!(std::fs::read_to_string(root.join("README.md")).unwrap(), "mía, más larga");
        std::fs::remove_file(root.join("README.md")).unwrap();
        assert_eq!(save(root, "README.md", "x", Some(&second)).unwrap_err(), "GONE");
        save(root, "README.md", "de nuevo", None).unwrap();
        assert!(!std::fs::read_dir(root).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".tmp")));
    }

    #[cfg(unix)]
    #[test]
    fn a_script_stays_one_and_a_file_that_is_only_read_is_not_written() {
        use std::os::unix::fs::PermissionsExt;
        let dir = project();
        let root = dir.path();
        let mode = |bits| std::fs::set_permissions(root.join("src/b.ts"), PermissionsExt::from_mode(bits)).unwrap();
        mode(0o755);
        let seen = read(root, "src/b.ts", None).unwrap().unwrap();
        let next = save(root, "src/b.ts", "2", Some(&seen.stamp)).unwrap();
        assert_eq!(root.join("src/b.ts").metadata().unwrap().permissions().mode() & 0o777, 0o755);
        mode(0o444);
        assert!(read(root, "src/b.ts", None).unwrap().unwrap().read_only);
        assert_eq!(save(root, "src/b.ts", "3", Some(&next)).unwrap_err(), "DENIED");
    }

    #[test]
    fn only_a_page_goes_to_the_browser() {
        let dir = project();
        std::fs::write(dir.path().join("a.html"), "x").unwrap();
        assert!(page(dir.path(), "a.html").is_ok());
        assert!(page(dir.path(), "README.md").is_err());
        assert!(page(dir.path(), "../a.html").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/bin/sh", dir.path().join("b.html")).unwrap();
            assert!(page(dir.path(), "b.html").is_err());
        }
    }

    #[test]
    fn only_text_is_opened() {
        let dir = project();
        std::fs::write(dir.path().join("a.bin"), [1, 0, 2]).unwrap();
        std::fs::write(dir.path().join("latin.txt"), [b'a', 0xf1]).unwrap();
        File::create(dir.path().join("big.txt")).unwrap().set_len(MAX_TEXT + 1).unwrap();
        assert_eq!(read(dir.path(), "a.bin", None).unwrap_err(), "NOT_TEXT");
        assert_eq!(read(dir.path(), "latin.txt", None).unwrap_err(), "NOT_TEXT");
        assert_eq!(read(dir.path(), "src", None).unwrap_err(), "NOT_TEXT");
        assert_eq!(read(dir.path(), "big.txt", None).unwrap_err(), "TOO_BIG");
        assert_eq!(read(dir.path(), "no.txt", None).unwrap_err(), "GONE");
    }

    #[test]
    fn a_new_name_is_never_one_that_is_taken() {
        let dir = project();
        let root = dir.path();
        create(root, "docs/guide/one.md", false).unwrap();
        create(root, "docs/empty", true).unwrap();
        assert_eq!(create(root, "README.md", false).unwrap_err(), "EXISTS");
        assert_eq!(rename(root, "docs/guide/one.md", "README.md").unwrap_err(), "EXISTS");
        rename(root, "docs/guide/one.md", "docs/two.md").unwrap();
        rename(root, "README.md", "readme.md").unwrap();
        assert!(list(root, "").unwrap().iter().any(|e| e.name == "readme.md"));
        assert_eq!(rename(root, "no", "yes").unwrap_err(), "GONE");
    }

    #[test]
    fn a_text_is_found_in_the_lines_that_have_it() {
        let root = std::env::temp_dir().join(format!("consoleflow-search-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        let long = format!("{}Total(1){}", "ñ".repeat(90), "x".repeat(900));
        for (name, text) in [
            (".gitignore", "fuera.txt\n".to_string()),
            (".git/config", "total(".into()),
            ("fuera.txt", "total(".into()),
            ("src/a.ts", "uno\r\n\t💶 total(2) y total(3)\r\nTOTAL(\n".into()),
            ("src/b.ts", long),
            ("dato.bin", "\0total(".into()),
        ] {
            std::fs::write(root.join(name), text).unwrap();
        }
        let found = search(&root, "total(").unwrap();
        let seen: Vec<_> = found.all.iter().map(|one| (one.path.as_str(), one.line)).collect();
        assert_eq!(seen, [("src/a.ts", 2), ("src/a.ts", 3), ("src/b.ts", 1)]);
        assert_eq!((found.all[0].text.as_str(), found.all[0].from, found.all[0].to), ("💶 total(2) y total(3)", 3, 9));
        // Of a long line, what is around it.
        assert_eq!((found.all[2].from, found.all[2].text.chars().count()), (41, 41 + 6 + 200));
        assert_eq!(search(&root, "TOTAL(").unwrap().all.len(), 1);
        assert!(search(&root, "  ").unwrap().all.is_empty() && !found.cut);
        std::fs::write(root.join("src/c.ts"), "total(\n".repeat(300)).unwrap();
        let many = search(&root, "total(").unwrap();
        assert!(many.cut && many.all.iter().filter(|one| one.path == "src/c.ts").count() == 100);
        std::fs::remove_dir_all(root).unwrap();
    }
}
