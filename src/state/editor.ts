import { create } from "zustand";
import type { FileText } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName, samePath, within } from "../lib/platform";
import { readFar } from "../lib/remote";
import { settings, useSettings } from "./settings";
import { terms } from "../term/term";
import { activePane, choose, refreshAllGit, rootInFront, toast, useWorkspace } from "./workspace";

export { within };

/** A file open in the editor. Its text lives with the editor itself (`ui/code.ts`), not here. */
export interface OpenFile {
  id: string;
  root: string;
  /** Inside the project, with `/` everywhere. */
  path: string;
  dirty: boolean;
  readOnly: boolean;
  /** Somebody else wrote it while it had unsaved changes, or took it away. */
  trouble: "changed" | "gone" | null;
  /** It is not text but a picture, a PDF or a document: it is only looked at. */
  picture?: boolean;
}
/** What the editor lends to whoever has to save, compare or replace a text. */
export interface Body {
  text: () => string;
  /** From now on this is what is on the disk. */
  saved: (text: string) => void;
  /** Puts another text in its place, moving the cursor as little as possible. */
  replace: (text: string) => void;
}
interface Store {
  files: OpenFile[];
  /** The one in front, by project. It may be of another one, that came along with a terminal. */
  active: Record<string, string>;
  /** Of other projects, by terminal: what was open beside it when it went to another folder stays with it. */
  along: Record<string, string[]>;
  /** Over the terminals instead of beside them. */
  large: boolean;
  /** Where to go in a file that was just opened, and that it wants the keyboard. */
  jump: { id: string; line: number | null } | null;
  /** Markdown that is to be seen as it is written, whatever was chosen: somebody goes to one of its lines. */
  asCode: string | null;
}

export const useEditor = create<Store>(() => ({ files: [], active: {}, along: {}, large: false, jump: null, asCode: null }));
const get = useEditor.getState;
const set = useEditor.setState;
export const bodies = new Map<string, Body>();
/** What each file was the last time it was read or written from here. */
const known = new Map<string, FileText>();
const onDisk = new Map<string, FileText>();
const saving = new Set<string>();

/** A picture on the disk went, or came back. */
export const missing = (id: string, gone: boolean) => (fileOf(id)?.trouble === "gone") !== gone && change(id, { trouble: gone ? "gone" : null });
const change = (id: string, next: Partial<OpenFile>) => set((s) => ({ files: s.files.map((one) => (one.id === id ? { ...one, ...next } : one)) }));
export const fileOf = (id: string | undefined) => get().files.find((one) => one.id === id);
export const markDirty = (id: string, dirty: boolean) => fileOf(id)?.dirty !== dirty && change(id, { dirty });
/** Its whole path, where it is: of a file of a server, the one it has there. */
export const absolute = (file: Pick<OpenFile, "root" | "path">) => (readFar(file.root) ? `${readFar(file.root)?.dir.replace(/\/$/, "")}/${file.path}` : file.root.includes("\\") ? `${file.root}\\${file.path.replaceAll("/", "\\")}` : `${file.root.replace(/\/$/, "")}/${file.path}`);
/** What is open beside a terminal: the files of its project and the ones that came along with it, and which is in front. */
export function beside(root: string, pane: string | undefined, { files, active, along }: Store = get()): { files: OpenFile[]; file: OpenFile | undefined } {
  const came = along[pane ?? ""] ?? [];
  const mine = files.filter((one) => one.root === root || came.includes(one.id));
  const chosen = mine.find((one) => one.id === active[root]);
  // The one in front may be of a terminal that is in the same project and brought it.
  return { files: mine, file: chosen ?? mine.find((one) => (active[root] ? one.root === root : came.includes(one.id))) ?? (active[root] ? mine[0] : undefined) };
}
export const fileInFront = () => beside(rootInFront(), activePane()?.id).file;
/** The one that is that file, whichever project it was opened from: twice, each would write over the other. */
const already = (root: string, path: string) => {
  const whole = absolute({ root, path });
  return get().files.find((one) => (one.root === root && one.path === path) || (!readFar(root) && !readFar(one.root) && samePath(absolute(one), whole)));
};
/** A terminal that goes to another project takes along what was open beside it. */
export function startEditor() {
  useWorkspace.subscribe((now, before) => {
    if (now.panes === before.panes) return;
    for (const [id, pane] of Object.entries(now.panes)) {
      const was = before.panes[id];
      if (!was || was.projectId === pane.projectId || pane.remote) continue;
      const [from, to] = [was, pane].map((one) => now.projects.find((project) => project.id === one.projectId)?.path);
      if (!from || !to) continue;
      const { files, file } = beside(from, id);
      if (file) set((s) => ({ along: { ...s.along, [id]: files.map((one) => one.id) }, active: { ...s.active, [to]: file.id } }));
    }
  });
}
/** The editor takes all the room, and there is no terminal in sight. */
export const coversTerminals = () => get().large && !useWorkspace.getState().focusMode && fileInFront() !== undefined;

