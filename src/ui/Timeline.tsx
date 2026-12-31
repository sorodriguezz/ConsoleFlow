import { ArrowRightLeft, Check, Download, Search, SquareTerminal, Terminal, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { TimelineEvent, TimelineKind } from "../lib/contracts";
import { clock, duration } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { shortPath } from "../lib/platform";
import { timelineMarkdown } from "../lib/timeline";
import { useSaved } from "../state/history";
import { useSettings } from "../state/settings";
import { focusPane, openDialog, projectOf, toast, useWorkspace } from "../state/workspace";
import { type Block, terms } from "../term/term";
import { Button, Modal, Segmented } from "./bits";

const close = () => openDialog(null);
const STEP = 200;
const EXPORTED = 2000;
const keyOf = (one: TimelineEvent) => `${one.kind}${one.id}`;
const day = (at: number) => new Date(at).toLocaleDateString(lang(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Its block, while it is still in a terminal of this project. */
function stillThere(project: string, one: TimelineEvent): { pane: string; block: Block } | null {
  if (one.kind !== "command") return null;
  const { panes } = useWorkspace.getState();
  for (const [pane, term] of terms) {
    if (panes[pane]?.projectId !== project || panes[pane]?.remote) continue;
    const block = term.snapshot().blocks.find((block) => block.startedAt === one.at && block.cwd === one.cwd);
    if (block && !block.start.isDisposed) return { pane, block };
  }
  return null;
}

function State({ one }: { one: TimelineEvent }) {
  if (one.kind === "handoff") return <ArrowRightLeft size={14} aria-label="Handoff" />;
  if (one.exitCode === null) return <SquareTerminal size={14} aria-label={t("Sin resultado", "No result")} />;
  return one.exitCode === 0 ? <Check size={14} data-health="true" aria-label={t("Terminó bien", "Succeeded")} /> : <X size={14} data-health="false" aria-label={t("Falló", "Failed")} />;
}

/** What one of them left, as text: nothing here runs or changes anything. */
function Evidence({ project, one, keepDays }: { project: string; one: TimelineEvent; keepDays: number }) {
  const [body, setBody] = useState<string | null | undefined>(undefined);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let old = false;
    ipc.timelineEvidence(project, one.kind, one.id, keepDays).then((text) => old || setBody(text), (error) => old || setProblem(errorText(error)));
    return () => {
      old = true;
    };
  }, [project, one, keepDays]);
  const there = stillThere(project, one);
  const facts = [
    [t("Cuándo", "When"), `${day(one.at)} · ${clock(one.at)}`],
    one.target !== null && [t("Para", "To"), one.target],
    one.exitCode !== null && [t("Código", "Exit code"), String(one.exitCode)],
    one.durationMs !== null && [t("Duración", "Duration"), duration(one.durationMs)],
    one.cwd !== null && [t("Carpeta", "Folder"), shortPath(one.cwd)],
  ].filter((fact): fact is string[] => !!fact);
  return (
    <section className="time-evidence" aria-label={t("Evidencia", "Evidence")}>
      <pre className="time-title">{one.title}</pre>
      <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {there && (
        <Button onClick={() => {
          close();
          focusPane(there.pane);
          terms.get(there.pane)?.goTo(there.block.id);
        }}><Terminal size={15} />{t("Ver en la terminal", "Show in the terminal")}</Button>
      )}
      {problem ? <p role="alert" className="flow-problem">{problem}</p>
        : body === null ? <p className="flow-empty">{t("No se guardó lo que imprimió, o ya se borró.", "What it printed was not kept, or it was already deleted.")}</p>
          : body === "" ? <p className="flow-empty">{t("No imprimió nada.", "It printed nothing.")}</p>
            : body !== undefined && <pre className="time-body" tabIndex={0}>{body}</pre>}
    </section>
  );
}

export function Timeline({ id }: { id: string }) {
  const project = useWorkspace((s) => projectOf(id, s));
  const { historyDays: keepDays, historyDefault, recall } = useSettings((s) => s.settings);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<TimelineKind>("all");
  const [limit, setLimit] = useState(STEP);
  const [found, setFound] = useState<TimelineEvent[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const saved = useSaved((s) => s.times);
  /** The commands that go to a recipe, while they are being chosen. */
  const [picked, setPicked] = useState<TimelineEvent[] | null>(null);
  const needle = useDeferredValue(query.trim());
  useEffect(() => {
    let old = false;
    ipc.timeline(id, { needle, kind, keepDays, limit: limit + 1, full: false }).then((all) => old || (setProblem(""), setFound(all)), (error) => old || setProblem(errorText(error)));
    return () => {
      old = true;
    };
  }, [id, needle, kind, keepDays, limit, saved]);
  const shown = useMemo(() => found?.slice(0, limit) ?? [], [found, limit]);
  const one = shown.find((event) => keyOf(event) === chosen) ?? shown[0];
  const keeps = project?.prefs.history ?? historyDefault;
  const take = async () => {
    setBusy(true);
    try {
      const all = await ipc.timeline(id, { needle, kind, keepDays, limit: EXPORTED + 1, full: true });
      const events = all.slice(0, EXPORTED);
      const more = all.length > EXPORTED ? ` ${t(`Solo los ${EXPORTED} más recientes.`, `Only the ${EXPORTED} most recent.`)}` : "";
      const text = timelineMarkdown(events, {
        title: `${project?.name ?? ""} · Flow Time Machine`,
        made: `${t("Exportado el", "Exported on")} ${day(Date.now())}. ${t(`${events.length} eventos.`, `${events.length} events.`)}${more}`,
        handoff: "Handoff", exit: t("Código", "Exit code"), took: t("Duración", "Duration"), folder: t("Carpeta", "Folder"), to: t("Para", "To"),
        unkept: t("No se guardó lo que imprimió.", "What it printed was not kept."),
      }, { day, time: clock, took: duration });
      const path = await ipc.saveText(`${(project?.name ?? "project").replace(/[^\p{L}\p{N}._-]+/gu, "-")}-timeline.md`, text);
      if (path) toast(t(`Guardado en ${shortPath(path)}.`, `Saved in ${shortPath(path)}.`));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  let last = "";
  return (
    <Modal title="Flow Time Machine" className="view flow-time" onClose={close} footer={<>
      <small className="apart">{t("Solo para mirar: nada se ejecuta otra vez.", "Only to look at: nothing runs again.")}</small>
      {picked ? <>
        <Button onClick={() => setPicked(null)}>{t("Dejarlo", "Never mind")}</Button>
        <Button kind="main" disabled={picked.length === 0} onClick={() => openDialog({ type: "recipes", project: id, draft: [...picked].sort((a, b) => a.at - b.at || a.id - b.id).map((one) => one.title) })}>{t(`Crear receta (${picked.length})`, `Make a recipe (${picked.length})`)}</Button>
      </> : <Button disabled={!shown.some((one) => one.kind === "command")} onClick={() => setPicked([])}>{t("Elegir para una receta", "Choose for a recipe")}</Button>}
      <Button disabled={busy || shown.length === 0} onClick={() => void take()}><Download size={15} />{t("Exportar a Markdown…", "Export to Markdown…")}</Button>
    </>}>
      <div className="lens-bar">
        <label className="lens-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" aria-label={t("Buscar en la línea temporal", "Search the timeline")} placeholder={t(`Buscar en ${project?.name ?? "el proyecto"}…`, `Search ${project?.name ?? "the project"}…`)} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Segmented label={t("Qué se ve", "What is shown")} value={kind} onChange={setKind} options={[
          { value: "all", text: t("Todo", "All") }, { value: "command", text: t("Comandos", "Commands") }, { value: "failed", text: t("Fallos", "Failures") }, { value: "handoff", text: "Handoff" },
        ]} />
      </div>
      {problem && <p role="alert" className="flow-problem">{problem}</p>}
      {!keeps && <p className="dim">{t("El historial está desactivado en este proyecto: no se añade nada. Actívalo en Ajustes › Historial.", "History is off in this project: nothing is added. Turn it on in Settings › History.")}</p>}
      {keeps && !recall && <p className="dim">{t("Lo que imprime cada comando no se guarda, porque recordar lo que mostraban las terminales está desactivado en Ajustes › General.", "What each command prints is not kept, because remembering what the terminals showed is off in Settings › General.")}</p>}
      <div className="time-grid">
        <div className="time-line">
          {shown.length > 0 && <ol>{shown.map((event) => {
            const now = day(event.at);
            const first = now !== last;
            last = now;
            return (
              <li key={keyOf(event)}>
                {first && <h3>{now}</h3>}
                <button type="button" aria-current={event === one} aria-pressed={picked && event.kind === "command" ? picked.some((other) => keyOf(other) === keyOf(event)) : undefined} onClick={() => {
                  setChosen(keyOf(event));
                  if (picked && event.kind === "command") setPicked((now) => now && (now.some((other) => keyOf(other) === keyOf(event)) ? now.filter((other) => keyOf(other) !== keyOf(event)) : [...now, event]));
                }}>
                  {picked && event.kind === "command" && <i className="time-pick" aria-hidden="true" />}
                  <State one={event} />
                  <code title={event.title}>{event.title}</code>
                  <small>{clock(event.at)}</small>
                </button>
              </li>
            );
          })}</ol>}
          {found && found.length === 0 && <p className="lens-empty">{needle || kind !== "all" ? t("Nada coincide.", "Nothing matches.") : t("Todavía no hay nada.", "Nothing yet.")}</p>}
          {found && found.length > limit && <Button kind="quiet" onClick={() => setLimit(limit + STEP)}>{t("Ver más", "Show more")}</Button>}
        </div>
        {one && <Evidence key={keyOf(one)} project={id} one={one} keepDays={keepDays} />}
      </div>
    </Modal>
  );
}
