import type { Attachment } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { isWindows } from "../lib/platform";
import { readFar } from "../lib/remote";
import { fileError, openInEditor, within } from "../state/editor";
import { forget, remember, useGiven } from "../state/given";
import { hasAgents } from "../state/installed";
import { agentOf } from "../state/plans";
import { upload } from "../state/remotes";
import { activePane, activeProject, focusPane, openDialog, type Pane, projectOf, toast, useWorkspace, visiblePanes } from "../state/workspace";
import { type Given, numbersOf, pieceOf } from "../term/message";
import { terms } from "../term/term";

export const showInFolder = {
  name: () => (isWindows() ? t("Mostrar en el Explorador", "Show in Explorer") : t("Mostrar en el gestor de archivos", "Show in file manager")),
  run: (path: string) => ipc.revealPath(path).catch((error) => toast(errorText(error))),
};
/** What is looked at and not edited: a picture, a PDF. */
export const show = (file: Attachment, line: number | null = null) => openDialog({ type: "view", file, line });
/** What cannot be either says why. */
export const showFile = (path: string, why: string, line: number | null = null) => ipc.attachPath(path).then((one) => show(one, line), () => toast(why));

/** One of the server: `src/app.ts:12`, `~/x`, `/etc/hosts`. Only those of the folder that is in the panel are edited. */
async function openThere(pane: Pane, text: string) {
  const far = useWorkspace.getState().far[pane.id];
  const plain = text.trim().replace(/^["'`(<[]+|["'`)>\],;:.]+$/g, "");
  if (!far?.root) return toast(t("Los archivos de esta conexión están en el servidor. Ábrelos desde Archivos, en el panel derecho.", "The files of this connection are on the server. Open them from Files, in the right panel."));
  if (!plain) return toast(t("No hay nada bajo el cursor.", "There is nothing under the cursor."));
  const [, name, line] = /^(.+?)(?::(\d+)(?::\d+)?)?$/.exec(plain) ?? [];
  const whole = name.startsWith("/") ? name : name.startsWith("~/") ? far.home + name.slice(1) : `${far.at}/${name}`;
  const path = within(readFar(far.root)?.dir ?? "/", whole);
  if (!path) return toast(t(`«${name}» no está en la carpeta que se ve de ese servidor. Elige otra en Archivos, en el panel derecho.`, `“${name}” is not in the folder of that server that is shown. Choose another in Files, in the right panel.`));
  await openInEditor(far.root, path, line ? Number(line) : null).catch((error) => toast(fileError(error, path)));
}

/** One of the project's own is edited; any other is only looked at. */
export async function openFile(pane: Pane, text: string) {
  if (pane.remote) return openThere(pane, text);
  const found = await ipc.resolvePath(terms.get(pane.id)?.snapshot().cwd || pane.cwd, text).catch(() => null);
  if (!found) return toast(text.trim() ? t(`No hay ningún archivo «${text.trim().slice(0, 60)}».`, `There is no file “${text.trim().slice(0, 60)}”.`) : t("No hay nada bajo el cursor.", "There is nothing under the cursor."));
  if (found.isDir) return void ipc.revealPath(found.path);
  const root = projectOf(pane.projectId)?.path;
  const inside = root && within(root, found.path);
  if (inside && (await openInEditor(root, inside, found.line).then(() => true, () => false))) return;
  await ipc.attachPath(found.path).then((one) => show(one, found.line), (error) => toast(errorText(error)));
}

const running = (pane: Pane | undefined) => pane !== undefined && terms.get(pane.id)?.snapshot().phase === "running";
/** The agent that what is attached goes to: the one in front, one that is in sight, or one of the project. */
export function agentPane(): Pane | undefined {
  const { panes } = useWorkspace.getState();
  const project = activeProject()?.id;
  return [activePane(), ...visiblePanes().map((id) => panes[id]), ...Object.values(panes).filter((pane) => pane.projectId === project)].find((pane) => running(pane) && agentOf(pane) !== null);
}

/** Typed where that program is writing, as it reads a path, and never sent. */
export async function insertPaths(pane: Pane, paths: string[]): Promise<boolean> {
  try {
    const text = await ipc.quotePaths(agentOf(pane) ? "agent" : pane.remote ? "sh" : pane.profile.program, paths);
    if (!terms.get(pane.id)?.draft(`${text} `)) throw new Error();
    focusPane(pane.id);
    return true;
  } catch {
    toast(t("Ese nombre no se puede escribir aquí sin riesgo. Cámbialo o cópialo a mano.", "That name cannot be typed here safely. Rename it or copy it by hand."));
    return false;
  }
}
async function give(pane: Pane, files: (Attachment | string)[]) {
  if (files.length === 0) return;
  const paths = files.map((one) => (typeof one === "string" ? one : (one.path as string)));
  const seen = files.filter((one): one is Attachment => typeof one !== "string");
  if (await insertPaths(pane, paths)) remember(pane.id, seen);
  else for (const one of seen) void ipc.attachRemove(one.id);
}
const asTyped = (pane: Pane, all: Attachment[]): Promise<Given[]> => {
  const how = agentOf(pane) ? "agent" : pane.profile.program;
  return Promise.all(all.map(async (one) => ({ typed: one.path && (await ipc.quotePaths(how, [one.path]).catch(() => null)), kind: one.kind })));
};
/** Tells the number that each of them has in the message, now and when it changes, until it is told to stop. */
export function watchNumbers(id: string, all: Attachment[], tell: (numbers: (string | null)[]) => void): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let gone = false;
  const pane = useWorkspace.getState().panes[id];
  if (pane)
    void asTyped(pane, all).then((given) => {
      let last = "";
      const look = () => {
        const term = terms.get(id);
        const now = term ? numbersOf(term.drawn(), given) : [];
        if (last !== (last = now.join())) tell(now);
      };
      if (gone) return;
      look();
      timer = setInterval(look, 400);
    });
  return () => {
    gone = true;
    clearInterval(timer);
  };
}
let taking = Promise.resolve();
/** Out of the message again, with what stands for it there. One at a time: each looks at where the others are. */
export const takeBack = (id: string, file: Attachment) => (taking = taking.then(() => take(id, file)).catch(() => {}));
async function take(id: string, file: Attachment) {
  const pane = useWorkspace.getState().panes[id];
  const term = terms.get(id);
  const all = useGiven.getState().by[id] ?? [];
  if (!pane || !term || !all.includes(file)) return;
  term.focus();
  const given = await asTyped(pane, all);
  const done = await term.erase((screen) => pieceOf(screen, given, all.indexOf(file)));
  forget(id, file.id);
  if (done === "stuck") toast(t("No se pudo quitar del mensaje. Bórralo ahí.", "It could not be taken out of the message. Delete it there."));
}
/** Files put in what is being written in that pane, and seen under it. A folder is only its path. */
export const attachPaths = async (pane: Pane, paths: string[]) => (pane.remote ? (pane.remote.copy ? undefined : void upload(pane, paths)) : give(pane, await Promise.all(paths.map((path) => ipc.attachPath(path, true).catch(() => path)))));
/** The same with what has no path yet: a pasted picture. */
export async function attachFiles(pane: Pane, files: File[], origin = "pasted") {
  if (pane.remote) return void toast(t("Una captura pegada no llega al servidor. Guárdala y suéltala aquí como archivo.", "A pasted picture does not reach the server. Save it and drop it here as a file."));
  const all: Attachment[] = [];
  for (const file of files) {
    const name = file.name && file.name !== "image.png" ? file.name : `${t("Captura", "Screenshot")} ${new Date().toLocaleTimeString().replace(/[:/]/g, ".")}.png`;
    await ipc.attachBytes(name, await file.arrayBuffer(), origin).then((one) => all.push(one), (error) => toast(errorText(error)));
  }
  await give(pane, all);
}

/** Whether to speak of agents at all: there is one to open, or one open. */
export const canTell = () => hasAgents() || agentPane() !== undefined;
const needsAgent = () => toast(t("No hay ningún agente abierto en este proyecto.", "No agent is open in this project."), { label: t("Nuevo agente", "New agent"), run: () => openDialog({ type: "agent" }) });
/** A piece of text put in the message to the agent, for the user to go on writing and send it. */
export function tellAgent(text: string): boolean {
  const pane = agentPane();
  if (!pane) return (needsAgent(), false);
  if (!terms.get(pane.id)?.draft(`${text.trimEnd()} `)) return (toast(t("Ese agente todavía no está listo para recibirlo.", "That agent is not ready to take it yet.")), false);
  focusPane(pane.id);
  return true;
}
export function giveAgent(paths: string[]) {
  const pane = agentPane();
  if (!pane) return needsAgent();
  void attachPaths(pane, paths);
}
