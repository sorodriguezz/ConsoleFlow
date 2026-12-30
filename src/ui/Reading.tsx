import { ChevronDown, ChevronUp, Copy, Regex, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { count } from "../lib/format";
import { leaving } from "../lib/motion";
import { useSettings } from "../state/settings";
import { copied, useWorkspace } from "../state/workspace";
import { ASKED, termOf } from "../term/term";
import { keyFor } from "./actions";
import { Button, IconButton } from "./bits";
import { openMenu } from "./Menu";
import { blockEntries, mark, outcome } from "./Panes";
import { useTerm } from "./TopBar";

/** What helps to go through a long output. */

/** The command that printed what is on screen, while its own line is further up. */
export function Above({ id }: { id: string }) {
  const { above, asked, scrolled } = useTerm(id);
  const sticky = useSettings((s) => s.settings.sticky);
  if (asked && sticky)
    return (
      <div ref={leaving("fade")} className="above asked-for" style={{ height: termOf(id).coverOf(ASKED) }}>
        <button type="button" title={`${asked.slice(0, 600)}\n\n${t("Clic: ir a este mensaje", "Click: go to this message")}`} onClick={() => (termOf(id).goToAsked(), termOf(id).focus())}>
          <i />
          <code>{asked}</code>
          {!scrolled && <small>{t("tu mensaje", "your message")}</small>}
        </button>
      </div>
    );
  if (!above || !sticky) return null;
  return (
    <div ref={leaving("fade")} className={`above ${mark(above)}`}>
      <button
        type="button"
        title={t("Ir al principio de su salida", "Go to the beginning of its output")}
        onClick={() => (termOf(id).goTo(above.id), termOf(id).focus())}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, blockEntries(id, above));
        }}
      >
        <i />
        <code>{above.command.split("\n")[0]}</code>
        <small>{outcome(above)}</small>
      </button>
    </div>
  );
}

/** To the command or message before and after, at the right of the one that is in sight. */
export function Hops({ id }: { id: string }) {
  const { hops, asked, above } = useTerm(id);
  const sticky = useSettings((s) => s.settings.sticky);
  if (!hops || !sticky) return null;
  const agent = termOf(id).talks;
  // The keys go back to the terminal, and with the pointer they never leave it.
  const go = (direction: -1 | 1) => (termOf(id).hop(direction), termOf(id).focus());
  return (
    // In what is over the terminal, or in its first row.
    <div ref={leaving("fade")} className="hops" role="group" aria-label={t("Ir a otro comando o mensaje", "Go to another command or message")} style={{ height: asked ? termOf(id).coverOf(ASKED) : above ? 28 : termOf(id).coverOf(1) + 2 }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <IconButton label={agent ? t("Mensaje anterior", "Previous message") : t("Comando anterior", "Previous command")} shortcut={keyFor("block.previous")} disabled={hops === "down"} onClick={() => go(-1)}>
        <ChevronUp size={14} />
      </IconButton>
      <IconButton label={agent ? t("Mensaje siguiente", "Next message") : t("Comando siguiente", "Next command")} shortcut={keyFor("block.next")} disabled={hops === "up"} onClick={() => go(1)}>
        <ChevronDown size={14} />
      </IconButton>
    </div>
  );
}

/** How to look for it, or why it cannot be. */
function pattern(text: string, regex: boolean): RegExp | string | null {
  if (!text) return null;
  try {
    // Capitals count only when there are some.
    return new RegExp(regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), text === text.toLowerCase() ? "gi" : "g");
  } catch {
    return t("Esa expresión no está bien escrita.", "That expression is not well written.");
  }
}
const MOST = 2000;

