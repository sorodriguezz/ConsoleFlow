import { acceptCompletion } from "@codemirror/autocomplete";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { lintGutter, nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { formatDocument, hoverTooltips, LSPClient, LSPPlugin, serverCompletion, serverDiagnostics, signatureHelp, Workspace, type WorkspaceFile } from "@codemirror/lsp-client";
import { ChangeSet, type Extension, Prec, Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type * as lsp from "vscode-languageserver-protocol";
import { create } from "zustand";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { editsOf, langOf, onlyShape, pathOf, uriOf } from "../lib/langs";
import { isMac } from "../lib/platform";
import { readFar } from "../lib/remote";
import { absolute, fileOf, load, look, openBehind, openInEditor, saveFile, useEditor, within } from "../state/editor";
import { settings, useSettings } from "../state/settings";
import { askText, openDialog, toast, useWorkspace } from "../state/workspace";
import { change, docOf, helper, idShown, lend, ready, viewOf } from "./code";
import { showFile } from "./files";
import type { Entry } from "./Menu";

/**
 * The editor and the programs that know a language (`lang.rs`). There is one of each for every project of its language,
 * shared by its files, and it lives while any of them is open. A file stays open for it while it has a tab: that way it
 * knows what is not saved yet in the ones that are not in front.
 */
interface Shown {
  id: string;
  root: string;
  program: string;
  phase: "starting" | "ready" | "failed";
  /** What it is doing before it can answer, or why it is not there any more. */
  says: string;
}
interface Store {
  servers: Record<string, Shown>;
  /** Of each open file, who helps with it, or who could if the user lets it. */
  of: Record<string, { key: string } | { ask: string }>;
}
export const useHelp = create<Store>(() => ({ servers: {}, of: {} }));

interface Server {
  key: string;
  root: string;
  client: LSPClient;
  desk: Desk;
  stop: () => void;
  idle: ReturnType<typeof setTimeout> | null;
}
const servers = new Map<string, Server>();
const show = (key: string, next: Partial<Shown> | null) =>
  useHelp.setState((s) => {
    const all = { ...s.servers };
    if (next) all[key] = { ...all[key], ...next };
    else delete all[key];
    return { servers: all };
  });
const note = (id: string, next: Store["of"][string] | null) =>
  useHelp.setState((s) => {
    if (JSON.stringify(s.of[id] ?? null) === JSON.stringify(next)) return s;
    const of = { ...s.of };
    if (next) of[id] = next;
    else delete of[id];
    return { of };
  });

// --- What each one has open --------------------------------------------------------------------------

interface Paper extends WorkspaceFile {
  view: EditorView | null;
  /** What was said of it while it was not in front. */
  late: lsp.PublishDiagnosticsParams | null;
}
class Desk extends Workspace {
  files: Paper[] = [];
  root = "";
  /** They start again from where they were: a version is never said twice. */
  private versions = new Map<string, number>();
  private next(uri: string) {
    const now = (this.versions.get(uri) ?? -1) + 1;
    this.versions.set(uri, now);
    return now;
  }
  private paper(uri: string) {
    return this.files.find((one) => one.uri === uri);
  }

  syncFiles() {
    const all: { file: Paper; prevDoc: Text; changes: ChangeSet }[] = [];
    for (const file of this.files) {
      const plugin = file.view && LSPPlugin.get(file.view);
      // The one of another file, while a name changes and there are two.
      if (plugin && plugin.uri !== file.uri) continue;
      const now = plugin ? plugin.view.state.doc : docOf(idOf(this.root, file.uri) ?? "");
      if (!now || now === file.doc || now.eq(file.doc)) continue;
      const changes = plugin ? plugin.unsyncedChanges : ChangeSet.of({ from: 0, to: file.doc.length, insert: now }, file.doc.length);
      all.push({ file, prevDoc: file.doc, changes });
      file.doc = now;
      file.version = this.next(file.uri);
      plugin?.clear();
    }
    return all;
  }
  openFile(uri: string, languageId: string, view: EditorView) {
    const was = this.paper(uri);
    if (!was) return this.add(uri, languageId, view.state.doc, view);
    // It may have changed while it was behind.
    this.client.sync();
    was.view = view;
    const { late } = was;
    was.late = null;
    if (late) setTimeout(() => was.view === view && problems.notificationHandlers?.["textDocument/publishDiagnostics"](this.client, late));
  }
  add(uri: string, languageId: string, doc: Text, view: EditorView | null = null) {
    const file: Paper = { uri, languageId, doc, version: this.next(uri), view, late: null, getView: () => file.view };
    this.files.push(file);
    this.client.didOpen(file);
  }
  /** Its text is not in front any more. It is still open: `tidy` closes the ones without a tab. */
  closeFile(uri: string) {
    const file = this.paper(uri);
    if (!file) return;
    this.client.sync();
    file.view = null;
  }
  tidy() {
    for (const file of this.files) if (!file.view && !idOf(this.root, file.uri)) this.client.didClose(file.uri);
    this.files = this.files.filter((file) => file.view || idOf(this.root, file.uri));
  }
}
const idOf = (root: string, uri: string) => useEditor.getState().files.find((one) => one.root === root && uriOf(absolute(one)) === uri)?.id;

const problems = serverDiagnostics();
const TOLD: Extension = [
  // Only its own: it says the words of the language too.
  serverCompletion({ override: true }),
  hoverTooltips({ hoverTime: 350 }),
  signatureHelp(),
  lintGutter(),
  // With the mouse, the second cursor is put with ⌥, as ⌘ goes to where a name is defined.
  EditorView.clickAddsSelectionRange.of((event) => event.altKey),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || event.altKey || event.shiftKey || !(isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey)) return false;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (at === null) return false;
      event.preventDefault();
      view.dispatch({ selection: { anchor: at } });
      view.focus();
      void define(view);
      return true;
    },
  }),
  Prec.high(
    keymap.of([
      { key: "Tab", run: acceptCompletion },
      { key: "F12", preventDefault: true, run: (view) => (void define(view), true) },
      { key: "Shift-F12", preventDefault: true, run: (view) => (void uses(view), true) },
      { key: "F2", preventDefault: true, run: (view) => (void rename(view), true) },
      { key: "Shift-Alt-f", preventDefault: true, run: (view) => (format(view), true) },
      { key: "F8", preventDefault: true, run: nextDiagnostic },
      { key: "Shift-F8", preventDefault: true, run: previousDiagnostic },
      isMac() ? { key: "Ctrl--", preventDefault: true, run: () => (void back(), true) } : { key: "Alt-ArrowLeft", preventDefault: true, run: () => (void back(), true) },
    ]),
  ),
];

