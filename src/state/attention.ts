import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import type { AgentStatus, Notice } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { coversTerminals } from "./editor";
import { type Settings, settings, useSettings } from "./settings";
import { focusPane, listeners, noteConversation, projectOf, toast, useWorkspace, visiblePanes } from "./workspace";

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
  if (n.kind === "info") plain.title = t("Una sesión envió un aviso", "A session sent a notice");
  return detail ? { title: describe(n), body: (n.request?.action ?? detailOf(n)).slice(0, 120) || project } : { title: describe(plain), body: project };
}

const inFront = (sessionId: string) => {
  const s = useWorkspace.getState();
  return s.windowFocused && !coversTerminals() && visiblePanes(s).includes(sessionId);
};

async function arrived(n: Notice) {
  if (inFront(n.sessionId)) {
    // It is on screen: saying it again would be noise. A request stays in the tray until answered.
    if (!needsAnswer(n)) void ipc.noticesSeen(n.sessionId);
    return;
  }
  const s = settings();
  if (!s.notify || isQuiet(s, new Date())) return;
  const { title, body } = notificationText(n, projectOf(n.projectId)?.name ?? "", s.notifyDetail);
  const shown = !useWorkspace.getState().windowFocused && (await ipc.notifyNative(n.id, title, body, s.sound).catch(() => false));
  if (!shown) toast(describe(n), { label: t("Ir", "Go"), run: () => void goTo(n.id) });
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
    focusPane(n.sessionId);
    if (n.blockId) (await import("../term/term")).terms.get(n.sessionId)?.goTo(n.blockId);
  } else {
    // Its pane was closed: what is left is the notice.
    useSettings.getState().set("inspector", true);
    useWorkspace.setState({ inspectorTab: "notices" });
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
  listeners.bell = (pane) => {
    if (!pane.agent || useWorkspace.getState().statuses[pane.id]) return;
    // One per minute at most: some programs ring at every key.
    report(pane, `bell-${Math.floor(Date.now() / 60_000)}`, "maybeWaiting", "untrusted", pane.profile.name, null, pane.agent);
  };
  listeners.exit = (pane) => {
    if (!pane.agent) return;
    void import("../term/term").then(({ terms }) => {
      const exit = terms.get(pane.id)?.snapshot().exit;
      const failed = exit?.exitCode !== 0;
      report(pane, `exit-${Date.now()}`, failed ? "failed" : "finished", "observed", pane.profile.name, null, pane.agent as string);
    });
  };
  const finished = listeners.finished;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    const took = (block.endedAt ?? 0) - block.startedAt;
    if (took < settings().longCommandSeconds * 1000) return;
    report(pane, block.id, block.exit ? "failed" : "longCommand", "observed", block.command.split("\n")[0], block.id, "shell");
  };
}
