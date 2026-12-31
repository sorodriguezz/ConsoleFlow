import { useEffect, useMemo, useState } from "react";
import { duration } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText } from "../lib/ipc";
import { type Check, type CheckKind, compare, filled, holes, publishes, type Ran, type Recipe, type Step, usualOf, wrongCheck } from "../lib/recipes";
import { answerStep, loadRuns, replay, stopReplay, useReplay } from "../state/replay";
import { settings, useSettings } from "../state/settings";
import { openDialog, projectOf, useWorkspace } from "../state/workspace";
import { Button, Field, IconButton, Modal } from "./bits";
import { Select } from "./Select";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";

const close = () => openDialog(null);
const keep = (recipes: Recipe[]) => useSettings.getState().set("recipes", recipes);
const step = (command = ""): Step => ({ id: crypto.randomUUID(), command, asks: false });
const when = (at: number) => new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "medium" });

const kinds = (): { value: CheckKind; label: string }[] => [
  { value: "exit", label: t("termina con el código", "ends with code") },
  { value: "has", label: t("su salida contiene", "its output has") },
  { value: "lacks", label: t("su salida no contiene", "its output does not have") },
  { value: "faster", label: t("tarda como mucho (segundos)", "takes at most (seconds)") },
];
const says = (check: Check, steps: Step[]) => `${t("Paso", "Step")} ${steps.findIndex((one) => one.id === check.step) + 1} ${kinds().find((one) => one.value === check.kind)?.label} ${check.value}`;
const truth = (value: boolean | null) => (value === null ? t("sin comprobar", "not checked") : value ? t("se cumple", "met") : t("no se cumple", "not met"));
const ended = (ran: Ran) =>
  ran.stop === null ? t("Completa", "Complete")
  : ran.stop === "error" ? t(`Se detuvo por un error en el paso ${Math.max(1, ran.results.length)}`, `Stopped by an error at step ${Math.max(1, ran.results.length)}`)
  : ran.stop === "declined" ? t(`Sin permiso para el paso ${ran.results.length + 1}`, `No permission for step ${ran.results.length + 1}`)
  : ran.stop === "stopped" ? t("Detenida", "Stopped")
  : t("Se cerró su terminal", "Its terminal closed");

export function Replay({ project, first, draft }: { project: string; first?: string; draft?: string[] }) {
  const all = useSettings((s) => s.settings.recipes);
  const own = all.filter((one) => one.projectId === project);
  const going = useReplay((s) => s.going);
  const [chosen, setChosen] = useState<string | null>(first ?? going?.recipe.id ?? own[0]?.id ?? null);
  const [editing, setEditing] = useState<Recipe | null>(() => (draft ? { id: crypto.randomUUID(), projectId: project, name: "", steps: draft.map((one) => step(one)), checks: [] } : null));
  const recipe = own.find((one) => one.id === chosen);
  if (editing) {
    return <Edit recipe={editing} onDone={(made) => {
      setEditing(null);
      if (!made) return;
      const now = settings().recipes;
      keep(now.some((one) => one.id === made.id) ? now.map((one) => (one.id === made.id ? made : one)) : [...now, made]);
      setChosen(made.id);
    }} />;
  }
  return (
    <Modal title="Flow Replay" className="flow-replay" onClose={close} footer={<Button onClick={close}>{t("Cerrar", "Close")}</Button>}>
      <div className="replay-bar">
        {own.length > 0 && <Select label={t("Receta", "Recipe")} value={recipe?.id ?? ""} options={own.map((one) => ({ value: one.id, label: one.name }))} onChange={setChosen} />}
        <Button onClick={() => setEditing({ id: crypto.randomUUID(), projectId: project, name: "", steps: [step()], checks: [] })}>{t("Nueva receta", "New recipe")}</Button>
        <Button onClick={() => openDialog({ type: "timeline", project })}>{t("Crear desde el historial", "Make from the history")}</Button>
      </div>
      {recipe ? <One key={recipe.id} recipe={recipe} onEdit={() => setEditing(recipe)} /> : <p className="empty">{t("Aún no hay recetas en este proyecto. Son comandos que se ejecutan uno tras otro y se detienen si algo falla.", "There are no recipes in this project yet. They are commands that run one after another and stop if something fails.")}</p>}
    </Modal>
  );
}