export function fileError(error: unknown, path: string): string {
  const name = baseName(path);
  const code = errorText(error);
  if (/^(WAITING|UNREACHABLE|TIMEOUT|NO_SHELL|CUT)\b/.test(code)) return t("No se pudo llegar al servidor. No se perdió nada: vuelve a conectar y prueba otra vez.", "The server could not be reached. Nothing was lost: connect again and try once more.");
  return (
    {
      OUTSIDE: t(`«${name}» está fuera del proyecto, o en su carpeta .git.`, `“${name}” is outside the project, or in its .git folder.`),
      GONE: t(`«${name}» ya no está.`, `“${name}” is no longer there.`),
      EXISTS: t(`Ya existe «${name}».`, `“${name}” already exists.`),
      DENIED: t(`El sistema no deja escribir «${name}».`, `The system does not let “${name}” be written.`),
      NO_TRASH: t(`No se pudo mover «${name}» a la Papelera. Sigue donde estaba.`, `“${name}” could not be moved to the trash. It is still where it was.`),
      NOT_TEXT: t(`«${name}» no es un archivo de texto.`, `“${name}” is not a text file.`),
      TOO_BIG: t(`«${name}» pesa más de 5 MB: es demasiado para editarlo aquí.`, `“${name}” is over 5 MB: too much to edit here.`),
      CHANGED: t(`«${name}» cambió en el disco.`, `“${name}” changed on the disk.`),
    }[code] ?? code
  );
}

// --- Opening and closing ---------------------------------------------------------------------------

function remember() {
  const { files, active } = get();
  const kept: Record<string, { open: string[]; active: string | null }> = { ...settings().editing };
  for (const root of new Set([...Object.keys(kept), ...files.map((one) => one.root)])) {
    // One of a server cannot be read until somebody connects again.
    if (readFar(root)) continue;
    const mine = files.filter((one) => one.root === root);
    // A project that was not looked at today keeps what it had.
    if (mine.length > 0) kept[root] = { open: mine.map((one) => one.path), active: mine.find((one) => one.id === active[root])?.path ?? null };
    else if (restored.has(root)) delete kept[root];
  }
  useSettings.getState().set("editing", kept);
}
const restored = new Set<string>();
/** The files a project had open the last time. Their text is read when they are looked at. */
export function restore(root: string) {
  if (restored.has(root)) return;
  restored.add(root);
  const was = settings().editing[root];
  if (!Array.isArray(was?.open)) return;
  const files = was.open.filter((path) => typeof path === "string" && !already(root, path)).map(fresh(root));
  if (files.length === 0) return;
  const front = files.find((one) => one.path === was.active) ?? files[0];
  set((s) => ({ files: [...files, ...s.files], active: { [root]: front.id, ...s.active } }));
}
const fresh = (root: string) => (path: string): OpenFile => ({ id: crypto.randomUUID(), root, path, dirty: false, readOnly: false, trouble: null });

export const textOf = (id: string) => known.get(id)?.text;
export async function load(id: string) {
  const file = fileOf(id);
  if (!file || file.picture || known.has(id)) return;
  try {
    const found = await readText(file.root, file.path);
    if (!found || !fileOf(id)) return;
    known.set(id, found);
    change(id, { readOnly: found.readOnly });
  } catch (error) {
    if (await isSeen(file, error)) return void (fileOf(id) && change(id, { picture: true, readOnly: true }));
    // One that was open the last time and is not there any more says so once, and goes.
    drop(id);
    toast(fileError(error, file.path));
  }
}

