//! ConsoleFlow's own prompt. The window says how it looks; this side turns that into one small file per
//! shell, which the shell integration reads before every prompt. So a change of colour or of style
//! reaches the terminals that are already open, and nothing of the user's is edited.
//!
//! The files only hold strings made here out of constants and of colours that were checked: a shell
//! executes them. What comes from outside (a folder, a branch) never goes through them: each shell puts
//! it in where it is not expanded again, because a branch may be called `$(anything)`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    /// `stock`: only where the shell still has the one it came with. `always`, `never`.
    pub when: String,
    /// One of `STYLES`.
    pub style: String,
    /// `name`: the folder alone. `short`: with the one above. `full`.
    pub path: String,
    pub two_lines: bool,
    /// Joins the two lines with a corner. Only with two.
    pub frame: bool,
    /// An empty line before each prompt.
    pub gap: bool,
    pub icons: bool,
    /// How many files changed and how far the branch is from its remote, and not only that something did.
    pub count: bool,
    /// A name in `SIGNS`.
    pub sign: String,
    /// For the style that says it with words.
    pub english: bool,
    /// In the order they are drawn.
    pub pieces: Vec<String>,
    pub colors: Colors,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Colors {
    pub pieces: HashMap<String, Paint>,
    pub dim: String,
    /// The mark of what changed.
    pub dirty: String,
    pub sign: String,
    pub failed: String,
    /// Under the text of the style whose colour is only behind the icon.
    pub card: Paint,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Paint {
    pub ground: String,
    pub ink: String,
    /// Without a ground.
    pub plain: String,
}

pub const PIECES: [&str; 8] = ["who", "dir", "git", "env", "jobs", "took", "code", "clock"];
pub const STYLES: [&str; 12] =
    ["ribbon", "round", "fade", "pills", "slant", "pixel", "badge", "underline", "plain", "dots", "brackets", "words"];
const SIGNS: [(&str, &str); 8] = [
    ("chevron", "❯"),
    ("angle", "›"),
    ("arrow", "➜"),
    ("thin", "→"),
    ("double", "»"),
    ("dollar", "$"),
    ("lambda", "λ"),
    ("dot", "●"),
];
const RESET: &str = "\x1b[0m";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shell {
    Zsh,
    Bash,
    Fish,
    Pwsh,
}

/// A stretch that is seen, or an escape sequence that takes no room: shells have to be told which.
enum Bit<'a> {
    Seen(&'a str),
    Code(String),
}
use Bit::{Code, Seen};

fn rgb(hex: &str) -> Option<String> {
    let digits = hex.strip_prefix('#').filter(|d| d.len() == 6 && d.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let part = |at: usize| u8::from_str_radix(&digits[at..at + 2], 16).ok();
    Some(format!("{};{};{}", part(0)?, part(2)?, part(4)?))
}

fn check(prompt: &Prompt) -> Result<(), String> {
    let c = &prompt.colors;
    let paints = c.pieces.values().chain([&c.card]).flat_map(|one| [&one.ground, &one.ink, &one.plain]);
    if [&c.dim, &c.dirty, &c.sign, &c.failed].into_iter().chain(paints).any(|one| rgb(one).is_none()) {
        return Err("that is not a colour".into());
    }
    if !["stock", "always", "never"].contains(&prompt.when.as_str())
        || !["name", "short", "full"].contains(&prompt.path.as_str())
        || !STYLES.contains(&prompt.style.as_str())
        || !SIGNS.iter().any(|(name, _)| *name == prompt.sign)
        || prompt.pieces.iter().any(|one| !PIECES.contains(&one.as_str()))
        || PIECES.iter().any(|one| !c.pieces.contains_key(*one))
    {
        return Err("that is not a prompt".into());
    }
    Ok(())
}

/// The text as one word of that shell.
fn word(shell: Shell, text: &str) -> String {
    match shell {
        Shell::Zsh | Shell::Bash => {
            let mut out = String::from("$'");
            for c in text.chars() {
                match c {
                    '\\' | '\'' => out.extend(['\\', c]),
                    '\x1b' => out.push_str("\\033"),
                    '\n' => out.push_str("\\n"),
                    c => out.push(c),
                }
            }
            out + "'"
        }
        Shell::Fish if text.is_empty() => "''".into(),
        Shell::Fish => text.chars().fold(String::new(), |mut out, c| {
            match c {
                '\x1b' => out.push_str("\\e"),
                '\n' => out.push_str("\\n"),
                c if c.is_alphanumeric() || !c.is_ascii() => out.push(c),
                c => out.extend(['\\', c]),
            }
            out
        }),
        Shell::Pwsh => {
            format!("'{}'.Replace('<ESC>', [string][char]27)", text.replace('\'', "''").replace('\x1b', "<ESC>"))
        }
    }
}

/// How many cells it takes.
fn wide<'a>(bits: impl IntoIterator<Item = &'a Bit<'a>>) -> usize {
    bits.into_iter().map(|bit| if let Seen(text) = bit { text.trim_matches('\n').chars().count() } else { 0 }).sum()
}

fn join(shell: Shell, bits: &[Bit]) -> String {
    let text = bits.iter().fold(String::new(), |out, bit| match (bit, shell) {
        (Seen(text), _) => out + text,
        (Code(code), Shell::Zsh) => out + "%{" + code + "%}",
        (Code(code), Shell::Bash) => out + "\\[" + code + "\\]",
        (Code(code), _) => out + code,
    });
    word(shell, &text)
}

/// What goes before a piece when there are icons; the last three are there always, or a number alone
/// would say nothing.
fn icon(piece: &str, icons: bool) -> &'static str {
    match piece {
        "git" => "\u{e725} ",
        "code" => "✕ ",
        "jobs" => "\u{f013} ",
        "who" if icons => "\u{f007} ",
        "dir" if icons => "\u{f07b} ",
        "env" if icons => "\u{f1b2} ",
        "took" if icons => "\u{f252} ",
        "clock" if icons => "\u{f017} ",
        _ => "",
    }
}

