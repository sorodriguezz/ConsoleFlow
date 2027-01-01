import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Bookmark, ChevronRight, Columns2, Copy, GitBranch, ListTree, Maximize2, Minimize2, Paperclip, RotateCcw, Rows2, Table2, TextCursorInput, Upload, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { leaving, usePaneMotion } from "../lib/motion";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { clock, count, duration } from "../lib/format";
import { isMac, isWindows, shortPath } from "../lib/platform";
import { needsAnswer, useBells, useNotices } from "../state/attention";
import { type Node, panesOf } from "../state/layout";
import { agentOf } from "../state/plans";
import { AccountChip } from "./Accounts";
import { Doing } from "./Doing";
import { useDragged } from "./drag";
import { settings, useSettings } from "../state/settings";
import { together, toggleTogether, useTogether } from "../state/together";
import { goOn } from "../state/resume";
import { canResume, activeTab, closePane, copied, focusPane, forgetTyped, goingOn, launch, openDialog, openTab, type Pane, paneTitle, resizeSplit, restartPane, splitPane, toast, toggleMaximize, useWorkspace } from "../state/workspace";
import { type Block, termOf } from "../term/term";
import { keyFor, perform } from "./actions";
import { Button, Divider, IconButton, ProgressBar } from "./bits";
import { attachPaths, canTell, openFile, showInFolder, tellAgent } from "./files";
import { Pins } from "./Flow";
import { seeOutput } from "./Lens";
import { captureBlock, captureSelection } from "./Handoff";
import { Given } from "./Given";
import { editCommand } from "./Commands";
import { editPrompt } from "./Prompts";
import { AskedHere } from "./Secrets";
import { agentName, isPossible } from "../state/installed";
import { Above, Filter, Hops, Together } from "./Reading";
import { profileEntries, remoteEntries } from "./entries";
import { Answer, ReaderButton } from "./Answer";
import { DropZone, Flash } from "./Looks";
import { PaneMark } from "./Marks";
import { type Entry, menuBelow, openMenu, paste } from "./Menu";
import { useTerm } from "./TopBar";
import { Select } from "./Select";

export function Panes() {
  const tab = useWorkspace(activeTab);
  const at = useWorkspace((s) => s.tabs.findIndex((one) => one.id === s.active));
  const box = useRef<HTMLElement>(null);
  usePaneMotion(box, tab?.id ?? "", at, !tab ? "" : tab.maximized ? tab.focused : shapeOf(tab.root));
  if (!tab) return <main className="panes" />;
  const many = panesOf(tab.root).length > 1;
  return (
    <main ref={box} className="panes" aria-label={t("Terminales", "Terminals")}>
      {tab.maximized ? <PaneView key={tab.focused} id={tab.focused} many={many} /> : <Tree node={tab.root} many={many} />}
    </main>
  );
}

/** How they are divided, whatever the size of each. */
const shapeOf = (node: Node): string => (node.type === "pane" ? node.pane : `${node.dir}(${shapeOf(node.a)} ${shapeOf(node.b)})`);

