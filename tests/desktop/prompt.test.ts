import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, newTab, perform, run, sleep } from "./page";

const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-prompt-")));
const servers: Server[] = [];
afterAll(async () => {
  await closeAll();
  for (const server of servers) server.closeAllConnections(), server.close();
});

const folder = (name: string) => {
  const path = join(work, name);
  mkdirSync(path, { recursive: true });
  return path;
};
const repo = (name: string, branch: string) => {
  const path = folder(name);
  execFileSync("git", ["init", "-q", "-b", branch, path]);
  return path;
};
/** A shell nobody set up: the prompt it has is the one it came with. */
const stock = { ZDOTDIR: folder("nada") };
const change = (app: App, part: object) => app.eval((part) => window.__cf.settings.getState().set("prompt", { ...window.__cf.settings.getState().settings.prompt, ...part }), part);
const last = async (app: App) => (await app.screen()).split("\n").filter(Boolean).at(-1)!;
const dialog = (app: App) => app.eval(() => document.querySelector('[role="dialog"]')?.textContent ?? null);

describe("the prompt", () => {
  let app: App;
  const shop = repo("web/tienda", "develop");
  it("is the app's where the shell has none of its own, from the first line", async () => {
    app = await launch(newProfile(), stock);
    await app.shows(/\ue0b0/);
    expect(await app.screen()).not.toContain("%");
    await run(app, `cd '${shop}'`);
    await app.shows(/…\/web\/tienda.*develop/);
    expect(await last(app)).not.toContain("●");
    writeFileSync(join(shop, "a.txt"), "x");
    expect((await run(app, "(exit 3)")).exit).toBe(3);
    await app.shows(/develop ●1 .*✕ 3/);
  });

  it("goes on looking after one slow Git, and stops where it is always slow", async () => {
    const [bin, shop] = [folder("lento"), repo("web/lenta", "main")];
    const asked = () => readFileSync(join(bin, "veces"), "utf8").length;
    writeFileSync(join(bin, "veces"), "");
    writeFileSync(join(bin, "tarda"), "");
    writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf x >> '${bin}/veces'\n[ -e '${bin}/tarda' ] && sleep 0.6\nexec /usr/bin/git "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    await app.shows(/\ue0b0/, await newTab(app));
    await run(app, `PATH='${bin}':$PATH`);
    await run(app, `cd '${shop}'`);
    await app.shows(/lenta.*main/);
    rmSync(join(bin, "tarda"));
    writeFileSync(join(shop, "a.txt"), "x");
    await run(app, "true");
    await app.shows(/main ●1/);
    writeFileSync(join(bin, "tarda"), "");
    await run(app, "true");
    await run(app, "true");
    await sleep(1_000);
    const before = asked();
    await run(app, "true");
    await sleep(300);
    expect(asked()).toBe(before);
    await perform(app, "pane.close");
  });

  it("changes in the terminals that are open, and its lines are still blocks", async () => {
    await change(app, { style: "plain", twoLines: true, icons: false, count: false, pieces: ["dir", "git"] });
    await sleep(400);
    await run(app, "true");
    await app.shows(/tienda \S develop ●\s*\n❯$/);
    expect(await run(app, "echo dos")).toMatchObject({ command: "echo dos", exit: 0 });
    await change(app, { when: "never" });
    await sleep(400);
    await run(app, "true");
    // The one zsh comes with: on Linux it does not say the folder.
    await app.shows(process.platform === "darwin" ? /tienda %$/ : /\S%$/);
    await change(app, { when: "stock", style: "pills", twoLines: false });
    await sleep(400);
    await run(app, "true");
    await app.shows(/\ue0b4 ❯$/);
  });

  it("the ones that were already drawn take the new colours too, also the one that waits", async () => {
    await change(app, { style: "ribbon", twoLines: true, icons: true, scheme: "accent" });
    await app.eval(() => window.__cf.settings.getState().set("accent", "neon-pink"));
    await sleep(400);
    await app.type("clear\r");
    await sleep(500);
    await run(app, "echo uno");
    await run(app, "echo dos");
    /** The grounds and the colours of letter that there are, and in how many lines. */
    const colors = () => app.eval(() => {
      const term = [...window.__cf.terms.values()].find((one: { snapshot(): { integrated: boolean } }) => one.snapshot().integrated)!;
      const { active } = term.xterm.buffer;
      const lines: string[][] = [];
      for (let y = 0; y < active.length; y++) {
        const found = new Set<string>();
        for (let x = 0; x < term.xterm.cols; x++) {
          const cell = active.getLine(y)?.getCell(x);
          if (cell?.isBgRGB()) found.add(`bg ${cell.getBgColor().toString(16)}`);
          if (cell?.isFgRGB()) found.add(`fg ${cell.getFgColor().toString(16)}`);
        }
        if ([...found].some((one) => one.startsWith("bg"))) lines.push([...found]);
      }
      return lines;
    }) as Promise<string[][]>;
    const pink = await colors();
    expect(pink.length).toBeGreaterThanOrEqual(3);
    if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "prompt-rosa.png"));
    await app.eval(() => window.__cf.settings.getState().set("accent", "neon-yellow"));
    await eventually("the new ones", async () => (await colors()).flat().every((one) => !pink[0].slice(0, 2).includes(one)));
    const yellow = await colors();
    expect(yellow.length).toBe(pink.length);
    if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "prompt-amarillo.png"));
    // The next one that the shell draws is one more like them.
    await run(app, "echo tres");
    expect(new Set((await colors()).slice(0, -1).map(String)).size).toBeLessThanOrEqual(new Set(yellow.map(String)).size);
    await app.eval(() => window.__cf.settings.getState().set("accent", "theme"));
  });

  it("is drawn in the order that was chosen, and counts what changed and what is left to push and to pull", async () => {
    const far = repo("web/lejos", "main");
    const git = (...args: string[]) => execFileSync("git", ["-C", far, "-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...args]);
    for (const name of ["1", "2", "3"]) git("commit", "-q", "--allow-empty", "-m", name);
    git("branch", "origen");
    git("reset", "-q", "--hard", "HEAD~2");
    git("commit", "-q", "--allow-empty", "-m", "4");
    git("branch", "-q", "--set-upstream-to=origen");
    for (const name of ["a", "b"]) writeFileSync(join(far, name), "x");
    await change(app, { style: "brackets", twoLines: true, frame: true, icons: false, count: true, path: "name", sign: "lambda", pieces: ["git", "jobs", "dir"] });
    await sleep(400);
    await run(app, `cd '${far}'`);
    await app.shows(/╭─ \[\S main ↑1 ↓2 ●2\] \[lejos\]\s*\n╰─λ$/);
    await app.type("sleep 30 &\r");
    await app.shows(/●2\] \[\S 1\] \[lejos\]/);
    await run(app, "kill %1");
    await change(app, { style: "words", frame: false, twoLines: false, pieces: ["dir", "git"], count: false });
    await sleep(400);
    await run(app, "true");
    await app.shows(/en lejos rama main ● λ$/);
    for (const [style, ends] of [
      ["dots", /─┤ lejos ├──┤ \S main ● ├─ λ$/],
      ["pixel", /▟lejos▙ ▟\S main ●▙ λ$/],
      ["slant", /\ue0balejos\ue0bc \ue0ba\S main ●\ue0bc λ$/],
      ["badge", / {2}lejos {3}\S {2}main ● {2}λ$/],
      ["underline", /lejos {2}\S main ● {2}λ$/],
      ["round", /\ue0b6 lejos │ \S main ● \ue0b4$/],
      ["fade", /░▒▓ lejos ▓▒░ \S main ● ▓▒░$/],
    ] as const) {
      await change(app, { style });
      await sleep(400);
      await run(app, "true");
      await app.shows(ends);
    }
    if (process.env.SHOTS) {
      await change(app, { icons: true });
      await app.type("clear\r");
      for (const style of ["ribbon", "round", "fade", "pills", "slant", "pixel", "badge", "underline", "plain", "dots", "brackets", "words"]) {
        await change(app, { style });
        await sleep(300);
        await run(app, `echo ${style}`);
      }
      await app.snapshot(join(process.env.SHOTS, "prompt-real.png"));
      await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "prompt" } }));
      await app.eval(() => new Promise((done) => setTimeout(done, 400)));
      await app.snapshot(join(process.env.SHOTS, "prompt-estilos.png"));
      await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    }
    await change(app, { style: "pills", icons: false, path: "short", sign: "chevron", pieces: ["dir", "git"] });
    await sleep(400);
    await run(app, "true");
  });

  it("is shortened where it does not fit, so that its frame does not break", async () => {
    const long = repo("web/un-proyecto-de-nombre-largo", "funcion/una-rama-de-nombre-largo");
    await change(app, { style: "ribbon", twoLines: true, frame: true, path: "short", pieces: ["who", "dir", "git", "clock"] });
    await sleep(400);
    await run(app, `cd '${long}'`);
    for (const width of [760, 1180]) {
      await app.resize(width, 700);
      let rows: string[] = [];
      // The window may still be changing its size: what was drawn before that is not drawn again.
      await eventually(`two rows at ${width}`, async () => {
        await sleep(400);
        await app.type("clear\r");
        await sleep(600);
        rows = (await app.screen()).split("\n").filter((line) => line.trim());
        return rows.length === 2;
      });
      const cols = await app.eval(() => { const s = window.__cf.workspace.getState(); return window.__cf.terms.get(s.tabs.find((tab: { id: string }) => tab.id === s.active).focused).xterm.cols as number; });
      expect(rows[0].length).toBeLessThan(cols);
      expect(rows[0]).toMatch(/^╭─ .*un-pro.*funci/);
    }
    await change(app, { style: "pills", twoLines: false, frame: false, pieces: ["dir", "git"] });
    await sleep(400);
    await run(app, "true");
  });

  it("runs nothing of what a branch or a folder is called", async () => {
    const odd = repo("x/$(touch corrio)%n", "a$(touch${IFS}corrio)`touch${IFS}corrio`%m");
    for (const shell of ["zsh", "bash"]) {
      // The bash of macOS does not say when a command ends.
      await app.type(`cd '${odd}'\r`);
      await app.shows("a$(touch${IFS}corrio)`touch${IFS}corrio`%m");
      if (shell === "zsh") await app.eval(() => window.__cf.settings.getState().set("shell", window.__cf.workspace.getState().shells.find((one: { program: string }) => one.program.endsWith("/bash"))?.id ?? ""));
      if (shell === "zsh") await newTab(app);
      await app.shows(/❯/, await front(app));
    }
    expect(readdirSync(odd)).toEqual([".git"]);
  });

  it("leaves alone the one somebody set up, unless it is asked for", async () => {
    // The shell of the suites has its own.
    const own = await launch();
    await own.shows(/%/);
    expect(await own.screen()).not.toMatch(/[\ue0b0-\ue0b6❯]/);
    await change(own, { when: "always" });
    await sleep(400);
    await run(own, "true");
    await own.shows(/\ue0b0/);
    await own.quit();
  });

  it("is chosen in the settings with the app's own lists, by keyboard too", async () => {
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "prompt" } }));
    expect(await app.eval(() => document.querySelectorAll("select").length)).toBe(0);
    await app.click(/^Si no tienes uno propio/);
    await app.until("the list", () => document.querySelectorAll('[role="listbox"] [role="option"]').length === 3);
    await app.press("ArrowDown");
    await app.press("Escape");
    expect(await app.eval(() => [document.querySelector('[role="listbox"]:not([inert])') === null, document.querySelector('[role="dialog"]') !== null])).toEqual([true, true]);
    await app.press("ArrowDown");
    await app.press("ArrowDown");
    await app.press("Enter");
    const when = () => app.eval(() => window.__cf.settings.getState().settings.prompt.when as string);
    await eventually("the choice", async () => (await when()) === "always");
    await app.press("n");
    await app.press("Enter");
    await eventually("the other", async () => (await when()) === "never");
    await app.click("Hora");
    expect(await app.eval(() => window.__cf.settings.getState().settings.prompt.pieces as string[])).toContain("clock");
    await app.click("Cerrar");
  });

  it("shows each style as it is, and its pieces are sorted by dragging and by keyboard", async () => {
    const prompt = () => app.eval(() => window.__cf.settings.getState().settings.prompt);
    await change(app, { when: "stock", style: "ribbon", twoLines: false, icons: true, count: true, pieces: ["dir", "git", "env", "took", "code"] });
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "prompt" } }));
    await app.until("the styles", () => document.querySelectorAll(".gallery .mini").length === 12);
    // Opened from the top, and nothing of what is shown is cut: neither the sample nor the small ones.
    expect(await app.eval(() => document.querySelector(".settings .section")!.scrollTop)).toBe(0);
    const cut = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".prompt-shown > div, .mini")].filter((box) => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1 || [...box.querySelectorAll("i, b")].some((one) => one.getBoundingClientRect().right > box.getBoundingClientRect().right)).map((box) => `${box.className} ${box.textContent} ${box.scrollWidth}/${box.clientWidth} ${box.scrollHeight}/${box.clientHeight}`));
    for (const style of ["De una pieza", "Difuminado", "Cápsulas", "Diagonal", "Píxel", "Etiquetas", "Subrayado", "Sencillo", "Circuito", "Corchetes", "Con palabras", "Cinta"]) {
      await app.click(style);
      expect(await cut(), style).toEqual([]);
    }
    await change(app, { style: "words", path: "full", twoLines: true, frame: true, gap: true, pieces: ["who", "dir", "git", "env", "jobs", "took", "code", "clock"] });
    await sleep(100);
    expect(await cut()).toEqual([]);
    await change(app, { style: "ribbon", path: "short", twoLines: false, frame: false, gap: false, pieces: ["dir", "git", "env"] });
    await app.click("Vivo");
    await app.click("Debajo, con guía");
    await app.click("➜");
    expect(await prompt()).toMatchObject({ style: "ribbon", scheme: "vivid", twoLines: true, frame: true, sign: "arrow" });

    const drag = (piece: string, to: string) =>
      app.eval(
        async ({ piece, to }) => {
          const at = (name: string) => document.querySelector<HTMLElement>(`[data-piece="${name}"]`)!;
          at(piece).scrollIntoView({ block: "center" });
          const [from, end] = [at(piece).getBoundingClientRect(), at(to).getBoundingClientRect()];
          const send = (type: string, x: number, on: EventTarget) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientX: x, clientY: from.y + 10 }));
          send("pointerdown", from.x + 8, at(piece));
          for (const x of [from.x + 20, end.right - 4, end.right - 3]) {
            send("pointermove", x, window);
            await new Promise(requestAnimationFrame);
          }
          send("pointerup", end.right - 3, window);
          at(piece).click();
        },
        { piece, to },
      );
    await drag("dir", "git");
    await eventually("the new order", async () => String((await prompt()).pieces) === "git,dir,env");
    await app.eval(() => document.querySelector<HTMLElement>('[data-piece="env"]')!.focus());
    await app.press("ArrowLeft");
    await eventually("by keyboard", async () => String((await prompt()).pieces) === "git,env,dir");
    await app.press("ArrowLeft");
    await eventually("again, without losing it", async () => String((await prompt()).pieces) === "env,git,dir");
    // Between the two rows: `where` is a piece or, for the row of what is not shown, nothing. It is left held for a look.
    const carry = (piece: string, where: string | null, end: "drop" | "escape" | "far") =>
      app.eval(
        async ({ piece, where, end }) => {
          const at = (name: string) => document.querySelector<HTMLElement>(`[data-piece="${name}"]`)!;
          await new Promise((done) => setTimeout(done, 300));
          const from = at(piece).getBoundingClientRect();
          const to = (where ? at(where) : document.querySelector(".pieces > div + div")!).getBoundingClientRect();
          const send = (type: string, x: number, y: number, on: EventTarget = window) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientX: x, clientY: y }));
          const middle = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
          const goal = end === "far" ? { x: middle.x, y: 5 } : { x: to.x + 4, y: to.bottom - 10 };
          send("pointerdown", middle.x, middle.y, at(piece));
          for (const part of [0.3, 0.7, 1]) {
            send("pointermove", middle.x + (goal.x - middle.x) * part, middle.y + (goal.y - middle.y) * part);
            await new Promise(requestAnimationFrame);
          }
          // Where it ends up, and not where a slow machine has drawn it so far.
          await new Promise((done) => setTimeout(done, 150));
          const flying = document.querySelector(".piece-held")!.getBoundingClientRect();
          const off = Math.hypot(flying.x + flying.width / 2 - goal.x, flying.y + flying.height / 2 - goal.y);
          if (end === "escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          send("pointerup", goal.x, goal.y);
          at(piece).click();
          await new Promise((done) => setTimeout(done, 300));
          return { off, left: document.querySelectorAll(".piece-held, [data-held], [data-dragging]").length, open: !!document.querySelector(".pieces") };
        },
        { piece, where, end },
      );
    const clean = { left: 0, open: true };
    const pieces = async () => String((await prompt()).pieces);
    const added = await carry("clock", "git", "drop");
    expect(added).toMatchObject(clean);
    // It goes with the pointer.
    expect(added.off).toBeLessThan(3);
    expect(await pieces()).toBe("env,clock,git,dir");
    expect(await carry("clock", null, "escape")).toMatchObject(clean);
    expect(await pieces()).toBe("env,clock,git,dir");
    expect(await carry("clock", null, "far")).toMatchObject(clean);
    expect(await pieces()).toBe("env,clock,git,dir");
    expect(await carry("clock", null, "drop")).toMatchObject(clean);
    expect(await pieces()).toBe("env,git,dir");
    if (process.env.SHOTS) {
      for (const [name, x, y] of [["pieza-orden", 210, 4], ["pieza-fuera", 60, 48]] as const) {
        await app.eval(async ({ x, y }) => {
          const one = document.querySelector<HTMLElement>('[data-piece="env"]')!;
          const from = one.getBoundingClientRect();
          const send = (type: string, dx: number, dy: number, on: EventTarget) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientX: from.x + 20 + dx, clientY: from.y + 14 + dy }));
          send("pointerdown", 0, 0, one);
          send("pointermove", x / 2, y / 2, window);
          send("pointermove", x, y, window);
        }, { x, y });
        await sleep(400);
        await app.snapshot(join(process.env.SHOTS, `${name}.png`));
        await app.eval(() => void window.dispatchEvent(new Event("blur")));
        await sleep(400);
      }
      expect(await pieces()).toBe("env,git,dir");
    }
    await app.click("Entorno de Python");
    await eventually("out", async () => String((await prompt()).pieces) === "git,dir");
    await app.click("Volver al original");
    expect(await prompt()).toMatchObject({ when: "stock", style: "ribbon", scheme: "accent", sign: "chevron", twoLines: false });
    await app.click("Cerrar");
  });
});

