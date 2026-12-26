//! Which `git` there is. The user's own goes first, always. Where there is none, and only when it is
//! asked for, a portable one is brought and kept in this app's folder: no administrator, nothing of the
//! system changes, and taking it away is deleting that folder. It is the build GitHub Desktop uses.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;

use crate::net::{self, Failure, Net};

const VERSION: &str = "2.56.1";
const RELEASE: &str =
    "https://github.com/desktop/dugite-native/releases/download/v2.56.1-1/dugite-native-v2.56.1-43cd244-";

/// What is brought: its name in the release, its size and its SHA-256, written here so that nothing else
/// is ever unpacked.
type Package = (&'static str, u64, &'static str);

const fn package() -> Option<Package> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some(("macOS-arm64", 63505301, "50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a"))
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some(("macOS-x64", 67474483, "4522e2bdcc52c8f205f5fe561d337a24fa0a16d190ac47eb85fcc09a5fdb9da4"))
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        Some(("ubuntu-arm64", 25260990, "6b6ee4dd181bc513d4a5b63be9ddfd11c629c870a6bcd4fa5485ab9348f6e8be"))
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some(("ubuntu-x64", 67478414, "ec5d29407d0cf0a0cbd00bbd89b79a91a8213c03581893fcc5e3709387c9ca19"))
    } else if cfg!(all(windows, target_arch = "aarch64")) {
        Some(("windows-arm64", 44389682, "81ca7b488dd09fa1a6d034130ed567f9ab59f3bfbf3006a0f383f43d37641a09"))
    } else if cfg!(all(windows, target_arch = "x86_64")) {
        Some(("windows-x64", 47023412, "1f5d4b9bea63233fdf76edd66b5b9555da12e5ca6769fc5bed2937a7d9bd4725"))
    } else {
        None
    }
}

