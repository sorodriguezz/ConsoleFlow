import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { type Action, defaultKey, keymap, keyOf, showKey } from "../lib/keys";
import { isMac, platform } from "../lib/platform";
import { goToNext } from "../state/attention";
import { closeInFront, fileInFront, useEditor } from "../state/editor";
import { isPossible } from "../state/installed";
import { settings, useSettings } from "../state/settings";
import { toggleTogether } from "../state/together";
import { toggleVoice, voiceKey } from "../state/voice";
import {
  activePane, activeTab, closePane, closeWindow, equalizePanes, folderInFront, type InspectorTab, openDialog, openTab, requestQuit, restartPane, reopen, rootInFront, saveLayoutAs,
  splitPane, stepPane, stepTab, stopsInOrder, focusPane, toast, toggleMaximize, useWorkspace, listeners,
  activeProject,
} from "../state/workspace";
import { terms } from "../term/term";
import { attachPaths, openFile, tellAgent } from "./files";
import { seeOutput } from "./Lens";
import { toggleReader } from "../state/reader";
import { takeWorkspace } from "./Workspaces";
import { captureSelection } from "./Handoff";
import { showPast } from "./Past";

export const actionName = (action: Action): string =>
  ({
    "app.palette": t("Paleta de comandos", "Command palette"),
    "app.settings": t("Ajustes", "Settings"),
    "app.quit": t("Salir", "Quit"),
    "window.close": t("Cerrar la ventana", "Close window"),
    "app.about": t("Acerca de ConsoleFlow", "About ConsoleFlow"),
    "tab.new": t("Nueva pestaña", "New tab"),
    "tab.newWith": t("Nueva terminal con otro shell…", "New terminal with another shell…"),
    "remote.connect": t("Conectar a un servidor por SSH…", "Connect to a server over SSH…"),
    "tab.next": t("Pestaña siguiente", "Next tab"),
    "tab.previous": t("Pestaña anterior", "Previous tab"),
    "pane.splitRight": t("Dividir a la derecha", "Split right"),
    "pane.splitDown": t("Dividir hacia abajo", "Split down"),
    "pane.close": t("Cerrar el panel", "Close pane"),
    "pane.maximize": t("Maximizar o devolver el panel", "Maximize or restore pane"),
    "pane.next": t("Panel siguiente", "Next pane"),
    "pane.previous": t("Panel anterior", "Previous pane"),
    "pane.equalize": t("Igualar el tamaño de los paneles", "Even out the panes"),
    "pane.together": t("Escribir en todas las terminales a la vez", "Type in all the terminals at once"),
    "pane.restart": t("Reiniciar la sesión del panel", "Restart the pane's session"),
    "layout.restore": t("Reabrir la última terminal cerrada", "Reopen the last closed terminal"),
    "layout.closed": t("Terminales cerradas…", "Closed terminals…"),
    "layout.save": t("Guardar distribución…", "Save layout…"),
    "layout.open": t("Distribuciones guardadas…", "Saved layouts…"),
    "view.sidebar": t("Mostrar u ocultar el panel lateral", "Toggle sidebar"),
    "view.inspector": t("Mostrar u ocultar el panel derecho", "Toggle right panel"),
    "view.focus": t("Modo enfoque", "Focus mode"),
    "view.blocks": t("Índice de bloques", "Block index"),
    "view.folded": t("Vista plegable de bloques", "Folded block view"),
    "view.theme": t("Cambiar entre claro y oscuro", "Switch light and dark"),
    "zoom.in": t("Aumentar la interfaz", "Zoom in"),
    "zoom.out": t("Reducir la interfaz", "Zoom out"),
    "zoom.reset": t("Tamaño normal", "Actual size"),
    "terminal.find": t("Buscar en la terminal", "Find in terminal"),
    "terminal.clear": t("Limpiar la terminal", "Clear terminal"),
    "block.previous": t("Comando o mensaje anterior", "Previous command or message"),
    "block.next": t("Comando o mensaje siguiente", "Next command or message"),
    "block.previousFailed": t("Error anterior", "Previous error"),
    "block.attachError": t("Pasar el último error al agente", "Give the last error to the agent"),
    "block.filter": t("Filtrar la última salida…", "Filter the last output…"),
    "flow.lens": t("Flow Lens · Ver la última salida", "Flow Lens · View last output"),
    "flow.handoff": "Flow Handoff…",
    "flow.watch": "Flow Watch…",
    "reader.toggle": t("Leer la respuesta del agente", "Read the answer of the agent"),
    "flow.replay": t("Flow Replay · Recetas y comparaciones", "Flow Replay · Recipes and comparisons"),
    "flow.workspaceExport": t("Flow Workspaces · Guardar en consoleflow.json…", "Flow Workspaces · Save to consoleflow.json…"),
    "flow.workspaceImport": t("Flow Workspaces · Abrir un consoleflow.json…", "Flow Workspaces · Open a consoleflow.json…"),
    "flow.timeline": t("Flow Time Machine · Lo que pasó en el proyecto", "Flow Time Machine · What happened in the project"),
    "file.openUnderCursor": t("Abrir archivo bajo el cursor", "Open file under cursor"),
    "file.attach": t("Adjuntar un archivo…", "Attach a file…"),
    "file.find": t("Buscar un archivo del proyecto", "Find a file of the project"),
    "file.search": t("Buscar dentro de los archivos", "Search inside the files"),
    "view.files": t("Archivos del proyecto", "Project files"),
    "history.search": t("Historial de comandos", "Command history"),
    "command.saved": t("Mis comandos…", "My commands…"),
    "job.list": t("Programados…", "Scheduled…"),
    "secret.list": t("Secretos…", "Secrets…"),
    "draft.edit": t("Redactar en varias líneas", "Write in several lines"),
    "voice.toggle": t("Dictar con la voz", "Dictate by voice"),
    "agent.launch": t("Iniciar un agente…", "Start an agent…"),
    "agent.past": t("Conversaciones anteriores…", "Past conversations…"),
    "agent.prompts": t("Mis prompts…", "My prompts…"),
    "attention.next": t("Ir a la siguiente solicitud", "Go to the next request"),
    "attention.show": t("Avisos", "Notices"),
    "usage.show": t("Consumo de las suscripciones", "Subscription usage"),
    "changes.show": t("Cambios y Git", "Changes and Git"),
    "changes.past": t("Historial de Git", "Git history"),
    "project.open": t("Abrir una carpeta…", "Open a folder…"),
  })[action];

