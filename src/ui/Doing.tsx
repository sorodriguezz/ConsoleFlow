import { useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { stopwatch } from "../lib/format";
import { t } from "../lib/i18n";
import { useWorkspace, workingSince } from "../state/workspace";

/** What a tool is doing, as a person would say it. */
export function doingText([tool, target]: [string, string]): string {
  const what = target ? ` ${target}` : "";
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return t(`Escribe${what}`, `Writing${what}`);
  if (tool === "Read") return t(`Lee${what}`, `Reading${what}`);
  if (/^(Grep|Glob|LS|ToolSearch)$/.test(tool)) return t(`Busca${what}`, `Searching${what}`);
  if (/^Web/.test(tool)) return t(`Consulta${what}`, `Looking up${what}`);
  if (/^(Task|Agent)$/.test(tool)) return t(`Delega: ${target}`, `Delegating: ${target}`);
  return target || tool.replace(/^mcp__/, "").replace(/__/g, ": ");
}

const STATES = {
  completed: () => t("terminó", "finished"),
  ready: () => t("listo", "ready"),
  working: () => t("Trabajando", "Working"),
  waiting: () => t("te espera", "waiting for you"),
  failed: () => t("falló", "failed"),
  ended: () => t("terminó", "ended"),
};

/** What the agent of a terminal is at and for how long, in few words. What it was asked for is one press away: written
 *  here it left no room for its name. It hears of its agent by itself, for its terminal not to be drawn again each time. */
export function Doing({ id }: { id: string }) {
  const status = useWorkspace((s) => s.statuses[id]);
  const since = useWorkspace((s) => workingSince(s, id));
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const working = since !== null;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [working]);
  const task = status && status.state !== "ready" ? status.task : "";
  const open = at !== null && task !== "";
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !(e.target instanceof Element && (e.target.closest(".told") || button.current?.contains(e.target))) && setAt(null);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setAt(null);
    };
    const gone = () => setAt(null);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("resize", gone);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", gone);
    };
  }, [open]);
  if (!status && !working) return null;
  const state = working ? "working" : (status?.state ?? "ready");
  const says = working && status ? (status.doing ? doingText(status.doing) : t("Pensando", "Thinking")) : STATES[state]();
  const inside = (
    <>
      {working && <i className="at-work" aria-hidden="true" />}
      <span className="name">{says}</span>
      {working && <time>{stopwatch(Date.now() - since)}</time>}
    </>
  );
  if (!task) return <span className={`state ${state}`}>{inside}</span>;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`state ${state}`}
        aria-expanded={open}
        title={t("Ver lo que se le pidió", "See what it was asked for")}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const width = Math.min(460, window.innerWidth - 16);
          setAt((was) => (was ? null : { left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), top: box.bottom + 6, width }));
        }}
      >
        {inside}
      </button>
      {open &&
        createPortal(
          <div className="told" role="note" style={at}>
            <small>{t("Le pediste", "You asked for")}</small>
            <p>{task}</p>
          </div>,
          document.body,
        )}
    </>
  );
}
