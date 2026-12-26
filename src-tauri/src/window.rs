//! The window comes and goes; the terminals, the agents and what they are waiting for do not depend on it.
//!
//! Closing it only takes it out of sight, and the page goes on reading behind it. How to get back is the
//! Dock on macOS and an icon beside the clock on Windows. Where there is neither, it is minimized instead:
//! something that keeps running has to be somewhere.

use tauri::{AppHandle, Manager, WebviewWindow};

/// In front of the user, wherever it was.
pub fn bring_up(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    #[cfg(windows)]
    tray::shown(app, false);
    let Some(window) = app.get_webview_window("main") else { return };
    // Whoever is at the machine does not get the windows of the suites in front.
    #[cfg(feature = "test-bridge")]
    crate::test_bridge::reveal(&window);
    #[cfg(not(feature = "test-bridge"))]
    {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn window_hide(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    // The whole application, as ⌘H does: it also works in full screen, and ⌘Tab brings it back.
    #[cfg(target_os = "macos")]
    let done = {
        let _ = window;
        app.hide()
    };
    #[cfg(windows)]
    let done = if tray::shown(&app, true) { window.hide() } else { window.minimize() };
    #[cfg(not(any(target_os = "macos", windows)))]
    let done = {
        let _ = app;
        window.minimize()
    };
    done.map_err(|e| e.to_string())
}

/// The icon beside the clock, there only while the window is not.
#[cfg(windows)]
pub mod tray {
    use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{AppHandle, Wry};

    const ID: &str = "main";

    fn menu(app: &AppHandle, english: bool) -> tauri::Result<Menu<Wry>> {
        let (open, quit) = if english { ("Open ConsoleFlow", "Quit") } else { ("Abrir ConsoleFlow", "Salir") };
        MenuBuilder::new(app)
            .item(&MenuItemBuilder::with_id("window.open", open).build(app)?)
            .separator()
            .item(&MenuItemBuilder::with_id("app.quit", quit).build(app)?)
            .build()
    }

    /// Again with another language: the same icon, with its menu said anew.
    pub fn install(app: &AppHandle, english: bool) -> tauri::Result<()> {
        let menu = menu(app, english)?;
        if let Some(tray) = app.tray_by_id(ID) {
            return tray.set_menu(Some(menu));
        }
        let mut tray = TrayIconBuilder::with_id(ID)
            .tooltip("ConsoleFlow")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } =
                    event
                {
                    super::bring_up(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?.set_visible(false)
    }

    /// Whether there is a taskbar to put it in: without the icon there would be no way back. The icon itself
    /// always says yes, and where it is cannot always be asked on Windows 11. If the taskbar begins again, it
    /// is put back.
    fn taskbar() -> bool {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn FindWindowW(class: *const u16, name: *const u16) -> *mut std::ffi::c_void;
        }
        // SAFETY: a constant that ends in zero, and no name, which stands for any.
        unsafe { !FindWindowW(windows_core::w!("Shell_TrayWnd").as_ptr(), std::ptr::null()).is_null() }
    }

    pub fn shown(app: &AppHandle, yes: bool) -> bool {
        let there = !yes || taskbar();
        app.tray_by_id(ID).is_some_and(|tray| tray.set_visible(yes && there).is_ok()) && there
    }
}

/// "Quit" from the Dock, and from any program that asks for it, ends an application on the spot. With work running
/// it has to be asked, as from the menu. When it is the whole session that ends (log out, restart, shut down)
/// the system says why, and is not held back.
#[cfg(target_os = "macos")]
pub fn ask_before_quitting(app: &AppHandle) {
    use std::sync::OnceLock;

    use objc2::ffi::{class_addMethod, object_getClass};
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{class, msg_send, sel};

    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// `kAEQuitReason`: 'why?'.
    const REASON: u32 = u32::from_be_bytes(*b"why?");

    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &AnyObject) -> usize {
        // SAFETY: plain getters of Foundation, on the main thread, where AppKit asks this.
        let whole_session = unsafe {
            let manager: *mut AnyObject = msg_send![class!(NSAppleEventManager), sharedAppleEventManager];
            let event: *mut AnyObject = msg_send![manager, currentAppleEvent];
            let reason: *mut AnyObject = if event.is_null() {
                std::ptr::null_mut()
            } else {
                msg_send![event, attributeDescriptorForKeyword: REASON]
            };
            !reason.is_null()
        };
        match APP.get() {
            Some(app) if !whole_session => {
                crate::menu::chosen(app, "app.quit");
                0 // NSTerminateCancel: the page leaves by itself when it is sure.
            }
            _ => 1, // NSTerminateNow
        }
    }

    if APP.set(app.clone()).is_err() {
        return;
    }
    // SAFETY: the delegate tao gave the application, alive as long as it is, on the main thread. Its class does not
    // answer this question, and the method has the signature AppKit declares: `Q@:@`.
    unsafe {
        let shared: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![shared, delegate];
        if delegate.is_null() {
            return;
        }
        class_addMethod(
            object_getClass(delegate).cast_mut(),
            sel!(applicationShouldTerminate:),
            std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> usize, Imp>(should_terminate),
            c"Q@:@".as_ptr(),
        );
    }
}
