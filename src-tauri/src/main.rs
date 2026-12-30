// No console window behind the app on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = consoleflow_lib::helper() {
        std::process::exit(code);
    }
    consoleflow_lib::run()
}
