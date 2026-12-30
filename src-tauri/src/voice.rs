//! Dictation: what is said to a microphone, as text. Only on a Mac, with the recognition that comes with the system,
//! and only the one that runs on this computer: nothing that is said leaves it.
//!
//! It is this same program started again with `--dictate`, for as long as somebody is speaking. What the recognition
//! takes is given back when it ends, and if macOS stops it (it does when a permission is missing) no terminal goes with
//! it. It says what it hears in lines of JSON, and ends when it is told `stop` or when nobody is at the other side.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::State;

const DICTATE: &str = "--dictate";
const LOOK: &str = "--microphones";
/// How long the last words are waited for.
const PATIENCE: Duration = Duration::from_secs(4);

type Result<T> = std::result::Result<T, String>;

struct Running {
    child: Child,
    ear: Option<ChildStdin>,
    turn: u64,
}
#[derive(Default)]
pub struct Voice(Arc<Mutex<(u64, Option<Running>)>>);

fn lock<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

/// Itself, or what the suites put in its place: they have no voice, and must not ask for a microphone.
fn program() -> Result<PathBuf> {
    #[cfg(feature = "test-bridge")]
    return std::env::var_os("CONSOLEFLOW_TEST_VOICE").map(PathBuf::from).ok_or("NOT_HERE".into());
    #[cfg(not(feature = "test-bridge"))]
    if cfg!(target_os = "macos") {
        std::env::current_exe().map_err(|e| e.to_string())
    } else {
        Err("NOT_HERE".into())
    }
}

/// The microphones there are, and the languages this computer understands by itself.
#[tauri::command]
pub async fn voice_look() -> Result<Value> {
    let program = program()?;
    let done = tokio::process::Command::new(program)
        .arg(LOOK)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let done = tokio::time::timeout(Duration::from_secs(10), done).await.map_err(|_| "TOO_LONG")?;
    serde_json::from_slice(&done.map_err(|e| e.to_string())?.stdout).map_err(|e| e.to_string())
}

/// Listens until `voice_stop`. What it hears arrives in order, and the last thing is always `done`.
#[tauri::command]
pub async fn voice_start(voice: State<'_, Voice>, language: String, mic: String, tell: Channel<Value>) -> Result<()> {
    let mut child = Command::new(program()?)
        .args([DICTATE, &language, &mic])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let said = child.stdout.take().ok_or("no output")?;
    let ear = child.stdin.take();
    let turn = {
        let mut now = lock(&voice.0);
        // There is one voice: whoever was listening leaves it.
        if let Some(before) = now.1.take() {
            end(before);
        }
        now.0 += 1;
        now.1 = Some(Running { child, ear, turn: now.0 });
        now.0
    };
    let all = voice.0.clone();
    std::thread::spawn(move || {
        let mut told = false;
        for line in BufReader::new(said).lines().map_while(|line| line.ok()) {
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                told |= value["kind"] == "problem";
                let _ = tell.send(value);
            }
        }
        let mine = {
            let mut now = lock(&all);
            if now.1.as_ref().is_some_and(|one| one.turn == turn) {
                now.1.take()
            } else {
                None
            }
        };
        let well = mine.is_none_or(|mut one| one.child.wait().is_ok_and(|code| code.success()));
        if !well && !told {
            let _ = tell.send(json!({ "kind": "problem", "what": "failed" }));
        }
        let _ = tell.send(json!({ "kind": "done" }));
    });
    Ok(())
}

fn end(mut one: Running) {
    drop(one.ear.take());
    let _ = one.child.kill();
    let _ = one.child.wait();
}

