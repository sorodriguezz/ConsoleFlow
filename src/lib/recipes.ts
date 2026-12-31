import { expand, usual, variables } from "./template";

/** What is done more than once: steps that are read before they run, and what has to be true at the end. */
export interface Step {
  id: string;
  command: string;
  /** Asks again right before it, even if the command does not look like it publishes. */
  asks: boolean;
}
export type CheckKind = "exit" | "has" | "lacks" | "faster";
/** `step` is the one it looks at. `faster` is in seconds. */
export interface Check {
  id: string;
  step: string;
  kind: CheckKind;
  value: string;
}
export interface Recipe {
  id: string;
  projectId: string;
  name: string;
  steps: Step[];
  checks: Check[];
}
export interface StepResult {
  command: string;
  exit: number | null;
  ms: number;
}
export type Stop = "error" | "declined" | "stopped" | "lost";
/** One time it ran, with the recipe as it was: changing it later does not change what was checked. */
export interface Ran {
  id: string;
  at: number;
  steps: Step[];
  checks: Check[];
  values: Record<string, string>;
  /** The commit there was, and how many files were changed over it. */
  head: string | null;
  changed: number | null;
  results: StepResult[];
  /** By the id of each check: `null` is that its step did not get to end. */
  verdicts: Record<string, boolean | null>;
  stop: Stop | null;
  /** What each step printed, unless it is not to be kept. */
  outputs: (string | null)[] | null;
}

