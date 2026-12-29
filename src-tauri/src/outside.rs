//! What comes from the other programs of the computer, and what goes to them: folders to open from the
//! Finder, the Dock or `open -a ConsoleFlow .`, words dropped on a terminal, and the clipboard.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Opened {
    pub path: String,
    pub folder: bool,
}

/// Asked to open, and not yet taken by the page: they may come before it is there.
#[derive(Default)]
pub struct Waiting(Mutex<Vec<Opened>>);

/// The files and folders among some arguments, from where they were written.
fn paths_in(args: impl Iterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.filter(|one| !one.is_empty() && !one.starts_with('-')).map(|one| cwd.join(one)).collect()
}

fn seen(paths: Vec<PathBuf>) -> Vec<Opened> {
    // One name for each folder: `.` and `..` would go to the prompt as they are.
    paths
        .into_iter()
        .filter_map(|path| path.canonicalize().ok())
        .map(|path| Opened { folder: path.is_dir(), path: crate::attach::readable(&path) })
        .collect()
}

pub fn open(app: &AppHandle, paths: Vec<PathBuf>) {
    let new = seen(paths);
    if new.is_empty() {
        return;
    }
    if let Ok(mut all) = app.state::<Waiting>().0.lock() {
        all.extend(new);
    }
    let _ = app.emit("outside:open", ());
}

pub fn open_args(app: &AppHandle, args: impl Iterator<Item = String>, cwd: &Path) {
    open(app, paths_in(args, cwd));
}

#[tauri::command]
pub fn opened_take(all: State<'_, Waiting>) -> Vec<Opened> {
    all.0.lock().map(|mut all| std::mem::take(&mut *all)).unwrap_or_default()
}

/// The words or the address that were just dropped. The page is only told of files.
#[tauri::command]
pub fn dropped_text(app: AppHandle) -> Option<String> {
    let _ = &app;
    #[cfg(feature = "test-bridge")]
    return crate::test_bridge::chosen();
    #[cfg(all(target_os = "macos", not(feature = "test-bridge")))]
    {
        let (tell, told) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let _ = tell.send(mac::dragged());
        })
        .ok()?;
        told.recv_timeout(std::time::Duration::from_secs(2)).ok()?
    }
    #[cfg(all(not(target_os = "macos"), not(feature = "test-bridge")))]
    {
        None
    }
}

/// A page may only write in the clipboard right after a key or a click, and a program does it when it can.
#[tauri::command]
pub fn clipboard_write(app: AppHandle, text: String) -> bool {
    let _ = (&app, &text);
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(move || mac::copy(&text)).is_ok()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::rc::Retained;
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::NSString;

    const TEXT: &str = "public.utf8-plain-text";

    #[cfg(not(feature = "test-bridge"))]
    pub fn dragged() -> Option<String> {
        // SAFETY: documented NSPasteboard methods, on the main thread; the name is NSPasteboardNameDrag's.
        unsafe {
            let name = NSString::from_str("Apple CFPasteboard drag");
            let board: Option<Retained<AnyObject>> = msg_send![class!(NSPasteboard), pasteboardWithName: &*name];
            let board = board?;
            [TEXT, "public.url"].iter().find_map(|kind| {
                let text: Option<Retained<NSString>> = msg_send![&*board, stringForType: &*NSString::from_str(kind)];
                text.map(|text| text.to_string()).filter(|text| !text.trim().is_empty())
            })
        }
    }

    pub fn copy(text: &str) {
        // SAFETY: documented NSPasteboard methods, on the main thread.
        unsafe {
            let board: Option<Retained<AnyObject>> = msg_send![class!(NSPasteboard), generalPasteboard];
            let Some(board) = board else { return };
            let _: isize = msg_send![&*board, clearContents];
            let _: bool =
                msg_send![&*board, setString: &*NSString::from_str(text), forType: &*NSString::from_str(TEXT)];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_opened_is_what_exists_from_where_it_was_asked() {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!("cf-outside-{}", std::process::id()));
        std::fs::create_dir_all(root.join("mi carpeta")).unwrap();
        std::fs::write(root.join("nota.txt"), "").unwrap();
        let args = ["mi carpeta", ".", "nota.txt", "no-existe", "--flag", ""].map(String::from);
        let found = seen(paths_in(args.into_iter(), &root));
        let plain = |path: PathBuf| crate::attach::readable(&path);
        assert_eq!(
            found,
            [
                Opened { path: plain(root.join("mi carpeta")), folder: true },
                Opened { path: plain(root.clone()), folder: true },
                Opened { path: plain(root.join("nota.txt")), folder: false },
            ]
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
