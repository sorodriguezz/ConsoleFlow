import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Attachment, Snippet, Suggestion } from "../lib/contracts";
import { bytes } from "../lib/format";
import { filter } from "../lib/fuzzy";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { platform, shortPath } from "../lib/platform";
import { useGiven } from "../state/given";
import { hasGit } from "../state/installed";
import { settings, useSettings } from "../state/settings";
import { accountsNow, accountsOf, currentOf, hasMany } from "../state/whose";
import { newerApp, newerOf, RELEASES, updateApp } from "../state/versions";
import {
  activePane, activeProject, busyAgents, type Dialog, detectAgents, folderInFront, openDialog, openSaved, openTab, splitPane, takesTask, useWorkspace,
} from "../state/workspace";
import { AccountPicker, AddAccount } from "./Accounts";
import { Button, Field, Modal } from "./bits";
import { Chooser } from "./Chooser";
import { CommandForm, Commands, commandRow, editCommand, Fill } from "./Commands";
import { byDefault, roomBeside, shellsInOrder } from "./entries";
import { agentPane, giveAgent, showInFolder } from "./files";
import { AgentMark } from "./Marks";
import { type Row, paletteRows } from "./palette";
import { prepare } from "./Panes";
import { RemoteForm, Remotes } from "./Remotes";
import { Sessions } from "./Sessions";
import { Talks } from "./Talks";
import { Closed } from "./Closed";
import { WatchPanel } from "./Flow";
import { Lens } from "./Lens";
import { Replay } from "./Replay";
import { Timeline } from "./Timeline";
import { WorkspaceIn, WorkspaceOut } from "./Workspaces";
import { Handoff } from "./Handoff";
import { JobForm, Jobs } from "./Jobs";
import { SecretForm, Secrets } from "./Secrets";
import { FillPrompt, PromptForm, Prompts, promptsOf } from "./Prompts";
import { Settings } from "./Settings";
import { Usage } from "./Usage";
import { VoiceSetup } from "./Voice";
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
    case "lens":
      return <Lens key={dialog.block} {...dialog} />;
    case "handoff":
      return <Handoff pane={dialog.pane} source={dialog.source} />;
    case "watch":
      return <WatchPanel key={dialog.pane} pane={dialog.pane} selection={dialog.selection} />;
    case "recipes":
      return <Replay project={dialog.project} first={dialog.id} draft={dialog.draft} />;
    case "workspaceOut":
      return <WorkspaceOut id={dialog.project} />;
    case "workspaceIn":
      return <WorkspaceIn id={dialog.project} file={dialog.file} />;
    case "timeline":
      return <Timeline key={dialog.project} id={dialog.project} />;
    case "agent":
      return <LaunchAgent root={dialog.root} first={dialog.task} />;
    case "usage":
      return <Usage />;
    case "account":
      return <AddAccount key={dialog.agent} agent={dialog.agent} />;
    case "voice":
      return <VoiceSetup trying={dialog.trying} />;
    case "about":
      return <About />;
    case "layouts":
      return <Layouts />;
    case "shells":
      return <Shells />;
    case "uses":
      return <Uses name={dialog.name} places={dialog.places} />;
    case "commands":
      return <Commands />;
    case "command":
      return <CommandForm snippet={dialog.snippet} />;
    case "fill":
      return <Fill pane={dialog.pane} snippet={dialog.snippet} />;
    case "prompts":
      return <Prompts />;
    case "prompt":
      return <PromptForm snippet={dialog.snippet} />;
    case "fillPrompt":
      return <FillPrompt snippet={dialog.snippet} />;
    case "secrets":
      return <Secrets />;
    case "secret":
      return <SecretForm secret={dialog.secret} />;
    case "jobs":
      return <Jobs />;
    case "job":
      return <JobForm job={dialog.job} />;
    case "closed":
      return <Closed />;
    case "remotes":
      return <Remotes />;
    case "remote":
      return <RemoteForm remote={dialog.remote} pane={dialog.pane} />;
    case "talks":
      return <Talks project={dialog.project} />;
    case "sessions":
      return <Sessions pane={dialog.pane} />;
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

// --- Lists to choose from by typing ------------------------------------------------------------------