/// Address, size and sum. The suites bring theirs from this machine.
fn source() -> Option<(String, u64, String)> {
    #[cfg(feature = "test-bridge")]
    if let Ok(told) = std::env::var("CONSOLEFLOW_TEST_GIT") {
        let mut parts = told.split(' ').map(str::to_string);
        return Some((parts.next()?, parts.next()?.parse().ok()?, parts.next()?));
    }
    package().map(|(name, size, sum)| (format!("{RELEASE}{name}.tar.gz"), size, sum.to_string()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// The one this app brought.
    pub own: bool,
    /// Of what would be brought, or nothing when there is none for this machine.
    pub download_bytes: Option<u64>,
    pub offered: &'static str,
}

fn home() -> PathBuf {
    crate::paths::data_dir().join("git")
}
/// The folder that goes in front of a `PATH`.
pub fn bin() -> PathBuf {
    if cfg!(windows) {
        home().join("dist").join("cmd")
    } else {
        home().join("bin")
    }
}
fn own() -> Option<PathBuf> {
    Some(bin().join(if cfg!(windows) { "git.exe" } else { "git" })).filter(|p| p.is_file())
}

/// macOS has a `git` that is not one: it opens the installer of Apple's tools. It counts when they are there.
fn is_real(file: &Path) -> bool {
    if !cfg!(target_os = "macos") || file != Path::new("/usr/bin/git") {
        return true;
    }
    let Ok(out) = std::process::Command::new("/usr/bin/xcode-select").arg("-p").output() else { return false };
    out.status.success() && Path::new(String::from_utf8_lossy(&out.stdout).trim()).join("usr/bin/git").is_file()
}

fn of_the_user() -> Option<PathBuf> {
    #[cfg(feature = "test-bridge")]
    if std::env::var_os("CONSOLEFLOW_TEST_GIT").is_some() {
        return None;
    }
    let inherited = std::env::var("PATH").unwrap_or_default();
    if let Some(file) = crate::agents::on_path("git", &inherited).filter(|file| is_real(file)) {
        return Some(file);
    }
    // Opened from the desktop an app inherits a short PATH; and an installer does not change ours.
    let mut usual: Vec<PathBuf> = vec![];
    if cfg!(windows) {
        for (variable, rest) in
            [("ProgramFiles", r"Git\cmd"), ("ProgramW6432", r"Git\cmd"), ("LOCALAPPDATA", r"Programs\Git\cmd")]
        {
            usual.extend(std::env::var_os(variable).map(|dir| PathBuf::from(dir).join(rest).join("git.exe")));
        }
    } else {
        usual.extend(
            ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/opt/local/bin/git", "/usr/bin/git"].map(PathBuf::from),
        );
    }
    usual.into_iter().find(|file| file.is_file() && is_real(file))
}

/// Remembered once found. Not finding it is asked again: it may be installed at any moment.
static USED: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn program() -> Option<PathBuf> {
    let mut used = USED.lock().unwrap_or_else(|p| p.into_inner());
    if used.as_ref().is_none_or(|file| !file.is_file()) {
        *used = of_the_user().or_else(own);
    }
    used.clone()
}
fn forget() {
    *USED.lock().unwrap_or_else(|p| p.into_inner()) = None;
}
pub fn uses_own() -> bool {
    program().is_some_and(|file| file.starts_with(home()))
}

/// A `PATH` where the programs this app starts find it too.
pub fn reach(path: &str) -> String {
    if !uses_own() {
        return path.into();
    }
    std::env::join_paths(std::iter::once(bin()).chain(std::env::split_paths(path)))
        .map(|all| all.to_string_lossy().into_owned())
        .unwrap_or_else(|_| path.into())
}

pub fn status() -> Status {
    let file = program();
    let version = file.as_ref().and_then(|file| {
        let mut command = std::process::Command::new(file);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let out = command.arg("--version").stdin(std::process::Stdio::null()).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        Some(text.trim().trim_start_matches("git version ").chars().take(60).collect::<String>())
            .filter(|v| !v.is_empty())
    });
    Status {
        // One that does not answer is not one.
        found: version.is_some(),
        own: uses_own(),
        path: file.map(|p| p.to_string_lossy().into_owned()),
        version,
        download_bytes: source().map(|(_, size, _)| size),
        offered: VERSION,
    }
}

fn trusted(url: &url::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let known = url.scheme() == "https" && (host == "github.com" || host.ends_with(".githubusercontent.com"));
    known || (cfg!(feature = "test-bridge") && net::is_loopback(url))
}

/// Brings it, checks it and puts it in its place. `false` when it was cancelled.
pub async fn install(net: &Net, stop: CancellationToken, tell: impl Fn(u64, u64)) -> Result<bool, Failure> {
    let (address, size, sum) =
        source().ok_or_else(|| Failure::new("unsupported", "there is no build for this machine"))?;
    let disk = |e: std::io::Error| Failure::new("disk", e.to_string());
    std::fs::create_dir_all(home()).map_err(disk)?;
    let package = home().join("download.tar.gz");
    let brought = bring(net, &address, size, &sum, &package, &stop, tell).await;
    let done = match brought {
        Ok(true) => {
            let package = package.clone();
            tokio::task::spawn_blocking(move || unpack(&package))
                .await
                .map_err(|e| Failure::new("server", e.to_string()))?
                .map(|_| true)
        }
        other => other,
    };
    let _ = std::fs::remove_file(&package);
    forget();
    done
}

async fn bring(
    net: &Net,
    address: &str,
    size: u64,
    sum: &str,
    to: &Path,
    stop: &CancellationToken,
    tell: impl Fn(u64, u64),
) -> Result<bool, Failure> {
    use tokio::io::AsyncWriteExt;
    let server = |e: String| Failure::new(if e == net::LOCAL_ONLY { "local_only" } else { "server" }, e);
    let mut url = net::parse(address).map_err(server)?;
    // GitHub hands the file over from another of its addresses. No other is followed.
    let mut hops = 0;
    let response = loop {
        if !trusted(&url) {
            return Err(Failure::new(
                "server",
                format!("{} is not where Git comes from", url.host_str().unwrap_or("?")),
            ));
        }
        let ask = net.client(&url).map_err(server)?.get(url.clone()).send();
        let response = tokio::select! {
            _ = stop.cancelled() => return Ok(false),
            response = ask => response.map_err(|e| Failure::new("unreachable", e.without_url().to_string()))?,
        };
        if !response.status().is_redirection() {
            break response;
        }
        hops += 1;
        let next = response.headers().get("location").and_then(|l| l.to_str().ok()).and_then(|l| url.join(l).ok());
        url = next.filter(|_| hops <= 3).ok_or_else(|| Failure::new("server", "a redirection that leads nowhere"))?;
    };
    if !response.status().is_success() {
        return Err(Failure::new("server", format!("HTTP {}", response.status().as_u16())));
    }
    let disk = |e: std::io::Error| Failure::new("disk", e.to_string());
    let mut file = tokio::fs::File::create(to).await.map_err(disk)?;
    let (mut digest, mut done, mut said) = (Sha256::new(), 0u64, 0u64);
    let mut stream = response.bytes_stream();
    tell(0, size);
    loop {
        let piece = tokio::select! {
            _ = stop.cancelled() => return Ok(false),
            piece = tokio::time::timeout(Duration::from_secs(60), stream.next()) => piece,
        };
        let piece = match piece {
            Err(_) => return Err(Failure::new("interrupted", "the download stopped moving")),
            Ok(None) => break,
            Ok(Some(piece)) => piece.map_err(|e| Failure::new("interrupted", e.without_url().to_string()))?,
        };
        done += piece.len() as u64;
        if done > size {
            return Err(Failure::new("server", "it is bigger than it should be"));
        }
        digest.update(&piece);
        file.write_all(&piece).await.map_err(disk)?;
        if done - said > 512 * 1024 || done == size {
            said = done;
            tell(done, size);
        }
    }
    file.flush().await.map_err(disk)?;
    if done < size {
        return Err(Failure::new("interrupted", "the download was cut before its end"));
    }
    if hex::encode(digest.finalize()) != sum {
        return Err(Failure::new("server", "what arrived is not the Git that was expected, and it was thrown away"));
    }
    Ok(true)
}

fn unpack(package: &Path) -> Result<(), Failure> {
    let fail = |e: String| Failure::new("disk", e);
    let (fresh, dist) = (home().join("unpacking"), home().join("dist"));
    let _ = std::fs::remove_dir_all(&fresh);
    std::fs::create_dir_all(&fresh).map_err(|e| fail(e.to_string()))?;
    // The system's own, there in the three of them.
    let tar = if cfg!(windows) {
        PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join(r"System32\tar.exe")
    } else {
        "tar".into()
    };
    let mut command = std::process::Command::new(tar);
    command.arg("-xzf").arg(package).arg("-C").arg(&fresh).stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let out = command.output().map_err(|e| fail(format!("tar: {e}")))?;
    if !out.status.success() {
        let _ = std::fs::remove_dir_all(&fresh);
        return Err(fail(String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    if dist.exists() {
        std::fs::remove_dir_all(&dist).map_err(|e| fail(e.to_string()))?;
    }
    std::fs::rename(&fresh, &dist).map_err(|e| fail(e.to_string()))?;
    #[cfg(unix)]
    launcher(&dist).map_err(|e| fail(e.to_string()))?;
    Ok(())
}

/// The portable build has to be told where its own parts are.
#[cfg(unix)]
fn launcher(dist: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let quoted = |path: PathBuf| format!("'{}'", path.to_string_lossy().replace('\'', r"'\''"));
    let mut config = format!(
        "[include]\n\tpath = \"{}\"\n",
        dist.join("etc/gitconfig").to_string_lossy().replace('\\', r"\\").replace('"', "\\\"")
    );
    if cfg!(target_os = "macos") {
        // As Apple's does: passwords go to the keychain.
        config += "[credential]\n\thelper = osxkeychain\n";
    }
    std::fs::write(home().join("gitconfig"), config)?;
    let mut script = format!(
        "#!/bin/sh\n# Written by ConsoleFlow for the Git it keeps in this folder.\nexport GIT_EXEC_PATH={}\nexport GIT_TEMPLATE_DIR={}\nexport GIT_CONFIG_SYSTEM={}\n",
        quoted(dist.join("libexec/git-core")),
        quoted(dist.join("share/git-core/templates")),
        quoted(home().join("gitconfig")),
    );
    let certificates = dist.join("ssl/cacert.pem");
    if certificates.is_file() {
        script += &format!(
            "export GIT_SSL_CAINFO=\"${{GIT_SSL_CAINFO:-{}}}\"\n",
            certificates.to_string_lossy().replace(['"', '$', '`', '\\'], "")
        );
    }
    script += &format!("exec {} \"$@\"\n", quoted(dist.join("bin/git")));
    std::fs::create_dir_all(bin())?;
    let file = bin().join("git");
    std::fs::write(&file, script)?;
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755))
}

/// Only the one this app brought.
pub fn remove() -> Result<(), String> {
    let result = match std::fs::remove_dir_all(home()) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    };
    forget();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_comes_from_github_and_from_nowhere_else() {
        let url = |text: &str| url::Url::parse(text).unwrap();
        assert!(trusted(&url("https://github.com/desktop/x")));
        assert!(trusted(&url("https://release-assets.githubusercontent.com/x")));
        assert!(!trusted(&url("http://github.com/x")));
        assert!(!trusted(&url("https://github.com.evil.org/x")));
        assert!(!trusted(&url("https://evilgithubusercontent.com/x")));
        let (address, size, sum) = source().expect("a build for this machine");
        assert!(trusted(&url(&address)) && size > 1_000_000 && sum.len() == 64);
    }
}
