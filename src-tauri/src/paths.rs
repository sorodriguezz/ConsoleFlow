//! Where ConsoleFlow keeps its data.
//!
//! `CONSOLEFLOW_DATA_DIR` points an instance at another folder: a disposable profile for tests, or a
//! portable install.

use std::path::PathBuf;

pub const APP_ID: &str = "dev.sorodriguezz.consoleflow";
pub const PROFILE_VAR: &str = "CONSOLEFLOW_DATA_DIR";

pub fn profile_dir() -> Option<PathBuf> {
    std::env::var_os(PROFILE_VAR).filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir() -> PathBuf {
    profile_dir().unwrap_or_else(|| {
        dirs::data_local_dir().or_else(dirs::home_dir).unwrap_or_else(std::env::temp_dir).join(APP_ID)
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