function Tree({ node, many }: { node: Node; many: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  if (node.type === "pane") return <PaneView key={node.pane} id={node.pane} many={many} />;
  return (
    <div ref={box} className={`split to-${node.dir}`}>
      <div style={{ flex: `${node.ratio} 1 0` }}>
        <Tree node={node.a} many={many} />
      </div>
      <Divider
        dir={node.dir}
        label={t("Separación entre paneles", "Divider between panes")}
        value={node.ratio * 100}
        onMove={(delta, event) => {
          const size = box.current?.getBoundingClientRect();
          if (!size) return;
          const [whole, at] = node.dir === "row" ? [size.width, event && event.clientX - size.left] : [size.height, event && event.clientY - size.top];
          resizeSplit(node.id, at === null ? node.ratio + delta / whole : at / whole);
        }}
      />
      <div style={{ flex: `${1 - node.ratio} 1 0` }}>
        <Tree node={node.b} many={many} />
      </div>
    </div>
  );
}

function PaneView({ id, many }: { id: string; many: boolean }) {
  const pane = useWorkspace((s) => s.panes[id]);
  const focused = useWorkspace((s) => activeTab(s)?.focused === id);
  /** How many there are when this one covers the others; none otherwise. */
  const covered = useWorkspace((s) => (activeTab(s)?.maximized ? panesOf(activeTab(s)!.root).length : 0));
  const folded = useWorkspace((s) => s.folded === id);
  const finding = useWorkspace((s) => s.finding === id);
  const filtering = useWorkspace((s) => (s.filtering?.pane === id ? s.filtering : null));
  const tab = useTogether((s) => s.tab);
  const shared = useWorkspace((s) => tab !== null && together(s).includes(id));
  const blocks = useSettings((s) => s.settings.blocks);
  const view = useTerm(id);
  const slot = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const term = termOf(id);
    const parent = slot.current;
    if (!parent) return;
    term.attach(parent);
    let frame = 0;
    let rests: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      cancelAnimationFrame(frame);
      clearTimeout(rests);
      // While something is dragged its size changes at each step, and its program would draw itself again each time: once it rests.
      if (/^(row|column)$/.test(document.documentElement.dataset.dragging ?? "")) rests = setTimeout(() => term.fit(), 90);
      else frame = requestAnimationFrame(() => term.fit());
    };
    const watch = new ResizeObserver(again);
    watch.observe(parent);
    // A window that gets narrow and wide again between two frames is no change for the observer, and a terminal painted
    // in between was left narrow.
    window.addEventListener("resize", again);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", again);
      cancelAnimationFrame(frame);
      clearTimeout(rests);
      term.detach();
    };
  }, [id]);
  useEffect(() => {
    if (focused && !document.activeElement?.closest(".modal, .writer, .inspector, .editor, .sidebar")) termOf(id).focus();
  }, [focused, id]);
  useEffect(() => {
    if (useWorkspace.getState().windowFocused) void ipc.noticesSeen(id);
  }, [id]);

  if (!pane) return null;
  const title = paneTitle(pane, view.title);
  return (
    <section
      className={`pane ${focused ? "focused" : ""} ${many ? "many" : ""} ${shared ? "shared" : ""}`}
      data-pane={id}
      aria-label={`${title}, ${pane.agent ? t("agente", "agent") : pane.remote ? t("conexión", "connection") : t("terminal", "terminal")}`}
      onFocusCapture={() => focusPane(id, false)}
      onPointerDownCapture={() => focusPane(id, false)}
    >
      <header className="pane-head">
        <Where pane={pane} title={title} />
        <Doing id={id} />
        {!pane.agent && !pane.remote && view.phase === "running" && !view.integrated && <span className="state">{t("sin bloques en este shell", "no blocks in this shell")}</span>}
        <span className="spacer" />
        {shared && <Together onStop={toggleTogether} />}
        <span className="pane-tools">
          <ReaderButton pane={pane} />
          <AttachButton pane={pane} />
          <AccountChip pane={pane} />
          <IconButton label={t("Dividir a la derecha", "Split right")} shortcut={keyFor("pane.splitRight")} onClick={() => (focusPane(id, false), void splitPane("row"))}>
            <Columns2 size={14} />
          </IconButton>
          <IconButton label={t("Dividir hacia abajo", "Split down")} shortcut={keyFor("pane.splitDown")} onClick={() => (focusPane(id, false), void splitPane("column"))}>
            <Rows2 size={14} />
          </IconButton>
          {many && !covered && (
            <IconButton label={t("Maximizar", "Maximize")} shortcut={keyFor("pane.maximize")} onClick={() => (focusPane(id, false), toggleMaximize())}>
              <Maximize2 size={14} />
            </IconButton>
          )}
          {(many || pane.agent) && (
            <IconButton label={t("Cerrar panel", "Close pane")} shortcut={keyFor("pane.close")} onClick={() => void closePane(id)}>
              <X size={14} />
            </IconButton>
          )}
        </span>
        {covered > 1 && (
          <button type="button" className="covered" title={keyFor("pane.maximize") ?? undefined} onClick={() => (focusPane(id, false), toggleMaximize())}>
            <Minimize2 size={13} />
            {t(`Ver los ${covered} paneles`, `Show ${covered} panes`)}
          </button>
        )}
      </header>
      <div className="pane-body">
        <div
          className="term-slot"
          ref={slot}
          onContextMenu={(e) => {
            e.preventDefault();
            openMenu({ x: e.clientX, y: e.clientY }, terminalEntries(id));
          }}
        />
        {view.progress && <ProgressBar progress={view.progress} />}
        <Rang id={id} />
        {blocks && view.blocks.length > 0 && !view.alternate && !folded && <BlockIndex id={id} />}
        {!folded && !filtering && <Above id={id} />}
        {!folded && !filtering && <Hops id={id} />}
        <Answer id={id} />
        {folded && <Folded id={id} />}
        {filtering && <Filter key={filtering.block ?? ""} id={id} block={filtering.block} />}
        {finding && <Find id={id} />}
        {view.scrolled && !folded && !filtering && (
          <button type="button" className="to-end" onClick={() => termOf(id).xterm.scrollToBottom()}>
            {t("Ir al final", "Jump to end")}
          </button>
        )}
        {!many && !pane.agent && view.phase === "running" && view.integrated && !view.recalled && view.blocks.length === 0 && !view.busy && !view.alternate && <Hint />}
        <Drop id={id} />
      </div>
      <Flash where={id} />
      <Pins pane={id} />
      <Given id={id} />
      <AskedHere id={id} />
      <LeftHere pane={pane} />
      {(view.phase === "exited" || view.phase === "failed" || view.phase === "restored") && (
        <div className="ended" role="status">
          <span>
            {view.phase === "restored"
                ? pane.remote?.copy ? t(`Quedó sin hacer: ${title}.`, `Left undone: ${title}.`) : pane.remote ? t(`No hay conexión con ${title}.`, `Not connected to ${title}.`) : t(`${pane.profile.name} no se reinicia solo.`, `${pane.profile.name} does not start again by itself.`)
                : view.phase === "failed"
                  ? t("No se pudo abrir: ", "It could not be opened: ") + view.problem
                  : pane.remote?.copy
                    ? t("No se pudo copiar. Arriba dice por qué.", "It could not be copied. It says why above.")
                    : pane.remote && view.exit?.exitCode === 255
                    ? t("Se perdió la conexión, o no se pudo abrir.", "The connection was lost, or could not be opened.")
                    : view.exit?.signal
                    ? t(`Terminó por la señal ${view.exit.signal}.`, `Ended by signal ${view.exit.signal}.`)
                    : view.exit?.exitCode == null
                      ? t("Terminó. El sistema no indicó cómo.", "Ended. The system did not say how.")
                      : t(`Terminó con el código ${view.exit.exitCode}.`, `Ended with code ${view.exit.exitCode}.`)}
          </span>
          {(view.phase === "restored" || view.phase === "exited") && canResume(pane) && (
            <Button kind="main" onClick={() => (view.phase === "restored" ? launch(pane, true, true) : void restartPane(id, true))}>
              {t("Continuar la conversación", "Continue the conversation")}
            </Button>
          )}
          {view.phase === "restored" ? (
            <Button kind={pane.remote ? "main" : "plain"} onClick={() => launch(pane)}>{pane.remote?.copy ? t("Copiar ahora", "Copy now") : pane.remote ? t("Conectar", "Connect") : canResume(pane) ? t("Empezar otra", "Start a new one") : t("Iniciar", "Start")}</Button>
          ) : (
            <Button kind={pane.remote ? "main" : "plain"} onClick={() => void restartPane(id)}>{pane.remote?.copy ? t("Reintentar", "Try again") : pane.remote ? t("Reconectar", "Reconnect") : t("Abrir de nuevo", "Open again")}</Button>
          )}
          <Button kind="quiet" onClick={() => void closePane(id, true)}>
            {t("Cerrar", "Close")}
          </Button>
        </div>
      )}
    </section>
  );
}

