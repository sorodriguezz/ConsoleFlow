import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Ellipsis, Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Answer } from "../lib/contracts";
import { clock, count, number } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { moves } from "../lib/motion";
import { agentName } from "../state/installed";
import { useWorkspace } from "../state/workspace";
import { termOf } from "../term/term";
import { IconButton, Segmented } from "../ui/bits";
import { openFile } from "../ui/files";
import { menuBelow } from "../ui/Menu";
import type { Doc, Section } from "./document";
import { type Extract, extract, type Group, groupName, quoted, type Taken, URGENT } from "./extract";
import { type Mode, type ReaderSettings, styleOf } from "./looks";
import { type Mark, marksOf, type Meaning, placesOf } from "./meaning";
import { paint } from "./paint";
import { says } from "./says";
import { answerEntries, copyAnswer } from "./Shell";
import { covering, docOf, failed, setMode, type Shown, step } from "./state";

const none: Mark[] = [];
const derived = new WeakMap<Doc, { marks: Mark[]; extract?: Extract }>();
/** Worked out once for each answer, however many times the way of reading it changes. */
function of(doc: Doc) {
  const has = derived.get(doc) ?? { marks: marksOf(doc) };
  derived.set(doc, has);
  return has;
}

/** The block at the top of the page and how far from it: with another width, the pixels would be of something else. */
type Top = { n: number; from: number };
/** Where each one was left: going to another tab and back is not beginning again. */
const left = new WeakMap<Answer, { at: number; top: Top | null }>();
const canPaint = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
/** Only the page moves: asking the element to come into view would also push the panes around it. */
function scrollTo(element: Element | null | undefined, block: "start" | "center", smooth = moves()) {
  const page = element?.closest(".reader-page");
  if (!element || !page) return;
  const [its, all] = [element.getBoundingClientRect(), page.getBoundingClientRect()];
  // One that is taller than the page begins at its top.
  const room = block === "start" ? 12 : Math.max(12, (all.height - its.height) / 2);
  page.scrollTo({ top: page.scrollTop + its.top - all.top - room, behavior: smooth ? "smooth" : "auto" });
}