export const keyFor = (action: Action) => showKey(settings().keys[action] ?? defaultKey(action));

function show(tab: InspectorTab) {
  const { inspectorTab } = useWorkspace.getState();
  const open = settings().inspector;
  useWorkspace.setState({ inspectorTab: tab });
  useSettings.getState().set("inspector", !(open && inspectorTab === tab));
}
const zoom = (to: number) => useSettings.getState().set("zoom", Math.min(2, Math.max(0.7, Math.round(to * 10) / 10)));
/** Where the keyboard is: over a file, ⌘W and ⌘F are about the file. */
const inEditor = () => document.activeElement?.closest(".editor") !== null && document.activeElement !== null && fileInFront() !== undefined;
const term = () => terms.get(activePane()?.id ?? "");

export function tellLastError() {
  const one = term();
  if (!one) return;
  const block = one.lastFailed();
  if (!block) return toast(t("No hay ningún comando con error en este panel.", "No command failed in this pane."));
  tellAgent(`$ ${block.command}\n${one.textOf(block, 2000)}\n[${t("código de salida", "exit code")} ${block.exit}]\n`);
}

export function perform(action: Action) {
  if (!isPossible(action)) return;
  const { set, settings: s } = useSettings.getState();
  switch (action) {
    case "app.palette":
      return openDialog(useWorkspace.getState().dialog?.type === "palette" ? null : { type: "palette" });
    case "app.settings":
      return openDialog({ type: "settings" });
    case "app.about":
      return openDialog({ type: "about" });
    case "app.quit":
      return void requestQuit();
    case "window.close":
      return void closeWindow();
    case "tab.new":
      return void openTab();
    case "tab.newWith":
      return openDialog({ type: "shells" });
    case "remote.connect":
      return openDialog({ type: "remotes" });
    case "tab.next":
      return stepTab(1);
    case "tab.previous":
      return stepTab(-1);
    case "pane.splitRight":
      return void splitPane("row");
    case "pane.splitDown":
      return void splitPane("column");
    case "pane.close": {
      if (inEditor() && closeInFront()) return;
      const tab = activeTab();
      return void (tab && closePane(tab.focused));
    }
    case "pane.maximize":
      if (inEditor()) return useEditor.setState((e) => ({ large: !e.large }));
      return toggleMaximize();
    case "pane.next":
      return stepPane(1);
    case "pane.previous":
      return stepPane(-1);
    case "pane.equalize":
      return equalizePanes();
    case "pane.together":
      return toggleTogether();
    case "pane.restart": {
      const pane = activePane();
      return void (pane && restartPane(pane.id));
    }
    case "layout.restore":
      return void reopen();
    case "layout.closed":
      return openDialog({ type: "closed" });
    case "layout.open":
      return openDialog({ type: "layouts" });
    case "layout.save":
      return void saveLayoutAs();
    case "view.sidebar":
      return set("sidebar", !s.sidebar);
    case "view.inspector":
      return set("inspector", !s.inspector);
    case "view.focus":
      return useWorkspace.setState((w) => ({ focusMode: !w.focusMode }));
    case "view.blocks":
      return set("blocks", !s.blocks);
    case "view.folded": {
      const pane = activePane();
      return useWorkspace.setState((w) => ({ folded: w.folded === pane?.id ? null : (pane?.id ?? null) }));
    }
    case "view.theme":
      return set("theme", document.documentElement.style.colorScheme === "dark" ? "light" : "dark");
    case "zoom.in":
      return zoom(s.zoom + 0.1);
    case "zoom.out":
      return zoom(s.zoom - 0.1);
    case "zoom.reset":
      return zoom(1);
    case "terminal.find":
      if (inEditor()) return void window.dispatchEvent(new Event("cf:find-in-file"));
      return useWorkspace.setState({ finding: activePane()?.id ?? null });
    case "terminal.clear":
      return term()?.xterm.clear();
    case "block.previous":
      return term()?.hop(-1);
    case "block.next":
      return term()?.hop(1);
    case "block.previousFailed":
      return void term()?.step(-1, true);
    case "block.attachError":
      return tellLastError();
    case "block.filter": {
      const pane = activePane();
      return pane && useWorkspace.setState({ folded: null, filtering: { pane: pane.id, block: term()?.snapshot().blocks.at(-1)?.id ?? null } });
    }
    case "flow.lens": {
      const pane = activePane();
      const block = term()?.snapshot().blocks.at(-1);
      if (pane && block) return seeOutput(pane.id, block);
      return toast(t("Todavía no hay un bloque de salida.", "There is no output block yet."));
    }
    case "flow.handoff":
      return openDialog({ type: "handoff", pane: activePane()?.id ?? null, source: captureSelection(term()?.xterm.getSelection() ?? "", activePane()?.id ?? null) });
    case "flow.watch": {
      const pane = activePane();
      if (pane) return openDialog({ type: "watch", pane: pane.id });
      return;
    }
    case "reader.toggle": {
      const pane = activePane();
      return void (pane && toggleReader(pane.id));
    }
    case "flow.replay": {
      const project = activeProject();
      if (project) return openDialog({ type: "recipes", project: project.id });
      return;
    }
    case "flow.workspaceExport": {
      const project = activeProject();
      if (project) return openDialog({ type: "workspaceOut", project: project.id });
      return;
    }
    case "flow.workspaceImport":
      return void takeWorkspace();
    case "flow.timeline": {
      const project = activeProject();
      if (project) return openDialog({ type: "timeline", project: project.id });
      return;
    }
    case "file.openUnderCursor": {
      const pane = activePane();
      return void (pane && openFile(pane, term()?.underCursor() ?? ""));
    }
    case "file.attach":
      return void ipc.pickFiles().then((paths) => {
        const pane = activePane();
        if (paths.length && pane) void attachPaths(pane, paths);
      });
    case "file.find":
    case "file.search":
      if (!rootInFront() || (!activePane()?.remote && [platform.home, "/"].includes(folderInFront()))) toast(t("Abre la carpeta de un proyecto para buscar en ella.", "Open the folder of a project to search in it."));
      useWorkspace.setState({ inspectorTab: "files", looksFor: action === "file.search" ? "text" : "names" });
      s.inspector || set("inspector", true);
      return void requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".find-file")?.select()));
    case "view.files":
      return show("files");
    case "history.search":
      return openDialog({ type: "history" });
    case "command.saved":
      return openDialog({ type: "commands" });
    case "job.list":
      return openDialog({ type: "jobs" });
    case "secret.list":
      return openDialog({ type: "secrets" });
    case "draft.edit":
      window.dispatchEvent(new CustomEvent("cf:draft", { detail: null }));
      return;
    case "voice.toggle":
      return toggleVoice();
    case "agent.launch":
      return openDialog({ type: "agent" });
    case "agent.past":
      return openDialog({ type: "talks" });
    case "agent.prompts":
      return openDialog({ type: "prompts" });
    case "attention.next":
      return goToNext();
    case "attention.show":
      return useWorkspace.setState((s) => ({ noticesOpen: !s.noticesOpen }));
    case "usage.show":
      return openDialog({ type: "usage" });
    case "changes.show":
      return show("changes");
    case "changes.past":
      return showPast();
    case "project.open":
      return void ipc.pickFolder().then((path) => path && openTab({ cwd: path }));
  }
}