const SAID: Record<string, () => string> = { "⌘": () => "Cmd", "⇧": () => t("Mayús", "Shift"), "⌥": () => t("Opción", "Option"), "⌃": () => "Ctrl" };

/** An agent was typed in this shell the last time. It is not started again by itself: it is one press away. */
function LeftHere({ pane }: { pane: Pane }) {
  const view = useTerm(pane.id);
  const line = goingOn(pane);
  if (!line || !pane.typed || view.phase !== "running" || view.busy) return null;
  return (
    <div className="ended left-here" role="status">
      <span>{t(`${agentName(pane.typed.agent)} estaba abierto aquí.`, `${agentName(pane.typed.agent)} was open here.`)}</span>
      <Button kind="main" title={line} onClick={() => (termOf(pane.id).focus(), goOn(pane))}>
        {t("Continuar la conversación", "Continue the conversation")}
      </Button>
      <Button kind="quiet" onClick={() => (forgetTyped(pane.id), termOf(pane.id).focus())}>
        {t("Descartar", "Dismiss")}
      </Button>
    </div>
  );
}

/** Whatever goes with a message: chosen here, or let go over the terminal. */
function AttachButton({ pane }: { pane: Pane }) {
  const view = useTerm(pane.id);
  if (pane.remote || view.phase !== "running" || agentOf(pane) === null) return null;
  const add = (some: Promise<string[]>) => void some.then((paths) => { if (paths.length) void attachPaths(pane, paths); }, (error) => toast(errorText(error)));
  return (
    <IconButton label={t("Adjuntar al mensaje", "Attach to the message")} shortcut={keyFor("file.attach")} aria-haspopup="menu" onClick={(e) => void menuBelow(e.currentTarget, [
      { label: t("Imágenes…", "Pictures…"), run: () => add(ipc.pickFiles(true)) },
      { label: t("Archivos…", "Files…"), run: () => add(ipc.pickFiles()) },
      { label: t("Carpeta…", "Folder…"), run: () => add(ipc.pickFolder().then((path) => (path ? [path] : []))) },
    ])}>
      <Paperclip size={14} />
    </IconButton>
  );
}

