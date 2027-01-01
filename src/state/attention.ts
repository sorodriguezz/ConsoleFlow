import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import { create } from "zustand";
import { chime, type Says } from "../lib/chime";
import type { AgentStatus, Notice } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { coversTerminals, useEditor } from "./editor";
import { type FlashLook, type Settings, settings } from "./settings";
import { focusPane, listeners, noteConversation, projectOf, listed, toast, useWorkspace, visiblePanes, workingSince } from "./workspace";

export const useNotices = create<{ all: Notice[] }>(() => ({ all: [] }));

/** What needs an answer first, and among equals the oldest. */
export const pendingOf = (all: Notice[]) =>
  all.filter((n) => n.state === "open").sort((a, b) => Number(needsAnswer(b)) - Number(needsAnswer(a)) || a.createdAt - b.createdAt);
export const needsAnswer = (n: Notice) => n.kind === "permission" || n.kind === "question";

/** Who it is about. Claude's hooks say what they want in `title`, not who. */
const who = (n: Notice) => (n.origin === "claude" ? "Claude Code" : n.title);

export function describe(n: Notice): string {
  const name = who(n);
  switch (n.kind) {
    case "permission":
      if (n.origin === "secret") return t(`Un comando quiere usar ${name}`, `A command wants to use ${name}`);
      return t(`${name} pide permiso`, `${name} asks for permission`);
    case "question":
      return t(`${name} tiene una pregunta`, `${name} has a question`);
    case "maybeWaiting":
      return t(`${name} quizá te espera`, `${name} may be waiting for you`);
    case "finished":
      return t(`${name} terminó`, `${name} finished`);
    case "failed":
      return t(`${name} falló`, `${name} failed`);
    case "longCommand":
      return t(`Terminó: ${name}`, `Finished: ${name}`);
    case "info":
      return n.title;
  }
}

/** The same in a word or two, under the name of who it was. */
export function brieflyOf(n: Notice): string {
  switch (n.kind) {
    case "permission":
      return t("Pidió permiso", "Asked for permission");
    case "question":
      return t("Preguntó", "Asked something");
    case "maybeWaiting":
      return t("Llamó la atención", "Called for attention");
    case "failed":
      return t("Falló", "Failed");
    case "info":
      return n.title;
    default:
      return t("Terminó", "Finished");
  }
}

/** Whether something of a session has not been read: it ended, or left a notice, and nobody has been there since. */
export const isUnread = (all: Notice[], id: string) => all.some((n) => n.state === "open" && n.sessionId === id && !needsAnswer(n));

export type News = { id: string; state: "asks" | "failed" | "done" };
/** What those sessions have to say, each once: who waits for an answer, then what failed, then what ended; and the oldest
 *  first. One that is at work again has no news of having ended. */
export function newsOf(all: Notice[], ids: string[], atWork: (id: string) => boolean = () => false): News[] {
  const open = all.filter((n) => n.state === "open").sort((a, b) => a.createdAt - b.createdAt);
  const said = open.flatMap((n): News[] => {
    if (!ids.includes(n.sessionId)) return [];
    const state = needsAnswer(n) ? "asks" : n.kind === "failed" ? "failed" : "done";
    return state === "done" && atWork(n.sessionId) ? [] : [{ id: n.sessionId, state }];
  });
  const first = (["asks", "failed", "done"] as const).flatMap((state) => said.filter((one) => one.state === state));
  return first.filter((one, at) => first.findIndex((other) => other.id === one.id) === at);
}

/** The same, as it changes. */
export function useNews(ids: string[]): News[] {
  const busy = useWorkspace((s) => ids.filter((id) => workingSince(s, id) !== null).join(" ")).split(" ");
  const said = useNotices((s) => newsOf(s.all, ids, (id) => busy.includes(id)).map((one) => `${one.id} ${one.state}`).join("|"));
  return said === "" ? [] : said.split("|").map((one) => ({ id: one.split(" ")[0], state: one.split(" ")[1] as News["state"] }));
}

/** The question, or why it failed. Only inside the app, or outside if the user asked for the detail. */
export function detailOf(n: Notice): string {
  if (n.kind === "question" && n.title === "ExitPlanMode") return t("Quiere que revises su plan.", "It wants you to review its plan.");
  return (n.kind === "question" || n.kind === "failed") && n.title !== who(n) ? n.title : "";
}

/** Whether this is a moment not to interrupt. `22:00` to `08:00` goes past midnight. */
export function isQuiet(s: Pick<Settings, "quiet" | "mutedUntil">, now: Date): boolean {
  if (s.mutedUntil > now.getTime()) return true;
  if (!s.quiet.on) return false;
  const minutes = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
  const [from, to, at] = [minutes(s.quiet.from), minutes(s.quiet.to), now.getHours() * 60 + now.getMinutes()];
  return from <= to ? at >= from && at < to : at >= from || at < to;
}

