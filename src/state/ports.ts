import { ipc } from "../lib/ipc";
import { terms } from "../term/term";
import { settings } from "./settings";
import { useWorkspace } from "./workspace";

/** What the sessions listen on, for the sidebar: only while it is in sight. Often while something runs, and now
 *  and then otherwise: a server left in the background is not a command that runs. */
export function startPorts() {
  let last = 0;
  let asking = false;
  setInterval(() => {
    const { panes } = useWorkspace.getState();
    if (asking || document.hidden || !settings().sidebar) return;
    const busy = Object.values(panes).some((pane) => pane.agent || pane.remote || terms.get(pane.id)?.snapshot().busy);
    if (Date.now() - last < (busy ? 5_000 : 30_000)) return;
    last = Date.now();
    asking = true;
    void ipc
      .termPorts()
      .then((ports) => JSON.stringify(ports) !== JSON.stringify(useWorkspace.getState().ports) && useWorkspace.setState({ ports }), () => {})
      .finally(() => (asking = false));
  }, 1_000);
}
