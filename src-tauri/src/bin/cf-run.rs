//! `cf-run` for Windows, where the app has no console to write in. Elsewhere it is a link to the app (`secrets.rs`).

fn main() {
    std::process::exit(consoleflow_lib::helper().unwrap_or(125));
}