/// `en tienda, rama main, tardó 12 s`.
fn said(piece: &str, english: bool) -> &'static str {
    match (piece, english) {
        ("dir", false) => "en ",
        ("dir", true) => "in ",
        ("git", false) => "rama ",
        ("git", true) => "on ",
        ("env", false) => "con ",
        ("env", true) => "with ",
        ("took", false) => "tardó ",
        ("took", true) => "took ",
        ("code", false) => "falló con ",
        ("code", true) => "failed with ",
        ("jobs", false) => "en segundo plano ",
        ("jobs", true) => "in background ",
        ("clock", false) => "a las ",
        ("clock", true) => "at ",
        _ => "",
    }
}

/// `git`: whether there is one that can be run. `bin`: the folder of the one this app keeps, if it is that.
fn body(shell: Shell, prompt: &Prompt, git: bool, bin: Option<&str>) -> String {
    let c = &prompt.colors;
    let color = |hex: &str| rgb(hex).unwrap_or_default();
    let (fg, bg) = (|hex: &str| format!("\x1b[38;2;{}m", color(hex)), |hex: &str| format!("\x1b[48;2;{}m", color(hex)));
    let reset = || Code(RESET.into());
    let style = prompt.style.as_str();
    // How the styles that are one strip begin, are joined and end.
    let strip = match style {
        "ribbon" => Some(("\u{e0b6}", "\u{e0b0}", "\u{e0b0}")),
        "round" => Some(("\u{e0b6}", "│", "\u{e0b4}")),
        "fade" => Some(("░▒▓", "▓▒░", "▓▒░")),
        _ => None,
    };
    // And the ones that are one shape for each piece.
    let shape = match style {
        "pills" => Some(("\u{e0b6}", "\u{e0b4}")),
        "slant" => Some(("\u{e0ba}", "\u{e0bc}")),
        "pixel" => Some(("▟", "▙")),
        _ => None,
    };
    let mut out = String::new();
    let mut set = |name: &str, value: String| {
        out += &match shell {
            Shell::Zsh | Shell::Bash => format!("__consoleflow_p_{name}={value}\n"),
            Shell::Fish => format!("set -g __consoleflow_p_{name} {value}\n"),
            Shell::Pwsh => format!("$global:__ConsoleFlowP['{name}'] = {value}\n"),
        };
    };
    let plain = |text: &str| word(shell, text);
    let flag = |on: bool| word(shell, if on { "1" } else { "" });
    set("mode", plain(&prompt.when));
    set("full", plain(if prompt.path == "short" { "" } else { &prompt.path }));
    set("git", flag(git));
    set("count", flag(prompt.count));
    set("path", plain(bin.unwrap_or_default()));
    let mut shown: Vec<&str> = vec![];
    for piece in &prompt.pieces {
        if !shown.contains(&piece.as_str()) {
            shown.push(piece);
        }
    }
    set("pieces", plain(&shown.join(" ")));
    set("sep", strip.map_or_else(|| plain(""), |(_, sep, _)| plain(sep)));
    let frame = prompt.frame && prompt.two_lines;
    let mut open = vec![];
    if prompt.gap {
        open.push(Seen("\n"));
    }
    if frame {
        open.extend([Code(fg(&c.dim)), Seen(if style == "dots" { "╭─" } else { "╭─ " }), reset()]);
    }
    set("open", join(shell, &open));
    // What the pieces do not have for themselves: with one line, some of it is to type.
    set(
        "rest",
        plain(&(wide(&open) + if strip.is_some() { 2 } else { 0 } + if prompt.two_lines { 1 } else { 12 }).to_string()),
    );
    for piece in PIECES {
        let Paint { ground, ink, plain: bare } = &c.pieces[piece];
        let icon = icon(piece, prompt.icons);
        // lead: when it goes first · start and end: around the text · from and onto: the two colours of
        // the join with the next one · tail: when it goes last.
        let (lead, start, end, from, onto, tail) = if let Some((first, _, last)) = strip {
            (
                vec![Code(fg(ground)), Seen(first)],
                vec![Code(bg(ground) + &fg(ink)), Seen(" "), Seen(icon)],
                vec![Seen(" ")],
                // One ground for all: what parts them has to be seen over it.
                vec![Code(fg(if style == "round" { &c.dim } else { ground }))],
                vec![Code(bg(ground))],
                vec![Code(RESET.to_string() + &fg(ground)), Seen(last), reset(), Seen(" ")],
            )
        } else if let Some((first, last)) = shape {
            (
                vec![Code(fg(ground)), Seen(first)],
                vec![Code(bg(ground) + &fg(ink)), Seen(icon)],
                vec![Code(RESET.to_string() + &fg(ground)), Seen(last), reset(), Seen(" ")],
                vec![],
                vec![],
                vec![],
            )
        } else if style == "badge" {
            // Its colour is behind the icon only; without one, a strip of it.
            let mut start = vec![Code(bg(ground) + &fg(ink)), Seen(" "), Seen(icon)];
            start.extend([Code(bg(&c.card.ground) + &fg(&c.card.ink)), Seen(" ")]);
            (vec![], start, vec![Seen(" "), reset(), Seen(" ")], vec![], vec![], vec![])
        } else {
            let bold = if piece == "dir" { "\x1b[1m" } else { "" };
            let dim = || Code(RESET.to_string() + &fg(&c.dim));
            let mut start = match style {
                "brackets" => vec![dim(), Seen("[")],
                "dots" => vec![dim(), Seen("─┤ ")],
                "words" => vec![dim(), Seen(said(piece, prompt.english))],
                _ => vec![],
            };
            start.extend([
                Code(format!("{bold}{}{}", if style == "underline" { "\x1b[4m" } else { "" }, fg(bare))),
                // Said with words, its drawing would say it twice.
                Seen(if style == "words" && (!prompt.icons || piece != "code") { "" } else { icon }),
            ]);
            let end = match style {
                "brackets" => vec![dim(), Seen("]"), reset(), Seen(" ")],
                "dots" => vec![dim(), Seen(" ├─"), reset()],
                "underline" => vec![reset(), Seen("  ")],
                _ => vec![reset(), Seen(" ")],
            };
            (vec![], start, end, vec![], vec![], vec![])
        };
        set(&format!("wide_{piece}"), plain(&(wide(lead.iter().chain(&start).chain(&end))).to_string()));
        for (name, bits) in
            [("lead", lead), ("start", start), ("end", end), ("from", from), ("onto", onto), ("tail", tail)]
        {
            set(&format!("{name}_{piece}"), join(shell, &bits));
        }
    }
    set("dirty", join(shell, &[Code(fg(&c.dirty)), Seen(" ●")]));
    let sign = SIGNS.iter().find(|(name, _)| *name == prompt.sign).map_or("❯", |(_, sign)| sign);
    for (name, ink) in [("ok", &c.sign), ("ko", &c.failed)] {
        let mut bits = vec![];
        if prompt.two_lines {
            bits.push(Seen("\n"));
        }
        if frame {
            bits.extend([Code(fg(&c.dim)), Seen("╰─")]);
        }
        // At the end of a strip its own point is already the sign that it is one's turn.
        if prompt.two_lines || strip.is_none() || shown.is_empty() {
            // The line of that style comes to it.
            if style == "dots" && !prompt.two_lines && !shown.is_empty() {
                bits.push(Seen(" "));
            }
            bits.extend([Code(fg(ink)), Seen(sign), Seen(" "), reset()]);
        }
        set(name, join(shell, &bits));
    }
    out
}

