import { Minus, Plus, X } from "lucide-react";
import { type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lang, t } from "../lib/i18n";
import { leaving, moves, useMark } from "../lib/motion";
import { type ArrowLook, typingShades, useSettings } from "../state/settings";
import type { Progress } from "../term/osc";

/** An icon that does something. Its name is said to whoever cannot see it, and shown on hover. */
export function IconButton({ label, shortcut, active, className = "", children, ...rest }: { label: string; shortcut?: string; active?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`icon ${className}`} aria-label={label} title={shortcut ? `${label}  ${shortcut}` : label} aria-pressed={active} {...rest}>
      {children}
    </button>
  );
}
export function Button({ kind = "plain", className = "", ...rest }: { kind?: "plain" | "main" | "danger" | "quiet" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`button ${kind} ${className}`} {...rest} />;
}

interface Option<T> {
  value: T;
  text: string;
  title?: string;
  /** What is shown instead of its name, which is then only said. */
  body?: ReactNode;
}
/** The ground of the chosen one of a few, which goes from one to another. What holds it is `.marked`. */
export const Mark = ({ group }: { group: string }) => <i ref={useMark(group)} className="mark-ground" aria-hidden="true" />;

/** One of a few, in a row. With `columns`, a grid, where the arrows go up and down too. */
export function Segmented<T extends string>({ label, value, options, onChange, columns, className = "segmented" }: { label: string; value: T; options: Option<T>[]; onChange: (value: T) => void; columns?: number; className?: string }) {
  const group = useId();
  const plain = className === "segmented";
  // The chosen one may be in another group: this one is still reached with the keys.
  const none = !options.some((one) => one.value === value);
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((one, i) => (
        <button
          key={one.value}
          type="button"
          role="radio"
          aria-checked={one.value === value}
          aria-label={one.body ? one.text : undefined}
          tabIndex={one.value === value || (none && i === 0) ? 0 : -1}
          title={one.title}
          onClick={() => onChange(one.value)}
          onKeyDown={(e) => {
            const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns ?? 0, ArrowUp: -(columns ?? 0) }[e.key];
            if (!by) return;
            e.preventDefault();
            const next = options[(options.findIndex((o) => o.value === value) + by + options.length) % options.length];
            onChange(next.value);
            (e.currentTarget.parentElement?.children[options.indexOf(next)] as HTMLElement).focus();
          }}
        >
          {plain && one.value === value && <Mark group={group} />}
          {one.body ?? one.text}
        </button>
      ))}
    </div>
  );
}

/** Things that go together, in a card: a title over it, a row for each one, and what is chosen at its right. */
export function Group({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="group">
      {title && <h3>{title}</h3>}
      {note && <p className="dim">{note}</p>}
      <div className="items">{children}</div>
    </section>
  );
}
/** A row that has no field: something there is, or something that is done. */
export function Item({ label, note, icon, children }: { label: ReactNode; note?: ReactNode; icon?: ReactNode; children?: ReactNode }) {
  return (
    <div className="item">
      {icon}
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      {children}
    </div>
  );
}

export function Switch({ checked, onChange, label, note, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; note?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`switch ${disabled ? "off" : ""}`}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
export function Field({ label, note, children }: { label: string; note?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      {/* Its name takes to what is written. What opens or does something is pressed on itself. */}
      <label htmlFor={id} onClick={(e) => e.currentTarget.control instanceof HTMLButtonElement && e.preventDefault()}>
        {label}
        {note && <small>{note}</small>}
      </label>
      {children(id)}
    </div>
  );
}

/** Less, the number, more. It can be written too: what does not fit says between which, and stays at the nearest. */
export function Stepper({ label, note, value, onChange, min, max, step = 1, unit, disabled, children }: { label: string; note?: ReactNode; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; unit?: string; disabled?: boolean; /** Beside it. */ children?: ReactNode }) {
  const tidy = (value: number) => Math.round(value * 100) / 100;
  const now = tidy(value);
  // Only while it is being written. Half a number is another number: with "20000" on its way, "200" would already cut what
  // the terminals remember.
  const [text, setText] = useState<string | null>(null);
  const read = text === null ? now : text.trim() === "" ? Number.NaN : Number(text.replace(",", "."));
  const wrong = !(read >= min && read <= max);
  const take = (value: number) => {
    setText(null);
    if (!Number.isNaN(value)) onChange(tidy(Math.min(max, Math.max(min, value))));
  };
  const latest = useRef({ text, read, take });
  latest.current = { text, read, take };
  useEffect(() => () => void (latest.current.text !== null && latest.current.take(latest.current.read)), []);
  // From one whole step to the next: from 12 340 by a thousand it is 13 000.
  const go = (by: 1 | -1) => {
    const from = Number.isNaN(read) ? now : read;
    const steps = tidy(from / step);
    take((by > 0 ? Math.floor(steps) + 1 : Math.ceil(steps) - 1) * step);
  };
  const range = t(`Entre ${min.toLocaleString(lang())} y ${max.toLocaleString(lang())}`, `Between ${min.toLocaleString(lang())} and ${max.toLocaleString(lang())}`);
  const shown = text ?? String(now);
  return (
    <Field label={label} note={text !== null && wrong ? <em className="problem">{range}</em> : note}>
      {(id) => {
        const box = (
        <span className={`stepper ${text !== null && wrong ? "wrong" : ""}`} title={range} style={{ "--long": Math.max(2, shown.length) } as CSSProperties}>
          <button type="button" tabIndex={-1} aria-label={t(`${label}: menos`, `${label}: less`)} disabled={disabled || now <= min} onClick={() => go(-1)}>
            <Minus size={13} />
          </button>
          <span>
            <input
              id={id}
              inputMode="decimal"
              role="spinbutton"
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={now}
              aria-invalid={text !== null && wrong}
              disabled={disabled}
              value={shown}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ""))}
              onKeyDown={(e) => {
                const by = { ArrowUp: 1, ArrowDown: -1 }[e.key] as 1 | -1 | undefined;
                if (by) (e.preventDefault(), go(by));
                else if (e.key === "Enter") take(read);
              }}
              onBlur={() => text !== null && take(read)}
            />
            {unit && <small>{unit}</small>}
          </span>
          <button type="button" tabIndex={-1} aria-label={t(`${label}: más`, `${label}: more`)} disabled={disabled || now >= max} onClick={() => go(1)}>
            <Plus size={13} />
          </button>
        </span>
        );
        return children ? <span className="beside">{box}{children}</span> : box;
      }}
    </Field>
  );
}

