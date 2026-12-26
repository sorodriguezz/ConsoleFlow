import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IDecoration, type IMarker } from "@xterm/xterm";
import { duration } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { isMac, isWindows, platform } from "../lib/platform";
import { terminalTheme } from "../lib/theme";
import { agentIn } from "../lib/usage";
import { canInterrupt, plainTitle, spinner, titleSpins } from "../lib/working";
import { accentIn, settings, shownTheme, useSettings } from "../state/settings";
import { compare, type Piece, type Screen, steps, traceOf } from "./message";
import { readCommand, readCwd, readNotification } from "./osc";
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

/** `queued`: starts by itself when there is room. `restored`: waits for the user to start it. */
export type Phase = "starting" | "running" | "exited" | "failed" | "queued" | "restored";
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
  key: (event: KeyboardEvent) => boolean;
  files: (files: File[]) => void;
  confirmPaste: (text: string) => Promise<boolean>;
  open: (text: string) => void;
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
}

/** Acknowledged in portions of this size: often enough not to stop the program, not once per write. */
const ACK = 64 * 1024;
const MAX_BLOCKS = 500;
/** Without keys for this long the cursor stays still: drawing it was half of what the app used at rest. */
const REST = 15_000;
/** Without a new sign of it for this long, it is not at work. */
const STILL = 1600;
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
  private sized = { cols: 0, rows: 0 };
  /** Its place on screen is known, and with it how wide it is. */
  private place = () => {};
  private readonly placed = new Promise<void>((done) => (this.place = done));
  private generation = 0;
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
    this.view = { phase: "starting", title: "", cwd: "", busy: null, blocks: [], integrated: false, exit: null, problem: null, alternate: false, scrolled: false };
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
    xterm.onData((data) => {
      this.awake();
      this.send(data);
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
    xterm.registerLinkProvider({ provideLinks: (line, done) => done(this.links(line)) });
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

  async start(spec: Spec, fresh = true) {
    const generation = ++this.generation;
    if (!fresh) this.xterm.reset();
    for (const block of this.view.blocks) block.decoration?.dispose();
    this.unacked = 0;
    this.outbox = "";
    this.promptMarker = null;
    this.follow(spec.agent !== null);
    this.update({ phase: "starting", cwd: spec.cwd, blocks: [], busy: null, exit: null, problem: null, title: "" });
    // A shell that starts with the wrong width draws its first prompt twice. The ones of a tab that is
    // not in front have no place yet: they take the size of the last one that did.
    await Promise.race([this.placed, new Promise((done) => setTimeout(done, 200))]);
    if (generation !== this.generation) return;
    if (!this.xterm.element && lastSize) this.xterm.resize(lastSize.cols, lastSize.rows);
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
      const cwd = this.view.cwd === spec.cwd ? opened.cwd : this.view.cwd;
      this.update({ phase: this.view.exit ? "exited" : "running", cwd, integrated: opened.integrated });
      if (this.xterm.cols !== cols || this.xterm.rows !== rows) this.resized(this.xterm.cols, this.xterm.rows);
      this.pump();
    } catch (error) {
      if (generation === this.generation) this.update({ phase: "failed", problem: String(error) });
    }
  }
  hold(phase: "queued" | "restored", cwd: string) {
    this.update({ phase, cwd });
  }

  private receive(bytes: Uint8Array) {
    this.xterm.write(bytes, () => {
      this.parsed += bytes.length;
      this.heard = Date.now();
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
      this.update({ exit, phase: "exited" });
      this.events.exit?.();
    });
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
    this.send("\r");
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
    const { viewportY, baseY } = this.xterm.buffer.active;
    this.update({ scrolled: viewportY < baseY });
  }

  private key(event: KeyboardEvent): boolean {
    if (event.type !== "keydown") return true;
    // While a letter is being composed every key belongs to the input method.
    if (event.isComposing || event.keyCode === 229) return this.typing?.key(event) ?? true;
    if (this.events.key?.(event)) {
      event.preventDefault();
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
      if (this.xterm.modes.bracketedPasteMode && this.view.busy) {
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

  // --- Blocks -----------------------------------------------------------------------------------

  private marks() {
    const { parser } = this.xterm;
    parser.registerOscHandler(7, (data) => {
      const path = readCwd(data, isWindows());
      if (path && path !== this.view.cwd) {
        this.update({ cwd: path });
        this.events.cwd?.(path);
      }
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
      else if (mark === "C") this.begin();
      else if (mark === "D") this.finish(code === undefined ? null : Number.parseInt(code, 10));
      return true;
    });
    for (const code of [9, 777] as const) {
      parser.registerOscHandler(code, (data) => {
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
    this.update({ blocks: this.view.blocks.map((one) => (one.id === id ? { ...one, ...change } : one)), ...(idle ? { busy: null } : {}) });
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
    this.flash(block);
  }
  private flash(block: Block) {
    const decoration = this.xterm.registerDecoration({ marker: block.start, x: 0, width: this.xterm.cols, height: 1 });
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

  /** Addresses, and what looks like a file. Whether it exists is asked when it is opened. */
  private links(line: number) {
    const text = this.xterm.buffer.active.getLine(line - 1)?.translateToString(true) ?? "";
    const found = [...text.matchAll(/https?:\/\/[^\s"'<>`]+[^\s"'<>`.,;:)\]}]|(?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]+(?::\d+(?::\d+)?)?|\b[\w@+-]+\.[a-z]{1,5}:\d+(?::\d+)?/gi)];
    return found.map((match) => ({
      range: { start: { x: match.index + 1, y: line }, end: { x: match.index + match[0].length, y: line } },
      text: match[0],
      activate: (event: MouseEvent, value: string) => {
        if (isMac() ? !event.metaKey : !event.ctrlKey) return;
        if (/^https?:/.test(value)) void ipc.openExternal(value).catch(() => {});
        else this.events.open?.(value);
      },
    }));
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
