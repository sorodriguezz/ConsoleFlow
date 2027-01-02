//! The `ssh` of this computer against the server, on loopback, with disposable keys and a made up desktop.
use consoleflow_remote::*;
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    time::Duration,
};
use tokio_util::sync::CancellationToken;

const WAIT: Duration = Duration::from_secs(15);

#[test]
fn restricted_binds() {
    for ip in ["0.0.0.0", "8.8.8.8", "100.128.0.1", "224.0.0.1"] {
        assert!(address(ip.parse().unwrap(), 2222).is_err());
    }
    for ip in ["127.0.0.1", "10.6.0.1", "192.168.1.10", "100.100.5.1"] {
        assert!(address(ip.parse().unwrap(), 2222).is_ok());
    }
    assert!(address(Ipv4Addr::LOCALHOST, 22).is_err());
}

struct Dir(PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn ssh(dir: &Path, port: u16, key: &str) -> Command {
    let mut cmd = Command::new("ssh");
    cmd.current_dir(dir).env("TERM", "xterm-256color").args(["-F", "none", "-i", key, "-p", &port.to_string(), "-tt"]);
    for option in [
        "UserKnownHostsFile=known",
        "StrictHostKeyChecking=yes",
        "IdentitiesOnly=yes",
        "BatchMode=yes",
        "ConnectTimeout=8",
        "IdentityAgent=none",
    ] {
        cmd.args(["-o", option]);
    }
    cmd.arg("consoleflow@127.0.0.1");
    // A console of its own: the `ssh` of Windows sets it up before it asks for a terminal, and several at once in the same
    // one leave some waiting for ever.
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    cmd
}
struct Phone {
    child: Child,
    stdin: ChildStdin,
    seen: mpsc::Receiver<u8>,
    /// What `ssh` says of itself, to know why when it does not get there.
    log: PathBuf,
}
impl Phone {
    fn connect(dir: &Path, port: u16, key: &str) -> Self {
        let log = dir.join(format!("{:08x}.log", rand::random::<u32>()));
        let mut cmd = ssh(dir, port, key);
        cmd.arg("-v").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(std::fs::File::create(&log).unwrap());
        let mut child = cmd.spawn().unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, seen) = mpsc::channel();
        std::thread::spawn(move || {
            for c in std::io::BufReader::new(stdout).bytes().map_while(Result::ok) {
                if tx.send(c).is_err() {
                    break;
                }
            }
        });
        let phone = Self { child, stdin, seen, log };
        phone.until("Enter > ");
        phone
    }
    fn until(&self, text: &str) -> String {
        let mut received = Vec::new();
        while !received.ends_with(text.as_bytes()) {
            let next = self.seen.recv_timeout(WAIT);
            received.push(next.unwrap_or_else(|why| {
                let log = std::fs::read(&self.log).unwrap_or_default();
                let (saw, log) = (String::from_utf8_lossy(&received), String::from_utf8_lossy(&log));
                panic!("Expected {text:?}, saw {saw:?} ({why}). ssh said:\n{log}")
            }));
        }
        String::from_utf8_lossy(&received).into_owned()
    }
    fn say(&mut self, text: &str) {
        self.stdin.write_all(text.as_bytes()).unwrap();
        self.stdin.flush().unwrap();
    }
}
impl Drop for Phone {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Desk {
    dir: Dir,
    port: u16,
    server: Server,
    events: mpsc::Receiver<Event>,
    typed: mpsc::Receiver<(usize, Vec<u8>)>,
    closed: CancellationToken,
}
impl Desk {
    async fn open(until: u64) -> Self {
        let dir = Dir(std::env::temp_dir().join(format!("cf-ssh-{:032x}", rand::random::<u128>())));
        std::fs::create_dir(&dir.0).unwrap();
        for name in ["phone", "tablet", "other"] {
            let mut cmd = Command::new("ssh-keygen");
            cmd.current_dir(&dir.0).args(["-q", "-t", "ed25519", "-N", "", "-f", name]);
            assert!(cmd.status().unwrap().success());
        }
        let device = |name: &str| Device {
            name: name.into(),
            key: phone_key(&std::fs::read_to_string(dir.0.join(format!("{name}.pub"))).unwrap()).unwrap(),
        };
        let host = new_key().unwrap();
        let host = PrivateKey::from_bytes(&host.to_bytes().unwrap()).unwrap();
        // Below the ones that the system hands out. Listening on it to see if it is free is no good: on macOS an `ssh` that
        // another test starts at that moment can be born with that socket, and keep it.
        let port = std::iter::repeat_with(|| rand::random_range(20_000..32_000))
            .find(|port| TcpStream::connect(("127.0.0.1", *port)).is_err())
            .unwrap();
        let known = format!("[127.0.0.1]:{port} {}\n", host.public_key().to_openssh().unwrap());
        std::fs::write(dir.0.join("known"), known).unwrap();
        let (report, events) = mpsc::channel();
        let (keys, typed) = mpsc::channel();
        let closed = CancellationToken::new();
        let shares = [Access::Read, Access::Control, Access::Answer].into_iter().enumerate().map(|(i, access)| {
            let keys = keys.clone();
            Share {
                choice: Choice { id: i.to_string(), label: format!("Pane {i}"), access },
                closed: closed.clone(),
                input: Box::new(move |v| keys.send((i, v.to_vec())).is_ok()),
            }
        });
        let word = |text: &str| text.to_string();
        let words = Words {
            read: word("read only"),
            answer: word("answer"),
            control: word("control"),
            closed: word("closed"),
            keys: word("Ctrl+] menu   q quit"),
            choose: word("Select + Enter"),
            connecting: word("Connecting…"),
            writing: word("Writing:"),
            free: word("Nobody writes."),
            full: word("No room."),
            expired: word("Control ended."),
            above: word("up"),
        };
        let server = Server::start(
            address(Ipv4Addr::LOCALHOST, port).unwrap(),
            host,
            vec![device("phone"), device("tablet")],
            shares.collect(),
            until,
            words,
            Box::new(move |v| drop(report.send(v))),
        );
        Self { server: server.await.unwrap(), dir, port, events, typed, closed }
    }
    fn phone(&self, key: &str) -> Phone {
        let phone = Phone::connect(&self.dir.0, self.port, key);
        assert!(matches!(self.event(), Event::In { device, .. } if device == key));
        phone
    }
    fn event(&self) -> Event {
        self.events.recv_timeout(WAIT).unwrap()
    }
    /// The phone goes into that terminal, and sees this.
    fn look(&self, phone: &mut Phone, nth: usize, text: &str) -> String {
        phone.say(&format!("{nth}\r"));
        let Event::Look { ticket, id, rows, .. } = self.event() else { panic!("not looking") };
        assert_eq!((id, rows > 1), ((nth - 1).to_string(), true));
        self.server.frame("stale", screen("somebody else's"));
        self.server.frame(&ticket, screen(text));
        let seen = phone.until(text);
        assert!(!seen.contains("somebody"));
        ticket
    }
    fn leave(&self, phone: &mut Phone) {
        phone.say("\x1d");
        assert!(matches!(self.event(), Event::Leave { .. }));
        phone.until("Enter > ");
    }
    fn typed(&self) -> (usize, String) {
        let (at, data) = self.typed.recv_timeout(WAIT).unwrap();
        (at, String::from_utf8(data).unwrap())
    }
    fn nothing_typed(&self) {
        assert!(self.typed.recv_timeout(Duration::from_millis(300)).is_err());
    }
}
fn screen(text: &str) -> Screen {
    Screen { lines: vec![vec![Run(text.into(), "31".into())]], ..Default::default() }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn each_phone_sees_what_it_chose_and_types_where_it_may() {
    let desk = Desk::open(0).await;
    let wrong = ssh(&desk.dir.0, desk.port, "other").output().unwrap();
    assert!(String::from_utf8_lossy(&wrong.stderr).contains("Permission denied"), "{:?}", wrong);
    let exec = ssh(&desk.dir.0, desk.port, "phone").arg("echo forbidden").output().unwrap();
    assert!(!exec.status.success() && exec.stdout.is_empty());

    let mut phone = desk.phone("phone");
    desk.look(&mut phone, 1, "only to read");
    phone.say("hello\r");
    phone.until("read only");
    desk.nothing_typed();
    phone.say("\x1d");
    assert!(matches!(desk.event(), Event::Leave { .. }));
    phone.until("Enter > ");

    // For an agent: text, and nothing that ends it.
    let ticket = desk.look(&mut phone, 3, "an agent");
    phone.say("yes\x03\x04\r");
    assert_eq!(desk.typed(), (2, "yes\r".into()));
    phone.say("\x1b[5~");
    let Event::Scroll { ticket: of, by: Some(by) } = desk.event() else { panic!("not up") };
    assert!(of == ticket && by > 0);
    // Typing goes back to the end.
    desk.server.frame(&ticket, Screen { up: 7, ..screen("the past") });
    phone.until("↑ 7 up");
    phone.say("x");
    assert_eq!(desk.event(), Event::Scroll { ticket, by: None });
    assert_eq!(desk.typed(), (2, "x".into()));
    phone.say("\x1d");
    assert!(matches!(desk.event(), Event::Leave { .. }));
    phone.until("Enter > ");

    // Two at once in the same one: the first writes, and the other sees it until it goes.
    desk.look(&mut phone, 2, "shared");
    let mut tablet = desk.phone("tablet");
    desk.look(&mut tablet, 2, "shared too");
    tablet.say("no");
    tablet.until("Writing: phone");
    desk.nothing_typed();
    phone.say("si\x03");
    assert_eq!(desk.typed(), (1, "si\x03".into()));
    drop(phone);
    assert!(matches!(desk.event(), Event::Leave { .. }));
    assert!(matches!(desk.event(), Event::Out { .. }));
    // What it had half typed does not go in by itself: it has to come in again.
    tablet.say("now");
    tablet.until("Nobody writes.");
    desk.nothing_typed();
    desk.leave(&mut tablet);
    desk.look(&mut tablet, 2, "its turn");
    tablet.say("now");
    assert_eq!(desk.typed(), (1, "now".into()));

    desk.closed.cancel();
    tablet.until("[closed]");
    let port = desk.port;
    desk.server.stop().await;
    assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn control_ends_by_itself_and_a_phone_that_is_sent_away_does_not_come_back() {
    let desk = Desk::open(1).await;
    let mut phone = desk.phone("phone");
    desk.look(&mut phone, 2, "still seen");
    phone.say("late");
    phone.until("Control ended.");
    desk.nothing_typed();
    desk.server.renew(0);
    phone.say("again");
    assert_eq!(desk.typed(), (1, "again".into()));

    let mut tablet = desk.phone("tablet");
    desk.server.kick("phone");
    assert!(matches!(desk.event(), Event::Leave { .. }));
    assert!(matches!(desk.event(), Event::Out { .. }));
    assert!(!phone.child.wait().unwrap().success());
    let back = ssh(&desk.dir.0, desk.port, "phone").output().unwrap();
    assert!(String::from_utf8_lossy(&back.stderr).contains("Permission denied"), "{:?}", back);

    // Taken from the list while it is in: out too.
    desk.server.devices(Vec::new());
    assert!(matches!(desk.event(), Event::Out { .. }));
    assert!(!tablet.child.wait().unwrap().success());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn the_exchange_of_keys_is_post_quantum_and_the_usual_one_still_works() {
    let desk = Desk::open(0).await;
    let known = Command::new("ssh").args(["-Q", "kex"]).output().unwrap();
    let agreed = |more: &[&str]| {
        let mut cmd = ssh(&desk.dir.0, desk.port, "phone");
        cmd.arg("-vv").args(more).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        // It leaves as somebody would: the one of Windows stays when there is nothing to read from.
        let mut typing = child.stdin.take().unwrap();
        typing.write_all(b"q").unwrap();
        let out = child.wait_with_output().unwrap();
        drop(typing);
        let said = String::from_utf8_lossy(&out.stderr).into_owned();
        assert!(said.contains("Authenticated to"), "{said}");
        let line = said.lines().find(|one| one.contains("kex: algorithm:")).unwrap().to_string();
        (line, said)
    };
    if String::from_utf8_lossy(&known.stdout).contains("mlkem768x25519-sha256") {
        let (line, said) = agreed(&[]);
        assert!(line.contains("mlkem768x25519-sha256"), "{line}");
        assert!(!said.contains("not using a post-quantum"), "{said}");
    }
    // What a client that knows nothing of that asks for.
    assert!(agreed(&["-o", "KexAlgorithms=curve25519-sha256"]).0.contains("curve25519-sha256"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn of_two_that_go_in_at_once_only_one_writes() {
    let desk = Desk::open(0).await;
    let (mut a, mut b) = (desk.phone("phone"), desk.phone("tablet"));
    for _ in 0..8 {
        a.say("2\r");
        b.say("2\r");
        for _ in 0..2 {
            let Event::Look { ticket, .. } = desk.event() else { panic!("not looking") };
            desk.server.frame(&ticket, screen("both here"));
        }
        a.until("both here");
        b.until("both here");
        a.say("a");
        b.say("b");
        let (_, wrote) = desk.typed();
        desk.nothing_typed();
        if wrote == "a" { &b } else { &a }.until("Writing:");
        for one in [&mut a, &mut b] {
            desk.leave(one);
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn what_arrives_after_its_time_is_not_typed() {
    let until = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + 6_000;
    let desk = Desk::open(until).await;
    let mut phone = desk.phone("phone");
    desk.look(&mut phone, 2, "typing");
    // Without a pause, through the end of it.
    while now() < until + 1_000 {
        phone.say("x");
        std::thread::sleep(Duration::from_millis(5));
    }
    phone.until("Control ended.");
    let typed: Vec<_> = desk.typed.try_iter().collect();
    assert!(!typed.is_empty());
    phone.say("y");
    desk.nothing_typed();
    desk.server.renew(0);
    phone.say("z");
    assert_eq!(desk.typed(), (1, "z".into()));
}
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn a_fifth_phone_is_told_that_there_is_no_room() {
    let desk = Desk::open(0).await;
    let inside: Vec<_> = (0..4).map(|_| desk.phone("phone")).collect();
    let more = ssh(&desk.dir.0, desk.port, "tablet").stdin(Stdio::null()).output().unwrap();
    assert!(String::from_utf8_lossy(&more.stdout).contains("No room."), "{more:?}");
    drop(inside);
    for _ in 0..4 {
        assert!(matches!(desk.event(), Event::Out { .. }));
    }
    desk.phone("tablet");
}

/// A phone that stops hearing and answering, as when it loses the network.
#[cfg(unix)]
fn freeze(phone: &Phone) {
    assert!(Command::new("kill").args(["-STOP", &phone.child.id().to_string()]).status().unwrap().success());
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn a_phone_that_lost_the_network_comes_back_and_goes_on_writing() {
    let desk = Desk::open(0).await;
    let mut lost = desk.phone("phone");
    desk.look(&mut lost, 2, "before");
    freeze(&lost);
    let mut back = desk.phone("phone");
    desk.look(&mut back, 2, "the same one");
    back.say("here");
    assert_eq!(desk.typed(), (1, "here".into()));
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
async fn one_that_does_not_read_holds_back_nobody_and_can_be_cut() {
    let desk = Desk::open(0).await;
    let (mut slow, mut quick) = (desk.phone("phone"), desk.phone("tablet"));
    let stuck = desk.look(&mut slow, 1, "slow");
    let seen = desk.look(&mut quick, 2, "quick");
    freeze(&slow);
    // Some 40 MB, more than all that fits on the way.
    let since = std::time::Instant::now();
    for i in 0..4_000 {
        let line = vec![Run(format!("{i:05}{}", "x".repeat(400)), String::new())];
        desk.server.frame(&stuck, Screen { lines: vec![line; 24], ..Default::default() });
        if i % 100 == 0 {
            desk.server.frame(&seen, screen(&format!("turn {i} ")));
            quick.until(&format!("turn {i} "));
        }
    }
    assert!(since.elapsed() < Duration::from_secs(20), "{:?}", since.elapsed());
    quick.say("still");
    assert_eq!(desk.typed(), (1, "still".into()));
    desk.server.kick("phone");
    assert!(matches!(desk.event(), Event::Leave { .. }));
    assert!(matches!(desk.event(), Event::Out { .. }));
}