export function Reader({ id, shown, answer, mode, s }: { id: string; shown: Shown; answer: Answer; mode: Exclude<Mode, "original">; s: ReaderSettings }) {
  const doc = docOf(answer);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(left.get(answer)?.at ?? 0);
  const [looking, setLooking] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const room = useRoom(id);
  const name = shown.agent ? agentName(shown.agent) : "";
  const close = () => {
    setMode(id, "original");
    termOf(id).focus();
  };
  useEffect(() => void left.set(answer, { top: left.get(answer)?.top ?? null, at }), [answer, at]);
  const show = (block: number, as: Mode = mode) => {
    if (as !== mode) setMode(id, as);
    setAt(block);
    // After a change of mode the page is another one.
    let tries = 0;
    const go = () => {
      const element = page.current?.querySelector<HTMLElement>(`[data-n="${block}"]`);
      if (!element) return tries++ < 60 && void requestAnimationFrame(go);
      unfold(element);
      scrollTo(element, as === "focus" ? "center" : "start");
      if (as === "smart") element.animate?.([{ backgroundColor: "var(--accent-soft)" }, {}], { duration: moves() ? 1200 : 0 });
    };
    requestAnimationFrame(go);
  };
  useEffect(() => {
    const find = () => box.current?.contains(document.activeElement) && setLooking(true);
    window.addEventListener("cf:find-in-answer", find);
    return () => window.removeEventListener("cf:find-in-answer", find);
  }, []);
  const keys = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === "Escape") {
      e.preventDefault();
      if (looking) return (setLooking(false), page.current?.focus());
      return mode === "focus" ? show(at, "smart") : close();
    }
    if (typing || e.metaKey || e.ctrlKey) return;
    if (e.key === "/") return (e.preventDefault(), setLooking(true));
    if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp") && mode !== "quick") {
      e.preventDefault();
      heading(e.key === "ArrowDown" ? 1 : -1);
    }
  };
  /** Which block is at the top of what is seen; in the guided one, the one that is being read. */
  const here = () => {
    if (mode === "focus" || !page.current) return at;
    const top = page.current.getBoundingClientRect().top + 24;
    const all = [...page.current.querySelectorAll<HTMLElement>("[data-n]")];
    return Number(all.findLast((one) => one.offsetParent !== null && one.getBoundingClientRect().top <= top)?.dataset.n ?? 0);
  };
  const heading = (by: 1 | -1) => {
    const now = here();
    const next = by > 0 ? doc.sections.find((one) => one.at > now) : doc.sections.findLast((one) => one.at < now);
    if (next) show(next.at);
  };
  const long = doc.words >= 120;
  const reading = mode !== "quick";
  return (
    <div
      ref={box}
      className="reader"
      data-mode={mode}
      data-colors={s.colors}
      data-ruler={s.ruler && mode === "focus" ? "" : undefined}
      style={{ ...styleOf(s), bottom: room ?? 0 }}
      role="region"
      aria-label={shown.picked ? t("Selección de la terminal", "Selection of the terminal") : t(`Respuesta final de ${name}`, `Final answer of ${name}`)}
      onKeyDown={keys}
    >
      <header className="reader-bar">
        {shown.picked ? (
          <small className="reader-who">{t("Selección de la terminal", "Selection of the terminal")}</small>
        ) : (
          <small className="reader-who" title={new Date(answer.at).toLocaleString(lang())}>
            <span>{shown.at === shown.all.length - 1 ? t("Respuesta final", "Final answer") : t("Respuesta anterior", "Earlier answer")}</span>
            <time>{clock(answer.at)}</time>
          </small>
        )}
        {!shown.picked && shown.all.length > 1 && (
          <span className="reader-step">
            <IconButton label={t("Respuesta anterior", "Earlier answer")} disabled={shown.at === 0} onClick={() => step(id, -1)}>
              <ChevronLeft size={14} />
            </IconButton>
            <IconButton label={t("Respuesta siguiente", "Later answer")} disabled={shown.at === shown.all.length - 1} onClick={() => step(id, 1)}>
              <ChevronRight size={14} />
            </IconButton>
          </span>
        )}
        <span className="spacer" />
        <Segmented
          label={t("Modo de lectura", "Way of reading")}
          value={mode}
          options={[
            { value: "smart", text: t("Mejorada", "Enhanced") },
            { value: "focus", text: t("Guiada", "Guided") },
            { value: "quick", text: t("Resumen", "Summary") },
          ]}
          onChange={(next) => (next === "focus" ? show(here(), "focus") : setMode(id, next))}
        />
        {reading && (
          <IconButton label={t("Buscar en la respuesta", "Find in the answer")} shortcut="/" active={looking} onClick={() => setLooking(!looking)}>
            <Search size={14} />
          </IconButton>
        )}
        <button type="button" className="icon" aria-haspopup="menu" aria-label={t("Más", "More")} title={t("Copiar, qué hacer al terminar y preferencias", "Copy, what to do on finishing, and preferences")} onClick={(e) => void menuBelow(e.currentTarget, answerEntries(id, mode))}>
          <Ellipsis size={14} />
        </button>
      </header>
      {reading && looking && <Finder key={`find ${answer.id}`} page={page} onClose={() => (setLooking(false), page.current?.focus())} />}
      {reading && s.index && long && <Index doc={doc} page={page} mode={mode} at={at} onGo={show} onStep={heading} />}
      {mode === "quick" ? (
        <Quick doc={doc} name={name} page={page} onOpen={(block) => show(block, "smart")} />
      ) : (
        <Page key={`page ${answer.id}`} id={id} answer={answer} doc={doc} s={s} page={page} guided={mode === "focus"} at={at} onAt={setAt} />
      )}
    </div>
  );
}

