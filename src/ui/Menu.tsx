import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { useLeaving } from "../lib/motion";
import { isMac } from "../lib/platform";

/** With `color`, a circle of it before its name. With `inside`, it opens those beside it instead of doing anything. */
export type Entry = { label: string; run?: () => void; key?: string; danger?: boolean; disabled?: boolean; checked?: boolean; color?: string; inside?: Entry[] } | "-";
const useMenu = create<{ at: { x: number; y: number } | null; entries: Entry[]; owner: HTMLElement | null }>(() => ({ at: null, entries: [], owner: null }));
/** The button whose menu this same press has just closed: what follows is not to open it again. */
let closing: HTMLElement | null = null;

export function openMenu(at: { x: number; y: number }, entries: Entry[], owner: HTMLElement | null = null) {
  useMenu.setState({ at, entries, owner });
}
/** Below a button, for the ones that open a list. Pressing it again puts it away: that is known at the press, and
 *  not when a list that has to be asked for arrives. */
export const menuBelow = async (button: HTMLElement, entries: Entry[] | (() => Promise<Entry[]>)) => {
  if (closing === button) return;
  const all = typeof entries === "function" ? await entries() : entries;
  const box = button.getBoundingClientRect();
  openMenu({ x: box.left, y: box.bottom + 4 }, all, button);
};

/** Over a field: the four things that are done with text. */
export function textMenu(event: MouseEvent) {
  const field = (event.target as HTMLElement).closest<HTMLInputElement | HTMLTextAreaElement>("input:not([type=checkbox]), textarea");
  const chosen = String(window.getSelection() ?? "") || (field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : "");
  if (!field && !chosen) return;
  const on = (run: () => void) => () => {
    field?.focus();
    run();
  };
  openMenu({ x: event.clientX, y: event.clientY }, [
    ...(field ? [{ label: t("Cortar", "Cut"), disabled: !chosen, run: on(() => document.execCommand("cut")) }] : []),
    { label: t("Copiar", "Copy"), disabled: !chosen, run: () => void navigator.clipboard.writeText(chosen) },
    ...(field ? [{ label: t("Pegar", "Paste"), run: on(() => void paste()) }, { label: t("Seleccionar todo", "Select all"), run: on(() => field.select()) }] : []),
  ]);
}
export async function paste() {
  if (isMac()) await ipc.pasteIntoPage();
  else document.execCommand("insertText", false, await navigator.clipboard.readText());
}

