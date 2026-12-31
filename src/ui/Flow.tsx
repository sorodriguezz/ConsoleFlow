import { Activity, CircleDot, Code2, Globe2, Pin as PinIcon, Plus, Terminal, X } from "lucide-react";
import { useState } from "react";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import type { Trigger } from "../lib/flow";
import { addPin, addWatch, flowProject, removePin, removeWatch, useFlow, useFlowRules } from "../state/flow";
import { openDialog, projectOf, useWorkspace } from "../state/workspace";
import { Button, Field, IconButton, Modal } from "./bits";

const close = () => openDialog(null);

const types = { text: Terminal, regex: Code2, exit: CircleDot, http: Globe2, pin: PinIcon };

const typeName = (kind: Trigger | "pin") => ({
  text: t("Texto de la terminal", "Terminal text"), regex: t("Expresión regular", "Regular expression"),
  exit: t("Código de salida", "Exit code"), http: t("HTTP local", "Local HTTP"), pin: t("Valor fijo", "Static pin"),
})[kind];

export function Pins({ pane }: { pane: string }) {
  const { pins, watches } = useFlowRules(pane);
  const readings = useFlow((s) => s.readings);
  if (!watches.length && !pins.length) return null;
  const show = () => openDialog({ type: "watch", pane });
  return (
    <div className="flow-pins" aria-label={t("Monitores e información fijada", "Monitors and pinned information")}>
      <IconButton label="Flow Watch" onClick={show}><Activity size={14} /></IconButton>
      {pins.map((pin) => <button type="button" key={pin.id} onClick={show} title={pin.value}>
        <PinIcon size={12} /><strong>{pin.name}</strong><code>{pin.value}</code>
      </button>)}
      {watches.filter((watch) => watch.pin || watch.trigger === "http").map((watch) => {
        const reading = readings[watch.id];
        return <button type="button" key={watch.id} data-health={reading?.healthy} onClick={show} title={reading?.value}>
          <i aria-hidden="true" /><strong>{watch.name}</strong><code>{reading?.value ?? t("Esperando", "Waiting")}</code>
        </button>;
      })}
    </div>
  );
}

export function WatchPanel({ pane, selection = "" }: { pane: string; selection?: string }) {
  const { watches, pins } = useFlowRules(pane);
  const project = useWorkspace((s) => projectOf(flowProject(s.panes[pane]) ?? undefined, s));
  const scope = useWorkspace((s) => flowProject(s.panes[pane]));
  const readings = useFlow((s) => s.readings);
  const [kind, setKind] = useState<Trigger | "pin">(selection ? "pin" : "text");
  const [name, setName] = useState("");
  const [value, setValue] = useState(selection);
  const [notify, setNotify] = useState(true);
  const [pin, setPin] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const add = async () => {
    setProblem("");
    setSaving(true);
    try {
      const match = value.trim();
      if (kind === "exit" && (!/^\d+$/.test(match) || Number(match) > 0xffffffff)) {
        throw t("Introduce un código de salida válido.", "Enter a valid exit code.");
      }
      if (kind === "text" || kind === "regex") await ipc.flowMatch([{ pattern: match, regex: kind === "regex" }], "");
      const health = kind === "http" ? await ipc.flowProbe(match) : undefined;
      const current = useWorkspace.getState().panes[pane];
      if (!current || flowProject(current) !== scope) {
        throw t("La terminal cambió de proyecto. Revisa el alcance antes de guardar.", "The terminal moved to another project. Review the scope before saving.");
      }
      const id = crypto.randomUUID();
      if (kind === "pin") addPin(pane, scope, { id, name: name.trim(), value: match });
      else addWatch(pane, scope, { id, name: name.trim(), match, trigger: kind, notify, pin }, health);
      setName("");
      setValue("");
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSaving(false);
    }
  };
  const noActions = kind !== "pin" && kind !== "http" && !notify && !pin;
  return (
    <Modal title={selection ? "Flow Pins" : "Flow Watch"} className="flow-watch" onClose={close} footer={<>
      <small title={project?.path} className="flow-footer-note">{project
        ? t(`Proyecto · ${project.name}`, `Project · ${project.name}`)
        : t("Solo en esta sesión", "This session only")}</small>
      <Button kind="main" disabled={saving || !name.trim() || !value.trim() || noActions || (kind !== "pin" && watches.length >= 32)} onClick={() => void add()}><Plus size={15} />{t("Añadir", "Add")}</Button>
    </>}>
      <div className="watch-grid">
        <section className="watch-library" aria-label={t("Monitores y pines", "Monitors and pins")}>
          <div className="flow-section-head"><h3>{t("Monitores y pines", "Monitors and pins")}</h3><small>{watches.length + pins.length}</small></div>
          {!watches.length && !pins.length && <p className="flow-empty">{t("Aún no hay monitores ni pines.", "No monitors or pins yet.")}</p>}
          <ul className="watch-cards">
            {pins.map((one) => <li key={one.id}>
              <span className="flow-glyph"><PinIcon size={16} /></span>
              <div><strong>{one.name}</strong><code title={one.value}>{one.value}</code></div>
              <IconButton label={t(`Quitar ${one.name}`, `Remove ${one.name}`)} onClick={() => removePin(pane, one.id)}><X size={14} /></IconButton>
            </li>)}
            {watches.map((one) => {
              const Icon = types[one.trigger];
              const reading = readings[one.id];
              return <li key={one.id}>
                <span className="flow-glyph"><Icon size={16} /></span>
                <div><strong>{one.name}</strong><code title={one.match}>{one.match}</code>
                  <small className="watch-status" data-health={reading?.healthy}>{reading?.value ?? t("Esperando", "Waiting")}</small>
                </div>
                <IconButton label={t(`Quitar ${one.name}`, `Remove ${one.name}`)} onClick={() => removeWatch(pane, one.id)}><X size={14} /></IconButton>
              </li>;
            })}
          </ul>
        </section>
        <section className="watch-config" aria-label={t("Añadir monitor o pin", "Add a monitor or pin")}>
          <div className="flow-section-head"><h3>{kind === "pin" ? t("Nuevo pin", "New pin") : t("Nuevo monitor", "New monitor")}</h3></div>
          <Field label={t("Tipo", "Type")}>{(id) => <select id={id} value={kind} onChange={(e) => {
            const chosen = e.target.value as Trigger | "pin";
            setKind(chosen);
            setValue(chosen === "pin" ? selection : "");
            setProblem("");
          }}>
            {(["text", "regex", "exit", "http", "pin"] as const).map((one) => <option key={one} value={one}>{typeName(one)}</option>)}
          </select>}</Field>
          <Field label={t("Nombre", "Name")}>{(id) => <input id={id} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={kind === "http" ? t("Dirección local", "Local address") : t("Valor", "Value")}
            note={kind === "regex" ? t("El primer grupo de captura se usa como valor del pin.", "The first capture group supplies the pin value.") : undefined}>
            {(id) => kind === "pin" ? <textarea id={id} rows={3} maxLength={2048} value={value} onChange={(e) => setValue(e.target.value)} />
              : <input id={id} maxLength={kind === "http" ? 2048 : 256} value={value} onChange={(e) => setValue(e.target.value)} />}
          </Field>
          {kind !== "pin" && <div className="flow-options">
            <label><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {t("Crear aviso", "Create notice")}</label>
            {kind !== "http" && <label><input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> {t("Fijar valor", "Pin value")}</label>}
          </div>}
          {problem && <p className="flow-problem" role="alert">{problem}</p>}
        </section>
      </div>
    </Modal>
  );
}
