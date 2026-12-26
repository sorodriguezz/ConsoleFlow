//! The application menu. Every item of ours is an id the window acts on (`menu:action`), so a menu entry
//! and a shortcut run the same code. No accelerators here: the page owns the keyboard, and a menu's
//! would swallow keys that belong to the program in the terminal.

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Wry};

fn build(app: &AppHandle, english: bool) -> tauri::Result<Menu<Wry>> {
    let t = |es: &str, en: &str| if english { en.to_string() } else { es.to_string() };
    let item = |id: &str, es: &str, en: &str| MenuItemBuilder::with_id(id, t(es, en)).build(app);

    let mut menu = MenuBuilder::new(app);
    if cfg!(target_os = "macos") {
        menu = menu.item(
            &SubmenuBuilder::new(app, "ConsoleFlow")
                .item(&item("app.about", "Acerca de ConsoleFlow", "About ConsoleFlow")?)
                .separator()
                .item(&item("app.settings", "Ajustes…", "Settings…")?)
                .separator()
                .hide()
                .hide_others()
                .separator()
                // Not the system's: closing with work running is asked first.
                .item(&item("app.quit", "Salir de ConsoleFlow", "Quit ConsoleFlow")?)
                .build()?,
        );
    }
    let mut shell = SubmenuBuilder::new(app, t("Terminal", "Terminal"))
        .item(&item("tab.new", "Nueva pestaña", "New tab")?)
        .item(&item("pane.splitRight", "Dividir a la derecha", "Split right")?)
        .item(&item("pane.splitDown", "Dividir hacia abajo", "Split down")?)
        .separator()
        .item(&item("project.open", "Abrir una carpeta…", "Open a folder…")?)
        .item(&item("file.attach", "Adjuntar un archivo…", "Attach a file…")?)
        .separator()
        .item(&item("pane.close", "Cerrar el panel", "Close pane")?);
    if !cfg!(target_os = "macos") {
        shell = shell
            .separator()
            .item(&item("app.settings", "Ajustes…", "Settings…")?)
            .separator()
            .item(&item("app.quit", "Salir", "Quit")?);
    }
    let edit = SubmenuBuilder::new(app, t("Edición", "Edit"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item("terminal.find", "Buscar…", "Find…")?)
        .build()?;
    let view = SubmenuBuilder::new(app, t("Ver", "View"))
        .item(&item("app.palette", "Paleta de comandos", "Command palette")?)
        .separator()
        .item(&item("view.sidebar", "Panel lateral", "Sidebar")?)
        .item(&item("view.inspector", "Inspector", "Inspector")?)
        .item(&item("view.focus", "Modo enfoque", "Focus mode")?)
        .item(&item("attention.next", "Ir a la siguiente solicitud", "Go to the next request")?)
        .separator()
        .fullscreen()
        .build()?;
    menu = menu.items(&[&shell.build()?, &edit, &view]);
    if !cfg!(target_os = "macos") {
        menu = menu.item(
            &SubmenuBuilder::new(app, t("Ayuda", "Help"))
                .item(&item("app.about", "Acerca de ConsoleFlow", "About ConsoleFlow")?)
                .build()?,
        );
    }
    menu.build()
}

/// One of ours was chosen, here or in the icon beside the clock.
pub fn chosen(app: &AppHandle, action: &str) {
    // Leaving may ask something, and nobody answers a window that is not seen.
    if matches!(action, "window.open" | "app.quit") {
        crate::window::bring_up(app);
    }
    let _ = app.emit("menu:action", action);
}

/// `Alt` and the arrows belong to the shell: off macOS there is no menu bar to steal them, and the same
/// actions are in the palette.
pub fn install(app: &AppHandle, english: bool) -> tauri::Result<()> {
    if cfg!(target_os = "macos") {
        app.set_menu(build(app, english)?)?;
    }
    #[cfg(windows)]
    crate::window::tray::install(app, english)?;
    Ok(())
}

#[tauri::command]
pub fn set_menu_language(app: AppHandle, language: String) -> Result<(), String> {
    install(&app, language != "es").map_err(|e| e.to_string())
}
