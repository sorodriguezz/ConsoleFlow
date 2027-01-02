//! What a phone has on its screen. What comes from a terminal is text and colours: nothing else of it gets out.
use crate::{Modes, Size};
use serde::Deserialize;
use unicode_width::UnicodeWidthChar;

pub const CLEAR: &str = "\x1b[0m\x1b[2J\x1b[H";
/// Its other screen, so that nothing is left behind, and the wheel or the finger said as such.
pub const ENTER: &str = "\x1b[?1049h\x1b[?1000h\x1b[?1006h";
pub const LEAVE: &str = "\x1b[0m\x1b[?1l\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l";

/// A piece of a line and how it looks: the numbers of its colours, as in `CSI … m`.
#[derive(Deserialize, Clone, Debug)]
pub struct Run(pub String, pub String);

#[derive(Deserialize, Clone, Debug, Default)]
pub struct Screen {
    pub lines: Vec<Vec<Run>>,
    /// The cursor, from the first of those lines.
    pub x: usize,
    pub y: usize,
    /// How many lines of the terminal are over the first one, and how far up in the history it is.
    pub top: usize,
    pub up: usize,
    /// What its program asked for: the whole screen, the mouse, a paste that is told apart, and the other arrows.
    pub full: bool,
    pub mouse: bool,
    pub paste: bool,
    pub arrows: bool,
}
impl Screen {
    pub(crate) fn fits(&self) -> bool {
        self.lines.len() <= 1000
            && self.lines.iter().flatten().map(|Run(text, look)| text.len() + look.len()).sum::<usize>() <= 1024 * 1024
    }
    pub(crate) fn modes(&self, (w, _): Size) -> Modes {
        Modes { full: self.full, mouse: self.mouse, arrows: self.arrows, left: self.left(w), top: self.top }
    }
    fn left(&self, w: usize) -> usize {
        (self.x.min(2000) + 1).saturating_sub(w)
    }
}

/// Nothing that moves the cursor, asks the phone something or turns the text around.
pub fn clean(text: &str) -> impl Iterator<Item = char> + '_ {
    text.chars().filter(|c| !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}
fn look(text: &str) -> &str {
    if text.len() <= 64 && text.bytes().all(|b| b.is_ascii_digit() || b == b';') {
        text
    } else {
        ""
    }
}
fn crop(line: &[Run], left: usize, w: usize) -> String {
    let mut out = String::new();
    let mut col = 0;
    let mut on = "";
    'line: for Run(text, style) in line {
        let style = look(style);
        for c in clean(text) {
            let width = c.width().unwrap_or(0);
            if col + width > left + w {
                break 'line;
            }
            if col + width > left || (width == 0 && col > left) {
                if on != style {
                    out.push_str("\x1b[0");
                    if !style.is_empty() {
                        out.push(';');
                        out.push_str(style);
                    }
                    out.push('m');
                    on = style;
                }
                // Half of a wide letter is a blank.
                out.push(if col >= left { c } else { ' ' });
            }
            col += width;
        }
    }
    if !on.is_empty() {
        out.push_str("\x1b[0m");
    }
    out
}

/// To send it only the lines that change: clearing it all each time flickers.
#[derive(Default)]
pub struct Drawn {
    size: Size,
    lines: Vec<String>,
    paste: bool,
    arrows: bool,
    hidden: bool,
}
impl Drawn {
    pub fn render(&mut self, frame: &Screen, size: Size, note: Option<&str>) -> String {
        let (w, h) = size;
        let mut out = String::new();
        if self.size != size {
            out.push_str(CLEAR);
            self.size = size;
            self.lines = vec![String::new(); h];
        }
        for (was, now, mode) in [(&mut self.paste, frame.paste, "2004"), (&mut self.arrows, frame.arrows, "1")] {
            if *was != now {
                out.push_str(&format!("\x1b[?{mode}{}", if now { 'h' } else { 'l' }));
                *was = now;
            }
        }
        let left = frame.left(w);
        for (i, was) in self.lines.iter_mut().enumerate() {
            let now = match note {
                Some(note) if i + 1 == h => crop(&[Run(format!(" {note} "), "7".into())], 0, w),
                _ => frame.lines.get(i).map(|line| crop(line, left, w)).unwrap_or_default(),
            };
            if *was != now {
                out.push_str(&format!("\x1b[{};1H\x1b[2K{now}", i + 1));
                *was = now;
            }
        }
        // Up in the history there is nowhere to write.
        let hidden = frame.up > 0;
        if self.hidden != hidden {
            out.push_str(if hidden { "\x1b[?25l" } else { "\x1b[?25h" });
            self.hidden = hidden;
        }
        out.push_str(&format!("\x1b[{};{}H", frame.y.min(h - 1) + 1, frame.x.min(2000) - left + 1));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plain(lines: &[&str], x: usize, y: usize) -> Screen {
        Screen {
            lines: lines.iter().map(|one| vec![Run((*one).into(), String::new())]).collect(),
            x,
            y,
            ..Default::default()
        }
    }

    #[test]
    fn only_what_changes_is_sent_and_it_follows_the_cursor() {
        let mut drawn = Drawn::default();
        let out = drawn.render(&plain(&["abcde", "12\x1b34\x075"], 4, 1), (3, 2), None);
        assert_eq!(out, format!("{CLEAR}\x1b[1;1H\x1b[2Kcde\x1b[2;1H\x1b[2K345\x1b[2;3H"));
        let out = drawn.render(&plain(&["abcde", "12346"], 4, 1), (3, 2), None);
        assert_eq!(out, "\x1b[2;1H\x1b[2K346\x1b[2;3H");
        // What is no longer there is taken away.
        let out = drawn.render(&plain(&["a"], 1, 0), (3, 2), None);
        assert_eq!(out, "\x1b[1;1H\x1b[2Ka\x1b[2;1H\x1b[2K\x1b[1;2H");
    }

    #[test]
    fn colours_get_out_and_nothing_else_does() {
        let line = [
            Run("ab".into(), "1;38;5;2".into()),
            Run("c".into(), String::new()),
            Run("字d".into(), "31mX\x1b]52;c;eA==".into()),
        ];
        assert_eq!(crop(&line, 0, 80), "\x1b[0;1;38;5;2mab\x1b[0mc字d");
        assert_eq!(crop(&line, 1, 3), "\x1b[0;1;38;5;2mb\x1b[0mc", "a wide letter that does not fit");
        assert_eq!(crop(&line, 4, 3), " d", "half of one");
    }

    #[test]
    fn what_its_program_asked_for_is_asked_of_the_phone_once() {
        let mut drawn = Drawn::default();
        drawn.render(&plain(&["a"], 0, 0), (9, 2), None);
        let frame = Screen { paste: true, arrows: true, up: 3, ..plain(&["a"], 0, 0) };
        let out = drawn.render(&frame, (9, 2), Some("3 arriba"));
        assert_eq!(out, "\x1b[?2004h\x1b[?1h\x1b[2;1H\x1b[2K\x1b[0;7m 3 arriba\x1b[0m\x1b[?25l\x1b[1;1H");
        assert_eq!(drawn.render(&frame, (9, 2), Some("3 arriba")), "\x1b[1;1H");
    }
}
