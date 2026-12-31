import { create } from "zustand";
import type { Answer } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { agentOf } from "../state/plans";
import { settings, useSettings } from "../state/settings";
import { accountOf } from "../state/whose";
import { LAST, listeners, noteReader, type Pane, toast, useWorkspace, workingSince } from "../state/workspace";
import { terms } from "../term/term";
import { type Doc, read } from "./document";
import { isLong, type Mode, type ReaderSettings, type Wish } from "./looks";

/**
 * The answers that can be read in another way: which ones there are in each terminal, and how each one is shown.
 *
 * It only looks. An agent that ends its turn leaves its answer in its own record (`src-tauri/src/answers.rs`), and it is
 * read from there: nothing goes between a program and its terminal, and nothing is sent to it. With Reader Mode off, nothing
 * here does anything.
 */
export interface Shown {
  agent: string;
  conversation: string;
  /** As they were written, and never changed. */
  all: readonly Answer[];
  at: number;
  /** The ones that were asked to be shown in some way. */
  modes: Record<string, Mode>;
  /** The last one is of the turn that ended last. If not, it is only shown when somebody asks. */
  live: boolean;
  /** A piece of the terminal, chosen by hand. It is not known to be an answer. */
  picked: Answer | null;
}
interface Store {
  shown: Record<string, Shown>;
  /** What could not be shown: the terminal has it. */
  broken: Record<string, boolean>;
}
export const useReader = create<Store>(() => ({ shown: {}, broken: {} }));

/** The ones whose record is known how to be read. */
export const READABLE = ["claude", "codex", "agy"];

const docs = new WeakMap<Answer, Doc>();
/** Read once, and forgotten with its answer. */
export function docOf(answer: Answer): Doc {
  const doc = docs.get(answer) ?? read(answer.text);
  docs.set(answer, doc);
  return doc;
}

export const wishOf = (pane: Pane | undefined, s: ReaderSettings = settings().reader): Wish => (s.own && pane?.reader) || s.mode;
export const answerIn = (shown: Shown | undefined): Answer | undefined => shown && (shown.picked ?? shown.all[shown.at]);
/** What was asked for this answer; if nothing, for its session; if nothing, for all. */
export function modeOf(shown: Shown, answer: Answer, wish: Wish, s: ReaderSettings, broken: boolean): Mode {
  if (broken) return "original";
  const own = shown.modes[answer.id];
  if (own) return own;
  if (shown.picked) return "smart";
  return wish === "auto" ? (isLong(docOf(answer), s) ? "smart" : "original") : wish;
}
/** At rest: neither working nor waiting for something to be answered. */
export const isResting = (s: Pick<ReturnType<typeof useWorkspace.getState>, "statuses" | "observed">, id: string) => (s.statuses[id] ? s.statuses[id].state === "ready" : s.observed[id] === null);