const choices = (box: HTMLElement | null) => [...(box?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
/** Down and up, going round. */
function step(e: React.KeyboardEvent, box: HTMLElement | null): boolean {
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const all = choices(box);
  if (!by || all.length === 0) return false;
  const now = all.indexOf(document.activeElement as HTMLElement);
  all[now < 0 ? (by > 0 ? 0 : all.length - 1) : (now + by + all.length) % all.length].focus();
  return true;
}
const taken = (e: React.KeyboardEvent) => (e.preventDefault(), e.stopPropagation());

export function MenuHost() {
  const { at, entries, owner } = useMenu();
  const box = useRef<HTMLDivElement>(null);
  const held = useLeaving(box, "menu");
  const before = useRef<HTMLElement | null>(null);
  /** The one that is open beside it, and whether the keyboard goes in. */
  const [open, setOpen] = useState<{ label: string; enter: boolean } | null>(null);
  const beside = useRef<HTMLDivElement>(null);
  const waits = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = (back = true) => {
    useMenu.setState({ at: null });
    if (back) before.current?.focus();
  };
  const show = (next: typeof open) => {
    clearTimeout(waits.current);
    setOpen(next);
  };
  useLayoutEffect(() => {
    clearTimeout(waits.current);
    setOpen(null);
    if (!at || !box.current) return;
    before.current = document.activeElement as HTMLElement | null;
    const { width, height } = box.current.getBoundingClientRect();
    box.current.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - width - 8))}px`;
    box.current.style.top = `${Math.max(8, at.y + height > window.innerHeight - 8 ? at.y - height : at.y)}px`;
    choices(box.current)[0]?.focus();
  }, [at]);
  // Its button says it is open, and stays in sight meanwhile.
  useLayoutEffect(() => {
    if (!at || !owner) return;
    owner.setAttribute("aria-expanded", "true");
    return () => owner.removeAttribute("aria-expanded");
  }, [at, owner]);
  useEffect(() => {
    if (!at) return;
    const away = (e: Event) => {
      if (e.type === "pointerdown") {
        if (box.current?.contains(e.target as Node) || beside.current?.contains(e.target as Node)) return;
        const { owner } = useMenu.getState();
        if (owner?.contains(e.target as Node)) {
          closing = owner;
          // Its click comes with the release.
          const over = () => setTimeout(() => (closing = null));
          window.addEventListener("pointerup", over, { capture: true, once: true });
          window.addEventListener("pointercancel", over, { capture: true, once: true });
        }
      }
      close(false);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", away);
    };
  });
  if (!at) return null;
  const inside = entries.find((one) => one !== "-" && one.inside && one.label === open?.label);
  const parent = () => box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]') ?? null;
  const run = (entry: Exclude<Entry, "-">) => {
    if (entry.inside) return show({ label: entry.label, enter: true });
    close();
    entry.run?.();
  };
  return (
    <>
      <div
        ref={held}
        className="menu"
        role="menu"
        onKeyDown={(e) => {
          const one = document.activeElement as HTMLElement | null;
          if (step(e, box.current)) show(null);
          else if (e.key === "ArrowRight" && one?.getAttribute("aria-haspopup")) one.click();
          else if (e.key === "Escape" || e.key === "Tab") close();
          else return;
          taken(e);
        }}
      >
        <Entries
          entries={entries}
          open={open?.label}
          run={run}
          onOver={(entry) => {
            clearTimeout(waits.current);
            // Not at once: on the way to the one beside, the pointer goes over others.
            if (entry.inside ? open?.label !== entry.label : open) waits.current = setTimeout(() => setOpen(entry.inside ? { label: entry.label, enter: false } : null), entry.inside && !open ? 80 : 220);
          }}
        />
      </div>
      {inside && inside !== "-" && (
        <Beside
          key={inside.label}
          box={beside}
          parent={parent}
          entries={inside.inside ?? []}
          label={inside.label}
          enter={open?.enter ?? false}
          run={run}
          onOver={() => clearTimeout(waits.current)}
          onBack={() => {
            parent()?.focus();
            show(null);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function Beside({ box, parent, entries, label, enter, run, onOver, onBack, onClose }: { box: React.RefObject<HTMLDivElement | null>; parent: () => HTMLElement | null; entries: Entry[]; label: string; enter: boolean; run: (entry: Exclude<Entry, "-">) => void; onOver: () => void; onBack: () => void; onClose: () => void }) {
  const held = useLeaving(box, "menu");
  useLayoutEffect(() => {
    const from = parent()?.getBoundingClientRect();
    if (!from || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect();
    // At the right, or at the left where there is no room.
    const right = from.right + 3;
    box.current.style.left = `${Math.max(8, right + width > window.innerWidth - 8 ? from.left - width - 3 : right)}px`;
    // Its first one, level with the one it comes from.
    box.current.style.top = `${Math.max(8, Math.min(from.top - 6, window.innerHeight - height - 8))}px`;
  }, []);
  useLayoutEffect(() => {
    if (enter) (box.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? choices(box.current)[0])?.focus();
  }, [enter]);
  return (
    <div
      ref={held}
      className="menu nested"
      role="menu"
      aria-label={label}
      onPointerEnter={onOver}
      onKeyDown={(e) => {
        if (step(e, box.current)) return taken(e);
        if (e.key === "ArrowLeft" || e.key === "Escape") onBack();
        else if (e.key === "Tab") onClose();
        else return;
        taken(e);
      }}
    >
      <Entries entries={entries} run={run} />
    </div>
  );
}

function Entries({ entries, open, run, onOver }: { entries: Entry[]; open?: string; run: (entry: Exclude<Entry, "-">) => void; onOver?: (entry: Exclude<Entry, "-">) => void }) {
  return entries.map((entry, i) =>
    entry === "-" ? (
      // biome-ignore lint: a separator has nothing else to be told apart by
      <hr key={i} />
    ) : (
      <button
        key={entry.label}
        type="button"
        role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
        aria-checked={entry.checked}
        aria-haspopup={entry.inside && "menu"}
        aria-expanded={entry.inside && open === entry.label}
        disabled={entry.disabled}
        className={entry.danger ? "danger" : ""}
        onPointerEnter={() => onOver?.(entry)}
        onClick={() => run(entry)}
      >
        <span>
          {entry.color && <i className="color" aria-hidden="true" style={{ background: entry.color }} />}
          {entry.label}
        </span>
        {entry.inside ? <ChevronRight size={14} aria-hidden="true" /> : <kbd>{entry.checked ? "✓" : entry.key}</kbd>}
      </button>
    ),
  );
}