let keys = keymap({});
let from: unknown = null;
/** The action of a key press, if it has one. The terminal asks before giving the key to its program. */
function actionOf(event: KeyboardEvent): Action | undefined {
  if (settings().keys !== from) {
    from = settings().keys;
    keys = keymap(settings().keys);
  }
  const action = keys.get(keyOf(event));
  // The key of what is not here is the terminal's.
  return action && isPossible(action) ? action : undefined;
}
/** ⌘1 to ⌘9, or Alt where Ctrl is the shell's: to that tab, and with 9 to the last one. */
function tabOf(event: KeyboardEvent): (() => void) | undefined {
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  // A key somebody gave to an action is that action's.
  if (!digit || actionOf(event) || event.type !== "keydown" || event.ctrlKey || event.shiftKey || (isMac() ? !event.metaKey || event.altKey : !event.altKey || event.metaKey)) return;
  const stops = stopsInOrder();
  const stop = digit === "9" ? stops.at(-1) : stops[Number(digit) - 1];
  return stop ? () => focusPane(stop) : undefined;
}
export function installKeys() {
  listeners.key = (event) => {
    const go = tabOf(event);
    if (go) {
      event.stopPropagation();
      go();
      return true;
    }
    const action = actionOf(event);
    if (!action) return false;
    event.stopPropagation();
    action === "voice.toggle" ? voiceKey(event) : perform(action);
    return true;
  };
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const go = tabOf(event);
    if (go && !useWorkspace.getState().dialog) {
      event.preventDefault();
      return go();
    }
    const action = actionOf(event);
    if (!action) return;
    const { dialog } = useWorkspace.getState();
    // With a window open, only what opens and closes windows, and what leaves.
    if (dialog && !["app.palette", "app.quit", "voice.toggle", "zoom.in", "zoom.out", "zoom.reset"].includes(action)) return;
    event.preventDefault();
    action === "voice.toggle" ? voiceKey(event) : perform(action);
  });
}
