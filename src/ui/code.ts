import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { forEachDiagnostic, setDiagnosticsEffect } from "@codemirror/lint";
import { Compartment, EditorSelection, EditorState, type Extension, type StateEffect, type TransactionSpec, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { highlightTree, tags } from "@lezer/highlight";
import { t } from "../lib/i18n";
import { bodies, fileOf, markDirty, saveFile, textOf, useEditor } from "../state/editor";
import { type Entry, openMenu, paste } from "./Menu";

/** The colours of the terminal, so that code looks the same on both sides. */
const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword], color: "var(--code-keyword)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.inserted], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.escape, tags.color], color: "var(--code-number)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName, tags.link, tags.url], color: "var(--code-name)" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.attributeName, tags.propertyName], color: "var(--code-type)" },
  { tag: [tags.tagName, tags.deleted, tags.invalid], color: "var(--code-tag)" },
  { tag: [tags.comment, tags.meta, tags.processingInstruction], color: "var(--dim)" },
  { tag: tags.heading, color: "var(--code-name)", fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
]);

const words = () =>
  EditorState.phrases.of({
    Find: t("Buscar", "Find"),
    Replace: t("Reemplazar por", "Replace with"),
    next: t("Siguiente", "Next"),
    previous: t("Anterior", "Previous"),
    all: t("Todas", "All"),
    "match case": t("Mayús.", "Case"),
    regexp: t("Regex", "Regexp"),
    "by word": t("Palabra", "Word"),
    replace: t("Reemplazar", "Replace"),
    "replace all": t("Reemplazar todas", "Replace all"),
    close: t("Cerrar", "Close"),
    "Go to line": t("Ir a la línea", "Go to line"),
    go: t("Ir", "Go"),
    Completions: t("Opciones", "Completions"),
    Diagnostics: t("Problemas", "Problems"),
    "No diagnostics": t("Sin problemas", "No problems"),
    "Formatting request failed": t("No se pudo dar formato", "It could not be formatted"),
    "Signature request failed": t("No se pudieron leer sus parámetros", "Its parameters could not be read"),
  });

const states = new Map<string, EditorState>();
const scrolls = new Map<string, StateEffect<unknown>>();
const bases = new Map<string, Text>();
const language = new Compartment();
/** What `help.ts` puts in each file, and what it wants to know of them. */
const helping = new Compartment();
const lent = new Map<string, Extension>();
export const helper: { saved: (id: string) => void; entries: () => Entry[] } = { saved: () => {}, entries: () => [] };
let view: EditorView | null = null;
let shown: string | null = null;
export interface At {
  line: number;
  column: number;
  chosen: number;
  errors: number;
  warnings: number;
}
let onMove: (at: At) => void = () => {};

/** How its lines end, to save them the same way. Where they do not agree, what is odd stays as a character more. */
type End = "\n" | "\r\n" | "mixed";
function endOf(text: string): End {
  if (!text.includes("\r")) return "\n";
  return /\r(?!\n)|(^|[^\r])\n/.test(text) ? "mixed" : "\r\n";
}
/** Two spaces, four or a tab: what most of its indented lines start with. */
function unitOf(text: string) {
  const starts = [...text.slice(0, 60_000).matchAll(/^(\t|  +)\S/gm)].map((one) => one[1]);
  if (starts.filter((one) => one === "\t").length * 2 > starts.length) return "\t";
  const least = Math.min(8, ...starts.filter((one) => one !== "\t").map((one) => one.length));
  return " ".repeat(starts.length === 0 ? 2 : least);
}

const current = (id: string) => (shown === id && view ? view.state : states.get(id));
function change(id: string, spec: TransactionSpec) {
  if (shown === id && view) return view.dispatch(spec);
  const state = states.get(id);
  if (!state) return;
  // Without a view nobody else says that it is not what was saved.
  const next = state.update(spec).state;
  const base = bases.get(id);
  states.set(id, next);
  if (next.doc !== state.doc && base) markDirty(id, !next.doc.eq(base));
}