// --- Starting and stopping them ----------------------------------------------------------------------

/** What is asked by them and not by the editor. Whoever asks for something that is not here is told that it is not. */
const ANSWERS: Record<string, (params: { items?: unknown[] }) => unknown> = {
  "workspace/configuration": ({ items }) => (items ?? []).map(() => null),
  "client/registerCapability": () => null,
  "client/unregisterCapability": () => null,
  "window/workDoneProgress/create": () => null,
  "window/showMessageRequest": () => null,
  "workspace/applyEdit": () => ({ applied: false }),
};
/** They only format when they are told so before anything else. */
const FORMATS = new Set(["html", "css", "json"]);

function start(key: string, root: string, base: string, path: string, id: string, program: string): Server {
  const session = crypto.randomUUID();
  const work = new Map<string | number, string>();
  let hear: (message: string) => void = () => {};
  let over = false;
  // One after the other: they are only right in the order they were written.
  let sent: Promise<unknown> = new Promise<void>((begun, failed) =>
    ipc
      .langStart({ session, root, path, id }, (said) => {
        if (over) return;
        if ("ended" in said) return fail(said.ended);
        const message = JSON.parse(said.message) as { id?: string | number; method?: string; params?: { items?: unknown[] } };
        const answer = message.id !== undefined && message.method ? ANSWERS[message.method] : undefined;
        if (answer) return send(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answer(message.params ?? {}) }));
        hear(said.message);
      })
      .then(begun, (error) => (fail(errorText(error)), failed(error))),
  );
  const send = (message: string) => {
    sent = sent.then(() => (over ? undefined : ipc.langSend(session, message)));
    sent.catch(() => {});
  };
  const leave = () => {
    over = true;
    if (server.idle) clearTimeout(server.idle);
    servers.delete(key);
    void ipc.langStop(session).catch(() => {});
    for (const one of useEditor.getState().files) if (mine.get(one.id)?.key === key) release(one.id);
  };
  // It is not started again by itself: whatever ended it is still there.
  const fail = (why: string) => {
    if (over) return;
    leave();
    show(key, { phase: "failed", says: why });
    for (const file of server.desk.files) {
      const one = idOf(root, file.uri);
      if (one) note(one, { key });
    }
  };
  const desk = { now: null as Desk | null };
  const client = new LSPClient({
    rootUri: uriOf(base),
    timeout: 30_000,
    sanitizeHTML: onlyShape,
    highlightLanguage: (name) => LanguageDescription.matchLanguageName(languages, name)?.support?.language ?? null,
    initializationOptions: FORMATS.has(id) ? { provideFormatter: true } : undefined,
    workspace: (client) => (desk.now = new Desk(client)),
    notificationHandlers: {
      "$/progress": (_, { token, value }: { token: string | number; value: { kind: string; title?: string } }) => {
        if (value.kind === "end") work.delete(token);
        else work.set(token, value.title ?? work.get(token) ?? "");
        show(key, { says: [...work.values()].at(-1) ?? "" });
        return true;
      },
      "window/logMessage": () => true,
      "window/showMessage": (_, { type, message }: lsp.ShowMessageParams) => (type === 1 && toast(`${program}: ${message.slice(0, 240)}`), true),
      "textDocument/publishDiagnostics": (_, params: lsp.PublishDiagnosticsParams) => {
        const file = desk.now?.files.find((one) => one.uri === params.uri);
        if (!file || file.view) return false;
        file.late = params;
        return true;
      },
    },
    extensions: [
      {
        clientCapabilities: {
          window: { workDoneProgress: true },
          workspace: { configuration: true, workspaceEdit: { documentChanges: true } },
          textDocument: { synchronization: { didSave: true }, definition: { linkSupport: true } },
        },
      },
      problems,
      TOLD,
    ],
  });
  const server: Server = { key, root, client, desk: desk.now as Desk, stop: () => (leave(), show(key, null)), idle: null };
  server.desk.root = root;
  servers.set(key, server);
  show(key, { id, root, program, phase: "starting", says: "" });
  client.connect({ send, subscribe: (to) => (hear = to), unsubscribe: () => (hear = () => {}) });
  client.initializing.then(
    () => over || show(key, { phase: "ready" }),
    (error) => fail(errorText(error)),
  );
  return server;
}

