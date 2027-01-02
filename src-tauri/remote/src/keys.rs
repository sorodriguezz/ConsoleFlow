//! What a phone types: what is for the terminal, what goes through its history, and the way back to the menu.

#[derive(Default, Clone, Copy)]
pub struct Modes {
    /// A program with the whole screen: there is no history.
    pub full: bool,
    pub mouse: bool,
    pub arrows: bool,
    /// Where what the phone sees begins.
    pub left: usize,
    pub top: usize,
}

#[derive(Debug, PartialEq)]
pub enum Act {
    Menu,
    /// Up is more than nothing.
    Scroll(i32),
    Send(Vec<u8>),
}

const MENU: u8 = 29;
const PASTE: &[u8] = b"\x1b[200~";
const PASTED: &[u8] = b"\x1b[201~";
const NOTCH: i32 = 3;

#[derive(Default)]
pub struct Keys {
    /// The beginning of something that arrived in two pieces.
    held: Vec<u8>,
    /// In the middle of a paste, where everything is text.
    pasting: bool,
}
impl Keys {
    pub fn read(&mut self, data: &[u8], modes: &Modes, rows: usize) -> Vec<Act> {
        let mut all = std::mem::take(&mut self.held);
        all.extend_from_slice(data);
        let mut acts = Vec::new();
        let mut text = Vec::new();
        let mut rest = &all[..];
        while let Some(&first) = rest.first() {
            if self.pasting {
                let Some(at) = rest.windows(PASTED.len()).position(|one| one == PASTED) else {
                    // Its end may be half here.
                    let half = (1..PASTED.len()).rev().find(|&n| rest.ends_with(&PASTED[..n])).unwrap_or(0);
                    let (now, later) = rest.split_at(rest.len() - half);
                    text.extend_from_slice(now);
                    self.held = later.to_vec();
                    break;
                };
                self.pasting = false;
                text.extend_from_slice(&rest[..at + PASTED.len()]);
                rest = &rest[at + PASTED.len()..];
                continue;
            }
            if first == MENU {
                flush(&mut text, &mut acts);
                acts.push(Act::Menu);
                return acts;
            }
            if rest.starts_with(PASTE) {
                self.pasting = true;
                text.extend_from_slice(PASTE);
                rest = &rest[PASTE.len()..];
                continue;
            }
            if rest == b"\x1b[" {
                self.held = rest.to_vec();
                break;
            }
            if rest.starts_with(b"\x1b[<") {
                let Some(end) = rest.iter().position(|b| matches!(b, b'M' | b'm')) else {
                    // The rest of it is on its way. If it is not that, it is nothing.
                    if rest.len() < 32 {
                        self.held = rest.to_vec();
                    }
                    break;
                };
                if let Some(act) = mouse(&rest[3..end], rest[end], modes) {
                    flush(&mut text, &mut acts);
                    acts.push(act);
                }
                rest = &rest[end + 1..];
                continue;
            }
            let page = [(&b"\x1b[5~"[..], 1), (b"\x1b[6~", -1), (b"\x1b[5;2~", 1), (b"\x1b[6;2~", -1)];
            if let Some((key, by)) = page.iter().find(|(key, _)| !modes.full && rest.starts_with(key)) {
                flush(&mut text, &mut acts);
                acts.push(Act::Scroll(by * (rows.saturating_sub(2).max(1) as i32)));
                rest = &rest[key.len()..];
                continue;
            }
            text.push(first);
            rest = &rest[1..];
        }
        flush(&mut text, &mut acts);
        acts
    }
}
fn flush(text: &mut Vec<u8>, acts: &mut Vec<Act>) {
    if !text.is_empty() {
        acts.push(Act::Send(std::mem::take(text)));
    }
}

