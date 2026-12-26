import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type StateEffect, type TransactionSpec, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { t } from "../lib/i18n";
import { bodies, fileOf, markDirty, saveFile, textOf, useEditor } from "../state/editor";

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
  });

const states = new Map<string, EditorState>();
const scrolls = new Map<string, StateEffect<unknown>>();
const bases = new Map<string, Text>();
const language = new Compartment();
let view: EditorView | null = null;
let shown: string | null = null;
let onMove: (at: { line: number; column: number; chosen: number }) => void = () => {};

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
  if (state) states.set(id, state.update(spec).state);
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
      words(),
      EditorView.contentAttributes.of({ "aria-label": path, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
      keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (void saveFile(id), true) }, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
      EditorView.updateListener.of((update) => {
        if (shown !== id) return;
        states.set(id, update.state);
        const base = bases.get(id);
        if (update.docChanged && base) markDirty(id, !update.state.doc.eq(base));
        if (update.docChanged || update.selectionSet) tell(update.state);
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
    },
    replace: (text) => {
      const state = current(id);
      if (!state) return;
      const next = text.slice(text.startsWith("\uFEFF") ? 1 : 0);
      if (endOf(next) !== end || next.length + mark.length !== text.length) {
        const again = make(id, text);
        states.set(id, again);
        if (shown === id) view?.setState(again);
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
  onMove({ line: line.number, column: main.head - line.from + 1, chosen: main.to - main.from });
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
  for (const old of states.keys()) if (!fileOf(old)) for (const map of [states, scrolls, bases]) map.delete(old);
  if (shown === id) return;
  keep();
  const text = textOf(id);
  if (!states.has(id) && text === undefined) return;
  const state = states.get(id) ?? make(id, text ?? "");
  states.set(id, state);
  shown = id;
  view.setState(state);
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
export const find = () => view && openSearchPanel(view);
/** What is chosen, with the lines it takes; or nothing. */
export function chosen(): { text: string; from: number; to: number } | null {
  if (!view) return null;
  const { main } = view.state.selection;
  if (main.empty) return null;
  return { text: view.state.sliceDoc(main.from, main.to), from: view.state.doc.lineAt(main.from).number, to: view.state.doc.lineAt(main.to).number };
}
