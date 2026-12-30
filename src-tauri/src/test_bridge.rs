//! What the desktop suite (`tests/desktop`) talks to: one JSON message per line on stdin, one answer
//! per line on stdout. Compiled only with `--features test-bridge`.
//!
//! `eval` runs in the real page, with the production protocol, content policy and permissions, so what
//! it proves is what a user gets. It answers through an event, which any page of the app can emit.

use std::io::{BufRead, Write};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{App, Listener, WebviewWindow};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Ask {
    /// The body of an async function; what it returns is the answer.
    Eval {
        id: u64,
        js: String,
    },
    /// What the next system dialogs will answer, in order: nobody is there to use them.
    Choose {
        id: u64,
        paths: Vec<String>,
    },
    /// An application menu item, by its id.
    Menu {
        id: u64,
        item: String,
    },
    Snapshot {
        id: u64,
        path: String,
    },
    /// The right button for real, through AppKit: what the web view would show by itself.
    RightClick {
        id: u64,
        x: f64,
        y: f64,
    },
    /// Keys for real, through AppKit and the input methods of the machine: the code of each and its letters.
    Keys {
        id: u64,
        keys: Vec<(u16, String)>,
    },
    /// What the system does when it completes or corrects: `length` letters from `from` become `text`.
    Replace {
        id: u64,
        text: String,
        from: usize,
        length: usize,
    },
    /// Files let go over the window, as the system tells it: with a clipboard of its own, and not that of the machine.
    Drop {
        id: u64,
        paths: Vec<String>,
        x: f64,
        y: f64,
    },
    /// What the Finder and the Dock ask for.
    Open {
        id: u64,
        paths: Vec<std::path::PathBuf>,
    },
    Mark {
        id: u64,
        text: String,
        offered: bool,
    },
    Sharpest {
        id: u64,
    },
    Resize {
        id: u64,
        width: f64,
        height: f64,
    },
    /// The button that closes the window.
    Close {
        id: u64,
    },
    /// What the Dock, the icon beside the clock or a notification do.
    BringUp {
        id: u64,
    },
    Seen {
        id: u64,
    },
    /// Out of sight for good, and not only minimized: on Windows, only if there is where to put its icon.
    Hidden {
        id: u64,
    },
    /// Whether Windows says where the icon beside the clock is.
    Icon {
        id: u64,
    },
    /// "Quit" from the Dock.
    Terminate {
        id: u64,
    },
    Quit,
}

static CHOSEN: std::sync::Mutex<std::collections::VecDeque<String>> =
    std::sync::Mutex::new(std::collections::VecDeque::new());

/// Menus of the web view's own that were about to open and were emptied (`web_chrome`).
#[cfg(target_os = "macos")]
pub static EMPTIED_MENUS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The answer waiting for a system dialog, if the suite left one.
pub fn chosen() -> Option<String> {
    CHOSEN.lock().ok()?.pop_front()
}

fn say(value: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

pub fn start(app: &mut App, window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    reveal(window);
    app.listen_any("test-bridge:reply", |event| {
        if let Ok(value) = serde_json::from_str::<Value>(event.payload()) {
            say(value);
        }
    });
    let window = window.clone();
    let app = app.handle().clone();
    std::thread::spawn(move || {
        say(json!({ "ready": true }));
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            match serde_json::from_str::<Ask>(&line) {
                Ok(ask) => answer(&app, &window, ask),
                Err(error) => say(json!({ "error": error.to_string() })),
            }
        }
        // The suite is gone: so is the reason to be open.
        app.exit(0);
    });
}