/** The lines of an output that have something, over the terminal, which stays as it was. */
export function Filter({ id, block }: { id: string; block: string | null }) {
  const { blocks } = useTerm(id);
  const one = blocks.find((other) => other.id === block) ?? null;
  const running = one !== null && one.endedAt === null;
  const [text, setText] = useState("");
  const [regex, setRegex] = useState(false);
  const [turned, setTurned] = useState(false);
  const [tick, setTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  // One that is still printing is looked at again.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => document.hidden || setTick((was) => was + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  // biome-ignore lint: with each turn the terminal has something else
  const lines = useMemo(() => termOf(id).rowsOf(one), [id, one, tick]);
  const wanted = pattern(text, regex);
  const found = useMemo(() => {
    const at = lines.map((line, i) => ({ ...line, number: i + 1 }));
    return wanted instanceof RegExp ? at.filter((line) => line.text.search(wanted) >= 0 !== turned) : at;
  }, [lines, wanted instanceof RegExp ? String(wanted) : wanted, turned]);
  const close = () => {
    useWorkspace.setState({ filtering: null });
    termOf(id).focus();
  };
  const go = (line: number) => {
    close();
    termOf(id).goToLine(line);
  };
  return (
    <div ref={leaving("fade")} className="folded filtered" role="region" aria-label={t("Filtrar la salida", "Filter the output")} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}>
      <header>
        <input
          ref={input}
          type="search"
          spellCheck={false}
          placeholder={one ? t(`Filtrar lo que imprimió «${short(one.command)}»`, `Filter what “${short(one.command)}” printed`) : t("Filtrar lo que hay en la terminal", "Filter what is in the terminal")}
          aria-label={t("Texto que buscar en las líneas", "Text to look for in the lines")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found[0]) go(found[0].line);
            else if (e.key === "ArrowDown") document.querySelector<HTMLElement>(".filtered .lines button")?.focus();
            else return;
            e.preventDefault();
          }}
        />
        <IconButton label={t("Expresión regular", "Regular expression")} active={regex} onClick={() => setRegex(!regex)}>
          <Regex size={14} />
        </IconButton>
        <label>
          <input type="checkbox" checked={turned} onChange={(e) => setTurned(e.target.checked)} /> {t("Las que no", "The ones without it")}
        </label>
        <small aria-live="polite">{typeof wanted === "string" ? "" : count(found.length, t("línea", "line"))}</small>
        <IconButton label={t("Copiar estas líneas", "Copy these lines")} onClick={() => void navigator.clipboard.writeText(found.map((line) => line.text).join("\n")).then(() => copied())}>
          <Copy size={14} />
        </IconButton>
        <IconButton label={t("Volver a la terminal", "Back to the terminal")} onClick={close}>
          <X size={14} />
        </IconButton>
      </header>
      <div
        className="lines"
        role="list"
        onKeyDown={(e) => {
          const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button.line")];
          (all[all.indexOf(e.target as HTMLElement) + by] ?? (by < 0 ? input.current : null))?.focus();
        }}
      >
        {typeof wanted === "string" && <p className="empty">{wanted}</p>}
        {typeof wanted !== "string" && found.length === 0 && <p className="empty">{lines.length === 0 ? t("Sin salida.", "No output.") : t("Ninguna línea lo tiene.", "No line has it.")}</p>}
        {typeof wanted !== "string" &&
          found.slice(-MOST).map((line) => (
            <button key={line.line} type="button" className="line" title={t("Verla en la terminal", "See it in the terminal")} onClick={() => go(line.line)}>
              <small>{line.number}</small>
              <code>{wanted && !turned ? marked(line.text, wanted) : line.text || " "}</code>
            </button>
          ))}
        {found.length > MOST && <p className="empty">{t(`Se ven las últimas ${MOST}. Copiar las lleva todas.`, `These are the last ${MOST}. Copying takes them all.`)}</p>}
      </div>
    </div>
  );
}
const short = (command: string) => (command.length > 40 ? `${command.slice(0, 40)}…` : command.split("\n")[0]);
function marked(text: string, wanted: RegExp): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const hit of text.matchAll(wanted)) {
    if (!hit[0] || out.length > 200) break;
    out.push(text.slice(at, hit.index), <mark key={hit.index}>{hit[0]}</mark>);
    at = hit.index + hit[0].length;
  }
  return [...out, text.slice(at)];
}

/** That what is typed here goes to the others too, and the way to stop it. */
export function Together({ onStop }: { onStop: () => void }) {
  return (
    <span className="together" role="status">
      {t("Se escribe en todas", "Typing in all")}
      <Button kind="quiet" onClick={onStop}>
        {t("Dejar", "Stop")}
      </Button>
    </span>
  );
}
