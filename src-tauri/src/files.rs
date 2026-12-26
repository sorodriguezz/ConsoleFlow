//! The files of a project, for its tree and its editor. The page says a project and a path inside it;
//! nothing out of that project, nor inside its `.git`, is read or written from here.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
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
const MAX_TEXT: u64 = 5 * 1024 * 1024;
const MAX_ENTRIES: usize = 5_000;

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

fn stamp(meta: &std::fs::Metadata) -> String {
    let at = meta.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_nanos());
    format!("{at}-{}", meta.len())
}

/// Nothing when it is still what it was at `unless`.
pub fn read(root: &Path, path: &str, unless: Option<&str>) -> Result<Option<Text>, String> {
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
    fn nothing_outside_the_project_nor_in_its_git_folder() {
        let dir = project();
        let root = dir.path();
        for path in ["../x", "/etc/hosts", ".git/config", ".GIT/config", "src/../../x", "src/.git/hooks/pre-commit"] {
            assert_eq!(read(root, path, None).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(save(root, path, "x", None).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(create(root, path, false).unwrap_err(), "OUTSIDE", "{path}");
            assert_eq!(rename(root, "README.md", path).unwrap_err(), "OUTSIDE", "{path}");
        }
        assert_eq!(rename(root, ".git", "git").unwrap_err(), "OUTSIDE");
        assert_eq!(create(root, "", true).unwrap_err(), "OUTSIDE");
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
}