/** Its program rang. What rang before it was in sight does not light up again each time somebody comes to it. */
function Rang({ id }: { id: string }) {
  const times = useBells((s) => s[id]?.times ?? 0);
  const [before] = useState(times);
  return times > before ? <div key={times} className="rang" aria-hidden="true" /> : null;
}

/** The one way to find all the others, said low and with the keys by their name. It goes with the first command. */
function Hint() {
  const key = keyFor("app.palette");
  if (!key) return null;
  const said = key.replace(/[⌘⇧⌥⌃]/g, (one) => `${SAID[one]()} + `);
  return (
    <p className="hint-start" aria-hidden="true">
      {t(`${said} para buscar cualquier acción`, `${said} to find any action`)}
    </p>
  );
}

/** What is in it, in which folder and on which branch. Each part opens what it talks about. */
function Where({ pane, title }: { pane: Pane; title: string }) {
  const view = useTerm(pane.id);
  const git = useWorkspace((s) => s.git[pane.id]);
  const asks = useNotices((s) => s.all.some((n) => n.state === "open" && needsAnswer(n) && n.sessionId === pane.id));
  const agent = agentOf(pane);
  const path = view.cwd || pane.cwd;
  const short = shortPath(path);
  const at = Math.max(short.lastIndexOf("/"), short.lastIndexOf("\\")) + 1;
  // The folder is already said by the path: the title only when it says something else.
  const named = pane.agent !== null || pane.title !== null || (view.title !== "" && title === view.title);
  if (pane.remote)
    return (
      <>
        <button type="button" className={`who ${view.phase === "running" ? "live" : "shell"}`} aria-label={t("Qué hacer con esta conexión", "What to do with this connection")} title={t("Conexión por SSH", "SSH connection")} onClick={(e) => void menuBelow(e.currentTarget, remoteEntries(pane))}>
          <PaneMark pane={pane} size={15} />
        </button>
        <strong>{title}</strong>
        {title !== pane.remote.at && (
          <button type="button" className="path" title={pane.remote.at} onClick={(e) => void menuBelow(e.currentTarget, remoteEntries(pane))}>
            <b>{pane.remote.at}</b>
          </button>
        )}
      </>
    );
  return (
    <>
      <button type="button" className={`who ${agent ? "" : "shell"} ${asks ? "asks" : ""}`} aria-label={t("Abrir con otro shell", "Open with another shell")} title={`${pane.profile.name} · ${t("Abrir con otro shell", "Open with another shell")}`} onClick={(e) => void menuBelow(e.currentTarget, profileEntries((profile) => void splitPane("row", { profile })))}>
        <PaneMark pane={pane} size={15} />
      </button>
      {named && <strong>{title}</strong>}
      <button
        type="button"
        className="path"
        title={path}
        onClick={(e) =>
          void menuBelow(e.currentTarget, [
            { label: t("Copiar la ruta", "Copy path"), run: () => void navigator.clipboard.writeText(path) },
            { label: showInFolder.name(), run: () => void showInFolder.run(path) },
            { label: t("Nueva pestaña aquí", "New tab here"), run: () => void openTab({ cwd: path }) },
          ])
        }
      >
        {at > 1 && <span>{short.slice(0, at - 1)}</span>}
        {at > 0 && <i>{short[at - 1]}</i>}
        <b>{short.slice(at) || short}</b>
      </button>
      {git && (
        <button type="button" className="branch" title={t("Ver los cambios", "See changes")} onClick={() => (focusPane(pane.id, false), perform("changes.show"))}>
          <GitBranch size={12} />
          <span>{git.info.branch}</span>
          {git.info.ahead > 0 && <small>↑{git.info.ahead}</small>}
          {git.info.behind > 0 && <small>↓{git.info.behind}</small>}
          {git.info.conflicts > 0 ? <small className="problem">{count(git.info.conflicts, t("conflicto", "conflict"))}</small> : git.info.changes > 0 && <small className="changed">{count(git.info.changes, t("cambio", "change"))}</small>}
          {git.info.worktree && <small>worktree</small>}
        </button>
      )}
    </>
  );
}

