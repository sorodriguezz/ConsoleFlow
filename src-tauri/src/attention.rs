//! What is waiting for the user, in every session.
//!
//! A notice is named by *what happened* — session, run, request and kind — and never by its text: the
//! same event told twice is one notice, and two requests that read the same are two. Once resolved it
//! stays resolved: a late copy of the event does not bring it back.
//!
//! Permission is only ever asked by an adapter that received a real request (`ask`). The window can
//! report what it saw in a terminal, but `report` refuses the kinds that carry an approval.

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::contracts::{Approval, ToolRequest};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Permission,
    Question,
    MaybeWaiting,
    Finished,
    Failed,
    LongCommand,
    Info,
}

/// How far the signal can be trusted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Certainty {
    /// A protocol or an official hook said it.
    Structured,
    /// A shell mark or a process that ended.
    Observed,
    /// Text a program printed about itself.
    Untrusted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Open,
    Resolved,
}

/// Where a notice comes from, which is also the way back to it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub project_id: String,
    /// The pane or conversation: stable while it is moved, renamed or restored.
    pub session_id: String,
    pub run_id: String,
    pub request_id: Option<String>,
    /// `claude`, `shell`, `terminal`.
    pub origin: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    pub id: String,
    #[serde(flatten)]
    pub source: Source,
    pub kind: Kind,
    pub certainty: Certainty,
    pub title: String,
    pub created_at: i64,
    pub state: State,
    pub how: Option<String>,
    pub seen: bool,
    pub request: Option<ToolRequest>,
    /// Must come back with the answer: it is the action that was on screen, and no other.
    pub fingerprint: Option<String>,
    /// A block of the terminal to go to.
    pub block_id: Option<String>,
    /// The user took it off the list. It stays here to recognise a late copy of it.
    #[serde(skip)]
    cleared: bool,
}

type Key = (String, String, Option<String>, Kind);

#[derive(Default)]
struct Inner {
    notices: VecDeque<Notice>,
    keys: HashMap<Key, String>,
    waiting: HashMap<String, oneshot::Sender<Approval>>,
}

type Listener = Box<dyn Fn(&[Notice], Option<&Notice>) + Send + Sync>;

#[derive(Default)]
pub struct Attention {
    inner: Mutex<Inner>,
    listener: std::sync::OnceLock<Listener>,
}

/// Closed notices kept to recognise late copies and to show what happened.
const KEEP: usize = 200;

pub fn fingerprint(request: &ToolRequest) -> String {
    hex::encode(Sha256::digest(serde_json::to_vec(request).unwrap_or_default()))
}

