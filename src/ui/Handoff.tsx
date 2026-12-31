import { FileDiff, FileText, Paperclip, Plus, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Changed, FileDiff as Patch } from "../lib/contracts";
import type { HandoffSource } from "../lib/flow";
import { clock, count } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName, within } from "../lib/platform";
import { keptIn, mayKeep } from "../state/history";
import { agentOf } from "../state/plans";
import { settings } from "../state/settings";
import { focusPane, openDialog, paneTitle, type Pane, projectOf, toast, useWorkspace } from "../state/workspace";
import { type Block, terms } from "../term/term";
import { Button, Field, IconButton, Modal } from "./bits";
import { attachFiles } from "./files";

type Picker = "output" | "diff";
const close = () => openDialog(null);

const icons = { selection: FileText, output: Terminal, diff: FileDiff, note: FileText };
const terminalLabel = (pane: Pane) => {
  const project = projectOf(pane.projectId);
  const folder = project ? within(project.path, pane.cwd) : null;
  const place = project ? [project.name, folder].filter(Boolean).join("/") : baseName(pane.cwd);
  return `${paneTitle(pane, terms.get(pane.id)?.snapshot().title ?? "")} · ${place}`;
};

const kindName = (kind: HandoffSource["kind"]) => ({
  selection: t("Selección", "Selection"), output: t("Salida de terminal", "Terminal output"),
  diff: t("Diff de Git", "Git diff"), note: t("Nota", "Note"),
})[kind];

export function captureSelection(text: string, pane: string | null): HandoffSource | undefined {
  if (!text.trim()) return;
  const from = pane ? useWorkspace.getState().panes[pane] : undefined;
  return {
    id: crypto.randomUUID(), kind: "selection", title: t("Selección de la terminal", "Terminal selection"),
    origin: from ? paneTitle(from, "") : "", text: text.slice(0, 50_000),
  };
}

export function captureBlock(pane: string, block: Block): HandoffSource | undefined {
  const term = terms.get(pane);
  const from = useWorkspace.getState().panes[pane];
  if (!term || !from) return;
  const exit = block.exit === null ? "" : ` · ${t("Código", "Exit code")} ${block.exit}`;
  const output = term.textOf(block, 2001);
  const partial = block.output.isDisposed || output.length > 50_000 || output.split("\n", 2001).length > 2000;
  return {
    id: `output:${pane}:${block.id}`, kind: "output", title: block.command,
    origin: `${paneTitle(from, "")} · ${block.cwd} · ${clock(block.startedAt)}${exit}${partial ? ` · ${t("Salida parcial", "Partial output")}` : ""}`,
    text: output.slice(-50_000),
    unkept: !mayKeep(block.raw, settings().historyExclude) || !!from.remote,
  };
}

export function captureDiff(root: string, file: Changed, diff: Patch, revision = ""): HandoffSource {
  return {
    id: `diff:${JSON.stringify([root, file.path, revision])}`, kind: "diff", title: file.path, origin: root,
    text: `--- ${file.from ?? file.path}\n+++ ${file.path}\n${diff.hunks.map((hunk) =>
      `@@ -${hunk.oldStart} +${hunk.newStart} @@\n${hunk.lines.join("\n")}`).join("\n")}`.slice(0, 50_000),
  };
}