/// A page only paints while its window is on screen. On macOS that is done without taking the focus from
/// whoever is at the machine: the window goes behind every other one, and being covered does not count.
#[cfg(target_os = "macos")]
pub fn reveal(window: &WebviewWindow) {
    use objc2::{msg_send, runtime::AnyObject};
    let _ = window.with_webview(|webview| {
        // SAFETY: both are tauri's live objects, on the main thread; the first selector is WebKit's own
        // switch for its tests, and the second is a plain NSWindow method.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            let window = &*webview.ns_window().cast::<AnyObject>();
            let () = msg_send![window, orderBack: std::ptr::null::<AnyObject>()];
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn reveal(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
}

fn answer(app: &tauri::AppHandle, window: &WebviewWindow, ask: Ask) {
    match ask {
        Ask::Eval { id, js } => {
            let _ = window.eval(format!(
                "(async()=>{{const say=(body)=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{{event:'test-bridge:reply',payload:{{id:{id},...body}}}});\
                 try{{const value=await(async()=>{{{js}\n}})();await say({{ok:true,value:value===undefined?null:value}})}}\
                 catch(error){{await say({{ok:false,value:error?.message??(typeof error==='string'?error:JSON.stringify(error))}})}}}})()"
            ));
        }
        Ask::Choose { id, paths } => {
            if let Ok(mut chosen) = CHOSEN.lock() {
                chosen.extend(paths);
            }
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Menu { id, item } => {
            crate::menu::chosen(app, &item);
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Sharpest { id } => {
            // Where a picture has the most points: with two screens, the window opens in either.
            let all = window.available_monitors().unwrap_or_default();
            let best = all.iter().max_by(|a, b| a.scale_factor().total_cmp(&b.scale_factor()));
            let done = best.is_some_and(|one| window.set_position(*one.position()).is_ok());
            say(json!({ "id": id, "ok": done, "value": null }));
        }
        Ask::Resize { id, width, height } => {
            let done = window.set_size(tauri::LogicalSize::new(width, height));
            // The system does not let a window be taller than the screen; its page can be, and is drawn whole.
            #[cfg(target_os = "macos")]
            let _ = window.with_webview(move |webview| {
                // SAFETY: tauri hands over its live WKWebView, on the main thread, for the length of this call.
                let view = unsafe { &*webview.inner().cast::<objc2_web_kit::WKWebView>() };
                view.setFrameSize(objc2_foundation::NSSize::new(width, height));
            });
            say(json!({ "id": id, "ok": done.is_ok(), "value": null }));
        }
        Ask::Snapshot { id, path } => snapshot(window, id, path),
        Ask::RightClick { id, x, y } => right_click(app, window, id, x, y),
        Ask::Keys { id, keys } => type_keys(window, id, keys),
        Ask::Replace { id, text, from, length } => replace(window, id, text, from, length),
        Ask::Drop { id, paths, x, y } => drop_files(window, id, paths, x, y),
        Ask::Open { id, paths } => {
            crate::outside::open(app, paths);
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Mark { id, text, offered } => mark(window, id, text, offered),
        Ask::Close { id } => say(json!({ "id": id, "ok": window.close().is_ok(), "value": null })),
        Ask::BringUp { id } => {
            crate::window::bring_up(app);
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Terminate { id } => {
            #[cfg(target_os = "macos")]
            let _ = app.run_on_main_thread(|| {
                use objc2::{class, msg_send, runtime::AnyObject};
                // SAFETY: the running application, on the main thread.
                unsafe {
                    let shared: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
                    let () = msg_send![shared, terminate: std::ptr::null::<AnyObject>()];
                }
            });
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Seen { id } => {
            let seen = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
            say(json!({ "id": id, "ok": true, "value": seen }));
        }
        Ask::Hidden { id } => say(json!({ "id": id, "ok": true, "value": !window.is_visible().unwrap_or(true) })),
        Ask::Icon { id } => {
            #[cfg(windows)]
            let there = app.tray_by_id("main").is_some_and(|tray| matches!(tray.rect(), Ok(Some(_))));
            #[cfg(not(windows))]
            let there = false;
            say(json!({ "id": id, "ok": true, "value": there }));
        }
        Ask::Quit => app.exit(0),
    }
}

#[cfg(not(target_os = "macos"))]
fn type_keys(_window: &WebviewWindow, id: u64, _keys: Vec<(u16, String)>) {
    say(json!({ "id": id, "ok": false, "value": "keys are only pressed on macOS" }));
}

#[cfg(target_os = "macos")]
fn type_keys(window: &WebviewWindow, id: u64, keys: Vec<(u16, String)>) {
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::{NSPoint, NSString};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live objects, on the main thread, and the documented NSEvent constructor.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let window = &*webview.ns_window().cast::<AnyObject>();
            let _: bool = msg_send![window, makeFirstResponder: view];
            let number: isize = msg_send![window, windowNumber];
            for (code, letters) in &keys {
                let shift = letters.chars().any(char::is_uppercase);
                let letters = NSString::from_str(letters);
                for down in [true, false] {
                    let event: *mut AnyObject = msg_send![class!(NSEvent),
                        keyEventWithType: if down { 10usize } else { 11usize }, location: NSPoint::new(0.0, 0.0),
                        modifierFlags: if shift { 1usize << 17 } else { 0usize }, timestamp: 0f64,
                        windowNumber: number, context: std::ptr::null::<AnyObject>(),
                        characters: &*letters, charactersIgnoringModifiers: &*letters,
                        isARepeat: false, keyCode: *code];
                    if down {
                        let () = msg_send![view, keyDown: event];
                    } else {
                        let () = msg_send![view, keyUp: event];
                    }
                }
            }
        }
        say(json!({ "id": id, "ok": true, "value": null }));
    });
}

#[cfg(not(target_os = "macos"))]
fn drop_files(_window: &WebviewWindow, id: u64, _paths: Vec<String>, _x: f64, _y: f64) {
    say(json!({ "id": id, "ok": false, "value": "files are only dropped on macOS" }));
}

#[cfg(target_os = "macos")]
mod dragging {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{define_class, msg_send, AnyThread, DefinedClass};
    use objc2_foundation::NSPoint;

    pub struct Held {
        board: Retained<AnyObject>,
        at: NSPoint,
    }
    define_class!(
        /// The two things that are asked of a drag.
        #[unsafe(super(NSObject))]
        #[name = "ConsoleFlowTestDrag"]
        #[ivars = Held]
        pub struct Drag;

        impl Drag {
            #[unsafe(method_id(draggingPasteboard))]
            fn board(&self) -> Retained<AnyObject> {
                self.ivars().board.clone()
            }
            #[unsafe(method(draggingLocation))]
            fn at(&self) -> NSPoint {
                self.ivars().at
            }
        }
    );
    impl Drag {
        pub fn new(board: Retained<AnyObject>, at: NSPoint) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Held { board, at });
            // SAFETY: NSObject's own initializer.
            unsafe { msg_send![super(this), init] }
        }
    }
}

#[cfg(target_os = "macos")]
fn drop_files(window: &WebviewWindow, id: u64, paths: Vec<String>, x: f64, y: f64) {
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSArray, NSPoint, NSRect, NSString};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live WKWebView, on the main thread, and documented AppKit methods.
        let done: bool = unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let board: Retained<AnyObject> = msg_send![class!(NSPasteboard), pasteboardWithUniqueName];
            let urls: Vec<Retained<AnyObject>> = paths
                .iter()
                .map(|path| msg_send![class!(NSURL), fileURLWithPath: &*NSString::from_str(path)])
                .collect();
            let _: isize = msg_send![&*board, clearContents];
            let _: bool = msg_send![&*board, writeObjects: &*NSArray::from_retained_slice(&urls)];
            let frame: NSRect = msg_send![view, frame];
            let drag = dragging::Drag::new(board.clone(), NSPoint::new(x, frame.size.height - y));
            let _: usize = msg_send![view, draggingEntered: &*drag];
            let _: usize = msg_send![view, draggingUpdated: &*drag];
            let done = msg_send![view, performDragOperation: &*drag];
            let () = msg_send![&*board, releaseGlobally];
            done
        };
        say(json!({ "id": id, "ok": done, "value": null }));
    });
}