function make(id: string, whole: string): EditorState {
  const mark = whole.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = whole.slice(mark.length);
  const end = endOf(text);
  const path = fileOf(id)?.path ?? "";
  const state = EditorState.create({
    doc: text,
    extensions: [
      end === "mixed" ? EditorState.lineSeparator.of("\n") : [],
      indentUnit.of(unitOf(text)),
      EditorState.tabSize.of(4),
      EditorState.readOnly.of(fileOf(id)?.readOnly ?? false),
      EditorState.allowMultipleSelections.of(true),
      lineNumbers(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      search({ top: true }),
      syntaxHighlighting(colors),
      language.of([]),
      helping.of(lent.get(id) ?? []),
      words(),
      EditorView.contentAttributes.of({ "aria-label": path, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
      keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (void saveFile(id), true) }, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
      EditorView.domEventHandlers({ contextmenu }),
      EditorView.updateListener.of((update) => {
        if (shown !== id) return;
        states.set(id, update.state);
        const base = bases.get(id);
        if (update.docChanged && base) markDirty(id, !update.state.doc.eq(base));
        if (update.docChanged || update.selectionSet || update.transactions.some((one) => one.effects.some((effect) => effect.is(setDiagnosticsEffect)))) tell(update.state);
      }),
    ],
  });
  bases.set(id, state.doc);
  bodies.set(id, {
    text: () => {
      const doc = current(id)?.doc.toString() ?? text;
      return mark + (end === "\r\n" ? doc.replaceAll("\n", end) : doc);
    },
    saved: (text) => {
      const state = current(id);
      if (!state) return;
      bases.set(id, state.toText(text.slice(mark.length)));
      markDirty(id, !state.doc.eq(bases.get(id)!));
      // Undoing what is written from now on stops here first, at what was saved.
      change(id, { annotations: isolateHistory.of("full") });
      helper.saved(id);
    },
    replace: (text) => {
      const state = current(id);
      if (!state) return;
      const next = text.slice(text.startsWith("\uFEFF") ? 1 : 0);
      if (endOf(next) !== end || next.length + mark.length !== text.length) {
        const again = make(id, text);
        states.set(id, again);
        if (shown === id) view?.setState(again), tell(again);
        void speak(id);
        return markDirty(id, false);
      }
      // Only what is different changes, so that the cursor and what is folded stay where they were.
      const doc = state.toText(next);
      const [was, now] = [state.doc.toString(), doc.toString()];
      let from = 0;
      while (from < was.length && from < now.length && was[from] === now[from]) from++;
      let rest = 0;
      while (rest < was.length - from && rest < now.length - from && was[was.length - 1 - rest] === now[now.length - 1 - rest]) rest++;
      bases.set(id, doc);
      change(id, { changes: { from, to: was.length - rest, insert: doc.slice(from, now.length - rest) } });
      markDirty(id, false);
    },
  });
  return state;
}
/** The colours of its language, which arrive after the text; and others when it changes its name. */
export async function speak(id: string) {
  const found = LanguageDescription.matchFilename(languages, fileOf(id)?.path.split("/").pop() ?? "");
  const support = await found?.load().catch(() => undefined);
  change(id, { effects: language.reconfigure(support ?? []) });
}
function tell(state: EditorState) {
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  const found = { error: 0, warning: 0, info: 0, hint: 0 };
  forEachDiagnostic(state, (one) => found[one.severity]++);
  onMove({ line: line.number, column: main.head - line.from + 1, chosen: main.to - main.from, errors: found.error, warnings: found.warning });
}
/** What is done with text, and what is known of what is under the pointer. */
function contextmenu(event: MouseEvent, view: EditorView) {
  const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
  const { main } = view.state.selection;
  if (at !== null && (main.empty || at < main.from || at > main.to)) view.dispatch({ selection: { anchor: at } });
  const { from, to, empty } = view.state.selection.main;
  const fixed = view.state.readOnly;
  const on = (run: () => void) => () => (view.focus(), run());
  const help = helper.entries();
  event.preventDefault();
  openMenu({ x: event.clientX, y: event.clientY }, [
    ...help,
    ...(help.length > 0 ? ["-" as const] : []),
    { label: t("Cortar", "Cut"), disabled: empty || fixed, run: on(() => document.execCommand("cut")) },
    { label: t("Copiar", "Copy"), disabled: empty, run: on(() => void navigator.clipboard.writeText(view.state.sliceDoc(from, to))) },
    { label: t("Pegar", "Paste"), disabled: fixed, run: on(() => void paste()) },
    { label: t("Seleccionar todo", "Select all"), run: on(() => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })) },
  ]);
  return true;
}

