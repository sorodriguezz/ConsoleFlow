import { ipc } from "../lib/ipc";
import { openTab, useWorkspace } from "../state/workspace";
import { openFile } from "./files";

/** What the Finder, the Dock or `open -a ConsoleFlow .` asked for: a folder is a terminal there, and a file is seen. */
export async function openAsked() {
  for (const { path, folder } of await ipc.openedTake()) {
    const id = await openTab({ cwd: folder ? path : path.replace(/[\\/][^\\/]*$/, "") || "/" });
    const pane = useWorkspace.getState().panes[id];
    if (!folder && pane) await openFile(pane, path);
  }
}
