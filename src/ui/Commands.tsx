import { FolderClosed, Plus, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import type { Snippet } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { expand, usual, variables } from "../lib/template";
import { activePane, activeProject, openDialog, toast, useWorkspace } from "../state/workspace";
import { Button, Field, Modal, Switch } from "./bits";
import { Chooser } from "./Chooser";
import type { Row } from "./palette";
import { prepare } from "./Panes";

/** The commands somebody keeps, for this project or for all of them. A part of one can be left to be filled each time:
 *  `ssh {{server}} -p {{port=22}}`. They are always left at the prompt, and never run from here. */

const icon = (One: typeof Plus) => <One size={15} aria-hidden="true" />;
export const editCommand = (snippet: Partial<Snippet> = {}) => openDialog({ type: "command", snippet });

/** At the prompt, after its holes are filled if it has any. */
export function takeCommand(snippet: Snippet) {
  const pane = activePane();
  if (!pane) return;
  if (variables(snippet.command).length > 0) openDialog({ type: "fill", pane: pane.id, snippet });
  else prepare(pane.id, snippet.command);
}

export const commandRow = (one: Snippet): Row => ({
  id: one.id,
  name: one.name,
  detail: one.name === one.command ? undefined : one.command,
  icon: icon(one.projectId ? FolderClosed : SquareTerminal),
  run: ({ meta }) => (meta ? editCommand(one) : takeCommand(one)),
});

export function Commands() {
  const project = activeProject();
  const [all, setAll] = useState<Snippet[]>([]);
  useEffect(() => void (project && ipc.snippets(project.id).then(setAll, () => {})), [project]);
  const group = (one: Snippet) => (one.projectId ? t(`De ${project?.name}`, `Of ${project?.name}`) : t("De todos los proyectos", "Of every project"));
  const sorted = [...all].sort((a, b) => Number(!a.projectId) - Number(!b.projectId) || a.name.localeCompare(b.name));
  return (
    <Chooser
      title={t("Mis comandos", "My commands")}
      placeholder={t("Buscar entre los tuyos", "Search among yours")}
      rows={[{ id: "new", name: t("Comando nuevo…", "New command…"), icon: icon(Plus), run: () => editCommand() }, ...sorted.map((one) => ({ ...commandRow(one), group: group(one) }))]}
      empty={t("Ninguno se llama así.", "None is called that.")}
      footer={<p className="hint">{t("↩ lo deja en la terminal sin ejecutarlo · ⌘/Ctrl ↩ lo edita", "↩ leaves it at the prompt without running it · ⌘/Ctrl ↩ edits it")}</p>}
    />
  );
}

/** One to write down or to change. */
export function CommandForm({ snippet }: { snippet: Partial<Snippet> }) {
  const project = activeProject();
  const [name, setName] = useState(snippet.name ?? "");
  const [command, setCommand] = useState(snippet.command ?? "");
  const [here, setHere] = useState(snippet.id ? snippet.projectId !== null : false);
  const holes = variables(command);
  // By the time it is saved somebody may have opened another one.
  const close = () => {
    const { dialog } = useWorkspace.getState();
    if (dialog?.type === "command" && dialog.snippet === snippet) openDialog(null);
  };
  const save = async () => {
    const text = command.trim();
    if (!text) return;
    const one = { id: snippet.id ?? crypto.randomUUID(), projectId: here ? (project?.id ?? null) : null, name: name.trim() || text.split("\n")[0].slice(0, 60), command: text };
    try {
      await ipc.snippetSave(one);
      close();
      toast(t(`Se guardó «${one.name}».`, `“${one.name}” was saved.`));
    } catch (error) {
      toast(errorText(error));
    }
  };
  const remove = async () => {
    const { id, projectId = null, name = "", command = "" } = snippet;
    if (!id) return;
    await ipc.snippetDelete(id);
    close();
    toast(t(`Se quitó «${name}».`, `“${name}” was removed.`), { label: t("Deshacer", "Undo"), run: () => void ipc.snippetSave({ id, projectId, name, command }) });
  };
  return (
    <Modal
      title={snippet.id ? t("Editar el comando", "Edit the command") : t("Comando nuevo", "New command")}
      className="remote command"
      onClose={close}
      footer={
        <>
          {snippet.id && (
            <Button kind="quiet" className="apart" onClick={() => void remove()}>
              {t("Quitar", "Remove")}
            </Button>
          )}
          <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={!command.trim()} onClick={() => void save()}>
            {t("Guardar", "Save")}
          </Button>
        </>
      }
    >
      <Field label={t("Comando", "Command")} note={t("Lo que cambia cada vez va entre llaves: {{puerto}}, o {{puerto=8080}} con su valor de siempre.", "What changes each time goes between braces: {{port}}, or {{port=8080}} with its usual value.")}>
        {(id) => <textarea id={id} autoFocus className="mono" rows={3} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={command} placeholder="ssh {{servidor}} -p {{puerto=22}}" onChange={(e) => setCommand(e.target.value)} />}
      </Field>
      <Field label={t("Nombre", "Name")}>{(id) => <input id={id} value={name} placeholder={command.trim().split("\n")[0].slice(0, 60) || t("cómo quieres llamarlo", "what you want to call it")} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void save()} />}</Field>
      {holes.length > 0 && <p className="dim">{t(`Se preguntará: ${holes.join(", ")}.`, `It will ask for: ${holes.join(", ")}.`)}</p>}
      {project && <Switch checked={here} onChange={setHere} label={t(`Solo en ${project.name}`, `Only in ${project.name}`)} />}
    </Modal>
  );
}

/** Its holes, and how it stays, to be read before it is left at the prompt. */
export function Fill({ pane, snippet }: { pane: string; snippet: Snippet }) {
  const holes = variables(snippet.command);
  const [values, setValues] = useState<Record<string, string>>(() => usual(snippet.command));
  const missing = holes.some((name) => !values[name]?.trim());
  const close = () => openDialog(null);
  const go = () => {
    if (missing) return;
    close();
    prepare(pane, expand(snippet.command, values));
  };
  return (
    <Modal
      title={snippet.name}
      className="remote command"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={missing} onClick={go}>
            {t("Dejarlo en la terminal", "Leave it at the prompt")}
          </Button>
        </>
      }
    >
      {holes.map((name, at) => (
        <Field key={name} label={name}>
          {(id) => (
            <input
              id={id}
              className="mono"
              autoFocus={at === 0}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              value={values[name] ?? ""}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setValues({ ...values, [name]: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), go())}
            />
          )}
        </Field>
      ))}
      <pre className="detail" aria-label={t("Así queda", "This is how it stays")}>{expand(snippet.command, Object.fromEntries(Object.entries(values).filter(([, value]) => value)))}</pre>
    </Modal>
  );
}