#[cfg(not(target_os = "macos"))]
fn replace(_window: &WebviewWindow, id: u64, _text: String, _from: usize, _length: usize) {
    say(json!({ "id": id, "ok": false, "value": "the system only completes on macOS" }));
}

#[cfg(target_os = "macos")]
fn replace(window: &WebviewWindow, id: u64, text: String, from: usize, length: usize) {
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_foundation::{NSRange, NSString};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live WKWebView, on the main thread; it is an NSTextInputClient.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let text = NSString::from_str(&text);
            let () = msg_send![view, insertText: &*text, replacementRange: NSRange::new(from, length)];
        }
        say(json!({ "id": id, "ok": true, "value": null }));
    });
}

#[cfg(not(target_os = "macos"))]
fn mark(_window: &WebviewWindow, id: u64, _text: String, _offered: bool) {
    say(json!({ "id": id, "ok": false, "value": "the system only offers on macOS" }));
}

/// Text that is not decided yet, as an input method leaves it: grey after the cursor when the system offers
/// to go on with the word (`offered`), underlined when it is a letter being made. Empty takes it away.
#[cfg(target_os = "macos")]
fn mark(window: &WebviewWindow, id: u64, text: String, offered: bool) {
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSRange, NSString};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live WKWebView, on the main thread; it is an NSTextInputClient. The name of the
        // attribute is AppKit's (`NSTextCompletionAttributeName`, macOS 14).
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let long = text.encode_utf16().count();
            let text = NSString::from_str(&text);
            let made: *mut AnyObject = msg_send![class!(NSMutableAttributedString), alloc];
            let made: Retained<AnyObject> = Retained::from_raw(msg_send![made, initWithString: &*text]).unwrap();
            if offered {
                let yes: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithBool: true];
                let name = NSString::from_str("NSTextCompletion");
                let () = msg_send![&*made, addAttribute: &*name, value: &*yes, range: NSRange::new(0, long)];
            }
            let at = NSRange::new(if offered { 0 } else { long }, 0);
            let none = NSRange::new(isize::MAX as usize, 0);
            let () = msg_send![view, setMarkedText: &*made, selectedRange: at, replacementRange: none];
        }
        say(json!({ "id": id, "ok": true, "value": null }));
    });
}