export function Handoff({ pane, source }: { pane: string | null; source?: HandoffSource }) {
  const panes = useWorkspace((s) => s.panes);
  const from = pane ? panes[pane] : undefined;
  const project = useWorkspace((s) => projectOf(from?.projectId, s));
  const local = Object.values(panes).filter((one) => !one.job && !one.remote);
  const receivers = local.filter((one) => one.id !== pane && agentOf(one) && terms.get(one.id)?.snapshot().phase === "running");
  const origins = local.filter((one) => !from || one.projectId === from.projectId);
  const [target, setTarget] = useState(receivers.find((one) => one.projectId === from?.projectId)?.id ?? receivers[0]?.id ?? "");
  const [goal, setGoal] = useState(() => pane ? useWorkspace.getState().statuses[pane]?.task ?? panes[pane]?.task ?? "" : "");
  const [pending, setPending] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sources, setSources] = useState(source ? [source] : []);
  const [selected, setSelected] = useState(source?.id ?? "");
  const [picker, setPicker] = useState<Picker | null>(null);
  const [origin, setOrigin] = useState(origins.find((one) => one.id === pane)?.id ?? origins[0]?.id ?? "");
  const [problem, setProblem] = useState("");
  const receiver = receivers.find((one) => one.id === target);
  const current = sources.find((one) => one.id === selected);
  const included = sources.filter((one) => one.kind === "output" || one.text.trim());
  const ready = !!(goal.trim() || pending.trim() || included.length || files.length);
  const root = from?.remote ? null : project?.path ?? null;

  const include = (next: HandoffSource) => {
    setSources((all) => all.some((one) => one.id === next.id) ? all : [...all, next]);
    setSelected(next.id);
    setPicker(null);
  };
  const remove = (id: string) => {
    const remaining = sources.filter((one) => one.id !== id);
    setSources(remaining);
    if (selected === id) setSelected(remaining[0]?.id ?? "");
  };
  const packet = () => ({
    version: 2, objective: goal.trim(), pending: pending.trim(),
    sources: included.map(({ unkept: _own, ...one }) => one),
    attachments: files.map((file) => ({ name: file.name, type: file.type, bytes: file.size })),
  });
  const prepare = () => {
    if (!receiver || !ready) return;
    const term = terms.get(receiver.id);
    const workspace = useWorkspace.getState();
    const status = workspace.statuses[receiver.id]?.state;
    const content = packet();
    const written = (all: HandoffSource[]) => [
      content.objective && `## ${t("Objetivo", "Objective")}\n${content.objective}`,
      ...all.map((one) => `## ${one.title}\n${one.origin ? `${t("Origen", "Source")} · ${one.origin}\n\n` : ""}${one.text.trim()}`),
      content.pending && `## ${t("Pendiente", "Pending")}\n${content.pending}`,
    ].filter(Boolean).join("\n\n");
    const text = written(included);
    if (!term || term.snapshot().phase !== "running" || status === "working" || status === "waiting" || workspace.observed[receiver.id] != null || (text && !term.draft(text + " "))) {
      setProblem(t("El agente aún no puede recibir el borrador. Espera a que esté listo o copia el paquete.", "The agent cannot take the draft yet. Wait until it is ready or copy the package."));
      return;
    }
    const kept = keptIn(from ?? receiver);
    if (kept) {
      const body = [
        written(included.filter((one) => !one.unkept)),
        included.some((one) => one.unkept) && t("(Hubo fuentes que no se guardan.)", "(Some sources are not kept.)"),
        files.length > 0 && `## ${t("Adjuntos", "Attachments")}\n${files.map((file) => `- ${file.name}`).join("\n")}`,
      ].filter(Boolean).join("\n\n");
      const title = content.objective.split("\n")[0].slice(0, 200) || count(included.length, t("fuente", "source"));
      void ipc.handoffAdd(kept.id, { at: Date.now(), title, target: terminalLabel(receiver), body: body.slice(0, 200_000) }, settings().historyDays).catch(() => {});
    }
    close();
    focusPane(receiver.id);
    if (files.length) void attachFiles(receiver, files, "handoff").catch((error) => toast(errorText(error)));
  };

  return (
    <Modal title="Flow Handoff" className="flow-handoff" onClose={close} footer={<>
      <small className="flow-footer-note">{t("El mensaje queda como borrador.", "The message stays as a draft.")}</small>
      <Button disabled={!ready} onClick={() => void navigator.clipboard.writeText(JSON.stringify(packet(), null, 2)).then(
        () => toast(t("Paquete copiado.", "Package copied.")), (error) => setProblem(errorText(error)),
      )}>{t("Copiar paquete", "Copy package")}</Button>
      <Button kind="main" disabled={!receiver || !ready} onClick={prepare}>{t("Preparar mensaje", "Prepare message")}</Button>
    </>}>
      <div className="handoff-grid">
        <aside className="handoff-sources" aria-label={t("Fuentes del paquete", "Package sources")}>
          <div className="flow-section-head"><h3>{t("Fuentes", "Sources")}</h3><small>{sources.length}</small></div>
          <div className="handoff-add">
            <Button kind={picker === "output" ? "main" : "plain"} disabled={!origins.length} onClick={() => setPicker("output")}><Terminal size={15} /> {t("Añadir salida", "Add output")}</Button>
            <Button kind={picker === "diff" ? "main" : "plain"} disabled={!root} onClick={() => setPicker("diff")}><FileDiff size={15} /> {t("Añadir diff", "Add diff")}</Button>
            <Button onClick={() => include({ id: crypto.randomUUID(), kind: "note", title: t("Nota", "Note"), origin: "", text: "" })}><Plus size={15} /> {t("Añadir nota", "Add note")}</Button>
          </div>
          {sources.length > 0 && <ul className="handoff-list">{sources.map((one) => {
            const Icon = icons[one.kind];
            return <li key={one.id} data-selected={selected === one.id && !picker}>
              <button type="button" className="handoff-source" aria-pressed={selected === one.id && !picker} onClick={() => { setSelected(one.id); setPicker(null); }}>
                <span className="flow-glyph"><Icon size={16} /></span>
                <span><strong>{one.title || kindName(one.kind)}</strong><small>{kindName(one.kind)}</small></span>
              </button>
              <IconButton label={t(`Quitar ${one.title}`, `Remove ${one.title}`)} onClick={() => remove(one.id)}><X size={13} /></IconButton>
            </li>;
          })}</ul>}
          <label className="handoff-attach">
            <Paperclip size={15} /> <span>{t("Adjuntar archivos", "Attach files")}</span>
            <input aria-label={t("Adjuntar archivos", "Attach files")} type="file" multiple onChange={(e) => {
              const added = Array.from(e.currentTarget.files ?? []);
              setFiles((all) => [...all, ...added]);
              e.currentTarget.value = "";
            }} />
          </label>
          {files.length > 0 && <ul className="handoff-files">{files.map((file, index) => <li key={index}>
            <span title={file.name}>{file.name}</span>
            <IconButton label={t(`Quitar ${file.name}`, `Remove ${file.name}`)} onClick={() => setFiles((all) => all.filter((_, at) => at !== index))}><X size={13} /></IconButton>
          </li>)}</ul>}
        </aside>
        <section className="handoff-detail">
          <Field label={t("Agente de destino", "Destination agent")}>{(id) => (
            <select id={id} value={receiver?.id ?? ""} onChange={(e) => { setTarget(e.target.value); setProblem(""); }}>
              <option value="">{t("Elige un agente abierto", "Choose an open agent")}</option>
              {receivers.map((one) => <option key={one.id} value={one.id}>{terminalLabel(one)}</option>)}
            </select>
          )}</Field>
          <Field label={t("Objetivo", "Objective")}>{(id) => <input id={id} value={goal} onChange={(e) => setGoal(e.target.value)} />}</Field>
          {picker === "output" && <section className="handoff-work">
            <Field label={t("Terminal de origen", "Source terminal")}>{(id) => <select id={id} value={origin} onChange={(e) => setOrigin(e.target.value)}>
              {origins.map((one) => <option key={one.id} value={one.id}>{terminalLabel(one)}</option>)}
            </select>}</Field>
            <OutputPicker pane={origin} sources={sources} onPick={include} />
          </section>}
          {picker === "diff" && root && <DiffPicker key={root} root={root} sources={sources} onPick={include} />}
          {!picker && current && <section className="handoff-work">
            <div className="flow-section-head"><h3>{kindName(current.kind)}</h3>{current.origin && <small title={current.origin}>{current.kind === "diff" ? baseName(current.origin) : current.origin}</small>}</div>
            <Field label={t("Nombre de la fuente", "Source name")}>{(id) => <input id={id} value={current.title} onChange={(e) => {
              const title = e.target.value;
              setSources((all) => all.map((one) => one.id === current.id ? { ...one, title } : one));
            }} />}</Field>
            <Field label={t("Contenido de la fuente", "Source content")}>{(id) => <textarea id={id} rows={7} spellCheck={current.kind === "note"} value={current.text} onChange={(e) => {
              const text = e.target.value;
              setSources((all) => all.map((one) => one.id === current.id ? { ...one, text } : one));
            }} />}</Field>
          </section>}
          {!picker && !current && <p className="flow-empty">{t("Añade las salidas, diffs o notas que quieras incluir.", "Add the outputs, diffs or notes you want to include.")}</p>}
          <Field label={t("Trabajo pendiente", "Pending work")}>{(id) => <textarea id={id} rows={2} value={pending} onChange={(e) => setPending(e.target.value)} />}</Field>
          {problem && <p className="flow-problem" role="alert">{problem}</p>}
        </section>
      </div>
    </Modal>
  );
}

