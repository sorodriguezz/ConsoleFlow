//! What can be written next in a command line: the names that only the disk or a program know. Each question is one of
//! this list, with its own fixed command; the page only says which one and in which folder.
//!
//! Nothing here is asked until somebody asks for the options of that command, and what takes long is left without an
//! answer: a menu that comes late is of no use.

use std::collections::BTreeSet;
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// What can be run by its name.
    Programs,
    Branches,
    Remotes,
    Tags,
    Stashes,
    Scripts,
    Targets,
    Containers,
    Images,
    Volumes,
    Networks,
    Services,
    Contexts,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Offer {
    pub name: String,
    /// Whatever says something more of it: what a script runs, how a container is.
    pub about: String,
}
fn offer(line: &str) -> Option<Offer> {
    let (name, about) = line.split_once('\t').unwrap_or((line, ""));
    let name = name.trim();
    // What does not fit in a word, or could be read as an option, is not offered.
    let good = !name.is_empty() && !name.starts_with('-') && !name.chars().any(|c| c.is_whitespace() || c.is_control());
    good.then(|| Offer { name: name.into(), about: about.trim().chars().take(120).collect() })
}

const PATIENCE: Duration = Duration::from_millis(2500);
const MOST: usize = 2_000;

pub async fn look(dir: &Path, kind: Kind) -> Vec<Offer> {
    let path = crate::agents::login_path().await;
    let git = |args: &'static [&'static str]| async move {
        match crate::git_tool::program() {
            Some(program) => lines(program.as_os_str().to_owned(), args, dir, path).await,
            None => vec![],
        }
    };
    let run = |name: &'static str, args: &'static [&'static str]| async move {
        match crate::agents::on_path(name, path) {
            Some(program) => lines(program.into_os_string(), args, dir, path).await,
            None => vec![],
        }
    };
    let mut all = match kind {
        Kind::Programs => return tokio::task::spawn_blocking(move || programs(path)).await.unwrap_or_default(),
        Kind::Branches => {
            let mut all = git(&[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname:short)%09%(contents:subject)",
                "refs/heads",
            ])
            .await;
            // The ones that are only in the server, called as `git switch` takes them.
            let far = git(&[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname:lstrip=3)%09%(refname:short)",
                "refs/remotes",
            ])
            .await;
            for one in far {
                if one.name != "HEAD" && !all.iter().any(|mine| mine.name == one.name) {
                    all.push(one);
                }
            }
            all
        }
        Kind::Remotes => git(&["remote"]).await,
        Kind::Tags => {
            git(&[
                "for-each-ref",
                "--sort=-creatordate",
                "--format=%(refname:short)%09%(contents:subject)",
                "refs/tags",
            ])
            .await
        }
        Kind::Stashes => git(&["stash", "list", "--format=%gd%x09%gs"]).await,
        Kind::Scripts => scripts(dir),
        Kind::Targets => targets(dir),
        Kind::Containers => run("docker", &["ps", "--all", "--format", "{{.Names}}\t{{.Image}} · {{.Status}}"]).await,
        Kind::Images => run("docker", &["images", "--format", "{{.Repository}}:{{.Tag}}\t{{.Size}}"]).await,
        Kind::Volumes => run("docker", &["volume", "ls", "--format", "{{.Name}}\t{{.Driver}}"]).await,
        Kind::Networks => run("docker", &["network", "ls", "--format", "{{.Name}}\t{{.Driver}}"]).await,
        Kind::Services => run("docker", &["compose", "config", "--services"]).await,
        Kind::Contexts => run("kubectl", &["config", "get-contexts", "--output=name"]).await,
    };
    all.retain(|one| !one.name.contains("<none>"));
    all.truncate(MOST);
    all
}

async fn lines(program: std::ffi::OsString, args: &[&str], dir: &Path, path: &str) -> Vec<Offer> {
    let mut command = tokio::process::Command::new(program);
    command.args(args).current_dir(dir).env("PATH", path).stdin(std::process::Stdio::null()).kill_on_drop(true);
    command.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let Ok(Ok(out)) = tokio::time::timeout(PATIENCE, command.output()).await else { return vec![] };
    if !out.status.success() {
        return vec![];
    }
    String::from_utf8_lossy(&out.stdout).lines().filter_map(offer).take(MOST).collect()
}

