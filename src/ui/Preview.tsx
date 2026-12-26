import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, DocBlock } from "../lib/contracts";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { renderMarkdown } from "../lib/markdown";
import { readCsv } from "../lib/csv";
import { openDialog, toast } from "../state/workspace";
import { Button, IconButton } from "./bits";
import { agentPane, attachFiles, tellAgent } from "./files";

pdfjs.GlobalWorkerOptions.workerSrc = worker;
const MAX_TEXT = 8 * 1024 * 1024;

export default function Preview({ file, line }: { file: Attachment; line: number | null }) {
  return (
    <div className="preview">
      {file.problem ? <p className="problem">{t("No se puede mostrar: ", "It cannot be shown: ") + file.problem}</p> : <Viewer a={file} line={line} />}
    </div>
  );
}

function Viewer({ a, line }: { a: Attachment; line: number | null }) {
  switch (a.kind) {
    case "image":
    case "svg":
      return <Picture a={a} />;
    case "pdf":
      return <Pdf a={a} />;
    case "docx":
      return <Docx a={a} />;
    case "other":
      return (
        <div className="empty">
          <p>{t("No hay vista previa para este tipo de archivo.", "There is no preview for this kind of file.")}</p>
          {a.path && <Button onClick={() => void ipc.revealPath(a.path as string)}>{t("Mostrar en su carpeta", "Show in its folder")}</Button>}
        </div>
      );
    default:
      return <Text a={a} line={line} />;
  }
}

function useBytes(a: Attachment, count?: number): ArrayBuffer | string | null {
  const [data, setData] = useState<ArrayBuffer | string | null>(null);
  useEffect(() => {
    let old = false;
    ipc.attachRead(a.id, 0, count).then((found) => !old && setData(found), (error) => !old && setData(errorText(error)));
    return () => {
      old = true;
    };
  }, [a.id, count]);
  return data;
}
function Zoom({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <span className="zoom">
      <IconButton label={t("Reducir", "Zoom out")} onClick={() => onChange(Math.max(0.1, value / 1.25))}>
        <Minus size={13} />
      </IconButton>
      <button type="button" title={t("Ajustar", "Fit")} onClick={() => onChange(1)}>
        {Math.round(value * 100)} %
      </button>
      <IconButton label={t("Ampliar", "Zoom in")} onClick={() => onChange(Math.min(8, value * 1.25))}>
        <Plus size={13} />
      </IconButton>
    </span>
  );
}

/** An SVG is drawn as a picture: that way its scripts do not run and it asks for nothing outside. */
function Picture({ a }: { a: Attachment }) {
  const data = useBytes(a);
  const [url, setUrl] = useState("");
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!(data instanceof ArrayBuffer)) return;
    const made = URL.createObjectURL(new Blob([data], { type: a.kind === "svg" ? "image/svg+xml" : (a.mime ?? "image/png") }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, a]);
  if (typeof data === "string") return <p className="problem">{data}</p>;
  return (
    <>
      <div className="row">
        <Zoom value={zoom} onChange={setZoom} />
      </div>
      <div className="canvas">{url && <img src={url} alt={a.name} style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? (a.width ?? undefined) : "none" }} />}</div>
    </>
  );
}

