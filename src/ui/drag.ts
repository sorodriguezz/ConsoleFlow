import { create } from "zustand";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { focusPane, type Pane, selectTab, toast, useWorkspace } from "../state/workspace";
import { type Held, terms } from "../term/term";
import { attachPaths, insertPaths } from "./files";

/** What is being taken to a terminal: a file of the list, or something of another terminal. The system keeps for itself
 *  the drags of the page (it gives the files that come from outside), so this one is followed by the pointer. */
export const useDragged = create<{ name: string; x: number; y: number; over: string | null } | null>(() => null);

/** The terminal there, or the one of that row of the sidebar. */
const paneAt = (x: number, y: number) => {
  const on = document.elementFromPoint(x, y);
  return on?.closest<HTMLElement>(".pane[data-pane]")?.dataset.pane ?? on?.closest<HTMLElement>("[data-session]")?.dataset.session ?? null;
};

/** What was dragged is not also pressed. */
let dragged = false;
export const wasDragged = () => dragged;

/** Whose server it is on, when it is on one. */
const whereOf = (pane: Pane | undefined) => (pane?.remote ? (pane.remote.via ?? pane.id) : null);

/** `from` is the terminal it comes from: inside it the pointer goes on selecting, and only out of it something is taken. */
function follow(event: { button: number; clientX: number; clientY: number }, name: string, give: (pane: Pane) => void, from: string | null = null) {
  dragged = false;
  if (event.button !== 0) return;
  const [x, y] = [event.clientX, event.clientY];
  let waits: ReturnType<typeof setTimeout> | undefined;
  let tab: string | undefined;
  const target = (e: PointerEvent) => {
    const id = paneAt(e.clientX, e.clientY);
    return id === from ? null : id;
  };
  const go = (e: PointerEvent) => {
    if (!dragged && Math.hypot(e.clientX - x, e.clientY - y) < 6) return;
    // Over a tab for a moment, it comes to the front: what is wanted may be in it.
    const under = document.elementFromPoint(e.clientX, e.clientY);
    // The button of the others has no tab: its list opens, to go on to the one that is wanted.
    const on = under?.closest("[data-away]") ? "" : under?.closest<HTMLElement>("[data-tab]")?.dataset.tab;
    if (on !== tab) {
      tab = on;
      clearTimeout(waits);
      if (on !== undefined) waits = setTimeout(() => (on ? selectTab(on) : useWorkspace.setState({ awayOpen: true })), 450);
    }
    const over = target(e);
    if (from && !dragged && !over && on === undefined) return;
    dragged = true;
    useDragged.setState(from && paneAt(e.clientX, e.clientY) === from ? null : { name, x: e.clientX, y: e.clientY, over }, true);
  };
  const end = () => {
    clearTimeout(waits);
    window.removeEventListener("pointermove", go);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("blur", end);
    window.removeEventListener("keydown", escape, true);
    useDragged.setState(null, true);
    // Its click, if there is one, comes with the release.
    setTimeout(() => (dragged = false));
  };
  const escape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !dragged) return;
    e.preventDefault();
    e.stopPropagation();
    end();
  };
  const drop = (e: PointerEvent) => {
    const pane = dragged ? useWorkspace.getState().panes[target(e) ?? ""] : undefined;
    end();
    if (!pane) return;
    if (from) terms.get(from)?.xterm.clearSelection();
    give(pane);
  };
  window.addEventListener("pointermove", go);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", end);
  window.addEventListener("blur", end);
  window.addEventListener("keydown", escape, true);
}

function giveFile(pane: Pane, path: string, connection: string | null) {
  if (connection === null) void attachPaths(pane, [path]);
  else if (whereOf(pane) === connection) void insertPaths(pane, [path]);
  else toast(t("Ese archivo está en el servidor: aquí su ruta no lleva a nada. Bájalo primero.", "That file is on the server: its path leads nowhere here. Download it first."));
}
/** A file or folder of the list. `connection` is whose server it is on, when it is on one. */
export const grab = (event: { button: number; clientX: number; clientY: number }, name: string, path: string, connection: string | null) => follow(event, name, (pane) => giveFile(pane, path, connection));

/** Something of a terminal: what is selected, a picture, a path or an address. */
export function grabFrom(from: Pane, event: PointerEvent, held: Held) {
  const said = held.text.replace(/\s+/g, " ").trim();
  const name = said.length > 60 ? `${said.slice(0, 60)}…` : said;
  follow(
    event,
    name,
    (pane) => {
      const write = () => {
        if (!terms.get(pane.id)?.draft(held.text)) return toast(t("Ese programa ejecutaría cada línea al recibirla. Cópialo y pégalo.", "That program would run each line as it arrives. Copy and paste it."));
        focusPane(pane.id);
      };
      if (held.kind === "file") return giveFile(pane, held.path, null);
      if (held.kind === "text") return write();
      const connection = whereOf(from);
      if (connection) return giveFile(pane, held.text, connection);
      // What looks like a path may not be one, and then it is words.
      void ipc.resolvePath(terms.get(from.id)?.snapshot().cwd || from.cwd, held.text).then((found) => (found ? giveFile(pane, found.path, null) : write()), write);
    },
    from.id,
  );
}