/** It may be asked before the suite says which language it speaks: then it is in the one of the machine. */
const OFFERED = /^(Instalar|Install) Git$/;
describe.skipIf(process.platform === "win32")("a machine without Git", () => {
  /** A package like the real one, whose `git` says it is another and then does the work. */
  const pack = () => {
    const root = folder("paquete");
    for (const dir of ["bin", "libexec/git-core", "share/git-core/templates", "etc"]) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, "etc/gitconfig"), "");
    writeFileSync(join(root, "bin/git"), '#!/bin/sh\n[ "$1" = --version ] && echo "git version 9.9.9" && exit\nunset GIT_EXEC_PATH GIT_TEMPLATE_DIR\nexec /usr/bin/git "$@"\n');
    chmodSync(join(root, "bin/git"), 0o755);
    const file = join(work, "git.tar.gz");
    execFileSync("tar", ["-czf", file, "-C", root, "."]);
    return readFileSync(file);
  };
  const serve = async (body: Buffer, slow = false) => {
    let asked = 0;
    const server = createServer((_, answer) => {
      asked++;
      answer.writeHead(200, { "content-length": body.length });
      if (slow) answer.write(body.subarray(0, 100));
      else answer.end(body);
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/git.tar.gz`, asked: () => asked };
  };
  const sum = (body: Buffer) => createHash("sha256").update(body).digest("hex");
  const body = pack();

  it("offers it once, brings it when told to, and everything finds it", async () => {
    const from = await serve(body);
    const profile = newProfile();
    const env = { ...stock, CONSOLEFLOW_TEST_GIT: `${from.url} ${body.length} ${sum(body)}` };
    let app = await launch(profile, env);
    await eventually("the offer", async () => /No hay Git en este equipo|no Git on this machine/.test((await dialog(app)) ?? ""));
    expect(from.asked()).toBe(0);
    await app.click(/^(Cancelar|Cancel)$/, { within: '[role="dialog"]' });
    await sleep(500);
    await app.quit();

    app = await launch(profile, env);
    await app.shows(/\ue0b0/);
    await sleep(500);
    expect(await dialog(app)).toBeNull();
    const shop = repo("otra/tienda", "main");
    writeFileSync(join(shop, "a.txt"), "x");
    await run(app, `cd '${shop}'`);
    // The branch is read without it; whether something changed is not.
    await app.shows(/tienda.*main/);
    expect(await last(app)).not.toContain("●");
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "agents" } }));
    await app.click("Instalar Git");
    await app.until("it is there", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Git 9.9.9"));
    await app.click("Cerrar");
    await run(app, "true");
    await app.shows(/main ●/);
    await run(app, "git --version");
    await app.shows("git version 9.9.9");
    await eventually("the branch in the pane", async () => app.eval(() => document.querySelector(".branch")?.textContent?.includes("main")));
    expect(statSync(join(profile, "git/bin/git")).mode & 0o111).toBeTruthy();
    expect(existsSync(join(profile, "git/download.tar.gz"))).toBe(false);

    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "agents" } }));
    await app.click("Quitar");
    await app.click("Quitar Git");
    await app.until("it is gone", () => document.querySelector('[role="dialog"]')?.textContent?.includes("No hay Git en este equipo"));
    expect(existsSync(join(profile, "git"))).toBe(false);
    await app.quit();
  });

  it("keeps nothing of what is not the Git it expected, nor of what is cancelled", async () => {
    const from = await serve(body);
    const profile = newProfile();
    let app = await launch(profile, { ...stock, CONSOLEFLOW_TEST_GIT: `${from.url} ${body.length} ${"0".repeat(64)}` });
    await app.click(OFFERED, { within: '[role="dialog"]' });
    await app.until("it is said", () => document.querySelector(".toasts")?.textContent?.includes("No se pudo instalar Git"));
    expect(readdirSync(join(profile, "git"))).toEqual([]);
    await app.quit();

    const slow = await serve(body, true);
    const other = newProfile();
    app = await launch(other, { ...stock, CONSOLEFLOW_TEST_GIT: `${slow.url} ${body.length} ${sum(body)}` });
    await app.click(OFFERED, { within: '[role="dialog"]' });
    await eventually("the download", async () => slow.asked() === 1);
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "agents" } }));
    await app.click("Cancelar", { within: ".item:has(progress)" });
    await app.until("it is said", () => document.querySelector(".toasts")?.textContent?.includes("Descarga cancelada"));
    expect(readdirSync(join(other, "git"))).toEqual([]);
    await app.quit();
  });
});
