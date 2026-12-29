import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { readPlans } from "./plans";
import { type Settings, settings, useSettings } from "./settings";
import { toast, useWorkspace } from "./workspace";
import { accountOf, accountsOf, currentOf, nameOf } from "./whose";

const set = useSettings.getState().set;
const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex CLI", agy: "Antigravity CLI" };
export const agentName = (agent: string) => NAMES[agent] ?? agent;

const choose = (agent: string, id: string) => {
  const { [agent]: _was, ...rest } = settings().accountNow;
  set("accountNow", id ? { ...rest, [agent]: id } : rest);
};
/** For what is opened from now on. What is open goes on with the one it has, and it is said. */
export function useAccountFrom(agent: string, id: string) {
  const was = currentOf(agent);
  if (was === id) return;
  choose(agent, id);
  const others = Object.values(useWorkspace.getState().panes).some((pane) => !pane.remote && accountOf(pane, agent) !== id);
  toast(
    t(`${agentName(agent)} usará «${nameOf(agent, id)}» en lo que abras desde ahora.`, `${agentName(agent)} will use “${nameOf(agent, id)}” in what you open from now on.`) +
      (others ? t(" Lo que ya está abierto sigue con su cuenta.", " What is already open keeps its account.") : ""),
    { label: t("Deshacer", "Undo"), run: () => choose(agent, was) },
  );
}

/** Asks its agent to sign in, and keeps the account when it did. False when it was given up. */
export async function addAccount(id: string, agent: string, name: string, share: boolean): Promise<boolean> {
  if (!(await ipc.accountSignIn(agent, id, share))) return false;
  set("accounts", [...settings().accounts, { id, agent, name, share }]);
  // The other side reads them from what is saved.
  await ipc.setSetting("accounts", settings().accounts);
  toast(t(`«${name}» está lista.`, `“${name}” is ready.`), { label: t("Usarla", "Use it"), run: () => useAccountFrom(agent, id) });
  void readPlans([agent]);
  return true;
}
export function renameAccount(agent: string, id: string, name: string) {
  if (id) set("accounts", settings().accounts.map((one) => (one.id === id ? { ...one, name } : one)));
  else set("accountNames", { ...settings().accountNames, [agent]: name });
}
/** Whether something open was started with it. */
export const inUse = (agent: string, id: string) => Object.values(useWorkspace.getState().panes).some((pane) => !pane.remote && accountOf(pane, agent) === id);
export async function removeAccount(agent: string, id: string) {
  await ipc.accountRemove(agent, id);
  if (currentOf(agent) === id) choose(agent, "");
  set("accounts", settings().accounts.filter((one) => one.id !== id));
  set("plans", settings().plans.filter((plan) => plan.id !== agent || plan.account !== id));
}

/** Another one of that agent with more left, for when this one is nearly over. */
export function roomier(agent: string, id: string, used: number, s: Settings = settings()): string | null {
  const most = (account: string) => Math.max(...(s.plans.find((plan) => plan.id === agent && plan.account === account)?.limits.map((one) => one.used) ?? []), -1);
  const others = accountsOf(agent, s).filter((one) => one.id !== id && most(one.id) >= 0 && most(one.id) < Math.min(used, 75));
  return others.sort((a, b) => most(a.id) - most(b.id))[0]?.id ?? null;
}