#[cfg(not(target_os = "macos"))]
fn right_click(_app: &tauri::AppHandle, _window: &WebviewWindow, id: u64, _x: f64, _y: f64) {
    say(json!({ "id": id, "ok": false, "value": "the right button is only pressed on macOS" }));
}

/// Answers how many menus of the web view were emptied so far, and whether one is on screen.
#[cfg(target_os = "macos")]
fn right_click(app: &tauri::AppHandle, window: &WebviewWindow, id: u64, x: f64, y: f64) {
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::{NSPoint, NSRect, NSRunLoop};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live objects, on the main thread, and the documented NSEvent constructor.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let window = &*webview.ns_window().cast::<AnyObject>();
            let bounds: NSRect = msg_send![view, bounds];
            let flipped: bool = msg_send![view, isFlipped];
            let at = NSPoint::new(x, if flipped { y } else { bounds.size.height - y });
            let at: NSPoint = msg_send![view, convertPoint: at, toView: std::ptr::null::<AnyObject>()];
            let number: isize = msg_send![window, windowNumber];
            for (kind, down) in [(3usize, true), (4usize, false)] {
                let event: *mut AnyObject = msg_send![class!(NSEvent),
                    mouseEventWithType: kind, location: at, modifierFlags: 0usize, timestamp: 0f64,
                    windowNumber: number, context: std::ptr::null::<AnyObject>(),
                    eventNumber: 0isize, clickCount: 1isize, pressure: 1f32];
                if down {
                    let () = msg_send![view, rightMouseDown: event];
                } else {
                    let () = msg_send![view, rightMouseUp: event];
                }
            }
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = app.run_on_main_thread(move || {
            // While a menu is up, the main thread is inside its tracking loop.
            let mode = NSRunLoop::currentRunLoop().currentMode().map(|mode| mode.to_string()).unwrap_or_default();
            let emptied = EMPTIED_MENUS.load(std::sync::atomic::Ordering::SeqCst);
            say(json!({ "id": id, "ok": true, "value": { "emptied": emptied, "menu": mode.contains("Tracking") } }));
        });
    });
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_window: &WebviewWindow, id: u64, _path: String) {
    say(json!({ "id": id, "ok": false, "value": "pictures are only taken on macOS" }));
}

#[cfg(target_os = "macos")]
fn snapshot(window: &WebviewWindow, id: u64, path: String) {
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri hands over its live WKWebView, on the main thread, for the length of this call.
        let view = unsafe { &*webview.inner().cast::<WKWebView>() };
        let taken = block2::RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            // SAFETY: WebKit passes either an image or null.
            let png = unsafe { image.as_ref() }
                .and_then(|image| image.TIFFRepresentation())
                .and_then(|tiff| NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff))
                .and_then(|rep| unsafe {
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                });
            let written = png.is_some_and(|png| std::fs::write(&path, png.to_vec()).is_ok());
            say(json!({ "id": id, "ok": written, "value": null }));
        });
        // SAFETY: called on the main thread with a block WebKit copies.
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &taken) };
    });
}