/// The wheel, or a finger that the phone says as one: through the history, or to the program that has the whole screen.
fn mouse(what: &[u8], end: u8, modes: &Modes) -> Option<Act> {
    let numbers: Vec<usize> =
        std::str::from_utf8(what).ok()?.split(';').map(str::parse).collect::<Result<_, _>>().ok()?;
    let [button, x, y] = numbers[..] else { return None };
    let wheel = match button & !(4 | 8 | 16) {
        64 => Some(1),
        65 => Some(-1),
        _ => None,
    };
    if let Some(by) = wheel.filter(|_| !modes.full) {
        return Some(Act::Scroll(by * NOTCH));
    }
    if modes.mouse {
        let (x, y) = (x.min(2000) + modes.left, y.min(2000) + modes.top);
        return Some(Act::Send(format!("\x1b[<{button};{x};{y}{}", end as char).into_bytes()));
    }
    let arrow = match (wheel?, modes.arrows) {
        (1, false) => "\x1b[A",
        (1, true) => "\x1bOA",
        (_, false) => "\x1b[B",
        (_, true) => "\x1bOB",
    };
    Some(Act::Send(arrow.repeat(NOTCH as usize).into_bytes()))
}

/// For an agent: text, Enter, Tab, Escape and the arrows. What interrupts, ends or suspends a program is left out.
pub fn answer(data: &[u8]) -> Vec<u8> {
    data.iter().copied().filter(|b| !b.is_ascii_control() || matches!(b, 8 | 9 | 10 | 13 | 27 | 127)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn send(text: &str) -> Act {
        Act::Send(text.into())
    }

    #[test]
    fn the_history_the_menu_and_the_rest() {
        let (mut keys, modes) = (Keys::default(), Modes::default());
        assert_eq!(keys.read("año\r".as_bytes(), &modes, 24), [send("año\r")]);
        assert_eq!(
            keys.read(b"a\x1b[5~b\x1b[6;2~", &modes, 24),
            [send("a"), Act::Scroll(22), send("b"), Act::Scroll(-22)]
        );
        assert_eq!(keys.read(b"\x1b[<64;3;4M\x1b[<0;3;4M", &modes, 24), [Act::Scroll(3)], "a press is for nobody");
        assert_eq!(keys.read(b"\x1b[<65;", &modes, 24), []);
        assert_eq!(keys.read(b"3;4Mx", &modes, 24), [Act::Scroll(-3), send("x")]);
        assert_eq!(keys.read(b"a\x1db", &modes, 24), [send("a"), Act::Menu]);
        assert_eq!(keys.read(b"\x1b", &modes, 24), [send("\x1b")]);
    }

    #[test]
    fn what_is_pasted_is_only_text() {
        let (mut keys, modes) = (Keys::default(), Modes::default());
        assert_eq!(keys.read(b"\x1b[200~a\x1d", &modes, 24), [send("\x1b[200~a\x1d")]);
        assert_eq!(keys.read(b"\x1b[5~\x1b[201~\x1d", &modes, 24), [send("\x1b[5~\x1b[201~"), Act::Menu]);
        // Its end in two pieces.
        assert_eq!(keys.read(b"\x1b[200~b\x1b[20", &modes, 24), [send("\x1b[200~b")]);
        assert_eq!(keys.read(b"1~\x1d", &modes, 24), [send("\x1b[201~"), Act::Menu]);
    }

    #[test]
    fn a_program_with_the_whole_screen_gets_the_wheel() {
        let mut keys = Keys::default();
        let full = Modes { full: true, left: 10, top: 5, ..Default::default() };
        assert_eq!(keys.read(b"\x1b[<64;3;4M\x1b[5~", &full, 24), [send("\x1b[A\x1b[A\x1b[A"), send("\x1b[5~")]);
        let mouse = Modes { mouse: true, ..full };
        assert_eq!(keys.read(b"\x1b[<65;3;4M", &mouse, 24), [send("\x1b[<65;13;9M")]);
    }

    #[test]
    fn answering_is_not_interrupting() {
        assert_eq!(answer("sí\x03\x04\x1a\x1c\r\x1b[A\t".as_bytes()), "sí\r\x1b[A\t".as_bytes());
    }
}
