//! `cf-run`: what an agent, or somebody at a prompt, writes to run a command with a secret it cannot see.
//!
//! It is this same program under another name, and it never has the value: it says what is wanted, ConsoleFlow asks the
//! person, starts the command itself and sends back what it prints with the value covered (`secrets.rs`). Here there is
//! only the keyboard and the screen.

use std::io::{IsTerminal, Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

pub const NAME: &str = "cf-run";
/// Where to ask and with which key: `port:token:language`.
pub const WHERE_VAR: &str = "CONSOLEFLOW_RUN";

/// A kind, a length and that many bytes.
pub fn write_frame(to: &mut impl Write, kind: u8, data: &[u8]) -> std::io::Result<()> {
    let mut frame = Vec::with_capacity(data.len() + 5);
    frame.push(kind);
    frame.extend_from_slice(&(data.len() as u32).to_be_bytes());
    frame.extend_from_slice(data);
    to.write_all(&frame)
}

pub fn read_frame(from: &mut impl Read) -> std::io::Result<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    from.read_exact(&mut head)?;
    let length = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if length > 8 * 1024 * 1024 {
        return Err(std::io::Error::other("too long"));
    }
    let mut data = vec![0u8; length];
    from.read_exact(&mut data)?;
    Ok((head[0], data))
}

#[derive(Debug, PartialEq)]
enum Wanted {
    Help,
    List,
    Run { secrets: Vec<String>, args: Vec<String> },
}

/// `None` when it is not understood. What goes after `--` is the command's, whatever it looks like.
fn read_args(args: &[String]) -> Option<Wanted> {
    let mut secrets = vec![];
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "-h" | "--help" => return Some(Wanted::Help),
            "--list" => return Some(Wanted::List),
            "-s" | "--secret" => secrets.push(rest.next()?.clone()),
            "--" => {
                let args: Vec<String> = rest.cloned().collect();
                return (!args.is_empty() && !secrets.is_empty()).then_some(Wanted::Run { secrets, args });
            }
            other => secrets.push(other.strip_prefix("--secret=")?.to_string()),
        }
    }
    args.is_empty().then_some(Wanted::Help)
}

/// Whether this process was started to be `cf-run`.
pub fn is_it() -> bool {
    std::env::args_os()
        .next()
        .is_some_and(|name| std::path::Path::new(&name).file_stem().is_some_and(|stem| stem == NAME))
}

