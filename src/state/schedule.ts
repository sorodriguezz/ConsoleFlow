import { create } from "zustand";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { addressOf, sshArgs, wrongWith } from "../lib/remote";
import { type Job, nextAfter, type Run, shellFor } from "../lib/schedule";
import { terms } from "../term/term";
import { isQuiet, sound } from "./attention";
import { lookForSsh, withoutSsh } from "./remotes";
import { settings, useSettings } from "./settings";
import { accountsNow } from "./whose";
import { confirm, defaultProfile, detectAgents, discard, listeners, type Pane, runBehind, toast, useWorkspace, workingSince } from "./workspace";

/** What runs by itself. Each one has its own terminal, which needs no tab, and only while the app is open: with its window
 *  closed too. What each one is, is in the settings; here is what changes all the time, which nobody has to be drawn again for. */
interface Times {
  next: Record<string, number | null>;
  /** The newest first. */
  runs: Record<string, Run[]>;
}
interface Store extends Times {
  /** The terminal of each. */
  panes: Record<string, string>;
}
export const useJobs = create<Store>(() => ({ next: {}, runs: {}, panes: {} }));
const get = useJobs.getState;

const KEPT = 10;
/** Later than this it is no longer its time: the computer was asleep, or the app closed. */
const LATE = 60_000;
/** An agent that has not begun by then may be asking something: whether it trusts the folder, for example. */
const UNMOVED = 45_000;
/** What says nothing by itself may stop for a moment and go on. */
const STILL = 4000;

const known = () => settings().jobs;
const jobOf = (id: string) => known().find((one) => one.id === id);
export const isRunning = (id: string, s = get()) => s.runs[id]?.[0]?.how === "running";

function change(what: Partial<Store>) {
  useJobs.setState(what);
  const { next, runs } = get();
  void ipc.setSetting("jobTimes", { next, runs }).catch(() => {});
}
const setNext = (id: string, at: number | null) => change({ next: { ...get().next, [id]: at } });
const note = (id: string, run: Run) => change({ runs: { ...get().runs, [id]: [run, ...(get().runs[id] ?? [])].slice(0, KEPT) } });
const amend = (id: string, run: Partial<Run>) => {
  const [last, ...rest] = get().runs[id] ?? [];
  if (last) change({ runs: { ...get().runs, [id]: [{ ...last, ...run }, ...rest] } });
};

// --- Running ---------------------------------------------------------------------------------------

const stopping = new Set<string>();
/** The ones that were seen at work: before that, an agent that is still is only starting. */
const began = new Set<string>();

function finish(id: string, how: Exclude<Run["how"], "running">, says?: string) {
  if (!isRunning(id)) return;
  began.delete(id);
  stopping.delete(id);
  amend(id, { how, says, end: Date.now() });
  const job = jobOf(id);
  // An agent already said it.
  if (!job || how === "stopped" || (job.what.kind === "agent" && how === "ok")) return;
  if (how === "ok" && !job.tell) return;
  const pane = useWorkspace.getState().panes[get().panes[id]];
  if (!pane) {
    // It did not get to open: there is no terminal to take anybody to.
    toast(t(`Falló «${job.name}»: ${says}`, `“${job.name}” failed: ${says}`), undefined, 12_000);
    const s = settings();
    const missing = sound("asks", false);
    if (!useWorkspace.getState().windowFocused && s.notify && !isQuiet(s, new Date())) void missing.then((missing) => ipc.notifyNative(`job-${id}`, t("Algo programado falló", "Something scheduled failed"), s.notifyDetail ? job.name : "", missing)).catch(() => {});
    return;
  }
  // One that nobody gave a name is called as its command, which is not to be said outside the app.
  const named = job.what.kind === "agent" || job.name !== firstLine(job);
  void ipc.noticeReport({ projectId: pane.projectId, sessionId: pane.id, runId: crypto.randomUUID(), requestId: null, origin: named ? "schedule" : "shell" }, how === "ok" ? "longCommand" : "failed", "observed", job.name, null).catch(() => {});
}
export const firstLine = ({ what }: Pick<Job, "what">) => (what.kind === "agent" ? what.task : what.command).trim().split("\n")[0].slice(0, 60);