function terminalEntries(id: string): Entry[] {
  const { xterm } = termOf(id);
  const chosen = xterm.getSelection();
  const pane = useWorkspace.getState().panes[id];
  return [
    { label: t("Copiar", "Copy"), disabled: !chosen, run: () => void navigator.clipboard.writeText(chosen) },
    { label: t("Pegar", "Paste"), run: () => (termOf(id).focus(), void paste()) },
    // Only over what is being written: the rest cannot be deleted.
    ...(chosen && termOf(id).canWipe ? [{ label: t("Borrar lo seleccionado", "Delete the selection"), key: isMac() ? "⌫" : t("Retroceso", "Backspace"), run: () => (termOf(id).focus(), void termOf(id).wipe()) }] : []),
    { label: t("Seleccionar todo", "Select all"), run: () => (termOf(id).focus(), xterm.selectAll()) },
    "-",
    ...(canTell() ? [{ label: t("Pasar la selección al agente", "Give the selection to the agent"), disabled: !chosen, run: () => tellAgent(`${chosen}\n`) }, { label: t("Guardar la selección como prompt…", "Save the selection as a prompt…"), disabled: !chosen, run: () => editPrompt({ command: chosen }) }] : []),
    ...(pane.remote
      ? [{ label: t("Abrir el archivo", "Open the file"), key: keyFor("file.openUnderCursor"), run: () => void openFile(pane, termOf(id).underCursor()) }]
      : [
          { label: t("Adjuntar un archivo…", "Attach a file…"), key: keyFor("file.attach"), run: () => perform("file.attach") },
          { label: t("Abrir el archivo", "Open the file"), key: keyFor("file.openUnderCursor"), run: () => void openFile(pane, termOf(id).underCursor()) },
        ]),
    { label: t("Buscar…", "Find…"), key: keyFor("terminal.find"), run: () => perform("terminal.find") },
    "-",
    { label: t("Dividir a la derecha", "Split right"), key: keyFor("pane.splitRight"), run: () => perform("pane.splitRight") },
    { label: t("Dividir hacia abajo", "Split down"), key: keyFor("pane.splitDown"), run: () => perform("pane.splitDown") },
    { label: t("Limpiar", "Clear"), key: keyFor("terminal.clear"), run: () => perform("terminal.clear") },
    "-",
    { label: "Flow Watch…", run: () => openDialog({ type: "watch", pane: id }) },
    ...(chosen.trim() ? [
      { label: t("Fijar selección…", "Pin selection…"), run: () => openDialog({ type: "watch", pane: id, selection: chosen.slice(0, 2048) }) },
      { label: "Flow Handoff…", run: () => openDialog({ type: "handoff", pane: id, source: captureSelection(chosen, id) }) },
    ] : []),
    { label: t("Filtrar la última salida…", "Filter the last output…"), run: () => perform("block.filter") },
    { label: t("Mis comandos…", "My commands…"), key: keyFor("command.saved"), run: () => perform("command.saved") },
    ...(isPossible("agent.prompts") ? [{ label: t("Mis prompts…", "My prompts…"), key: keyFor("agent.prompts"), run: () => perform("agent.prompts") }] : []),
    ...(pane?.remote ? [] : [{ label: t("Usar un secreto…", "Use a secret…"), key: keyFor("secret.list"), run: () => perform("secret.list") }]),
  ];
}

// --- Blocks ---------------------------------------------------------------------------------------

