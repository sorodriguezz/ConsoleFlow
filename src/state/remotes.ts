import { create } from "zustand";
import type { Ssh } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { baseName, isMac, isWindows } from "../lib/platform";
import { addressOf, readArgs, readFar, type Remote, scpArgs, sshArgs, wrongWith } from "../lib/remote";
import { settings, useSettings } from "./settings";
import { askText, openDialog, openTab, type Pane, renewRemotes, splitPane, toast, useWorkspace } from "./workspace";

/** The connections to other computers. They are the system's `ssh` in a terminal: its keys, its agent, its
 *  `known_hosts`, and what it asks is answered there. */

export const useSsh = create<{ found: Ssh | null }>(() => ({ found: null }));
/** Read again each time: the configuration is somebody's file, and `ssh` may have just been installed. */
export async function lookForSsh(): Promise<Ssh> {
  const found = await ipc.sshLook().catch(() => ({ program: null, copier: null, hosts: [] }));
  useSsh.setState({ found });
  return found;
}
export const withoutSsh = () =>
  isWindows()
    ? t("Falta el cliente SSH de Windows. Se añade en Configuración › Sistema › Características opcionales › Cliente OpenSSH.", "The SSH client of Windows is missing. Add it in Settings › System › Optional features › OpenSSH Client.")
    : isMac()
      ? t("No se encontró el programa ssh.", "The ssh program was not found.")
      : t("Falta el programa ssh. Instala el paquete openssh-client.", "The ssh program is missing. Install the openssh-client package.");

export type Where = "tab" | "row" | "column";
/** One saved, one typed just now (without `id`), or one that `ssh` knows by its name. */
export async function connect(remote: Omit<Remote, "id"> & { id?: string }, where: Where = "tab", beside?: string, session?: string) {
  const wrong = wrongWith(remote);
  if (wrong) return editRemote(remote);
  const { program } = useSsh.getState().found ?? (await lookForSsh());
  if (!program) return void (useSsh.setState({ found: null }), toast(withoutSsh(), undefined, 9000));
  const at = addressOf(remote);
  const opening = { remote: { id: remote.id ?? null, at, persist: remote.persist || session !== undefined || undefined, session }, profile: { name: remote.name || at, program, args: sshArgs(remote), env: [] as [string, string][] } };
  await (where === "tab" ? openTab(opening) : splitPane(where, opening, beside));
}
/** Another session where this one is: a new one, or that one of the server. */
export async function connectAgain(pane: Pane, where: Where, session?: string) {
  const saved = savedOf(pane);
  if (saved) return connect(saved, where, pane.id, session);
  const opening = { remote: pane.remote && { ...pane.remote, session, persist: pane.remote.persist || session !== undefined || undefined }, profile: pane.profile };
  await (where === "tab" ? openTab(opening) : splitPane(where, opening, pane.id));
}

/** The last folder of each server that something was taken to. */
const folders = new Map<string, string>();
/** Copies with `scp`, in a terminal under the connection: there it says how far it is and asks for the password, if it
 *  has to. When it ends well it goes away by itself. */
async function copy(pane: Pane, title: string, what: Parameters<typeof scpArgs>[1]) {
  const remote = savedOf(pane) ?? readArgs(pane.profile.args);
  const { copier } = useSsh.getState().found ?? (await lookForSsh());
  if (!remote || !pane.remote || !copier) return toast(remote ? t("No se encontró el programa scp, que viene con ssh.", "The scp program, which comes with ssh, was not found.") : t("No se entiende con qué opciones se abrió esta conexión.", "The options this connection was opened with are not understood."));
  await splitPane("column", { title, remote: { id: null, at: pane.remote.at, copy: true, via: pane.id }, profile: { name: title, program: copier, args: scpArgs(remote, what), env: [] } }, pane.id);
}
/** To the folder that is said, or to the one that is asked for. */
export async function upload(pane: Pane, paths: string[], into?: string) {
  const name = nameOf(pane);
  const what = paths.length === 1 ? baseName(paths[0]) : t(`${paths.length} archivos`, `${paths.length} files`);
  const to = into ?? await askText({ title: t(`Subir ${what} a ${name}`, `Upload ${what} to ${name}`), label: t("Carpeta del servidor; vacía para la tuya", "Folder of the server; empty for yours"), value: folders.get(name) ?? seenIn(pane), action: t("Subir", "Upload") });
  if (to === null || /\p{Cc}/u.test(to)) return;
  folders.set(name, to);
  await copy(pane, t(`Subir ${what} a ${name}`, `Upload ${what} to ${name}`), { up: paths, to });
}
export async function download(pane: Pane, what?: string) {
  const name = nameOf(pane);
  const from = what ?? await askText({ title: t(`Bajar de ${name}`, `Download from ${name}`), label: t("Ruta del archivo o carpeta en el servidor", "Path of the file or folder on the server"), value: "", action: t("Elegir dónde…", "Choose where…") });
  if (!from?.trim() || /\p{Cc}/u.test(from)) return;
  const to = await ipc.pickFolder();
  if (to) await copy(pane, t(`Bajar ${baseName(from.trim())} de ${name}`, `Download ${baseName(from.trim())} from ${name}`), { down: from, to });
}
/** The folder of the server that is in the panel. */
const seenIn = (pane: Pane) => readFar(useWorkspace.getState().far[pane.id]?.root ?? "")?.dir ?? "";
const nameOf = (pane: Pane) => pane.title ?? pane.profile.name;

export const savedOf = (pane: Pane) => (pane.remote?.id ? settings().remotes.find((one) => one.id === pane.remote?.id) : undefined);
export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The sessions that were opened with it are called as it is now. */
export function saveRemote(remote: Remote) {
  const { remotes } = settings();
  const next = remotes.some((one) => one.id === remote.id) ? remotes.map((one) => (one.id === remote.id ? remote : one)) : [...remotes, remote];
  useSettings.getState().set("remotes", next);
  renewRemotes();
}
export function forgetRemote(remote: Remote) {
  const { remotes } = settings();
  useSettings.getState().set("remotes", remotes.filter((one) => one.id !== remote.id));
  renewRemotes();
  // Sooner undone than asked about: nothing that is open is closed.
  toast(t(`Se quitó «${remote.name}».`, `“${remote.name}” was removed.`), { label: t("Deshacer", "Undo"), run: () => saveRemote(remote) });
}
export const editRemote = (remote: Partial<Remote> = {}, pane?: string) => openDialog({ type: "remote", remote, pane });