const change = (id: string, next: (was: Shown) => Partial<Shown>) => useReader.setState((s) => (s.shown[id] ? { shown: { ...s.shown, [id]: { ...s.shown[id], ...next(s.shown[id]) } } } : s));
export function setMode(id: string, mode: Mode) {
  const answer = answerIn(useReader.getState().shown[id]);
  if (!answer) return;
  if (mode === "original" && useReader.getState().shown[id].picked) return change(id, () => ({ picked: null }));
  if (mode !== "original") useReader.setState((s) => ({ broken: { ...s.broken, [answer.id]: false } }));
  change(id, (was) => ({ live: true, modes: { ...was.modes, [answer.id]: mode } }));
}
/** For the ones to come in that session, and for the one in sight. */
export function setWish(id: string, wish: Wish | undefined) {
  noteReader(id, wish);
  change(id, (was) => {
    const { [was.all[was.at]?.id ?? ""]: _was, ...modes } = was.modes;
    return { modes, picked: null };
  });
  // Chosen once it had finished, it is for that one too.
  const all = useWorkspace.getState();
  if (wish && wish !== "original" && !answerIn(useReader.getState().shown[id]) && isResting(all, id)) void look(id, null);
}
export const step = (id: string, by: number) => change(id, (was) => ({ at: Math.max(0, Math.min(was.all.length - 1, was.at + by)), modes: carried(was, by) }));
/** Going from one to the next, it goes on being read the same way. */
function carried(was: Shown, by: number): Record<string, Mode> {
  const [from, to] = [was.all[was.at], was.all[was.at + by]];
  return to && from && was.modes[from.id] ? { [to.id]: was.modes[from.id], ...was.modes } : was.modes;
}
export function failed(id: string) {
  const answer = answerIn(useReader.getState().shown[id]);
  if (!answer || useReader.getState().broken[answer.id]) return;
  useReader.setState((s) => ({ broken: { ...s.broken, [answer.id]: true } }));
  toast(t("No se pudo mostrar la respuesta. Está entera en la terminal.", "The answer could not be shown. All of it is in the terminal."));
}
export function pick(id: string, text: string) {
  const picked = { id: `picked-${crypto.randomUUID()}`, at: Date.now(), text };
  useReader.setState((s) => ({ shown: { ...s.shown, [id]: { ...(s.shown[id] ?? { agent: "", conversation: "", all: [], at: 0, modes: {}, live: false }), picked } } }));
}
function forget(id: string) {
  turns.delete(id);
  asked.delete(id);
  covering.delete(id);
  const { [id]: gone, ...shown } = useReader.getState().shown;
  if (gone) useReader.setState({ shown });
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Whether the end of an answer is among what a terminal shows, whatever the width it was cut to. */
export function isIn(screen: string, answer: string): boolean {
  const [there, end] = [letters(screen), letters(docOf({ id: "", at: 0, text: answer }).blocks.map((block) => block.text).join("")).slice(-160)];
  if (end.length < 24) return end.length > 0 && there.includes(end);
  const pieces = Array.from({ length: Math.floor(end.length / 12) }, (_, i) => end.slice(i * 12, i * 12 + 12));
  // A line that was cut may have a mark of its frame, or a link written in another way.
  return pieces.filter((piece) => there.includes(piece)).length >= pieces.length * 0.6;
}
function screenOf(id: string): string {
  const buffer = terms.get(id)?.xterm.buffer.active;
  if (!buffer) return "";
  const end = buffer.baseY + (terms.get(id)?.xterm.rows ?? 0);
  return Array.from({ length: Math.min(end, 400) }, (_, i) => buffer.getLine(end - Math.min(end, 400) + i)?.translateToString(true) ?? "").join("\n");
}

/** When each turn began, of the ones that have not ended. */
const turns = new Map<string, number>();
/** The last search of each one: a newer one takes its place. */
const asked = new Map<string, object>();
/** It is in its record a moment after it is on its screen. */
const TRIES = [0, 250, 700, 1500, 3000];

/** Looks for the answer of the turn that began then; or, without it, for the last one of an agent that is at rest already. */
export async function look(id: string, since: number | null): Promise<boolean> {
  const turn = {};
  asked.set(id, turn);
  for (const wait of since === null ? [0] : TRIES) {
    await new Promise((done) => setTimeout(done, wait));
    const pane = useWorkspace.getState().panes[id];
    const agent = pane && agentOf(pane);
    if (asked.get(id) !== turn || !settings().reader.on) return false;
    if (!agent || !READABLE.includes(agent)) break;
    const named = useWorkspace.getState().statuses[id]?.conversation || (pane.agent && pane.conversation !== LAST && pane.conversation) || null;
    const view = terms.get(id)?.snapshot();
    // Typed in a shell it does not say which conversation is its own: it is one of since it was started, and it has to be on
    // its screen. Nothing that runs here is from before the app was opened.
    const from = since ?? (named ? 0 : Math.round(view?.busy?.startedAt ?? performance.timeOrigin));
    const found = await ipc.agentAnswers(agent, accountOf(pane, agent), view?.busy?.cwd || view?.cwd || pane.cwd, named, from).catch(() => []);
    if (asked.get(id) !== turn) return false;
    const { shown } = useReader.getState();
    const mine = named ? found : found.filter((one) => !Object.entries(shown).some(([other, its]) => other !== id && its.conversation === one.conversation) && isIn(screenOf(id), one.all.at(-1)?.text ?? ""));
    const was = shown[id];
    const [one] = mine;
    if (mine.length !== 1 || (since !== null && was?.conversation === one.conversation && was.all.at(-1)?.id === one.all.at(-1)?.id)) continue;
    // The ones that were already here go on being the same: what was worked out of them is still good.
    const all = one.all.map((answer) => was?.all.find((old) => old.id === answer.id && old.text === answer.text) ?? answer);
    useReader.setState((s) => ({ shown: { ...s.shown, [id]: { agent, conversation: one.conversation, all, at: all.length - 1, modes: was?.conversation === one.conversation ? was.modes : {}, live: true, picked: null } } }));
    return true;
  }
  return false;
}

/** The terminals whose message being written is under an answer: whoever types there wants to see it. */
export const covering = new Set<string>();

export function startReader() {
  useWorkspace.subscribe((now, before) => {
    if (!settings().reader.on || (now.panes === before.panes && now.statuses === before.statuses && now.observed === before.observed)) return;
    for (const id of new Set([...Object.keys(now.panes), ...Object.keys(useReader.getState().shown)])) {
      const since = now.panes[id] ? workingSince(now, id) : null;
      if (since !== null) {
        if (turns.has(id)) continue;
        turns.set(id, since);
        asked.delete(id);
        // While it works there is only its terminal.
        change(id, () => ({ live: false, picked: null }));
      } else if (now.panes[id] && isResting(now, id)) {
        const from = turns.get(id);
        turns.delete(id);
        if (from !== undefined) void look(id, from);
      } else if (!now.panes[id] || (now.statuses[id] ? now.statuses[id].state === "ended" : now.observed[id] === undefined && !useReader.getState().shown[id]?.picked)) forget(id);
    }
  });
  useSettings.subscribe(({ settings: { reader: now } }, { settings: { reader: before } }) => {
    if (now.on === before.on) return;
    if (!now.on) for (const id of [...turns.keys(), ...Object.keys(useReader.getState().shown)]) forget(id);
    // The ones that are at rest may have something to read already.
    else for (const id of Object.keys(useWorkspace.getState().panes)) if (isResting(useWorkspace.getState(), id)) void look(id, null);
  });
  const input = listeners.input;
  listeners.input = (pane, data) => {
    input(pane, data);
    const shown = settings().reader.on ? useReader.getState().shown[pane.id] : undefined;
    const answer = answerIn(shown);
    if (!shown || !answer) return;
    // Sent or stopped, what comes next is in the terminal. So is what is typed where it cannot be seen. A report of the
    // terminal itself, as that it has the keys, is not typed by anybody.
    // biome-ignore lint: it is a control character on purpose
    if (data === "\r" || data === "\x03" || (covering.has(pane.id) && !/^\x1b\[(?:[IO]|\??[\d;]*[Rcnuy])/.test(data))) setMode(pane.id, "original");
  };
}