/// The code it ends with: the command's own, or 125 when it did not get to run.
pub fn main() -> i32 {
    let place = std::env::var(WHERE_VAR).unwrap_or_default();
    let mut parts = place.splitn(3, ':');
    let (port, token) = (parts.next().and_then(|p| p.parse::<u16>().ok()), parts.next().unwrap_or_default());
    let spanish = parts.next().is_some_and(|l| l == "es");
    let t = |es: &'static str, en: &'static str| if spanish { es } else { en };
    let fail = |text: &str| {
        eprintln!("{NAME}: {text}");
        125
    };
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    let help = t(
        "Ejecuta un comando con un secreto guardado en ConsoleFlow, sin mostrar su valor.\n\n\
         \x20 cf-run --secret NOMBRE -- programa argumentos…\n\
         \x20 cf-run --secret NOMBRE -- 'curl -H \"Authorization: Bearer $NOMBRE\" https://…'\n\
         \x20 cf-run --list    los nombres que hay\n\n\
         El programa lo recibe en la variable de entorno NOMBRE. Con comillas simples, quien pone el valor es\n\
         ese comando y no tu shell. La persona tiene que permitirlo en ConsoleFlow, y si el valor aparece en la\n\
         salida se ve como ••••.",
        "Runs a command with a secret kept in ConsoleFlow, without showing its value.\n\n\
         \x20 cf-run --secret NAME -- program arguments…\n\
         \x20 cf-run --secret NAME -- 'curl -H \"Authorization: Bearer $NAME\" https://…'\n\
         \x20 cf-run --list    the names there are\n\n\
         The program gets it in the environment variable NAME. In single quotes, that command puts the value\n\
         in, not your shell. The person has to allow it in ConsoleFlow, and if the value shows up in the\n\
         output it reads ••••.",
    );
    let wanted = match read_args(&args) {
        Some(Wanted::Help) => {
            println!("{help}");
            return 0;
        }
        Some(wanted) => wanted,
        None => {
            eprintln!("{help}");
            return 125;
        }
    };
    let Some(port) = port else {
        return fail(t(
            "solo funciona en una terminal de ConsoleFlow de este equipo.",
            "it only works in a terminal of ConsoleFlow on this computer.",
        ));
    };
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        return fail(t(
            "no se pudo hablar con ConsoleFlow. Si el agente trabaja sin acceso a la red, necesita permiso para salir de ahí.",
            "ConsoleFlow could not be reached. If the agent works without access to the network, it needs permission to go outside.",
        ));
    };
    let _ = stream.set_nodelay(true);
    // A screen of its own only when both ends are one: with a pipe, what is printed has to stay as it is.
    let screen = cfg!(unix) && std::io::stdin().is_terminal() && std::io::stdout().is_terminal();
    let (cols, rows) = window().unwrap_or((80, 24));
    let hello = match &wanted {
        Wanted::List | Wanted::Help => json!({ "token": token, "list": true }),
        Wanted::Run { secrets, args } => json!({
            "token": token, "secrets": secrets, "args": args, "screen": screen, "cols": cols, "rows": rows,
            "cwd": std::env::current_dir().unwrap_or_default().to_string_lossy(),
            "env": std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())).collect::<Vec<_>>(),
        }),
    };
    if write_frame(&mut stream, b'h', hello.to_string().as_bytes()).is_err() {
        return fail(t("ConsoleFlow cortó.", "ConsoleFlow hung up."));
    }
    let Ok(back) = stream.try_clone() else { return 125 };
    let back = Arc::new(Mutex::new(back));
    let mut raw = None;
    loop {
        let Ok((kind, data)) = read_frame(&mut stream) else {
            drop(raw);
            return fail(t("ConsoleFlow se cerró.", "ConsoleFlow was closed."));
        };
        match kind {
            b'w' => eprintln!(
                "{NAME}: {}",
                t("esperando tu permiso en ConsoleFlow…", "waiting for your permission in ConsoleFlow…")
            ),
            b's' => {
                if screen {
                    raw = Raw::on();
                    follow_size(back.clone(), (cols, rows));
                }
                send_input(back.clone());
            }
            b'o' => {
                let mut out = std::io::stdout().lock();
                // Whoever was reading is gone, as in `… | head`: so is this, and with it the command.
                if out.write_all(&data).and_then(|()| out.flush()).is_err() {
                    drop(raw);
                    return 141;
                }
            }
            b'e' => {
                let mut out = std::io::stderr().lock();
                let _ = out.write_all(&data).and_then(|()| out.flush());
            }
            b'x' => {
                drop(raw);
                return serde_json::from_slice::<Value>(&data).ok().and_then(|v| v.as_i64()).unwrap_or(1) as i32;
            }
            b'f' => {
                drop(raw);
                let said: Value = serde_json::from_slice(&data).unwrap_or_default();
                let what = said["what"].as_str().unwrap_or_default();
                return fail(&match said["code"].as_str().unwrap_or_default() {
                    "denied" => t("no se permitió.", "it was not allowed.").to_string(),
                    "expired" => t("la petición caducó.", "the request expired.").to_string(),
                    "unknown" => format!(
                        "{} {what}. {}",
                        t("no hay ningún secreto llamado", "there is no secret called"),
                        t("Míralos con: cf-run --list", "See them with: cf-run --list")
                    ),
                    "missing" => format!("{}: {what}", t("no se encontró el programa", "the program was not found")),
                    "keychain" => format!(
                        "{} {what}",
                        t("el llavero del sistema no lo entregó.", "the keychain of the system did not hand it over.")
                    ),
                    _ => what.to_string(),
                });
            }
            _ => {}
        }
    }
}

