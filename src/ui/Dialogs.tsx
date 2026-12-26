import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, Snippet, Suggestion } from "../lib/contracts";
import { bytes } from "../lib/format";
import { filter } from "../lib/fuzzy";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { shortPath } from "../lib/platform";
import { useGiven } from "../state/given";
import { hasGit } from "../state/installed";
import { settings, useSettings } from "../state/settings";
import { newerApp, newerOf, RELEASES } from "../state/versions";
import {
  activePane, activeProject, busyAgents, type Dialog, detectAgents, focusPane, openDialog, openSaved, openTab, paneTitle, rootOf, splitPane, takesTask, toast, useWorkspace,
} from "../state/workspace";
import { terms } from "../term/term";
import { actionName, inPalette, keyFor, perform } from "./actions";
import { Button, Field, Modal } from "./bits";
import { agentPane, giveAgent, showInFolder } from "./files";
import { AgentMark } from "./Marks";
import { prepare } from "./Panes";
import { Settings, sections } from "./Settings";
import { Usage } from "./Usage";
import { Select } from "./Select";

const Preview = lazy(() => import("./Preview"));

export function Dialogs() {
  const dialog = useWorkspace((s) => s.dialog);
  return dialog && <Shown key={dialog.type} dialog={dialog} />;
}
const close = () => openDialog(null);

function Shown({ dialog }: { dialog: Dialog }) {
  const ended = useRef(false);
  const finish = (run: () => void) => {
    if (ended.current) return;
    ended.current = true;
    close();
    run();
  };
  const [value, setValue] = useState(dialog.type === "ask" ? dialog.value : "");
  switch (dialog.type) {
    case "palette":
      return <Palette />;
    case "settings":
      return <Settings section={dialog.section} />;
    case "history":
      return <History />;
    case "view":
      return <Viewing file={dialog.file} line={dialog.line} />;
    case "agent":
      return <LaunchAgent root={dialog.root} />;
    case "usage":
      return <Usage />;
    case "about":
      return <About />;
    case "layouts":
      return <Layouts />;
    case "confirm":
      return (
        <Modal
          title={dialog.title}
          className="small"
          onClose={() => finish(() => dialog.done(false))}
          footer={
            <>
              {dialog.other && (
                <Button kind="quiet" className="apart" onClick={() => finish(() => dialog.onOther?.())}>
                  {dialog.other}
                </Button>
              )}
              <Button onClick={() => finish(() => dialog.done(false))}>{t("Cancelar", "Cancel")}</Button>
              <Button kind={dialog.danger ? "danger" : "main"} onClick={() => finish(() => dialog.done(true))}>
                {dialog.action}
              </Button>
            </>
          }
        >
          <p>{dialog.body}</p>
          {dialog.detail && <pre className="detail">{dialog.detail}</pre>}
        </Modal>
      );
    case "ask":
      return (
        <Modal
          title={dialog.title}
          className="ask"
          onClose={() => finish(() => dialog.done(null))}
          footer={
            <>
              <Button onClick={() => finish(() => dialog.done(null))}>{t("Cancelar", "Cancel")}</Button>
              <Button kind="main" onClick={() => finish(() => dialog.done(value))}>
                {dialog.action}
              </Button>
            </>
          }
        >
          <input aria-label={dialog.label} placeholder={dialog.label} value={value} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && finish(() => dialog.done(value))} />
        </Modal>
      );
  }
}

// --- A list to choose from by typing ----------------------------------------------------------------