export function blockEntries(id: string, block: Block): Entry[] {
  const term = termOf(id);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => copied(text));
  return [
    { label: t("Preparar para repetir", "Prepare to repeat"), run: () => prepare(id, block.command) },
    ...(canTell() ? [{ label: t("Pasar al agente", "Give to the agent"), run: () => tellBlock(id, block) }] : []),
    { label: t("Copiar el comando", "Copy command"), run: () => copy(block.command) },
    { label: t("Ver salida como…", "View output as…"), run: () => seeOutput(id, block) },
    { label: "Flow Handoff…", run: () => openDialog({
      type: "handoff", pane: id, source: captureBlock(id, block),
    }) },
    { label: t("Copiar la salida", "Copy output"), run: () => copy(term.textOf(block)) },
    { label: t("Filtrar la salida…", "Filter the output…"), run: () => useWorkspace.setState({ folded: null, filtering: { pane: id, block: block.id } }) },
    { label: t("Guardar el comando…", "Save the command…"), run: () => editCommand({ command: block.command }) },
    { label: block.bookmarked ? t("Quitar la marca", "Remove bookmark") : t("Marcar", "Bookmark"), run: () => term.bookmark(block.id) },
  ];
}
/** At the prompt when it can be left there without running; otherwise, in the editor. */
export function prepare(id: string, command: string) {
  const term = termOf(id);
  useWorkspace.setState({ folded: null });
  if (term.snapshot().busy || !term.draft(command)) window.dispatchEvent(new CustomEvent("cf:draft", { detail: command }));
}
/** The command, what it printed and how it ended, for an agent to see it. */
export function tellBlock(id: string, block: Block) {
  const exit = block.exit === null ? "" : `\n[${t("código de salida", "exit code")} ${block.exit}]`;
  tellAgent(`$ ${block.command}\n${termOf(id).textOf(block, 2000)}${exit}\n`);
}
export const mark = (block: Block) => (block.endedAt === null ? "running" : block.exit ? "failed" : "ok");
export const outcome = (block: Block) =>
  block.endedAt === null ? t("en curso", "running") : block.exit === null ? t("terminó", "ended") : block.exit === 0 ? t("correcto", "succeeded") : t(`error ${block.exit}`, `error ${block.exit}`);

