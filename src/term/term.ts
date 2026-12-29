import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IDecoration, type IMarker } from "@xterm/xterm";
import { duration } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { isMac, isWindows, platform } from "../lib/platform";
import { terminalTheme } from "../lib/theme";
import { agentIn } from "../lib/usage";
import { canInterrupt, plainTitle, spinner, titleSpins } from "../lib/working";
import { accentIn, DEFAULTS, settings, shownTheme, useSettings } from "../state/settings";
import type { Attachment, Run } from "../lib/contracts";
import { around, compare, type Piece, type Screen, sentAt, steps, traceOf } from "./message";
import { type Progress, readClipboard, readCommand, readCwd, readNotification, readPieces, readProgress } from "./osc";
import { runsOf } from "./runs";
import { Typing } from "./typing";

/** One command and what it printed, as the shell marked it. */
export interface Block {
  id: string;
  command: string;
  /** As it was typed, with the space in front that asks for it not to be remembered. */
  raw: string;
  cwd: string;
  startedAt: number;
  endedAt: number | null;
  exit: number | null;
  bookmarked: boolean;
  /** Where its prompt, its output and its end are. They move with the text and die with it. */
  start: IMarker;
  output: IMarker;
  end: IMarker | null;
  decoration: IDecoration | null;
}

/** `restored`: waits for the user to start it. */
export type Phase = "starting" | "running" | "exited" | "failed" | "restored";
export interface TermView {
  phase: Phase;
  title: string;
  cwd: string;
  /** The command that is running now, if the shell says so. */
  busy: Block | null;
  blocks: Block[];
  integrated: boolean;
  exit: { exitCode: number | null; signal: string | null } | null;
  problem: string | null;
  alternate: boolean;
  scrolled: boolean;
  /** It shows what there was before the app was closed. */
  recalled: boolean;
  /** The command whose output is being looked at, when its first line is above what is seen. */
  above: Block | null;
  /** How far its program says it is. */
  progress: Progress | null;
}

/** What is written at the prompt and has not been run. */
export interface Typed {
  text: string;
  /** The cursor is at its end: there is nothing after it. */
  atEnd: boolean;
  /** Cells free after the cursor in its line. */
  room: number;
  /** The shell gives it colours by itself. */
  painted: boolean;
}

export interface TermEvents {
  cwd: (path: string) => void;
  command: (block: Block) => void;
  finished: (block: Block) => void;
  notification: (text: string) => void;
  bell: () => void;
  /** An agent is at work since then, or not (`null`), or there is none any more. */
  working: (since: number | null | undefined) => void;
  exit: () => void;
  input: (data: string) => void;
  /** Something was printed. */
  printed: () => void;
  key: (event: KeyboardEvent) => boolean;
  /** What is at the prompt changed, or there is no prompt any more. */
  typed: (typed: Typed | null) => void;
  /** A key while there is a prompt: true when it was not for the shell. */
  offered: (event: KeyboardEvent) => boolean;
  files: (files: File[]) => void;
  confirmPaste: (text: string) => Promise<boolean>;
  open: (text: string) => void;
  /** The picture that a `[Image #2]` already sent stands for, if it is known. */
  picture: (number: string, which: () => number | null) => Attachment | null;
  peek: (file: Attachment | null, x?: number, y?: number) => void;
  view: (file: Attachment) => void;
  /** The pointer went down on something that can be taken somewhere else. */
  held: (event: PointerEvent, what: Held) => void;
  /** A program wants this in the clipboard. */
  clip: (text: string) => void;
  /** What was selected is in the clipboard, or could not be left there. */
  copied: (done: boolean) => void;
}

export interface Spec {
  program: string;
  args: string[];
  env: [string, string][];
  cwd: string;
  projectId: string;
  agent: string | null;
  /** The account of each agent there, when it is not the main one. */
  accounts?: Record<string, string>;
  /** It is a connection: the folders and files it speaks of are of another computer. */
  remote?: boolean;
  /** It goes through the connection that this other terminal has open. */
  via?: string;
}

/** What the pointer took of a terminal. */
export type Held = { kind: "text" | "path"; text: string } | { kind: "file"; text: string; path: string };

/** Letters with a colour that is not in the terminal, and which ones they were. */
interface Painted {
  decoration: IDecoration;
  x: number;
  width: number;
  text: string;
}

/** Acknowledged in portions of this size: often enough not to stop the program, not once per write. */
const ACK = 64 * 1024;
const MAX_BLOCKS = 500;
/** Lines of each terminal that are kept for the next time the app opens. */
const KEPT = 3000;
/** Without keys for this long the cursor stays still: drawing it was half of what the app used at rest. */
const REST = 15_000;
/** Without a new sign of it for this long, it is not at work. */
const STILL = 1600;
/** What these keys are in a shell and in agents: a word back and forward, or taken away; the ends of the line, or all of it away. */
const BY_WORD: Record<string, string> = { ArrowLeft: "\x1bb", ArrowRight: "\x1bf", Delete: "\x1bd" };
const BY_LINE: Record<string, string> = { ArrowLeft: "\x01", ArrowRight: "\x05", Backspace: "\x15" };
const FONT = '"JetBrains Mono Variable", "ConsoleFlow Symbols", ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace';
export const fontFamily = () => (settings().fontFamily ? `"${settings().fontFamily.replace(/["\\]/g, "")}", ${FONT}` : FONT);

let lastSize: { cols: number; rows: number } | null = null;

/**
 * A terminal: the only reader of what its program prints and the only writer of its keys. It lives
 * outside React, so that moving a pane, hiding it or switching tabs never touches the process.
 */
export class Term {
  readonly xterm: Terminal;
  readonly search = new SearchAddon();
  private readonly fitter = new FitAddon();
  private gl: WebglAddon | null = null;
  private readonly host = document.createElement("div");
  private view: TermView;
  private readonly watchers = new Set<() => void>();
  private events: Partial<TermEvents> = {};
  private typing: Typing | null = null;
  private unacked = 0;
  private outbox = "";
  private sending = false;
  private pendingCommand: string | null = null;
  private promptMarker: IMarker | null = null;
  /** Where what is typed starts: the end of the prompt. */
  private from: { marker: IMarker; x: number } | null = null;
  private wrote = "";
  /** When the last key went and when something was last drawn, to know whether the line on screen is the one there is. */
  private struck = 0;
  /** The line as it will be once the letters that were typed are drawn, when it can be known. */
  private expects: string | null = null;
  private drew = 0;
  /** The colours of what is typed, and what is offered after it. */
  private paint: { key: string; decorations: Painted[] } = { key: "", decorations: [] };
  /** The colours of what was already run. */
  private painted: Painted[] = [];
  /** What the wheel moved and is not a whole line yet. */
  private rolled = 0;
  private shade: { key: string; decoration: IDecoration } | null = null;
  private sized = { cols: 0, rows: 0 };
  /** Its place on screen is known, and with it how wide it is. */
  private place = () => {};
  private readonly placed = new Promise<void>((done) => (this.place = done));
  private generation = 0;
  /** What it showed the last time, until it is drawn. */
  private past: string | null = null;
  /** The line under it, that says from when it is. */
  private seam: IMarker | null = null;
  private gone = false;
  private glFailed = false;
  private resting = false;
  private rests: ReturnType<typeof setTimeout> | undefined;
  /** Its program is an agent, or the shell is running one. */
  private agent = false;
  private since: number | null = null;
  /** What turned the last time, how many times in a row it was another, and when. */
  private turning = { was: "", times: 0, at: 0 };
  private heard = 0;
  private spins = false;
  private looks: ReturnType<typeof setTimeout> | undefined;
  /** Bytes the emulator has gone through, for the benchmark. */
  parsed = 0;
  /** When the first prompt was on screen, by the clock of the machine. Also for the benchmark. */
  promptAt = 0;

