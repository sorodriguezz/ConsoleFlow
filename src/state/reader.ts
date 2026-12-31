import { create } from "zustand";
import type { Answer } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { terms } from "../term/term";
import { agentOf } from "./plans";
import { settings } from "./settings";
import { accountOf } from "./whose";
import { LAST, listeners, noteTalk, toast, useWorkspace, workingSince } from "./workspace";

/** The answers of an agent, to be read as a page. They come from its own record, whole and as it wrote them; nothing is
 *  sent to it, and its terminal goes on under the page. */
export interface Shown {
  conversation: string;
  /** The last one goes last. */
  all: Answer[];
  at: number;
  open: boolean;
  /** The last one is long, or has tables or titles: it is better read as a page. */
  worth: boolean;
}
export const useReader = create<{ shown: Record<string, Shown> }>(() => ({ shown: {} }));

/** The ones whose record is known how to be read (`answers.rs`). */
export const READABLE = ["claude", "codex", "agy"];
export const isWorth = (text: string) => text.length > 1200 || /^#{1,4} \S/m.test(text) || /^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|/m.test(text) || (text.match(/^\s*(?:[-*]|\d+\.) \S/gm)?.length ?? 0) >= 4;

type Seen = Pick<ReturnType<typeof useWorkspace.getState>, "statuses" | "observed">;
/** Neither working nor waiting for something to be answered. */
export const isResting = (s: Seen, id: string) => (s.statuses[id] ? ["ready", "completed"].includes(s.statuses[id].state) : s.observed[id] === null);

const change = (id: string, what: Partial<Shown>) => useReader.setState((s) => (s.shown[id] ? { shown: { ...s.shown, [id]: { ...s.shown[id], ...what } } } : s));
export const stepAnswer = (id: string, by: number) => {
  const was = useReader.getState().shown[id];
  if (was) change(id, { at: Math.max(0, Math.min(was.all.length - 1, was.at + by)) });
};
export function closeReader(id: string) {
  if (!useReader.getState().shown[id]?.open) return;
  change(id, { open: false });
  terms.get(id)?.focus();
}
export async function toggleReader(id: string) {
  if (useReader.getState().shown[id]?.open) return closeReader(id);
  const pane = useWorkspace.getState().panes[id];
  const agent = pane && agentOf(pane);
  if (!agent || !READABLE.includes(agent) || pane.remote) return toast(t("Aquí no hay ningún agente con respuestas que leer.", "There is no agent here with answers to read."));
  if (!isResting(useWorkspace.getState(), id)) return toast(t("El agente aún no ha terminado de responder.", "The agent has not finished answering yet."));
  // Its last one may be from a turn that nobody saw begin.
  if (!(await look(id, null)) && !useReader.getState().shown[id]) return toast(t("Todavía no hay una respuesta que leer.", "There is no answer to read yet."));
  const { all } = useReader.getState().shown[id];
  change(id, { open: true, at: all.length - 1 });
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Whether the end of an answer is among what a terminal shows, whatever the width it was cut to. */
export function isIn(screen: string, answer: string): boolean {
  const [there, end] = [letters(screen), letters(answer.replace(/\]\([^)]*\)/g, "]")).slice(-160)];
  if (end.length < 24) return end.length > 0 && there.includes(end);
  const pieces = Array.from({ length: Math.floor(end.length / 12) }, (_, i) => end.slice(i * 12, i * 12 + 12));
  return pieces.filter((piece) => there.includes(piece)).length >= pieces.length * 0.6;
}

/** The end of what it shows, on whichever of its two screens: some agents take the whole of it. */
function screenOf(id: string): string {
  const term = terms.get(id)?.xterm;
  if (!term) return "";
  const buffer = term.buffer.active;
  const end = buffer.baseY + term.rows;
  return Array.from({ length: Math.min(end, 400) }, (_, i) => buffer.getLine(end - Math.min(end, 400) + i)?.translateToString(true) ?? "").join("\n");
}

/** That conversation is of another terminal. */
const taken = (id: string, conversation: string) => [Object.entries(useReader.getState().shown), Object.entries(useWorkspace.getState().statuses)].some((all) => all.some(([other, its]) => other !== id && its?.conversation === conversation));

