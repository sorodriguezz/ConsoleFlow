//! The system's own notifications. They say what is waiting and lead back to it; they never carry a
//! permission: that is given in the app or in the program that asked.
//!
//! macOS only delivers them for an app inside its bundle, so a development run says `false` and the
//! window's own tray is all there is.

use tauri::{AppHandle, Emitter, Manager};

/// Raises the window and tells it where to go.
fn open(app: &AppHandle, notice: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("notice:open", notice);
}

#[cfg(target_os = "macos")]
mod os {
    use std::sync::OnceLock;

    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::*;
    use tauri::AppHandle;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "ConsoleFlowNotices"]
        struct Notices;

        unsafe impl NSObjectProtocol for Notices {}

        unsafe impl UNUserNotificationCenterDelegate for Notices {
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn received(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                done: &DynBlock<dyn Fn()>,
            ) {
                let id = response.notification().request().identifier().to_string();
                if let Some(app) = APP.get() {
                    super::open(app, &id);
                }
                done.call(());
            }

            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn presenting(
                &self,
                _center: &UNUserNotificationCenter,
                _n: &UNNotification,
                done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                // Whether to notify with the window in front was already decided by the window.
                done.call((UNNotificationPresentationOptions::Banner,));
            }
        }
    );

    fn bundled() -> bool {
        NSBundle::mainBundle().bundlePath().to_string().ends_with(".app")
    }

    pub fn start(app: &AppHandle) {
        let _ = APP.set(app.clone());
        if !bundled() {
            return;
        }
        // SAFETY: a plain NSObject subclass without instance variables.
        let delegate: Retained<Notices> = unsafe { msg_send![Notices::alloc(), init] };
        UNUserNotificationCenter::currentNotificationCenter().setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The centre does not keep it alive, and it lives as long as the app.
        std::mem::forget(delegate);
    }

    pub fn show(_app: &AppHandle, id: &str, title: &str, body: &str, sound: bool) -> bool {
        if !bundled() {
            return false;
        }
        let (id, title, body) = (id.to_string(), title.to_string(), body.to_string());
        let asked = RcBlock::new(move |allowed: Bool, _: *mut NSError| {
            if !allowed.as_bool() {
                return;
            }
            let content = UNMutableNotificationContent::new();
            content.setTitle(&NSString::from_str(&title));
            content.setBody(&NSString::from_str(&body));
            if sound {
                content.setSound(Some(&UNNotificationSound::defaultSound()));
            }
            let request =
                UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&id), &content, None);
            UNUserNotificationCenter::currentNotificationCenter()
                .addNotificationRequest_withCompletionHandler(&request, None);
        });
        UNUserNotificationCenter::currentNotificationCenter().requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &asked,
        );
        true
    }

    pub fn clear(id: &str) {
        if bundled() {
            let ids = objc2_foundation::NSArray::from_retained_slice(&[NSString::from_str(id)]);
            UNUserNotificationCenter::currentNotificationCenter().removeDeliveredNotificationsWithIdentifiers(&ids);
        }
    }
}

#[cfg(windows)]
mod os {
    use tauri::AppHandle;
    use tauri_winrt_notification::{Sound, Toast};

    pub fn start(_: &AppHandle) {}
    pub fn show(app: &AppHandle, id: &str, title: &str, body: &str, sound: bool) -> bool {
        let (app, id) = (app.clone(), id.to_string());
        // The installer registers this identifier with the shortcut in the Start menu.
        Toast::new(crate::paths::APP_ID)
            .title(title)
            .text1(body)
            .sound(sound.then_some(Sound::Default))
            .on_activated(move |_| {
                super::open(&app, &id);
                Ok(())
            })
            .show()
            .is_ok()
    }
    pub fn clear(_: &str) {}
}

#[cfg(target_os = "linux")]
mod os {
    use tauri::AppHandle;

    pub fn start(_: &AppHandle) {}
    pub fn show(app: &AppHandle, id: &str, title: &str, body: &str, sound: bool) -> bool {
        let mut notice = notify_rust::Notification::new();
        notice.appname("ConsoleFlow").summary(title).body(body).action("default", "ConsoleFlow");
        if sound {
            notice.sound_name("message-new-instant");
        }
        let Ok(shown) = notice.show() else { return false };
        let (app, id) = (app.clone(), id.to_string());
        // Waits for the click, or for it to be closed.
        std::thread::spawn(move || {
            shown.wait_for_action(|action| {
                if action == "default" {
                    super::open(&app, &id);
                }
            });
        });
        true
    }
    pub fn clear(_: &str) {}
}

pub use os::{clear, start};

/// `false` when the system will not show it, so the window can say it itself.
#[tauri::command]
pub fn notify_native(app: AppHandle, id: String, title: String, body: String, sound: bool) -> bool {
    let short = |text: &str| text.chars().filter(|c| !c.is_control()).take(140).collect::<String>();
    os::show(&app, &id, &short(&title), &short(&body), sound)
}