/// No more is listened to. What was being said is still finished.
#[tauri::command]
pub async fn voice_stop(voice: State<'_, Voice>) -> Result<()> {
    let turn = match &mut lock(&voice.0).1 {
        Some(one) => {
            if let Some(ear) = &mut one.ear {
                let _ = ear.write_all(b"stop\n").and_then(|()| ear.flush());
            }
            one.turn
        }
        None => return Ok(()),
    };
    tokio::time::sleep(PATIENCE).await;
    if let Some(one) = lock(&voice.0).1.as_mut().filter(|one| one.turn == turn) {
        let _ = one.child.kill();
    }
    Ok(())
}

/// Where macOS keeps what was answered, and where a language is added.
#[tauri::command]
pub async fn voice_settings(app: tauri::AppHandle, of: String) -> Result<()> {
    let page = match of.as_str() {
        "microphone" => "com.apple.preference.security?Privacy_Microphone",
        "speech" => "com.apple.preference.security?Privacy_SpeechRecognition",
        "language" => "com.apple.Keyboard-Settings.extension",
        _ => return Err("not a page".into()),
    };
    let page = format!("x-apple.systempreferences:{page}");
    #[cfg(feature = "test-bridge")]
    if true {
        let _ = &app;
        println!("{}", json!({ "browser": page }));
        return Ok(());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(page, None::<&str>).map_err(|e| e.to_string())
}

/// This program, started to listen. Nothing if it was started as itself.
pub fn helper() -> Option<i32> {
    #[cfg(target_os = "macos")]
    {
        let args: Vec<String> = std::env::args_os().skip(1).map(|arg| arg.to_string_lossy().into_owned()).collect();
        match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
            [LOOK] => Some(os::look()),
            [DICTATE, language, mic] => Some(os::dictate(language, mic)),
            _ => None,
        }
    }
    #[cfg(not(target_os = "macos"))]
    None
}

