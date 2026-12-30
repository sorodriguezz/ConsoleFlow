import { Check, ChevronsUpDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLeaving } from "../lib/motion";

export interface Choice<T extends string> {
  value: T;
  label: string;
  /** Said apart and quieter: where a program is, for example. */
  note?: string;
  disabled?: boolean;
  /** Written in its own letter. */
  face?: string;
}

/** A list to choose one from. The keys stay on the button, so whatever holds it does not lose them. */
export function Select<T extends string>({ id, label, value, options, onChange, className = "" }: { id?: string; label?: string; value: T; options: Choice<T>[]; onChange: (value: T) => void; className?: string }) {
  const [at, setAt] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const held = useLeaving(list, "menu");
  const typed = useRef({ text: "", when: 0 });
  const open = at !== null;
  const chosen = options.find((one) => one.value === value) ?? options[0];
  const close = () => setAt(null);
  const pick = (one: Choice<T> | undefined) => {
    if (!one || one.disabled) return;
    close();
    if (one.value !== value) onChange(one.value);
  };
  /** The next that can be chosen from there, or the same when there is none. */
  const from = (start: number, by: 1 | -1) => {
    for (let next = start; next >= 0 && next < options.length; next += by) if (!options[next].disabled) return next;
    return at;
  };
  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) return;
    const place = button.current.getBoundingClientRect();
    const box = list.current;
    box.style.minWidth = `${place.width}px`;
    // Not the drawn size: it is still arriving.
    const { offsetWidth: width, offsetHeight: height } = box;
    const below = window.innerHeight - place.bottom - 12;
    box.style.maxHeight = `${Math.max(120, below >= height || below > place.top ? below : place.top - 12)}px`;
    box.style.left = `${Math.max(8, Math.min(place.right - width, window.innerWidth - width - 8))}px`;
    box.style.top = below >= height || below > place.top ? `${place.bottom + 4}px` : `${Math.max(8, place.top - 4 - Math.min(height, place.top - 12))}px`;
    const away = (e: Event) => {
      if (box.contains(e.target as Node) || button.current?.contains(e.target as Node)) return;
      close();
      // That press was to leave the list, not to leave the window under it.
      if (e.type === "pointerdown" && (e.target as HTMLElement).classList.contains("veil")) e.stopPropagation();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", away, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("wheel", away, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (at !== null) list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const now = Math.max(0, options.indexOf(chosen));
  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        className={`select ${className}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id ?? label}-list` : undefined}
        aria-activedescendant={open ? `${id ?? label}-${at}` : undefined}
        onClick={() => setAt(open ? null : now)}
        onBlur={close}
        onKeyDown={(e) => {
          const step = { ArrowDown: () => from(at === null ? now : at + 1, 1), ArrowUp: () => from(at === null ? now : at - 1, -1), Home: () => from(0, 1), End: () => from(options.length - 1, -1) }[e.key];
          if (step) setAt(step());
          else if (open && e.key === "Escape") close();
          else if (open && (e.key === "Enter" || e.key === " ")) pick(options[at]);
          else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const text = (e.timeStamp - typed.current.when < 700 ? typed.current.text : "") + e.key.toLowerCase();
            typed.current = { text, when: e.timeStamp };
            const found = options.findIndex((one) => !one.disabled && one.label.toLowerCase().startsWith(text));
            if (found >= 0) setAt(found);
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <span>
          <span style={{ fontFamily: chosen?.face }}>{chosen?.label}</span>
          {chosen?.note && <small>{chosen.note}</small>}
        </span>
        <ChevronsUpDown size={13} />
      </button>
      {open &&
        createPortal(
          <ul ref={held} id={`${id ?? label}-list`} className="menu select-list" role="listbox">
            {options.map((one, i) => (
              // biome-ignore lint: the keys are heard on the button, which keeps them
              <li
                key={one.value}
                id={`${id ?? label}-${i}`}
                role="option"
                aria-selected={one.value === value}
                aria-disabled={one.disabled}
                className={i === at ? "at" : ""}
                onPointerMove={() => i !== at && !one.disabled && setAt(i)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pick(one)}
              >
                <Check size={13} />
                <span style={{ fontFamily: one.face }}>{one.label}</span>
                {one.note && <small>{one.note}</small>}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
