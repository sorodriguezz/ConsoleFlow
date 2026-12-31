import { create } from "zustand";
import { EMPTY_FLOW, type FlowRules, type Pin, type Watch } from "../lib/flow";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { type Block, terms } from "../term/term";
import { settings, useSettings } from "./settings";
import { activePane, listeners, type Pane, useWorkspace } from "./workspace";

type Reading = { value: string; healthy?: boolean };
type Flow = { sessions: Record<string, FlowRules>; readings: Record<string, Reading> };

export const useFlow = create<Flow>(() => ({ sessions: {}, readings: {} }));
const get = useFlow.getState;
const set = useFlow.setState;

export const flowProject = (pane?: Pane) => pane && !pane.remote ? pane.projectId : null;
const rulesOf = (pane: Pane) => {
  const project = flowProject(pane);
  return (project ? settings().projectFlows[project] : get().sessions[pane.id]) ?? EMPTY_FLOW;
};
export function useFlowRules(id: string) {
  const project = useWorkspace((s) => flowProject(s.panes[id]));
  const saved = useSettings((s) => project ? s.settings.projectFlows[project] : undefined);
  const session = useFlow((s) => s.sessions[id]);
  return (project ? saved : session) ?? EMPTY_FLOW;
}

function change(id: string, update: (rules: FlowRules) => FlowRules, expectedProject?: string | null) {
  const pane = useWorkspace.getState().panes[id];
  if (!pane) return false;
  const project = flowProject(pane);
  if (expectedProject !== undefined && expectedProject !== project) return false;
  const next = update(rulesOf(pane));
  if (project) {
    const old = settings().projectFlows;
    if (!next.watches.length && !next.pins.length) {
      const { [project]: _removed, ...remaining } = old;
      useSettings.getState().set("projectFlows", remaining);
    } else {
      useSettings.getState().set("projectFlows", { ...old, [project]: next });
    }
  } else {
    set((s) => ({ sessions: { ...s.sessions, [id]: next } }));
  }
  return true;
}

export function addWatch(pane: string, project: string | null, watch: Watch, health?: boolean) {
  if (change(pane, (rules) => ({ ...rules, watches: [...rules.watches, watch] }), project) && health !== undefined) {
    httpReading(pane, watch, health);
  }
}
export const addPin = (pane: string, project: string | null, pin: Pin) =>
  change(pane, (rules) => ({ ...rules, pins: [...rules.pins, pin] }), project);
/** The ones of a file, without the ones that are already there. */
export const addRules = (pane: string, project: string, added: FlowRules) =>
  change(pane, (rules) => ({
    watches: [...rules.watches, ...added.watches.filter((one) => !rules.watches.some((own) => own.trigger === one.trigger && own.match === one.match && own.name === one.name))].slice(0, 32),
    pins: [...rules.pins, ...added.pins.filter((one) => !rules.pins.some((own) => own.name === one.name && own.value === one.value))],
  }), project);
export const removePin = (pane: string, id: string) =>
  change(pane, (rules) => ({ ...rules, pins: rules.pins.filter((pin) => pin.id !== id) }));
export function removeWatch(pane: string, id: string) {
  change(pane, (rules) => ({ ...rules, watches: rules.watches.filter((watch) => watch.id !== id) }));
  for (const matches of seen.values()) matches.delete(id);
  forgetReadings(new Set([id]));
}