fn file(shell: Shell) -> &'static str {
    match shell {
        Shell::Zsh => "prompt.zsh",
        Shell::Bash => "prompt.bash",
        Shell::Fish => "prompt.fish",
        Shell::Pwsh => "prompt.ps1",
    }
}

/// The one of the shell whose program is called like that.
pub fn file_for(stem: &str) -> Option<PathBuf> {
    let shell = match stem {
        "zsh" => Shell::Zsh,
        "bash" => Shell::Bash,
        "fish" => Shell::Fish,
        "pwsh" => Shell::Pwsh,
        _ => return None,
    };
    Some(crate::paths::shell_scripts().join(file(shell)))
}

pub fn write(root: &Path, prompt: &Prompt, git: bool, bin: Option<&Path>) -> Result<(), String> {
    check(prompt)?;
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    for shell in [Shell::Zsh, Shell::Bash, Shell::Fish, Shell::Pwsh] {
        let bin = bin.map(|dir| folder(shell, &dir.to_string_lossy()));
        let text = body(shell, prompt, git, bin.as_deref());
        let path = root.join(file(shell));
        if std::fs::read(&path).is_ok_and(|now| now == text.as_bytes()) {
            continue;
        }
        // Whole or not at all: a shell may be reading it.
        let temporary = root.join(format!("{}.{}", file(shell), uuid::Uuid::new_v4()));
        std::fs::write(&temporary, text).map_err(|e| e.to_string())?;
        if let Err(e) = std::fs::rename(&temporary, &path) {
            let _ = std::fs::remove_file(&temporary);
            return Err(e.to_string());
        }
    }
    Ok(())
}