/** What a notification says outside the app: who and in which project. Neither paths nor commands,
 *  unless the user asked for them. */
export function notificationText(n: Notice, project: string, detail: boolean): { title: string; body: string } {
  const plain = { ...n, title: n.kind === "longCommand" || (n.origin === "shell" && n.kind === "failed") ? t("un comando", "a command") : n.title };
  if (n.origin === "secret") plain.title = t("un secreto", "a secret");
  if (n.kind === "info") plain.title = t("Una sesión envió un aviso", "A session sent a notice");
  return detail ? { title: describe(n), body: (n.request?.action ?? detailOf(n)).slice(0, 120) || project } : { title: describe(plain), body: project };
}

const inFront = (sessionId: string) => {
  const s = useWorkspace.getState();
  return s.windowFocused && !coversTerminals() && visiblePanes(s).includes(sessionId);
};

/** How many times each place lit up, by terminal, or the whole window: each one starts the light again. */
export const useFlash = create<Record<string, { times: number; look: FlashLook }>>(() => ({}));
/** With the look of that moment: choosing another does not light it again by itself. */
const light = (where: string) => useFlash.setState((all) => ({ [where]: { times: (all[where]?.times ?? 0) + 1, look: settings().flashLook } }));
/** To see it from the settings, that are over the terminals: there, the light of a terminal is on their own page. */
export const showFlash = () => light(settings().flashPlace === "pane" ? "settings" : "window");
const lit = new Map<string, number>();
/** An agent finished in that terminal. Several at once in the same place are one light. With its pane chosen, one that is not in
 *  sight has nowhere to light up: its row in the list says it. Without that list, it is the whole window that does. */
export function flash(id: string) {
  const s = settings();
  const where = s.flashPlace === "pane" && (listed() || (useWorkspace.getState().focusMode && visiblePanes().includes(id))) ? id : "window";
  if (!s.flash || isQuiet(s, new Date()) || Date.now() - (lit.get(where) ?? 0) < 1500) return;
  if (where === id && !visiblePanes().includes(id)) return;
  lit.set(where, Date.now());
  light(where);
}

/** The terminals that rang: how many times, to light up again, and whether nobody has been there since. */
export const useBells = create<Record<string, { times: number; unseen: boolean }>>(() => ({}));
let rang = 0;
function ring(id: string) {
  const s = settings();
  // Some programs ring at every key.
  if (!s.bell || Date.now() - rang < 250) return;
  rang = Date.now();
  useBells.setState((all) => ({ [id]: { times: (all[id]?.times ?? 0) + 1, unseen: !inFront(id) } }));
  bounce();
}
/** The icon calls once, when another app is in front. The system does nothing with ours already there. */
function bounce() {
  const s = settings();
  if (s.bounce && !isQuiet(s, new Date()) && !useWorkspace.getState().windowFocused) void getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {});
}
const heard = () => {
  // News is read by having its terminal in front, however it got there.
  const news = new Set(useNotices.getState().all.filter((n) => n.state === "open" && !needsAnswer(n)).map((n) => n.sessionId));
  for (const id of news) if (inFront(id)) void ipc.noticesSeen(id);
  const now = useBells.getState();
  const seen = Object.keys(now).filter((id) => now[id].unseen && inFront(id));
  if (seen.length > 0) useBells.setState(Object.fromEntries(seen.map((id) => [id, { ...now[id], unseen: false }])));
};

/** Whether the system still has to sound: only if it could not be done here. */
export async function sound(says: Says, looking: boolean): Promise<boolean> {
  const s = settings();
  if (!s.sound || isQuiet(s, new Date()) || (looking && !s.soundAlways)) return false;
  return !(await chime(says, s.soundTone, s.soundLevel).catch(() => false));
}

async function arrived(n: Notice) {
  if (needsAnswer(n) || n.kind === "finished") bounce();
  if (n.kind === "finished") flash(n.sessionId);
  const missing = sound(needsAnswer(n) || n.kind === "failed" || n.kind === "maybeWaiting" ? "asks" : "ends", inFront(n.sessionId));
  if (inFront(n.sessionId)) {
    // It is on screen: saying it again would be noise. A request stays in the tray until answered.
    if (!needsAnswer(n)) void ipc.noticesSeen(n.sessionId);
    return;
  }
  const s = settings();
  if (!s.notify || isQuiet(s, new Date())) return;
  const { title, body } = notificationText(n, projectOf(n.projectId)?.name ?? "", s.notifyDetail);
  const shown = !useWorkspace.getState().windowFocused && (await ipc.notifyNative(n.id, title, body, await missing).catch(() => false));
  // What ended lights up its row and its tab: no words over the rest for that.
  if (!shown && n.kind !== "finished" && n.kind !== "longCommand") toast(describe(n), { label: t("Ir", "Go"), run: () => void goTo(n.id) });
}