/** What each file was lent, to lend it only once. */
const mine = new Map<string, { key: string; uri: string }>();
function release(id: string) {
  mine.delete(id);
  lend(id, null);
  note(id, null);
}
const allowed = (root: string) => settings().codeHelp === "on" || (settings().codeHelp === "ask" && settings().codeHelpIn[root] === true);

/** Whether there is one is asked again after a while: it may have been installed meanwhile. */
const places = new Map<string, { at: number; found: ReturnType<typeof ipc.langFind> }>();
function placeOf(root: string, path: string, id: string) {
  const key = `${id}\n${root}\n${path}`;
  const was = places.get(key);
  if (was && Date.now() - was.at < 30_000) return was.found;
  const found = ipc.langFind(root, path, id).catch(() => null);
  places.set(key, { at: Date.now(), found });
  return found;
}

/** Gives a file the help there is for it. Called when it comes to the front, and from time to time while it is there. */
export async function help(id: string) {
  const file = fileOf(id);
  const lang = file && !readFar(file.root) ? langOf(file.path) : null;
  if (!file || !lang || settings().codeHelp === "off" || (settings().codeHelp === "ask" && settings().codeHelpIn[file.root] === false)) return release(id);
  const uri = uriOf(absolute(file));
  const has = mine.get(id);
  if (has?.uri === uri && servers.has(has.key)) return;
  const place = await placeOf(file.root, file.path, lang.id);
  // Its tab may have been closed, or have another name, while it was looked for.
  if (fileOf(id)?.path !== file.path) return;
  if (!place) return release(id);
  if (!allowed(file.root)) return settings().codeHelp === "ask" && settings().codeHelpIn[file.root] === undefined ? note(id, { ask: place.program }) : release(id);
  const key = `${lang.id}\n${place.base}`;
  if (useHelp.getState().servers[key]?.phase === "failed") return note(id, { key });
  const server = servers.get(key) ?? start(key, file.root, place.base, file.path, lang.id, place.program);
  mine.set(id, { key, uri });
  note(id, { key });
  lend(id, server.client.plugin(uri, lang.language));
  rest();
}
export function again(key: string, id: string) {
  show(key, null);
  void help(id);
}

