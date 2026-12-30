import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment } from "../lib/contracts";
import { readCsv } from "../lib/csv";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { renderMarkdown } from "../lib/markdown";
import { baseName, isWindows } from "../lib/platform";
import { readFar } from "../lib/remote";
import { absolute, fileError, missing, type OpenFile, openInEditor, within } from "../state/editor";
import { toast } from "../state/workspace";
import { Button } from "./bits";
import { paintCode } from "./code";
import { showFile } from "./files";
import { Canvas, Picture } from "./Picture";
import { Csv } from "./Rows";

const Preview = lazy(() => import("./Preview"));

/** What can be seen as it looks, besides as it is written. */
export const looksLike = (path: string) => (/\.(md|markdown|mdx)$/i.test(path) ? "markdown" : /\.svg$/i.test(path) ? "svg" : /\.x?html?$/i.test(path) ? "page" : /\.[ct]sv$/i.test(path) ? "table" : null);

/** A picture, a PDF or a document of the project, in the place of its text. */
export function PictureFile({ file, onKnown }: { file: OpenFile; onKnown: (says: string) => void }) {
  const [a, setA] = useState<Attachment | null>(null);
  const [why, setWhy] = useState("");
  const path = absolute(file);
  useEffect(() => {
    let gone = false;
    let now: Attachment | null = null;
    const look = async () => {
      if (document.hidden) return;
      const next = await ipc.attachPath(path).catch((error) => (gone || (missing(file.id, true), now || setWhy(fileError(error, path))), null));
      if (!next) return;
      // The same one: it is not drawn again.
      if (gone || (now && now.bytes === next.bytes && now.width === next.width && now.height === next.height)) return void ipc.attachRemove(next.id);
      if (now) void ipc.attachRemove(now.id);
      now = next;
      missing(file.id, false);
      setWhy("");
      setA(next);
      onKnown([next.width && `${next.width}×${next.height}`, bytes(next.bytes)].filter(Boolean).join(" · "));
    };
    void look();
    const timer = setInterval(look, 3000);
    return () => {
      gone = true;
      clearInterval(timer);
      setA(null);
      onKnown("");
      if (now) void ipc.attachRemove(now.id);
    };
  }, [file.id, path, onKnown]);
  if (why || a?.problem) return <p className="empty">{why || t("No se puede mostrar: ", "It cannot be shown: ") + a?.problem}</p>;
  return a && (a.kind === "image" ? <div className="preview"><Picture key={a.id} a={a} /></div> : <Suspense fallback={<p className="empty">{t("Abriendo…", "Opening…")}</p>}><Preview key={a.id} file={a} line={null} /></Suspense>);
}

/** A Markdown, a page, a table or an SVG as it looks, with what is not saved yet. */
export function Rendered({ file, text, scroll }: { file: OpenFile; text: string; scroll: React.RefObject<HTMLDivElement | null> }) {
  const late = useDeferredValue(text);
  const kind = looksLike(file.path);
  if (kind === "page") return <Page file={file} text={late} />;
  if (kind === "table") return <Table text={late} />;
  if (kind === "svg")
    return (
      <div ref={scroll} className="preview looks" tabIndex={0} role="group" aria-label={t("Vista", "View")}>
        <Canvas data={late} type="image/svg+xml" name={baseName(file.path)} size={null} />
      </div>
    );
  return <Markdown file={file} text={late} scroll={scroll} />;
}

