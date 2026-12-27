import { useEffect, useLayoutEffect, useRef } from "react";
import { t } from "../lib/i18n";
import { leaving } from "../lib/motion";
import { closeMenu, pointAt, takeAt, useAssist } from "../state/assist";
import { terms } from "../term/term";

/** What may come next in the command, under the cursor. The keyboard stays in the terminal: what is typed goes on being
 *  the shell's, and this list follows it. */
export function Offers() {
  const menu = useAssist((s) => s.menu);
  const box = useRef<HTMLDivElement | null>(null);
  const open = menu !== null;
  useLayoutEffect(() => {
    const term = menu && terms.get(menu.pane);
    if (!term || !box.current) return;
    const { x, y, height } = term.cursor;
    const { width, height: tall } = box.current.getBoundingClientRect();
    // Under the word it completes, and over it when there is no room.
    const letter = height * 0.5;
    const below = y + height + 6;
    box.current.style.left = `${Math.max(8, Math.min(x - menu.typed.length * letter - 10, window.innerWidth - width - 8))}px`;
    box.current.style.top = `${below + tall > window.innerHeight - 8 ? Math.max(8, y - tall - 6) : below}px`;
  }, [menu]);
  // In braces: Chromium answers a promise, and React would call it as what undoes the effect.
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [menu]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => (!["pointerdown", "wheel"].includes(e.type) || !box.current?.contains(e.target as Node)) && closeMenu();
    const all = ["pointerdown", "wheel", "blur", "resize"];
    for (const type of all) window.addEventListener(type, away, true);
    return () => {
      for (const type of all) window.removeEventListener(type, away, true);
    };
  }, [open]);
  if (!menu) return null;
  const { shown, at, typed } = menu;
  const { about } = shown[at];
  return (
    <div ref={(node) => ((box.current = node), leaving("fade")(node))} className="offered">
      <ul role="listbox" aria-label={t("Qué puede seguir", "What can come next")}>
        {shown.slice(0, 200).map((one, i) => (
          // biome-ignore lint: the keys are taken where the command is written
          <li key={one.name} role="option" aria-selected={i === at} onPointerMove={() => i !== at && pointAt(i)} onPointerDown={(e) => (e.preventDefault(), takeAt(i))}>
            <code>{one.name.startsWith(typed) ? <><b>{typed}</b>{one.name.slice(typed.length)}</> : one.name}</code>
            <small>{one.about}</small>
          </li>
        ))}
      </ul>
      <p className="sr" aria-live="polite">{`${shown[at].name}${about && `, ${about}`}`}</p>
    </div>
  );
}
