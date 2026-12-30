import { Folder, MessageSquareQuote, Plus } from "lucide-react";
import { useState } from "react";
import type { Snippet } from "../lib/contracts";
import { t } from "../lib/i18n";
import { expand, usual, variables } from "../lib/template";
import { settings, useSettings } from "../state/settings";
import { activeProject, openDialog, toast } from "../state/workspace";
import { Button, Field, Modal, Switch } from "./bits";
import { Chooser } from "./Chooser";
import { agentPane, tellAgent } from "./files";
import type { Row } from "./palette";

/** What somebody asks the agents again and again, for this project or for all of them. Like the commands (`Commands.tsx`), it
 *  is left in the message to be read, and never sent from here. */

const close = () => openDialog(null);
const keep = (change: (all: Snippet[]) => Snippet[]) => useSettings.getState().set("prompts", change(settings().prompts));
export const editPrompt = (snippet: Partial<Snippet> = {}) => openDialog({ type: "prompt", snippet });

/** The ones that can be used in that project: first its own. */
export const promptsOf = (all: Snippet[], project: string | undefined) =>
  all.filter((one) => !one.projectId || one.projectId === project).sort((a, b) => Number(!a.projectId) - Number(!b.projectId) || a.name.localeCompare(b.name));

/** In the message of the agent that is there; with none, as the first thing it is told to a new one. */
function give(text: string) {
  if (agentPane()) tellAgent(text);
  else openDialog({ type: "agent", task: text });
}
const take = (snippet: Snippet) => (variables(snippet.command).length > 0 ? openDialog({ type: "fillPrompt", snippet }) : give(snippet.command));

export function Prompts() {
  const project = activeProject();
  const all = useSettings((s) => s.settings.prompts);
  const rows: Row[] = [
    { id: "new", name: t("Prompt nuevo…", "New prompt…"), icon: <Plus size={15} aria-hidden="true" />, run: () => editPrompt() },
    ...promptsOf(all, project?.id).map((one) => {
      const Icon = one.projectId ? Folder : MessageSquareQuote;
      const line = one.command.replace(/\s+/g, " ").slice(0, 160);
      return {
        id: one.id,
        name: one.name,
        detail: line === one.name ? undefined : line,
        icon: <Icon size={15} aria-hidden="true" />,
        group: one.projectId ? t(`De ${project?.name}`, `Of ${project?.name}`) : t("De todos los proyectos", "Of every project"),
        run: ({ meta }: { meta: boolean }) => (meta ? editPrompt(one) : take(one)),
      };
    }),
  ];
  return (
    <Chooser
      title={t("Mis prompts", "My prompts")}
      placeholder={t("Busca por nombre o por lo que dice", "Search by name or by what it says")}
      rows={rows}
      empty={t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↩ lo deja en el mensaje sin enviarlo · ⌘/Ctrl ↩ lo edita", "↩ leaves it in the message without sending it · ⌘/Ctrl ↩ edits it")}</p>}
    />
  );
}

/** One to write down or to change. */
export function PromptForm({ snippet }: { snippet: Partial<Snippet> }) {
  const project = activeProject();
  const [name, setName] = useState(snippet.name ?? "");
  const [text, setText] = useState(snippet.command ?? "");
  const [here, setHere] = useState(!!snippet.projectId);
  const holes = variables(text);
  const first = text.trim().split("\n")[0].slice(0, 60);
  const save = () => {
    if (!text.trim()) return;
    const one = { id: snippet.id ?? crypto.randomUUID(), projectId: here ? (project?.id ?? null) : null, name: name.trim() || first, command: text.trim() };
    keep((all) => [...all.filter((other) => other.id !== one.id), one]);
    close();
    toast(t(`Se guardó «${one.name}».`, `“${one.name}” was saved.`));
  };
  const remove = () => {
    const was = settings().prompts.find((one) => one.id === snippet.id);
    if (!was) return close();
    keep((all) => all.filter((one) => one !== was));
    close();
    toast(t(`Se quitó «${was.name}».`, `“${was.name}” was removed.`), { label: t("Deshacer", "Undo"), run: () => keep((all) => [...all, was]) });
  };
  return (
    <Modal
      title={snippet.id ? t("Editar el prompt", "Edit the prompt") : t("Prompt nuevo", "New prompt")}
      className="remote command"
      onClose={close}
      footer={
        <>
          {snippet.id && (
            <Button kind="quiet" className="apart" onClick={remove}>
              {t("Quitar", "Remove")}
            </Button>
          )}
          <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={!text.trim()} onClick={save}>
            {t("Guardar", "Save")}
          </Button>
        </>
      }
    >
      <Field label="Prompt" note={t("Lo que cambia cada vez va entre llaves: {{archivo}}, o {{idioma=español}} con su valor de siempre.", "What changes each time goes between braces: {{file}}, or {{language=English}} with its usual value.")}>
        {(id) => (
          <textarea
            id={id}
            autoFocus
            rows={7}
            value={text}
            placeholder={t("Revisa {{archivo}} y dime qué puede fallar, sin cambiar nada.", "Review {{file}} and tell me what can fail, without changing anything.")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && (e.preventDefault(), save())}
          />
        )}
      </Field>
      <Field label={t("Nombre", "Name")}>{(id) => <input id={id} value={name} placeholder={first || t("cómo quieres llamarlo", "what you want to call it")} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && save()} />}</Field>
      {holes.length > 0 && <p className="dim">{t(`Se preguntará: ${holes.join(", ")}.`, `It will ask for: ${holes.join(", ")}.`)}</p>}
      {project && <Switch checked={here} onChange={setHere} label={t(`Solo en ${project.name}`, `Only in ${project.name}`)} />}
    </Modal>
  );
}

/** Its holes, and how it stays, to be read before it is left in the message. */
export function FillPrompt({ snippet }: { snippet: Snippet }) {
  const holes = variables(snippet.command);
  const [values, setValues] = useState<Record<string, string>>(() => usual(snippet.command));
  const missing = holes.some((name) => !values[name]?.trim());
  const go = () => {
    if (missing) return;
    close();
    give(expand(snippet.command, values));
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
            {t("Dejarlo en el mensaje", "Leave it in the message")}
          </Button>
        </>
      }
    >
      {holes.map((name, at) => (
        <Field key={name} label={name}>
          {(id) => <input id={id} autoFocus={at === 0} value={values[name] ?? ""} onFocus={(e) => e.target.select()} onChange={(e) => setValues({ ...values, [name]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), go())} />}
        </Field>
      ))}
      <pre className="detail prose" aria-label={t("Así queda", "This is how it stays")}>{expand(snippet.command, Object.fromEntries(Object.entries(values).filter(([, value]) => value)))}</pre>
    </Modal>
  );
}
