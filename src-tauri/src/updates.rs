//! The next version of this app, put in the place of this one when the user asks for it.
//!
//! What is downloaded is only installed if it carries the signature of whoever publishes the app, over that
//! very version: the public half of the key is in `tauri.conf.json`. Nothing about the user is sent.

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};

use crate::net::Failure;

/// The one that was downloaded, until it is installed.
#[derive(Default)]
pub struct Downloaded(Mutex<Option<(Update, Vec<u8>)>>);

/// Where the suite says that the versions are, and the key of what is there: `<address> <public key>`.
#[cfg(feature = "test-bridge")]
fn elsewhere() -> Option<(tauri::Url, String)> {
    let both = std::env::var("CONSOLEFLOW_TEST_UPDATES").ok()?;
    let (address, key) = both.split_once(' ')?;
    Some((address.parse().ok()?, key.to_string()))
}

/// Whether this one replaces itself: not while it is being worked on, and not on Linux, where nothing is published.
pub fn enabled() -> bool {
    #[cfg(feature = "test-bridge")]
    return elsewhere().is_some();
    #[cfg(not(feature = "test-bridge"))]
    return !cfg!(any(debug_assertions, target_os = "linux"));
}

fn updater(app: &AppHandle) -> Result<Updater, Error> {
    let builder = app.updater_builder();
    #[cfg(feature = "test-bridge")]
    let builder = match elsewhere() {
        Some((address, key)) => builder.endpoints(vec![address])?.pubkey(key),
        None => builder,
    };
    // On Windows the installer takes over and this process ends there and then.
    let handle = app.clone();
    builder.timeout(Duration::from_secs(30)).on_before_exit(move || crate::commands::end_all(&handle)).build()
}

fn why(error: Error) -> Failure {
    let code = match error {
        Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => "unpublished",
        Error::Reqwest(_) | Error::Network(_) => "unreachable",
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => "unsigned",
        _ => "failed",
    };
    Failure::new(code, error.to_string())
}

/// Brings the latest one and says which it is. Installing it is another step: work goes on in the meantime.
#[tauri::command]
pub async fn update_download(
    app: AppHandle,
    downloaded: State<'_, Downloaded>,
    progress: Channel<(u64, u64)>,
) -> Result<String, Failure> {
    let none = || Failure::new("unpublished", "");
    if !enabled() {
        return Err(none());
    }
    let mut update = updater(&app).map_err(why)?.check().await.map_err(why)?.ok_or_else(none)?;
    // Half a minute is for the answer. The package takes what the connection takes.
    update.timeout = None;
    let (mut done, mut told) = (0, 0);
    let bytes = update
        .download(
            |chunk, total| {
                done += chunk as u64;
                let total = total.unwrap_or(0);
                // A hundred times is plenty.
                if done - told >= total / 100 {
                    told = done;
                    let _ = progress.send((done, total));
                }
            },
            || {},
        )
        .await
        .map_err(why)?;
    let version = update.version.clone();
    *downloaded.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((update, bytes));
    Ok(version)
}

/// Puts the downloaded one in the place of this one and opens it, with everything that runs here stopped. It only
/// comes back if it could not, and then on macOS nothing was stopped.
#[tauri::command]
pub async fn update_install(app: AppHandle, downloaded: State<'_, Downloaded>) -> Result<(), Failure> {
    let kept = downloaded.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take();
    let (update, bytes) = kept.ok_or_else(|| Failure::new("unpublished", ""))?;
    // It moves files, and where the user may not write it asks for a password: not on the thread of the answers.
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|e| Failure::new("failed", e.to_string()))?
        .map_err(why)?;
    app.restart()
}
