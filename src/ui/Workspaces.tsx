import { useEffect, useMemo, useState } from "react";
import { EMPTY_FLOW } from "../lib/flow";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { samePath, shortPath, within } from "../lib/platform";
import { commandLine, readWorkspace, splitSecrets, type WorkspaceFile, type WorkspaceTerminal, writeWorkspace } from "../lib/workspaceFile";
import { addRules } from "../state/flow";
import { mayKeep } from "../state/history";
import { panesOf, remove } from "../state/layout";
import { runAt } from "../state/run";
import { settings } from "../state/settings";
import { activeProject, detectAgents, openArranged, openDialog, projectOf, toast, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Button, Field, Modal, Switch } from "./bits";

const close = () => openDialog(null);
const place = (folder: string) => (folder === "." ? t("raíz del proyecto", "project root") : folder);

/** One is chosen, read, and shown: until somebody says so nothing opens and nothing runs. */
export async function takeWorkspace() {
  const project = activeProject();
  if (!project) return;
  try {
    const text = await ipc.openText();
    if (text !== null) openDialog({ type: "workspaceIn", project: project.id, file: readWorkspace(text) });
  } catch (error) {
    toast(errorText(error), undefined, 12_000);
  }
}

/** What there is of a project now: its tabs, without what is of another one or of another computer. */
function gather(id: string): WorkspaceFile {
  const { tabs, panes, projects } = useWorkspace.getState();
  const project = projects.find((one) => one.id === id);
  const terminals: Record<string, WorkspaceTerminal> = {};
  const names = new Map<string, string>();
  const kept = tabs.flatMap((tab) => {
    let root: typeof tab.root | null = tab.root;
    for (const pane of panesOf(tab.root)) {
      const one = panes[pane];
      if (!one || one.projectId !== id || one.remote || one.job) {
        root = root && remove(root, pane);
        continue;
      }
      const view = terms.get(pane)?.snapshot();
      const cwd = view?.cwd || one.cwd;
      const folder = project && !samePath(project.path, cwd) ? within(project.path, cwd) : null;
      const running = !one.agent && view?.busy && mayKeep(view.busy.raw, settings().historyExclude) ? splitSecrets(view.busy.command) : null;
      const name = `terminal-${names.size + 1}`;
      names.set(pane, name);
      terminals[name] = { folder: folder ?? ".", title: one.title, agent: one.agent, command: running?.command || null, secrets: running?.secrets ?? [] };
    }
    const named = (node: NonNullable<typeof root>): NonNullable<typeof root> => (node.type === "pane" ? { type: "pane", pane: names.get(node.pane) as string } : { ...node, a: named(node.a), b: named(node.b) });
    return root ? [{ title: tab.title, root: named(root) }] : [];
  });
  const { watches, pins } = settings().projectFlows[id] ?? EMPTY_FLOW;
  return { name: project?.name ?? "", tabs: kept, terminals, monitors: watches.map(({ id: _id, ...one }) => one), pins: pins.map(({ id: _id, ...one }) => one) };
}

const rulesText = (file: WorkspaceFile) => [
  ...file.monitors.map((one) => ({ key: `m${one.trigger}${one.name}${one.match}`, name: one.name, what: `${{ text: t("Texto", "Text"), regex: t("Expresión", "Pattern"), exit: t("Código", "Exit code"), http: "HTTP" }[one.trigger]} · ${one.match}` })),
  ...file.pins.map((one) => ({ key: `p${one.name}${one.value}`, name: one.name, what: one.value })),
];
const Rules = ({ file }: { file: WorkspaceFile }) => (
  <ul className="space-rules">{rulesText(file).map((one) => <li key={one.key}><strong>{one.name}</strong><code>{one.what}</code></li>)}</ul>
);