/** A PDF may be all letters, and is not to be read as such. */
async function readText(root: string, path: string) {
  const found = await ipc.fileRead(root, path, null);
  if (found?.text.startsWith("%PDF-") && !readFar(root)) throw new Error("NOT_TEXT");
  return found;
}
/** What could not be read as text may be something to look at. It is told by what it has, whatever its name ends in. */
async function isSeen(file: Pick<OpenFile, "root" | "path">, error: unknown): Promise<boolean> {
  if (readFar(file.root) || !/^(NOT_TEXT|TOO_BIG)$/.test(errorText(error))) return false;
  const found = await ipc.attachPath(absolute(file)).catch(() => null);
  if (found) void ipc.attachRemove(found.id);
  return found !== null && ["image", "pdf", "docx"].includes(found.kind);
}

/** Opens it, or brings it to the front. Throws the reason when it is not something to edit. */
export async function openInEditor(root: string, path: string, line: number | null = null): Promise<string | undefined> {
  restore(root);
  let file = already(root, path);
  if (!file) {
    const found = await readText(root, path).catch(async (error) => {
      if (await isSeen({ root, path }, error)) return "seen" as const;
      throw error;
    });
    if (!found) return;
    // It may have been asked for twice.
    file = already(root, path);
    if (!file) {
      file = { ...fresh(root)(path), ...(found === "seen" ? { picture: true, readOnly: true } : { readOnly: found.readOnly }) };
      if (found !== "seen") known.set(file.id, found);
      const next = file;
      set((s) => ({ files: [...s.files, next] }));
    }
  }
  // An agent may have just written it: the line is one of what is on the disk now.
  else if (line !== null) await look(file.id);
  bringUp(file.id, line);
  return file.id;
}
/** Opens it without bringing it to the front. Its text comes with `load`. */
export function openBehind(root: string, path: string): string {
  const was = already(root, path);
  if (was) return was.id;
  const file = fresh(root)(path);
  set((s) => ({ files: [...s.files, file] }));
  remember();
  return file.id;
}
export function bringUp(id: string, line: number | null = null) {
  const file = fileOf(id);
  if (!file) return;
  if (useWorkspace.getState().focusMode) useWorkspace.setState({ focusMode: false });
  const [root, pane] = [rootInFront(), activePane()?.id ?? ""];
  // Of another project, and asked for here: it is seen here.
  if (root && file.root !== root && !get().along[pane]?.includes(id)) set((s) => ({ along: { ...s.along, [pane]: [...(s.along[pane] ?? []), id] } }));
  set((s) => ({ active: { ...s.active, [file.root]: id, ...(root && { [root]: id }) }, jump: { id, line }, asCode: line === null ? s.asCode : id }));
  remember();
}

export function drop(id: string) {
  const file = fileOf(id);
  if (!file) return;
  const [front, pane] = [rootInFront(), activePane()?.id];
  const nextIn = (root: string) => {
    const { files } = root === front ? beside(root, pane) : { files: get().files.filter((one) => one.root === root) };
    const at = files.findIndex((one) => one.id === id);
    return at < 0 ? files[0] : (files[at + 1] ?? files[at - 1]);
  };
  const seen = fileInFront()?.id === id;
  const active = { ...get().active };
  for (const root of Object.keys(active)) {
    if (active[root] !== id) continue;
    const next = nextIn(root);
    if (next) active[root] = next.id;
    else delete active[root];
  }
  const next = seen ? active[front] : undefined;
  for (const map of [bodies, known, onDisk]) map.delete(id);
  set((s) => ({
    files: s.files.filter((one) => one.id !== id),
    active,
    along: Object.fromEntries(Object.entries(s.along).map(([pane, ids]) => [pane, ids.filter((one) => one !== id)])),
    large: s.large && (!seen || next !== undefined),
    jump: next ? { id: next, line: null } : null,
  }));
  remember();
}

/** Asks what to do with what is not saved. False when it was thought better of. */
export async function settle(files: OpenFile[], leaving: boolean): Promise<boolean> {
  const dirty = files.filter((one) => one.dirty);
  if (dirty.length === 0) return true;
  const names = dirty.map((one) => baseName(one.path)).join(", ");
  const said = await choose({
    title: dirty.length === 1 ? t(`¿Guardar los cambios de ${names}?`, `Save the changes to ${names}?`) : t(`¿Guardar los cambios de ${dirty.length} archivos?`, `Save the changes to ${dirty.length} files?`),
    body: dirty.length === 1 ? t("Si no los guardas, se pierden.", "If you do not save them, they are lost.") : t(`Si no los guardas, se pierden: ${names}.`, `If you do not save them, they are lost: ${names}.`),
    action: leaving ? t("Guardar y salir", "Save and quit") : t("Guardar", "Save"),
    other: t("No guardar", "Do not save"),
  });
  if (said === null) return false;
  if (said === "other") return true;
  for (const one of dirty) if (!(await saveFile(one.id))) return bringUp(one.id), false;
  return true;
}
export const settleAll = () => settle(get().files, true);
export async function closeFile(id: string) {
  const file = fileOf(id);
  if (file && (await settle([file], false))) drop(id);
}
export async function closeFiles(files: OpenFile[]) {
  if (await settle(files, false)) for (const one of files) drop(one.id);
}

