import { create } from "zustand";
import { ipc } from "../lib/ipc";
import { palette } from "../lib/theme";
import { correct, BUILTINS } from "../term/fix";
import { type Kind, read } from "../term/line";
import { askedBy, type Offered, sift, type Source } from "../term/specs";
import { type Block, terms, type Typed } from "../term/term";
import { mayKeep } from "./history";
import { accentIn, settings, shownTheme, useSettings } from "./settings";
import { activePane, listeners, type Pane, projectOf, useWorkspace } from "./workspace";

/** Help while a command is written: what comes next in grey, its colours, the options of a program with Tab, and what
 *  was meant when it failed. All of it is around the shell and none of it runs anything: the shell gets letters only
 *  when somebody takes what is offered. It needs a shell that says where its prompt ends (`shell_integration.rs`). */

interface Menu {
  pane: string;
  /** Where the word it completes starts. */
  from: number;
  typed: string;
  all: Offered[];
  shown: Offered[];
  at: number;
}
export const useAssist = create<{ menu: Menu | null }>(() => ({ menu: null }));
export const closeMenu = () => useAssist.getState().menu && useAssist.setState({ menu: null });
export const pointAt = (at: number) => useAssist.setState(({ menu }) => ({ menu: menu && { ...menu, at } }));

interface Here {
  typed: Typed | null;
  /** What the last command was meant to be. */
  fix: string | null;
  /** What is in grey now, whole. */
  next: string;
}
const here = new Map<string, Here>();
const of = (id: string): Here => here.get(id) ?? (here.set(id, { typed: null, fix: null, next: "" }), here.get(id)!);

// --- What there is ---------------------------------------------------------------------------------

const programs = { names: new Set<string>(BUILTINS), at: 0 };
/** Read again now and then: something may have been installed meanwhile. */
function lookForPrograms(): Promise<void> {
  if (Date.now() - programs.at < 60_000) return Promise.resolve();
  programs.at = Date.now();
  return ipc.offers("", "programs").then((all) => {
    programs.names = new Set([...BUILTINS, ...all.map((one) => one.name)]);
    for (const [id, { typed }] of here) if (typed) paint(id, typed);
  }, () => {});
}
/** The ones that worked here, which may be an alias or a function that no folder has. */
const used = new Set<string>();

// --- Colours ---------------------------------------------------------------------------------------

const COLORS: Partial<Record<Kind, string>> = { command: "--code-name", keyword: "--code-keyword", operator: "--code-keyword", option: "--code-type", string: "--code-string", variable: "--code-number", comment: "--dim" };
let colors: { of: unknown; accent: string; high: boolean; all: Record<string, string> } | null = null;
function color(kind: Kind): string | undefined {
  const [theme, accent, high] = [shownTheme(), accentIn(useSettings.getState()), settings().highContrast];
  if (colors?.of !== theme || colors.accent !== accent || colors.high !== high) colors = { of: theme, accent, high, all: palette(theme, accent, high) };
  return colors.all[COLORS[kind] ?? ""];
}
function paint(id: string, typed: Typed) {
  const term = terms.get(id);
  // A shell that has its own colours is left with them.
  if (!term || !settings().colorize || typed.painted) return term?.color("", []);
  const known = (name: string) => programs.names.has(name) || used.has(name) || /[\\/]/.test(name);
  const { spans } = read(typed.text);
  term.color(
    typed.text,
    spans.flatMap(({ from, to, kind }) => {
      const shade = kind === "command" && !known(typed.text.slice(from, to)) ? undefined : color(kind);
      return shade ? [{ from, to, color: shade }] : [];
    }),
  );
}

// --- What comes next, in grey ----------------------------------------------------------------------

const offerable = (command: string) => !/[\n\r]|\[•••\]/.test(command) && mayKeep(command, settings().historyExclude);
/** The last thing that was run and starts like this: in this terminal, or in another one of the project. */
function fromSessions(pane: Pane, start: string): string | undefined {
  const others = Object.values(useWorkspace.getState().panes).filter((one) => one.id !== pane.id && one.projectId === pane.projectId && !one.remote);
  const fits = (block: Block) => block.command.startsWith(start) && block.command.length > start.length && block.exit !== 127 && offerable(block.raw);
  const last = (id: string) => terms.get(id)?.snapshot().blocks.findLast(fits);
  const mine = last(pane.id);
  if (mine) return mine.command;
  return others.map((one) => last(one.id)).filter((one) => one !== undefined).sort((a, b) => b.startedAt - a.startedAt)[0]?.command;
}

