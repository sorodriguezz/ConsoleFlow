import type { Changed, FarSession, GitInfo } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName, isWindows } from "../lib/platform";
import { farName, farRoot, readArgs, readFar, type Remote, sshArgs } from "../lib/remote";
import { terms } from "../term/term";
import { drop, settle, useEditor } from "./editor";
import { savedOf, withoutSsh } from "./remotes";
import { settings } from "./settings";
import { askText, type Far, listeners, openDialog, type Pane, toast, useWorkspace } from "./workspace";

/** The folder and the Git of the servers that somebody is connected to, as the panel on the right and the editor see
 *  them. They are asked for through the connection of the terminal, and only while they are looked at. */

const get = useWorkspace.getState;
const set = useWorkspace.setState;

/** Where each server was the last time, for one that does not say where its terminal is. */
const last = new Map<string, string>();
const asking = new Map<string, Promise<unknown>>();

const remoteOf = (pane: Pane): Omit<Remote, "id"> | null => savedOf(pane) ?? readArgs(pane.profile.args);
/** How the server of a connection is called in its folders. */
export const serverOf = (pane: Pane | undefined): string | null => {
  const remote = pane?.remote && !pane.remote.copy && remoteOf(pane);
  return remote ? farName(remote) : null;
};
export const farOf = (pane: Pane | undefined): Far | undefined => (pane ? get().far[pane.id] : undefined);
const NOTHING: Far = { root: "", home: "", at: "", followed: false, chosen: null, problem: null };
const change = (id: string, next: Partial<Far>) =>
  set((s) => {
    const was = s.far[id];
    const now: Far = { ...NOTHING, ...was, ...next };
    return JSON.stringify(was) === JSON.stringify(now) ? s : { far: { ...s.far, [id]: now } };
  });

/** In words, what a question to the server failed with. */
export function farProblem(error: unknown, name: string): string {
  const said = errorText(error);
  const [code] = said.split(" ", 1);
  const rest = said.slice(code.length + 1).trim();
  const more = rest ? `\n${rest}` : "";
  if (code === "NO_SSH") return withoutSsh();
  if (code === "GONE") return t("Esa carpeta no está en el servidor.", "That folder is not on the server.");
  if (code === "TIMEOUT") return t(`${name} tarda demasiado en responder.`, `${name} takes too long to answer.`);
  if (code === "NO_SHELL") return t(`${name} no tiene un shell con el que ver sus archivos. Esto funciona con servidores Linux, macOS y similares.`, `${name} has no shell to look at its files with. This works with Linux, macOS and similar servers.`) + more;
  if (code === "UNREACHABLE")
    return (isWindows()
      ? t(`No se pudo entrar en ${name} sin preguntar. En Windows, ver los archivos de un servidor necesita una clave SSH y no una contraseña.`, `${name} could not be entered without asking. On Windows, looking at the files of a server needs an SSH key and not a password.`)
      : t(`No se pudieron pedir los archivos a ${name}.`, `The files could not be asked for to ${name}.`)) + more;
  return said;
}
/** The sessions that there are on the server of a connection, after ending one if it is said. */
export async function sessionsOf(pane: Pane, end: string | null = null): Promise<FarSession[]> {
  const remote = remoteOf(pane);
  const name = serverOf(pane);
  if (!remote || !name) return [];
  try {
    return await ipc.farSessions({ pane: pane.id, name, args: sshArgs({ ...remote, tunnels: "", command: "", forwardAgent: false }), end });
  } catch (error) {
    const [code] = errorText(error).split(" ", 1);
    const title = pane.title ?? pane.profile.name;
    if (code === "NO_TMUX") throw new Error(withoutTmux(title));
    if (code === "WAITING") throw new Error(t(`Entra primero en ${title}.`, `Go into ${title} first.`));
    if (code === "GONE") throw new Error(t("Esa sesión ya no está en el servidor.", "That session is no longer on the server."));
    throw new Error(farProblem(error, title));
  }
}
const withoutTmux = (name: string) => t(`${name} no tiene tmux. Instálalo en ese servidor; en Ubuntu o Debian, con: sudo apt install tmux`, `${name} has no tmux. Install it on that server; on Ubuntu or Debian, with: sudo apt install tmux`);

/** Asks where the terminal is and how its Git is. One question at a time, and none after one that failed until
 *  somebody asks for it: what fails because of a password would count as an attempt each time. */
