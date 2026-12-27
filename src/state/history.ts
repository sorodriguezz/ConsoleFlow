import { ipc } from "../lib/ipc";
import { settings } from "./settings";
import { listeners, projectOf } from "./workspace";

/** Whether a command may be kept: only where the user said so, and never the ones they left out. */
export function mayKeep(command: string, exclude: string[]): boolean {
  if (!command.trim() || /^\s/.test(command)) return false;
  return !exclude.some((start) => command === start || command.startsWith(start));
}

export function startHistory() {
  const finished = listeners.finished;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    const project = projectOf(pane.projectId);
    // What is done on another computer is not of this project.
    if (!project || pane.remote || !(project.prefs.history ?? settings().historyDefault) || !mayKeep(block.raw, settings().historyExclude)) return;
    const entry = { command: block.command, cwd: block.cwd, exitCode: block.exit, startedAt: block.startedAt, durationMs: block.endedAt === null ? null : block.endedAt - block.startedAt };
    void ipc.historyAdd(project.id, entry, settings().historyDays).catch(() => {});
  };
}