function OutputPicker({ pane, sources, onPick }: { pane: string; sources: HandoffSource[]; onPick: (source: HandoffSource) => void }) {
  const blocks = terms.get(pane)?.snapshot().blocks.filter((block) => block.endedAt !== null).slice(-30).reverse() ?? [];
  return blocks.length ? <ul className="flow-picker">{blocks.map((block) => {
    const included = sources.some((one) => one.id === `output:${pane}:${block.id}`);
    return <li key={block.id}>
      <span><code>{block.command}</code><small>{clock(block.startedAt)}{block.exit !== null && ` · ${t("Código", "Exit code")} ${block.exit}`}</small></span>
      <Button disabled={included} onClick={() => { const entry = captureBlock(pane, block); if (entry) onPick(entry); }}>
        {included ? t("Incluida", "Included") : t("Añadir", "Add")}
      </Button>
    </li>;
  })}</ul> : <p className="flow-empty">{t("Esta terminal todavía no tiene bloques terminados.", "This terminal has no completed blocks yet.")}</p>;
}

function DiffPicker({ root, sources, onPick }: { root: string; sources: HandoffSource[]; onPick: (source: HandoffSource) => void }) {
  const [files, setFiles] = useState<Awaited<ReturnType<typeof ipc.gitStatus>>>();
  const [problem, setProblem] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let current = true;
    void ipc.gitStatus(root).then((result) => { if (current) setFiles(result); }, (error) => { if (current) setProblem(errorText(error)); });
    return () => { current = false; mounted.current = false; };
  }, [root]);
  const add = async (file: Changed, repository: string) => {
    setLoading(file.path);
    setProblem("");
    try {
      const diff = await ipc.gitDiff(repository, file.path, file.from);
      if (!mounted.current) return;
      if (diff.binary || diff.tooBig || !diff.hunks.length) {
        setProblem(t("Este archivo no tiene un diff de texto disponible.", "This file has no text diff available."));
      } else onPick(captureDiff(repository, file, diff));
    } catch (error) {
      if (mounted.current) setProblem(errorText(error));
    } finally {
      if (mounted.current) setLoading("");
    }
  };
  return <section className="handoff-work">
    <Field label={t("Filtrar cambios", "Filter changes")}>{(id) => <input id={id} type="search" value={search} onChange={(e) => setSearch(e.target.value)} />}</Field>
    {files?.[1].length ? <ul className="flow-picker">{files[1].filter((file) => file.path.toLowerCase().includes(search.toLowerCase())).map((file) => {
      const repository = files[0].root;
      const included = sources.some((one) => one.id === `diff:${JSON.stringify([repository, file.path, ""])}`);
      return <li key={file.path}><span><code>{file.path}</code></span><Button disabled={included || !!loading} onClick={() => void add(file, repository)}>
        {included ? t("Incluido", "Included") : loading === file.path ? t("Leyendo…", "Reading…") : t("Añadir", "Add")}
      </Button></li>;
    })}</ul> : !problem && <p role="status" className="flow-empty">{files === undefined ? t("Leyendo cambios…", "Reading changes…") : t("No hay cambios de Git disponibles.", "No Git changes are available.")}</p>}
    {problem && <p className="flow-problem" role="alert">{problem}</p>}
  </section>;
}
