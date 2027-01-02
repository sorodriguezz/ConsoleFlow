//! SSH access to explicitly selected, already-running terminals. No process creation.
pub use russh::keys::{Algorithm, HashAlg, PrivateKey, PublicKey};
use russh::{
    server::{self, Auth, Msg, Session},
    Channel, ChannelId, ChannelMsg, MethodKind, MethodSet, Pty,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddrV4},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpListener,
    sync::{oneshot, watch},
    task::JoinSet,
    time::{timeout, Instant},
};
use tokio_util::sync::CancellationToken;

mod keys;
mod screen;
pub use keys::Modes;
use keys::{Act, Keys};
use screen::{clean, Drawn, CLEAR};
pub use screen::{Run, Screen};

/// How many phones at once, and how many sockets, counting the ones that have not said who they are.
const PHONES: usize = 4;
const SOCKETS: usize = 8;

pub fn new_key() -> Result<PrivateKey, String> {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).map_err(|e| e.to_string())
}
/// The key of a phone, if it is one that is taken here.
pub fn phone_key(text: &str) -> Result<PublicKey, String> {
    let key = PublicKey::from_openssh(text.trim()).map_err(|_| "Invalid SSH public key.")?;
    if key.algorithm() != Algorithm::Ed25519 {
        return Err("Use Ed25519 keys.".into());
    }
    Ok(key)
}
pub fn fingerprint(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Read,
    /// Text and the keys that go through a list, for an agent. Not the ones that interrupt or end it.
    Answer,
    Control,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
    pub access: Access,
}
#[derive(Clone)]
pub struct Device {
    pub name: String,
    pub key: PublicKey,
}
impl Device {
    /// Another key with the same name is another device.
    fn is(&self, other: &Self) -> bool {
        self.key.key_data() == other.key.key_data()
    }
}

/// What the phone reads, in the language of the app.
#[derive(Clone, Deserialize)]
pub struct Words {
    pub read: String,
    pub answer: String,
    pub control: String,
    pub closed: String,
    pub keys: String,
    pub choose: String,
    pub connecting: String,
    /// Before the name of the one that is writing.
    pub writing: String,
    /// The one that was writing is gone, and how to take its turn.
    pub free: String,
    /// There is no room for another phone.
    pub full: String,
    pub expired: String,
    /// After how many lines up it is.
    pub above: String,
}

pub type Input = Box<dyn Fn(&[u8]) -> bool + Send + Sync>;

pub struct Share {
    pub choice: Choice,
    pub closed: CancellationToken,
    pub input: Input,
}

/// What the page is told: who is in, and what each phone has to be sent.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    In {
        session: u64,
        device: String,
        ip: String,
    },
    Out {
        session: u64,
    },
    Look {
        session: u64,
        ticket: String,
        id: String,
        rows: usize,
    },
    Size {
        ticket: String,
        rows: usize,
    },
    /// Up is more than nothing. With none, to the end.
    Scroll {
        ticket: String,
        by: Option<i32>,
    },
    Leave {
        session: u64,
        ticket: String,
    },
}
pub type Report = Box<dyn Fn(Event) + Send + Sync>;
type View = watch::Sender<Option<Arc<Screen>>>;

struct Known {
    device: Device,
    /// Sent away from the computer: not until the server starts again.
    out: bool,
}
#[derive(Default)]
struct People {
    known: Vec<Known>,
    inside: HashMap<u64, (Device, CancellationToken)>,
}
struct Shared {
    people: Mutex<People>,
    shares: Vec<Share>,
    /// Of each terminal, the phone that writes in it.
    writers: Mutex<HashMap<String, (u64, Device)>>,
    views: Mutex<HashMap<String, View>>,
    words: Words,
    report: Report,
    next: AtomicU64,
    /// When typing ends, in milliseconds of the clock. It goes on counting while the computer sleeps. Zero is never.
    until: AtomicU64,
}
fn held<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(|p| p.into_inner())
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(u64::MAX, |d| d.as_millis() as u64)
}
impl Shared {
    fn expired(&self) -> bool {
        let until = self.until.load(Ordering::Acquire);
        until != 0 && now() >= until
    }
    fn device_of(&self, key: &PublicKey) -> Option<Device> {
        let people = held(&self.people);
        let one = people.known.iter().find(|one| one.device.key.key_data() == key.key_data())?;
        (!one.out).then(|| one.device.clone())
    }
}