/// Every name in the folders of the `PATH`. Whether each one can be run is only looked at where the system says it.
fn programs(path: &str) -> Vec<Offer> {
    let mut names = BTreeSet::new();
    for entry in std::env::split_paths(path).filter_map(|dir| std::fs::read_dir(dir).ok()).flatten().flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        #[cfg(windows)]
        let name = match name.to_ascii_lowercase().rsplit_once('.') {
            Some((stem, "exe" | "cmd" | "bat" | "ps1" | "com")) => stem.to_string(),
            _ => continue,
        };
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Through its link: most of the ones of Homebrew are one.
            if !std::fs::metadata(entry.path())
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
            {
                continue;
            }
        }
        names.insert(name);
    }
    names.into_iter().map(|name| Offer { name, about: String::new() }).collect()
}

/// The ones of the nearest `package.json`, which is the one `npm run` uses.
fn scripts(dir: &Path) -> Vec<Offer> {
    let Some(text) = dir.ancestors().find_map(|dir| small(&dir.join("package.json"))) else { return vec![] };
    let Ok(read) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    let Some(scripts) = read.get("scripts").and_then(|scripts| scripts.as_object()) else { return vec![] };
    let line = |(name, what): (&String, &serde_json::Value)| offer(&format!("{name}\t{}", what.as_str().unwrap_or("")));
    scripts.iter().filter_map(line).collect()
}

/// The names a `Makefile` gives to what it does. Its rules for files and its own variables are not among them.
fn targets(dir: &Path) -> Vec<Offer> {
    let Some(text) = ["GNUmakefile", "makefile", "Makefile"].iter().find_map(|name| small(&dir.join(name))) else {
        return vec![];
    };
    let rule = regex::Regex::new(r"^([A-Za-z0-9][\w./-]*(?:[ \t]+[A-Za-z0-9][\w./-]*)*)[ \t]*::?(?:[^=:]|$)").unwrap();
    let mut all: Vec<Offer> = vec![];
    for line in text.lines() {
        let Some(found) = rule.captures(line) else { continue };
        let about = line.split_once("##").map_or("", |(_, about)| about);
        for name in found[1].split_whitespace() {
            if !all.iter().any(|one| one.name == name) {
                all.extend(offer(&format!("{name}\t{about}")));
            }
        }
    }
    all
}

fn small(file: &Path) -> Option<String> {
    let meta = std::fs::metadata(file).ok()?;
    (meta.is_file() && meta.len() < 2 * 1024 * 1024).then(|| std::fs::read_to_string(file).ok())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_project_says_it_can_do() {
        let dir = std::env::temp_dir().join(format!("consoleflow-offers-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"tsc -b","two words":"x","--bad":"x"}}"#)
            .unwrap();
        std::fs::write(
            dir.join("Makefile"),
            "CC := gcc\nX = a:b\n.PHONY: all\nall: build ## Todo\nbuild clean: x.o\n\tcc a:b\n%.o: %.c\nurl := http://x\n",
        )
        .unwrap();
        assert_eq!(scripts(&dir.join("src")), [Offer { name: "build".into(), about: "tsc -b".into() }]);
        let names: Vec<_> = targets(&dir).into_iter().map(|one| (one.name, one.about)).collect();
        assert_eq!(names, [("all", "Todo"), ("build", ""), ("clean", "")].map(|(a, b)| (a.to_string(), b.to_string())));
        assert!(targets(&dir.join("src")).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_branches_are_the_ones_there_are_and_a_folder_without_git_has_none() {
        let dir = std::env::temp_dir().join(format!("consoleflow-offers-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(look(&dir, Kind::Branches).await.is_empty());
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["-c", "user.name=x", "-c", "user.email=x@x", "commit", "-q", "--allow-empty", "-m", "uno"],
            vec!["branch", "otra"],
            vec!["update-ref", "refs/remotes/origin/lejos", "HEAD"],
            vec!["tag", "v1"],
        ] {
            assert!(std::process::Command::new("git").arg("-C").arg(&dir).args(args).status().unwrap().success());
        }
        let mut names: Vec<_> = look(&dir, Kind::Branches).await.into_iter().map(|one| one.name).collect();
        names.sort();
        assert_eq!(names, ["lejos", "main", "otra"]);
        assert_eq!(look(&dir, Kind::Tags).await, [Offer { name: "v1".into(), about: "uno".into() }]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn only_what_can_be_run_is_a_program() {
        let all = programs("/bin:/usr/bin:/nowhere");
        assert!(all.iter().any(|one| one.name == "ls") && all.windows(2).all(|two| two[0].name < two[1].name));
    }
}
