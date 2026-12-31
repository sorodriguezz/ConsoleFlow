import { create } from "zustand";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { filled, publishes, type Ran, readRan, type Recipe, type Stop, verdict, wentWell } from "../lib/recipes";
import { terms } from "../term/term";
import { ending, keptIn, mayKeep } from "./history";
import { runAt } from "./run";
import { settings } from "./settings";
import { openDialog, openTab, projectOf, toast, useWorkspace } from "./workspace";

/** The one that is running. One at a time: two would be measuring each other. */
export interface Going {
  recipe: Recipe;
  commands: string[];
  /** The step it is at. */
  at: number;
  results: Ran["results"];
  /** It waits for somebody to say yes to that step. */
  asking: boolean;
  pane: string | null;
}
interface Store {
  going: Going | null;
  /** The ones of each recipe, the newest first. What may not be kept is only here. */
  ran: Record<string, Ran[]>;
}
export const useReplay = create<Store>(() => ({ going: null, ran: {} }));
const set = useReplay.setState;
const get = useReplay.getState;

let answer: ((yes: boolean) => void) | null = null;
let stopped = false;
export const answerStep = (yes: boolean) => answer?.(yes);
export function stopReplay() {
  const { going } = get();
  if (!going) return;
  stopped = true;
  if (going.asking) answerStep(false);
  // As whoever is at the keyboard would: what runs decides how it ends.
  else if (going.pane) terms.get(going.pane)?.send("\x03");
}

const LINES = 5000;
const CHARS = 262_144;

export async function loadRuns(recipe: Recipe) {
  const found = await ipc.runs(recipe.projectId, recipe.id, settings().historyDays).catch(() => []);
  const kept = found.flatMap((one) => readRan(one.id, one.at, one.body, one.outputs) ?? []);
  set((s) => {
    const own = (s.ran[recipe.id] ?? []).filter((one) => !kept.some((other) => other.id === one.id));
    return { ran: { ...s.ran, [recipe.id]: [...own, ...kept].sort((a, b) => b.at - a.at) } };
  });
}

/** Runs what was read and allowed, in a terminal where it is seen. It stops at the first step that does not end as it had to. */
export async function replay(recipe: Recipe, values: Record<string, string>): Promise<Ran | null> {
  const project = projectOf(recipe.projectId);
  if (!project || get().going) return null;
  const commands = filled(recipe.steps, values);
  const change = (what: Partial<Going>) => set((s) => ({ going: s.going && { ...s.going, ...what } }));
  stopped = false;
  set({ going: { recipe, commands, at: 0, results: [], asking: false, pane: null } });
  const at = Date.now();
  const results: Ran["results"] = [];
  const outputs: string[] = [];
  let stop: Stop | null = null;
  let git: Awaited<ReturnType<typeof ipc.gitStatus>> = null;
  try {
    git = await ipc.gitStatus(project.path).catch(() => null);
    const pane = await openTab({ cwd: project.path, title: recipe.name });
    change({ pane });
    for (const [index, step] of recipe.steps.entries()) {
      change({ at: index });
      if (step.asks || publishes(commands[index])) {
        change({ asking: true });
        const yes = new Promise<boolean>((done) => (answer = done));
        const { dialog } = useWorkspace.getState();
        const show = () => openDialog({ type: "recipes", project: project.id, id: recipe.id });
        if (!dialog) show();
        else if (dialog.type !== "recipes") toast(t(`«${recipe.name}» espera tu permiso para seguir.`, `“${recipe.name}” waits for your permission to go on.`), { label: t("Ver", "Look"), run: show }, 60_000);
        const allowed = await yes;
        answer = null;
        change({ asking: false });
        if (!allowed) {
          stop = stopped ? "stopped" : "declined";
          break;
        }
      }
      if (stopped) {
        stop = "stopped";
        break;
      }
      const block = await (await runAt(pane, commands[index])).ended;
      if (!block) {
        stop = "lost";
        break;
      }
      results.push({ command: commands[index], exit: block.exit, ms: (block.endedAt ?? Date.now()) - block.startedAt });
      outputs.push(ending(terms.get(pane)?.textOf(block, LINES * 2) ?? "", LINES, CHARS));
      change({ results: [...results] });
      if (stopped) {
        stop = "stopped";
        break;
      }
      if (!wentWell(step, recipe.checks, block.exit)) {
        stop = "error";
        break;
      }
    }
  } catch (error) {
    stop = "error";
    toast(`${recipe.name}: ${errorText(error)}`, undefined, 12_000);
  }
  const which = (id: string) => recipe.steps.findIndex((step) => step.id === id);
  const ran: Ran = {
    id: crypto.randomUUID(), at, steps: recipe.steps, checks: recipe.checks, values, head: git?.[0].head || null, changed: git?.[1].length ?? null, results, stop, outputs,
    verdicts: Object.fromEntries(recipe.checks.map((check) => [check.id, verdict(check, results[which(check.step)], outputs[which(check.step)] ?? "")])),
  };
  await keep(recipe, ran);
  set((s) => ({ going: null, ran: { ...s.ran, [recipe.id]: [ran, ...(s.ran[recipe.id] ?? [])].slice(0, 50) } }));
  return ran;
}

/** Only where the commands of the project are kept, with what looks like a key hidden. */
async function keep(recipe: Recipe, ran: Ran) {
  const project = keptIn({ projectId: recipe.projectId, remote: undefined });
  if (!project || !ran.results.every((one) => mayKeep(one.command, settings().historyExclude))) return;
  try {
    const { id, at, outputs, ...body } = ran;
    const names = Object.keys(ran.values);
    const hidden = await ipc.hideSecrets([...names.map((name) => ran.values[name]), ...ran.results.map((one) => one.command), ...ran.steps.map((one) => one.command), ...ran.checks.map((one) => one.value), ...(outputs ?? []).map((one) => one ?? "")]);
    const next = () => hidden.shift() ?? "";
    const safe = {
      ...body,
      values: Object.fromEntries(names.map((name) => [name, next()])),
      results: ran.results.map((one) => ({ ...one, command: next() })),
      steps: ran.steps.map((one) => ({ ...one, command: next() })),
      checks: ran.checks.map((one) => ({ ...one, value: next() })),
    };
    await ipc.runAdd(project.id, { id, recipe: recipe.id, at, body: safe, outputs: settings().recall ? (outputs ?? []).map(next) : null }, settings().historyDays);
  } catch {
    // It is still here until the app closes.
  }
}
