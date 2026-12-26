import { create } from "zustand";
import type { Plan } from "../lib/contracts";
import { until } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { agentIn, limitName, tightest } from "../lib/usage";
import { terms } from "../term/term";
import { METERED } from "./installed";
import { settings, useSettings } from "./settings";
import { openDialog, type Pane, toast, useWorkspace } from "./workspace";

const FRESH = 5 * 60_000;

export const usePlans = create<{ reading: boolean; problem: string | null }>(() => ({ reading: false, problem: null }));

/** The agent of a pane: the one it was opened for, or the one that was typed in its shell. */
export const agentOf = (pane: Pane | undefined) => (pane ? (pane.agent ?? agentIn(terms.get(pane.id)?.snapshot().busy?.command)) : null);

/** Asks the programs named, or all. What one of them could not say does not erase what it said before. */
export async function readPlans(ids: string[] | null = null) {
  if (usePlans.getState().reading || settings().localOnly) return;
  usePlans.setState({ reading: true, problem: null });
  try {
    const found = await ipc.plansRead(ids);
    const before = settings().plans;
    const next = found.map((plan) => {
      const old = before.find((one) => one.id === plan.id);
      return plan.problem === "failed" && old?.limits.length ? { ...old, problem: plan.problem, detail: plan.detail } : plan;
    });
    warn(before, next);
    const rest = ids ? before.filter((one) => !next.some((plan) => plan.id === one.id)) : [];
    useSettings.getState().set("plans", [...rest, ...next].sort((a, b) => METERED.indexOf(a.id) - METERED.indexOf(b.id)));
  } catch (error) {
    usePlans.setState({ problem: String(error) });
  } finally {
    usePlans.setState({ reading: false });
  }
}

/** Once, when a window gets close to its end. */
function warn(before: Plan[], now: Plan[]) {
  for (const plan of now) {
    const limit = tightest(plan);
    if (!limit || limit.used < 90) continue;
    const old = before.find((one) => one.id === plan.id)?.limits.find((one) => one.kind === limit.kind && one.scope === limit.scope);
    if (old && old.used >= 90 && old.resetsAt === limit.resetsAt) continue;
    const again = limit.resetsAt ? t(` Se renueva en ${until(limit.resetsAt - Date.now())}.`, ` It renews in ${until(limit.resetsAt - Date.now())}.`) : "";
    toast(`${plan.name} · ${limitName(limit)}: ${Math.floor(limit.used)} %.${again}`, { label: t("Ver", "See"), run: () => openDialog({ type: "usage" }) });
  }
}

/** Only the subscriptions in use, and only while somebody looks: opening the app asks nobody. */
export function startPlans() {
  const look = () => {
    if (document.hidden || !settings().planMeter) return;
    const used = new Set(Object.values(useWorkspace.getState().panes).map(agentOf));
    const { plans } = settings();
    const old = METERED.filter((id) => used.has(id) && Date.now() - (plans.find((plan) => plan.id === id)?.readAt ?? 0) > FRESH);
    if (old.length > 0) void readPlans(old);
  };
  setInterval(look, 30_000);
}