  constructor(readonly id: string) {
    this.view = { phase: "starting", title: "", cwd: "", busy: null, blocks: [], integrated: false, exit: null, problem: null, alternate: false, scrolled: false, recalled: false, above: null, progress: null };
    this.xterm = new Terminal({
      allowProposedApi: true,
      ...this.options(),
      ...(isWindows() ? { windowsPty: { backend: "conpty" as const } } : {}),
      linkHandler: { activate: (_event, uri) => void ipc.openExternal(uri).catch(() => {}) },
    });
    this.host.className = "term-host";
    const { xterm } = this;
    xterm.loadAddon(this.fitter);
    xterm.loadAddon(this.search);
    xterm.loadAddon(new Unicode11Addon());
    xterm.unicode.activeVersion = "11";
    xterm.onWriteParsed(() => {
      this.fade();
      this.typed();
    });
    xterm.onData((data) => {
      this.awake();
      this.keys(data);
      this.events.input?.(data);
    });
    xterm.onBinary((data) => this.send(data));
    xterm.onTitleChange((title) => {
      this.spins = titleSpins(title);
      this.update({ title: plainTitle(title).replace(/\p{C}/gu, "").slice(0, 120) });
    });
    xterm.onBell(() => this.events.bell?.());
    xterm.onResize(({ cols, rows }) => this.resized(cols, rows));
    xterm.buffer.onBufferChange((buffer) => this.update({ alternate: buffer.type === "alternate" }));
    xterm.onScroll(() => this.scrolled());
    xterm.onSelectionChange(() => {
      // Finding selects too, with the keyboard in its own field: that is not somebody choosing what to copy.
      if (!settings().copyOnSelect || !this.host.contains(document.activeElement)) return;
      const text = xterm.getSelection();
      if (text.trim()) void navigator.clipboard.writeText(text).then(() => this.events.copied?.(true), () => this.events.copied?.(false));
    });
    xterm.attachCustomKeyEventHandler((event) => this.key(event));
    xterm.attachCustomWheelEventHandler((event) => this.wheel(event));
    xterm.registerLinkProvider({ provideLinks: (line, done) => done([...this.pictures(line), ...this.links(line)]) });
    this.marks();
    this.awake();
  }

  private awake() {
    clearTimeout(this.rests);
    this.rests = setTimeout(() => this.rest(true), REST);
    if (this.resting) this.rest(false);
  }
  private rest(resting: boolean) {
    this.resting = resting;
    this.xterm.options.cursorBlink = this.options().cursorBlink;
  }

  private options() {
    const s = settings();
    return {
      fontFamily: fontFamily(),
      fontSize: s.fontSize,
      lineHeight: s.lineHeight,
      cursorStyle: s.cursorStyle,
      cursorBlink: s.cursorBlink && s.motion !== "less" && !this.resting,
      cursorInactiveStyle: "outline" as const,
      scrollback: s.scrollback,
      scrollSensitivity: s.scrollSpeed,
      macOptionIsMeta: s.optionIsMeta,
      screenReaderMode: s.screenReader,
      minimumContrastRatio: s.highContrast ? 7 : 1,
      theme: terminalTheme(shownTheme(), accentIn(useSettings.getState()), s.highContrast),
      // Room on the left for the marks of the blocks.
      smoothScrollDuration: 0,
    };
  }
  /** The settings changed: the same terminal, painted again. */
  restyle() {
    const { theme, ...rest } = this.options();
    for (const [name, value] of Object.entries(rest)) {
      if ((this.xterm.options as Record<string, unknown>)[name] !== value) (this.xterm.options as Record<string, unknown>)[name] = value;
    }
    this.xterm.options.theme = theme;
    this.fit();
  }

