//! Where ConsoleFlow keeps its data.
//!
//! `CONSOLEFLOW_DATA_DIR` points an instance at another folder: a disposable profile for tests, or a
//! portable install. `tauri dev` has a folder of its own: with the one of the installed app it would take its data to a
//! format that one does not know yet, and that one would not open again.

use std::path::PathBuf;

pub const APP_ID: &str = "dev.sorodriguezz.consoleflow";
const DEV_ID: &str = "dev.sorodriguezz.consoleflow.dev";
pub const PROFILE_VAR: &str = "CONSOLEFLOW_DATA_DIR";

/// Who this one is for the system and for its data. Never the second in what is published, which is built without
/// `debug_assertions`.
pub fn app_id() -> &'static str {
    if cfg!(all(dev, debug_assertions)) {
        DEV_ID
    } else {
        APP_ID
    }
}

pub fn profile_dir() -> Option<PathBuf> {
    std::env::var_os(PROFILE_VAR).filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir() -> PathBuf {
    profile_dir().unwrap_or_else(|| {
        dirs::data_local_dir().or_else(dirs::home_dir).unwrap_or_else(std::env::temp_dir).join(app_id())
    })
}

pub fn database() -> PathBuf {
    data_dir().join("consoleflow.db")
}

/// Rewritten from the binary whenever a shell opens: losing it costs nothing.
pub fn shell_scripts() -> PathBuf {
    data_dir().join("shell-integration")
}

/// Pasted pictures and the like. Emptied when the app starts and when it closes.
pub fn temporary() -> PathBuf {
    data_dir().join("tmp")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_being_developed_does_not_touch_the_data_of_the_installed_one() {
        assert_eq!(app_id() == APP_ID, !cfg!(debug_assertions));
        if profile_dir().is_none() {
            assert!(data_dir().ends_with(app_id()));
        }
    }
}