const LONG = 10 * 60_000;
/** One that nobody uses ends: soon without any file open, and after a while when they are of a project that is not seen. */
function rest() {
  for (const server of servers.values()) {
    server.desk.tidy();
    const used = server.desk.files.some((file) => file.view) || (idShown() !== null && mine.get(idShown() ?? "")?.key === server.key);
    if (used && server.idle) {
      clearTimeout(server.idle);
      server.idle = null;
    } else if (!used && !server.idle) server.idle = setTimeout(server.stop, server.desk.files.length > 0 ? LONG : 60_000);
  }
}
useEditor.subscribe((s, was) => {
  if (s.files === was.files && s.active === was.active) return;
  for (const id of mine.keys()) if (!fileOf(id)) mine.delete(id);
  for (const id of Object.keys(useHelp.getState().of)) if (!fileOf(id)) note(id, null);
  // After whoever draws it has put it in front.
  setTimeout(rest, 500);
});
useSettings.subscribe((s, was) => {
  if (s.settings.codeHelp === was.settings.codeHelp && s.settings.codeHelpIn === was.settings.codeHelpIn) return;
  for (const server of [...servers.values()]) if (!allowed(server.root)) server.stop();
  const front = idShown();
  if (front) void help(front);
});

/** Files that others write, agents above all: not all of these programs look at the disk by themselves. */
let written = new Set<string>();
useWorkspace.subscribe((s, was) => {
  if (s.git === was.git) return;
  const now = new Set(Object.values(s.git).flatMap((one) => (one ? one.files.map((file) => `${file.state === "deleted" ? 3 : 2}${one.info.root.replace(/[\\/]$/, "")}/${file.path}`) : [])));
  const fresh = [...now].filter((one) => !written.has(one));
  // And the ones that are as they were again.
  const old = [...written].filter((one) => !now.has(one)).map((one) => `2${one.slice(1)}`);
  written = now;
  if (fresh.length + old.length > 0) touched([...fresh, ...old].map((one) => [one.slice(1), Number(one[0])]));
});
function touched(all: [string, number][]) {
  for (const { root, client } of servers.values()) {
    const changes = all.filter(([path]) => within(root, path)).map(([path, type]) => ({ uri: uriOf(path), type }));
    if (changes.length > 0) client.notification("workspace/didChangeWatchedFiles", { changes });
  }
}
helper.saved = (id) => {
  const file = fileOf(id);
  if (!file) return;
  const uri = uriOf(absolute(file));
  for (const { root, client, desk } of servers.values()) {
    if (root !== file.root || !desk.getFile(uri)) continue;
    client.sync();
    client.notification("textDocument/didSave", { textDocument: { uri } });
  }
  touched([[absolute(file), 2]]);
};

// --- What is asked of them ---------------------------------------------------------------------------

type Can = "definitionProvider" | "referencesProvider" | "renameProvider" | "documentFormattingProvider";
/** Who helps in this view, ready to be asked. */
function asked(view: EditorView, can: Can) {
  const plugin = LSPPlugin.get(view);
  const server = plugin && [...servers.values()].find((one) => one.client === plugin.client);
  if (!plugin || !server) return null;
  const { program = "", phase } = useHelp.getState().servers[server.key] ?? {};
  if (phase === "starting") return toast(t(`${program} se está preparando.`, `${program} is getting ready.`)), null;
  if (!plugin.client.serverCapabilities?.[can]) return toast(t(`${program} no sabe hacer eso.`, `${program} cannot do that.`)), null;
  // What is not saved in files that were never in front since it began.
  for (const one of useEditor.getState().files) {
    const lang = langOf(one.path);
    const doc = docOf(one.id);
    const uri = uriOf(absolute(one));
    if (one.dirty && one.root === server.root && lang && server.key.startsWith(`${lang.id}\n`) && doc && !server.desk.getFile(uri)) server.desk.add(uri, lang.language, doc);
  }
  plugin.client.sync();
  return { plugin, server, program };
}
const wrong = (program: string, error: unknown) => toast(`${program}: ${errorText(error).slice(0, 240)}`);
const wordAt = (view: EditorView) => {
  const at = view.state.wordAt(view.state.selection.main.head);
  return at ? view.state.sliceDoc(at.from, at.to) : "";
};
const offset = (doc: Text, { line, character }: lsp.Position) => {
  if (line >= doc.lines) return doc.length;
  const found = doc.line(line + 1);
  return Math.min(found.to, found.from + character);
};