/** ⌘W where files are written closes a file, and not the terminal beside it. */
export function closeInFront(): boolean {
  const file = fileInFront();
  if (!file) return false;
  void closeFile(file.id).then(() => fileInFront() || terms.get(activePane()?.id ?? "")?.focus());
  return true;
}

// --- Saving, and what others write -----------------------------------------------------------------

export async function saveFile(id: string): Promise<boolean> {
  const file = fileOf(id);
  const body = bodies.get(id);
  if (!file || !body || saving.has(id)) return false;
  if (!file.dirty && file.trouble !== "gone") return true;
  saving.add(id);
  try {
    const text = body.text();
    const stamp = await ipc.fileSave(file.root, file.path, text, file.trouble === "gone" ? null : (known.get(id)?.stamp ?? null));
    known.set(id, { text, stamp, readOnly: false });
    onDisk.delete(id);
    body.saved(text);
    change(id, { trouble: null });
    refreshAllGit();
    return true;
  } catch (error) {
    const code = errorText(error);
    if (code === "GONE") change(id, { trouble: "gone" });
    else if (code !== "CHANGED") toast(fileError(error, file.path));
    saving.delete(id);
    // What it is now is read, to be able to choose between the two.
    if (code === "CHANGED") await look(id);
    return false;
  } finally {
    saving.delete(id);
  }
}

/** Whether somebody else, an agent for one, wrote it. What has no changes of its own just follows. */
export async function look(id: string) {
  const file = fileOf(id);
  const was = known.get(id);
  const body = bodies.get(id);
  if (!file || !was || !body || saving.has(id)) return;
  try {
    const found = await ipc.fileRead(file.root, file.path, was.stamp);
    if (saving.has(id) || known.get(id) !== was || !fileOf(id)) return;
    if (!found) return void (file.trouble && change(id, { trouble: null }));
    if (fileOf(id)?.dirty && body.text() !== found.text) {
      onDisk.set(id, found);
      return void (file.trouble !== "changed" && change(id, { trouble: "changed" }));
    }
    take(id, found);
  } catch (error) {
    if (errorText(error) === "GONE" && file.trouble !== "gone") change(id, { trouble: "gone" });
  }
}
function take(id: string, found: FileText) {
  known.set(id, found);
  onDisk.delete(id);
  bodies.get(id)?.replace(found.text);
  change(id, { trouble: null, readOnly: found.readOnly });
}
export function takeTheirs(id: string) {
  const found = onDisk.get(id);
  if (found) take(id, found);
  set({ jump: { id, line: null } });
}
/** The next time it is saved it goes over the other one. */
export function keepMine(id: string) {
  const found = onDisk.get(id);
  if (found) known.set(id, found);
  onDisk.delete(id);
  change(id, { trouble: null });
  set({ jump: { id, line: null } });
}

/** What that open file is called from `root`, if it is there. */
const calledIn = (root: string, one: OpenFile) => (one.root === root ? one.path : readFar(root) || readFar(one.root) ? null : within(root, absolute(one)));
/** Those open that are that file, or are inside that folder. */
export const openIn = (root: string, path: string) => get().files.filter((one) => ((name) => name === path || name?.startsWith(`${path}/`))(calledIn(root, one)));
/** A file or a folder has another name: the open ones follow it. */
export function renamed(root: string, from: string, to: string) {
  set((s) => ({
    files: s.files.map((one) => {
      const name = calledIn(root, one);
      if (name !== from && !name?.startsWith(`${from}/`)) return one;
      const next = to + (name as string).slice(from.length);
      if (one.root === root) return { ...one, path: next };
      const path = within(one.root, absolute({ root, path: next }));
      return path ? { ...one, path } : one;
    }),
  }));
  remember();
}
