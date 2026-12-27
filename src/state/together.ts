import { create } from "zustand";
import { t } from "../lib/i18n";
import { terms } from "../term/term";
import { agentOf } from "./plans";
import { activeTab, listeners, type Pane, toast, useWorkspace, visiblePanes } from "./workspace";

/** What is typed in one terminal goes to the others of its tab. Never to an agent, which would take it for a message,
 *  nor to one that is not in sight: nobody types in what they do not see. */
export const useTogether = create<{ tab: string | null }>(() => ({ tab: null }));

/** What a terminal answers by itself when its program asks it something, and what the mouse does in one: that is of
 *  each one of them. */
// biome-ignore lint: these are what they look for
const OWN = /^(?:\x1b\[(?:\?|>)?[\d;]*[cRny]|\x1b\[[IO]|\x1b\[<[\d;]*[Mm]|\x1b\[M[\s\S]{3}|\x1b[\]P_][\s\S]*)$/;
export const isOwn = (data: string) => OWN.test(data);

const takes = (pane: Pane | undefined) => pane !== undefined && !pane.remote?.copy && agentOf(pane) === null && terms.get(pane.id)?.snapshot().phase === "running";
/** The terminals that are written in at once, if there are several. */
export function together(state = useWorkspace.getState()): string[] {
  const { tab } = useTogether.getState();
  if (!tab || tab !== state.active) return [];
  const all = visiblePanes(state).filter((id) => takes(state.panes[id]));
  return all.length > 1 ? all : [];
}

export function toggleTogether() {
  const tab = activeTab();
  if (!tab) return;
  if (useTogether.getState().tab === tab.id) return useTogether.setState({ tab: null });
  useTogether.setState({ tab: tab.id });
  const { length } = together();
  if (length > 1) return toast(t(`Lo que escribas va a las ${length} terminales de la pestaña.`, `What you type goes to the ${length} terminals of the tab.`));
  useTogether.setState({ tab: null });
  toast(t("Hace falta otra terminal a la vista en esta pestaña. Los agentes no cuentan.", "It takes another terminal in sight in this tab. Agents do not count."));
}

export function startTogether() {
  const { input } = listeners;
  listeners.input = (pane, data) => {
    input(pane, data);
    const all = together();
    if (!all.includes(pane.id) || isOwn(data)) return;
    for (const id of all) if (id !== pane.id) terms.get(id)?.receiveKeys(data);
  };
}