pub struct Server {
    pub address: SocketAddrV4,
    pub fingerprint: String,
    shared: Arc<Shared>,
    stop: CancellationToken,
    task: Option<tokio::task::JoinHandle<()>>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

pub fn allowed(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_private() || ip.is_loopback() || a == 100 && (64..=127).contains(&b)
}
pub fn address(ip: Ipv4Addr, port: u16) -> Result<SocketAddrV4, String> {
    if port < 1024 || !allowed(ip) {
        return Err("Use a local IPv4, a private VPN address and port 1024–65535.".into());
    }
    Ok(SocketAddrV4::new(ip, port))
}

impl Server {
    pub async fn start(
        addr: SocketAddrV4,
        host: PrivateKey,
        devices: Vec<Device>,
        shares: Vec<Share>,
        until: u64,
        words: Words,
        report: Report,
    ) -> Result<Self, String> {
        address(*addr.ip(), addr.port())?;
        if shares.is_empty() || shares.len() > 32 {
            return Err("Select 1–32 terminals.".into());
        }
        if devices.is_empty() {
            return Err("Add a device first.".into());
        }
        if host.algorithm() != Algorithm::Ed25519 {
            return Err("Use Ed25519 keys.".into());
        }
        let listener = TcpListener::bind(addr).await.map_err(|e| e.to_string())?;
        let fingerprint = fingerprint(host.public_key());
        let mut config = server::Config::default();
        config.keys.push(host);
        config.methods = MethodSet::from(&[MethodKind::PublicKey][..]);
        config.max_auth_attempts = 3;
        config.max_channels = 1;
        config.keepalive_interval = Some(Duration::from_secs(20));
        config.keepalive_max = 3;
        config.nodelay = true;
        let config = Arc::new(config);
        let known = devices.into_iter().map(|device| Known { device, out: false }).collect();
        let shared = Arc::new(Shared {
            people: Mutex::new(People { known, inside: HashMap::new() }),
            shares,
            writers: Mutex::default(),
            views: Mutex::default(),
            words,
            report,
            next: AtomicU64::new(1),
            until: AtomicU64::new(until),
        });
        let stop = CancellationToken::new();
        let cancel = stop.clone();
        let state = shared.clone();
        let task = tokio::spawn(async move {
            let mut connections = JoinSet::new();
            loop {
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => break,
                    Some(_) = connections.join_next(), if !connections.is_empty() => {},
                    socket = listener.accept() => {
                        let Ok((stream, from)) = socket else {
                            tokio::time::sleep(Duration::from_millis(250)).await;
                            continue;
                        };
                        if connections.len() < SOCKETS {
                            connections.spawn(serve(stream, from.ip().to_string(), state.clone(), config.clone()));
                        }
                    }
                }
            }
            connections.shutdown().await;
        });
        Ok(Self { address: addr, fingerprint, shared, stop, task: Some(task) })
    }
    pub fn frame(&self, ticket: &str, screen: Screen) {
        if !screen.fits() {
            return;
        }
        if let Some(view) = held(&self.shared.views).get(ticket) {
            view.send_replace(Some(Arc::new(screen)));
        }
    }
    /// Typing is allowed until then. Zero is until it is stopped.
    pub fn renew(&self, until: u64) {
        self.shared.until.store(until, Ordering::Release);
    }
    /// Out, and not back in until the server starts again.
    pub fn kick(&self, name: &str) {
        let mut people = held(&self.shared.people);
        for one in people.known.iter_mut().filter(|one| one.device.name == name) {
            one.out = true;
        }
        for (_, cut) in people.inside.values().filter(|(who, _)| who.name == name) {
            cut.cancel();
        }
    }
    /// The devices that there are now. One that is no longer there is cut.
    pub fn devices(&self, devices: Vec<Device>) {
        let mut people = held(&self.shared.people);
        let out: Vec<PublicKey> = people.known.iter().filter(|one| one.out).map(|one| one.device.key.clone()).collect();
        people.known = devices
            .into_iter()
            .map(|device| Known { out: out.iter().any(|key| key.key_data() == device.key.key_data()), device })
            .collect();
        for (who, cut) in people.inside.values() {
            if !people.known.iter().any(|one| one.device.is(who)) {
                cut.cancel();
            }
        }
    }
    pub async fn stop(mut self) {
        self.stop.cancel();
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
    }
}