/** Where one was before going somewhere, to come back. */
const trail: { id: string; at: number }[] = [];
async function goTo(root: string, uri: string, at: lsp.Position | number) {
  const path = pathOf(uri);
  if (!path) return;
  const inside = within(root, path);
  const line = typeof at === "number" ? null : at.line + 1;
  const front = idShown();
  const from = viewOf(front ?? "")?.state.selection.main.head;
  // One of a library is only looked at, unless it lives in the project.
  if (!inside || !(await openInEditor(root, inside).then(() => true, () => false))) return void showFile(path, t(`No se pudo abrir ${path}.`, `${path} could not be opened.`), line);
  const id = useEditor.getState().files.find((one) => one.root === root && one.path === inside)?.id;
  for (let left = 100; id && left > 0 && !viewOf(id); left--) await new Promise((next) => setTimeout(next, 30));
  const view = viewOf(id ?? "");
  if (!view) return;
  if (front && from !== undefined && typeof at !== "number") trail.push({ id: front, at: from });
  const head = typeof at === "number" ? Math.min(at, view.state.doc.length) : offset(view.state.doc, at);
  view.dispatch({ selection: { anchor: head }, effects: EditorView.scrollIntoView(head, { y: "center" }) });
  view.focus();
}
export async function back() {
  for (let one = trail.pop(); one; one = trail.pop()) {
    const file = fileOf(one.id);
    if (file) return goTo(file.root, uriOf(absolute(file)), one.at);
  }
}

const placeIn = (view: EditorView, plugin: LSPPlugin) => ({ textDocument: { uri: plugin.uri }, position: plugin.toPosition(view.state.selection.main.head) });
export async function define(view: EditorView) {
  const ask = asked(view, "definitionProvider");
  if (!ask) return;
  const { plugin, server, program } = ask;
  const here = placeIn(view, plugin);
  try {
    const told = await plugin.client.request<lsp.DefinitionParams, lsp.Definition | lsp.LocationLink[] | null>("textDocument/definition", here);
    const all = (Array.isArray(told) ? told : told ? [told] : []).map((one) => ("targetUri" in one ? { uri: one.targetUri, range: one.targetSelectionRange } : one));
    if (all.length === 0) return toast(t("No se encontró dónde se define.", "Where it is defined was not found."));
    const { uri, range } = all[0];
    const { line, character } = here.position;
    // Already there: what is wanted is the other way round.
    if (uri === plugin.uri && range.start.line === line && character >= range.start.character && character <= range.end.character && server.client.serverCapabilities?.referencesProvider) return uses(view);
    await goTo(server.root, uri, range.start);
  } catch (error) {
    wrong(program, error);
  }
}

export async function uses(view: EditorView) {
  const ask = asked(view, "referencesProvider");
  if (!ask) return;
  const { plugin, server, program } = ask;
  const name = wordAt(view);
  try {
    const told = (await plugin.client.request<lsp.ReferenceParams, lsp.Location[] | null>("textDocument/references", { ...placeIn(view, plugin), context: { includeDeclaration: true } })) ?? [];
    const texts = new Map<string, Text | null>();
    for (const uri of new Set(told.map((one) => one.uri))) {
      const path = within(server.root, pathOf(uri) ?? "");
      const open = server.desk.getFile(uri)?.doc;
      texts.set(uri, open ?? (path ? await ipc.fileRead(server.root, path, null).then((found) => (found ? Text.of(found.text.split(/\r\n?|\n/)) : null), () => null) : null));
    }
    const found = told.flatMap(({ uri, range }, at) => {
      const doc = texts.get(uri);
      const whole = pathOf(uri);
      if (!whole) return [];
      const line = range.start.line + 1;
      return [{ id: String(at), path: within(server.root, whole) ?? whole, line, text: doc && line <= doc.lines ? doc.line(line).text.trim().slice(0, 200) : name, go: () => void goTo(server.root, uri, range.start) }];
    });
    if (found.length === 0) return toast(t("No se encontró ningún uso.", "No use was found."));
    // Together by file, and in the order they are read.
    found.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    // Twice in a line is one place to go to.
    openDialog({ type: "uses", name, places: found.filter((one, at) => one.path !== found[at - 1]?.path || one.line !== found[at - 1]?.line) });
  } catch (error) {
    wrong(program, error);
  }
}

