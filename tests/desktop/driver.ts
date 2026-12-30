import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * The real application, driven from Node: its Rust side, its real webview, its content policy and its
 * permissions. It runs on a profile of its own (`CONSOLEFLOW_DATA_DIR`), so nothing of the user's is
 * read or written, and the binary is the one `pnpm desktop:build` leaves (`--features test-bridge`).
 */
export const BINARY = fileURLToPath(
  new URL(`../../src-tauri/target/bridge/${process.env.CONSOLEFLOW_PROFILE ?? "debug"}/consoleflow${process.platform === "win32" ? ".exe" : ""}`, import.meta.url),
);

/** The machines of GitHub draw without a graphics card and share their processor: there everything waits longer. */
export const PATIENCE = process.env.CI ? 4 : 1;

type Event = { event: string; payload: unknown };

export class App {
  private child: ChildProcess;
  private asks = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private listeners = new Set<(event: Event) => void>();
  private gone: Promise<void>;
  readonly ready: Promise<void>;
  stderr = "";
  /** The addresses the app asked the system browser to open, which here is nobody. */
  readonly browser: string[] = [];

  readonly profile: string;
  /** The language it opened in, before the suite chose its own. */
  opened = "";

  constructor(profile: string, env: Record<string, string> = {}) {
    this.profile = profile;
    // Another copy of it, for whoever needs it inside a bundle.
    // The shells read a start-up file of the suite's own: nothing it types ends up in the history of
    // whoever is at the machine, and the prompt is the same everywhere.
    const shell = join(profile, "shell");
    mkdirSync(shell, { recursive: true });
    writeFileSync(join(shell, ".zshrc"), "PROMPT='%~ %# '\nunset HISTFILE\n");
    const own = { CONSOLEFLOW_DATA_DIR: profile, ZDOTDIR: shell, HISTFILE: "/dev/null", ...(process.platform === "win32" ? {} : { SHELL: "/bin/zsh" }) };
    this.child = spawn(env.CONSOLEFLOW_BINARY ?? BINARY, [], { env: { ...process.env, ...own, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.on("data", (text) => (this.stderr += text));
    let up: () => void;
    this.ready = new Promise((resolve) => (up = resolve));
    this.gone = new Promise((resolve) =>
      this.child.once("exit", (code, signal) => {
        const error = new Error(`the app ended (${code ?? signal})\n${this.stderr}`);
        for (const ask of this.asks.values()) ask.reject(error);
        this.asks.clear();
        resolve();
      }),
    );
    createInterface({ input: this.child.stdout! }).on("line", (line) => {
      if (!line.startsWith("{")) return;
      const message = JSON.parse(line);
      if (message.ready) return up();
      if (message.browser) return void this.browser.push(message.browser);
      if (message.relayed) return this.listeners.forEach((listener) => listener(message.relayed));
      const ask = this.asks.get(message.id);
      this.asks.delete(message.id);
      if (message.ok) ask?.resolve(message.value as never);
      else ask?.reject(new Error(typeof message.value === "string" ? message.value : JSON.stringify(message.value)));
    });
  }

  /** One that gets no answer fails by itself, naming what was asked, instead of stopping the whole suite. */
  private ask<T>(op: string, fields: object = {}, ms = 30_000): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.asks.delete(id)) reject(new Error(`no answer in ${ms} ms to ${op} ${JSON.stringify(fields).slice(0, 400)}`));
      }, ms);
      this.asks.set(id, { resolve: (value) => (clearTimeout(timer), resolve(value as T)), reject: (error) => (clearTimeout(timer), reject(error)) });
      this.child.stdin?.write(`${JSON.stringify({ op, id, ...fields })}\n`);
    });
  }

  /** Runs in the page. `fn` is sent as text: it sees the page and `arg`, not what is around it here. */
  eval<T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> {
    return this.ask<T>("eval", { js: `return (${fn.toString()})(${JSON.stringify(arg) ?? "undefined"})` });
  }
  /** A command, by the page's own way of calling it: permissions apply. */
  invoke<T>(command: string, args: unknown = {}): Promise<T> {
    return this.eval(
      ({ command, args }) => (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<T> } }).__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  }
  /** What the next system dialogs answer. */
  choose = (...paths: string[]) => this.ask<null>("choose", { paths });
  menu = (item: string) => this.ask<null>("menu", { item });
  snapshot = (path: string) => this.ask<null>("snapshot", { path });
  /** The right button through the system, at a point of the page (macOS). */
  rightClick = (x: number, y: number) => this.ask<{ emptied: number; menu: boolean }>("right_click", { x, y });
  /** Keys pressed for real, through AppKit and the input methods (macOS): the code of each and its letters. */
  keys = (keys: [number, string][]) => this.ask<null>("keys", { keys });
  /** What the system does when it completes or corrects a word that was typed (macOS). */
  replace = (text: string, from: number, length: number) => this.ask<null>("replace", { text, from, length });
  /** What the system leaves without deciding: what it offers to go on with, in grey, or a letter being made (macOS). */
  mark = (text: string, offered = true) => this.ask<null>("mark", { text, offered });
  /** Files let go at a point of the page, as the system tells it (macOS). Without files, words: `choose` says which. */
  drop = (x: number, y: number, ...paths: string[]) => this.ask<null>("drop", { x, y, paths });
  /** What the Finder and the Dock ask to open. */
  openPaths = (...paths: string[]) => this.ask<null>("open", { paths });
  /** The button of the window that closes it, and what brings it back. */
  close = () => this.ask<null>("close");
  bringUp = () => this.ask<null>("bring_up");
  /** "Quit" from the Dock (macOS). */
  terminate = () => this.ask<null>("terminate");
  /** Whether it is out of sight altogether, and not only minimized. */
  hidden = () => this.ask<boolean>("hidden");
  /** Whether Windows says where its icon is. */
  icon = () => this.ask<boolean>("icon");
  /** Whether the window is anywhere to be seen. */
  seen = () => this.ask<boolean>("seen");
  /** Takes the window to the screen with the most points, for the pictures (macOS). */
  sharpest = () => this.ask<null>("sharpest");
  resize = (width: number, height: number) => this.ask<null>("resize", { width, height });

  /** Hears the backend's events from here, through a listener of the page's. */
  async relay(events: string[], listener: (event: Event) => void): Promise<void> {
    this.listeners.add(listener);
    await this.eval(async (names) => {
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown>; transformCallback: (f: (e: Event) => void) => number } }).__TAURI_INTERNALS__;
      for (const event of names) {
        const handler = internals.transformCallback((e) => {
          void internals.invoke("plugin:event|emit", { event: "test-bridge:reply", payload: { relayed: { event: e.event, payload: e.payload } } });
        });
        await internals.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
      }
    }, events);
  }

  /** Waits for something in the page to be true. */
  async until<A = undefined>(what: string, fn: (arg: A) => unknown, arg?: A, ms = 6_000): Promise<void> {
    const end = Date.now() + ms * PATIENCE;
    // Asked again when the answer is slow. The page remembers what already came true, so that a click
    // whose answer was late is not a second click.
    const id = JSON.stringify(crypto.randomUUID());
    const js = `const met = (window.__met ??= new Set()); if (met.has(${id})) return true;
      if (!(await (${fn.toString()})(${JSON.stringify(arg) ?? "undefined"}))) return false;
      met.add(${id}); return true;`;
    const asked = () => this.ask<boolean>("eval", { js }, 5_000);
    for (;;) {
      // A question asked while the page is being replaced is never answered.
      const unanswered = new Promise<false>((done) => setTimeout(() => done(false), 1_500));
      if (await Promise.race([asked().catch(() => false), unanswered])) return;
      if (Date.now() > end) throw new Error(`waited ${ms} ms for: ${what}\n${await this.text()}`);
      await new Promise((done) => setTimeout(done, 40));
    }
  }
  text = () => this.eval(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 3000));

  /** Clicks the visible control whose label or text is `name`. */
  async click(name: string | RegExp, options: { within?: string; nth?: number } = {}): Promise<void> {
    const arg = { source: typeof name === "string" ? name : name.source, exact: typeof name === "string", within: options.within ?? null, nth: options.nth ?? 0 };
    const find = (a: typeof arg) => {
      // What is on its way out is still seen, but nobody can press it.
      const here = (one: Element) => !one.closest("[inert]");
      const root = a.within ? [...document.querySelectorAll(a.within)].find(here) : document;
      const all = [...(root?.querySelectorAll<HTMLElement>('button,[role="button"],[role="menuitem"],[role="option"],[role="tab"],[role="radio"],[role="treeitem"],label,summary,a') ?? [])];
      const matches = (text: string | null | undefined) => {
        const plain = (text ?? "").replace(/\s+/g, " ").trim();
        return a.exact ? plain === a.source : new RegExp(a.source).test(plain);
      };
      const hit = all.filter((e) => here(e) && e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled && (matches(e.getAttribute("aria-label")) || matches(e.textContent)))[a.nth];
      if (!hit) return false;
      hit.scrollIntoView({ block: "nearest" });
      const at = hit.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2, button: 0 };
      hit.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerId: 1 }));
      hit.dispatchEvent(new MouseEvent("mousedown", init));
      hit.focus();
      hit.dispatchEvent(new PointerEvent("pointerup", { ...init, pointerId: 1 }));
      hit.dispatchEvent(new MouseEvent("mouseup", init));
      hit.click();
      return true;
    };
    await this.until(`a control named ${name}`, find, arg);
  }

  /** Types into a field the way React sees it. */
  async fill(selector: string, value: string): Promise<void> {
    await this.until(
      `a field ${selector}`,
      ({ selector, value }) => {
        const field = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector)].find((e) => !e.closest("[inert]") && e.getClientRects().length > 0);
        if (!field) return false;
        field.focus();
        const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      },
      { selector, value },
    );
  }
  press = (key: string, init: KeyboardEventInit = {}) =>
    this.eval(({ key, init }) => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })), { key, init });

  async quit(): Promise<void> {
    if (this.child.exitCode === null) this.child.stdin?.write('{"op":"quit"}\n');
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 5_000);
    await this.gone;
    clearTimeout(timer);
  }
  /** Ends it the way a crash or a power cut would. */
  async kill(): Promise<void> {
    this.child.kill("SIGKILL");
    await this.gone;
  }
  /** Types into the focused terminal, as the keyboard would. */
  type = (text: string, pane?: string) =>
    this.eval(
      ({ text, pane }) => {
        const { terms, workspace } = (window as unknown as { __cf: { terms: Map<string, { xterm: { input: (t: string, user: boolean) => void } }>; workspace: { getState: () => { tabs: { id: string; focused: string }[]; active: string } } } }).__cf;
        const { tabs, active } = workspace.getState();
        terms.get(pane ?? tabs.find((tab) => tab.id === active)?.focused ?? "")?.xterm.input(text, true);
      },
      { text, pane },
    );
  /** What the terminal in front remembers, as text. */
  screen = (pane?: string) =>
    this.eval((pane) => {
      const { terms, workspace } = (window as unknown as { __cf: { terms: Map<string, { xterm: { buffer: { active: { length: number; getLine: (at: number) => { translateToString: (trim: boolean) => string; isWrapped: boolean } | undefined } } } }>; workspace: { getState: () => { tabs: { id: string; focused: string }[]; active: string } } } }).__cf;
      const { tabs, active } = workspace.getState();
      const buffer = terms.get(pane ?? tabs.find((tab) => tab.id === active)?.focused ?? "")?.xterm.buffer.active;
      if (!buffer) return "";
      let text = "";
      for (let at = 0; at < buffer.length; at++) {
        const line = buffer.getLine(at);
        text += (at > 0 && !line?.isWrapped ? "\n" : "") + (line?.translateToString(true) ?? "");
      }
      return text.trimEnd();
    }, pane);
  async shows(text: string | RegExp, pane?: string, ms = 10_000): Promise<void> {
    const end = Date.now() + ms * PATIENCE;
    for (;;) {
      const now = await this.screen(pane);
      if (typeof text === "string" ? now.includes(text) : text.test(now)) return;
      if (Date.now() > end) throw new Error(`waited ${ms} ms for the terminal to show ${text}\n${now.slice(-2000)}`);
      await new Promise((done) => setTimeout(done, 40));
    }
  }
  get pid() {
    return this.child.pid;
  }
}