/// A phone that is in. However it goes, the page is told.
struct Inside<'a> {
    state: &'a Shared,
    session: u64,
    device: Device,
    cut: CancellationToken,
}
#[derive(Debug, PartialEq)]
enum No {
    /// It was taken from the list, or sent away, while it was arriving.
    Out,
    Full,
}
impl<'a> Inside<'a> {
    fn enter(state: &'a Shared, device: Device, ip: String) -> Result<Self, No> {
        let session = state.next.fetch_add(1, Ordering::Relaxed);
        let cut = CancellationToken::new();
        {
            let mut people = held(&state.people);
            if !people.known.iter().any(|one| one.device.is(&device) && !one.out) {
                return Err(No::Out);
            }
            if people.inside.len() >= PHONES {
                // One that lost the network takes a while to be given up. When it comes back, it takes its own place.
                let oldest = people.inside.iter().filter(|(_, (who, _))| who.is(&device)).map(|(n, _)| *n).min();
                let (_, cut) = oldest.and_then(|n| people.inside.remove(&n)).ok_or(No::Full)?;
                cut.cancel();
            }
            people.inside.insert(session, (device.clone(), cut.clone()));
        }
        (state.report)(Event::In { session, device: device.name.clone(), ip });
        Ok(Self { state, session, device, cut })
    }
}
impl Drop for Inside<'_> {
    fn drop(&mut self) {
        held(&self.state.people).inside.remove(&self.session);
        (self.state.report)(Event::Out { session: self.session });
    }
}

// Poll the protocol and interactive channel together. Cancelling this future
// drops the underlying TCP socket, even with an unfinished SSH handshake.
async fn serve(stream: tokio::net::TcpStream, ip: String, state: Arc<Shared>, config: Arc<server::Config>) {
    let (send, recv) = oneshot::channel();
    let who = Arc::new(OnceLock::new());
    let handler = Client { shared: state.clone(), who: who.clone(), channel: None, send: Some(send), size: None };
    let handshake = server::start_stream(config, stream, handler);
    let Ok(Ok((_handle, session))) = timeout(Duration::from_secs(10), handshake).await else { return };
    tokio::pin!(session);
    let ready = tokio::select! {
        _ = &mut session => return,
        reply = timeout(Duration::from_secs(30), recv) => reply,
    };
    let Ok(Ok((channel, size))) = ready else { return };
    let Some(device) = who.get().cloned() else { return };
    let inside = match Inside::enter(&state, device, ip) {
        Ok(inside) => inside,
        Err(No::Out) => return,
        Err(No::Full) => {
            let refuse = async {
                let _ = channel.data_bytes(format!("{}\r\n", state.words.full)).await;
                let _ = channel.close().await;
                tokio::time::sleep(Duration::from_secs(2)).await;
            };
            tokio::select! { _ = &mut session => {}, _ = refuse => {} }
            return;
        }
    };
    tokio::select! {
        biased;
        _ = inside.cut.cancelled() => {},
        _ = &mut session => {},
        _ = interact(&inside, channel, size) => {},
    }
}

type Size = (usize, usize);
fn dimensions(cols: u32, rows: u32) -> Size {
    (
        if cols == 0 { 80 } else { cols.clamp(2, 1000) as usize },
        if rows == 0 { 24 } else { rows.clamp(2, 500) as usize },
    )
}
struct Client {
    shared: Arc<Shared>,
    who: Arc<OnceLock<Device>>,
    channel: Option<Channel<Msg>>,
    send: Option<oneshot::Sender<(Channel<Msg>, Size)>>,
    size: Option<Size>,
}
impl Client {
    fn check(&self, user: &str, key: &PublicKey) -> Option<Device> {
        (user == "consoleflow").then(|| self.shared.device_of(key)).flatten()
    }
}