/** With what its terminal is opened. What it cannot do is said as an error. */
async function opening(job: Job): Promise<Parameters<typeof runBehind>[1]> {
  const { what, cwd, name: title } = job;
  if (what.kind === "command") {
    const shell = defaultProfile();
    return { title, cwd, profile: { ...shell, args: shellFor(shell, what.command) } };
  }
  if (what.kind === "remote") {
    const saved = settings().remotes.find((one) => one.id === what.remote);
    if (!saved) throw new Error(t("Su servidor ya no está guardado.", "Its server is no longer saved."));
    const remote = { ...saved, command: what.command, persist: what.keep };
    const wrong = wrongWith(remote);
    if (wrong) throw new Error(wrong);
    const { program } = await lookForSsh();
    if (!program) throw new Error(withoutSsh());
    const session = what.keep ? `cf-job-${job.id.slice(0, 8)}` : undefined;
    // Nobody is there to write a password: without this it would wait for one for ever.
    return { title, cwd, remote: { id: null, at: addressOf(saved), session }, profile: { name: saved.name, program, args: ["-o", "BatchMode=yes", ...sshArgs(remote, session)], env: [] } };
  }
  const find = (clis = useWorkspace.getState().clis) => clis?.find((one) => one.id === what.agent && one.path);
  const cli = find() ?? find(await detectAgents(false));
  if (!cli?.path) throw new Error(t("Su agente ya no está en este equipo.", "Its agent is no longer on this computer."));
  return { title, cwd, agent: cli.id, task: what.task, profile: { name: cli.name, program: cli.path, args: [], env: [] }, accounts: { ...accountsNow(), [cli.id]: what.account } };
}

export async function runJob(id: string) {
  const job = jobOf(id);
  if (!job) return;
  const pane = get().panes[id];
  if (isRunning(id)) return amend(id, { skipped: (get().runs[id][0].skipped ?? 0) + 1 });
  began.delete(id);
  note(id, { at: Date.now(), how: "running" });
  try {
    const now = await runBehind(id, await opening(job), useWorkspace.getState().panes[pane]?.job === id ? pane : undefined);
    if (!jobOf(id)) return discard(now);
    useJobs.setState((s) => ({ panes: { ...s.panes, [id]: now } }));
    const view = terms.get(now)?.snapshot();
    if (view?.phase === "failed") finish(id, "failed", view.problem ?? undefined);
    // It may have ended before this was known.
    else if (view?.phase === "exited") ended(useWorkspace.getState().panes[now]);
    else watch();
    const at = get().runs[id]?.[0]?.at;
    const one = useWorkspace.getState().panes[now];
    if (one?.agent)
      setTimeout(() => {
        if (!isRunning(id) || began.has(id) || get().runs[id][0].at !== at) return;
        void ipc.noticeReport({ projectId: one.projectId, sessionId: now, runId: crypto.randomUUID(), requestId: null, origin: one.agent as string }, "maybeWaiting", "untrusted", job.name, null).catch(() => {});
      }, UNMOVED);
  } catch (error) {
    finish(id, "failed", errorText(error));
  }
}
export function stopJob(id: string) {
  const pane = get().panes[id];
  if (!isRunning(id) || !pane) return;
  stopping.add(id);
  void ipc.termClose(pane).catch(() => {});
}

function ended(pane: Pane | undefined) {
  if (!pane?.job || get().panes[pane.job] !== pane.id) return;
  const view = terms.get(pane.id)?.snapshot();
  const code = view?.exit?.exitCode;
  if (stopping.has(pane.job)) return finish(pane.job, "stopped");
  if (left.delete(pane.id)) return finish(pane.job, code === 0 ? "ok" : "failed", t("sigue en el servidor", "it goes on, on the server"));
  if (code === 0) return finish(pane.job, "ok");
  if (pane.remote && code === 255) return finish(pane.job, "failed", t("no se pudo conectar; hace falta entrar con clave y sin contraseña", "it could not connect; it has to get in with a key and no password"));
  finish(pane.job, "failed", code == null ? undefined : t(`código ${code}`, `code ${code}`));
}
/** The sessions that stayed on their server. */
const left = new Set<string>();

const quiet = new Map<string, ReturnType<typeof setTimeout>>();
/** An agent does not end when it has done its part: it stays, waiting for the next message. */
function watch() {
  const s = useWorkspace.getState();
  for (const [id, pane] of Object.entries(get().panes)) {
    if (!isRunning(id) || !s.panes[pane]?.agent) continue;
    const status = s.statuses[pane];
    const working = workingSince(s, pane) !== null;
    if (working || status?.state === "waiting") {
      began.add(id);
      clearTimeout(quiet.get(id));
      quiet.delete(id);
    } else if (status?.state === "failed") finish(id, "failed");
    else if (began.has(id) && !quiet.has(id)) quiet.set(id, setTimeout(() => (quiet.delete(id), finish(id, "ok")), STILL));
  }
}