/** What a file calls `../img/a.png`, inside its project. */
function besideOf({ root, path }: OpenFile, name: string): string | null {
  let clean = name.replace(/[?#].*$/, "");
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // It was not written that way.
  }
  if (!clean || /^([a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(clean)) return null;
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  return within(root, absolute({ root, path: clean.startsWith("/") ? clean.slice(1) : dir + clean }));
}
async function pictureAt(root: string, path: string): Promise<Blob> {
  const a = await ipc.attachPath(absolute({ root, path }));
  try {
    if (a.kind !== "image" && a.kind !== "svg") throw new Error();
    return new Blob([await ipc.attachRead(a.id)], { type: a.mime ?? "image/png" });
  } finally {
    void ipc.attachRemove(a.id);
  }
}
const asData = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = fail;
    reader.readAsDataURL(blob);
  });

/** The page with its styles and pictures inside: where it is shown it can ask for nothing. Its programs, only to run them. */
async function wholePage(file: OpenFile, text: string, runs: boolean): Promise<string> {
  const page = new DOMParser().parseFromString(text, "text/html");
  for (const one of page.querySelectorAll(`${runs ? "" : "script, "}base, meta[http-equiv], iframe, object, embed`)) one.remove();
  const { root } = file;
  await Promise.all([
    ...[...page.querySelectorAll<HTMLLinkElement>("link[rel~=stylesheet]")].map(async (link) => {
      const inside = besideOf(file, link.getAttribute("href") ?? "");
      const found = inside && (await ipc.fileRead(root, inside, null).catch(() => null));
      if (!found) return link.remove();
      const style = page.createElement("style");
      style.textContent = found.text;
      if (link.media) style.media = link.media;
      link.replaceWith(style);
    }),
    ...[...page.querySelectorAll<HTMLScriptElement>("script[src]")].map(async (script) => {
      const inside = besideOf(file, script.getAttribute("src") ?? "");
      const found = inside && (await ipc.fileRead(root, inside, null).catch(() => null));
      if (!found) return script.remove();
      script.removeAttribute("src");
      script.textContent = found.text.replace(/<\/(script)/gi, "<\\/$1");
    }),
    ...[...page.querySelectorAll("img")].map(async (picture) => {
      picture.removeAttribute("srcset");
      const src = picture.getAttribute("src") ?? "";
      if (src.startsWith("data:")) return;
      const inside = readFar(root) ? null : besideOf(file, src);
      const data = inside && (await pictureAt(root, inside).then(asData).catch(() => null));
      if (data) picture.src = data;
      else picture.removeAttribute("src");
    }),
  ]);
  return `<!doctype html>${page.documentElement.outerHTML}`;
}

/** On Windows a frame is given the key to the orders of the app (`page.rs`): there no page runs. */
const canRun = () => !isWindows();
/** The pages whose programs were asked for, until the app is closed. */
const running = new Set<string>();

/** A page as it looks, still, until its programs are asked for. Neither way does it get anything of another server: the
 *  browser has the rest. */
function Page({ file, text }: { file: OpenFile; text: string }) {
  const [page, setPage] = useState<string | null>(null);
  const key = `${file.root}\n${file.path}`;
  const [runs, setRuns] = useState(running.has(key));
  const first = useRef(true);
  const given = useRef<string | null>(null);
  useEffect(() => {
    let old = false;
    const timer = setTimeout(() => void wholePage(file, text, runs).then((next) => !old && setPage(next)), first.current ? 0 : 350);
    first.current = false;
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [file.root, file.path, text, runs]);
  return (
    <div className="looks page">
      {!runs && /<script[\s>]/i.test(text) && (
        <p className="dim note">
          {canRun() ? t("Esta página tiene scripts y puede verse incompleta.", "This page has scripts, and may not be all there.") : t("Aquí no se ejecutan sus scripts. Ábrela en el navegador para verla completa.", "Its scripts do not run here. Open it in the browser to see all of it.")}
          {canRun() && (
            <Button
              onClick={() => {
                running.add(key);
                setPage(null);
                setRuns(true);
              }}
            >
              {t("Ejecutar", "Run")}
            </Button>
          )}
        </p>
      )}
      {page !== null &&
        (runs ? (
          <iframe
            key={page}
            title={baseName(file.path)}
            sandbox="allow-scripts"
            src="page://localhost/"
            // Writing it there counts as loading it again.
            onLoad={(e) => {
              if (given.current === page) return;
              given.current = page;
              e.currentTarget.contentWindow?.postMessage(page, "*");
            }}
          />
        ) : (
          <iframe title={baseName(file.path)} sandbox="" srcDoc={page} />
        ))}
    </div>
  );
}

function Table({ text }: { text: string }) {
  const rows = useMemo(() => readCsv(text), [text]);
  return (
    <div className="preview looks">
      <Csv rows={rows} />
    </div>
  );
}

const plain = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

function Markdown({ file, text, scroll }: { file: OpenFile; text: string; scroll: React.RefObject<HTMLDivElement | null> }) {
  const page = useRef<HTMLDivElement>(null);
  const html = useMemo(() => renderMarkdown(text, true), [text]);
  /** The pictures it names, once each while it is being looked at. */
  const pictures = useRef(new Map<string, Promise<string>>());
  const { root, path } = file;
  const beside = (name: string) => besideOf(file, name);
  useEffect(() => {
    const all = pictures.current;
    return () => {
      for (const one of all.values()) void one.then(URL.revokeObjectURL, () => {});
      all.clear();
    };
  }, [root, path]);
  useEffect(() => {
    const box = page.current;
    if (!box) return;
    box.innerHTML = html;
    for (const code of box.querySelectorAll<HTMLElement>("code[data-lang]")) void paintCode(code, code.dataset.lang ?? "");
    for (const picture of box.querySelectorAll<HTMLImageElement>("img[data-local]")) {
      const inside = readFar(root) ? null : beside(picture.dataset.local ?? "");
      if (!inside) {
        picture.replaceWith(picture.alt);
        continue;
      }
      let url = pictures.current.get(inside);
      if (!url) {
        url = pictureAt(root, inside).then(URL.createObjectURL);
        pictures.current.set(inside, url);
      }
      url.then((url) => (picture.src = url), () => picture.replaceWith(picture.alt || baseName(inside)));
    }
  }, [html, root, path]);
  const press = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const to = link.dataset.local;
    if (to === undefined) return void ipc.openExternal(link.href).catch(() => {});
    if (to.startsWith("#")) {
      let wanted = to.slice(1);
      try {
        wanted = decodeURIComponent(wanted);
      } catch {
        // As it is.
      }
      return [...(page.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])].find((one) => plain(one.textContent ?? "") === wanted.toLowerCase())?.scrollIntoView({ block: "start" });
    }
    const inside = beside(to);
    if (!inside) return toast(fileError("OUTSIDE", to));
    void openInEditor(root, inside).catch((error) => (readFar(root) ? toast(fileError(error, inside)) : showFile(absolute({ root, path: inside }), fileError(error, inside))));
  };
  return (
    <div ref={scroll} className="looks reading" tabIndex={0} role="group" aria-label={t("Vista", "View")}>
      {!text.trim() && <p className="empty">{t("Este archivo está vacío.", "This file is empty.")}</p>}
      <div ref={page} className="markdown" onClick={press} />
    </div>
  );
}
