import type { Plan, PlanLimit, UsageRow } from "./contracts";
import { t } from "./i18n";

export type Period = 7 | 30 | 90 | 0;
export interface Sum {
  input: number;
  cached: number;
  output: number;
  prompts: number;
  ms: number;
}
export interface Usage {
  /** One for each day of the period, also the empty ones. */
  days: (Sum & { at: number })[];
  total: Sum;
  /** The same length of time just before; absent when the records do not cover it. */
  before: Sum | null;
  /** Milliseconds of work: from Monday, each with its 24 hours. */
  hours: number[][];
  models: (Sum & { name: string; agent: string })[];
  agents: (Sum & { name: string })[];
}
const HOUR = 3_600_000;
const nothing = (): Sum => ({ input: 0, cached: 0, output: 0, prompts: 0, ms: 0 });
const add = (sum: Sum, row: Sum) => {
  for (const key of ["input", "cached", "output", "prompts", "ms"] as const) sum[key] += row[key];
};
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const shift = (day: number, by: number) => {
  const date = new Date(day);
  // By the calendar: some days have 23 hours and some 25.
  return date.setDate(date.getDate() + by);
};

/** The hours of the records, seen from this clock. `agent` leaves only one; the list of agents keeps them all. */
export function summarize(rows: UsageRow[], period: Period, agent: string | null, now = Date.now()): Usage {
  const today = dayOf(now);
  const first = period ? shift(today, 1 - period) : rows.length ? dayOf(Math.min(...rows.map((row) => row.hour)) * HOUR) : today;
  const earlier = period ? shift(first, -period) : first;
  const days = new Map<number, Sum & { at: number }>();
  for (let day = first; day <= today; day = shift(day, 1)) days.set(day, { at: day, ...nothing() });
  const [total, before] = [nothing(), nothing()];
  const hours = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const [models, agents] = [new Map<string, Sum & { name: string; agent: string }>(), new Map<string, Sum & { name: string }>()];
  // Records that begin half-way through the period before would make any week look like a big rise.
  let oldest = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const at = row.hour * HOUR;
    const mine = !agent || row.agent === agent;
    if (mine) oldest = Math.min(oldest, at);
    if (at < first) {
      if (at >= earlier && mine) add(before, row);
      continue;
    }
    if (!agents.has(row.agent)) agents.set(row.agent, { name: row.agent, ...nothing() });
    add(agents.get(row.agent)!, row);
    if (!mine) continue;
    add(total, row);
    const day = days.get(dayOf(at));
    if (day) add(day, row);
    const date = new Date(at);
    hours[(date.getDay() + 6) % 7][date.getHours()] += row.ms;
    if (!row.model) continue;
    if (!models.has(row.model)) models.set(row.model, { name: row.model, agent: row.agent, ...nothing() });
    add(models.get(row.model)!, row);
  }
  const most = <T extends Sum>(all: Map<string, T>) => [...all.values()].sort((a, b) => b.input + b.output - (a.input + a.output));
  return { days: [...days.values()], total, before: period && oldest < shift(earlier, 1) ? before : null, hours, models: most(models), agents: most(agents) };
}

/** `claude-opus-5-6` as people call it. The others already have a readable name. */
export function modelName(id: string): string {
  const own = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  return own ? `${own[1][0].toUpperCase()}${own[1].slice(1)} ${own[2]}${own[3] ? `.${own[3]}` : ""}` : id;
}

/** The windows of a plan, the one that will run out first before the rest. One that already started again counts as empty. */
export const byUse = (plan: Plan, now = Date.now()): PlanLimit[] =>
  plan.limits.map((limit) => (limit.resetsAt !== null && limit.resetsAt <= now ? { ...limit, used: 0, resetsAt: null } : limit)).sort((a, b) => b.used - a.used);
export const tightest = (plan: Plan, now = Date.now()): PlanLimit | null => byUse(plan, now)[0] ?? null;
/** One reading per main window, preferring account-wide limits when the provider supplies them. */
export function mainWindows(plan: Plan, now = Date.now()): PlanLimit[] {
  const all = byUse(plan, now);
  const windows = (["session", "weekly"] as const).flatMap((kind) => {
    const limit = all.find((one) => one.kind === kind && one.scope === null) ?? all.find((one) => one.kind === kind);
    return limit ? [limit] : [];
  });
  return windows.length ? windows : all.slice(0, 1);
}

/** How much is left of a limit: what its colour goes by, whatever is shown. */
export const leftOf = (used: number) => Math.min(100, Math.max(0, 100 - used));
/** What is shown everywhere, as it was chosen: what is left, or what is already used. */
export type LimitShows = "left" | "used";
export const amountOf = (used: number, shows: LimitShows) => (shows === "used" ? 100 - leftOf(used) : leftOf(used));
export const amountText = (amount: number | string, shows: LimitShows) => (shows === "used" ? t(`usado ${amount} %`, `${amount}% used`) : t(`queda ${amount} %`, `${amount}% left`));
/** Yellow with 25 left and red with 10, by the number that is read: 25.4 is seen as 25. */
export const levelOf = (used: number) => (Math.round(leftOf(used)) <= 10 ? "bad" : Math.round(leftOf(used)) <= 25 ? "warn" : "calm");
export function limitName({ kind, scope, minutes }: PlanLimit): string {
  const span =
    kind === "session"
      ? minutes ? t(`${Math.round(minutes / 60)} horas`, `${Math.round(minutes / 60)} hours`) : t("Sesión", "Session")
      : kind === "weekly" ? t("Semana", "Week") : kind === "monthly" ? t("Mes", "Month") : t("Límite", "Limit");
  return scope ? `${span} · ${scope}` : span;
}

const COMMANDS: Record<string, string> = { claude: "claude", codex: "codex", opencode: "opencode", agy: "agy", gemini: "gemini" };
/** The agent somebody started by typing its name, if that is what the command is. */
export function agentIn(command: string | undefined): string | null {
  const words = command?.trim().split(/\s+/) ?? [];
  const word = words.find((one) => !/^\w+=/.test(one) && one !== "command" && one !== "exec");
  return COMMANDS[word?.split(/[\\/]/).pop()?.replace(/\.(exe|cmd)$/i, "") ?? ""] ?? null;
}