// --- When it is its turn ----------------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined;
function look() {
  const now = Date.now();
  for (const job of known()) {
    const due = get().next[job.id];
    if (!job.on || due == null || due > now) continue;
    const next = nextAfter(job.when, now, due);
    setNext(job.id, next);
    if (next === null) useSettings.getState().set("jobs", known().map((one) => (one.id === job.id ? { ...one, on: false } : one)));
    if (now - due < LATE || (job.late && job.when.kind !== "every")) void runJob(job.id);
    else if (job.when.kind !== "every") {
      note(job.id, { at: due, end: due, how: "missed" });
      toast(t(`«${job.name}» no se ejecutó a su hora: ConsoleFlow estaba cerrado o el equipo dormía.`, `“${job.name}” did not run at its time: ConsoleFlow was closed or the computer was asleep.`), { label: t("Ejecutar ahora", "Run now"), run: () => void runJob(job.id) }, 15_000);
    }
  }
  arm();
}
/** Never for long: a timer does not count while the computer sleeps, and the clock may be changed. */
function arm() {
  clearTimeout(timer);
  const all = known().flatMap((job) => (job.on && get().next[job.id] != null ? [get().next[job.id] as number] : []));
  if (all.length > 0) timer = setTimeout(look, Math.min(15_000, Math.max(0, Math.min(...all) - Date.now())));
}

/** From what was chosen now, for the ones that changed. */
function settle(now: Job[], before: Job[]) {
  const next = { ...get().next };
  const runs = { ...get().runs };
  for (const id of Object.keys({ ...next, ...runs })) if (!now.some((one) => one.id === id)) (delete next[id], delete runs[id]);
  for (const job of now) {
    const was = before.find((one) => one.id === job.id);
    if (was?.when !== job.when || was.on !== job.on || !(job.id in next)) next[job.id] = job.on ? nextAfter(job.when, Date.now()) : null;
  }
  change({ next, runs });
  arm();
}

export const saveJob = (job: Job) => useSettings.getState().set("jobs", known().some((one) => one.id === job.id) ? known().map((one) => (one.id === job.id ? job : one)) : [...known(), job]);
export function toggleJob(job: Job, on = !job.on) {
  // What was for one moment that has passed has nothing to wait for.
  if (on && nextAfter(job.when, Date.now()) === null) return false;
  saveJob({ ...job, on });
  return true;
}
export async function removeJob(job: Job) {
  if (isRunning(job.id) && !(await confirm({ title: t(`¿Quitar «${job.name}»?`, `Remove “${job.name}”?`), body: t("Está en marcha: se detendrá.", "It is running: it will stop."), action: t("Quitar y detener", "Remove and stop"), danger: true }))) return;
  const pane = get().panes[job.id];
  useSettings.getState().set("jobs", known().filter((one) => one.id !== job.id));
  useJobs.setState((s) => ({ panes: Object.fromEntries(Object.entries(s.panes).filter(([id]) => id !== job.id)) }));
  if (useWorkspace.getState().panes[pane]?.job === job.id) discard(pane);
  toast(t(`Se quitó «${job.name}».`, `“${job.name}” was removed.`), { label: t("Deshacer", "Undo"), run: () => saveJob(job) });
}

export function startJobs(saved: unknown) {
  const { next = {}, runs = {} } = (saved ?? {}) as Partial<Times>;
  // What was running ended with the app.
  const now = Object.fromEntries(Object.entries(runs).map(([id, all]) => [id, all.map((run) => (run.how === "running" ? { ...run, how: "stopped" as const, end: run.end ?? run.at } : run))]));
  useJobs.setState({ next, runs: now });
  const { exit, session } = listeners;
  listeners.exit = (pane) => {
    if (pane.job) return ended(pane);
    exit(pane);
  };
  listeners.session = (pane, says) => {
    if (!pane.job) return session(pane, says);
    if (says === "left") left.add(pane.id);
    if (says === "missing") amend(pane.job, { says: t("sin tmux en el servidor", "no tmux on the server") });
  };
  listeners.again = (job) => void runJob(job);
  useWorkspace.subscribe((s, before) => (s.statuses !== before.statuses || s.observed !== before.observed) && watch());
  useSettings.subscribe(({ settings: s }, { settings: before }) => s.jobs !== before.jobs && settle(s.jobs, before.jobs));
  settle(known(), known());
  look();
}