let turn = 0;
async function suggest(pane: Pane) {
  const mine = ++turn;
  const term = terms.get(pane.id);
  const { typed, fix } = of(pane.id);
  if (!term) return;
  const show = (whole: string, note = "") => {
    const start = of(pane.id).typed?.text ?? "";
    of(pane.id).next = whole;
    term.shadow(whole.slice(start.length), note);
  };
  if (!typed?.atEnd || useAssist.getState().menu?.pane === pane.id) return show("");
  const { text } = typed;
  if (settings().correct && fix && fix.startsWith(text) && fix !== text) return show(fix, "→");
  if (!settings().suggest || !text.trim() || /^\s/.test(text)) return show("");
  const { next } = of(pane.id);
  const found = fromSessions(pane, text);
  if (found) return show(found);
  // What was offered a letter ago, until the answer comes: it does not blink.
  show(next.startsWith(text) && next !== text ? next : "");
  const project = projectOf(pane.projectId);
  // Only from where the user said that commands may be remembered.
  if (!project || !(project.prefs.history ?? settings().historyDefault)) return;
  const all = await ipc.historySuggest(project.id, text, 6).catch(() => []);
  if (mine !== turn || of(pane.id).typed?.text !== text) return;
  show(all.find((one) => one.lastExit !== 127 && offerable(one.command))?.command ?? "");
}

// --- What was meant --------------------------------------------------------------------------------

async function think(pane: Pane, block: Block) {
  const mine = of(pane.id);
  mine.fix = null;
  const name = read(block.command).words.find((word) => word.kind === "command");
  if (name && !name.odd && block.exit !== 127) used.add(name.text);
  if (!block.exit || !settings().correct || pane.remote) return;
  const output = terms.get(pane.id)?.textOf(block, 200) ?? "";
  await lookForPrograms();
  const scripts = /script|not found\. Did you mean/i.test(output) ? await ipc.offers(block.cwd, "scripts").catch(() => []) : [];
  mine.fix = correct(block.command, block.exit, output, { programs: programs.names, used, scripts: scripts.map((one) => one.name) });
  if (mine.fix && mine.typed) void suggest(pane);
}

// --- The menu --------------------------------------------------------------------------------------

/** `path` of the repository, said from the folder where the shell is. */
export function fromFolder(root: string, cwd: string, path: string): string {
  const parts = (text: string) => text.replaceAll("\\", "/").split("/").filter(Boolean);
  const [at, whole] = [parts(cwd), [...parts(root), ...parts(path)]];
  let same = 0;
  while (same < at.length && same < whole.length - 1 && at[same] === whole[same]) same++;
  return [...at.slice(same).map(() => ".."), ...whole.slice(same)].join("/");
}
async function ask(source: Source, cwd: string): Promise<Offered[]> {
  if (source === "hosts") {
    const { hosts } = await ipc.sshLook();
    return [...hosts.map((one) => ({ name: one.alias, about: one.address })), ...settings().remotes.map((one) => ({ name: `${one.user && `${one.user}@`}${one.host}`, about: one.name }))];
  }
  if (source === "changed") {
    const found = await ipc.gitStatus(cwd);
    return (found?.[1] ?? []).map((one) => ({ name: fromFolder(found![0].root, cwd, one.path), about: one.state }));
  }
  return ipc.offers(cwd, source);
}
let asking = 0;
async function openMenu(pane: Pane, line: string) {
  const asked = askedBy(line);
  const term = terms.get(pane.id);
  if (!asked || !term) return;
  const mine = ++asking;
  const cwd = term.snapshot().cwd || pane.cwd;
  const more = await Promise.all(asked.sources.map((source) => ask(source, cwd).catch(() => [])));
  if (mine !== asking) return;
  const now = askedBy(of(pane.id).typed?.text ?? "");
  // Something else was written meanwhile.
  if (!now || now.from !== asked.from) return;
  // What there is here goes before what is always the same.
  const all = [...more.flat(), ...asked.offered];
  const shown = sift(all, now.typed);
  if (shown.length === 0) return term.write("\t");
  if (shown.length === 1) return void take(pane, shown[0], now.typed);
  useAssist.setState({ menu: { pane: pane.id, from: now.from, typed: now.typed, all, shown, at: 0 } });
  term.shadow("");
}
/** Writes the rest of it. One that does not start like what was typed takes its place. */
async function take(pane: Pane, { name }: Offered, typed: string) {
  closeMenu();
  const safe = /^[\w@%+=:,./~-]+$/.test(name) ? name : await ipc.quotePaths(pane.profile.program, [name]).catch(() => null);
  const term = terms.get(pane.id);
  if (safe === null || !term) return;
  term.write(safe.startsWith(typed) ? `${safe.slice(typed.length)} ` : `${"\x7f".repeat([...typed].length)}${safe} `);
  term.focus();
}
export function takeAt(at: number) {
  const { menu } = useAssist.getState();
  const pane = menu && useWorkspace.getState().panes[menu.pane];
  if (menu && pane && menu.shown[at]) void take(pane, menu.shown[at], menu.typed);
}