function Edit({ recipe, onDone }: { recipe: Recipe; onDone: (made: Recipe | null) => void }) {
  const [name, setName] = useState(recipe.name);
  const [steps, setSteps] = useState(recipe.steps);
  const [checks, setChecks] = useState(recipe.checks);
  const change = (id: string, what: Partial<Step>) => setSteps(steps.map((one) => (one.id === id ? { ...one, ...what } : one)));
  const check = (id: string, what: Partial<Check>) => setChecks(checks.map((one) => (one.id === id ? { ...one, ...what } : one)));
  const move = (at: number, to: number) => {
    const next = [...steps];
    next.splice(to, 0, ...next.splice(at, 1));
    setSteps(next);
  };
  const ready = name.trim() && steps.length > 0 && steps.every((one) => one.command.trim()) && !checks.some(wrongCheck);
  return (
    <Modal title={recipe.name || t("Nueva receta", "New recipe")} className="flow-replay" onClose={() => onDone(null)} footer={<>
      <Button onClick={() => onDone(null)}>{t("Cancelar", "Cancel")}</Button>
      <Button kind="main" disabled={!ready} onClick={() => onDone({ ...recipe, name: name.trim(), steps: steps.map((one) => ({ ...one, command: one.command.trim() })), checks })}>{t("Guardar receta", "Save recipe")}</Button>
    </>}>
      <Field label={t("Nombre", "Name")}>{(id) => <input id={id} data-first value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <section>
        <h3>{t("Pasos", "Steps")}</h3>
        <p className="dim">{t("Lo que cambia de una vez a otra va entre llaves: {{rama}} o {{rama=main}}.", "What changes from one time to another goes between braces: {{branch}} or {{branch=main}}.")}</p>
        <ol className="replay-steps">{steps.map((one, at) => (
          <li key={one.id}>
            <span className="num">{at + 1}</span>
            <input className="mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={t(`Comando del paso ${at + 1}`, `Command of step ${at + 1}`)} value={one.command} onChange={(e) => change(one.id, { command: e.target.value })} />
            <span className="replay-tools">
              <IconButton label={t("Subir", "Move up")} disabled={at === 0} onClick={() => move(at, at - 1)}><ArrowUp size={13} /></IconButton>
              <IconButton label={t("Bajar", "Move down")} disabled={at === steps.length - 1} onClick={() => move(at, at + 1)}><ArrowDown size={13} /></IconButton>
              <IconButton label={t("Quitar el paso", "Remove the step")} disabled={steps.length === 1} onClick={() => (setSteps(steps.filter((other) => other.id !== one.id)), setChecks(checks.filter((other) => other.step !== one.id)))}><X size={13} /></IconButton>
            </span>
            <label className="replay-asks"><input type="checkbox" checked={one.asks || publishes(one.command)} disabled={publishes(one.command)} onChange={(e) => change(one.id, { asks: e.target.checked })} />{publishes(one.command) ? t("Publica: pide permiso siempre", "It publishes: it always asks") : t("Pedir permiso antes de este paso", "Ask before this step")}</label>
          </li>
        ))}</ol>
        <Button onClick={() => setSteps([...steps, step()])}><Plus size={14} />{t("Añadir paso", "Add step")}</Button>
      </section>
      <section>
        <h3>{t("Criterios", "Criteria")}</h3>
        <p className="dim">{t("Lo que tiene que cumplirse. Con lo mismo se comparan dos ejecuciones.", "What has to be true. Two runs are compared by the same.")}</p>
        {checks.map((one) => (
          <div key={one.id} className="replay-check">
            <Select label={t("Paso", "Step")} value={one.step} options={steps.map((other, at) => ({ value: other.id, label: `${t("Paso", "Step")} ${at + 1}` }))} onChange={(value) => check(one.id, { step: value })} />
            <Select label={t("Criterio", "Criterion")} value={one.kind} options={kinds()} onChange={(value) => check(one.id, { kind: value as CheckKind })} />
            <input aria-label={t("Valor", "Value")} aria-invalid={wrongCheck(one)} value={one.value} onChange={(e) => check(one.id, { value: e.target.value })} />
            <IconButton label={t("Quitar el criterio", "Remove the criterion")} onClick={() => setChecks(checks.filter((other) => other.id !== one.id))}><X size={13} /></IconButton>
          </div>
        ))}
        <Button onClick={() => setChecks([...checks, { id: crypto.randomUUID(), step: steps[steps.length - 1].id, kind: "exit", value: "0" }])}><Plus size={14} />{t("Añadir criterio", "Add criterion")}</Button>
      </section>
    </Modal>
  );
}

const NONE: Ran[] = [];
function One({ recipe, onEdit }: { recipe: Recipe; onEdit: () => void }) {
  const project = useWorkspace((s) => projectOf(recipe.projectId, s));
  const going = useReplay((s) => s.going);
  const ran = useReplay((s) => s.ran[recipe.id] ?? NONE);
  const names = useMemo(() => holes(recipe.steps), [recipe]);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(names.map((name) => [name, ""])), ...usualOf(recipe.steps) }));
  const [pair, setPair] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  useEffect(() => void loadRuns(recipe), [recipe]);
  const own = going?.recipe.id === recipe.id ? going : null;
  const commands = own?.commands ?? filled(recipe.steps, values);
  const empty = names.filter((name) => !values[name]?.trim());
  const [a, b] = pair.map((id) => ran.find((one) => one.id === id)).sort((x, y) => (x?.at ?? 0) - (y?.at ?? 0));
  const start = () => (setProblem(""), void replay(recipe, values).catch((error) => setProblem(errorText(error))));
  return (
    <>
      {names.length > 0 && !own && <div className="replay-values">{names.map((name) => <Field key={name} label={name}>{(id) => <input id={id} className="mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={values[name] ?? ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />}</Field>)}</div>}
      <section>
        <h3>{t("Lo que se ejecutará", "What will run")}</h3>
        <ol className="replay-steps view">{commands.map((command, at) => {
          const result = own?.results[at];
          const state = result ? (result.exit === 0 ? "good" : "bad") : own?.at === at ? (own.asking ? "asks" : "now") : "";
          return (
            <li key={recipe.steps[at]?.id ?? at} data-state={state || undefined}>
              <span className="num">{at + 1}</span>
              <code>{command}</code>
              <small>{result ? `${t("código", "exit")} ${result.exit ?? "?"} · ${duration(result.ms)}` : state === "now" ? t("en curso", "running") : (recipe.steps[at]?.asks || publishes(command)) && t("pide permiso", "asks first")}</small>
            </li>
          );
        })}</ol>
        {recipe.checks.length > 0 && <ul className="replay-asked">{recipe.checks.map((one) => <li key={one.id}>{says(one, recipe.steps)}</li>)}</ul>}
      </section>
      {own?.asking && (
        <div className="replay-ask" role="alertdialog" aria-label={t("Permiso para publicar", "Permission to publish")}>
          <p>{t(`El paso ${own.at + 1} puede publicar o cambiar algo fuera de este equipo:`, `Step ${own.at + 1} may publish or change something outside this computer:`)}</p>
          <code>{own.commands[own.at]}</code>
          <div><Button data-first onClick={() => answerStep(false)}>{t("No, detener aquí", "No, stop here")}</Button><Button kind="danger" onClick={() => answerStep(true)}>{t("Permitir este paso", "Allow this step")}</Button></div>
        </div>
      )}
      {problem && <p role="alert" className="flow-problem">{problem}</p>}
      <div className="replay-bar">
        {own ? <Button onClick={stopReplay}>{t("Detener", "Stop")}</Button> : <>
          <Button kind="main" disabled={!!going || !project || empty.length > 0} onClick={start}>{commands.length === 1 ? t("Ejecutar 1 comando", "Run 1 command") : t(`Ejecutar ${commands.length} comandos`, `Run ${commands.length} commands`)}</Button>
          <Button onClick={onEdit}>{t("Editar", "Edit")}</Button>
          <Button onClick={() => (sure ? keep(settings().recipes.filter((one) => one.id !== recipe.id)) : setSure(true))}>{sure ? t("Sí, borrar la receta", "Yes, delete the recipe") : t("Borrar", "Delete")}</Button>
        </>}
        {empty.length > 0 && !own && <small className="dim">{t(`Falta: ${empty.join(", ")}`, `Missing: ${empty.join(", ")}`)}</small>}
      </div>
      <section>
        <h3>{t("Ejecuciones", "Runs")}</h3>
        {ran.length === 0 && <p className="empty">{t("Todavía ninguna.", "None yet.")}</p>}
        {ran.length > 1 && <p className="dim">{t("Marca dos para compararlas.", "Choose two to compare them.")}</p>}
        <ul className="replay-runs">{ran.map((one) => {
          const met = one.checks.filter((check) => one.verdicts[check.id]).length;
          return (
            <li key={one.id}><label>
              <input type="checkbox" checked={pair.includes(one.id)} onChange={(e) => setPair(e.target.checked ? [...pair.slice(-1), one.id] : pair.filter((id) => id !== one.id))} />
              <span><strong>{when(one.at)}</strong><small>{[ended(one), Object.entries(one.values).map(([name, value]) => `${name}=${value}`).join(" "), one.head && `${one.head.slice(0, 7)}${one.changed ? ` +${one.changed}` : ""}`].filter(Boolean).join(" · ")}</small></span>
              {one.checks.length > 0 && <b data-good={met === one.checks.length}>{met}/{one.checks.length}</b>}
            </label></li>
          );
        })}</ul>
      </section>
      {a && b && <Compared a={a} b={b} />}
    </>
  );
}

function Compared({ a, b }: { a: Ran; b: Ran }) {
  const seen = useMemo(() => compare(a, b), [a, b]);
  const cell = (one: Ran["results"][number] | null) => (one ? `${t("código", "exit")} ${one.exit ?? "?"} · ${duration(one.ms)}` : t("no se ejecutó", "did not run"));
  return (
    <section className="replay-compare">
      <h3>Flow Compare</h3>
      {seen.same ? (a.checks.length > 0
        ? <p>{t(`A cumple ${seen.met[0]} de ${a.checks.length} criterios y B cumple ${seen.met[1]}.`, `A meets ${seen.met[0]} of ${a.checks.length} criteria and B meets ${seen.met[1]}.`)}</p>
        : <p className="dim">{t("La receta no tiene criterios: solo se ven las diferencias.", "The recipe has no criteria: only the differences are seen.")}</p>)
        : <p role="alert">{t("La receta cambió entre las dos: sus pasos o sus criterios no son los mismos, así que no se saca ninguna conclusión.", "The recipe changed between the two: their steps or criteria are not the same, so nothing is concluded.")}</p>}
      <div className="replay-table"><table>
        <thead><tr><th scope="col" /><th scope="col">A<small>{when(a.at)}</small></th><th scope="col">B<small>{when(b.at)}</small></th></tr></thead>
        <tbody>
          {(a.head !== b.head || a.changed !== b.changed) && <tr><th scope="row">{t("Código", "Code")}</th>{[a, b].map((one) => <td key={one.id}>{one.head?.slice(0, 7) ?? "—"}{one.changed ? t(` y ${one.changed} sin confirmar`, ` and ${one.changed} uncommitted`) : ""}</td>)}</tr>}
          {seen.values.map((one) => <tr key={`v${one.name}`}><th scope="row">{one.name}</th><td><code>{one.a}</code></td><td><code>{one.b}</code></td></tr>)}
          {seen.steps.map((one, at) => (
            <tr key={at}><th scope="row">{at + 1}. <code>{one.command[0]}</code>{one.command[0] !== one.command[1] && <code>{one.command[1]}</code>}<small>{{ same: t("misma salida", "same output"), different: t("salida distinta", "different output"), unknown: t("salida no guardada", "output not kept") }[one.output]}</small></th><td>{cell(one.a)}</td><td>{cell(one.b)}</td></tr>
          ))}
          {seen.checks.map(({ check, a: x, b: y }) => <tr key={check.id}><th scope="row">{says(check, a.steps)}</th><td data-met={String(x)}>{truth(x)}</td><td data-met={String(y)}>{truth(y)}</td></tr>)}
        </tbody>
      </table></div>
    </section>
  );
}
