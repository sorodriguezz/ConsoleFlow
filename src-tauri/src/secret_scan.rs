//! Signs of a credential: in a file's name, and in text that is about to leave or be kept. It lowers the
//! risk and does not remove it: what is sent is always shown first.

use std::path::Path;
use std::sync::OnceLock;

use regex::Regex;

fn patterns() -> &'static [Regex] {
    static ALL: OnceLock<Vec<Regex>> = OnceLock::new();
    ALL.get_or_init(|| {
        [
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\z)",
            r"\b(?:sk|pk|rk)[-_](?:ant-|proj-|live[-_]|test[-_])?[A-Za-z0-9_\-]{16,}",
            r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_\-]{16,})",
            r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",
            r"\bAIza[A-Za-z0-9_\-]{30,}",
            r"\bxox[abprs]-[A-Za-z0-9\-]{10,}",
            r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}",
            r"(?i)\bbearer\s+[A-Za-z0-9._~+/\-]{16,}=*",
            r"(?i)[a-z][a-z0-9+.\-]*://[^\s/:@]+:[^\s/@]+@",
            r#"(?i)(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|contraseña|clave)["']?\s*[=:]\s*["']?[^\s"',;]{6,}"#,
            r"(?i)--?(?:password|passwd|token|secret|api-key)[ =]\S{4,}",
        ]
        .iter()
        .map(|p| Regex::new(p).expect("a fixed pattern"))
        .collect()
    })
}

/// Where the signs are, without overlaps.
pub fn find(text: &str) -> Vec<(usize, usize)> {
    let mut found: Vec<(usize, usize)> =
        patterns().iter().flat_map(|p| p.find_iter(text).map(|m| (m.start(), m.end()))).collect();
    found.sort_unstable();
    let mut merged: Vec<(usize, usize)> = vec![];
    for (start, end) in found {
        match merged.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    merged
}

pub fn hide(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (start, end) in find(text) {
        out.push_str(&text[at..start]);
        out.push_str("[•••]");
        at = end;
    }
    out.push_str(&text[at..]);
    out
}

/// The text of a terminal as it is drawn again: each run with its style (the numbers of an SGR sequence), and what
/// looks like a credential hidden even when its colours, or the edge of the screen, broke it in pieces. A run without
/// a style is one of those edges: it is drawn, and it is not part of the text.
pub fn hide_drawn(runs: &[(Option<String>, String)]) -> String {
    let whole: String = runs.iter().filter(|(style, _)| style.is_some()).map(|(_, text)| text.as_str()).collect();
    let found = find(&whole);
    let mut hidden = found.iter().peekable();
    let mut out = String::with_capacity(whole.len() + runs.len() * 8);
    let (mut at, mut now) = (0, "");
    for (style, text) in runs {
        let Some(style) = style else {
            // Inside of what is hidden there is no edge to keep.
            if hidden.peek().is_none_or(|(start, _)| at <= *start) {
                out.push_str(text);
            }
            continue;
        };
        if style != now {
            out.push_str("\x1b[0");
            if !style.is_empty() {
                out.push(';');
                out.push_str(style);
            }
            out.push('m');
            now = style;
        }
        let end = at + text.len();
        let mut from = at;
        while let Some((start, stop)) = hidden.peek().filter(|(start, _)| *start < end) {
            if *start >= at {
                out.push_str(&whole[from..*start]);
                out.push_str("[•••]");
            }
            from = (*stop).min(end);
            if *stop > end {
                break;
            }
            hidden.next();
        }
        out.push_str(&whole[from..end]);
        at = end;
    }
    if !now.is_empty() {
        out.push_str("\x1b[0m");
    }
    out
}

/// A file that usually holds credentials.
pub fn is_secret_file(path: &Path) -> bool {
    let parts: Vec<String> = path.iter().map(|p| p.to_string_lossy().to_lowercase()).collect();
    let Some(name) = parts.last() else { return false };
    let template = [".example", ".sample", ".template", ".dist"].iter().any(|end| name.ends_with(end));
    parts.iter().any(|p| matches!(p.as_str(), ".ssh" | ".aws" | ".gnupg" | ".kube" | ".azure"))
        || (name == ".env" || name.starts_with(".env.") || name.ends_with(".env")) && !template
        || [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks", ".kdbx", ".ppk"].iter().any(|end| name.ends_with(end))
        || [
            "id_rsa",
            "id_dsa",
            "id_ecdsa",
            "id_ed25519",
            ".netrc",
            ".npmrc",
            ".pypirc",
            ".git-credentials",
            "credentials",
            "credentials.json",
            "secrets.json",
            ".htpasswd",
        ]
        .contains(&name.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_in_pieces_is_hidden_and_the_colours_stay() {
        let run = |style: &str, text: &str| (Some(style.to_string()), text.to_string());
        let edge = || (None, "\r\n".to_string());
        let shown = hide_drawn(&[
            run("", "ñ $ "),
            run("32", "export"),
            run("", " A=sk-ant-api03-zY9xW8v"),
            edge(),
            run("1;33", "U7tzY9xW8vU7t"),
            run("", "\r\nend"),
        ]);
        assert_eq!(shown, "ñ $ \x1b[0;32mexport\x1b[0m A=[•••]\x1b[0;1;33m\x1b[0m\r\nend");
        assert_eq!(hide_drawn(&[run("", "a"), edge(), run("31", "b")]), "a\r\n\x1b[0;31mb\x1b[0m");
        assert_eq!(hide_drawn(&[]), "");
    }

    #[test]
    fn signs_are_hidden_and_the_rest_is_left() {
        for secret in [
            "export OPENAI_API_KEY=sk-proj-abcdefghijklmnop123456",
            "curl -H 'Authorization: Bearer abcdefghijklmnop1234'",
            "psql postgres://ana:hunter2@db/x",
            "mysql --password hunter22",
            "AKIAABCDEFGHIJKLMNOP",
            "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
            "contraseña: ñandú123",
        ] {
            assert!(!find(secret).is_empty(), "{secret}");
        }
        assert_eq!(hide("a token=abcdef123 b"), "a [•••] b");
        for plain in ["git status", "cargo test -- --nocapture", "echo 'el token expira'", "sk-learn", "https://a.b/c"]
        {
            assert_eq!(hide(plain), plain);
        }
    }

    #[test]
    fn secret_files_by_name() {
        for name in [".env", "a/.env.local", "prod.env", "~/.ssh/config", "k.pem", "id_ed25519", ".aws/x"] {
            assert!(is_secret_file(Path::new(name)), "{name}");
        }
        for name in [".env.example", "env.ts", "keys.md", "src/token.rs"] {
            assert!(!is_secret_file(Path::new(name)), "{name}");
        }
    }
}
