import { t } from "../lib/i18n";
import type { Action } from "../lib/keys";
import { isMac } from "../lib/platform";
import { lookForGit, useGitTool } from "./git";
import { settings, useSettings } from "./settings";
import { detectAgents, profiles, refreshAllGit, useWorkspace } from "./workspace";

/** What of other programs is on this computer. What needs one that is not there is not shown, and comes back
 *  by itself when it is installed. The answers are read again by whoever shows them: `useSettings(hasAgents)`. */

/** The ones that say how much is used (`plans.rs`). */
export const METERED = ["claude", "codex", "agy"];
/** The ones that write down what they use (`ledger.rs`). */
export const LOGGED = ["claude", "codex"];

/** The ones whose conversations can be listed (`talks.rs`). */
export const TALKERS = ["claude", "codex", "agy"];

const some = (ids: string[]) => ids.some((id) => settings().agentsHere.includes(id));
export const hasAgents = () => settings().agentsHere.length > 0;
export const hasMeter = () => some(METERED);
export const hasLogs = () => some(LOGGED);
export const hasTalks = () => some(TALKERS);
const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode", gemini: "Gemini CLI" };
export const agentName = (id: string) => NAMES[id] ?? id;
/** Of those, the ones there are, in a sentence. */
export const namesOf = (ids: string[]) => {
  const all = ids.filter((id) => settings().agentsHere.includes(id)).map((id) => NAMES[id]);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} ${t("y", "and")} ${all.at(-1)}`;
};
/** Until it is known, there is: it is only a moment, and nearly everybody has it. */
export const hasGit = () => useGitTool.getState().tool?.found !== false;

const NEEDS: Partial<Record<Action, () => boolean>> = {
  "agent.launch": hasAgents,
  "agent.past": hasTalks,
  "agent.prompts": hasAgents,
  "tab.newWith": () => profiles().length > 1,
  "block.attachError": hasAgents,
  "usage.show": hasMeter,
  "reader.toggle": () => settings().reader.on,
  "reader.selection": () => settings().reader.on,
  "changes.show": hasGit,
  "changes.past": hasGit,
  "voice.toggle": isMac,
};
export const isPossible = (action: Action) => NEEDS[action]?.() ?? true;

let last = 0;
async function look() {
  last = Date.now();
  await detectAgents(false);
  if (!hasGit() && (await lookForGit())?.found) refreshAllGit();
}
/** Only looks for the files: opening the app runs none of them. */
export function startInstalled() {
  void look();
  // Somebody comes back from installing one.
  window.addEventListener("focus", () => void (Date.now() - last > 5000 && look()));
  useSettings.subscribe(({ settings: now }, { settings: before }) => {
    if (now.agentPaths === before.agentPaths && now.customAgents === before.customAgents) return;
    // The ones known may not be the ones that are wanted now: nobody starts one until it is seen again.
    useWorkspace.setState({ clis: null });
    void look();
  });
}
