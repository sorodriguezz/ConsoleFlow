import { create } from "zustand";
import { ipc } from "../lib/ipc";
import { terms } from "../term/term";
import { settings, useSettings } from "./settings";
import { listeners, type Pane, projectOf } from "./workspace";

/** Whether a command may be kept: only where the user said so, and never the ones they left out. */
export function mayKeep(command: string, exclude: string[]): boolean {
  if (!command.trim() || /^\s/.test(command)) return false;
  return !exclude.some((start) => command === start || command.startsWith(start));
}

/** The project where what happens in that terminal may be kept. What is done on another computer is not of this one. */
export function keptIn(pane: Pick<Pane, "projectId" | "remote"> | undefined) {
  const project = pane && !pane.remote ? projectOf(pane.projectId) : undefined;
  return project && (project.prefs.history ?? settings().historyDefault) ? project : null;
}

const LINES = 400;
const CHARS = 32_768;
/** The end of a text, from the beginning of a line, saying that there was more. */
export function ending(text: string, lines = LINES, chars = CHARS): string {
  let out = text.split("\n").slice(-lines).join("\n");
  if (out.length > chars) out = out.slice(-chars).replace(/^[^\n]*\n/, "");
  return out.length < text.length ? `…\n${out}` : out;
}

/** How many were saved since the app opened: whoever is showing them asks again. */
export const useSaved = create<{ times: number }>(() => ({ times: 0 }));

export function startHistory() {
  const finished = listeners.finished;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    const project = keptIn(pane);
    if (!project || !mayKeep(block.raw, settings().historyExclude)) return;
    // What it printed goes only where what the terminals show is kept too.
    const output = settings().recall ? ending(terms.get(pane.id)?.textOf(block, LINES * 5) ?? "") : null;
    const entry = { command: block.command, cwd: block.cwd, exitCode: block.exit, startedAt: block.startedAt, durationMs: block.endedAt === null ? null : block.endedAt - block.startedAt, output };
    void ipc.historyAdd(project.id, entry, settings().historyDays).then(() => useSaved.setState((s) => ({ times: s.times + 1 })), () => {});
  };
  useSettings.subscribe(({ settings: now }, { settings: before }) => {
    if (before.recall && !now.recall) void ipc.historyForgetOutputs().catch(() => {});
  });
}
