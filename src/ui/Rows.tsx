import { useEffect, useRef, useState } from "react";

/** Only the rows that are seen exist: a file of a million lines opens like one of ten. */
export function Rows({ count, at, render }: { count: number; at: number | null; render: (at: number) => React.ReactNode }) {
  const HEIGHT = 20;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  useEffect(() => {
    if (!box.current) return;
    if (at !== null) box.current.scrollTop = Math.max(0, at * HEIGHT - 120);
    const watch = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [at]);
  const from = Math.max(0, Math.floor(top / HEIGHT) - 10);
  const to = Math.min(count, from + Math.ceil(height / HEIGHT) + 20);
  return (
    <div className="rows" ref={box} tabIndex={0} role="group" onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      <div style={{ height: count * HEIGHT }}>
        <div style={{ transform: `translateY(${from * HEIGHT}px)` }}>
          {Array.from({ length: to - from }, (_, i) => (
            <div key={from + i} style={{ height: HEIGHT }}>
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