export function WorkspaceOut({ id }: { id: string }) {
  const project = useWorkspace((s) => projectOf(id, s));
  const [file] = useState(() => gather(id));
  const [lines, setLines] = useState(() => Object.fromEntries(Object.entries(file.terminals).map(([name, one]) => [name, commandLine(one) ?? ""])));
  const [rules, setRules] = useState(file.monitors.length + file.pins.length > 0);
  const [problem, setProblem] = useState("");
  const names = Object.keys(file.terminals);
  const save = async () => {
    setProblem("");
    try {
      const out: WorkspaceFile = {
        ...file,
        terminals: Object.fromEntries(Object.entries(file.terminals).map(([name, one]) => {
          const { command, secrets } = splitSecrets(lines[name] ?? "");
          return [name, one.agent ? one : { ...one, command: command || null, secrets: command ? secrets : [] }];
        })),
        ...(!rules && { monitors: [], pins: [] }),
      };
      const text = writeWorkspace(out);
      // What another one could not open is not written.
      readWorkspace(text);
      const [hidden] = await ipc.hideSecrets([text]);
      if (hidden !== text) throw new Error(t("Hay algo que parece una clave. Guárdala en Secretos y usa cf-run --secret NOMBRE -- comando.", "Something looks like a key. Save it in Secrets and use cf-run --secret NAME -- command."));
      const path = await ipc.saveText("consoleflow.json", text);
      if (!path) return;
      close();
      toast(t(`Guardado en ${shortPath(path)}.`, `Saved in ${shortPath(path)}.`));
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  return (
    <Modal title="Flow Workspaces" className="flow-space" onClose={close} footer={<>
      <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
      <Button kind="main" disabled={names.length === 0} onClick={() => void save()}>{t("Guardar consoleflow.json…", "Save consoleflow.json…")}</Button>
    </>}>
      <p className="dim">{t(`Las terminales de ${project?.name ?? ""}, sus carpetas y lo que arranca en cada una. Los secretos van solo por su nombre.`, `The terminals of ${project?.name ?? ""}, their folders and what starts in each. Secrets go only by their name.`)}</p>
      {names.length === 0 && <p className="empty">{t("No hay ninguna terminal local de este proyecto.", "There is no local terminal of this project.")}</p>}
      {names.map((name) => {
        const one = file.terminals[name];
        const label = one.title ?? one.agent ?? name;
        return one.agent
          ? <div className="field" key={name}><span>{label}<small>{place(one.folder)}</small></span><span className="dim">{t("Agente. Espera a que lo inicien.", "Agent. It waits to be started.")}</span></div>
          : <Field key={name} label={label} note={place(one.folder)}>{(field) => <input id={field} className="mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder={t("nada: solo el shell", "nothing: only the shell")} value={lines[name]} onChange={(e) => setLines({ ...lines, [name]: e.target.value })} />}</Field>;
      })}
      {file.monitors.length + file.pins.length > 0 && <Switch checked={rules} onChange={setRules} label={t("Con los monitores y pines del proyecto", "With the monitors and pins of the project")} />}
      {rules && <Rules file={file} />}
      {problem && <p role="alert" className="flow-problem">{problem}</p>}
    </Modal>
  );
}

export function WorkspaceIn({ id, file }: { id: string; file: WorkspaceFile }) {
  const project = useWorkspace((s) => projectOf(id, s));
  const [secrets, setSecrets] = useState<string[] | null>(null);
  const [left, setLeft] = useState<string[]>([]);
  const [rules, setRules] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => void ipc.secretsList().then((all) => setSecrets(all.map((one) => one.name)), () => setSecrets([])), []);
  // In the order they will be seen in.
  const names = useMemo(() => file.tabs.flatMap((tab) => panesOf(tab.root)), [file]);
  const missing = (name: string) => file.terminals[name].secrets.filter((one) => secrets && !secrets.includes(one));
  const runs = names.filter((name) => file.terminals[name].command && !left.includes(name) && missing(name).length === 0);
  const hasRules = file.monitors.length + file.pins.length > 0;
  const open = async (run: string[]) => {
    if (!project || busy) return;
    setBusy(true);
    try {
      const agents = names.some((name) => file.terminals[name].agent) ? await detectAgents(false) : [];
      const absent: string[] = [];
      const openings = Object.fromEntries(names.map((name) => {
        const one = file.terminals[name];
        const cwd = one.folder === "." ? project.path : `${project.path}/${one.folder}`;
        const cli = one.agent ? agents.find((cli) => cli.id === one.agent && cli.path) : undefined;
        if (one.agent && !cli) absent.push(one.agent);
        return [name, { cwd, title: one.title, ...(cli?.path && { agent: cli.id, profile: { name: cli.name, program: cli.path, args: [], env: [] } }) }];
      }));
      const made = await openArranged(file.tabs, openings);
      if (rules && hasRules) {
        const rule = <T extends object>(one: T) => ({ ...one, id: crypto.randomUUID() });
        // Of the project it was opened in: a folder inside can be of another one.
        const { panes } = useWorkspace.getState();
        const pane = Object.values(made).find((pane) => panes[pane]?.projectId === project.id);
        if (pane) addRules(pane, project.id, { watches: file.monitors.map(rule), pins: file.pins.map(rule) });
      }
      close();
      if (absent.length) toast(t(`No está en este equipo: ${absent.join(", ")}. Se abrió un shell en su lugar.`, `Not on this computer: ${absent.join(", ")}. A shell was opened instead.`), undefined, 9000);
      for (const name of run) {
        const line = commandLine(file.terminals[name]);
        if (line) void runAt(made[name], line).catch((error) => toast(`${file.terminals[name].title ?? name}: ${errorText(error)}`, undefined, 12_000));
      }
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Flow Workspaces${file.name ? ` · ${file.name}` : ""}`} className="flow-space" onClose={close} footer={<>
      <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
      <Button data-first disabled={busy} onClick={() => void open([])}>{t("Abrir sin ejecutar", "Open without running")}</Button>
      {runs.length > 0 && <Button kind="main" disabled={busy || secrets === null} onClick={() => void open(runs)}>{runs.length === 1 ? t("Abrir y ejecutar 1 comando", "Open and run 1 command") : t(`Abrir y ejecutar ${runs.length} comandos`, `Open and run ${runs.length} commands`)}</Button>}
    </>}>
      <p>{t(`Se abrirá en ${project?.name ?? ""} (${shortPath(project?.path ?? "")}). Lee los comandos: se ejecutan con tus permisos.`, `It will open in ${project?.name ?? ""} (${shortPath(project?.path ?? "")}). Read the commands: they run with your permissions.`)}</p>
      {file.tabs.map((tab, at) => (
        <section key={at} className="space-tab">
          <h3>{tab.title ?? t(`Pestaña ${at + 1}`, `Tab ${at + 1}`)}</h3>
          <ul>{panesOf(tab.root).map((name) => {
            const one = file.terminals[name];
            const lacks = missing(name);
            const line = commandLine(one);
            return (
              <li key={name}>
                <span className="space-name"><strong>{one.title ?? name}</strong><small>{place(one.folder)}</small></span>
                {line ? (
                  <label>
                    <input type="checkbox" checked={runs.includes(name)} disabled={lacks.length > 0} aria-label={t(`Ejecutar en ${one.title ?? name}`, `Run in ${one.title ?? name}`)} onChange={(e) => setLeft(e.target.checked ? left.filter((other) => other !== name) : [...left, name])} />
                    <code>{line}</code>
                  </label>
                ) : <small>{one.agent ? t(`${one.agent}: espera a que lo inicies`, `${one.agent}: it waits for you to start it`) : t("Solo el shell", "Only the shell")}</small>}
                {lacks.length > 0 && <small className="flow-problem">{t(`Falta en Secretos: ${lacks.join(", ")}.`, `Missing in Secrets: ${lacks.join(", ")}.`)}</small>}
              </li>
            );
          })}</ul>
        </section>
      ))}
      {hasRules && <Switch checked={rules} onChange={setRules} label={t("Añadir sus monitores y pines al proyecto", "Add its monitors and pins to the project")} />}
      {hasRules && rules && <Rules file={file} />}
      {problem && <p role="alert" className="flow-problem">{problem}</p>}
    </Modal>
  );
}