export async function rename(view: EditorView) {
  const ask = asked(view, "renameProvider");
  const name = wordAt(view);
  if (!ask || !name) return;
  const { plugin, server, program } = ask;
  const id = idShown();
  const here = placeIn(view, plugin);
  const next = (await askText({ title: t(`Cambiar el nombre de «${name}»`, `Rename “${name}”`), label: t("Nombre nuevo", "New name"), value: name, action: t("Cambiar", "Rename") }))?.trim();
  if (!next || next === name || !servers.has(server.key)) return;
  // A tab closed just now would be closed for the server in the middle of this, and look like a text that changed.
  server.desk.tidy();
  const before = plugin.client.workspaceMapping();
  try {
    const all = editsOf(await plugin.client.request<lsp.RenameParams, lsp.WorkspaceEdit | null>("textDocument/rename", { ...here, newName: next }));
    if (all.size === 0) return toast(t("No hay nada que cambiar.", "There is nothing to rename."));
    const papers: { id: string; edits: lsp.TextEdit[] }[] = [];
    for (const [uri, edits] of all) {
      const path = within(server.root, pathOf(uri) ?? "");
      // All or nothing: half a change of name is an error in every other place.
      if (!path) return toast(t(`También se usa fuera del proyecto (${pathOf(uri)}). No se cambió nada.`, `It is used outside the project too (${pathOf(uri)}). Nothing was changed.`));
      const one = await openBehind(server.root, path);
      await load(one);
      if (!ready(one)) return toast(t(`No se pudo abrir ${path}. No se cambió nada.`, `${path} could not be opened. Nothing was changed.`));
      if (!fileOf(one)?.dirty) await look(one);
      if (fileOf(one)?.readOnly) return toast(t(`${path} es de solo lectura. No se cambió nada.`, `${path} is read only. Nothing was changed.`));
      // It counted on a text that somebody has changed meanwhile.
      const [knew, now] = [before.getMapping(uri), docOf(one)];
      if (!now || (knew && (!knew.empty || !server.desk.getFile(uri)?.doc.eq(now)))) return toast(t(`${path} cambió mientras tanto. No se cambió nada: prueba otra vez.`, `${path} changed meanwhile. Nothing was changed: try again.`));
      const lang = langOf(path);
      if (lang && !server.desk.getFile(uri)) server.desk.add(uri, lang.language, now);
      papers.push({ id: one, edits });
    }
    for (const { id, edits } of papers) {
      const doc = docOf(id) as Text;
      change(id, { changes: edits.map((one) => ({ from: offset(doc, one.range.start), to: offset(doc, one.range.end), insert: one.newText })), userEvent: "rename" });
    }
    plugin.client.sync();
    viewOf(id ?? "")?.focus();
    if (papers.length > 1)
      toast(t(`«${name}» ahora es «${next}» en ${papers.length} archivos, sin guardar.`, `“${name}” is now “${next}” in ${papers.length} files, not saved.`), {
        label: t("Guardarlos", "Save them"),
        run: () => void (async () => { for (const one of papers) await saveFile(one.id); })(),
      });
  } catch (error) {
    wrong(program, error);
  } finally {
    before.destroy();
  }
}
export const format = (view: EditorView) => asked(view, "documentFormattingProvider") && !view.state.readOnly && formatDocument(view);

helper.entries = (): Entry[] => {
  const view = viewOf(idShown() ?? "");
  const plugin = view && LSPPlugin.get(view);
  const can = plugin?.client.serverCapabilities;
  if (!view || !can) return [];
  const word = wordAt(view) !== "";
  const all: [Can, Entry][] = [
    ["definitionProvider", { label: t("Ir a la definición", "Go to definition"), key: "F12", disabled: !word, run: () => void define(view) }],
    ["referencesProvider", { label: t("Ver dónde se usa", "See where it is used"), key: isMac() ? "⇧F12" : "Shift+F12", disabled: !word, run: () => void uses(view) }],
    ["renameProvider", { label: t("Cambiar el nombre…", "Rename…"), key: "F2", disabled: !word || view.state.readOnly, run: () => void rename(view) }],
    ["documentFormattingProvider", { label: t("Dar formato al archivo", "Format the file"), key: isMac() ? "⇧⌥F" : "Shift+Alt+F", disabled: view.state.readOnly, run: () => void format(view) }],
  ];
  const here = all.filter(([one]) => can[one]).map(([, entry]) => entry);
  if (trail.some((one) => fileOf(one.id))) here.push({ label: t("Volver adonde estaba", "Back to where I was"), key: isMac() ? "⌃-" : "Alt+←", run: () => void back() });
  return here;
};
/** Goes to the next thing that is wrong. */
export function nextProblem() {
  const view = viewOf(idShown() ?? "");
  if (view) (view.focus(), nextDiagnostic(view));
}