impl Attention {
    pub fn listen(&self, listener: Listener) {
        let _ = self.listener.set(listener);
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn tell(&self, inner: MutexGuard<'_, Inner>, added: Option<&str>) {
        let all: Vec<Notice> = inner.notices.iter().filter(|n| !n.cleared).cloned().collect();
        drop(inner);
        if let Some(listener) = self.listener.get() {
            listener(&all, added.and_then(|id| all.iter().find(|n| n.id == id)));
        }
    }

    pub fn list(&self) -> Vec<Notice> {
        self.lock().notices.iter().filter(|n| !n.cleared).cloned().collect()
    }

    fn add(
        &self,
        source: Source,
        kind: Kind,
        certainty: Certainty,
        title: String,
        request: Option<ToolRequest>,
        block_id: Option<String>,
        waiting: Option<oneshot::Sender<Approval>>,
    ) -> Option<Notice> {
        let mut inner = self.lock();
        let key = (source.session_id.clone(), source.run_id.clone(), source.request_id.clone(), kind);
        if inner.keys.contains_key(&key) {
            return None;
        }
        let notice = Notice {
            id: uuid::Uuid::new_v4().to_string(),
            fingerprint: request.as_ref().map(fingerprint),
            source,
            kind,
            certainty,
            title: title.chars().filter(|c| !c.is_control()).take(200).collect(),
            created_at: crate::db::now(),
            state: State::Open,
            how: None,
            seen: false,
            request,
            block_id,
            cleared: false,
        };
        inner.keys.insert(key, notice.id.clone());
        if let Some(waiting) = waiting {
            inner.waiting.insert(notice.id.clone(), waiting);
        }
        inner.notices.push_back(notice.clone());
        if inner.notices.len() > KEEP {
            // What is still open is never dropped to make room.
            if let Some(at) = inner.notices.iter().position(|n| n.state == State::Resolved || n.request.is_none()) {
                if let Some(old) = inner.notices.remove(at) {
                    inner.keys.retain(|_, id| *id != old.id);
                }
            }
        }
        let id = notice.id.clone();
        self.tell(inner, Some(&id));
        Some(notice)
    }

    /// A real request, and the answer to it. The receiver fails if it is resolved without one.
    pub fn ask(
        &self,
        source: Source,
        title: String,
        request: ToolRequest,
    ) -> Option<(Notice, oneshot::Receiver<Approval>)> {
        let (tx, rx) = oneshot::channel();
        self.add(source, Kind::Permission, Certainty::Structured, title, Some(request), None, Some(tx)).map(|n| (n, rx))
    }

    /// A permission that can only be given where it was asked, such as a program's own prompt.
    pub fn point(&self, source: Source, kind: Kind, title: String, request: Option<ToolRequest>) -> Option<Notice> {
        self.add(source, kind, Certainty::Structured, title, request, None, None)
    }

    pub fn report(
        &self,
        source: Source,
        kind: Kind,
        certainty: Certainty,
        title: String,
        block_id: Option<String>,
    ) -> Result<Option<Notice>, String> {
        if matches!(kind, Kind::Permission | Kind::Question) || certainty == Certainty::Structured {
            return Err("only an adapter with a real request can ask for permission".into());
        }
        Ok(self.add(source, kind, certainty, title, None, block_id, None))
    }

    /// The user's answer. Once: a second one, or one about an action that is no longer the one on
    /// screen, does nothing.
    pub fn answer(&self, id: &str, shown: &str, approval: Approval) -> Result<(), String> {
        let mut inner = self.lock();
        let notice = inner.notices.iter_mut().find(|n| n.id == id).ok_or("that request is gone")?;
        if notice.state == State::Resolved {
            return Err("that request was already resolved".into());
        }
        if notice.fingerprint.as_deref() != Some(shown) {
            return Err("the action changed: review it again".into());
        }
        let Some(waiting) = inner.waiting.remove(id) else {
            return Err("that request is answered in its own terminal".into());
        };
        let how = if matches!(approval, Approval::Deny { .. }) { "denied" } else { "allowed" };
        let delivered = waiting.send(approval).is_ok();
        close(&mut inner, id, if delivered { how } else { "expired" });
        self.tell(inner, None);
        if delivered {
            Ok(())
        } else {
            Err("whoever asked is no longer waiting".into())
        }
    }

    /// Resolved elsewhere: in the program's own prompt, by its end, or because it stopped mattering.
    pub fn resolve(&self, id: &str, how: &str) {
        let mut inner = self.lock();
        if close(&mut inner, id, how) {
            self.tell(inner, None);
        }
    }

    /// Everything of a session that asks for something, for instance because it ended.
    pub fn resolve_where(&self, how: &str, which: impl Fn(&Notice) -> bool) {
        let mut inner = self.lock();
        let ids: Vec<String> =
            inner.notices.iter().filter(|n| n.state == State::Open && which(n)).map(|n| n.id.clone()).collect();
        for id in &ids {
            close(&mut inner, id, how);
        }
        if !ids.is_empty() {
            self.tell(inner, None);
        }
    }

    /// Taken off the tray without an answer. A request whose agent is waiting here cannot be: it would
    /// be left waiting for an answer nobody can give any more.
    pub fn dismiss(&self, id: &str) -> Result<(), String> {
        if self.lock().waiting.contains_key(id) {
            return Err("that request needs an answer".into());
        }
        self.resolve(id, "dismissed");
        Ok(())
    }

    /// Off the list: that one, if it is over, or all that are over and the news. What asks for something stays until
    /// it is answered. Says which ones went.
    pub fn clear(&self, id: Option<&str>) -> Vec<String> {
        let mut inner = self.lock();
        let mut gone = vec![];
        for notice in inner.notices.iter_mut().filter(|n| !n.cleared && id.is_none_or(|id| n.id == id)) {
            let asks = matches!(notice.kind, Kind::Permission | Kind::Question);
            if notice.state == State::Open && (asks || id.is_some()) {
                continue;
            }
            if notice.state == State::Open {
                notice.state = State::Resolved;
                notice.how = Some("dismissed".into());
            }
            notice.seen = true;
            notice.cleared = true;
            gone.push(notice.id.clone());
        }
        if !gone.is_empty() {
            self.tell(inner, None);
        }
        gone
    }

    /// The user looked at it. News is over by being seen; a request is not.
    pub fn seen(&self, session: &str) {
        let mut inner = self.lock();
        let mut changed = false;
        for notice in inner.notices.iter_mut().filter(|n| n.source.session_id == session) {
            changed |= !notice.seen;
            notice.seen = true;
            if !matches!(notice.kind, Kind::Permission | Kind::Question) && notice.state == State::Open {
                notice.state = State::Resolved;
                notice.how = Some("seen".into());
            }
        }
        if changed {
            self.tell(inner, None);
        }
    }
}

fn close(inner: &mut Inner, id: &str, how: &str) -> bool {
    inner.waiting.remove(id);
    match inner.notices.iter_mut().find(|n| n.id == id && n.state == State::Open) {
        Some(notice) => {
            notice.state = State::Resolved;
            notice.how = Some(how.into());
            notice.seen = true;
            true
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from(session: &str, run: &str, request: Option<&str>) -> Source {
        Source {
            project_id: "p".into(),
            session_id: session.into(),
            run_id: run.into(),
            request_id: request.map(str::to_string),
            origin: "test".into(),
        }
    }
    fn action(text: &str) -> ToolRequest {
        ToolRequest {
            tool: "Bash".into(),
            action: text.into(),
            arguments: serde_json::json!({ "command": text }),
            cwd: "/w".into(),
            reason: None,
            diff: None,
            can_remember: false,
        }
    }

    #[test]
    fn a_repeated_event_is_one_and_identical_requests_are_two() {
        let tray = Attention::default();
        let (_, _a) = tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).unwrap();
        assert!(tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).is_none());
        let (_, _b) = tray.ask(from("s", "r", Some("2")), "x".into(), action("ls")).unwrap();
        assert_eq!(tray.list().len(), 2);
    }

    #[test]
    fn what_is_over_and_the_news_are_cleared_and_requests_stay() {
        let tray = Attention::default();
        let news =
            |run: &str| tray.report(from("s", run, None), Kind::LongCommand, Certainty::Observed, "x".into(), None);
        let (first, second) = (news("1").unwrap().unwrap(), news("2").unwrap().unwrap());
        let (asked, _answer) = tray.ask(from("s", "3", Some("1")), "x".into(), action("ls")).unwrap();
        assert!(tray.clear(Some(&first.id)).is_empty(), "it is not over yet");
        tray.resolve(&first.id, "seen");
        assert_eq!(tray.clear(Some(&first.id)), [first.id]);
        assert_eq!(tray.clear(None), [second.id]);
        assert_eq!(tray.list().into_iter().map(|n| n.id).collect::<Vec<_>>(), [asked.id]);
        assert!(news("1").unwrap().is_none(), "a late copy does not bring it back");
    }

    #[test]
    fn an_answer_is_given_once_and_only_to_what_was_on_screen() {
        let tray = Attention::default();
        let (notice, mut answer) = tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).unwrap();
        let other = fingerprint(&action("rm -rf /"));
        assert!(tray.answer(&notice.id, &other, Approval::Allow).is_err());
        assert!(answer.try_recv().is_err());
        let shown = notice.fingerprint.unwrap();
        tray.answer(&notice.id, &shown, Approval::Allow).unwrap();
        assert_eq!(answer.try_recv().unwrap(), Approval::Allow);
        assert!(tray.answer(&notice.id, &shown, Approval::AllowSession).is_err());
    }

