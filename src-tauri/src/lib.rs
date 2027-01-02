//! ConsoleFlow: a terminal, and what an agent needs around it.
//!
//! The window (`src/`) draws and decides how things look. This side owns what must not depend on it:
//! processes, files, the network and what an agent is allowed to do.

mod accounts;
mod agents;
mod answers;
mod attach;
mod attention;
mod commands;
mod contracts;
mod db;
mod far;
mod files;
mod flow;
mod git;
mod git_tool;
mod lang;
mod ledger;
mod menu;
mod net;
mod notify;
mod offers;
mod outside;
#[cfg(not(windows))]
mod page;
mod patch;
mod paths;
mod plans;
mod ports;
mod procs;
mod prompt;
mod remote;
mod secret_run;
mod secret_scan;
mod secrets;
mod shell_integration;
mod shells;
mod ssh;
mod talks;
mod term;
#[cfg(feature = "test-bridge")]
mod test_bridge;
mod updates;
mod versions;
mod voice;
mod web_chrome;
mod window;

use std::sync::Arc;

use serde_json::json;
use tauri::{Emitter, Manager};

/// The window shows the app and nothing else: a link that tries to replace it is not followed.
fn is_app_page(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        // Only ever a frame (`page.rs`).
        "page" => cfg!(not(windows)),
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || (cfg!(dev) && url.host_str() == Some("127.0.0.1") && url.port() == Some(1440))
        }
        _ => false,
    }
}

/// Deprecated upstream for having no post-quantum key exchange. The alternative, aws-lc-rs, needs cmake
/// and NASM on every target (docs/DECISIONES.md).
#[allow(deprecated)]
pub(crate) fn install_tls() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// `cf-run`, which is this same program under another name (`secret_run.rs`), or the one that listens (`voice.rs`).
/// Nothing if it was started as itself.
pub fn helper() -> Option<i32> {
    secret_run::is_it().then(secret_run::main).or_else(voice::helper)
}

const RELEASES: &str = "https://github.com/sorodriguezz/ConsoleFlow/releases/latest";

