import { X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from "react";
import { t } from "../lib/i18n";
import { leaving, useMark } from "../lib/motion";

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
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((one) => (
        <button
          key={one.value}
          type="button"
          role="radio"
          aria-checked={one.value === value}
          aria-label={one.body ? one.text : undefined}
          tabIndex={one.value === value ? 0 : -1}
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
      <label htmlFor={id}>
        {label}
        {note && <small>{note}</small>}
      </label>
      {children(id)}
    </div>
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

/** A bar between two parts that is dragged, or moved with the arrows. */
export function Divider({ dir, label, value, onMove, onDone }: { dir: "row" | "column"; label: string; value: number; onMove: (delta: number, from: PointerEvent | null) => void; onDone?: () => void }) {
  return (
    <div
      className={`divider to-${dir}`}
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
      onPointerDown={(e) => {
        e.preventDefault();
        const bar = e.currentTarget;
        bar.setPointerCapture(e.pointerId);
        let last = dir === "row" ? e.clientX : e.clientY;
        const move = (event: PointerEvent) => {
          const at = dir === "row" ? event.clientX : event.clientY;
          onMove(at - last, event);
          last = at;
        };
        const up = () => {
          bar.removeEventListener("pointermove", move);
          onDone?.();
        };
        bar.addEventListener("pointermove", move);
        bar.addEventListener("pointerup", up, { once: true });
      }}
    />
  );
}