const text = (value: unknown): value is string => typeof value === "string";
const object = (value: unknown) => (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
const readSteps = (value: unknown): Step[] => (Array.isArray(value) ? value : []).map(object).flatMap(({ id, command, asks }) => (text(id) && text(command) ? [{ id, command, asks: asks === true }] : []));
const readChecks = (value: unknown, steps: Step[]): Check[] =>
  (Array.isArray(value) ? value : []).map(object).flatMap(({ id, step, kind, value }) =>
    text(id) && text(value) && ["exit", "has", "lacks", "faster"].includes(String(kind)) && steps.some((one) => one.id === step) ? [{ id, step: step as string, kind: kind as CheckKind, value }] : []);

export function readRecipes(value: unknown): Recipe[] {
  return (Array.isArray(value) ? value : []).map(object).flatMap((one) => {
    const { id, projectId, name } = one;
    const steps = readSteps(one.steps);
    return text(id) && text(projectId) && text(name) && steps.length ? [{ id, projectId, name, steps, checks: readChecks(one.checks, steps) }] : [];
  });
}
/** One that was kept, read with suspicion. */
export function readRan(id: string, at: number, body: unknown, outputs: unknown): Ran | null {
  const raw = object(body);
  const steps = readSteps(raw.steps);
  if (!steps.length || !Array.isArray(raw.results)) return null;
  return {
    id, at, steps, checks: readChecks(raw.checks, steps),
    values: Object.fromEntries(Object.entries(object(raw.values)).filter((one): one is [string, string] => text(one[1]))),
    head: text(raw.head) ? raw.head : null,
    changed: typeof raw.changed === "number" ? raw.changed : null,
    results: raw.results.map(object).map(({ command, exit, ms }) => ({ command: String(command), exit: typeof exit === "number" ? exit : null, ms: Number(ms) || 0 })),
    verdicts: Object.fromEntries(Object.entries(object(raw.verdicts)).map(([key, value]) => [key, typeof value === "boolean" ? value : null])),
    stop: ["error", "declined", "stopped", "lost"].includes(String(raw.stop)) ? (raw.stop as Stop) : null,
    outputs: Array.isArray(outputs) ? outputs.map((one) => (text(one) ? one : null)) : null,
  };
}

const whole = (steps: Step[]) => steps.map((one) => one.command).join("\n");
export const holes = (steps: Step[]) => variables(whole(steps));
export const usualOf = (steps: Step[]) => usual(whole(steps));
export const filled = (steps: Step[], values: Record<string, string>) => steps.map((one) => expand(one.command, values));

/** What leaves this computer or changes what others see. It is a net and not a promise: any step can be told to ask. */
const PUBLISHES = [
  /\bgit\s+(?:-\S+\s+(?:\S+\s+)?)*(?:push|send-email)\b/,
  /\b(?:npm|pnpm|yarn|bun|cargo|poetry|uv|flutter|dart|vsce|ovsx|gem|mvn|gradle|\.\/gradlew|lerna|changeset|jsr|deno)\b[^;&|]*\b(?:publish|publishToMavenCentral|deploy|release|push)\b/,
  /\b(?:docker|podman|helm|oras|nerdctl)\b[^;&|]*\bpush\b/,
  /\btwine\s+upload\b/,
  /\bgh\s+(?:release\s+(?:create|upload|edit|delete)|pr\s+(?:create|merge|comment|review)|issue\s+(?:create|comment|close)|workflow\s+run|api\b.*(?:-X|--method)\b)/,
  /\b(?:kubectl|oc)\s+(?:.*\s)?(?:apply|create|delete|patch|replace|rollout|scale|set)\b/,
  /\b(?:terraform|tofu|pulumi|cdk|sst|sam|serverless|sls|ansible-playbook|cap)\b(?:[^;&|]*\b(?:apply|up|deploy|destroy|refresh)\b)?/,
  /\b(?:vercel|netlify|wrangler|fly|flyctl|firebase|railway|heroku|surge|amplify|eas|fastlane)\b/,
  /\b(?:aws|gcloud|az|gsutil)\b/,
  /\b(?:rsync|scp|sftp|ssh)\b/,
  /\bcurl\b[^;&|]*(?:\s-(?:X|d|F|T)|--(?:request|data\S*|form\S*|upload-file|json))\b/,
];
export const publishes = (command: string) => PUBLISHES.some((one) => one.test(command));

/** Whether what somebody asked for is true of that step. */
export function verdict(check: Check, result: StepResult | undefined, output: string): boolean | null {
  if (!result || result.exit === null) return null;
  if (check.kind === "exit") return result.exit === Number(check.value);
  if (check.kind === "has") return output.includes(check.value);
  if (check.kind === "lacks") return !output.includes(check.value);
  return result.ms <= Number(check.value) * 1000;
}
/** A step went well if it ended in 0, or in what the recipe says it has to end in. */
export function wentWell(step: Step, checks: Check[], exit: number | null): boolean {
  const own = checks.filter((one) => one.step === step.id && one.kind === "exit");
  return exit !== null && (own.length ? own.every((one) => Number(one.value) === exit) : exit === 0);
}
export function wrongCheck(check: Pick<Check, "kind" | "value">): boolean {
  if (check.kind === "exit") return !/^\d{1,3}$/.test(check.value.trim());
  if (check.kind === "faster") return !(Number(check.value) > 0);
  return check.value === "";
}

export interface Comparison {
  /** Both ran the same steps, and were asked the same. Otherwise nothing is concluded. */
  same: boolean;
  /** The variables that were not the same. */
  values: { name: string; a: string; b: string }[];
  steps: { command: [string, string]; a: StepResult | null; b: StepResult | null; output: "same" | "different" | "unknown" }[];
  checks: { check: Check; a: boolean | null; b: boolean | null }[];
  met: [number, number];
}
export function compare(a: Ran, b: Ran): Comparison {
  const asked = (one: Ran) => JSON.stringify([one.steps.map((step) => step.command), one.checks.map((check) => [one.steps.findIndex((step) => step.id === check.step), check.kind, check.value])]);
  const same = asked(a) === asked(b);
  const names = [...new Set([...Object.keys(a.values), ...Object.keys(b.values)])];
  const checks = same ? a.checks.map((check, at) => ({ check, a: a.verdicts[check.id] ?? null, b: b.verdicts[b.checks[at].id] ?? null })) : [];
  return {
    same,
    values: names.filter((name) => a.values[name] !== b.values[name]).map((name) => ({ name, a: a.values[name] ?? "", b: b.values[name] ?? "" })),
    steps: Array.from({ length: Math.max(a.steps.length, b.steps.length) }, (_, at) => {
      const [x, y] = [a.outputs?.[at], b.outputs?.[at]];
      return {
        command: [a.results[at]?.command ?? a.steps[at]?.command ?? "", b.results[at]?.command ?? b.steps[at]?.command ?? ""],
        a: a.results[at] ?? null, b: b.results[at] ?? null,
        output: x == null || y == null ? "unknown" : x === y ? "same" : "different",
      };
    }),
    checks,
    met: [checks.filter((one) => one.a).length, checks.filter((one) => one.b).length],
  };
}
