import { t } from "./i18n";
import { baseName } from "./platform";

/** Which program knows a file (`lang.rs`), and how its language is called when talking to it. */
const BY: Record<string, [string, string]> = {
  ts: ["typescript", "typescript"], mts: ["typescript", "typescript"], cts: ["typescript", "typescript"], tsx: ["typescript", "typescriptreact"],
  js: ["typescript", "javascript"], mjs: ["typescript", "javascript"], cjs: ["typescript", "javascript"], jsx: ["typescript", "javascriptreact"],
  py: ["python", "python"], pyi: ["python", "python"], rs: ["rust", "rust"], go: ["go", "go"],
  c: ["c", "c"], h: ["c", "c"], cc: ["c", "cpp"], cpp: ["c", "cpp"], cxx: ["c", "cpp"], hpp: ["c", "cpp"], hh: ["c", "cpp"], m: ["c", "objective-c"], mm: ["c", "objective-cpp"],
  java: ["java", "java"], cs: ["csharp", "csharp"], php: ["php", "php"], rb: ["ruby", "ruby"], swift: ["swift", "swift"],
  html: ["html", "html"], htm: ["html", "html"], css: ["css", "css"], scss: ["css", "scss"], less: ["css", "less"],
  json: ["json", "json"], jsonc: ["json", "jsonc"], yaml: ["yaml", "yaml"], yml: ["yaml", "yaml"],
  sh: ["bash", "shellscript"], bash: ["bash", "shellscript"], lua: ["lua", "lua"],
};
export function langOf(path: string): { id: string; language: string } | null {
  const found = BY[/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? ""];
  if (!found) return null;
  // These have comments, and without them being told apart each one would be an error.
  return { id: found[0], language: /^[tj]sconfig.*\.json$/.test(baseName(path)) ? "jsonc" : found[1] };
}
export const langName = (id: string) =>
  ({ typescript: t("TypeScript y JavaScript", "TypeScript and JavaScript"), python: "Python", rust: "Rust", go: "Go", c: t("C y C++", "C and C++"), java: "Java", csharp: "C#", php: "PHP", ruby: "Ruby", swift: "Swift", html: "HTML", css: "CSS", json: "JSON", yaml: "YAML", bash: "Shell", lua: "Lua" })[id] ?? id;

/** A path as an address, and back. On Windows they start with the letter of the disk, which some write in small and with
 *  its colon disguised. */
export function uriOf(path: string): string {
  const plain = path.replaceAll("\\", "/");
  return `file://${plain.startsWith("/") ? "" : "/"}${plain.split("/").map((part, at) => (at === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join("/")}`;
}
export function pathOf(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  let path: string;
  try {
    path = decodeURIComponent(uri.slice("file://".length));
  } catch {
    return null;
  }
  const disk = /^\/([A-Za-z]):(.*)$/s.exec(path);
  return disk ? `${disk[1].toUpperCase()}:${disk[2].replaceAll("/", "\\")}` : path;
}

interface Edit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  newText: string;
}
/** What is changed in each file, in either of the two ways it is told. */
export function editsOf(told: { changes?: Record<string, Edit[]>; documentChanges?: unknown[] } | null): Map<string, Edit[]> {
  const all = new Map<string, Edit[]>();
  const add = (uri: string, edits: Edit[]) => edits.length > 0 && all.set(uri, [...(all.get(uri) ?? []), ...edits]);
  // Who sends both means the second one.
  if (told?.documentChanges) {
    for (const one of told.documentChanges as { textDocument?: { uri: string }; edits?: Edit[] }[]) if (one.textDocument && one.edits) add(one.textDocument.uri, one.edits);
  } else for (const [uri, edits] of Object.entries(told?.changes ?? {})) add(uri, edits);
  return all;
}

/** What a program says about a name, without anything that could do something: only the shape of the text. */
const SHAPES = new Set("P BR HR PRE CODE STRONG B EM I DEL S UL OL LI BLOCKQUOTE H1 H2 H3 H4 H5 H6 TABLE THEAD TBODY TR TH TD SPAN DIV A".split(" "));
const NEVER = new Set("SCRIPT STYLE TEMPLATE IFRAME OBJECT EMBED SVG MATH NOSCRIPT TITLE HEAD TEXTAREA SELECT".split(" "));
export function onlyShape(html: string): string {
  const clean = document.createElement("div");
  const copy = (from: Node, into: Node) => {
    for (const one of from.childNodes) {
      if (one.nodeType === Node.TEXT_NODE) into.appendChild(document.createTextNode(one.textContent ?? ""));
      if (!(one instanceof Element) || NEVER.has(one.tagName.toUpperCase())) continue;
      if (!SHAPES.has(one.tagName)) {
        copy(one, into);
        continue;
      }
      // A link here would take the page away: it stays as text that says where it goes.
      const next = document.createElement(one.tagName === "A" ? "span" : one.tagName);
      if (one.tagName === "A") next.title = one.getAttribute("href") ?? "";
      else if (one.tagName === "SPAN" && one.className) next.className = one.className;
      copy(one, next);
      into.appendChild(next);
    }
  };
  copy(new DOMParser().parseFromString(html, "text/html").body, clean);
  return clean.innerHTML;
}
