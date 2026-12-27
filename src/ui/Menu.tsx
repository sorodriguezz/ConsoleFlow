import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { useLeaving } from "../lib/motion";
import { isMac } from "../lib/platform";

export type Entry = { label: string; run: () => void; key?: string; danger?: boolean; disabled?: boolean; checked?: boolean } | "-";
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

export function MenuHost() {
  const { at, entries, owner } = useMenu();
  const box = useRef<HTMLDivElement>(null);
  const held = useLeaving(box, "menu");
  const before = useRef<HTMLElement | null>(null);
  const close = (back = true) => {
    useMenu.setState({ at: null });
    if (back) before.current?.focus();
  };
  useLayoutEffect(() => {
    if (!at || !box.current) return;
    before.current = document.activeElement as HTMLElement | null;
    const { width, height } = box.current.getBoundingClientRect();
    box.current.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - width - 8))}px`;
    box.current.style.top = `${Math.max(8, at.y + height > window.innerHeight - 8 ? at.y - height : at.y)}px`;
    box.current.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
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
        if (box.current?.contains(e.target as Node)) return;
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
  return (
    <div
      ref={held}
      className="menu"
      role="menu"
      onKeyDown={(e) => {
        const all = [...(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
        const now = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown") all[(now + 1) % all.length]?.focus();
        else if (e.key === "ArrowUp") all[(now - 1 + all.length) % all.length]?.focus();
        else if (e.key === "Escape" || e.key === "Tab") close();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {entries.map((entry, i) =>
        entry === "-" ? (
          // biome-ignore lint: a separator has nothing else to be told apart by
          <hr key={i} />
        ) : (
          <button
            key={entry.label}
            type="button"
            role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={entry.checked}
            disabled={entry.disabled}
            className={entry.danger ? "danger" : ""}
            onClick={() => {
              close();
              entry.run();
            }}
          >
            <span>{entry.label}</span>
            <kbd>{entry.checked ? "✓" : entry.key}</kbd>
          </button>
        ),
      )}
    </div>
  );
}