/** How much of the bottom belongs to the message that is being written there. Looked at again when the terminal draws. */
function useRoom(id: string): number | null {
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const term = termOf(id);
    let frame = 0;
    const look = () => {
      frame = 0;
      const body = document.querySelector(`[data-pane="${id}"] .pane-body`);
      const slot = body?.querySelector(".term-slot");
      const top = term.askTop();
      const next = !body || !slot || top === null ? null : Math.max(0, Math.round(body.getBoundingClientRect().bottom - slot.getBoundingClientRect().top - top));
      if (next === null) covering.add(id);
      else covering.delete(id);
      setRoom(next);
    };
    look();
    const later = () => {
      frame ||= requestAnimationFrame(look);
    };
    const drawn = term.xterm.onRender(later);
    return () => {
      drawn.dispose();
      cancelAnimationFrame(frame);
      covering.delete(id);
    };
  }, [id]);
  return room;
}

// --- The answer, with its own words -------------------------------------------------------------------

/** The elements of a section: what goes after its title, until the next one as important. */
function under(page: HTMLElement, section: Section): HTMLElement[] {
  const title = page.querySelector(`:scope > [data-n="${section.at}"]`);
  const out: HTMLElement[] = [];
  for (let next = title?.nextElementSibling as HTMLElement | null; next; next = next.nextElementSibling as HTMLElement | null) {
    if (Number(next.dataset.n ?? next.querySelector<HTMLElement>("[data-n]")?.dataset.n ?? -1) >= section.end) break;
    out.push(next);
  }
  return out;
}
/** Opens whatever is folded over an element. */
function unfold(element: HTMLElement) {
  for (let one = element.closest<HTMLElement>(".reader-text > *"); one?.hidden; ) {
    let title = one.previousElementSibling as HTMLElement | null;
    while (title && !(title.dataset.folded === "true" && !title.hidden)) title = title.previousElementSibling as HTMLElement | null;
    if (!title) return;
    title.querySelector<HTMLElement>(".reader-fold")?.click();
  }
}