    #[test]
    fn an_old_notice_never_answers_a_new_request_and_does_not_come_back() {
        let tray = Attention::default();
        let (old, old_answer) = tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).unwrap();
        tray.resolve(&old.id, "cli");
        assert!(old_answer.blocking_recv().is_err());
        let (_, mut new_answer) = tray.ask(from("s", "r", Some("2")), "x".into(), action("ls")).unwrap();
        assert!(tray.answer(&old.id, old.fingerprint.as_deref().unwrap(), Approval::AllowSession).is_err());
        assert!(new_answer.try_recv().is_err());
        assert!(tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).is_none(), "a late copy reopened it");
    }

    #[test]
    fn what_a_terminal_prints_cannot_ask_for_permission() {
        let tray = Attention::default();
        for (kind, certainty) in [
            (Kind::Permission, Certainty::Untrusted),
            (Kind::Question, Certainty::Observed),
            (Kind::Info, Certainty::Structured),
        ] {
            assert!(tray.report(from("s", "r", None), kind, certainty, "Approve?".into(), None).is_err());
        }
        let hint = tray.report(from("s", "r", None), Kind::Info, Certainty::Untrusted, "a\u{1b}[31mb".into(), None);
        assert_eq!(hint.unwrap().unwrap().title, "a[31mb");
        assert!(tray.list().iter().all(|n| n.request.is_none()));
    }

    #[test]
    fn looking_closes_news_and_not_requests() {
        let tray = Attention::default();
        let (_, _answer) = tray.ask(from("s", "r", Some("1")), "x".into(), action("ls")).unwrap();
        tray.report(from("s", "r", None), Kind::Finished, Certainty::Observed, "x".into(), None).unwrap();
        tray.seen("s");
        let open: Vec<_> = tray.list().into_iter().filter(|n| n.state == State::Open).map(|n| n.kind).collect();
        assert_eq!(open, [Kind::Permission]);
    }

    #[test]
    fn the_tray_is_bounded_and_open_requests_survive() {
        let tray = Attention::default();
        let (first, _answer) = tray.ask(from("s", "r", Some("first")), "x".into(), action("ls")).unwrap();
        for n in 0..KEEP * 2 {
            tray.report(from("s", &n.to_string(), None), Kind::Finished, Certainty::Observed, "x".into(), None)
                .unwrap();
        }
        let all = tray.list();
        assert!(all.len() <= KEEP + 1);
        assert!(all.iter().any(|n| n.id == first.id));
    }
}