/// What is heard, in pieces that no longer change. The recognition corrects what it said while somebody speaks, and
/// after a pause it either starts again from nothing or goes on with everything there was, depending on the system.
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
struct Heard {
    /// Given already, in case it comes back at the front of what follows.
    given: String,
    now: String,
}
#[cfg(any(target_os = "macos", test))]
impl Heard {
    /// `ended`: the recognition is done with this piece. Gives back the piece that is finished, if one is.
    fn hear(&mut self, text: &str, ended: bool) -> Option<String> {
        let text = text.trim();
        let new = match text.strip_prefix(self.given.as_str()) {
            Some(rest) if !self.given.is_empty() && (rest.is_empty() || !rest.starts_with(char::is_alphanumeric)) => {
                rest.trim()
            }
            _ => text,
        };
        // It says nothing at the end of a silence: what was there stands.
        if new.is_empty() {
            return if ended { self.close() } else { None };
        }
        let before = if starts_over(&self.now, new) { self.close() } else { None };
        self.now = new.to_string();
        if !ended {
            return before;
        }
        let last = self.close();
        match (before, last) {
            (Some(a), Some(b)) => Some(format!("{a} {b}")),
            (a, b) => a.or(b),
        }
    }
    fn close(&mut self) -> Option<String> {
        let done = std::mem::take(&mut self.now);
        if done.is_empty() {
            return None;
        }
        self.given = done.clone();
        Some(done)
    }
}
/// Another sentence, and not the same one corrected: much shorter, and it does not begin alike.
#[cfg(any(target_os = "macos", test))]
fn starts_over(before: &str, now: &str) -> bool {
    let words = |text: &str| -> Vec<String> {
        text.split_whitespace().map(|word| word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect()
    };
    let (before, now) = (words(before), words(now));
    before.len() >= 3 && now.len() * 2 <= before.len() && before.first() != now.first()
}

#[cfg(target_os = "macos")]
mod os {
    use std::cell::RefCell;
    use std::io::BufRead;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use dispatch2::DispatchQueue;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread, DefinedClass};
    use objc2_av_foundation::*;
    use objc2_core_media::CMSampleBuffer;
    use objc2_foundation::{NSArray, NSError, NSLocale, NSRunLoop, NSString, NSUserDefaults};
    use objc2_speech::*;
    use serde_json::{json, Value};

    use super::{lock, Heard};

    /// What is said near a terminal and no dictionary has.
    const WORDS: &[&str] = &[
        "ConsoleFlow",
        "Claude",
        "Codex",
        "Antigravity",
        "GitHub",
        "git",
        "commit",
        "push",
        "pull request",
        "checkout",
        "merge",
        "rebase",
        "stash",
        "branch",
        "main",
        "npm",
        "pnpm",
        "yarn",
        "npx",
        "Node",
        "TypeScript",
        "JavaScript",
        "React",
        "Rust",
        "Cargo",
        "Python",
        "Docker",
        "Kubernetes",
        "kubectl",
        "Postgres",
        "SQLite",
        "SSH",
        "API",
        "JSON",
        "YAML",
        "Markdown",
        "frontend",
        "backend",
        "endpoint",
        "deploy",
        "build",
        "script",
        "bug",
        "test",
        "README",
        "localhost",
        "sudo",
        "grep",
        "curl",
        "zsh",
        "prompt",
        "refactor",
    ];
    /// "Siri and Dictation are disabled".
    const DICTATION_OFF: isize = 201;
    /// A microphone that gives nothing for this long is not there any more. One without wires takes a while to begin.
    const DEAF: Duration = Duration::from_secs(8);

    fn say(what: Value) {
        use std::io::Write;
        let mut out = std::io::stdout().lock();
        // Nobody is at the other side: there is nobody to listen for either.
        if writeln!(out, "{what}").and_then(|()| out.flush()).is_err() {
            std::process::exit(0);
        }
    }
    fn leave(problem: Option<&str>) -> ! {
        if let Some(what) = problem {
            say(json!({ "kind": "problem", "what": what }));
        }
        std::process::exit(0)
    }

    /// While it is being made it is started from a terminal, and macOS asks for the permissions of that terminal, which
    /// says nothing of recognition: it would stop this process. Started again it answers for itself. An app that is
    /// opened as such already does.
    #[cfg(debug_assertions)]
    fn answer_for_itself() {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        const DONE: &str = "CONSOLEFLOW_VOICE_ITSELF";
        if std::env::var_os(DONE).is_some() {
            return;
        }
        std::env::set_var(DONE, "1");
        let Ok(program) = std::env::current_exe() else { return };
        let text = |bytes: &[u8]| CString::new(bytes).unwrap_or_default();
        let args: Vec<CString> = std::env::args_os().map(|arg| text(arg.as_bytes())).collect();
        let vars: Vec<CString> = std::env::vars_os()
            .map(|(name, value)| text(&[name.as_bytes(), b"=", value.as_bytes()].concat()))
            .collect();
        let list = |all: &[CString]| -> Vec<*mut libc::c_char> {
            all.iter().map(|one| one.as_ptr().cast_mut()).chain([std::ptr::null_mut()]).collect()
        };
        // SAFETY: the lists end in null and outlive the call, which does not come back when it works.
        unsafe {
            let disclaim = libc::dlsym(libc::RTLD_DEFAULT, c"responsibility_spawnattrs_setdisclaim".as_ptr());
            if disclaim.is_null() {
                return;
            }
            let disclaim: unsafe extern "C" fn(*mut libc::posix_spawnattr_t, libc::c_int) -> libc::c_int =
                std::mem::transmute(disclaim);
            let mut how: libc::posix_spawnattr_t = std::ptr::null_mut();
            if libc::posix_spawnattr_init(&mut how) != 0 {
                return;
            }
            libc::posix_spawnattr_setflags(&mut how, libc::POSIX_SPAWN_SETEXEC as libc::c_short);
            disclaim(&mut how, 1);
            let (args, vars) = (list(&args), list(&vars));
            let mut pid = 0;
            libc::posix_spawn(
                &mut pid,
                text(program.as_os_str().as_bytes()).as_ptr(),
                std::ptr::null(),
                &how,
                args.as_ptr(),
                vars.as_ptr(),
            );
        }
    }

    fn audio() -> &'static AVMediaType {
        // SAFETY: a constant of the framework.
        unsafe { AVMediaTypeAudio }.expect("AVFoundation has sound")
    }

    fn recognizer(language: &str) -> Option<Retained<SFSpeechRecognizer>> {
        let locale = NSLocale::initWithLocaleIdentifier(NSLocale::alloc(), &NSString::from_str(language));
        // SAFETY: plain calls, and the locale is a good one.
        unsafe { SFSpeechRecognizer::initWithLocale(SFSpeechRecognizer::alloc(), &locale) }
            .filter(|one| unsafe { one.supportsOnDeviceRecognition() })
    }

    /// What macOS has to have on before anybody is heard: its own dictation, without which its recognition does
    /// nothing. It says so only when it is asked to listen; what is written in its settings is known before.
    fn dictation_on() -> bool {
        let settings = NSUserDefaults::initWithSuiteName(
            NSUserDefaults::alloc(),
            Some(&NSString::from_str("com.apple.assistant.support")),
        );
        settings.is_some_and(|all| {
            ["Dictation Enabled", "Assistant Enabled"].iter().any(|key| all.boolForKey(&NSString::from_str(key)))
        })
    }

    /// Asks for no permission: it only reads what was answered, and the names of the microphones are not one.
    pub fn look() -> i32 {
        #[cfg(debug_assertions)]
        answer_for_itself();
        autoreleasepool(|_| {
            // SAFETY: plain calls that only read.
            let (mics, usual, mut languages) = unsafe {
                #[allow(deprecated)]
                let mics: Vec<Value> = AVCaptureDevice::devicesWithMediaType(audio())
                    .iter()
                    .map(|one| json!({ "id": one.uniqueID().to_string(), "name": one.localizedName().to_string() }))
                    .collect();
                let usual = AVCaptureDevice::defaultDeviceWithMediaType(audio()).map(|one| one.uniqueID().to_string());
                let languages: Vec<String> = SFSpeechRecognizer::supportedLocales()
                    .iter()
                    .map(|one| one.localeIdentifier().to_string().replace('_', "-"))
                    .filter(|one| recognizer(one).is_some())
                    .collect();
                (mics, usual, languages)
            };
            languages.sort();
            // SAFETY: plain reads.
            let (speech, mic) = unsafe {
                let speech = match SFSpeechRecognizer::authorizationStatus() {
                    SFSpeechRecognizerAuthorizationStatus::Authorized => "yes",
                    SFSpeechRecognizerAuthorizationStatus::NotDetermined => "ask",
                    _ => "no",
                };
                let mic = match AVCaptureDevice::authorizationStatusForMediaType(audio()) {
                    AVAuthorizationStatus::Authorized => "yes",
                    AVAuthorizationStatus::NotDetermined => "ask",
                    _ => "no",
                };
                (speech, mic)
            };
            let dictation = dictation_on();
            say(
                json!({ "mics": mics, "usual": usual, "languages": languages, "dictation": dictation, "speech": speech, "mic": mic }),
            );
        });
        0
    }

    type Request = Retained<SFSpeechAudioBufferRecognitionRequest>;
    struct Ear {
        request: Mutex<Option<Request>>,
        begun: Instant,
        /// When something last came, and when the level was last told, in milliseconds since it began.
        last: AtomicU64,
        level: AtomicU64,
        listening: AtomicBool,
    }
    impl Ear {
        fn now(&self) -> u64 {
            self.begun.elapsed().as_millis() as u64
        }
    }
    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "ConsoleFlowEar"]
        #[ivars = Ear]
        struct Sound;

        unsafe impl NSObjectProtocol for Sound {}

        unsafe impl AVCaptureAudioDataOutputSampleBufferDelegate for Sound {
            #[unsafe(method(captureOutput:didOutputSampleBuffer:fromConnection:))]
            fn came(&self, _output: &AVCaptureOutput, sound: &CMSampleBuffer, from: &AVCaptureConnection) {
                let ear = self.ivars();
                // SAFETY: a request may be given sound from any thread.
                if let Some(request) = &*lock(&ear.request) {
                    unsafe { request.appendAudioSampleBuffer(sound) };
                }
                let now = ear.now();
                ear.last.store(now, Relaxed);
                if !ear.listening.swap(true, Relaxed) {
                    say(json!({ "kind": "listening" }));
                }
                if now >= ear.level.load(Relaxed) + 70 {
                    ear.level.store(now, Relaxed);
                    // SAFETY: plain reads.
                    let loud = unsafe {
                        from.audioChannels().iter().map(|one| one.averagePowerLevel()).fold(-160.0, f32::max)
                    };
                    // From a quiet room to somebody speaking near.
                    let level = ((loud + 55.0) / 45.0).clamp(0.0, 1.0);
                    say(json!({ "kind": "level", "level": (level * 100.0).round() / 100.0 }));
                }
            }
        }
    );

    struct Live {
        recognizer: Retained<SFSpeechRecognizer>,
        session: Retained<AVCaptureSession>,
        sound: Retained<Sound>,
        task: Option<Retained<SFSpeechRecognitionTask>>,
        heard: Heard,
        /// Which recognition what arrives is of, when it began and how many ended at once.
        turn: u32,
        since: Instant,
        failed: u32,
        stopping: bool,
    }
    thread_local! {
        /// Only of the main thread, where the recognition answers.
        static LIVE: RefCell<Option<Live>> = const { RefCell::new(None) };
    }
    fn with<T>(run: impl FnOnce(&mut Live) -> T) -> Option<T> {
        LIVE.with_borrow_mut(|live| live.as_mut().map(run))
    }

    fn give(text: Option<String>) {
        if let Some(text) = text {
            say(json!({ "kind": "text", "text": text, "last": true }));
        }
    }

    /// Another recognition, over the same sound: one ends by itself after a long silence.
    fn begin(live: &mut Live) {
        live.turn += 1;
        live.since = Instant::now();
        live.heard = Heard::default();
        let turn = live.turn;
        // SAFETY: plain calls. The block is only called on the main thread, the queue of a recognizer by default.
        unsafe {
            let request = SFSpeechAudioBufferRecognitionRequest::new();
            request.setRequiresOnDeviceRecognition(true);
            request.setShouldReportPartialResults(true);
            request.setAddsPunctuation(true);
            request.setTaskHint(SFSpeechRecognitionTaskHint::Dictation);
            let words: Vec<_> = WORDS.iter().map(|word| NSString::from_str(word)).collect();
            request.setContextualStrings(&NSArray::from_retained_slice(&words));
            let answer = RcBlock::new(move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
                answered(turn, result.as_ref(), error.as_ref());
            });
            live.task = Some(live.recognizer.recognitionTaskWithRequest_resultHandler(&request, &answer));
            *lock(&live.sound.ivars().request) = Some(request);
        }
    }

    fn answered(turn: u32, result: Option<&SFSpeechRecognitionResult>, error: Option<&NSError>) {
        // Outside of `with`: it is still being started.
        let problem = with(|live| {
            if live.turn != turn {
                return None;
            }
            let mut over = error.is_some();
            if let Some(result) = result {
                // SAFETY: plain reads.
                let (text, ended, last) = unsafe {
                    let last = result.isFinal();
                    (
                        result.bestTranscription().formattedString().to_string(),
                        last || result.speechRecognitionMetadata().is_some(),
                        last,
                    )
                };
                over |= last;
                give(live.heard.hear(&text, ended));
                if !live.heard.now.is_empty() {
                    say(json!({ "kind": "text", "text": live.heard.now, "last": false }));
                }
            }
            if !over {
                return None;
            }
            give(live.heard.close());
            if live.stopping {
                return Some(None);
            }
            // The recognition of macOS is the one of its own dictation, and it does nothing while that is off.
            if error
                .is_some_and(|error| error.code() == DICTATION_OFF && error.domain().to_string() == "kLSRErrorDomain")
            {
                return Some(Some("dictation-off"));
            }
            // With nothing said it ends with an error, which is not one. One after another, it is.
            live.failed = if live.since.elapsed() < Duration::from_secs(1) { live.failed + 1 } else { 0 };
            if live.failed > 3 {
                if let Some(error) = error {
                    say(
                        json!({ "kind": "problem", "what": "failed", "why": error.localizedDescription().to_string() }),
                    );
                    return Some(None);
                }
                return Some(Some("failed"));
            }
            begin(live);
            None
        });
        if let Some(Some(problem)) = problem {
            leave(problem);
        }
    }

    fn stop() {
        let waiting = with(|live| {
            live.stopping = true;
            // SAFETY: plain calls.
            unsafe {
                live.session.stopRunning();
                if let Some(request) = lock(&live.sound.ivars().request).take() {
                    request.endAudio();
                }
            }
        });
        // It was still asking.
        if waiting.is_none() {
            leave(None);
        }
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(2500));
            DispatchQueue::main().exec_async(|| {
                with(|live| give(live.heard.close()));
                leave(None);
            });
        });
    }

    fn listen(language: &str, mic: &str) {
        let Some(recognizer) = recognizer(language) else { leave(Some("no-language")) };
        // SAFETY: plain calls, in the order the framework wants them, and what is added is asked for first.
        unsafe {
            let chosen = Some(mic)
                .filter(|id| !id.is_empty())
                .and_then(|id| AVCaptureDevice::deviceWithUniqueID(&NSString::from_str(id)));
            let other = !mic.is_empty() && chosen.is_none();
            let Some(device) = chosen.or_else(|| AVCaptureDevice::defaultDeviceWithMediaType(audio())) else {
                leave(Some("no-microphone"))
            };
            say(json!({ "kind": "mic", "name": device.localizedName().to_string(), "other": other }));
            let Ok(input) = AVCaptureDeviceInput::deviceInputWithDevice_error(&device) else {
                leave(Some("no-microphone"))
            };
            let session = AVCaptureSession::new();
            let output = AVCaptureAudioDataOutput::new();
            if !session.canAddInput(&input) || !session.canAddOutput(&output) {
                leave(Some("no-microphone"));
            }
            let sound = Sound::alloc().set_ivars(Ear {
                request: Mutex::new(None),
                begun: Instant::now(),
                last: AtomicU64::new(0),
                level: AtomicU64::new(0),
                listening: AtomicBool::new(false),
            });
            let sound: Retained<Sound> = msg_send![super(sound), init];
            let queue = DispatchQueue::new("dev.sorodriguezz.consoleflow.voice", None);
            output.setSampleBufferDelegate_queue(Some(ProtocolObject::from_ref(&*sound)), Some(&queue));
            session.addInput(&input);
            session.addOutput(&output);
            let mut live = Live {
                recognizer,
                session: session.clone(),
                sound,
                task: None,
                heard: Heard::default(),
                turn: 0,
                since: Instant::now(),
                failed: 0,
                stopping: false,
            };
            begin(&mut live);
            LIVE.set(Some(live));
            session.startRunning();
        }
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(1));
            DispatchQueue::main().exec_async(|| {
                let deaf = with(|live| {
                    let ear = live.sound.ivars();
                    !live.stopping && ear.now().saturating_sub(ear.last.load(Relaxed)) > DEAF.as_millis() as u64
                });
                if deaf == Some(true) {
                    with(|live| give(live.heard.close()));
                    leave(Some("no-microphone"));
                }
            });
        });
    }

    pub fn dictate(language: &str, mic: &str) -> i32 {
        #[cfg(debug_assertions)]
        answer_for_itself();
        std::thread::spawn(|| {
            for line in std::io::stdin().lock().lines().map_while(|line| line.ok()) {
                if line.trim() == "stop" {
                    DispatchQueue::main().exec_async(stop);
                }
            }
            // Whoever started it is gone.
            std::process::exit(0);
        });
        if recognizer(language).is_none() {
            leave(Some("no-language"));
        }
        let (language, mic) = (language.to_string(), mic.to_string());
        let microphone = move || {
            let (language, mic) = (language.clone(), mic.clone());
            let answer = RcBlock::new(move |yes: Bool| {
                if !yes.as_bool() {
                    leave(Some("mic-denied"));
                }
                let (language, mic) = (language.clone(), mic.clone());
                DispatchQueue::main().exec_async(move || listen(&language, &mic));
            });
            // SAFETY: the block may be called from any thread, and only takes text with it.
            unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(audio(), &answer) };
        };
        // SAFETY: the same.
        unsafe {
            let known = SFSpeechRecognizer::authorizationStatus()
                != SFSpeechRecognizerAuthorizationStatus::NotDetermined
                && AVCaptureDevice::authorizationStatusForMediaType(audio()) != AVAuthorizationStatus::NotDetermined;
            if !known {
                say(json!({ "kind": "asking" }));
            }
            let answer = RcBlock::new(move |answer: SFSpeechRecognizerAuthorizationStatus| {
                if answer != SFSpeechRecognizerAuthorizationStatus::Authorized {
                    leave(Some("speech-denied"));
                }
                microphone();
            });
            SFSpeechRecognizer::requestAuthorization(&answer);
        }
        loop {
            NSRunLoop::mainRunLoop().run();
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(said: &[(&str, bool)]) -> (Vec<String>, String) {
        let mut heard = Heard::default();
        let done = said.iter().filter_map(|(text, ended)| heard.hear(text, *ended)).collect();
        (done, heard.now)
    }

    #[test]
    fn what_is_corrected_is_one_piece() {
        let said = [("Haz", false), ("Has un", false), ("Haz un commit", false), ("Haz un commit.", true)];
        assert_eq!(all(&said), (vec!["Haz un commit.".into()], String::new()));
    }

    #[test]
    fn after_a_pause_it_starts_again_or_goes_on_and_nothing_is_said_twice() {
        let again = [("Abre el archivo.", true), ("Y", false), ("Y corre las pruebas.", true)];
        let on = [
            ("Abre el archivo.", true),
            ("Abre el archivo. Y", false),
            ("Abre el archivo. Y corre las pruebas.", true),
        ];
        for said in [again, on] {
            assert_eq!(all(&said).0, ["Abre el archivo.", "Y corre las pruebas."]);
        }
        // Without having said that it was done with the first one.
        let quiet = [("Abre el archivo de ajustes", false), ("Y", false), ("Y corre", false)];
        assert_eq!(all(&quiet), (vec!["Abre el archivo de ajustes".into()], "Y corre".into()));
        assert_eq!(
            all(&[("Abre el archivo de ajustes", false), ("Corre", true)]).0,
            ["Abre el archivo de ajustes Corre"]
        );
    }

    #[test]
    fn a_silence_takes_nothing_away() {
        assert_eq!(all(&[("Revisa esto", false), ("", false)]), (vec![], "Revisa esto".into()));
        assert_eq!(all(&[("Revisa esto", false), ("", true)]).0, ["Revisa esto"]);
        assert_eq!(all(&[("", true)]), (vec![], String::new()));
        // The same word twice, and a longer one that begins like it.
        assert_eq!(all(&[("Sí", true), ("Siempre", true)]).0, ["Sí", "Siempre"]);
        assert_eq!(all(&[("Si", true), ("Siempre", true)]).0, ["Si", "Siempre"]);
    }
}