/// Its data do not open: why, and what to do. In the language of the system, because the chosen one is in there.
fn say_it_does_not_open(app: &tauri::App, error: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_opener::OpenerExt;
    let spanish = sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("es"));
    let t = |es: &'static str, en: &'static str| if spanish { es } else { en };
    let newer = error == db::NEWER;
    let told = if newer {
        t(
            "Tus datos son de una versión más nueva de ConsoleFlow, y esta no puede abrirlos. Siguen intactos: instala la última versión y ahí estarán.",
            "Your data are from a newer version of ConsoleFlow, and this one cannot open them. They are untouched: install the latest version and they will be there.",
        )
        .to_string()
    } else {
        let what = t("No se pudieron abrir tus datos.", "Your data could not be opened.");
        format!("{what}\n\n{error}\n\n{}", paths::database().display())
    };
    let dialog = app.dialog().message(told).title("ConsoleFlow").kind(MessageDialogKind::Error);
    if !newer {
        dialog.blocking_show();
    } else if dialog
        .buttons(MessageDialogButtons::OkCancelCustom(t("Descargar", "Download").into(), t("Cerrar", "Close").into()))
        .blocking_show()
    {
        let _ = app.opener().open_url(RELEASES, None::<&str>);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    commands::started();
    install_tls();
    #[cfg(target_os = "macos")]
    web_chrome::repeat_keys();

    let builder = tauri::Builder::default();
    #[cfg(not(windows))]
    let builder = builder.register_uri_scheme_protocol("page", |_, _| page::empty());
    // First: a second launch raises this window instead of opening the same database twice. A
    // disposable profile is meant to run beside the real one, so it does not take part.
    let builder = if paths::profile_dir().is_none() {
        builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            window::bring_up(app);
            outside::open_args(app, argv.into_iter().skip(1), std::path::Path::new(&cwd));
        }))
    } else {
        builder
    };

    let mut context = tauri::generate_context!();
    // Also to open beside the installed one: there is only one of each.
    context.config_mut().identifier = paths::app_id().into();
    let app = builder
        .manage(outside::Waiting::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            attach::clean();
            let db = db::Db::open(&paths::database()).unwrap_or_else(|error| {
                say_it_does_not_open(app, &error);
                std::process::exit(1)
            });
            let english = match db.setting("language").as_ref().and_then(|v| v.as_str()) {
                Some("es") => false,
                Some("auto") => !sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("es")),
                _ => true,
            };
            let attention = Arc::new(attention::Attention::default());
            let handle = app.handle().clone();
            attention.listen(Box::new(move |all, added| {
                let _ = handle.emit("attention", json!({ "all": all, "added": added.map(|n| &n.id) }));
            }));
            let hooks = agents::Hooks::new(attention.clone());
            let handle = app.handle().clone();
            hooks.listen(Box::new(move |status| {
                let _ = handle.emit("agent:status", status);
            }));
            let attachments = Arc::new(attach::Attachments::default());
            app.manage(Arc::new(term::Terminals::default()));
            app.manage(remote::Remote::default());
            app.manage(commands::Fetching::default());
            app.manage(commands::ShownPrompt::default());
            app.manage(updates::Downloaded::default());
            app.manage(voice::Voice::default());
            secrets::install();
            let handle = app.handle().clone();
            app.manage(secrets::Secrets::new(attention.clone(), Box::new(move |work| work(&handle.state::<db::Db>()))));
            app.manage(attention);
            app.manage(hooks);
            app.manage(attachments);
            app.manage(db);
            menu::install(app.handle(), english)?;
            notify::start(app.handle());
            if let Ok(cwd) = std::env::current_dir() {
                outside::open_args(app.handle(), std::env::args().skip(1), &cwd);
            }
            #[cfg(target_os = "macos")]
            window::ask_before_quitting(app.handle());

            let window = tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(is_app_page)
                // A hidden window keeps reading its terminals: a command does not wait to be looked at.
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
            let window = web_chrome::before(window);
            // Windows of the desktop suite run side by side and would share what a page keeps for itself.
            #[cfg(feature = "test-bridge")]
            let window = window.incognito(true);
            // The page draws its own top bar, 44 points tall, with the traffic lights centred on it.
            #[cfg(target_os = "macos")]
            let window = window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
            let window = window.build()?;
            web_chrome::remove(&window);
            #[cfg(feature = "test-bridge")]
            test_bridge::start(app, &window);
            #[cfg(not(feature = "test-bridge"))]
            window.show()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // The page decides: it goes on behind (`window_hide`), or asks and says `app_quit`.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("menu:action", "window.close");
            }
        })
        .on_menu_event(|app, event| {
            menu::chosen(app, event.id().0.as_str());
        })
        .invoke_handler(tauri::generate_handler![
            menu::set_menu_language,
            web_chrome::paste_into_page,
            outside::opened_take,
            outside::dropped_text,
            outside::clipboard_write,
            window::window_hide,
            notify::notify_native,
            commands::boot,
            commands::set_setting,
            commands::app_quit,
            commands::open_external,
            commands::reveal_path,
            commands::diagnostics,
            commands::save_text,
            commands::open_text,
            commands::pick_folder,
            commands::pick_file,
            commands::pick_files,
            flow::flow_match,
            flow::flow_probe,
            remote::remote_devices,
            remote::remote_device_add,
            remote::remote_device_remove,
            remote::remote_addresses,
            remote::remote_start,
            remote::remote_stop,
            remote::remote_renew,
            remote::remote_kick,
            remote::remote_frame,
            commands::term_open,
            commands::term_write,
            commands::term_ack,
            commands::term_resize,
            commands::term_close,
            commands::term_foreground,
            commands::term_wait_for_jobs,
            commands::term_stats,
            commands::term_ports,
            commands::term_folders,
            commands::quote_paths,
            commands::project_for,
            commands::projects,
            commands::update_project,
            commands::forget_project,
            commands::history_add,
            commands::history_suggest,
            commands::history_search,
            commands::history_clear,
            commands::history_forget_outputs,
            commands::hide_secrets,
            commands::run_add,
            commands::runs,
            commands::handoff_add,
            commands::timeline,
            commands::timeline_evidence,
            commands::snippets,
            commands::snippet_save,
            commands::snippet_delete,
            commands::layout_save,
            commands::layout_delete,
            commands::screens_save,
            commands::screens_read,
            commands::prompt_set,
            commands::git_tool_status,
            commands::git_tool_install,
            commands::git_tool_cancel,
            commands::git_tool_remove,
            commands::git_status,
            commands::git_diff,
            commands::git_log,
            commands::git_commit_files,
            commands::git_commit_diff,
            commands::git_undo_commit,
            commands::git_stage,
            commands::git_discard,
            commands::git_commit,
            commands::git_sync,
            commands::git_branches,
            commands::git_switch,
            commands::git_worktrees,
            commands::git_worktree_add,
            commands::git_work,
            commands::git_merge,
            commands::git_worktree_remove,
            commands::resolve_path,
            commands::find_files,
            commands::search_text,
            commands::list_folder,
            commands::file_read,
            commands::file_save,
            commands::file_create,
            commands::file_rename,
            commands::file_remove,
            commands::file_browse,
            commands::attach_path,
            commands::attach_bytes,
            commands::attach_remove,
            commands::attach_read,
            commands::attach_thumbnail,
            commands::attach_docx,
            commands::secrets_list,
            commands::secret_save,
            commands::secret_remove,
            commands::secret_forget,
            commands::notices,
            commands::notice_answer,
            commands::notice_report,
            commands::notice_dismiss,
            commands::notices_seen,
            commands::notices_clear,
            commands::agents_detect,
            commands::ssh_look,
            commands::far_look,
            commands::far_sessions,
            commands::agent_talks,
            commands::agent_answers,
            commands::agent_conversations,
            commands::lang_list,
            commands::lang_find,
            commands::lang_start,
            commands::lang_send,
            commands::lang_stop,
            commands::offers,
            commands::versions_latest,
            updates::update_download,
            updates::update_install,
            commands::plans_read,
            commands::account_sign_in,
            commands::account_give_up,
            commands::account_remove,
            commands::usage_rows,
            commands::usage_forget,
            voice::voice_look,
            voice::voice_start,
            voice::voice_stop,
            voice::voice_settings,
        ])
        .build(context)
        .expect("ConsoleFlow could not start");

    app.run(|app, event| match event {
        tauri::RunEvent::Exit => commands::end_all(app),
        // Its icon in the Dock, or opening it again.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => window::bring_up(app),
        // A folder dropped on it, "Open with" or `open -a ConsoleFlow .`.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            outside::open(app, urls.iter().filter_map(|url| url.to_file_path().ok()).collect());
            window::bring_up(app);
        }
        _ => {}
    });
}