/// Git Bash calls `C:\x` `/c/x`.
fn folder(shell: Shell, path: &str) -> String {
    let bytes = path.as_bytes();
    if shell == Shell::Bash && bytes.len() > 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return format!("/{}{}", path[..1].to_ascii_lowercase(), path[2..].replace('\\', "/"));
    }
    path.into()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn sample(style: &str) -> Prompt {
        let paint = |ground: &str| Paint { ground: ground.into(), ink: "#ededee".into(), plain: "#99999b".into() };
        let grounds = ["#383839", "#b18cff", "#2c2c2d", "#444445", "#4a4a4b", "#333334", "#ff6b6b", "#505051"];
        Prompt {
            when: "always".into(),
            style: style.into(),
            path: "short".into(),
            two_lines: false,
            frame: false,
            gap: false,
            icons: true,
            count: true,
            sign: "chevron".into(),
            english: false,
            pieces: PIECES.map(String::from).to_vec(),
            colors: Colors {
                pieces: PIECES.iter().zip(grounds).map(|(name, ground)| (name.to_string(), paint(ground))).collect(),
                dim: "#99999b".into(),
                dirty: "#f0c05a".into(),
                sign: "#b18cff".into(),
                failed: "#ff6b6b".into(),
                card: paint("#222223"),
            },
        }
    }

    #[test]
    fn only_checked_colours_and_known_words_get_in() {
        assert!(check(&sample("pills")).is_ok());
        for bad in ["red", "#12345", "#12345g", "#123456'; rm -rf ~", "#ééé"] {
            let mut prompt = sample("pills");
            prompt.colors.sign = bad.into();
            assert!(check(&prompt).is_err(), "{bad}");
            let mut prompt = sample("pills");
            prompt.colors.pieces.get_mut("dir").unwrap().ground = bad.into();
            assert!(check(&prompt).is_err(), "{bad}");
        }
        assert!(check(&Prompt { style: "$(x)".into(), ..sample("pills") }).is_err());
        assert!(check(&Prompt { sign: "$(x)".into(), ..sample("pills") }).is_err());
        assert!(check(&Prompt { path: "$(x)".into(), ..sample("pills") }).is_err());
        assert!(check(&Prompt { pieces: vec!["$(x)".into()], ..sample("pills") }).is_err());
        let mut missing = sample("pills");
        missing.colors.pieces.remove("dir");
        assert!(check(&missing).is_err());
    }

    #[test]
    fn a_path_is_one_word_in_every_shell() {
        let path = "/a b/it's $(x) `y` \\z";
        assert_eq!(word(Shell::Bash, path), "$'/a b/it\\'s $(x) `y` \\\\z'");
        assert_eq!(word(Shell::Fish, path), "\\/a\\ b\\/it\\'s\\ \\$\\(x\\)\\ \\`y\\`\\ \\\\z");
        assert_eq!(word(Shell::Pwsh, path), "'/a b/it''s $(x) `y` \\z'.Replace('<ESC>', [string][char]27)");
        assert_eq!(folder(Shell::Bash, r"C:\Users\Jane Doe\git"), "/c/Users/Jane Doe/git");
        assert_eq!(folder(Shell::Pwsh, r"C:\Users"), r"C:\Users");
    }

    #[test]
    fn the_files_carry_no_raw_control_bytes() {
        for style in STYLES {
            for shell in [Shell::Zsh, Shell::Bash, Shell::Fish, Shell::Pwsh] {
                let prompt = Prompt { two_lines: shell != Shell::Pwsh, frame: true, gap: true, ..sample(style) };
                assert!(!body(shell, &prompt, true, None).bytes().any(|b| b < 0x20 && b != b'\n'), "{style} {shell:?}");
            }
        }
    }

    /// Leaves the files where `PROMPT_OUT` says, to try them in shells this machine does not have.
    #[test]
    #[ignore]
    fn leave_the_files() {
        let out = PathBuf::from(std::env::var_os("PROMPT_OUT").unwrap());
        for style in STYLES {
            write(&out.join(style), &sample(style), true, None).unwrap();
            let framed = Prompt { two_lines: true, frame: true, gap: true, path: "name".into(), ..sample(style) };
            write(&out.join(format!("{style}-2")), &framed, true, None).unwrap();
        }
    }
}