export function lookFar(id: string): Promise<unknown> {
  const before = asking.get(id);
  if (before) return before;
  const now = look(id).finally(() => asking.delete(id));
  asking.set(id, now);
  return now;
}
async function look(id: string) {
  const pane = get().panes[id];
  const name = serverOf(pane);
  if (!pane?.remote || pane.remote.copy || terms.get(id)?.snapshot().phase !== "running") return;
  if (get().far[id]?.problem) return;
  const remote = remoteOf(pane);
  if (!remote || !name) return change(id, { problem: t("No se entiende con qué opciones se abrió esta conexión.", "The options this connection was opened with are not understood.") });
  const chosen = get().far[id]?.chosen ?? null;
  try {
    const seen = await ipc.farLook({ pane: id, name, args: sshArgs({ ...remote, tunnels: "", command: "", forwardAgent: false }), dir: chosen, last: last.get(name) ?? null });
    // Another folder was chosen, or it was closed, while it answered.
    if (!get().panes[id] || (get().far[id]?.chosen ?? null) !== chosen) return;
    const git: { info: GitInfo; files: Changed[] } | null = seen.git ? { info: seen.git[0], files: seen.git[1] } : null;
    const was = get().far[id]?.root;
    // With files open it is only left for another repository, as a project of here: after a cut the terminal begins
    // again in the home folder, and what was being written has to stay in sight.
    const stays = chosen === null && !git && was && useEditor.getState().files.some((one) => one.root === was);
    const root = stays ? was : chosen === null && git ? git.info.root : farRoot(name, seen.dir);
    last.set(name, seen.dir);
    change(id, { root, home: seen.home, at: seen.dir, followed: seen.followed, problem: null });
    if (JSON.stringify(get().git[id] ?? null) !== JSON.stringify(git)) set((s) => ({ git: { ...s.git, [id]: git } }));
  } catch (error) {
    if (!get().panes[id]) return;
    const code = errorText(error).split(" ", 1)[0];
    // Nobody is in yet: the terminal is asking who it is.
    if (code === "WAITING" || (code === "TIMEOUT" && get().far[id]?.root)) return;
    if (code === "GONE" && chosen !== null) {
      toast(farProblem(error, name));
      return change(id, { chosen: null });
    }
    change(id, { problem: farProblem(error, pane.title ?? pane.profile.name) });
  }
}
export function tryFarAgain(id: string) {
  change(id, { problem: null });
  void lookFar(id);
}
/** Another folder of the server; nothing to go where the terminal goes. */
export async function goFar(id: string, dir: string | null) {
  // Asked for: not even what is open holds it.
  change(id, { chosen: dir, problem: null, root: "" });
  await asking.get(id);
  await lookFar(id);
}
export async function chooseFar(pane: Pane) {
  const far = farOf(pane);
  if (!far?.root) return;
  const said = await askText({ title: t("Carpeta del servidor", "Folder of the server"), label: t("Su ruta; vacía para ir donde esté la terminal", "Its path; empty to go where the terminal is"), value: readFar(far.root)?.dir ?? "", action: t("Ver", "Show") });
  if (said === null || /\p{Cc}/u.test(said)) return;
  const path = said.trim();
  if (!path) return goFar(pane.id, null);
  const whole = path === "~" ? far.home : path.startsWith("~/") ? `${far.home}${path.slice(1)}` : path.startsWith("/") ? path : `${readFar(far.root)?.dir ?? ""}/${path}`;
  await goFar(pane.id, whole);
}

/** The files of the servers that nobody would be connected to without these terminals. */
function left(ids: string[]) {
  const all = get().panes;
  const rest = new Set(Object.values(all).filter((pane) => !ids.includes(pane.id)).map(serverOf));
  const gone = new Set(ids.map((id) => serverOf(all[id])).filter((name) => name !== null && !rest.has(name)));
  return useEditor.getState().files.filter((one) => gone.has(readFar(one.root)?.name ?? null));
}

export function startFar() {
  listeners.session = (pane, says) => {
    const name = pane.title ?? pane.profile.name;
    if (says === "missing") toast(`${withoutTmux(name)}. ${t("Mientras tanto, esta sesión acaba con la conexión.", "Until then, this session ends with the connection.")}`, undefined, 12_000);
    else if (says === "left") toast(t(`La sesión sigue en ${name}.`, `The session goes on in ${name}.`));
    else if (typeof says === "number")
      toast(says === 1 ? t(`Hay otra sesión esperando en ${name}.`, `There is another session waiting in ${name}.`) : t(`Hay otras ${says} sesiones esperando en ${name}.`, `There are ${says} other sessions waiting in ${name}.`), { label: t("Ver", "See"), run: () => openDialog({ type: "sessions", pane: pane.id }) }, 9000);
  };
  listeners.ending = async (pane) => {
    if (!pane.remote?.session) return true;
    return sessionsOf(pane, pane.remote.session).then(() => true, (error) => (toast(errorText(error)), false));
  };
  listeners.look = async (pane) => {
    // Only what has been looked at once: a server is not asked anything that nobody wants to see.
    if (!get().far[pane.id]) return;
    // What was being asked already may have been answered before the change.
    await asking.get(pane.id);
    await lookFar(pane.id);
  };
  listeners.closing = (ids) => settle(left(ids), false);
  const closed = listeners.closed;
  listeners.closed = (id) => {
    closed(id);
    // Its pane is still there: it is told before it goes.
    const files = left([id]);
    for (const one of files) if (!one.dirty) drop(one.id);
    const kept = files.filter((one) => one.dirty);
    if (kept.length > 0) {
      const names = kept.map((one) => baseName(one.path)).join(", ");
      toast(t(`Quedó sin guardar: ${names}. Vuelve a conectar con el servidor para guardarlo.`, `Left unsaved: ${names}. Connect to the server again to save it.`), undefined, 12_000);
    }
    set((s) => {
      const { [id]: _gone, ...far } = s.far;
      return { far };
    });
  };
  const input = listeners.input;
  listeners.input = (pane, data) => {
    input(pane, data);
    // What was run may have gone to another folder: it is not waited for until the next turn.
    if (pane.remote && data.endsWith("\r") && get().far[pane.id]?.root && settings().inspector) setTimeout(() => void lookFar(pane.id), 400);
  };
  const exit = listeners.exit;
  listeners.exit = (pane) => {
    // It may come back with another password, and be somewhere else.
    if (get().far[pane.id]) change(pane.id, { problem: null, followed: false });
    exit(pane);
  };
}