function Docx({ a }: { a: Attachment }) {
  const [blocks, setBlocks] = useState<DocBlock[] | string | null>(null);
  useEffect(() => void ipc.attachDocx(a.id).then(setBlocks, (error) => setBlocks(errorText(error))), [a.id]);
  if (!blocks) return null;
  if (typeof blocks === "string") return <p className="problem">{blocks}</p>;
  return (
    <>
      <p className="dim note">{t("Texto y tablas del documento, sin su formato.", "Text and tables of the document, without its formatting.")}</p>
      <div className="document markdown">
        {blocks.map((block, at) => {
          const key = `${at}`;
          if (block.type === "heading") return <div key={key} className={`h${Math.min(block.level, 4)}`} role="heading" aria-level={block.level}>{block.text}</div>;
          if (block.type === "paragraph") return <p key={key}>{block.list ? `• ${block.text}` : block.text}</p>;
          return <Table key={key} rows={block.rows} />;
        })}
      </div>
    </>
  );
}
function Table({ rows }: { rows: string[][] }) {
  return (
    <table>
      <tbody>
        {rows.map((row, y) => (
          // biome-ignore lint: cells are told apart by where they are
          <tr key={y}>{row.map((cell, x) => <td key={x}>{cell}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

function Text({ a, line }: { a: Attachment; line: number | null }) {
  const data = useBytes(a, MAX_TEXT);
  const readable = a.kind === "markdown" || a.kind === "csv" || a.kind === "json";
  const [raw, setRaw] = useState(line !== null);
  const text = useMemo(() => (data instanceof ArrayBuffer ? new TextDecoder().decode(data) : ""), [data]);
  const pretty = useMemo(() => {
    if (raw || !readable) return null;
    if (a.kind === "markdown") return { html: renderMarkdown(text) };
    if (a.kind === "csv") return { rows: readCsv(text) };
    try {
      return { text: JSON.stringify(JSON.parse(text), null, 2) };
    } catch {
      return null;
    }
  }, [text, raw, readable, a.kind]);
  if (typeof data === "string") return <p className="problem">{data}</p>;
  if (!data) return null;
  return (
    <>
      <div className="row">
        {a.bytes > MAX_TEXT && <span className="dim">{t(`Se muestran los primeros ${bytes(MAX_TEXT)}.`, `The first ${bytes(MAX_TEXT)} are shown.`)}</span>}
        <span className="spacer" />
        {readable && (
          <Button kind="quiet" onClick={() => setRaw(!raw)}>
            {raw ? t("Ver con formato", "See formatted") : t("Ver el original", "See the source")}
          </Button>
        )}
      </div>
      {pretty?.html !== undefined ? (
        // biome-ignore lint: `renderMarkdown` leaves only text and its marks
        <div className="document markdown" onClick={(e) => { const link = (e.target as HTMLElement).closest("a"); if (link) { e.preventDefault(); void ipc.openExternal(link.href).catch(() => {}); } }} dangerouslySetInnerHTML={{ __html: pretty.html }} />
      ) : pretty?.rows ? (
        <Rows count={pretty.rows.length} at={null} render={(at) => <div className={`csv ${at === 0 ? "head" : ""}`}>{pretty.rows[at].slice(0, 60).map((cell, x) => <span key={`${at}-${x}`} title={cell}>{cell}</span>)}</div>} />
      ) : (
        <Lines text={pretty?.text ?? text} line={line} />
      )}
    </>
  );
}
function Lines({ text, line }: { text: string; line: number | null }) {
  const lines = useMemo(() => text.split("\n"), [text]);
  return (
    <Rows
      count={lines.length}
      at={line === null ? null : line - 1}
      render={(at) => (
        <div className={`source ${at + 1 === line ? "here" : ""}`}>
          <span className="number">{at + 1}</span>
          <code>{lines[at].slice(0, 5000)}</code>
        </div>
      )}
    />
  );
}
/** Only the rows that are seen exist: a file of a million lines opens like one of ten. */
function Rows({ count, at, render }: { count: number; at: number | null; render: (at: number) => React.ReactNode }) {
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

// --- PDF ------------------------------------------------------------------------------------------

function Pdf({ a }: { a: Attachment }) {
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [problem, setProblem] = useState("");
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<number[] | null>(null);
  const texts = useRef<Map<number, string>>(new Map());
  useEffect(() => {
    let loading: pdfjs.PDFDocumentLoadingTask | null = null;
    let gone = false;
    ipc
      .attachRead(a.id)
      .then((data) => {
        if (gone) return;
        loading = pdfjs.getDocument({ data: new Uint8Array(data), enableXfa: false });
        return loading.promise.then(setDoc);
      })
      .catch((error) => !gone && setProblem(errorText(error)));
    return () => {
      gone = true;
      void loading?.destroy();
    };
  }, [a.id]);
  const textOf = async (at: number) => {
    const known = texts.current.get(at);
    if (known !== undefined || !doc) return known ?? "";
    const content = await (await doc.getPage(at)).getTextContent();
    const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
    texts.current.set(at, text);
    return text;
  };
  const search = async () => {
    if (!doc || !query.trim()) return setHits(null);
    const found: number[] = [];
    for (let at = 1; at <= doc.numPages; at++) if ((await textOf(at)).toLowerCase().includes(query.toLowerCase())) found.push(at);
    setHits(found);
    if (found.length > 0) setPage(found.find((at) => at >= page) ?? found[0]);
  };
  const pages = () => (chosen.size > 0 ? [...chosen].sort((x, y) => x - y) : [page]);
  const label = () => `${a.name.replace(/\.pdf$/i, "")} p. ${pages().join(", ")}`;
  const sendText = async () => {
    const parts: string[] = [];
    for (const at of pages()) parts.push(`[${t("página", "page")} ${at}]\n${await textOf(at)}`);
    if (!parts.some((part) => part.split("\n").slice(1).join("").trim())) return toast(t("Esas páginas no tienen texto: adjúntalas como imagen.", "Those pages have no text: attach them as pictures."));
    openDialog(null);
    tellAgent(`${label()}\n${parts.join("\n\n")}\n`);
  };
  const sendPictures = async () => {
    const pane = agentPane();
    if (!doc || !pane) return;
    const pictures: File[] = [];
    for (const at of pages().slice(0, 10)) {
      const canvas = document.createElement("canvas");
      const one = await doc.getPage(at);
      const size = one.getViewport({ scale: 1 });
      const viewport = one.getViewport({ scale: Math.min(2, 2000 / Math.max(size.width, size.height)) });
      [canvas.width, canvas.height] = [viewport.width, viewport.height];
      await one.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (blob) pictures.push(new File([blob], `${a.name.replace(/\.pdf$/i, "")} p. ${at}.png`));
    }
    openDialog(null);
    await attachFiles(pane, pictures, "pages");
  };
  if (problem) return <p className="problem">{problem}</p>;
  if (!doc) return <p className="empty">{t("Abriendo…", "Opening…")}</p>;
  return (
    <>
      <div className="row">
        <IconButton label={t("Página anterior", "Previous page")} disabled={page <= 1} onClick={() => setPage(page - 1)}>
          <ChevronLeft size={14} />
        </IconButton>
        <span className="pages">
          {page}/{doc.numPages}
        </span>
        <IconButton label={t("Página siguiente", "Next page")} disabled={page >= doc.numPages} onClick={() => setPage(page + 1)}>
          <ChevronRight size={14} />
        </IconButton>
        <Zoom value={zoom} onChange={setZoom} />
        <input
          type="search"
          value={query}
          placeholder={t("Buscar", "Find")}
          aria-label={t("Buscar en el PDF", "Find in PDF")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void search()}
        />
      </div>
      {hits && <p className="dim note">{hits.length > 0 ? t(`Aparece en las páginas ${hits.join(", ")}.`, `Found on pages ${hits.join(", ")}.`) : t("No aparece.", "Not found.")}</p>}
      <div className="pdf">
        <Thumbnails doc={doc} page={page} chosen={chosen} onPage={setPage} onChoose={(at) => setChosen((was) => (was.has(at) ? new Set([...was].filter((one) => one !== at)) : new Set([...was, at])))} />
        <div className="canvas">
          <Page doc={doc} at={page} width={zoom} />
        </div>
      </div>
      <div className="row">
        <span className="dim">{chosen.size > 0 ? t(`${chosen.size} páginas elegidas`, `${chosen.size} pages chosen`) : t("Esta página", "This page")}</span>
        <span className="spacer" />
        {agentPane() && (
          <>
            <Button onClick={() => void sendText()}>{t("Pasar su texto al agente", "Give its text to the agent")}</Button>
            <Button onClick={() => void sendPictures()}>{t("Adjuntar como imagen", "Attach as picture")}</Button>
          </>
        )}
      </div>
    </>
  );
}

function Page({ doc, at, width }: { doc: pdfjs.PDFDocumentProxy; at: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: pdfjs.RenderTask | null = null;
    let gone = false;
    void doc.getPage(at).then((page) => {
      const target = canvas.current;
      if (gone || !target) return;
      const room = (target.parentElement?.clientWidth ?? 400) - 16;
      const size = page.getViewport({ scale: 1 });
      const scale = (room / size.width) * width;
      const viewport = page.getViewport({ scale: Math.min(scale * window.devicePixelRatio, 6000 / Math.max(size.width, size.height)) });
      [target.width, target.height] = [viewport.width, viewport.height];
      target.style.width = `${size.width * scale}px`;
      task = page.render({ canvas: target, viewport });
      task.promise.catch(() => {});
    });
    return () => {
      gone = true;
      task?.cancel();
    };
  }, [doc, at, width]);
  return <canvas ref={canvas} role="img" aria-label={t(`Página ${at}`, `Page ${at}`)} />;
}

function Thumbnails({ doc, page, chosen, onPage, onChoose }: { doc: pdfjs.PDFDocumentProxy; page: number; chosen: Set<number>; onPage: (at: number) => void; onChoose: (at: number) => void }) {
  return (
    <ol className="thumbnails" aria-label={t("Páginas", "Pages")}>
      {Array.from({ length: doc.numPages }, (_, i) => i + 1).map((at) => (
        <li key={at} className={at === page ? "here" : ""}>
          <Thumbnail doc={doc} at={at} onClick={() => onPage(at)} />
          <label>
            <input type="checkbox" checked={chosen.has(at)} onChange={() => onChoose(at)} aria-label={t(`Elegir la página ${at}`, `Choose page ${at}`)} /> {at}
          </label>
        </li>
      ))}
    </ol>
  );
}
/** Drawn when it is about to be seen. */
function Thumbnail({ doc, at, onClick }: { doc: pdfjs.PDFDocumentProxy; at: number; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!button.current) return;
    const watch = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: "200px" });
    watch.observe(button.current);
    return () => watch.disconnect();
  }, []);
  return (
    <button ref={button} type="button" aria-label={t(`Ir a la página ${at}`, `Go to page ${at}`)} onClick={onClick}>
      {near && <Page doc={doc} at={at} width={1} />}
    </button>
  );
}