function forgetReadings(ids: Set<string>) {
  if (ids.size) set((s) => ({ readings: Object.fromEntries(Object.entries(s.readings).filter(([id]) => !ids.has(id))) }));
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const scanning = new Set<string>();
type Sample = { projectId: string; block: string; output: string; final: boolean };
const pending = new Map<string, Sample[]>();
const seen = new Map<string, Map<string, string>>();
const probing = new Set<string>();

function record(paneId: string, watch: Watch, reading: Reading, repeat = false) {
  const pane = useWorkspace.getState().panes[paneId];
  if (!pane || !rulesOf(pane).watches.includes(watch)) return;
  const prior = get().readings[watch.id];
  const changed = prior?.value !== reading.value || prior?.healthy !== reading.healthy;
  if (changed) set((s) => ({ readings: { ...s.readings, [watch.id]: reading } }));
  if (!watch.notify || (!changed && !repeat)) return;
  const title = watch.trigger === "http" ? `${watch.name} · ${reading.value}` : watch.name;
  void ipc.noticeReport(
    { projectId: pane.projectId, sessionId: paneId, runId: crypto.randomUUID(), requestId: null, origin: "watch" },
    reading.healthy === false ? "failed" : "info", "observed", title, null,
  ).catch(() => {});
}

const outputRules = (pane: Pane) => rulesOf(pane).watches.filter((rule) => rule.trigger === "text" || rule.trigger === "regex");

function sample(pane: Pane, block?: Block) {
  const term = terms.get(pane.id);
  if (!term || !outputRules(pane).length) return;
  const next = {
    projectId: pane.projectId,
    block: block?.id ?? term.snapshot().blocks.at(-1)?.id ?? "",
    output: (block ? term.textOf(block, 200) : term.watchOutput()).slice(-32_768),
    final: !!block,
  };
  const queue = pending.get(pane.id) ?? [];
  const last = queue.at(-1);
  if (last && !last.final && (!next.final || last.block === next.block)) queue.pop();
  queue.push(next);
  if (queue.length > 32) queue.shift();
  pending.set(pane.id, queue);
  if (!scanning.has(pane.id)) void scan(pane.id);
}

async function scan(id: string) {
  scanning.add(id);
  try {
    let next: Sample | undefined;
    while ((next = pending.get(id)?.shift())) {
      const pane = useWorkspace.getState().panes[id];
      if (!pane || pane.projectId !== next.projectId) continue;
      const watches = outputRules(pane);
      if (!watches.length) continue;
      try {
        const matches = await ipc.flowMatch(watches.map((watch) => ({ pattern: watch.match, regex: watch.trigger === "regex" })), next.output);
        const current = useWorkspace.getState().panes[id];
        if (!current || current.projectId !== next.projectId) continue;
        const byRule = seen.get(id) ?? new Map<string, string>();
        seen.set(id, byRule);
        for (const [index, watch] of watches.entries()) {
          const match = matches[index];
          if (!match || !rulesOf(current).watches.includes(watch)) continue;
          const occurrence = next.block + "\n" + match;
          if (byRule.get(watch.id) === occurrence) continue;
          byRule.set(watch.id, occurrence);
          record(id, watch, { value: match }, true);
        }
      } catch {
        // A failed scan can be retried with the next output batch.
      }
    }
  } finally {
    scanning.delete(id);
    pending.delete(id);
  }
}

const httpReading = (pane: string, watch: Watch, healthy: boolean) =>
  record(pane, watch, { healthy, value: healthy ? t("Operativo", "Up") : t("Sin respuesta", "Down") });

function livePanes() {
  const workspace = useWorkspace.getState();
  const front = activePane(workspace);
  return [front, ...Object.values(workspace.panes).filter((pane) => pane.id !== front?.id)]
    .filter((pane): pane is Pane => !!pane && terms.get(pane.id)?.snapshot().phase === "running");
}

async function probe(watch: Watch) {
  if (probing.has(watch.id)) return;
  probing.add(watch.id);
  let healthy = false;
  try {
    healthy = await ipc.flowProbe(watch.match);
  } catch {
    // The probe has no usable response.
  } finally {
    probing.delete(watch.id);
  }
  const destination = livePanes().find((pane) => rulesOf(pane).watches.includes(watch));
  if (destination) httpReading(destination.id, watch, healthy);
}

export function startFlow() {
  const { printed, finished, closed, exit } = listeners;
  listeners.printed = (pane) => {
    printed(pane);
    if (timers.has(pane.id) || !outputRules(pane).length) return;
    timers.set(pane.id, setTimeout(() => {
      timers.delete(pane.id);
      const current = useWorkspace.getState().panes[pane.id];
      if (current) sample(current);
    }, 150));
  };
  const ended = (pane: Pane, code: number | null | undefined) => {
    if (code == null) return;
    for (const watch of rulesOf(pane).watches) {
      if (watch.trigger === "exit" && Number(watch.match) === code) {
        record(pane.id, watch, { value: t(`Código ${code}`, `Exit code ${code}`), healthy: code === 0 }, true);
      }
    }
  };
  listeners.finished = (pane, block) => {
    finished(pane, block);
    sample(pane, block);
    ended(pane, block.exit);
  };
  listeners.exit = (pane) => {
    exit(pane);
    if (!terms.get(pane.id)?.snapshot().integrated) ended(pane, terms.get(pane.id)?.snapshot().exit?.exitCode);
  };
  listeners.closed = (pane) => {
    closed(pane);
    clearTimeout(timers.get(pane));
    timers.delete(pane);
    seen.delete(pane);
    pending.delete(pane);
    const rules = get().sessions[pane];
    if (rules) {
      forgetReadings(new Set(rules.watches.map(({ id }) => id)));
      set((s) => {
        const { [pane]: _removed, ...sessions } = s.sessions;
        return { sessions };
      });
    }
  };
  useSettings.subscribe(({ settings: now }, { settings: before }) => {
    if (now.projectFlows === before.projectFlows) return;
    const remaining = new Set(Object.values(now.projectFlows).flatMap(({ watches }) => watches.map(({ id }) => id)));
    forgetReadings(new Set(Object.values(before.projectFlows).flatMap(({ watches }) => watches)
      .filter(({ id }) => !remaining.has(id)).map(({ id }) => id)));
  });
  setInterval(() => {
    const checked = new Set<string>();
    for (const pane of livePanes()) {
      for (const watch of rulesOf(pane).watches) {
        if (watch.trigger !== "http" || checked.has(watch.id)) continue;
        checked.add(watch.id);
        void probe(watch);
      }
    }
  }, 10_000);
}