// --- Keys and changes ------------------------------------------------------------------------------

const alone = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
function press(pane: Pane, event: KeyboardEvent): boolean {
  const { menu } = useAssist.getState();
  if (menu?.pane === pane.id && alone(event)) {
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (by) {
      const last = menu.shown.length - 1;
      pointAt(Math.abs(by) === 1 ? (menu.at + by + last + 1) % (last + 1) : Math.max(0, Math.min(last, menu.at + by)));
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      // Whoever writes fast may have typed another letter that is not on screen yet.
      void terms.get(pane.id)?.caughtUp().then(() => takeAt(useAssist.getState().menu?.at ?? 0));
      return true;
    }
    if (event.key === "Escape") return closeMenu(), void suggest(pane), true;
  }
  const term = terms.get(pane.id);
  if (event.key === "Tab" && alone(event) && settings().complete && term?.behind) {
    void term.caughtUp().then(() => {
      const now = of(pane.id).typed;
      if (now?.atEnd && askedBy(now.text)) void openMenu(pane, now.text);
      else term.write("\t");
    });
    return true;
  }
  const { typed, next } = of(pane.id);
  if (!typed?.atEnd || !term || term.behind) return false;
  if (event.key === "Tab" && alone(event) && settings().complete && askedBy(typed.text)) {
    void openMenu(pane, typed.text);
    return true;
  }
  const rest = next.startsWith(typed.text) ? next.slice(typed.text.length) : "";
  if (!rest) return false;
  if ((event.key === "ArrowRight" || event.key === "End") && alone(event)) return term.write(rest), true;
  // A word of it, with the keys that go over a word.
  if (event.key === "ArrowRight" && !event.shiftKey && !event.metaKey && event.altKey !== event.ctrlKey) return term.write(/^\s*(?:[^\s/]+\/?|\/)/.exec(rest)?.[0] ?? rest), true;
  return false;
}
function changed(pane: Pane, typed: Typed | null) {
  const mine = of(pane.id);
  mine.typed = typed;
  const { menu } = useAssist.getState();
  if (!typed) {
    mine.next = "";
    if (menu?.pane === pane.id) closeMenu();
    return;
  }
  void lookForPrograms();
  paint(pane.id, typed);
  if (menu?.pane === pane.id) {
    const now = typed.atEnd ? askedBy(typed.text) : null;
    const shown = now?.from === menu.from ? sift(menu.all, now.typed) : [];
    if (shown.length === 0) closeMenu();
    else useAssist.setState({ menu: { ...menu, typed: now!.typed, shown, at: now!.typed === menu.typed ? menu.at : 0 } });
  }
  void suggest(pane);
}

export function startAssist() {
  listeners.typed = changed;
  listeners.offered = press;
  const { finished, closed } = listeners;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    void think(pane, block);
  };
  listeners.closed = (id) => {
    closed(id);
    here.delete(id);
    if (useAssist.getState().menu?.pane === id) closeMenu();
  };
  useWorkspace.subscribe((now, before) => (now.active !== before.active || now.dialog !== before.dialog || activePane(now)?.id !== activePane(before)?.id) && closeMenu());
  useSettings.subscribe((now, before) => {
    if (now.settings === before.settings) return;
    // What is on screen follows what was just turned on or off.
    for (const [id, { typed }] of here) {
      const pane = useWorkspace.getState().panes[id];
      if (typed && pane) (paint(id, typed), void suggest(pane));
    }
  });
}