impl server::Handler for Client {
    type Error = russh::Error;
    async fn auth_publickey_offered(&mut self, user: &str, k: server::PublicKeyOffer<'_>) -> Result<Auth, Self::Error> {
        Ok(if self.check(user, k.public_key).is_some() { Auth::Accept } else { Auth::reject() })
    }
    async fn auth_publickey(&mut self, user: &str, k: server::VerifiedPublicKey<'_>) -> Result<Auth, Self::Error> {
        // Only here it has proved that the key is its own.
        let Some(device) = self.check(user, k.public_key) else { return Ok(Auth::reject()) };
        let _ = self.who.set(device);
        Ok(Auth::Accept)
    }
    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        if self.send.is_some() && self.channel.is_none() {
            self.channel = Some(channel);
            reply.accept().await;
        }
        Ok(())
    }
    async fn pty_request(
        &mut self,
        id: ChannelId,
        _: &str,
        w: u32,
        h: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        if self.size.is_some() {
            return s.channel_failure(id);
        }
        self.size = Some(dimensions(w, h));
        s.channel_success(id)
    }
    async fn shell_request(&mut self, id: ChannelId, s: &mut Session) -> Result<(), Self::Error> {
        if let (Some(size), Some(channel), Some(send)) = (self.size, self.channel.take(), self.send.take()) {
            s.channel_success(id)?;
            let _ = send.send((channel, size));
            Ok(())
        } else {
            s.channel_failure(id)
        }
    }
    async fn exec_request(&mut self, id: ChannelId, _: &[u8], s: &mut Session) -> Result<(), Self::Error> {
        s.channel_failure(id)
    }
    async fn subsystem_request(&mut self, id: ChannelId, _: &str, s: &mut Session) -> Result<(), Self::Error> {
        s.channel_failure(id)
    }
    async fn env_request(&mut self, id: ChannelId, _: &str, _: &str, s: &mut Session) -> Result<(), Self::Error> {
        s.channel_failure(id)
    }
    async fn x11_request(
        &mut self,
        id: ChannelId,
        _: bool,
        _: &str,
        _: &str,
        _: u32,
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        s.channel_failure(id)
    }
}

fn menu(state: &Shared) -> String {
    let mut out = format!("{CLEAR}ConsoleFlow SSH\r\n\r\n");
    for (i, item) in state.shares.iter().enumerate() {
        let name: String = clean(&item.choice.label).take(64).collect();
        let access = if item.closed.is_cancelled() {
            &state.words.closed
        } else {
            match item.choice.access {
                Access::Control => &state.words.control,
                Access::Answer => &state.words.answer,
                Access::Read => &state.words.read,
            }
        };
        out.push_str(&format!(" {}  {name} [{access}]\r\n", i + 1))
    }
    out.push_str(&format!("\r\n{}\r\n{} > ", state.words.keys, state.words.choose));
    out
}

async fn interact(inside: &Inside<'_>, mut ch: Channel<Msg>, mut size: Size) -> Result<(), russh::Error> {
    let state = inside.state;
    // Drain requests preceding the shell. Never treat pre-session data as keystrokes.
    loop {
        match ch.wait().await {
            Some(ChannelMsg::RequestShell { .. }) => break,
            Some(ChannelMsg::RequestPty { .. } | ChannelMsg::SetEnv { .. }) => {}
            _ => return Ok(()),
        }
    }
    let mut number = String::new();
    ch.data_bytes(menu(state)).await?;
    loop {
        match ch.wait().await {
            Some(ChannelMsg::WindowChange { col_width, row_height, .. }) => size = dimensions(col_width, row_height),
            Some(ChannelMsg::Data { data }) => {
                for &c in data.iter() {
                    match c {
                        b'q' | 3 => {
                            ch.close().await?;
                            return Ok(());
                        }
                        b'0'..=b'9' if number.len() < 2 => {
                            number.push(c as char);
                            ch.data_bytes(vec![c]).await?;
                        }
                        8 | 127 if !number.is_empty() => {
                            number.pop();
                            ch.data_bytes("\x08 \x08").await?;
                        }
                        10 | 13 => {
                            let n = number.parse::<usize>().unwrap_or(0);
                            number.clear();
                            if let Some(item) = n.checked_sub(1).and_then(|i| state.shares.get(i)) {
                                if !item.closed.is_cancelled() {
                                    ch.data_bytes(screen::ENTER).await?;
                                    let stays = tokio::select! {
                                        biased;
                                        _ = item.closed.cancelled() => true,
                                        result = attached(inside, item, &mut ch, &mut size) => result?,
                                    };
                                    ch.data_bytes(screen::LEAVE).await?;
                                    if !stays {
                                        return Ok(());
                                    }
                                }
                            }
                            ch.data_bytes(menu(state)).await?;
                            break;
                        }
                        _ => {}
                    }
                }
            }
            Some(ChannelMsg::Eof | ChannelMsg::Close) | None => return Ok(()),
            _ => {}
        }
    }
}

