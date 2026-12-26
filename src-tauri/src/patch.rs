//! What changed between two texts, in pieces.

use serde::{Deserialize, Serialize};
use similar::{ChangeTag, TextDiff};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    pub old_start: usize,
    pub new_start: usize,
    /// ` `, `-` or `+`, then the line.
    pub lines: Vec<String>,
}

/// The pieces, each with three lines around it.
pub fn hunks(old: &str, new: &str) -> Vec<Hunk> {
    let diff = TextDiff::from_lines(old, new);
    diff.grouped_ops(3)
        .iter()
        .map(|group| Hunk {
            old_start: group.first().map_or(0, |op| op.old_range().start) + 1,
            new_start: group.first().map_or(0, |op| op.new_range().start) + 1,
            lines: group
                .iter()
                .flat_map(|op| diff.iter_changes(op))
                .map(|change| {
                    let sign = match change.tag() {
                        ChangeTag::Equal => ' ',
                        ChangeTag::Delete => '-',
                        ChangeTag::Insert => '+',
                    };
                    format!("{sign}{}", change.value().trim_end_matches(['\n', '\r']))
                })
                .collect(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_changed_comes_in_pieces() {
        let old: String = (1..=40).map(|n| format!("line {n}\n")).collect();
        let pieces = hunks(&old, &old.replace("line 3\n", "LINE 3\nextra\n").replace("line 30\n", ""));
        assert_eq!(pieces.len(), 2);
        assert!(pieces[0].lines.contains(&"-line 3".into()) && pieces[0].lines.contains(&"+extra".into()));
    }
}