/** The commands of the session on one side, as anchors: seen by opening it, out of the way otherwise. */
function BlockIndex({ id }: { id: string }) {
  const { blocks } = useTerm(id);
  const [open, setOpen] = useState(false);
  const [only, setOnly] = useState<"all" | "failed" | "kept">("all");
  const shown = blocks.filter((block) => only === "all" || (only === "failed" ? !!block.exit : block.bookmarked));
  if (!open)
    return (
      <button type="button" className="rail" aria-label={t(`Índice de bloques, ${blocks.length}`, `Block index, ${blocks.length}`)} title={t("Índice de bloques", "Block index")} onClick={() => setOpen(true)}>
        {blocks.slice(-60).map((block) => (
          <i key={block.id} className={`${mark(block)} ${block.bookmarked ? "kept" : ""}`} />
        ))}
      </button>
    );
  return (
    <aside ref={leaving("fade")} className="block-index" aria-label={t("Índice de bloques", "Block index")} onKeyDown={(e) => e.key === "Escape" && (setOpen(false), termOf(id).focus())}>
      <header>
        <Select
          label={t("Mostrar", "Show")}
          value={only}
          options={[
            { value: "all", label: t("Todos", "All") },
            { value: "failed", label: t("Con error", "Failed") },
            { value: "kept", label: t("Marcados", "Bookmarked") },
          ]}
          onChange={setOnly}
        />
        <IconButton label={t("Vista plegable", "Folded view")} shortcut={keyFor("view.folded")} onClick={() => useWorkspace.setState({ folded: id })}>
          <ListTree size={13} />
        </IconButton>
        <IconButton label={t("Cerrar el índice", "Close index")} onClick={() => setOpen(false)}>
          <X size={13} />
        </IconButton>
      </header>
      <ol>
        {shown.length === 0 && <li className="dim">{t("Ninguno.", "None.")}</li>}
        {shown.map((block) => (
          <li key={block.id}>
            <button
              type="button"
              onClick={() => termOf(id).goTo(block.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu({ x: e.clientX, y: e.clientY }, blockEntries(id, block));
              }}
            >
              <i className={mark(block)} />
              <code>{block.command.split("\n")[0]}</code>
              <small>
                {block.exit ? outcome(block) : block.endedAt ? duration(block.endedAt - block.startedAt) : outcome(block)}
                {block.bookmarked && " ★"}
              </small>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/** The same session, read by commands. It is a copy of what the terminal remembers: the process and its
 *  screen stay as they were underneath. */
function Folded({ id }: { id: string }) {
  const { blocks } = useTerm(id);
  const [open, setOpen] = useState<Set<string>>(() => new Set(blocks.slice(-1).map((block) => block.id)));
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
  const close = () => {
    useWorkspace.setState({ folded: null });
    termOf(id).focus();
  };
  const shown = useMemo(() => {
    const wanted = query.toLowerCase();
    return blocks.filter((block) => (!failed || block.exit) && (!wanted || block.command.toLowerCase().includes(wanted) || termOf(id).textOf(block, 5000).toLowerCase().includes(wanted)));
  }, [blocks, query, failed, id]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector("input")?.focus();
    const list = box.current?.querySelector(".folded-list");
    if (list) list.scrollTop = list.scrollHeight;
  }, []);
  return (
    <div className="folded" ref={box} role="region" aria-label={t("Vista plegable de bloques", "Folded block view")} onKeyDown={(e) => e.key === "Escape" && close()}>
      <header>
        <input type="search" placeholder={t("Buscar en comandos y salidas", "Search commands and output")} aria-label={t("Buscar en los bloques", "Search blocks")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label>
          <input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> {t("Solo errores", "Only errors")}
        </label>
        <Button onClick={close}>{t("Volver a la terminal", "Back to the terminal")}</Button>
      </header>
      <div className="folded-list">
        {shown.length === 0 && (
          <p className="empty">
            {blocks.length > 0
              ? t("Ningún bloque coincide.", "No block matches.")
              : t("Todavía no hay bloques. Aparecen al ejecutar comandos en zsh, bash 4.4 o superior, fish y PowerShell 7.", "There are no blocks yet. They appear as you run commands in zsh, bash 4.4 or later, fish and PowerShell 7.")}
          </p>
        )}
        {shown.map((block) => {
          const isOpen = open.has(block.id) || query !== "";
          return (
            <article key={block.id} className={mark(block)}>
              <header>
                <button type="button" className="fold" aria-expanded={isOpen} onClick={() => setOpen((was) => (was.has(block.id) ? new Set([...was].filter((one) => one !== block.id)) : new Set([...was, block.id])))}>
                  <ChevronRight size={14} className={isOpen ? "open" : ""} />
                  <code>{block.command}</code>
                </button>
                <small>
                  {[clock(block.startedAt), block.endedAt && duration(block.endedAt - block.startedAt), outcome(block)].filter(Boolean).join(" · ")}
                </small>
                <span className="tools">
                  <IconButton label={t("Preparar para repetir", "Prepare to repeat")} onClick={() => prepare(id, block.command)}>
                    <RotateCcw size={13} />
                  </IconButton>
                  <IconButton label={t("Ver salida como…", "View output as…")} onClick={() => seeOutput(id, block)}>
                    <Table2 size={13} />
                  </IconButton>
                  <IconButton label={t("Copiar la salida", "Copy output")} onClick={() => void navigator.clipboard.writeText(termOf(id).textOf(block))}>
                    <Copy size={13} />
                  </IconButton>
                  {canTell() && (
                    <IconButton label={t("Pasar al agente", "Give to the agent")} onClick={() => tellBlock(id, block)}>
                      <Paperclip size={13} />
                    </IconButton>
                  )}
                  <IconButton label={t("Marcar", "Bookmark")} active={block.bookmarked} onClick={() => termOf(id).bookmark(block.id)}>
                    <Bookmark size={13} />
                  </IconButton>
                </span>
              </header>
              {isOpen && <Output id={id} block={block} />}
            </article>
          );
        })}
      </div>
    </div>
  );
}
function Output({ id, block }: { id: string; block: Block }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => termOf(id).textOf(block).split("\n"), [id, block]);
  const cut = !all && lines.length > 60;
  if (lines.length === 1 && !lines[0]) return <p className="dim nothing">{t("Sin salida.", "No output.")}</p>;
  return (
    <>
      {cut && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          {t(`Ver las ${lines.length} líneas`, `Show all ${lines.length} lines`)}
        </button>
      )}
      <pre>{(cut ? lines.slice(-60) : lines).join("\n")}</pre>
    </>
  );
}

// --- Find -----------------------------------------------------------------------------------------

function Find({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ at: number; of: number } | null>(null);
  const { search } = termOf(id);
  const input = useRef<HTMLInputElement>(null);
  const look = (query: string, back = false) => {
    const style = getComputedStyle(document.documentElement);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const options = { decorations: { matchBackground: color("--accent-soft"), activeMatchBackground: color("--accent-fill"), matchOverviewRuler: color("--accent"), activeMatchColorOverviewRuler: color("--accent") }, incremental: !back };
    if (!query) search.clearDecorations();
    else if (back) search.findPrevious(query, options);
    else search.findNext(query, options);
  };
  useEffect(() => {
    input.current?.focus();
    const watching = search.onDidChangeResults(({ resultIndex, resultCount }) => setFound({ at: resultIndex + 1, of: resultCount }));
    return () => {
      watching.dispose();
      search.clearDecorations();
    };
  }, [search]);
  const close = () => {
    useWorkspace.setState({ finding: null });
    termOf(id).focus();
  };
  return (
    <div ref={leaving("fade")} className="find" role="search">
      <input
        ref={input}
        value={text}
        aria-label={t("Buscar en la terminal", "Find in terminal")}
        placeholder={t("Buscar", "Find")}
        onChange={(e) => (setText(e.target.value), look(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") look(text, e.shiftKey);
          if (e.key === "Escape") close();
        }}
      />
      <span className="dim" aria-live="polite">
        {text && found ? (found.of ? `${found.at}/${found.of}` : t("Nada", "None")) : ""}
      </span>
      <IconButton label={t("Cerrar", "Close")} onClick={close}>
        <X size={13} />
      </IconButton>
    </div>
  );
}

// --- Files dropped on it --------------------------------------------------------------------------

/** What is dropped goes in what is being written there, as it would in the program's own terminal. */
function Drop({ id }: { id: string }) {
  const [outside, setOver] = useState(false);
  // From the list of files of the app itself.
  const inside = useDragged((s) => s?.over === id);
  const over = outside || inside;
  const agent = useWorkspace((s) => agentOf(s.panes[id]));
  const far = useWorkspace((s) => s.panes[id]?.remote !== undefined);
  useEffect(() => {
    const under = (position: { x: number; y: number }, inside = false) => {
      // Called physical everywhere, only Windows gives it in pixels of the screen. The page has its own zoom, which the
      // system does not know; on Windows it is already in `devicePixelRatio`.
      const scale = isWindows() ? window.devicePixelRatio : settings().zoom;
      const [x, y] = [position.x / scale, position.y / scale];
      const on = [...document.querySelectorAll<HTMLElement>(".pane[data-pane]")].find((one) => {
        const area = one.getBoundingClientRect();
        return x >= area.left && y >= area.top && x < area.right && y < area.bottom;
      });
      // Beside the terminals (the list, the tabs, the editor) it is for the one that has the keyboard.
      if (inside) return on?.dataset.pane === id;
      return (on?.dataset.pane ?? activeTab(useWorkspace.getState())?.focused) === id;
    };
    const listening = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") return setOver(false);
      const here = under(payload.position);
      if (payload.type !== "drop") return setOver(here && !useWorkspace.getState().panes[id]?.remote?.copy);
      setOver(false);
      const pane = useWorkspace.getState().panes[id];
      if (!pane) return;
      if (payload.paths.length > 0) return void (here && attachPaths(pane, payload.paths));
      // Words, or an address from the browser: as in any terminal, they are written there.
      if (under(payload.position, true)) void ipc.droppedText().then((text) => text && termOf(id).draft(text));
    });
    return () => void listening.then((stop) => stop());
  }, [id]);
  const look = useSettings((s) => s.settings.dropLook);
  const Icon = agent ? Paperclip : far ? Upload : TextCursorInput;
  const own = useRef<HTMLDivElement>(null);
  // Said over the terminal, and not looked for with `:has()`: WebKitGTK does not see it change.
  useLayoutEffect(() => {
    const body = own.current?.closest(".pane-body");
    body?.toggleAttribute("data-blurred", over && look === "acrylic");
  }, [over, look]);
  return (
    <div ref={own} className={`drop ${over ? "on" : ""}`} aria-hidden={!over}>
      {over && (
        <DropZone look={look} icon={<Icon size={24} strokeWidth={1.75} />}>
          {agent ? t("Suelta para adjuntar", "Drop to attach") : far ? t("Suelta para subirlo al servidor", "Drop to upload it to the server") : t("Suelta para escribir la ruta", "Drop to type the path")}
        </DropZone>
      )}
    </div>
  );
}
