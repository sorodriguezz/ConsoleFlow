import { useEffect, useRef, useState } from "react";

/** Only the rows that are seen exist: a file of a million lines opens like one of ten. */
export function Rows({ count, at, render, rowHeight = 20, table, reset }: {
  count: number;
  at: number | null;
  render: (at: number) => React.ReactNode;
  rowHeight?: number;
  table?: { label: string; columns: number; header: React.ReactNode };
  reset?: object;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  useEffect(() => {
    if (!box.current) return;
    if (at !== null) box.current.scrollTop = Math.max(0, at * rowHeight - 120);
    const watch = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [at, rowHeight]);
  useEffect(() => {
    if (!reset || !box.current) return;
    box.current.scrollTop = 0;
    setTop(0);
  }, [reset]);
  const from = Math.min(count, Math.max(0, Math.floor(top / rowHeight) - 10));
  const to = Math.min(count, from + Math.ceil(height / rowHeight) + 20);
  return (
    <div
      className={table ? "rows lens-table" : "rows"} ref={box} tabIndex={0} role={table ? "table" : "group"}
      aria-label={table?.label} aria-colcount={table?.columns} aria-rowcount={table ? count + 1 : undefined}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
    >
      {table?.header}
      <div style={{ height: count * rowHeight }} role={table ? "rowgroup" : undefined}>
        <div style={{ transform: `translateY(${from * rowHeight}px)` }} role={table ? "presentation" : undefined}>
          {Array.from({ length: to - from }, (_, i) => (
            <div key={from + i} style={{ height: rowHeight }} role={table ? "presentation" : undefined}>
              {render(from + i)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A table of text, with what names its columns first. */
export const Csv = ({ rows }: { rows: string[][] }) => (
  <Rows
    count={rows.length}
    at={null}
    render={(at) => (
      <div className={`csv ${at === 0 ? "head" : ""}`}>
        {rows[at].slice(0, 60).map((cell, x) => (
          // biome-ignore lint: cells are told apart by where they are
          <span key={`${at}-${x}`} title={cell}>
            {cell}
          </span>
        ))}
      </div>
    )}
  />
);