function Page({ id, answer, doc, s, page, guided, at, onAt }: { id: string; answer: Answer; doc: Doc; s: ReaderSettings; page: React.RefObject<HTMLDivElement | null>; guided: boolean; at: number; onAt: (at: number) => void }) {
  const text = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLElement>(null);
  const { marks, fold } = s;
  /** What has been painted until now. The first blocks are there at once; the rest, without holding anything up. */
  const [ready, setReady] = useState(0);

  useLayoutEffect(() => {
    const box = text.current;
    if (!box) return;
    let alive = true;
    let part = 0;
    let block = 0;
    const all = marks ? of(doc).marks : none;
    const byPart = new Map<number, number>();
    for (const one of doc.blocks) byPart.set(one.part, (byPart.get(one.part) ?? 0) + 1);
    box.replaceChildren();
    const more = () => {
      if (!alive) return;
      const start = performance.now();
      try {
        while (part < doc.parts.length && performance.now() - start < 10) {
          const mine = byPart.get(part) ?? 0;
          const piece = paint(doc.parts[part], block, doc.blocks, all.filter((one) => one.block >= block && one.block < block + mine));
          for (const one of piece.querySelectorAll<HTMLElement>("[data-is]")) one.dataset.says = says(one.dataset.is as Meaning);
          if (fold) for (const one of piece.querySelectorAll<HTMLElement>("[data-n]")) addFold(box, one, doc);
          for (const code of piece.querySelectorAll<HTMLElement>("code[data-lang]")) void import("../ui/code").then(({ paintCode }) => paintCode(code, code.dataset.lang ?? "")).catch(() => {});
          box.append(piece);
          block += mine;
          part++;
        }
      } catch {
        return failed(id);
      }
      setReady(block);
      if (part < doc.parts.length) setTimeout(more);
    };
    more();
    return () => {
      alive = false;
    };
  }, [doc, marks, fold, id]);

  // The one that is being read.
  useLayoutEffect(() => {
    for (const one of text.current?.querySelectorAll(".here") ?? []) one.classList.remove("here");
    if (guided) text.current?.querySelector(`[data-n="${at}"]`)?.classList.add("here");
  }, [guided, at, ready]);
  useEffect(() => {
    const box = text.current;
    if (!guided || !box) return;
    // Nothing is folded there: it goes through all of it.
    for (const one of box.querySelectorAll<HTMLElement>('[data-folded="true"] .reader-fold')) one.click();
  }, [guided, ready]);

  // What was being read goes on in its place: after another tab, or with another width.
  const top = useRef<Top | null>(left.get(answer)?.top ?? null);
  const back = useRef(top.current !== null);
  const place = () => {
    const box = page.current;
    const here = text.current?.querySelector(".here");
    if (here) return scrollTo(here, "center", false);
    const block = top.current && text.current?.querySelector(`[data-n="${top.current.n}"]`);
    if (box && block && top.current) box.scrollTop += block.getBoundingClientRect().top - box.getBoundingClientRect().top - top.current.from;
  };
  useLayoutEffect(() => {
    // It has to be painted first.
    if (!back.current || (ready < doc.blocks.length && ready <= Math.max(at, top.current?.n ?? 0))) return;
    back.current = false;
    place();
  }, [ready]);
  useEffect(() => {
    const box = page.current;
    if (!box) return;
    let width = box.clientWidth;
    const watch = new ResizeObserver(() => {
      if (box.clientWidth === 0 || box.clientWidth === width) return;
      width = box.clientWidth;
      if (box.scrollTop > 0) place();
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, [page]);
  const scrolled = () => {
    const box = page.current?.getBoundingClientRect();
    if (!box || back.current) return;
    // There may be nothing at one height, between two of them.
    const block = [16, 40, 64].map((down) => document.elementFromPoint(box.left + box.width / 2, box.top + down)?.closest<HTMLElement>("[data-n]")).find(Boolean);
    if (page.current?.scrollTop === 0) top.current = null;
    else if (block && text.current?.contains(block)) top.current = { n: Number(block.dataset.n), from: block.getBoundingClientRect().top - box.top };
    left.set(answer, { at: left.get(answer)?.at ?? 0, top: top.current });
  };

  const rule = (y: number) => {
    if (!band.current || !page.current) return;
    band.current.style.top = `${y - page.current.getBoundingClientRect().top + page.current.scrollTop}px`;
  };
  useEffect(() => {
    const block = guided && s.ruler && text.current?.querySelector(`[data-n="${at}"]`);
    if (block) rule(block.getBoundingClientRect().top);
  });
  const go = (to: number) => {
    const next = Math.max(0, Math.min(doc.blocks.length - 1, to));
    onAt(next);
    scrollTo(text.current?.querySelector(`[data-n="${next}"]`), "center");
  };
  const keys = (e: KeyboardEvent) => {
    if (!guided || e.altKey || e.metaKey || e.ctrlKey) return;
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: doc.blocks.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  };
  const press = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const link = target.closest("a");
    const file = link?.dataset.file ?? target.closest<HTMLElement>('code[data-ref="file"]')?.textContent;
    if (link) e.preventDefault();
    // What was being selected is not a click.
    if (!getSelection()?.isCollapsed) return;
    if (file && !file.startsWith("#")) {
      const pane = useWorkspace.getState().panes[id];
      return void (pane && openFile(pane, file));
    }
    if (link) return link.dataset.file === undefined ? void ipc.openExternal(link.href).catch(() => {}) : undefined;
    const block = guided && target.closest<HTMLElement>("[data-n]")?.dataset.n;
    if (block) onAt(Number(block));
  };
  return (
    <>
      <div ref={page} className="reader-page" tabIndex={0} role="document" aria-label={t("Texto de la respuesta", "Text of the answer")} onKeyDown={keys} onScroll={scrolled} onPointerMove={(e) => guided && s.ruler && rule(e.clientY - (s.size * s.line) / 2)}>
        <div ref={text} className="markdown reader-text" onClick={press} />
        {guided && s.ruler && <i ref={band} className="reader-ruler" aria-hidden="true" />}
      </div>
      {guided && (
        <footer className="reader-foot">
          <IconButton label={t("Bloque anterior", "Previous block")} shortcut="↑" disabled={at === 0} onClick={() => go(at - 1)}>
            <ArrowUp size={14} />
          </IconButton>
          <IconButton label={t("Bloque siguiente", "Next block")} shortcut="↓" disabled={at >= doc.blocks.length - 1} onClick={() => go(at + 1)}>
            <ArrowDown size={14} />
          </IconButton>
          <small aria-live="polite">{t(`${at + 1} de ${doc.blocks.length}`, `${at + 1} of ${doc.blocks.length}`)}</small>
          <progress value={at + 1} max={doc.blocks.length} aria-hidden="true" />
          <small>{t("Esc sale de la lectura guiada", "Esc leaves the guided reading")}</small>
        </footer>
      )}
    </>
  );
}

/** A button beside a title, for whoever wants to put its section away. */
function addFold(page: HTMLElement, title: HTMLElement, doc: Doc) {
  const section = doc.sections.find((one) => one.at === Number(title.dataset.n));
  if (!section || section.end - section.at < 2) return;
  const button = document.createElement("button");
  const name = () => {
    const folded = title.dataset.folded === "true";
    button.setAttribute("aria-expanded", String(!folded));
    button.setAttribute("aria-label", folded ? t(`Desplegar ${section.title}`, `Unfold ${section.title}`) : t(`Plegar ${section.title}`, `Fold ${section.title}`));
  };
  button.type = "button";
  button.className = "reader-fold";
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    const folded = title.dataset.folded !== "true";
    title.dataset.folded = String(folded);
    let inner: Section | null = null;
    for (const one of under(page, section)) {
      const at = Number(one.dataset.n ?? -1);
      if (inner && at >= inner.end) inner = null;
      // One that was folded inside goes on being so.
      one.hidden = folded || inner !== null;
      if (!folded && !inner && one.dataset.folded === "true") inner = doc.sections.find((other) => other.at === at) ?? null;
    }
    name();
  });
  name();
  title.prepend(button);
}