/** A window over the rest. Keeps the keys inside while it is open and gives them back where they were. */
export function Modal({ title, onClose, children, className = "", footer, bare }: { title: string; onClose: () => void; children: ReactNode; className?: string; footer?: ReactNode; bare?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const inside = box.current?.querySelector<HTMLElement>("[data-first], [autofocus], input, textarea, select") ?? box.current?.querySelector<HTMLElement>("footer button:last-child");
    (inside ?? box.current)?.focus();
    return () => {
      // If nobody had them, or whoever did is gone, they go where the user writes.
      const back = before && before !== document.body && before.isConnected ? before : (document.querySelector<HTMLElement>(".writer textarea") ?? document.querySelector<HTMLElement>(".pane.focused .xterm-helper-textarea"));
      back?.focus();
    };
  }, []);
  // The keys may be elsewhere: what had them went with its page, or a terminal under this took them. Escape is still for
  // what is in front, and must not reach the program in that terminal.
  const leave = useRef(onClose);
  leave.current = onClose;
  useEffect(() => {
    const lost = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.activeElement?.closest('.modal, [role="menu"], [role="listbox"]')) return;
      if ([...document.querySelectorAll(".modal")].filter((one) => !one.closest(".leaving")).at(-1) !== box.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      leave.current();
    };
    document.addEventListener("keydown", lost, true);
    return () => document.removeEventListener("keydown", lost, true);
  }, []);
  return (
    <div ref={leaving("dialog")} className="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={`modal ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (e.key !== "Tab") return;
          const all = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select, textarea, [tabindex="0"]') ?? [])].filter((one) => one.getClientRects().length > 0);
          const [first, last] = [all[0], all.at(-1)];
          if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
            e.preventDefault();
            (e.shiftKey ? last : first)?.focus();
          }
        }}
      >
        {!bare && (
          <header>
            <h2>{title}</h2>
            <button type="button" className="icon" aria-label={t("Cerrar", "Close")} onClick={onClose}>
              <X size={16} />
            </button>
          </header>
        )}
        {children}
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/** What is drawn of the line: at rest, pointed at, and from where it was taken. */
export function DividerLine({ press }: { press: { at: number | string; n: number; on: boolean } | null }) {
  return (
    <>
      <i className="glow" />
      {press && (
        <span key={`${press.n}${press.on}`} className={`lit ${press.on ? "" : "out"}`} aria-hidden="true" style={{ "--from": typeof press.at === "number" ? `${press.at}px` : press.at, "--many": typingShades().many.join() } as CSSProperties}>
          <i className="halo" />
          <i className="core" />
          {press.on && <i className="pulse back" />}
          {press.on && <i className="pulse forth" />}
        </span>
      )}
      <i className="grip" />
    </>
  );
}
/** One way or the other; the others are this one turned. */
const DRAWN: Record<Exclude<ArrowLook, "none">, [left: string[], right: string[]]> = {
  arrow: [["m15 18-6-6 6-6"], ["m9 18 6-6-6-6"]],
  pill: [["m15 18-6-6 6-6"], ["m9 18 6-6-6-6"]],
  circles: [["m15 18-6-6 6-6"], ["m9 18 6-6-6-6"]],
  double: [["m21 18-6-6 6-6", "m14 18-6-6 6-6", "m7 18-6-6 6-6"], ["m3 18 6-6-6-6", "m10 18 6-6-6-6", "m17 18 6-6-6-6"]],
  solid: [["M17 5v14L6 12z"], ["M7 5v14l11-7z"]],
};
export function Arrows({ dir, way, look, ref }: { dir: "row" | "column"; way: number; look: ArrowLook; ref?: Ref<HTMLSpanElement> }) {
  if (look === "none") return null;
  const one = (to: 0 | 1, className: string) => (
    <svg className={className} width={14} height={14} viewBox="0 0 24 24" fill={look === "solid" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={look === "double" ? 3.2 : 2.6} strokeLinecap="round" strokeLinejoin="round">
      {DRAWN[look][to].map((d) => <path key={d} d={d} />)}
    </svg>
  );
  return (
    <span ref={ref} className="divider-tips" data-dir={dir} data-way={way} data-look={look} aria-hidden="true">
      {one(0, "before one")}
      {one(1, "before other")}
      {one(1, "heading")}
    </span>
  );
}

/** Between two pieces, and dragged to give room to one of them. As in CodeFlow: a grip in the middle that is found when it
 *  is looked for, a light where the pointer is, and when it is pressed the line lights up from there to its ends, with
 *  an arrow to where it goes. Nothing of it is drawn by React while it moves. */
export function Divider({ dir, label, value, onMove, onDone }: { dir: "row" | "column"; label: string; value: number; onMove: (delta: number, from: PointerEvent | null) => void; onDone?: () => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const tips = useRef<HTMLSpanElement>(null);
  const [press, setPress] = useState<{ at: number; n: number; on: boolean } | null>(null);
  const [way, setWay] = useState(0);
  const look = useSettings((s) => s.settings.dividerLook);
  const arrows = useSettings((s) => s.settings.arrowLook);
  const along = (e: { clientX: number; clientY: number }) => {
    const box = bar.current?.getBoundingClientRect();
    return box ? (dir === "row" ? e.clientY - box.top : e.clientX - box.left) : 0;
  };
  const point = (e: { clientX: number; clientY: number }) => {
    bar.current?.style.setProperty("--at", `${along(e)}px`);
    const box = bar.current?.getBoundingClientRect();
    if (!tips.current || !box) return;
    const long = dir === "row" ? box.height : box.width;
    const at = Math.max(14, Math.min(long - 14, along(e)));
    Object.assign(tips.current.style, { left: `${dir === "row" ? box.left + box.width / 2 : box.left + at}px`, top: `${dir === "row" ? box.top + at : box.top + box.height / 2}px` });
  };
  const held = useRef({ x: 0, y: 0 });
  useLayoutEffect(() => {
    if (press?.on) point({ clientX: held.current.x, clientY: held.current.y });
  });
  useEffect(() => {
    if (!press || press.on) return;
    const gone = setTimeout(() => setPress(null), 540);
    return () => clearTimeout(gone);
  }, [press]);
  return (
    <div
      ref={bar}
      data-look={look}
      className={`divider to-${dir} ${press ? (press.on ? "held" : "let-go") : ""}`}
      role="separator"
      aria-orientation={dir === "row" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[e.key];
        if (by) {
          e.preventDefault();
          onMove(by, null);
          onDone?.();
        }
      }}
      onPointerEnter={point}
      onPointerMove={point}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const { currentTarget: it, pointerId } = e;
        it.setPointerCapture(pointerId);
        let last = dir === "row" ? e.clientX : e.clientY;
        let heading = 0;
        held.current = { x: e.clientX, y: e.clientY };
        document.documentElement.dataset.dragging = dir;
        setWay(0);
        if (moves()) setPress((was) => ({ at: along(e), n: (was?.n ?? 0) + 1, on: true }));
        const move = (event: PointerEvent) => {
          held.current = { x: event.clientX, y: event.clientY };
          const at = dir === "row" ? event.clientX : event.clientY;
          const to = Math.sign(at - last);
          if (to && to !== heading) setWay((heading = to));
          onMove(at - last, event);
          last = at;
          requestAnimationFrame(() => point(event));
        };
        const up = () => {
          for (const end of ["pointerup", "pointercancel"]) it.removeEventListener(end, up);
          it.removeEventListener("pointermove", move);
          delete document.documentElement.dataset.dragging;
          setPress((was) => was && { ...was, on: false });
          onDone?.();
        };
        it.addEventListener("pointermove", move);
        for (const end of ["pointerup", "pointercancel"]) it.addEventListener(end, up);
      }}
    >
      <DividerLine press={press} />
      {press?.on && createPortal(<Arrows ref={tips} dir={dir} way={way} look={arrows} />, document.body)}
    </div>
  );
}

/** How far a program says it is, in a line. */
export function ProgressBar({ progress: { state, value } }: { progress: Progress }) {
  return (
    <div className={`progress ${state} ${value === null ? "unknown" : ""}`} role="progressbar" aria-label={t("Progreso", "Progress")} aria-valuenow={value ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <i style={value === null ? undefined : { width: `${value}%` }} />
    </div>
  );
}
