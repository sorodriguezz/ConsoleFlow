import type { Run } from "../lib/contracts";
import { ipc } from "../lib/ipc";
import { terms } from "../term/term";
import { mayKeep } from "./history";
import { settings, useSettings } from "./settings";
import { findFolders, listeners, useWorkspace } from "./workspace";

/** While something is being printed; the end of a command does not wait that long. */
const EVERY = 20_000;
const SOON = 1000;

const changed = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let due = 0;
function within(ms: number) {
  const at = Date.now() + ms;
  if (timer !== undefined && due <= at) return;
  clearTimeout(timer);
  due = at;
  timer = setTimeout(() => void (findFolders(), keepScreens()), ms);
}

/** One at a time and in order: the last one to arrive is the last one that was looked at. */
let last: Promise<void> = Promise.resolve();
/** Leaves on disk what the terminals show, for the next time. A crash or a power cut takes only what came after. */
export function keepScreens(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (!useWorkspace.getState().ready || !settings().recall) return last;
  const { panes, closed } = useWorkspace.getState();
  // What the closed ones showed stays for as long as they can be opened again.
  const open = [...Object.keys(panes).filter((id) => !panes[id].job), ...closed.flatMap((one) => one.panes.map((pane) => pane.id))];
  const screens: [string, Run[]][] = [];
  for (const id of changed) {
    if (panes[id]?.job) continue;
    const runs = terms.get(id)?.keepable((raw) => mayKeep(raw, settings().historyExclude));
    if (runs) screens.push([id, runs]);
  }
  changed.clear();
  last = last.then(() => ipc.screensSave(screens, open)).catch(() => {});
  return last;
}

/** What each of those terminals showed when it was closed, or the app was, by its pane. */
export async function readScreens(panes: string[]): Promise<Map<string, [drawn: string, at: number]>> {
  if (!settings().recall) return new Map();
  await last;
  const all = await ipc.screensRead(panes).catch(() => []);
  return new Map(all.filter(([, drawn]) => drawn !== "").map(([id, drawn, at]) => [id, [drawn, at]]));
}

export function startScreens() {
  const { finished, closed } = listeners;
  listeners.printed = (pane) => {
    // What is scheduled does not come back, so there is nothing to keep.
    if (pane.job) return;
    changed.add(pane.id);
    within(EVERY);
  };
  listeners.finished = (pane, block) => {
    finished(pane, block);
    within(SOON);
  };
  listeners.closed = (id) => {
    closed(id);
    within(SOON);
  };
  listeners.parting = (ids) => {
    for (const id of ids) changed.add(id);
    void keepScreens();
  };
  listeners.keeping = keepScreens;
  listeners.showed = readScreens;
  useSettings.subscribe(({ settings: now }, { settings: before }) => {
    if (now.recall === before.recall) return;
    if (now.recall) {
      for (const id of terms.keys()) changed.add(id);
      return within(SOON);
    }
    // Turned off, what there was goes too.
    last = last.then(() => ipc.screensSave([], [])).catch(() => {});
  });
}
