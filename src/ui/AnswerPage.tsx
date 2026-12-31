import { useEffect, useMemo, useRef } from "react";
import { ipc } from "../lib/ipc";
import { renderMarkdown } from "../lib/markdown";

/** The text of an answer as it was meant to look. It asks nothing of anybody: no pictures, no scripts. */
export default function AnswerPage({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  const box = useRef<HTMLDivElement>(null);
  // A wide table moves by itself, with its corners in sight.
  useEffect(() => {
    for (const table of box.current?.querySelectorAll("table") ?? []) {
      const around = document.createElement("div");
      around.className = "answer-table";
      table.replaceWith(around);
      around.append(table);
    }
  }, [html]);
  return (
    // biome-ignore lint: `renderMarkdown` leaves only text and its marks
    <div key={html} ref={box} className="markdown" dangerouslySetInnerHTML={{ __html: html }} onClick={(e) => {
      const link = (e.target as HTMLElement).closest("a");
      if (!link) return;
      e.preventDefault();
      if (/^(https?|mailto):/i.test(link.href)) void ipc.openExternal(link.href).catch(() => {});
    }} />
  );
}