// --- For `help.ts` -----------------------------------------------------------------------------------

export const viewOf = (id: string) => (shown === id ? view : null);
export const idShown = () => shown;
export const docOf = (id: string) => current(id)?.doc;
/** Its text, ready to be changed without being in front. */
export function ready(id: string) {
  const text = textOf(id);
  if (!states.has(id) && text !== undefined) states.set(id, make(id, text));
  return states.has(id);
}
export { change };
export function lend(id: string, what: Extension | null) {
  if ((lent.get(id) ?? null) === what) return;
  if (what) lent.set(id, what);
  else lent.delete(id);
  change(id, { effects: [helping.reconfigure(what ?? []), setDiagnosticsEffect.of([])] });
}

export function mount(parent: HTMLElement, moved: typeof onMove): () => void {
  onMove = moved;
  view = new EditorView({ parent });
  return () => {
    keep();
    shown = null;
    view?.destroy();
    view = null;
  };
}
function keep() {
  if (!view || !shown || !fileOf(shown)) return;
  states.set(shown, view.state);
  scrolls.set(shown, view.scrollSnapshot());
}
/** Puts a file in front. The others wait with their cursor, their history and where they were. */
export function put(id: string) {
  if (!view) return;
  for (const old of states.keys()) if (!fileOf(old)) for (const map of [states, scrolls, bases, lent]) map.delete(old);
  if (shown === id) return;
  keep();
  const text = textOf(id);
  if (!states.has(id) && text === undefined) return;
  const state = states.get(id) ?? make(id, text ?? "");
  states.set(id, state);
  // Meanwhile it is neither of the two: whoever asks for a text while they change places takes the one that is kept.
  shown = null;
  view.setState(state);
  shown = id;
  const scroll = scrolls.get(id);
  if (scroll) view.dispatch({ effects: scroll });
  tell(state);
}
export function go(line: number | null) {
  if (!view) return;
  if (line !== null) {
    const at = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines))).from;
    view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: "center" }) });
  }
  view.focus();
  useEditor.setState({ jump: null });
}
let styled = false;
/** The editor brings its colours the first time there is one, and there may be none yet. */
function style() {
  if (styled) return;
  styled = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(colors.module?.getRules() ?? "");
  document.adoptedStyleSheets.push(sheet);
}
/** The colours of the editor in a piece of code outside it. */
export async function paintCode(code: HTMLElement, name: string) {
  const text = code.textContent ?? "";
  if (text.length > 100_000) return;
  const support = await LanguageDescription.matchLanguageName(languages, name, true)?.load().catch(() => undefined);
  if (!support || code.textContent !== text) return;
  const parts: (Node | string)[] = [];
  let at = 0;
  highlightTree(support.language.parser.parse(text), colors, (from, to, className) => {
    if (from > at) parts.push(text.slice(at, from));
    parts.push(Object.assign(document.createElement("span"), { className, textContent: text.slice(from, to) }));
    at = to;
  });
  style();
  code.replaceChildren(...parts, text.slice(at));
}
export const find = () => view && openSearchPanel(view);
/** What is chosen, with the lines it takes; or nothing. */
export function chosen(): { text: string; from: number; to: number } | null {
  if (!view) return null;
  const { main } = view.state.selection;
  if (main.empty) return null;
  return { text: view.state.sliceDoc(main.from, main.to), from: view.state.doc.lineAt(main.from).number, to: view.state.doc.lineAt(main.to).number };
}
