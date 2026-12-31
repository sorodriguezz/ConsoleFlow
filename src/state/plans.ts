import { create } from "zustand";
import type { Plan } from "../lib/contracts";
import { until } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { agentIn, amountOf, amountText, levelOf, limitName, tightest } from "../lib/usage";
import { terms } from "../term/term";
import { roomier, useAccountFrom } from "./accounts";
import { METERED } from "./installed";
import { type Settings, settings, useSettings } from "./settings";
import { accountsOf, currentOf, hasMany, nameOf } from "./whose";
import { openDialog, type Pane, toast, useWorkspace } from "./workspace";

const FRESH = 5 * 60_000;

export const usePlans = create<{ reading: boolean; problem: string | null }>(() => ({ reading: false, problem: null }));

/** The agent of a pane: the one it was opened for, or the one that was typed in its shell. */
export const agentOf = (pane: Pane | undefined) => (pane && !pane.remote ? (pane.agent ?? agentIn(terms.get(pane.id)?.snapshot().busy?.command)) : null);

/** Asks the programs named, or all. What one of them could not say does not erase what it said before. */
export async function readPlans(ids: string[] | null = null) {
  if (usePlans.getState().reading) return;
  usePlans.setState({ reading: true, problem: null });
  try {
    const found = await ipc.plansRead(ids);
    const before = settings().plans;
    const next = found.map((plan) => {
      const old = before.find((one) => same(one, plan));
      return plan.problem === "failed" && old?.limits.length ? { ...old, problem: plan.problem, detail: plan.detail } : plan;
    });
    warn(before, next);
    const rest = ids ? before.filter((one) => !next.some((plan) => same(plan, one))) : [];
    useSettings.getState().set("plans", [...rest, ...next].sort((a, b) => METERED.indexOf(a.id) - METERED.indexOf(b.id) || order(a) - order(b)));
  } catch (error) {
    usePlans.setState({ problem: String(error) });
  } finally {
    usePlans.setState({ reading: false });
  }
}

const same = (a: Plan, b: Plan) => a.id === b.id && a.account === b.account;
const order = (plan: Plan) => accountsOf(plan.id).findIndex((one) => one.id === plan.account);

/** Once, when a window gets close to its end. */
function warn(before: Plan[], now: Plan[]) {
  for (const plan of now) {
    const limit = tightest(plan);
    if (!limit || levelOf(limit.used) !== "bad") continue;
    const old = before.find((one) => same(one, plan))?.limits.find((one) => one.kind === limit.kind && one.scope === limit.scope);
    if (old && levelOf(old.used) === "bad" && old.resetsAt === limit.resetsAt) continue;
    const again = limit.resetsAt ? t(` Se renueva en ${until(limit.resetsAt - Date.now())}.`, ` It renews in ${until(limit.resetsAt - Date.now())}.`) : "";
    const whose = hasMany(plan.id) ? ` · ${nameOf(plan.id, plan.account)}` : "";
    // With another account that has room, going on with it is what is wanted.
    const other = plan.account === currentOf(plan.id) ? roomier(plan.id, plan.account, limit.used, { ...settings(), plans: now }) : null;
    toast(
      `${plan.name}${whose} · ${limitName(limit)}: ${amountText(Math.round(amountOf(limit.used, settings().limitShows)), settings().limitShows)}.${again}`,
      other !== null ? { label: t(`Usar ${nameOf(plan.id, other)}`, `Use ${nameOf(plan.id, other)}`), run: () => useAccountFrom(plan.id, other) } : { label: t("Ver", "See"), run: () => openDialog({ type: "usage" }) },
    );
  }
}

/** Which ones to ask now: the ones in use whose reading is old and, with them and only once, the ones that are here and never
 *  said anything. Without that, nobody would know that they can say it. */
export function toAsk(used: Set<string | null>, { plans, agentsHere }: Pick<Settings, "plans" | "agentsHere">, now: number): string[] {
  const inUse = METERED.filter((id) => used.has(id));
  if (inUse.length === 0) return [];
  const old = inUse.filter((id) => now - (plans.find((plan) => plan.id === id)?.readAt ?? 0) > FRESH);
  return [...old, ...METERED.filter((id) => !used.has(id) && agentsHere.includes(id) && !plans.some((plan) => plan.id === id))];
}
/** Only while somebody looks: opening the app asks nobody. */
export function startPlans() {
  const look = () => {
    if (document.hidden || !settings().planMeter) return;
    const ids = toAsk(new Set(Object.values(useWorkspace.getState().panes).map(agentOf)), settings(), Date.now());
    if (ids.length > 0) void readPlans(ids);
  };
  setInterval(look, 30_000);
}