/** The last search of each one: a newer one takes its place. */
const asked = new Map<string, object>();
/** It is in its record a moment after it is on its screen. */
const TRIES = [0, 250, 700, 1500, 3000];
/** Looks for the answer of the turn that began then; without it, for the last one there is. */
async function look(id: string, since: number | null): Promise<boolean> {
  const turn = {};
  asked.set(id, turn);
  for (const wait of since === null ? [0] : TRIES) {
    await new Promise((done) => setTimeout(done, wait));
    const pane = useWorkspace.getState().panes[id];
    const agent = pane && agentOf(pane);
    if (asked.get(id) !== turn || !agent || !READABLE.includes(agent) || pane.remote) return false;
    const told = useWorkspace.getState().statuses[id]?.conversation;
    const noted = (pane.agent ? pane.conversation !== LAST && pane.conversation : pane.typed?.conversation) || null;
    const view = terms.get(id)?.snapshot();
    const ask = (name: string | null) => ipc.agentAnswers(agent, accountOf(pane, agent), view?.busy?.cwd || view?.cwd || pane.cwd, name, since ?? (name ? 0 : Math.round(view?.busy?.startedAt ?? performance.timeOrigin))).catch(() => []);
    // Without its name it can be any of that folder since it was started: then it has to be on its screen. One that nobody
    // tells may have changed since it was noted, with a new conversation: what is on the screen goes first.
    let mine = told ? await ask(told) : (await ask(null)).filter((one) => !taken(id, one.conversation) && isIn(screenOf(id), one.all.at(-1)?.text ?? ""));
    if (!told && noted && mine.length !== 1) mine = await ask(noted);
    // Gone on with from its own list, its last answer is of before it was started: it is on the screen, and its record was
    // written to on opening it.
    if (!told && since === null && mine.length !== 1) {
      const some = await ipc.agentConversations(agent, accountOf(pane, agent), view?.busy?.cwd || view?.cwd || pane.cwd, Math.round(view?.busy?.startedAt ?? performance.timeOrigin)).catch(() => []);
      const all = await Promise.all(some.filter((one) => !taken(id, one)).slice(0, 8).map(ask));
      mine = all.flat().filter((one) => isIn(screenOf(id), one.all.at(-1)?.text ?? ""));
    }
    if (asked.get(id) !== turn) return false;
    if (mine.length !== 1) continue;
    const [{ conversation, all }] = mine;
    const was = useReader.getState().shown[id];
    if (since !== null && was?.conversation === conversation && was.all.at(-1)?.id === all.at(-1)?.id) continue;
    const worth = isWorth(all[all.length - 1].text);
    useReader.setState((s) => ({ shown: { ...s.shown, [id]: { conversation, all, at: all.length - 1, open: since !== null && worth && settings().reader === "auto", worth } } }));
    // It is what brings it back another day.
    noteTalk(id, conversation);
    return true;
  }
  return false;
}

/** Its last answer, for whoever needs to know which conversation is there. */
export const lookFor = (id: string) => look(id, null);

export function startReader() {
  const turns = new Map<string, number>();
  useWorkspace.subscribe((now, before) => {
    if (now.panes === before.panes && now.statuses === before.statuses && now.observed === before.observed) return;
    for (const id of new Set([...Object.keys(now.panes), ...Object.keys(useReader.getState().shown)])) {
      const since = now.panes[id] ? workingSince(now, id) : null;
      if (since !== null) {
        if (turns.has(id)) continue;
        turns.set(id, since);
        asked.delete(id);
        // While it works there is only its terminal.
        change(id, { open: false, worth: false });
      } else if (now.panes[id] && isResting(now, id)) {
        const from = turns.get(id);
        turns.delete(id);
        if (from !== undefined && settings().reader !== "off") void look(id, from);
      } else if (!now.panes[id] || (now.statuses[id] ? now.statuses[id].state === "ended" : now.observed[id] === undefined)) {
        turns.delete(id);
        asked.delete(id);
        const { [id]: gone, ...shown } = useReader.getState().shown;
        if (gone) useReader.setState({ shown });
      }
    }
  });
  const input = listeners.input;
  listeners.input = (pane, data) => {
    input(pane, data);
    // Who types wants to see it. What a terminal reports by itself, as that it has the keys, is typed by nobody.
    // biome-ignore lint: it is a control character on purpose
    if (useReader.getState().shown[pane.id]?.open && !/^\x1b\[(?:[IO]|\??[\d;]*[Rcnuy])/.test(data)) change(pane.id, { open: false });
  };
}