fn send_input(to: Arc<Mutex<TcpStream>>) {
    std::thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        loop {
            let read = std::io::stdin().lock().read(&mut buffer).unwrap_or(0);
            let mut to = to.lock().unwrap_or_else(|p| p.into_inner());
            let sent =
                if read == 0 { write_frame(&mut *to, b'z', &[]) } else { write_frame(&mut *to, b'i', &buffer[..read]) };
            if read == 0 || sent.is_err() {
                return;
            }
        }
    });
}

/// Looked at instead of told: a signal for this would be the only one here.
fn follow_size(to: Arc<Mutex<TcpStream>>, mut last: (u16, u16)) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let Some(now) = window().filter(|now| *now != last) else { continue };
        last = now;
        let mut to = to.lock().unwrap_or_else(|p| p.into_inner());
        if write_frame(&mut *to, b'r', json!([now.0, now.1]).to_string().as_bytes()).is_err() {
            return;
        }
    });
}

#[cfg(unix)]
fn window() -> Option<(u16, u16)> {
    // SAFETY: `size` is ours, and it is read only if the call says that it was written.
    unsafe {
        let mut size: libc::winsize = std::mem::zeroed();
        (libc::ioctl(1, libc::TIOCGWINSZ, &mut size) == 0 && size.ws_col > 0).then_some((size.ws_col, size.ws_row))
    }
}
#[cfg(not(unix))]
fn window() -> Option<(u16, u16)> {
    None
}

/// The keyboard as it is, key by key, while the command has the screen. It goes back when this is dropped.
#[cfg(unix)]
struct Raw(libc::termios);
#[cfg(unix)]
impl Raw {
    fn on() -> Option<Self> {
        // SAFETY: as above.
        unsafe {
            let mut was: libc::termios = std::mem::zeroed();
            if libc::tcgetattr(0, &mut was) != 0 {
                return None;
            }
            let mut raw = was;
            libc::cfmakeraw(&mut raw);
            (libc::tcsetattr(0, libc::TCSANOW, &raw) == 0).then_some(Raw(was))
        }
    }
}
#[cfg(unix)]
impl Drop for Raw {
    fn drop(&mut self) {
        // SAFETY: what is put back is what there was.
        unsafe { libc::tcsetattr(0, libc::TCSADRAIN, &self.0) };
    }
}
#[cfg(not(unix))]
struct Raw;
#[cfg(not(unix))]
impl Raw {
    fn on() -> Option<Self> {
        None
    }
}
// So that letting go of it means the same everywhere.
#[cfg(not(unix))]
impl Drop for Raw {
    fn drop(&mut self) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_asked_for() {
        let read =
            |line: &str| read_args(&line.split(' ').filter(|w| !w.is_empty()).map(String::from).collect::<Vec<_>>());
        let run = |secrets: &[&str], args: &[&str]| {
            Some(Wanted::Run {
                secrets: secrets.iter().map(|s| s.to_string()).collect(),
                args: args.iter().map(|s| s.to_string()).collect(),
            })
        };
        assert_eq!(read("--secret A -- npm run x"), run(&["A"], &["npm", "run", "x"]));
        assert_eq!(
            read("-s A --secret=B -- x --secret C -- -h"),
            run(&["A", "B"], &["x", "--secret", "C", "--", "-h"])
        );
        assert_eq!(read("--list"), Some(Wanted::List));
        assert_eq!(read(""), Some(Wanted::Help));
        for bad in ["npm run x", "--secret A", "--secret A --", "-- npm", "--secret A npm"] {
            assert_eq!(read(bad), None, "{bad}");
        }
    }
}