function Palette() {
  const [rows] = useState(paletteRows);
  return (
    <Chooser
      title={t("Paleta de comandos", "Command palette")}
      placeholder={t("Busca una acción, un proyecto o un ajuste", "Search an action, a project or a setting")}
      rows={rows}
      empty={t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↑ ↓ para elegir · ↩ para abrir · escribe para ver todo lo demás", "↑ ↓ to choose · ↩ to open · type to find everything else")}</p>}
    />
  );
}

function Uses({ name, places }: Omit<Extract<Dialog, { type: "uses" }>, "type">) {
  return (
    <Chooser
      title={t(`Dónde se usa «${name}»`, `Where “${name}” is used`)}
      placeholder={t(`${places.length} ${places.length === 1 ? "lugar" : "lugares"}: busca por archivo o por texto`, `${places.length} ${places.length === 1 ? "place" : "places"}: search by file or text`)}
      rows={places.map((one) => ({ id: one.id, group: one.path, name: one.text, detail: `${one.path.split("/").pop()}:${one.line}`, mono: true, run: one.go }))}
      empty={t("Ninguno coincide.", "None matches.")}
    />
  );
}

/** Another shell than the one that opens by itself, for this time. */
function Shells() {
  return (
    <Chooser
      title={t("Nueva terminal con otro shell", "New terminal with another shell")}
      placeholder={t("Elige un shell", "Choose a shell")}
      rows={shellsInOrder().map(({ profile, own }) => ({
        id: profile.id,
        name: profile.name,
        detail: profile.program,
        key: own ? byDefault() : undefined,
        icon: <AgentMark agent={null} size={15} />,
        run: ({ meta }) => void (meta ? splitPane("row", { profile }) : openTab({ profile })),
      }))}
      empty={t("Ninguno coincide.", "None matches.")}
      footer={<p className="hint">{t("↩ abre una pestaña · ⌘/Ctrl ↩ divide a la derecha · el de siempre se cambia en Ajustes › Terminal", "↩ opens a tab · ⌘/Ctrl ↩ splits to the right · the usual one is changed in Settings › Terminal")}</p>}
    />
  );
}

function Layouts() {
  const { layouts } = useWorkspace.getState();
  return (
    <Chooser
      title={t("Distribuciones guardadas", "Saved layouts")}
      placeholder={t("Buscar una distribución", "Search a layout")}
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

/** What was run here before, after the ones that somebody keeps. Choosing one leaves it at the prompt. */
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
    ...filter(saved, query, (one) => `${one.name} ${one.command}`).map((one) => ({ ...commandRow(one), group: t("Mis comandos", "My commands") })),
    ...found.map((one, at) => ({
      id: `h${at}`,
      name: one.command,
      detail: `${one.uses === 1 ? t("1 vez", "once") : t(`${one.uses} veces`, `${one.uses} times`)}${one.lastExit ? ` · ${t("falló la última vez", "failed last time")}` : ""}`,
      mono: true,
      group: t("Lo que ejecutaste", "What you ran"),
      run: ({ meta }: { meta: boolean }) => {
        if (meta) editCommand({ command: one.command });
        else use(one.command);
      },
    })),
  ];
  return (
    <Chooser
      title={t("Historial de comandos", "Command history")}
      placeholder={t("Buscar un comando", "Search a command")}
      rows={rows}
      onQuery={setQuery}
      empty={keeps ? t("Todavía no hay nada.", "Nothing yet.") : t("El historial está desactivado en este proyecto. Actívalo en Ajustes › Historial.", "History is off in this project. Turn it on in Settings › History.")}
      footer={<p className="hint">{t("↩ lo deja en la terminal sin ejecutarlo · ⌘/Ctrl ↩ lo guarda entre los tuyos, o lo edita", "↩ leaves it at the prompt without running it · ⌘/Ctrl ↩ keeps it among yours, or edits it")}</p>}
    />
  );
}

// --- A file to look at -----------------------------------------------------------------------------

function Viewing({ file, line }: { file: Attachment; line: number | null }) {
  const { by, sent } = useGiven.getState();
  const given = Object.values(by).some((all) => all.includes(file)) || Object.values(sent).some((all) => all.some((one) => one.file === file));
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

function LaunchAgent({ root, first = "" }: { root?: string; first?: string }) {
  const clis = useWorkspace((s) => s.clis);
  const [id, setId] = useState<string | null>(null);
  const [task, setTask] = useState(first);
  /** By agent: going to another one and back does not lose what was chosen. */
  const [accounts, setAccounts] = useState<Record<string, string>>({});
  const [apart, setApart] = useState(false);
  const [branch, setBranch] = useState("");
  const [where, setWhere] = useState<"split" | "tab">("split");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const project = activeProject();
  const [here] = useState(folderInFront);
  const folder = root ?? here;
  const prompts = promptsOf(useSettings((s) => s.settings.prompts), root ? useWorkspace.getState().projects.find((one) => one.path === root)?.id : project?.id);
  const pane = activePane();
  const git = useWorkspace((s) => (pane ? s.git[pane.id] : null));
  const [asked, setAsked] = useState(false);
  useEffect(() => void detectAgents().finally(() => setAsked(true)), []);
  const there = clis?.filter((cli) => cli.path) ?? [];
  const chosen = there.find((cli) => cli.id === id) ?? there[0];
  // Two that would change the same files, if they start in the same folder.
  const beside = busyAgents().filter((one) => useWorkspace.getState().projects.find((p) => p.id === one.projectId)?.path === folder || one.cwd === folder);
  const repo = hasGit() && (root ? true : git?.info.root === folder);
  const start = async () => {
    if (!chosen?.path) return;
    setBusy(true);
    setProblem("");
    try {
      const cwd = apart ? (await ipc.gitWorktreeAdd(folder, branch.trim())).path : folder;
      const opening = { cwd, agent: chosen.id, task: task.trim() || undefined, profile: { name: chosen.name, program: chosen.path, args: [], env: [] }, accounts: { ...accountsNow(), ...accounts } };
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
            {t("Iniciar", "Start")}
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
            {hasMany(cli.id) && <small>{t(`${accountsOf(cli.id).length} cuentas`, `${accountsOf(cli.id).length} accounts`)}</small>}
          </button>
        ))}
      </div>
      {chosen && <AccountPicker agent={chosen.id} chosen={accounts[chosen.id] ?? currentOf(chosen.id)} onChoose={(account) => setAccounts({ ...accounts, [chosen.id]: account })} />}
      {chosen && takesTask(chosen.id) && (
        <Field label={t("Tarea", "Task")} note={t("Opcional: se la das al empezar.", "Optional: given to it when it starts.")}>
          {(field) => <textarea id={field} rows={Math.min(8, Math.max(2, task.split("\n").length))} value={task} onChange={(e) => setTask(e.target.value)} />}
        </Field>
      )}
      {chosen && takesTask(chosen.id) && prompts.length > 0 && !first && (
        <Field label={t("Empezar con un prompt guardado", "Start with a saved prompt")}>
          {(field) => <Select id={field} value={prompts.find((one) => one.command === task)?.id ?? ""} options={[{ value: "", label: t("Ninguno", "None") }, ...prompts.map((one) => ({ value: one.id, label: one.name }))]} onChange={(id) => setTask(prompts.find((one) => one.id === id)?.command ?? "")} />}
        </Field>
      )}
      {chosen && !takesTask(chosen.id) && first && <p className="warning">{t(`${chosen.name} no recibe un mensaje al empezar. Ábrelo y elige el prompt de nuevo.`, `${chosen.name} takes no message when it starts. Open it and choose the prompt again.`)}</p>}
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
          {newer && (platform.updates ? <Button onClick={() => void updateApp()}>{t(`Actualizar a ${newer}`, `Update to ${newer}`)}</Button> : <Button onClick={() => void ipc.openExternal(RELEASES)}>{t(`Descargar ${newer}`, `Download ${newer}`)}</Button>)}
          <Button kind="main" onClick={close}>{t("Cerrar", "Close")}</Button>
        </>
      }
    >
      <p>{version}</p>
      <p className="dim">{t("Sin cuenta, sin telemetría y sin servidor propio.", "No account, no telemetry and no server of its own.")}</p>
    </Modal>
  );
}
