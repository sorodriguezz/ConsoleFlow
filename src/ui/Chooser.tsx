import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { filter } from "../lib/fuzzy";
import { openDialog } from "../state/workspace";
import { Modal } from "./bits";
import type { Row } from "./palette";

const close = () => openDialog(null);

/** A list to choose from by typing. With `onQuery`, whoever gives the rows already chose them. */
export function Chooser({ title, placeholder, rows, onQuery, empty, footer }: { title: string; placeholder: string; rows: Row[]; onQuery?: (query: string) => void; empty: string; footer?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => (onQuery ? rows : query.trim() ? filter(rows, query, (row) => `${row.name} ${row.detail ?? ""}`) : rows.filter((row) => !row.quiet)).slice(0, 200), [rows, query, onQuery]);
  useEffect(() => setAt(0), [query]);
  // By what they are for, until something is typed: then the best one goes first.
  const grouped = !query.trim();
  // In braces: Chromium answers a promise to these, and React would call it as what undoes the effect.
  useEffect(() => {
    if (at === 0) list.current?.scrollTo(0, 0);
    else list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const pick = (row: Row | undefined, meta: boolean) => {
    if (!row) return;
    close();
    row.run({ meta });
  };
  return (
    <Modal title={title} className="chooser" onClose={close} bare>
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="chooser-list"
        aria-activedescendant={shown[at] ? `row-${shown[at].id}` : undefined}
        aria-label={title}
        placeholder={placeholder}
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          onQuery?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
          if (by) {
            e.preventDefault();
            setAt((was) => (shown.length === 0 ? 0 : Math.abs(by) === 1 ? (was + by + shown.length) % shown.length : Math.min(shown.length - 1, Math.max(0, was + by))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(shown[at], e.metaKey || e.ctrlKey);
          }
        }}
      />
      <ul id="chooser-list" role="listbox" ref={list} aria-label={title}>
        {shown.length === 0 && <li className="empty">{empty}</li>}
        {shown.map((row, i) => (
          <Fragment key={row.id}>
            {grouped && row.group && row.group !== shown[i - 1]?.group && <li className="group" role="presentation">{row.group}</li>}
            <li id={`row-${row.id}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={(e) => pick(row, e.metaKey || e.ctrlKey)}>
              {row.icon}
              <span className={row.mono ? "mono" : ""}>{row.name}</span>
              {row.detail && <small>{row.detail}</small>}
              {row.key && <kbd>{row.key}</kbd>}
            </li>
          </Fragment>
        ))}
      </ul>
      {footer}
    </Modal>
  );
}