interface Row {
  id: string;
  name: string;
  detail?: string;
  key?: string;
  mono?: boolean;
  run: (event: { meta: boolean }) => void;
}
function Chooser({ title, placeholder, rows, onQuery, empty, footer }: { title: string; placeholder: string; rows: Row[]; onQuery?: (query: string) => void; empty: string; footer?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => (onQuery ? rows : filter(rows, query, (row) => `${row.name} ${row.detail ?? ""}`)).slice(0, 200), [rows, query, onQuery]);
  useEffect(() => setAt(0), [query]);
  useEffect(() => list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }), [at]);
  const pick = (row: Row | undefined, meta: boolean) => {
    if (!row) return;
    close();
    row.run({ meta });
  };
  return (
    <Modal title={title} className="chooser" onClose={close} bare>
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="chooser-list"
        aria-activedescendant={shown[at] ? `row-${shown[at].id}` : undefined}
        aria-label={title}
        placeholder={placeholder}
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          onQuery?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
          if (by) {
            e.preventDefault();
            setAt((was) => (shown.length === 0 ? 0 : Math.abs(by) === 1 ? (was + by + shown.length) % shown.length : Math.min(shown.length - 1, Math.max(0, was + by))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(shown[at], e.metaKey || e.ctrlKey);
          }
        }}
      />
      <ul id="chooser-list" role="listbox" ref={list} aria-label={title}>
        {shown.length === 0 && <li className="empty">{empty}</li>}
        {shown.map((row, i) => (
          <li key={row.id} id={`row-${row.id}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={(e) => pick(row, e.metaKey || e.ctrlKey)}>
            <span className={row.mono ? "mono" : ""}>{row.name}</span>
            {row.detail && <small>{row.detail}</small>}
            {row.key && <kbd>{row.key}</kbd>}
          </li>
        ))}
      </ul>
      {footer}
    </Modal>
  );
}

function Palette() {
  const { panes, projects } = useWorkspace.getState();
  const rows: Row[] = [
    ...inPalette().map((action) => ({ id: action, name: actionName(action), key: keyFor(action), run: () => perform(action) })),
    ...Object.values(panes).map((pane) => ({
      id: pane.id,
      name: `${t("Ir a", "Go to")} ${paneTitle(pane, terms.get(pane.id)?.snapshot().title ?? "")}`,
      detail: shortPath(terms.get(pane.id)?.snapshot().cwd || pane.cwd),
      run: () => focusPane(pane.id),
    })),
    ...sections().map(({ id, name }) => ({ id: `settings ${id}`, name: `${t("Ajustes", "Settings")}: ${name}`, run: () => openDialog({ type: "settings", section: id }) })),
    ...projects.map((project) => ({ id: project.id, name: `${t("Abrir", "Open")} ${project.name}`, detail: shortPath(project.path), run: () => void openTab({ cwd: project.path }) })),
  ];
  return <Chooser title={t("Paleta de comandos", "Command palette")} placeholder={t("Qué quieres hacer", "What do you want to do")} rows={rows} empty={t("Nada coincide.", "Nothing matches.")} />;
}

function Layouts() {
  const { layouts } = useWorkspace.getState();
  return (
    <Chooser
      title={t("Restaurar distribución", "Restore layout")}
      placeholder={t("Distribuciones guardadas", "Saved layouts")}
      rows={layouts.map(([id, name, body]) => ({
        id,
        name,
        run: ({ meta }) => {
          if (!meta) return openSaved(body);
          void ipc.layoutDelete(id);
          useWorkspace.setState((s) => ({ layouts: s.layouts.filter((one) => one[0] !== id) }));
        },
      }))}
      empty={t("No hay ninguna guardada. «Guardar distribución» está en la paleta.", "None is saved. “Save layout” is in the palette.")}
      footer={<p className="hint">{t("Se abren shells nuevos en las mismas carpetas; no se ejecuta nada. ⌘/Ctrl + clic la borra.", "New shells open in the same folders; nothing is run. ⌘/Ctrl + click deletes it.")}</p>}
    />
  );
}

/** What was run here before, and the favourites. Choosing one leaves it at the prompt. */
function History() {
  const project = activeProject();
  const pane = activePane();
  const keeps = project?.prefs.history ?? settings().historyDefault;
  const [found, setFound] = useState<Suggestion[]>([]);
  const [saved, setSaved] = useState<Snippet[]>([]);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!project) return;
    let old = false;
    void ipc.historySearch(project.id, query).then((all) => !old && setFound(all), () => {});
    return () => {
      old = true;
    };
  }, [project, query]);
  useEffect(() => void (project && ipc.snippets(project.id).then(setSaved, () => {})), [project]);
  const use = (command: string) => pane && prepare(pane.id, command);
  const rows: Row[] = [
    ...filter(saved, query, (one) => `${one.name} ${one.command}`).map((one) => ({
      id: one.id,
      name: one.command,
      detail: `★ ${one.name}`,
      mono: true,
      run: ({ meta }: { meta: boolean }) => (meta ? void ipc.snippetDelete(one.id) : use(one.command)),
    })),
    ...found.map((one, at) => ({
      id: `h${at}`,
      name: one.command,
      detail: `${one.uses === 1 ? t("1 vez", "once") : t(`${one.uses} veces`, `${one.uses} times`)}${one.lastExit ? ` · ${t("falló la última vez", "failed last time")}` : ""}`,
      mono: true,
      run: ({ meta }: { meta: boolean }) => {
        if (!meta) return use(one.command);
        const snippet = { id: crypto.randomUUID(), projectId: project?.id ?? null, name: one.command.slice(0, 40), command: one.command };
        void ipc.snippetSave(snippet).then(() => toast(t("Guardado en favoritos.", "Saved to favourites.")));
      },
    })),
  ];
  return (
    <Chooser
      title={t("Historial y favoritos", "History and favourites")}
      placeholder={t("Buscar un comando", "Search a command")}
      rows={rows}
      onQuery={setQuery}
      empty={keeps ? t("Todavía no hay nada.", "Nothing yet.") : t("El historial está desactivado en este proyecto. Actívalo en Ajustes › Privacidad.", "History is off in this project. Turn it on in Settings › Privacy.")}
      footer={<p className="hint">{t("↩ lo deja en la terminal sin ejecutarlo · ⌘/Ctrl ↩ lo guarda en favoritos o lo quita", "↩ leaves it at the prompt without running it · ⌘/Ctrl ↩ adds it to favourites or removes it")}</p>}
    />
  );
}

// --- A file to look at -----------------------------------------------------------------------------

function Viewing({ file, line }: { file: Attachment; line: number | null }) {
  const given = Object.values(useGiven.getState().by).some((all) => all.includes(file));
  const { path } = file;
  // Whoever has it in a message keeps it; otherwise nobody else will ask for it.
  useEffect(() => () => void (given || ipc.attachRemove(file.id)), [file, given]);
  return (
    <Modal
      title={file.name}
      className={`view ${file.kind}`}
      onClose={close}
      footer={
        <>
          <small className="apart" title={path ?? ""}>
            {[bytes(file.bytes), file.width && `${file.width}×${file.height}`, path && shortPath(path)].filter(Boolean).join(" · ")}
          </small>
          {path && !given && <Button onClick={() => void showInFolder.run(path)}>{showInFolder.name()}</Button>}
          {path && !given && agentPane() && (
            <Button kind="main" onClick={() => (close(), giveAgent([path]))}>
              {t("Adjuntar al agente", "Attach to the agent")}
            </Button>
          )}
        </>
      }
    >
      <Suspense fallback={<p className="empty">{t("Abriendo…", "Opening…")}</p>}>
        <Preview file={file} line={line} />
      </Suspense>
    </Modal>
  );
}

// --- Starting an agent -----------------------------------------------------------------------------

/** Where another terminal still fits beside the one in front: to its right, below, or nowhere (a tab). */
function roomBeside(): "row" | "column" | null {
  const box = document.querySelector(".pane.focused")?.getBoundingClientRect();
  if (!box) return "row";
  // The ones of its row make room too (`keepEven`).
  const row = [...document.querySelectorAll(".pane")].map((one) => one.getBoundingClientRect()).filter((one) => one.top === box.top && one.height === box.height).length;
  return (box.width * row) / (row + 1) >= 460 ? "row" : box.height >= 440 ? "column" : null;
}

function LaunchAgent({ root }: { root?: string }) {
  const clis = useWorkspace((s) => s.clis);
  const [id, setId] = useState<string | null>(null);
  const [task, setTask] = useState("");
  const [apart, setApart] = useState(false);
  const [branch, setBranch] = useState("");
  const [where, setWhere] = useState<"split" | "tab">("split");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const project = activeProject();
  const folder = root ?? rootOf(project);
  const pane = activePane();
  const git = useWorkspace((s) => (pane ? s.git[pane.id] : null));
  const [asked, setAsked] = useState(false);
  useEffect(() => void detectAgents().finally(() => setAsked(true)), []);
  const there = clis?.filter((cli) => cli.path) ?? [];
  const chosen = there.find((cli) => cli.id === id) ?? there[0];
  // Two that would change the same files, if they start in the same folder.
  const beside = busyAgents().filter((one) => useWorkspace.getState().projects.find((p) => p.id === one.projectId)?.path === folder);
  const full = busyAgents().length >= settings().terminalAgentsAtOnce;
  const repo = hasGit() && (root ? true : git?.info.root === folder);
  const start = async () => {
    if (!chosen?.path) return;
    setBusy(true);
    setProblem("");
    try {
      const cwd = apart ? (await ipc.gitWorktreeAdd(folder, branch.trim())).path : folder;
      const opening = { cwd, agent: chosen.id, task: task.trim() || undefined, profile: { name: chosen.name, program: chosen.path, args: [], env: [] } };
      close();
      const room = where === "split" ? roomBeside() : null;
      await (room ? splitPane(room, opening) : openTab(opening));
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("Iniciar un agente", "Start an agent")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={!chosen || busy || (apart && !branch.trim())} onClick={() => void start()}>
            {full ? t("Poner en cola", "Queue") : t("Iniciar", "Start")}
          </Button>
        </>
      }
    >
      {clis === null && <p className="dim pulse">{t("Buscando los que tienes instalados…", "Looking for the ones you have installed…")}</p>}
      {clis && there.length === 0 && <p className="empty">{t("Ya no hay ningún agente en este equipo.", "There is no agent on this computer any more.")}</p>}
      <div className="cards" role="radiogroup" aria-label={t("Agente", "Agent")}>
        {there.map((cli) => (
          <button key={cli.id} type="button" role="radio" aria-checked={cli.id === chosen?.id} onClick={() => setId(cli.id)}>
            <AgentMark agent={cli.id} size={18} />
            <b>{cli.name}</b>
            <small>{cli.version ? (/\d+(\.\d+)+\S*/.exec(cli.version)?.[0] ?? cli.version) : asked ? t("versión desconocida", "unknown version") : "…"}{newerOf(cli.id, cli.version) && <em> {t(`hay ${newerOf(cli.id, cli.version)}`, `${newerOf(cli.id, cli.version)} is out`)}</em>}</small>
            <small>{cli.terminal === "hooks" ? t("Avisa cuando te necesita", "Tells when it needs you") : t("Se avisa cuando termina", "You are told when it ends")}</small>
          </button>
        ))}
      </div>
      {chosen && takesTask(chosen.id) && (
        <Field label={t("Tarea", "Task")} note={t("Opcional: se la das al empezar.", "Optional: given to it when it starts.")}>
          {(field) => <textarea id={field} rows={2} value={task} onChange={(e) => setTask(e.target.value)} />}
        </Field>
      )}
      <div className="field">
        <span>{t("Carpeta", "Folder")}</span>
        <span className="mono">{shortPath(folder)}</span>
      </div>
      {beside.length > 0 && !apart && (
        <p className="warning">{t(`${beside.map((one) => one.profile.name).join(" y ")} ya trabaja en esta carpeta: podrían modificar los mismos archivos.`, `${beside.map((one) => one.profile.name).join(" and ")} already works in this folder: they could change the same files.`)}</p>
      )}
      {repo && (
        <label className="check">
          <input type="checkbox" checked={apart} onChange={(e) => setApart(e.target.checked)} />
          <span>
            {t("Trabajar en una copia aparte (worktree)", "Work in a separate copy (worktree)")}
            <small>{t("Crea una carpeta junto al proyecto, en una rama nueva.", "Makes a folder beside the project, on a new branch.")}</small>
          </span>
        </label>
      )}
      {apart && <Field label={t("Rama nueva", "New branch")}>{(field) => <input id={field} value={branch} placeholder="agente/tarea" spellCheck={false} onChange={(e) => setBranch(e.target.value)} />}</Field>}
      <Field label={t("Dónde se abre", "Where it opens")}>
        {(field) => (
          <Select
            id={field}
            value={where}
            options={[
              { value: "split", label: t("Junto a la terminal actual, si cabe", "Beside the current terminal, if it fits") },
              { value: "tab", label: t("En una pestaña nueva", "In a new tab") },
            ]}
            onChange={setWhere}
          />
        )}
      </Field>
      {settings().localOnly && <p className="dim">{t("«Solo local» no alcanza a los programas que ejecutas en una terminal: este agente usará la red.", "“Local only” does not reach the programs you run in a terminal: this agent will use the network.")}</p>}
      {problem && <p className="problem">{problem}</p>}
    </Modal>
  );
}

function About() {
  const [version, setVersion] = useState("");
  useEffect(() => void ipc.boot().then((boot) => setVersion(`${boot.version} · ${boot.os} ${boot.arch}`)), []);
  const newer = useSettings((s) => newerApp(s.settings));
  return (
    <Modal
      title="ConsoleFlow"
      className="small"
      onClose={close}
      footer={
        <>
          {newer && <Button onClick={() => void ipc.openExternal(RELEASES)}>{t(`Descargar ${newer}`, `Download ${newer}`)}</Button>}
          <Button kind="main" onClick={close}>{t("Cerrar", "Close")}</Button>
        </>
      }
    >
      <p>{version}</p>
      <p className="dim">{t("Sin cuenta, sin telemetría y sin servidor propio.", "No account, no telemetry and no server of its own.")}</p>
    </Modal>
  );
}