  // --- What the interface sees --------------------------------------------------------------------

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };
  snapshot = () => this.view;
  private update(change: Partial<TermView>) {
    if (Object.entries(change).every(([name, value]) => this.view[name as keyof TermView] === value)) return;
    this.view = { ...this.view, ...change };
    for (const watcher of this.watchers) watcher();
  }
  on(events: Partial<TermEvents>) {
    this.events = { ...this.events, ...events };
  }

  // --- The process --------------------------------------------------------------------------------

  private remote = false;
  async start(spec: Spec, fresh = true) {
    const generation = ++this.generation;
    if (!fresh) {
      this.xterm.reset();
      this.past = null;
      this.update({ recalled: false });
    }
    for (const block of this.view.blocks) block.decoration?.dispose();
    this.unacked = 0;
    this.outbox = "";
    this.promptMarker = null;
    this.leave();
    this.follow(spec.agent !== null);
    this.remote = spec.remote === true;
    this.update({ phase: "starting", cwd: this.remote ? "" : spec.cwd, blocks: [], busy: null, exit: null, problem: null, title: "", progress: null });
    await this.sizing();
    if (generation !== this.generation) return;
    this.remind();
    const { cols, rows } = this.xterm;
    this.sized = { cols, rows };
    try {
      const opened = await ipc.termOpen({ id: this.id, cols, rows, ...spec }, (data) => {
        if (generation !== this.generation) return;
        if (data instanceof ArrayBuffer) this.receive(new Uint8Array(data));
        else this.ended(data);
      });
      if (generation !== this.generation) return;
      // What the shell prints can arrive before this answer, and it knows better where it is.
      const cwd = this.remote ? "" : this.view.cwd === spec.cwd ? opened.cwd : this.view.cwd;
      this.update({ phase: this.view.exit ? "exited" : "running", cwd, integrated: opened.integrated });
      if (this.xterm.cols !== cols || this.xterm.rows !== rows) this.resized(this.xterm.cols, this.xterm.rows);
      this.pump();
    } catch (error) {
      if (generation === this.generation) this.update({ phase: "failed", problem: String(error) });
    }
  }
  /** Its shell is in another folder, and has not said it. */
  wentTo(path: string) {
    if (path === this.view.cwd) return;
    this.update({ cwd: path });
    this.events.cwd?.(path);
  }
  /** As it was left, until somebody starts it. */
  hold(cwd: string) {
    this.update({ phase: "restored", cwd });
    void this.sizing().then(() => this.gone || this.remind());
  }
  /** A shell that starts with the wrong width draws its first prompt twice. The ones of a tab that is
   *  not in front have no place yet: they take the size of the last one that did. */
  private async sizing() {
    await Promise.race([this.placed, new Promise((done) => setTimeout(done, 200))]);
    if (!this.gone && !this.xterm.element && lastSize) this.xterm.resize(lastSize.cols, lastSize.rows);
  }

  // --- What it showed the last time -----------------------------------------------------------------

  /** To be drawn over whatever comes, once it is known how wide it is. */
  recall(drawn: string, at: number) {
    const when = new Date(at).toLocaleString(lang(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    this.past = `${drawn}\r\n\x1b[2m── ${t(`Restaurado · ${when}`, `Restored · ${when}`)} ──\x1b[0m`;
    this.update({ recalled: true });
  }
  private remind() {
    const { past } = this;
    if (past === null) return;
    this.past = null;
    // The console of Windows draws from the top of the screen and would write over it: there it goes above.
    this.xterm.write(past, () => (this.seam = this.xterm.registerMarker(0) ?? null));
    this.xterm.write(isWindows() ? `${"\r\n".repeat(this.xterm.rows)}\x1b[H` : "\r\n");
  }
  /** What it shows, to be kept: without the prompt that waits, nor the commands that asked not to be remembered.
   *  Nothing while what there was before is still to be drawn. */
  keepable(may: (raw: string) => boolean, most = KEPT): Run[] | null {
    if (this.past !== null) return null;
    const buffer = this.xterm.buffer.normal;
    let end = buffer.baseY + buffer.cursorY + 1;
    const { promptMarker, seam } = this;
    if (this.from && promptMarker && !promptMarker.isDisposed && !this.view.busy && !this.read()?.text.trim()) end = promptMarker.line;
    const secret = this.view.blocks
      .filter((one) => !may(one.raw))
      .map((one) => [one.start.isDisposed ? 0 : one.start.line, one.end && !one.end.isDisposed ? one.end.line : end] as const);
    const blank = (y: number) => !buffer.getLine(y)?.translateToString(true).trim();
    while (end > 0 && blank(end - 1)) end--;
    // Nothing since the last time: another line saying so would only pile up.
    if (seam && !seam.isDisposed && seam.line === end - 1) end--;
    while (end > 0 && blank(end - 1)) end--;
    return runsOf(buffer, Math.max(0, end - most), end, this.xterm.cols, (y) => secret.some(([from, to]) => y >= from && y < to));
  }

  private receive(bytes: Uint8Array) {
    this.xterm.write(bytes, () => {
      this.parsed += bytes.length;
      this.heard = Date.now();
      this.events.printed?.();
      if (this.agent) this.look();
      this.unacked += bytes.length;
      if (this.unacked >= ACK) this.ack();
      else if (this.unacked === bytes.length) setTimeout(() => this.ack(), 20);
    });
  }
  private ack() {
    if (this.unacked === 0) return;
    const bytes = this.unacked;
    this.unacked = 0;
    void ipc.termAck(this.id, bytes);
  }
  private ended(exit: { exitCode: number | null; signal: string | null }) {
    // After what is still being drawn.
    this.xterm.write("", () => {
      if (this.view.busy) this.finish(exit.exitCode ?? null);
      this.follow(false);
      this.update({ exit, phase: "exited", progress: null });
      this.events.exit?.();
    });
  }

  private keys(data: string) {
    // Run, or given up. A shell that does not say when a command starts would leave the prompt open under its output.
    if (/[\r\n\x03\x04]/.test(data) && !data.startsWith("\x1b[200~")) this.leave();
    const now = performance.now();
    // Letters go after what there was, or after the ones that are not drawn yet; any other key, who knows.
    const before = this.behind ? this.expects : (this.read()?.text ?? null);
    this.expects = before === null ? null : data === "\x7f" ? before.slice(0, -1) : data === "\x15" ? "" : /\p{Cc}/u.test(data) ? null : before + data;
    this.struck = now;
    this.send(data);
  }
  /** The ones typed in another terminal that writes in this one too. */
  receiveKeys(data: string) {
    this.keys(this.xterm.modes.bracketedPasteMode ? data : data.replace(/\x1b\[20[01]~/g, ""));
  }
  /** Keys, in order: one call at a time, and what is typed meanwhile goes in the next one. */
  send(data: string) {
    if (this.view.phase === "exited" || this.view.phase === "failed") return;
    this.outbox += data;
    this.pump();
  }
  private pump() {
    if (this.sending || !this.outbox || this.view.phase !== "running") return;
    this.sending = true;
    const data = this.outbox;
    this.outbox = "";
    void ipc
      .termWrite(this.id, data)
      .catch(() => {})
      .finally(() => {
        this.sending = false;
        this.pump();
      });
  }

  /** Text left at the prompt for the user to run, or not. Says `false` when it would run by itself:
   *  several lines in a program that does not know what a paste is. */
  draft(text: string): boolean {
    const clean = text.replace(/[\r\n]+$/, "");
    if (/[\r\n]/.test(clean) && !this.xterm.modes.bracketedPasteMode) return false;
    this.xterm.paste(clean.replace(/[^\P{C}\t\n\r]/gu, ""));
    this.focus();
    return true;
  }
  /** What is on it, to be read. */
  drawn(): Screen {
    const buffer = this.xterm.buffer.active;
    const cells = Array.from({ length: this.xterm.rows }, (_, y) => {
      const line = buffer.getLine(buffer.baseY + y);
      return Array.from({ length: this.xterm.cols }, (_, x) => {
        const cell = line?.getCell(x);
        return cell?.getWidth() === 0 ? "" : cell?.getChars() || " ";
      });
    });
    return { cells, x: buffer.cursorX, y: buffer.cursorY };
  }
  /** Keys for its message, until what they do is seen. Says `false` when they did nothing. */
  private async strike(keys: string): Promise<boolean> {
    const before = traceOf(this.drawn());
    this.send(keys);
    let last = before;
    for (let still = 0, end = Date.now() + 700; Date.now() < end && still < 2; ) {
      await new Promise((done) => setTimeout(done, 25));
      const now = traceOf(this.drawn());
      still = now !== before && now === last ? still + 1 : 0;
      last = now;
    }
    return last !== before;
  }
  /** Takes a piece away from the message being written the way a person would: to it with the arrows, deleting it, and
   *  back. It looks after each step, and what it cannot find or reach stays as it was. */
  async erase(find: (screen: Screen) => Piece | "unsure" | null): Promise<"gone" | "absent" | "stuck"> {
    const arrow = this.xterm.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
    /** How far from where it was, to the left. */
    let away = 0;
    const move = (by: number) => ((away += by), this.strike(`${arrow}${by > 0 ? "D" : "C"}`.repeat(Math.abs(by))));
    const back = async (deleted = 0) => {
      const by = away > 0 ? -away : Math.max(0, -away - deleted);
      if (by) await move(by);
    };
    /** The last step was a single one, from this side of the place, and it went over it. */
    let from = 0;
    let by = 0;
    for (let tries = 0; tries < 30; tries++) {
      const screen = this.drawn();
      const piece = find(screen);
      if (!piece || piece === "unsure") return (await back(), piece || tries > 0 ? "stuck" : "absent");
      const target = { y: piece.end.y, x: piece.end.x + (piece.spaced ? 1 : 0) };
      const side = compare(screen, target);
      // Where a line is broken there may be no such place: then, the first one after it.
      if (side === 0 || (side > 0 && from < 0 && by === -1)) {
        const went = () => {
          const left = find(this.drawn());
          return left === null || left === "unsure" || left.of < piece.of;
        };
        let deleted = 0;
        const strike = async (keys: number) => (await this.strike("\x7f".repeat(keys)), (deleted += keys));
        // The space first. Where the line was broken there may have been none, and then that was already part of it.
        if (piece.spaced || side > 0) await strike(1);
        if (deleted === 0 || !went()) await strike(piece.keys);
        else if (piece.keys > 1) await strike(piece.keys - 1);
        const gone = went();
        return (await back(deleted), gone ? "gone" : "stuck");
      }
      const count = steps(screen, screen, target);
      // Over it with one step back: with one forward it is on the good side.
      by = side > 0 ? count : from > 0 && by === 1 ? -1 : -count;
      from = side;
      if (!(await move(by))) break;
    }
    return (await back(), "stuck");
  }
  /** What the user wrote in the editor and sent on purpose. */
  run(text: string) {
    this.xterm.paste(text.replace(/[\r\n]+$/, ""));
    this.keys("\r");
    this.events.input?.("\r");
  }

  private resized(cols: number, rows: number) {
    if (this.view.phase !== "running" || (cols === this.sized.cols && rows === this.sized.rows)) return;
    this.sized = { cols, rows };
    void ipc.termResize(this.id, cols, rows).catch(() => {});
  }

  // --- An agent at work ---------------------------------------------------------------------------

  private follow(agent: boolean) {
    if (!agent && !this.agent) return;
    clearTimeout(this.looks);
    this.looks = undefined;
    this.agent = agent;
    this.since = null;
    this.spins = false;
    this.turning = { was: "", times: 0, at: 0 };
    this.events.working?.(agent ? null : undefined);
  }
  /** Soon, and once for all that arrives meanwhile. Never at the same pace, not to see a spinner always in the same place. */
  private look() {
    this.looks ??= setTimeout(() => {
      this.looks = undefined;
      this.judge();
    }, 150 + Math.random() * 150);
  }
  private judge() {
    const now = Date.now();
    const rows = this.lastRows();
    const was = spinner(rows);
    const { turning } = this;
    // Twice in a row: once is any line that changed.
    if (was && turning.was && was !== turning.was) Object.assign(turning, { times: now - turning.at < STILL ? turning.times + 1 : 1, at: now });
    turning.was = was;
    const seen = (turning.times > 1 && now - turning.at < STILL) || (now - this.heard < STILL && canInterrupt(rows));
    const working = this.spins || seen;
    if (working !== (this.since !== null)) {
      this.since = working ? now : null;
      this.events.working?.(this.since);
    }
    // What stops says nothing: it has to be looked at again. A title that stops does.
    if (seen) this.look();
  }
  /** The last lines with something in them, where agents say what they are doing. */
  private lastRows(count = 14): string[] {
    const { active } = this.xterm.buffer;
    const rows: string[] = [];
    for (let at = active.baseY + this.xterm.rows - 1; at >= active.baseY && rows.length < count; at--) {
      const text = active.getLine(at)?.translateToString(true) ?? "";
      if (text.trim()) rows.push(text);
    }
    return rows;
  }

  // --- The screen --------------------------------------------------------------------------------

  /** Shown inside `parent`. Hidden, it keeps reading; only the painting stops. */
  attach(parent: HTMLElement) {
    parent.append(this.host);
    if (!this.xterm.element) {
      this.xterm.open(this.host);
      this.host.addEventListener("paste", (event) => this.pasted(event), true);
      this.host.addEventListener("pointerdown", (event) => {
        const what = event.button === 0 && !event.metaKey && !event.ctrlKey ? this.thingAt(event.clientX, event.clientY) : null;
        if (what) this.events.held?.(event, what);
      }, true);
      // With a program that takes the mouse, ⌥ is how to select. Without one, it selects a column.
      if (isMac()) this.host.addEventListener("mousedown", () => (this.xterm.options.macOptionClickForcesSelection = this.xterm.modes.mouseTrackingMode !== "none"), true);
      const field = this.xterm.textarea;
      if (field) {
        field.setAttribute("aria-label", "Terminal");
        this.typing = new Typing(this.host, field, (data) => this.xterm.input(data), () => settings().screenReader);
      }
    }
    this.accelerate();
    this.fit();
  }
  detach() {
    this.slow();
    this.host.remove();
  }
  /** Back to the page's own drawing. */
  private slow() {
    if (!this.gl) return;
    const { options } = this.xterm;
    const { cursorBlink } = options;
    // The addon (0.19) forgets the timer of its cursor when it goes, and the timer holds the whole
    // terminal, closed or not. Without blinking there is no timer.
    options.cursorBlink = false;
    const contexts = [...this.host.querySelectorAll("canvas")].map((canvas) => canvas.getContext("webgl2"));
    this.gl.dispose();
    this.gl = null;
    options.cursorBlink = cursorBlink;
    // There is a limit of contexts at once, and one that nobody uses counts until it is collected.
    for (const context of contexts) context?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  /** Drawn by the graphics card while it is on screen. A lost context goes back to the page's own. */
  private accelerate() {
    if (this.gl || this.glFailed || this.gone) return;
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => this.slow());
      this.xterm.loadAddon(gl);
      this.gl = gl;
    } catch {
      this.glFailed = true;
    }
  }
  get renderer() {
    return this.gl ? "webgl" : "dom";
  }
  fit() {
    if (!this.host.isConnected || this.host.clientWidth < 20 || this.host.clientHeight < 10) return;
    const size = this.fitter.proposeDimensions();
    if (size && Number.isFinite(size.cols) && (size.cols !== this.xterm.cols || size.rows !== this.xterm.rows)) this.xterm.resize(Math.max(2, size.cols), Math.max(1, size.rows));
    if (!size || !Number.isFinite(size.cols)) return;
    lastSize = { cols: this.xterm.cols, rows: this.xterm.rows };
    this.place();
  }
  focus() {
    this.awake();
    this.xterm.focus();
  }
  private scrolled() {
    const { viewportY, baseY, type } = this.xterm.buffer.active;
    const scrolled = viewportY < baseY;
    // Only while somebody goes through it: following the end, it would cover a line of what is being printed.
    const above =
      scrolled && type === "normal"
        ? (this.view.blocks.findLast((one) => (one.start.isDisposed || one.start.line < viewportY) && (one.end === null || (!one.end.isDisposed && one.end.line > viewportY + 1))) ?? null)
        : null;
    this.update({ scrolled, above });
  }

  /** The wheel, for a program that has the whole screen or takes the mouse: one step for each line the fingers went over.
   *  The emulator says one for each event, however long, and with a trackpad it is a third of what was asked. */
  private wheel(event: WheelEvent): boolean {
    const { mouseTrackingMode: mode } = this.xterm.modes;
    const taken = mode === "none" ? this.xterm.buffer.active.type === "alternate" : mode !== "x10";
    if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.shiftKey || !event.deltaY || !taken) return true;
    event.preventDefault();
    const cell = (this.host.querySelector(".xterm-screen")?.clientHeight ?? 0) / this.xterm.rows;
    if (!cell) return false;
    if (Math.sign(event.deltaY) !== Math.sign(this.rolled)) this.rolled = 0;
    // Off a Mac each notch of the wheel is a hundred points at once, and programs move three lines with each step.
    this.rolled += (event.deltaY * settings().scrollSpeed) / DEFAULTS.scrollSpeed / cell / (isMac() ? 1 : 2.5);
    const lines = Math.trunc(this.rolled);
    this.rolled -= lines;
    const { clientX, clientY, ctrlKey, altKey } = event;
    for (let left = Math.min(Math.abs(lines), this.xterm.rows); left > 0; left--)
      this.xterm.element?.dispatchEvent(new WheelEvent("wheel", { bubbles: false, cancelable: true, deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: Math.sign(lines), clientX, clientY, ctrlKey, altKey }));
    return false;
  }

  private key(event: KeyboardEvent): boolean {
    if (event.type !== "keydown") return true;
    // While a letter is being composed every key belongs to the input method.
    if (event.isComposing || event.keyCode === 229) return this.typing?.key(event) ?? true;
    if (this.events.key?.(event) || (this.from && this.events.offered?.(event))) {
      event.preventDefault();
      return false;
    }
    // As everywhere else on a Mac: by words with ⌥, and to the ends of the line with ⌘.
    const own = isMac() && !event.ctrlKey && !event.shiftKey ? (event.altKey && !event.metaKey ? BY_WORD : event.metaKey && !event.altKey ? BY_LINE : {})[event.key] : undefined;
    if (own) {
      event.preventDefault();
      this.xterm.input(own, true);
      return false;
    }
    if (!isMac() && event.ctrlKey && event.shiftKey && !event.altKey) {
      if (event.code === "KeyC") {
        event.preventDefault();
        if (this.xterm.hasSelection()) void navigator.clipboard.writeText(this.xterm.getSelection());
        return false;
      }
      // The browser pastes by itself, and the paste is seen by `pasted`.
      if (event.code === "KeyV") return false;
    }
    if (event.key === "Enter" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Agents take it for "another line"; a shell, for Enter.
      if (this.xterm.modes.bracketedPasteMode && (this.view.busy || this.agent)) {
        event.preventDefault();
        this.send("\x1b\r");
        return false;
      }
    }
    return true;
  }

  private pasted(event: ClipboardEvent) {
    const files = [...(event.clipboardData?.files ?? [])];
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (files.length > 0 && !text) {
      event.preventDefault();
      event.stopPropagation();
      this.events.files?.(files);
      return;
    }
    // Several lines where the program would run each one as it arrives.
    if (/[\r\n]./.test(text) && !this.xterm.modes.bracketedPasteMode) {
      event.preventDefault();
      event.stopPropagation();
      void this.events.confirmPaste?.(text).then((yes) => {
        if (yes) this.xterm.paste(text);
        this.focus();
      });
    }
  }

  // --- What is written at the prompt ------------------------------------------------------------

  private leave() {
    this.from?.marker.dispose();
    this.from = null;
    this.shadow("");
    // The colours stay with what was run, while it is there.
    this.painted = [...this.painted, ...this.paint.decorations].slice(-400);
    this.paint = { key: "", decorations: [] };
    if (this.wrote === "") return;
    this.wrote = "";
    this.events.typed?.(null);
  }
  /** A program that draws over the command it was started with leaves its colours on other words: they go with it. */
  private fade() {
    if (this.painted.length === 0) return;
    const buffer = this.xterm.buffer.normal;
    this.painted = this.painted.filter(({ decoration, x, width, text }) => {
      const { marker } = decoration;
      if (marker.isDisposed) return false;
      // What went up is not written on any more.
      if (marker.line < buffer.baseY || buffer.getLine(marker.line)?.translateToString(false, x, x + width) === text) return true;
      decoration.dispose();
      return false;
    });
  }
  /** Looked at each time something is drawn: the shell is who writes the line, with its own keys and its own history. */
  private typed() {
    this.drew = performance.now();
    if (!this.from) return;
    const now = this.read();
    const key = now ? `${now.text}\n${now.atEnd}${now.room}` : "-";
    if (key === this.wrote) return;
    this.wrote = key;
    if (!now) this.shadow("");
    this.events.typed?.(now);
  }
  /** A key was typed and the shell has not drawn it yet. Some draw nothing, or something else, and are not waited for
   *  long. */
  get behind(): boolean {
    const since = performance.now() - this.struck;
    // The shell may be drawing the letter before the last one: only the whole line says that it is up to date.
    if (this.expects !== null) return since < 600 && this.read()?.text !== this.expects;
    return this.struck > this.drew && since < 150;
  }
  /** Until the line on screen is the one that was typed. */
  async caughtUp() {
    while (this.behind) await new Promise((done) => setTimeout(done, 8));
  }
  read(): Typed | null {
    const { from } = this;
    const buffer = this.xterm.buffer.active;
    if (!from || from.marker.isDisposed || this.view.busy || buffer.type === "alternate") return null;
    const [first, last] = [from.marker.line, buffer.baseY + buffer.cursorY];
    if (last < first || last - first > 30 || (last === first && buffer.cursorX < from.x)) return null;
    let text = "";
    let painted = false;
    for (let y = first; y <= last; y++) {
      const line = buffer.getLine(y);
      // Several lines are a program being written, and each one has a prompt of its own. One that goes on in the next row
      // filled its own: zsh jumps by itself, and the terminal does not know that it is the same.
      if (!line || (y > first && !line.isWrapped && !buffer.getLine(y - 1)?.getCell(this.xterm.cols - 1)?.getChars() && buffer.getLine(y - 1)?.getCell(this.xterm.cols - 1)?.getWidth() !== 0)) return null;
      const end = y === last ? buffer.cursorX : this.xterm.cols;
      for (let x = y === first ? from.x : 0; x < end; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars();
        text += chars || " ";
        painted ||= chars.trim() !== "" && !cell.isFgDefault();
      }
    }
    const line = buffer.getLine(last)!;
    let room = 0;
    while (buffer.cursorX + room < this.xterm.cols && !line.getCell(buffer.cursorX + room)?.getChars().trim()) room++;
    // What is far at the right is another prompt. Near, it is the rest of the line, or something the shell offers.
    const atEnd = buffer.cursorX + room >= this.xterm.cols || room >= 3;
    return { text, atEnd, room: atEnd && buffer.cursorX + room < this.xterm.cols ? room - 1 : room, painted };
  }
  /** Where each letter of it is. */
  private places(text: string): { row: number; x: number; width: number }[] {
    const { from } = this;
    const buffer = this.xterm.buffer.active;
    const places: { row: number; x: number; width: number }[] = [];
    if (!from) return places;
    for (let y = from.marker.line; places.length < text.length; y++) {
      const line = buffer.getLine(y);
      if (!line) break;
      for (let x = y === from.marker.line ? from.x : 0; x < this.xterm.cols && places.length < text.length; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        for (const _ of cell.getChars() || " ") places.push({ row: y, x, width: cell.getWidth() });
      }
    }
    return places;
  }
  /** Gives colours to parts of what is typed, with the letters counted from its beginning. */
  color(text: string, spans: { from: number; to: number; color: string }[]) {
    const key = JSON.stringify([text, spans]);
    if (key === this.paint.key) return;
    for (const one of this.paint.decorations) one.decoration.dispose();
    this.paint = { key, decorations: [] };
    if (spans.length === 0) return;
    const buffer = this.xterm.buffer.active;
    const places = this.places(text);
    for (const { from, to, color } of spans) {
      for (let at = from; at < to && at < places.length; ) {
        const { row, x } = places[at];
        let next = at;
        while (next < to && places[next]?.row === row) next++;
        const last = places[next - 1];
        const marker = this.xterm.registerMarker(row - buffer.baseY - buffer.cursorY);
        const decoration = marker && this.xterm.registerDecoration({ marker, x, width: last.x + last.width - x, foregroundColor: color });
        decoration?.onRender((element) => (element.style.pointerEvents = "none"));
        const width = last.x + last.width - x;
        if (decoration) this.paint.decorations.push({ decoration, x, width, text: buffer.getLine(row)?.translateToString(false, x, x + width) ?? "" });
        at = next;
      }
    }
  }
  /** Something offered after the cursor, in grey, that is not in the terminal: neither its program nor who copies see it. */
  shadow(text: string, note = "") {
    const buffer = this.xterm.buffer.active;
    const key = text && `${text}\n${note}\n${buffer.baseY + buffer.cursorY}:${buffer.cursorX}`;
    if (key === (this.shade?.key ?? "")) return;
    this.shade?.decoration.dispose();
    this.shade = null;
    const room = this.read()?.room ?? 0;
    if (!text || room < 2) return;
    const whole = text + (note && `  ${note}`);
    const marker = this.xterm.registerMarker(0);
    const decoration = marker && this.xterm.registerDecoration({ marker, x: buffer.cursorX, width: Math.min(room, [...whole].length + 1), layer: "top" });
    if (!decoration) return;
    this.shade = { key, decoration };
    const fits = [...whole].length <= room;
    decoration.onRender((element) => {
      if (element.dataset.shadow === whole) return;
      element.className = "xterm-decoration shadow";
      element.dataset.shadow = whole;
      element.setAttribute("aria-hidden", "true");
      const { fontFamily, fontSize } = this.xterm.options;
      Object.assign(element.style, { fontFamily, fontSize: `${fontSize}px` });
      // As wide as the terminal's own letters, which are rounded to whole points of the screen.
      const cell = element.getBoundingClientRect().width / Math.min(room, [...whole].length + 1);
      const pen = document.createElement("canvas").getContext("2d");
      if (pen && cell) {
        pen.font = `${fontSize}px ${fontFamily}`;
        element.style.letterSpacing = `${cell - pen.measureText("0").width}px`;
      }
      element.textContent = fits ? text : `${[...text].slice(0, room - 1).join("")}…`;
      if (fits && note) {
        const said = document.createElement("i");
        said.textContent = `  ${note}`;
        element.append(said);
      }
    });
  }
  /** As if it had been typed. */
  write(text: string) {
    this.xterm.input(text, true);
  }
  /** Where the cursor is in the page. */
  get cursor(): { x: number; y: number; height: number } {
    const screen = this.host.querySelector(".xterm-screen")?.getBoundingClientRect() ?? this.host.getBoundingClientRect();
    const { cursorX, cursorY } = this.xterm.buffer.active;
    const height = screen.height / this.xterm.rows;
    return { x: screen.left + (cursorX * screen.width) / this.xterm.cols, y: screen.top + cursorY * height, height };
  }

  // --- Blocks -----------------------------------------------------------------------------------

  private marks() {
    const { parser } = this.xterm;
    parser.registerOscHandler(7, (data) => {
      const path = readCwd(data, isWindows());
      if (path && !this.remote) this.wentTo(path);
      return true;
    });
    parser.registerOscHandler(633, (data) => {
      const command = readCommand(data);
      if (command !== null) this.pendingCommand = command;
      return command !== null;
    });
    parser.registerOscHandler(133, (data) => {
      // A program inside another terminal inside this one has marks of its own.
      if (this.xterm.buffer.active.type === "alternate") return true;
      const [mark, code] = data.split(";");
      if (mark === "A") {
        this.promptMarker = this.xterm.registerMarker(0) ?? null;
        if (!this.promptAt) {
          const drawn = this.xterm.onRender(() => {
            drawn.dispose();
            requestAnimationFrame(() => (this.promptAt ||= performance.timeOrigin + performance.now()));
          });
        }
      }
      else if (mark === "B") {
        const marker = this.xterm.registerMarker(0);
        // Drawn again over itself, it is the same place.
        this.from?.marker.dispose();
        this.from = marker ? { marker, x: this.xterm.buffer.active.cursorX } : null;
      } else if (mark === "C") {
        this.leave();
        this.begin();
      }
      else if (mark === "D") this.finish(code === undefined ? null : Number.parseInt(code, 10));
      return true;
    });
    parser.registerOscHandler(52, (data) => {
      const text = readClipboard(data);
      if (text && settings().programsCopy) this.events.clip?.(text);
      return true;
    });
    const pieces = new Map<string, string>();
    parser.registerOscHandler(99, (data) => {
      const text = readPieces(pieces, data);
      if (text) this.events.notification?.(text);
      return true;
    });
    for (const code of [9, 777] as const) {
      parser.registerOscHandler(code, (data) => {
        const progress = code === 9 ? readProgress(data) : undefined;
        if (progress !== undefined) return (this.update({ progress }), true);
        const text = readNotification(code, data);
        if (text) this.events.notification?.(text);
        return true;
      });
    }
  }

  private begin() {
    const output = this.xterm.registerMarker(0);
    if (!output) return;
    const raw = this.pendingCommand ?? "";
    const command = raw.trim();
    this.pendingCommand = null;
    if (!command) return;
    const block: Block = {
      id: crypto.randomUUID(),
      command,
      raw,
      cwd: this.view.cwd,
      startedAt: Date.now(),
      endedAt: null,
      exit: null,
      bookmarked: false,
      start: this.promptMarker && !this.promptMarker.isDisposed ? this.promptMarker : output,
      output,
      end: null,
      decoration: null,
    };
    const blocks = [...this.view.blocks, block].slice(-MAX_BLOCKS);
    this.update({ blocks, busy: block });
    this.decorate(block);
    if (!this.agent && agentIn(command)) this.follow(true);
    this.events.command?.(block);
  }

  private finish(exit: number | null) {
    const block = this.view.busy;
    if (!block) return;
    if (agentIn(block.command)) this.follow(false);
    const end = this.xterm.registerMarker(0) ?? null;
    this.change(block.id, { exit: Number.isNaN(exit) ? null : exit, endedAt: Date.now(), end }, true);
    // Gone from the terminal's memory, gone from the index: when its last line goes, and not its first.
    // One that prints more than what is remembered is still running, and still ends.
    end?.onDispose(() => this.forget(block.id));
    const done = this.view.blocks.find((one) => one.id === block.id);
    if (done) {
      this.decorate(done);
      this.events.finished?.(done);
    }
  }
  private change(id: string, change: Partial<Block>, idle = false) {
    this.update({ blocks: this.view.blocks.map((one) => (one.id === id ? { ...one, ...change } : one)), ...(idle ? { busy: null, progress: null } : {}) });
  }
  private forget(id: string) {
    this.update({ blocks: this.view.blocks.filter((one) => one.id !== id) });
  }
  bookmark(id: string) {
    const block = this.view.blocks.find((one) => one.id === id);
    if (!block) return;
    this.change(id, { bookmarked: !block.bookmarked });
    this.decorate({ ...block, bookmarked: !block.bookmarked });
  }

  /** A fine line over each command, and at its right what is worth saying: how long it took, or its error. */
  private decorate(block: Block) {
    this.view.blocks.find((one) => one.id === block.id)?.decoration?.dispose();
    if (block.start.isDisposed) return;
    const decoration = this.xterm.registerDecoration({ marker: block.start, x: 0, width: this.xterm.cols, layer: "top" });
    const took = block.endedAt === null ? 0 : block.endedAt - block.startedAt;
    const note = [block.exit ? t(`error ${block.exit}`, `error ${block.exit}`) : "", took >= 1000 ? duration(took) : ""].filter(Boolean).join(" · ");
    let [cols, room] = [0, false];
    decoration?.onRender((element) => {
      // Not over what was typed: with a long command there is no note, and the index has it.
      if (cols !== this.xterm.cols) {
        cols = this.xterm.cols;
        room = (this.xterm.buffer.normal.getLine(block.start.line)?.translateToString(true).length ?? cols) + note.length + 3 < cols;
      }
      element.className = `xterm-decoration block-mark ${block.endedAt === null ? "running" : block.exit ? "failed" : "ok"}${block.bookmarked ? " kept" : ""}`;
      element.dataset.note = room ? note : "";
      // With nothing over it, there is nothing to separate it from.
      element.classList.toggle("first", element.style.top === "0px");
    });
    const at = this.view.blocks.findIndex((one) => one.id === block.id);
    if (at >= 0) this.view.blocks[at].decoration = decoration ?? null;
  }

  /** What a command printed, as it is in the terminal's memory now. */
  textOf(block: Block, maxLines = 100_000): string {
    const buffer = this.xterm.buffer.normal;
    // With its beginning gone, from the oldest line there is.
    const from = block.output.isDisposed ? 0 : block.output.line;
    const end = block.end && !block.end.isDisposed ? block.end.line : buffer.baseY + buffer.cursorY + 1;
    return this.lines(from, Math.max(from, end), maxLines);
  }
  private lines(from: number, to: number, maxLines = 100_000): string {
    const buffer = this.xterm.buffer.normal;
    const out: string[] = [];
    for (let at = Math.max(from, to - maxLines); at < to; at++) {
      const line = buffer.getLine(at);
      if (!line) continue;
      const wraps = buffer.getLine(at + 1)?.isWrapped === true && at + 1 < to;
      const text = line.translateToString(!wraps);
      if (line.isWrapped && out.length > 0) out[out.length - 1] += text;
      else out.push(text);
    }
    return out.join("\n").replace(/\s+$/, "");
  }
  /** The same line by line, with where each one is, to go to it. */
  rowsOf(block: Block | null): { line: number; text: string }[] {
    const buffer = this.xterm.buffer.normal;
    const here = buffer.baseY + buffer.cursorY;
    const from = !block || block.output.isDisposed ? 0 : block.output.line;
    const end = block?.end && !block.end.isDisposed ? block.end.line : here + 1;
    const out: { line: number; text: string }[] = [];
    for (let at = from; at < end; at++) {
      const line = buffer.getLine(at);
      if (!line) continue;
      const wraps = buffer.getLine(at + 1)?.isWrapped === true && at + 1 < end;
      const text = line.translateToString(!wraps);
      if (line.isWrapped && out.length > 0) out[out.length - 1].text += text;
      else out.push({ line: at, text });
    }
    while (out.length > 0 && !out.at(-1)?.text.trim()) out.pop();
    return out;
  }
  /** That line in the middle of the screen, told apart for a moment. */
  goToLine(line: number) {
    const buffer = this.xterm.buffer.normal;
    this.xterm.scrollToLine(Math.max(0, line - Math.floor(this.xterm.rows / 3)));
    const marker = this.xterm.registerMarker(line - buffer.baseY - buffer.cursorY);
    if (marker) this.flash(marker);
  }
  /** The last lines on screen, for a shell that marks nothing. */
  tail(count = 200): string {
    const buffer = this.xterm.buffer.normal;
    const end = buffer.baseY + buffer.cursorY + 1;
    return this.lines(Math.max(0, end - count), end);
  }

  goTo(id: string) {
    const block = this.view.blocks.find((one) => one.id === id);
    if (!block) return;
    if (block.start.isDisposed) return this.xterm.scrollToTop();
    this.xterm.scrollToLine(Math.max(0, block.start.line - 1));
    this.flash(block.start);
  }
  private flash(marker: IMarker) {
    const decoration = this.xterm.registerDecoration({ marker, x: 0, width: this.xterm.cols, height: 1 });
    decoration?.onRender((element) => element.classList.add("block-flash"));
    setTimeout(() => decoration?.dispose(), 900);
  }
  /** From what is on screen, the block before or after; with `failed`, only the ones that went wrong. */
  step(direction: -1 | 1, failed = false): Block | null {
    const top = this.xterm.buffer.active.viewportY + 1;
    const all = this.view.blocks.filter((one) => !one.start.isDisposed && (!failed || (one.exit !== null && one.exit !== 0)));
    const found = direction < 0 ? all.filter((one) => one.start.line < top).pop() : all.find((one) => one.start.line > top);
    if (found) this.goTo(found.id);
    else if (direction > 0) this.xterm.scrollToBottom();
    return found ?? null;
  }
  lastFailed(): Block | null {
    return this.view.blocks.filter((one) => one.exit !== null && one.exit !== 0).pop() ?? null;
  }

  // --- Files in the text ------------------------------------------------------------------------

  /** Each `[Image #2]` of what was sent shows its picture: over it, and in large with a click. */
  private pictures(line: number) {
    const buffer = this.xterm.buffer.active;
    const text = buffer.getLine(line - 1)?.translateToString(true) ?? "";
    const found = [...text.matchAll(/\[Image #?(\d+)\]/g)];
    if (found.length === 0) return [];
    // The one being written has its own under it.
    const [top, bottom] = around(this.drawn());
    const y = line - 1 - buffer.baseY;
    if (y >= top && y <= bottom) return [];
    return found.flatMap((match) => {
      const which = () => sentAt(Array.from({ length: buffer.baseY + top }, (_, at) => buffer.getLine(at)?.translateToString(true) ?? ""), buffer.baseY + top, line - 1, match.index, match[0]);
      const file = this.events.picture?.(match[1], which);
      if (!file) return [];
      return {
        range: { start: { x: this.column(line, match.index) + 1, y: line }, end: { x: this.column(line, match.index) + match[0].length, y: line } },
        text: match[0],
        file,
        activate: () => this.events.view?.(file),
        hover: (event: MouseEvent) => this.events.peek?.(file, event.clientX, event.clientY),
        leave: () => this.events.peek?.(null),
      };
    });
  }
  /** The column of a letter: before it there may be some that take two. */
  private column(line: number, index: number): number {
    const row = this.xterm.buffer.active.getLine(line - 1);
    let x = 0;
    for (let seen = 0; row && x < this.xterm.cols; x++) {
      const cell = row.getCell(x);
      if (cell?.getWidth() === 0) continue;
      if (seen >= index) break;
      seen += cell?.getChars().length || 1;
    }
    return x;
  }
  /** The whole line that this row is part of, with where each of its letters is. A program that breaks its lines by itself
   *  says nothing of it: an address that gets to the edge goes on in the next one. */
  private wholeLine(line: number): { text: string; at: { x: number; y: number }[] } {
    const buffer = this.xterm.buffer.active;
    const { cols } = this.xterm;
    const full = (y: number) => {
      const cell = buffer.getLine(y)?.getCell(cols - 1);
      return cell !== undefined && (cell.getWidth() === 0 || cell.getChars().trim() !== "");
    };
    let y = line - 1;
    while (y > 0 && line - y < 20 && (buffer.getLine(y)?.isWrapped || full(y - 1))) y--;
    let text = "";
    let at: { x: number; y: number }[] = [];
    for (; y < buffer.length && y < line + 20; y++) {
      const row = buffer.getLine(y);
      if (!row) break;
      const goesOn = row.isWrapped || (full(y - 1) && /https?:\/\/[^\s"'<>`]*$/.test(text) && /^[^\s"'<>`]/.test(row.translateToString(true)));
      if (!goesOn) {
        if (y >= line) break;
        text = "";
        at = [];
      }
      for (let x = 0; x < cols; x++) {
        const cell = row.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        text += chars;
        for (let i = 0; i < chars.length; i++) at.push({ x: x + 1, y: y + 1 });
      }
    }
    return { text, at };
  }
  /** Addresses, and what looks like a file. Whether it exists is asked when it is opened. */
  private links(line: number) {
    const { text, at } = this.wholeLine(line);
    const found = [...text.matchAll(/https?:\/\/[^\s"'<>`]+[^\s"'<>`.,;:)\]}]|(?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]+(?::\d+(?::\d+)?)?|\b[\w@+-]+\.[a-z]{1,5}:\d+(?::\d+)?/gi)];
    return found
      .map((match) => ({ match, start: at[match.index], end: at[match.index + match[0].length - 1] }))
      .filter(({ start, end }) => start.y <= line && end.y >= line)
      .map(({ match, start, end }) => ({
        range: { start, end },
        text: match[0],
        activate: (event: MouseEvent, value: string) => {
          if (isMac() ? !event.metaKey : !event.ctrlKey) return;
          if (/^https?:/.test(value)) void ipc.openExternal(value).catch(() => {});
          else this.events.open?.(value);
        },
      }));
  }
  /** What is there to be taken: the selection, a picture, a path or an address. */
  private thingAt(clientX: number, clientY: number): Held | null {
    const screen = this.host.querySelector(".xterm-screen")?.getBoundingClientRect();
    if (!screen || clientX < screen.left || clientX >= screen.right || clientY < screen.top || clientY >= screen.bottom) return null;
    const { cols, rows, buffer } = this.xterm;
    const x = Math.floor(((clientX - screen.left) / screen.width) * cols) + 1;
    const y = buffer.active.viewportY + Math.floor(((clientY - screen.top) / screen.height) * rows) + 1;
    const [here, after] = [y * cols + x, (at: { x: number; y: number }) => at.y * cols + at.x];
    // This one is counted from zero, and its end is the cell after the last one.
    const chosen = this.xterm.getSelectionPosition();
    if (chosen && here > after(chosen.start) + cols && here <= after(chosen.end) + cols) return { kind: "text", text: this.xterm.getSelection() };
    const on = ({ range }: { range: { start: { x: number; y: number }; end: { x: number; y: number } } }) => here >= after(range.start) && here <= after(range.end);
    const picture = this.pictures(y).find(on);
    if (picture?.file.path) return { kind: "file", text: picture.file.name, path: picture.file.path };
    const link = this.links(y).find(on);
    // Without the line it speaks of.
    if (link && !/^https?:/.test(link.text)) return { kind: "path", text: link.text.replace(/(?::\d+){1,2}$/, "") };
    return link ? { kind: "text", text: link.text } : null;
  }
  /** The selection, or the word where the cursor is. */
  underCursor(): string {
    const chosen = this.xterm.getSelection().trim();
    if (chosen) return chosen.split("\n")[0];
    const buffer = this.xterm.buffer.active;
    const text = buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true) ?? "";
    const at = Math.max(0, Math.min(buffer.cursorX, text.length) - 1);
    const before = text.slice(0, at + 1).match(/\S*$/)?.[0] ?? "";
    return before + (text.slice(at + 1).match(/^\S*/)?.[0] ?? "");
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.rests);
    this.follow(false);
    this.generation++;
    void ipc.termClose(this.id);
    this.detach();
    this.xterm.dispose();
    this.watchers.clear();
  }
}

/** Every terminal that is open, by its pane. */
export const terms = new Map<string, Term>();
export function termOf(id: string): Term {
  let term = terms.get(id);
  if (!term) {
    term = new Term(id);
    terms.set(id, term);
  }
  return term;
}
export function closeTerm(id: string) {
  terms.get(id)?.dispose();
  terms.delete(id);
}
export const homeCwd = () => platform.home;