// --- Going through it --------------------------------------------------------------------------------

function Index({ doc, page, mode, at, onGo, onStep }: { doc: Doc; page: React.RefObject<HTMLDivElement | null>; mode: Mode; at: number; onGo: (block: number) => void; onStep: (by: 1 | -1) => void }) {
  const top = useMemo(() => {
    const least = Math.min(...doc.sections.map((one) => one.level));
    const first = doc.sections.filter((one) => one.level === least);
    // A single title over all the rest is the name of the answer: its sections are the ones inside.
    return first.length > 1 ? first : doc.sections.filter((one) => one.level <= least + 1);
  }, [doc]);
  const places = useMemo(() => placesOf(doc, of(doc).marks), [doc]);
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const box = page.current;
    if (!box || mode === "focus") return setSeen(at);
    let frame = 0;
    const look = () => {
      frame = 0;
      const line = box.getBoundingClientRect().top + 40;
      const now = top.findLast((one) => (box.querySelector(`[data-n="${one.at}"]`)?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY) <= line);
      setSeen(now?.at ?? 0);
    };
    const later = () => {
      frame ||= requestAnimationFrame(look);
    };
    look();
    box.addEventListener("scroll", later, { passive: true });
    return () => (box.removeEventListener("scroll", later), cancelAnimationFrame(frame));
  }, [page, top, mode, at]);
  const current = top.findLast((one) => one.at <= seen)?.at;
  // Each time, to the next one of its kind.
  const round = (all: number[]) => onGo(all.find((one) => one > (mode === "focus" ? at : last.current)) ?? all[0]);
  const last = useRef(-1);
  const jump = (kind: string, all: number[], label: string, name: string) =>
    all.length > 0 && (
      <button
        key={kind}
        type="button"
        className={`reader-jump ${kind}`}
        title={name}
        aria-label={`${name} (${all.length})`}
        onClick={() => {
          round(all);
          last.current = all.find((one) => one > last.current) ?? all[0];
        }}
      >
        {label}
        {kind !== "end" && <b>{all.length}</b>}
      </button>
    );
  const jumps = [
    jump("warnings", places.warnings, t("Avisos", "Warnings"), t("Ir a los avisos y fallos", "Go to the warnings and failures")),
    jump("pending", places.pending, t("Pendiente", "Pending"), t("Ir a lo pendiente", "Go to what is pending")),
    jump("decisions", places.decisions, t("Decisiones", "Decisions"), t("Ir a lo que tienes que decidir", "Go to what you have to decide")),
    jump("end", places.end.slice(-1), t("Conclusión", "Conclusion"), t("Ir a la conclusión", "Go to the conclusion")),
  ].filter(Boolean);
  if (top.length < 2 && jumps.length === 0) return null;
  return (
    <nav className="reader-index" aria-label={t("Partes de la respuesta", "Parts of the answer")}>
      {top.length > 1 && (
        <>
          <IconButton label={t("Título anterior", "Previous heading")} shortcut="⌥↑" onClick={() => onStep(-1)}>
            <ArrowUp size={13} />
          </IconButton>
          <IconButton label={t("Título siguiente", "Next heading")} shortcut="⌥↓" onClick={() => onStep(1)}>
            <ArrowDown size={13} />
          </IconButton>
          <span className="reader-parts">
            {top.map((one) => (
              <button key={one.at} type="button" aria-current={one.at === current ? "location" : undefined} onClick={() => onGo(one.at)}>
                {one.title}
              </button>
            ))}
          </span>
        </>
      )}
      <span className="reader-jumps">{jumps}</span>
    </nav>
  );
}