const running = new Set<App>();

export const newProfile = () => mkdtempSync(join(tmpdir(), "consoleflow-test-"));

export async function launch(profile = newProfile(), env?: Record<string, string>): Promise<App> {
  const app = new App(profile, env);
  running.add(app);
  await Promise.race([app.ready, new Promise((_, reject) => setTimeout(() => reject(new Error(`the app did not start\n${app.stderr}`)), 20_000))]);
  await app.until("the window to be ready", () => document.querySelector("header") !== null, undefined, 20_000);
  app.opened = await app.eval(() => document.documentElement.lang);
  // The suites speak the language the app was written in, whatever the machine speaks.
  await app.eval(() => {
    const { setLanguage, settings } = (window as unknown as { __cf: { setLanguage: (language: string, locale: string) => string; settings: { getState: () => { set: (key: string, value: string) => void } } } }).__cf;
    setLanguage("es", "es");
    settings.getState().set("language", "es");
    // The web view of Windows answers a promise to these, and the other two nothing: an effect that gives it back
    // to React by mistake takes the whole page down, and only there.
    const all = Element.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ["scroll", "scrollTo", "scrollBy", "scrollIntoView"]) {
      const own = all[name];
      all[name] = function (this: Element, ...args) {
        return Promise.resolve(own.apply(this, args));
      };
    }
    // The window takes the keyboard when it opens: what whoever is at the machine was typing does not
    // go into the shells of the suite. The keys of the suite are never "trusted".
    const w = window as unknown as { __strangers: number; __own?: boolean };
    w.__strangers = 0;
    for (const type of ["keydown", "keypress", "keyup"])
      window.addEventListener(type, (event) => {
        if (!event.isTrusted || w.__own) return;
        w.__strangers++;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
  });
  return app;
}

/** Ends what a suite opened and takes its profiles away. */
export async function closeAll(): Promise<void> {
  const profiles = new Set<string>();
  for (const app of running) {
    profiles.add(app.profile);
    await app.quit();
  }
  running.clear();
  await Promise.all([...profiles].map(forgetProbe));
  for (const profile of profiles) rmSync(profile, { recursive: true, force: true });
}

/** An application ended while it was asking whether the keychain works leaves its question there. */
async function forgetProbe(profile: string): Promise<void> {
  if (process.platform !== "darwin") return;
  const service = `dev.sorodriguezz.consoleflow.profile-${createHash("sha256").update(realpathSync(profile)).digest("hex").slice(0, 12)}`;
  await new Promise<void>((done) => execFile("security", ["delete-generic-password", "-a", "consoleflow-probe", "-s", service], () => done()));
}
