//! The words the window and this side share about what agents ask for. `src/lib/contracts.ts` mirrors
//! them; `tests/contracts.test.ts` checks that the calls are the same on both sides.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Something an agent wants to do and may not until it is told so.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolRequest {
    pub tool: String,
    /// The exact action: the command line, the file, the address.
    pub action: String,
    pub arguments: Value,
    pub cwd: String,
    pub reason: Option<String>,
    /// For edits: what would change, piece by piece.
    pub diff: Option<Vec<crate::patch::Hunk>>,
    /// Whether it can be allowed for the rest of the session, which only some agents understand.
    pub can_remember: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "decision")]
pub enum Approval {
    Allow,
    AllowSession,
    Deny {
        #[serde(default)]
        message: Option<String>,
    },
}