/** What ended meanwhile in the panes that are in sight is seen on coming back. A request stays until it is answered. */
export function cameBack(focused: boolean) {
  useWorkspace.setState({ windowFocused: focused });
  if (focused && !coversTerminals()) for (const id of visiblePanes()) void ipc.noticesSeen(id);
}

/** To the exact pane it came from, and to the block if there is one. */
export async function goTo(id: string) {
  const n = useNotices.getState().all.find((one) => one.id === id);
  if (!n) return;
  const { panes } = useWorkspace.getState();
  if (panes[n.sessionId]) {
    useWorkspace.setState({ noticesOpen: false });
    focusPane(n.sessionId);
    if (n.blockId) (await import("../term/term")).terms.get(n.sessionId)?.goTo(n.blockId);
  } else {
    // Its pane was closed: what is left is the notice.
    useWorkspace.setState({ noticesOpen: true });
  }
  if (!needsAnswer(n)) void ipc.noticesSeen(n.sessionId);
}
export function goToNext() {
  const next = pendingOf(useNotices.getState().all)[0];
  if (next) void goTo(next.id);
  else toast(t("No hay nada pendiente.", "Nothing is waiting."));
}

export function startAttention() {
  void ipc.notices().then((all) => useNotices.setState({ all }));
  void listen<{ all: Notice[]; added: string | null }>("attention", ({ payload }) => {
    useNotices.setState({ all: payload.all });
    const added = payload.added && payload.all.find((n) => n.id === payload.added);
    if (added) void arrived(added);
    void getCurrentWindow()
      .setBadgeCount(payload.all.filter((n) => n.state === "open" && needsAnswer(n)).length || undefined)
      .catch(() => {});
  });
  void listen<string>("notice:open", ({ payload }) => void goTo(payload));
  void listen<AgentStatus>("agent:status", ({ payload }) => {
    if (payload.conversation) noteConversation(payload.sessionId, payload.conversation);
    useWorkspace.setState((s) => {
      const id = payload.sessionId;
      const statuses = { ...s.statuses, [id]: payload };
      if (payload.edits.length === 0) return { statuses };
      return { statuses, turns: { ...s.turns, [id]: [payload, ...(s.turns[id] ?? []).filter((one) => one.runId !== payload.runId)].slice(0, 40) } };
    });
  });
  void getCurrentWindow().onFocusChanged(({ payload }) => cameBack(payload));

  const report = (pane: { id: string; projectId: string }, run: string, kind: Notice["kind"], certainty: Notice["certainty"], title: string, block: string | null, origin: string) =>
    void ipc.noticeReport({ projectId: pane.projectId, sessionId: pane.id, runId: run, requestId: null, origin }, kind, certainty, title, block);
  listeners.notification = (pane, text) => {
    // Agents with hooks already said it, and better.
    if (useWorkspace.getState().statuses[pane.id]) return;
    report(pane, crypto.randomUUID(), "info", "untrusted", text, null, "terminal");
  };
  useWorkspace.subscribe(heard);
  // Putting the editor away leaves the terminals in sight.
  useEditor.subscribe(heard);
  listeners.bell = (pane) => {
    ring(pane.id);
    if (!pane.agent || useWorkspace.getState().statuses[pane.id]) return;
    // One per minute at most: some programs ring at every key.
    report(pane, `bell-${Math.floor(Date.now() / 60_000)}`, "maybeWaiting", "untrusted", pane.profile.name, null, pane.agent);
  };
  listeners.exit = (pane) => {
    if (!pane.agent || useWorkspace.getState().statuses[pane.id]) return;
    void import("../term/term").then(({ terms }) => {
      const exit = terms.get(pane.id)?.snapshot().exit;
      if (!exit) return;
      const failed = exit.exitCode !== 0 || exit.signal !== null;
      report(pane, `exit-${Date.now()}`, failed ? "failed" : "finished", "observed", pane.profile.name, null, pane.agent as string);
    });
  };
  const finished = listeners.finished;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    if (pane.remote || pane.job) return;
    void ipc.termWaitForJobs(pane.id, block.startedAt).then((endedAt) => {
      if (endedAt === null || endedAt - block.startedAt < settings().longCommandSeconds * 1000) return;
      report(pane, block.id, block.exit ? "failed" : "longCommand", "observed", block.command.split("\n")[0], block.id, "shell");
    }).catch(() => {});
  };
}