/// A phone looking at a terminal. However it goes, its view and its turn to write go with it.
struct Watching<'a> {
    inside: &'a Inside<'a>,
    id: &'a str,
    ticket: String,
}
impl Drop for Watching<'_> {
    fn drop(&mut self) {
        let state = self.inside.state;
        held(&state.views).remove(&self.ticket);
        let mut writers = held(&state.writers);
        if writers.get(self.id).is_some_and(|(session, _)| *session == self.inside.session) {
            writers.remove(self.id);
        }
        drop(writers);
        (state.report)(Event::Leave { session: self.inside.session, ticket: self.ticket.clone() });
    }
}
/// Going into a terminal takes the turn to write if nobody has it, or if it is of this same phone, that lost the network.
fn take_turn(inside: &Inside<'_>, id: &str) {
    let mut writers = held(&inside.state.writers);
    if writers.get(id).is_none_or(|(_, who)| who.is(&inside.device)) {
        writers.insert(id.into(), (inside.session, inside.device.clone()));
    }
}
/// Why it cannot write, if it cannot. A turn that is left is for nobody: who was only looking may be typing blindly.
fn not_its_turn(inside: &Inside<'_>, id: &str) -> Option<String> {
    let words = &inside.state.words;
    match held(&inside.state.writers).get(id) {
        Some((session, _)) if *session == inside.session => None,
        Some((_, who)) => Some(format!("{} {}", words.writing, who.name)),
        None => Some(words.free.clone()),
    }
}