function Finder({ page, onClose }: { page: React.RefObject<HTMLDivElement | null>; onClose: () => void }) {
  const [wanted, setWanted] = useState("");
  const [at, setAt] = useState(0);
  const found = useMemo(() => {
    const box = page.current?.querySelector(".reader-text");
    const text = wanted.toLowerCase();
    const out: Range[] = [];
    if (!box || !text) return out;
    // Through the words of a block, however many pieces they are painted in.
    for (const block of box.querySelectorAll("[data-n]")) {
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      const all = nodes.map((node) => node.data).join("").toLowerCase();
      const place = (where: number): [Text, number] => {
        let left = where;
        for (const node of nodes) {
          if (left <= node.length) return [node, left];
          left -= node.length;
        }
        return [nodes[nodes.length - 1], nodes[nodes.length - 1].length];
      };
      for (let i = all.indexOf(text); i >= 0 && out.length < 2000; i = all.indexOf(text, i + text.length)) {
        const range = document.createRange();
        range.setStart(...place(i));
        range.setEnd(...place(i + text.length));
        out.push(range);
      }
    }
    return out;
  }, [wanted, page]);
  useEffect(() => {
    if (!canPaint) return;
    CSS.highlights.set("reader-found", new Highlight(...found));
    return () => void (CSS.highlights.delete("reader-found"), CSS.highlights.delete("reader-found-now"));
  }, [found]);
  useEffect(() => {
    const now = found[at];
    if (!now) return;
    const block = now.startContainer.parentElement;
    if (block) unfold(block);
    if (canPaint) CSS.highlights.set("reader-found-now", new Highlight(now));
    scrollTo(block, "center");
  }, [found, at]);
  const go = (by: number) => found.length > 0 && setAt((at + by + found.length) % found.length);
  return (
    <div className="reader-find" role="search">
      <input
        type="search"
        autoFocus
        spellCheck={false}
        placeholder={t("Buscar en la respuesta", "Find in the answer")}
        aria-label={t("Buscar en la respuesta", "Find in the answer")}
        value={wanted}
        onChange={(e) => (setWanted(e.target.value), setAt(0))}
        onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), go(e.shiftKey ? -1 : 1))}
      />
      <small aria-live="polite">{wanted && (found.length > 0 ? t(`${at + 1} de ${found.length}`, `${at + 1} of ${found.length}`) : t("Nada", "Nothing"))}</small>
      <IconButton label={t("Anterior", "Previous")} disabled={found.length === 0} onClick={() => go(-1)}>
        <ArrowUp size={14} />
      </IconButton>
      <IconButton label={t("Siguiente", "Next")} disabled={found.length === 0} onClick={() => go(1)}>
        <ArrowDown size={14} />
      </IconButton>
      <IconButton label={t("Cerrar la búsqueda", "Close the search")} onClick={onClose}>
        <X size={14} />
      </IconButton>
    </div>
  );
}

