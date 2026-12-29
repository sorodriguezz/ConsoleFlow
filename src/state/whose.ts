import { t } from "../lib/i18n";
import { type Settings, settings } from "./settings";

/** Whose sign-in each agent uses. The main one is the user's own, with an empty id; the others were added here. */

/** The ones that can have more than one (`accounts.rs`). */
export const PLURAL = ["claude", "codex"];

export const accountsOf = (agent: string, s: Settings = settings()): { id: string; name: string }[] => [
  { id: "", name: s.accountNames[agent] || t("Principal", "Main") },
  ...s.accounts.filter((one) => one.agent === agent),
];
export const hasMany = (agent: string | null, s: Settings = settings()) => agent !== null && s.accounts.some((one) => one.agent === agent);
export const currentOf = (agent: string, s: Settings = settings()): string => {
  const id = s.accountNow[agent] ?? "";
  return s.accounts.some((one) => one.id === id && one.agent === agent) ? id : "";
};
export const nameOf = (agent: string, id: string, s: Settings = settings()) => (accountsOf(agent, s).find((one) => one.id === id) ?? accountsOf(agent, s)[0]).name;
/** What fits in its ring: its first letter, or two when another one begins the same. */
export const initialsOf = (agent: string, id: string, s: Settings = settings()): string => {
  const letters = [...nameOf(agent, id, s)];
  const first = letters[0].toUpperCase();
  const alike = accountsOf(agent, s).some((one) => one.id !== id && [...one.name][0].toUpperCase() === first);
  return first + (alike ? (letters[1] ?? "") : "");
};
/** The ones that are used in what is opened now; the main ones go without saying. */
export const accountsNow = (): Record<string, string> => Object.fromEntries(PLURAL.map((agent) => [agent, currentOf(agent)]).filter(([, id]) => id));
/** The one an agent has in a terminal: the one there was when it was opened. */
export const accountOf = (pane: { accounts?: Record<string, string> }, agent: string, s: Settings = settings()) => {
  const id = pane.accounts?.[agent] ?? "";
  return s.accounts.some((one) => one.id === id) ? id : "";
};