/// False when the phone is gone.
async fn attached(
    inside: &Inside<'_>,
    item: &Share,
    ch: &mut Channel<Msg>,
    size: &mut Size,
) -> Result<bool, russh::Error> {
    let state = inside.state;
    let ticket = format!("{:032x}", rand::random::<u128>());
    let (send, mut updates) = watch::channel(None::<Arc<Screen>>);
    held(&state.views).insert(ticket.clone(), send);
    let id = &item.choice.id;
    let watching = Watching { inside, id, ticket: ticket.clone() };
    if item.choice.access != Access::Read {
        take_turn(inside, id);
    }
    (state.report)(Event::Look { session: inside.session, ticket, id: id.clone(), rows: size.1 });
    let scroll = |by| (state.report)(Event::Scroll { ticket: watching.ticket.clone(), by });
    let mut drawn = Drawn::default();
    let mut keys = Keys::default();
    let mut note: Option<(String, Instant)> = None;
    ch.data_bytes(format!("{CLEAR}{}", clean(&state.words.connecting).collect::<String>())).await?;
    loop {
        let fades = note.as_ref().map(|(_, until)| *until);
        tokio::select! {
            changed = updates.changed() => if changed.is_err() { return Ok(false) },
            _ = tokio::time::sleep_until(fades.unwrap_or_else(Instant::now)), if fades.is_some() => note = None,
            msg = ch.wait() => match msg {
                Some(ChannelMsg::Data { data }) => {
                    let frame = updates.borrow().clone();
                    // Nothing is typed in what has not been seen yet.
                    let modes = frame.as_ref().map(|one| one.modes(*size)).unwrap_or_default();
                    let mut why = None;
                    for act in keys.read(&data, &modes, size.1) {
                        match act {
                            Act::Menu => return Ok(true),
                            Act::Scroll(by) => scroll(Some(by)),
                            Act::Send(_) if frame.is_none() => {}
                            Act::Send(_) if item.choice.access == Access::Read => why = Some(state.words.read.clone()),
                            Act::Send(_) if state.expired() => why = Some(state.words.expired.clone()),
                            Act::Send(data) => {
                                if let Some(no) = not_its_turn(inside, id) {
                                    why = Some(no);
                                    continue;
                                }
                                let data = if item.choice.access == Access::Answer { keys::answer(&data) } else { data };
                                if data.is_empty() {
                                    continue;
                                }
                                if frame.as_ref().is_some_and(|one| one.up > 0) {
                                    scroll(None);
                                }
                                // Sent away in the middle of a long paste: the rest of it is not typed.
                                if inside.cut.is_cancelled() || !(item.input)(&data) {
                                    return Ok(false);
                                }
                            }
                        }
                    }
                    match why {
                        Some(why) => note = Some((why, Instant::now() + Duration::from_secs(3))),
                        None => continue,
                    }
                }
                Some(ChannelMsg::WindowChange { col_width, row_height, .. }) => {
                    *size = dimensions(col_width, row_height);
                    (state.report)(Event::Size { ticket: watching.ticket.clone(), rows: size.1 });
                }
                None | Some(ChannelMsg::Eof | ChannelMsg::Close) => return Ok(false),
                _ => continue,
            }
        }
        let frame = updates.borrow_and_update().clone();
        if let Some(frame) = frame {
            let said = match &note {
                Some((text, _)) => Some(text.clone()),
                None if frame.up > 0 => Some(format!("↑ {} {}", frame.up, state.words.above)),
                None => None,
            };
            let out = drawn.render(&frame, *size, said.as_deref());
            if !out.is_empty() {
                ch.data_bytes(out).await?;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phone(name: &str) -> Device {
        Device { name: name.into(), key: new_key().unwrap().public_key().clone() }
    }
    fn state(known: &[&Device]) -> Shared {
        let known = known.iter().map(|one| Known { device: (*one).clone(), out: false }).collect();
        let word = String::new;
        Shared {
            people: Mutex::new(People { known, inside: HashMap::new() }),
            shares: Vec::new(),
            writers: Mutex::default(),
            views: Mutex::default(),
            words: Words {
                read: word(),
                answer: word(),
                control: word(),
                closed: word(),
                keys: word(),
                choose: word(),
                connecting: word(),
                writing: "writing".into(),
                free: "free".into(),
                full: word(),
                expired: word(),
                above: word(),
            },
            report: Box::new(|_| {}),
            next: AtomicU64::new(1),
            until: AtomicU64::new(0),
        }
    }

    #[test]
    fn a_key_that_was_changed_by_another_with_its_name_does_not_come_in() {
        let (old, new) = (phone("iPhone"), phone("iPhone"));
        let state = state(&[&new]);
        assert_eq!(Inside::enter(&state, old, String::new()).err(), Some(No::Out));
        assert!(Inside::enter(&state, new, String::new()).is_ok());
    }

    #[test]
    fn a_full_house_has_room_only_for_who_comes_back() {
        let (a, b) = (phone("a"), phone("b"));
        let state = state(&[&a, &b]);
        let mut inside: Vec<_> =
            (0..PHONES).map(|_| Inside::enter(&state, a.clone(), String::new()).ok().unwrap()).collect();
        assert_eq!(Inside::enter(&state, b.clone(), String::new()).err(), Some(No::Full));
        let back = Inside::enter(&state, a, String::new()).ok().unwrap();
        assert!(inside[0].cut.is_cancelled() && !inside[1].cut.is_cancelled());
        // The one that was given up, when it ends, does not take away the place of another.
        drop(inside.remove(0));
        assert_eq!(held(&state.people).inside.len(), PHONES);
        drop((back, inside));
        assert!(Inside::enter(&state, b, String::new()).is_ok());
    }

    #[test]
    fn the_turn_to_write_is_taken_by_going_in_and_never_inherited() {
        let (a, b) = (phone("a"), phone("b"));
        let state = state(&[&a, &b]);
        let enter = |who: &Device| Inside::enter(&state, who.clone(), String::new()).ok().unwrap();
        let (first, other) = (enter(&a), enter(&b));
        take_turn(&first, "1");
        take_turn(&other, "1");
        assert_eq!((not_its_turn(&first, "1"), not_its_turn(&other, "1")), (None, Some("writing a".into())));
        // The same phone again, with its dead one still there.
        let back = enter(&a);
        take_turn(&back, "1");
        assert!(not_its_turn(&back, "1").is_none() && not_its_turn(&first, "1").is_some());
        drop(Watching { inside: &first, id: "1", ticket: String::new() });
        assert!(not_its_turn(&back, "1").is_none(), "the dead one took its turn away");
        drop(Watching { inside: &back, id: "1", ticket: String::new() });
        assert_eq!(not_its_turn(&other, "1"), Some("free".into()));
        take_turn(&other, "1");
        assert!(not_its_turn(&other, "1").is_none());
    }
}