// --- A quick look ------------------------------------------------------------------------------------

/** How many are shown of what can wait. */
const FEW = 4;
function Quick({ doc, name, page, onOpen }: { doc: Doc; name: string; page: React.RefObject<HTMLDivElement | null>; onOpen: (block: number) => void }) {
  const found = useMemo(() => {
    const has = of(doc);
    has.extract ??= extract(doc);
    return has.extract;
  }, [doc]);
  const [open, setOpen] = useState<Group[]>([]);
  const who = name || t("la terminal", "the terminal");
  const line = (one: Taken, key: number) => (
    <li key={key}>
      <button type="button" title={t("Ver en la respuesta", "See it in the answer")} onClick={() => onOpen(one.block)}>
        {one.text}
      </button>
    </li>
  );
  const left = found.of - found.taken;
  return (
    <div ref={page} className="reader-page reader-quick" tabIndex={0} role="document" aria-label={t("Resumen rápido", "Quick summary")}>
      <p className="reader-origin">
        <b>{t("Resumen extractivo, sin IA.", "Extractive summary, without AI.")}</b>{" "}
        {t(`Son frases literales de ${who}. Lo que dice haber hecho o comprobado no se ha verificado.`, `They are literal sentences of ${who}. What it says it did or checked has not been verified.`)}
      </p>
      {found.main && (
        <button type="button" className="reader-main" title={t("Ver en la respuesta", "See it in the answer")} onClick={() => found.main && onOpen(found.main.block)}>
          {found.main.text}
        </button>
      )}
      {found.groups.map(({ id, all }) => {
        const whole = URGENT.includes(id) || open.includes(id) || all.length <= FEW + 1;
        return (
          <section key={id} className={`reader-group ${id}`} aria-label={groupName(id)}>
            <h3>
              {groupName(id)} <small>{all.length}</small>
            </h3>
            <ul>{(whole ? all : all.slice(0, FEW)).map(line)}</ul>
            {!whole && (
              <button type="button" className="link" onClick={() => setOpen([...open, id])}>
                {t(`Ver las otras ${all.length - FEW}`, `See the other ${all.length - FEW}`)}
              </button>
            )}
          </section>
        );
      })}
      {found.groups.length === 0 && <p className="empty">{t("Esta respuesta no tiene nada que se pueda separar con seguridad. Léela entera.", "This answer has nothing that can be told apart safely. Read all of it.")}</p>}
      <footer>
        <small>
          {left > 0 ? t(`Quedan fuera ${count(left, "frase")}`, `${count(left, "sentence")} left out`) : t("No queda ninguna frase fuera", "No sentence is left out")}
          {found.apart > 0 ? t(` y ${number(found.apart)} entre tablas y bloques de código`, ` and ${number(found.apart)} between tables and blocks of code`) : ""}.
        </small>
        <button type="button" className="link" onClick={() => copyAnswer(quoted(found, who))}>
          {t("Copiar el extracto", "Copy the extract")}
        </button>
      </footer>
    </div>
  );
}
