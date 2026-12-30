import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pdf, png } from "../services/files";
import { type App, closeAll, launch } from "./driver";
import { clickAt, closePane, eventually, front, panes, perform, run, set, sleep, split } from "./page";

/** What is given to an agent, and the panel at the right: the files, and Git from a change to the server. */
// Not in the folder of temporary files, whose pictures are copied: they may go at any time.
const work = realpathSync(mkdtempSync(process.platform === "win32" ? join(tmpdir(), "consoleflow-panel-") : process.platform === "darwin" ? "/tmp/cf-" : "/var/tmp/cf-"));
const root = join(work, "tienda");
const server = join(work, "servidor.git");
const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
let app: App;
let agent: string;

beforeAll(async () => {
  mkdirSync(join(root, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", server]);
  for (const [key, value] of [["user.name", "Ana"], ["user.email", "ana@example.com"], ["commit.gpgsign", "false"], ["core.hooksPath", "/nada"]]) git("config", key, value);
  writeFileSync(join(root, "src", "pago.ts"), "uno\ndos\n");
  writeFileSync(join(root, "LEEME.md"), "# Tienda\n");
  git("add", ".");
  git("commit", "-qm", "uno");
  git("remote", "add", "origin", server);
  writeFileSync(join(work, "la captura.png"), png(900, 400, (x) => [x % 256, 40, 90]));
  writeFileSync(join(work, "manual.pdf"), pdf(12));
  app = await launch();
  await app.shows(/%/);
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), root);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  agent = await eventually("the agent", async () => (await panes(app)).find((pane) => pane.agent)?.id);
  await app.shows("claude de prueba", agent);
});
afterAll(closeAll);

const given = () => app.eval((id) => (window.__cf.given.getState().by[id] ?? []).map((one: { name: string; path: string }) => ({ name: one.name, path: one.path })) as { name: string; path: string }[], agent);
const thumbs = () => app.eval(() => document.querySelectorAll(".given li img").length);
/** As the system says it: over the middle of the pane in front, or of another. */
const drop = (paths: string[], pane?: string) =>
  app.eval(async ({ paths, pane }) => {
    const area = (pane ? window.__cf.terms.get(pane).xterm.element.closest(".pane") : document.querySelector(".pane.focused"))!.getBoundingClientRect();
    // Only Windows says it in pixels of the screen.
    const scale = navigator.userAgent.includes("Windows") ? devicePixelRatio : window.__cf.settings.getState().settings.zoom;
    const position = { x: (area.left + area.width / 2) * scale, y: (area.top + area.height / 2) * scale };
    const { invoke } = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    for (const event of ["tauri://drag-enter", "tauri://drag-drop"]) await invoke("plugin:event|emit_to", { target: { kind: "Webview", label: "main" }, event, payload: { paths, position } });
  }, { paths, pane });

describe("what is given to an agent", () => {
  it("a pasted picture goes in the message as a file, is seen under it, and nothing is sent", async () => {
    await app.type("mira ", agent);
    await app.eval(
      async ({ id, bytes }) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(bytes)], "image.png", { type: "image/png" }));
        document.querySelector(`[data-pane="${id}"] .xterm-helper-textarea, .pane.focused .xterm-helper-textarea`)!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      },
      { id: agent, bytes: [...png(300, 200, (_, y) => [y, 90, 150])] },
    );
    await eventually("its thumbnail", async () => (await thumbs()) === 1);
    const [one] = await given();
    expect(one.path).toMatch(/captura-[0-9a-f]+\.png$/);
    expect((await app.screen(agent)).replace(/\n/g, "")).toContain(`mira ${one.path}`);
    expect(readFileSync(one.path).subarray(1, 4).toString()).toBe("PNG");
    expect(await app.eval(() => document.querySelector(".inspector .preview"))).toBeNull();
  });

  it("what is dropped goes with it, written as the program reads it, and each is looked at in large", async () => {
    await drop([join(work, "la captura.png"), join(work, "manual.pdf")]);
    await eventually("the three", async () => (await given()).length === 3);
    await eventually("its path", async () => (await app.screen(agent)).replace(/\n/g, "").includes(`'${join(work, "la captura.png")}'`));
    await eventually("the two pictures", async () => (await thumbs()) === 2);
    await app.eval(() => document.querySelector('.given [aria-label="Ver la captura.png"]')!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    await app.until("it, larger", () => document.querySelector(".given-peek")?.textContent?.includes("900×400"));
    await app.click("Ver la captura.png");
    await app.until("the picture", () => document.querySelector('[role="dialog"] .canvas img') !== null);
    expect(await app.eval(() => document.querySelector(".given-peek"))).toBeNull();
    await app.press("Escape");
    // One taller than the window: whole, without bars, and the window stays as it is when it is made larger inside.
    writeFileSync(join(work, "alta.png"), png(1300, 1500, (x, y) => [x >> 3, y >> 3, 150]));
    await app.eval(async (path) => window.__cf.workspace.setState({ dialog: { type: "view", line: null, file: await window.__cf.ipc.attachPath(path) } }), join(work, "alta.png"));
    await app.until("the tall one", () => (document.querySelector<HTMLImageElement>('[role="dialog"] .canvas img')?.naturalWidth ?? 0) === 1300);
    await sleep(400);
    const seen = () => app.eval(() => {
      const [modal, box, img] = ['[role="dialog"]', '[role="dialog"] .canvas', '[role="dialog"] .canvas img'].map((one) => document.querySelector<HTMLElement>(one)!);
      const [m, i] = [modal.getBoundingClientRect(), img.getBoundingClientRect()];
      return { modal: [m.x, m.y, m.width, m.height].map(Math.round), img: i.width, ratio: i.width / i.height, bars: box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight, inside: i.bottom <= m.bottom && i.right <= m.right && m.x >= 23 && m.right <= window.innerWidth - 23 };
    });
    const whole = await seen();
    expect(whole).toMatchObject({ bars: false, inside: true });
    expect(whole.ratio).toBeCloseTo(1300 / 1500, 2);
    if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "alta.png"));
    await app.click("Ampliar");
    await sleep(100);
    const larger = await seen();
    expect(larger.modal).toEqual(whole.modal);
    expect(larger.img / whole.img).toBeCloseTo(1.25, 2);
    await app.press("Escape");
    await app.click("Ver manual.pdf");
    await app.until("its pages", () => document.querySelector('[role="dialog"] .pages')?.textContent === "1/12", undefined, 15_000);
    await app.press("Escape");
    await app.until("it closed", () => document.querySelector('[role="dialog"]') === null);
  });

  it("the previews leave when the message is sent or thrown away", async () => {
    await app.type("\r", agent);
    await eventually("none", async () => (await given()).length === 0);
    expect(await app.eval(() => document.querySelector(".given"))).toBeNull();
    await drop([join(work, "manual.pdf")]);
    await eventually("one", async () => (await given()).length === 1);
    await app.click("Quitar del mensaje");
    await eventually("none again", async () => (await given()).length === 0);
    await eventually("nor its path", async () => (await app.screen(agent)).split("manual.pdf").length === 2);
    await app.type("\r", agent);
  });

  it("one taken away leaves the message too, wherever it is in it, and the keyboard stays where it was", async () => {
    const shell = await split(app);
    await app.type(`node ${fileURLToPath(new URL("../services/message.mjs", import.meta.url))}\r`, shell);
    await app.shows("❯", shell);
    // Without spaces: the pane is narrow, and a line may break anywhere.
    const bare = (text: string) => text.replace(/[\s─]/g, "");
    const says = (text: string) => eventually(text, async () => bare((await app.screen(shell)).split("❯ ").at(-1)!) === bare(text));
    const give = (name: string) => app.eval(({ id, path }) => window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], [path]), { id: shell, path: join(work, name) });
    // One that was sent looks the same as the one being written.
    await give("la captura.png");
    await app.type("antes", shell);
    await app.type("\r", shell);
    await app.type("hola ", shell);
    await give("la captura.png");
    await app.type("y esta otra, que va después de la primera y rompe la línea ", shell);
    await give("la captura.png");
    await give("manual.pdf");
    await app.type("fin", shell);
    await app.until("the three", () => document.querySelectorAll(".given li").length === 3);
    /** It is done when its thumbnail goes, with the cursor back. */
    const take = async (nth: number, left: number) => {
      await app.click("Quitar del mensaje", { nth });
      await app.until("it goes", (left) => document.querySelectorAll(".given li").length === left, left);
    };
    const pdf = join(work, "manual.pdf");
    await says(`hola [Image #2] y esta otra, que va después de la primera y rompe la línea [Image #3] ${pdf} fin`);
    const numbers = () => app.eval(() => [...document.querySelectorAll(".given li")].map((one) => one.querySelector(".number-in")?.textContent ?? ""));
    await eventually("their numbers", async () => (await numbers()).join() === "#2,#3,");
    await take(0, 2);
    // The program does not count again, and the one that is left keeps its own.
    await eventually("its number", async () => (await numbers()).join() === "#3,");
    await says(`hola y esta otra, que va después de la primera y rompe la línea [Image #3] ${pdf} fin`);
    await app.type("al", shell);
    await says(`hola y esta otra, que va después de la primera y rompe la línea [Image #3] ${pdf} final`);
    await take(1, 1);
    await says("hola y esta otra, que va después de la primera y rompe la línea [Image #3] final");
    await take(0, 0);
    await says("hola y esta otra, que va después de la primera y rompe la línea final");
    expect(await app.eval(() => document.querySelector(".given"))).toBeNull();
    expect(await app.screen(shell)).toContain("[Image #1] antes");
    expect(await app.eval(() => document.querySelector(".toasts")?.textContent ?? "")).toBe("");
    await app.type("\u0003", shell);
    await app.shows(/% $|%$/, shell);
    await closePane(app);
  });

  it("what is chosen of the message with the mouse is deleted at once", async () => {
    const shell = await split(app);
    await app.type(`node ${fileURLToPath(new URL("../services/message.mjs", import.meta.url))}\r`, shell);
    await app.shows("❯", shell);
    const bare = (text: string) => text.replace(/[\s─]/g, "");
    const says = (text: string) => eventually(text, async () => bare((await app.screen(shell)).split("❯ ").at(-1)!) === bare(text));
    const wipe = (from: string, to = from) =>
      app.eval(async ({ id, from, to }) => {
        const { xterm } = window.__cf.terms.get(id);
        const { cols, buffer: { active } } = xterm;
        let all = "";
        for (let y = 0; y < active.length; y++) all += active.getLine(y).translateToString(false).padEnd(cols);
        const start = all.lastIndexOf(from);
        const choose = () => xterm.select(start % cols, Math.floor(start / cols), all.lastIndexOf(to) + to.length - start);
        choose();
        // Until the one before is done with. What is being pasted yet takes the selection away.
        while (!window.__cf.terms.get(id).canWipe) await new Promise((next) => setTimeout(next, 20)), xterm.hasSelection() || choose();
        const field = document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!;
        field.focus();
        // Held for a moment.
        for (const repeat of [false, true, true]) field.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", keyCode: 8, bubbles: true, cancelable: true, repeat }));
      }, { id: shell, from, to });
    await app.type("uno dos tres", shell);
    await says("uno dos tres");
    await wipe("dos ");
    await says("uno tres");
    await wipe("uno ");
    await says("tres");
    await app.type("y ", shell);
    await says("y tres");
    await app.eval(({ id, path }) => window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], [path]), { id: shell, path: join(work, "la captura.png") });
    await says("y [Image #1] tres");
    await wipe("Image");
    await says("y tres");
    await app.type("una frase bastante larga que en un panel angosto ocupa varias lineas del mensaje ", shell);
    await says("y una frase bastante larga que en un panel angosto ocupa varias lineas del mensaje tres");
    await wipe("frase", "varias");
    await says("y una lineas del mensaje tres");
    // A click takes the cursor there, and over a picture as over one thing.
    const settled = () => app.eval(async (id) => { do await new Promise((next) => setTimeout(next, 60)); while (window.__cf.terms.get(id).wiping); }, shell);
    await clickAt(app, shell, "lineas");
    await settled();
    await app.type("dos ", shell);
    await says("y una dos lineas del mensaje tres");
    await clickAt(app, shell, "tres", "after");
    await settled();
    await app.type(" cuatro", shell);
    await says("y una dos lineas del mensaje tres cuatro");
    await wipe("❯ y una", "cuatro");
    await says("");
    await app.type("\x03", shell);
    await closePane(app);
  });

  it("one deleted in the message leaves from under it, and once sent it is seen from its number", async () => {
    const shell = await split(app);
    await app.type(`node ${fileURLToPath(new URL("../services/message.mjs", import.meta.url))}\r`, shell);
    await app.shows("❯", shell);
    const give = (name: string) => app.eval(({ id, path }) => window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], [path]), { id: shell, path: join(work, name) });
    const under = (count: number) => app.until(`${count} under it`, (count) => document.querySelectorAll(".given li").length === count, count);
    await give("la captura.png");
    await eventually("its number", () => app.eval(() => document.querySelector(".given .number-in")?.textContent === "#1"));
    // The space that goes after it, and it.
    await app.type("\x7f\x7f", shell);
    await under(0);
    await app.type("mira ", shell);
    await give("la captura.png");
    await eventually("the new one alone", () => app.eval(() => [...document.querySelectorAll(".given li")].map((one) => one.querySelector(".number-in")?.textContent).join() === "#2"));
    await app.type("\r", shell);
    await under(0);
    const mouse = (...kinds: string[]) =>
      app.eval(({ id, kinds }) => {
        const { xterm } = window.__cf.terms.get(id);
        const buffer = xterm.buffer.active;
        const y = Array.from({ length: xterm.rows }, (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? "").findIndex((row: string) => row.includes("[Image #2]"));
        const x = buffer.getLine(buffer.viewportY + y).translateToString(true).indexOf("[Image #2]") + 3;
        const screen = xterm.element.querySelector(".xterm-screen");
        const box = screen.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, clientX: box.left + ((x + 0.5) * box.width) / xterm.cols, clientY: box.top + ((y + 0.5) * box.height) / xterm.rows };
        for (const kind of kinds) screen.dispatchEvent(new MouseEvent(kind, at));
      }, { id: shell, kinds });
    // Sent, with another message under it.
    await eventually("the next one", async () => /\[Image #2\][\s─]+❯\s*─/.test(await app.screen(shell)));
    // The real pointer may be over the window, and the system says so whenever the page changes under it: as with a
    // hand, what is pointed at is pointed at again.
    const away = () => app.eval((id) => { const screen = window.__cf.terms.get(id).xterm.element.querySelector(".xterm-screen"); const box = screen.getBoundingClientRect(); screen.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: box.right - 5, clientY: box.bottom - 5 })); }, shell);
    await eventually("it, in large", async () => {
      await away();
      await mouse("mousemove");
      await sleep(250);
      return app.eval(() => document.querySelector(".given-peek")?.textContent?.includes("900×400"));
    });
    await mouse("mousemove", "mousedown", "mouseup");
    await app.until("it, open", () => document.querySelector('[role="dialog"] .canvas img') !== null);
    expect(await app.eval(() => document.querySelector(".given-peek"))).toBeNull();
    await app.press("Escape");
    await app.type("\u0003", shell);
    await app.shows(/% $|%$/, shell);
    await closePane(app);
  });

  it("what is dropped goes to the pane it falls on, whatever has the keyboard", async () => {
    const right = await split(app);
    const left = agent;
    await app.eval((id) => window.__cf.workspace.setState((s: { tabs: { id: string; focused: string }[]; active: string }) => ({ tabs: s.tabs.map((one) => (one.id === s.active ? { ...one, focused: id } : one)) })), left);
    await app.eval(() => (document.activeElement as HTMLElement)?.blur());
    expect(await front(app)).toBe(left);
    await drop([join(work, "manual.pdf")], right);
    await eventually("its path at the right", async () => (await app.screen(right)).replace(/\n/g, "").includes(join(work, "manual.pdf")));
    expect(await given()).toEqual([]);
    expect(await front(app)).toBe(right);
    await app.type("\u0003", right);
    await closePane(app);
  });

  it("the last error of a terminal goes in its message, and waits there", async () => {
    await app.type("pegar\r", agent);
    await app.shows("listo", agent);
    const shell = await split(app);
    await run(app, "ls tampoco-existe", shell);
    await perform(app, "block.attachError");
    await eventually("it", async () => /\$ ls tampoco-existe[\s\S]*No such file/.test(await app.screen(agent)));
    expect(await front(app)).toBe(agent);
    await app.type("\r", agent);
  });
});

describe("the files, at the right", () => {
  const found = () => app.eval(() => [...document.querySelectorAll(".file-list .file")].map((one) => (one as HTMLElement).title));
  it("a search finds what the tree shows: hidden, ignored and folders too", async () => {
    mkdirSync(join(root, "docker", "base"), { recursive: true });
    mkdirSync(join(root, "node_modules", "docker"), { recursive: true });
    for (const name of [".dockerignore", ".env.docker", "docker/base/Dockerfile", "node_modules/docker/index.js"]) writeFileSync(join(root, name), "");
    writeFileSync(join(root, ".gitignore"), "node_modules\n.env*\n");
    await perform(app, "file.find");
    await app.fill(".find-file", "docker");
    await eventually("all of them", async () => (await found()).length === 5);
    expect((await found()).sort()).toEqual([".dockerignore", ".env.docker", "docker", "docker/base", "docker/base/Dockerfile"]);
    await app.click(/^base/, { within: ".file-list" });
    await app.until("the folder, open in its place", () => document.querySelector<HTMLInputElement>(".find-file")!.value === "" && document.querySelector('.file[title="docker/base/Dockerfile"]') !== null);
    for (const name of [".dockerignore", ".env.docker", ".gitignore", "docker", "node_modules"]) rmSync(join(root, name), { recursive: true });
  });
});

describe("what is written in the files", () => {
  const hits = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".hits .hit")].map((one) => `${one.title} ${one.querySelector("mark")?.textContent}`));
  it("is found in all of them, and opens at its line", async () => {
    mkdirSync(join(root, "lib"));
    writeFileSync(join(root, "lib", "iva.ts"), "// el impuesto\nexport const Iva = 0.19;\nconst otro = iva;\n");
    writeFileSync(join(root, "lib", "otro.ts"), "calcula(iva)\n");
    await perform(app, "file.search");
    await app.fill(".find-file", "iva");
    await eventually("the three", async () => String(await hits()) === "lib/iva.ts:2 Iva,lib/iva.ts:3 iva,lib/otro.ts:1 iva");
    await app.fill(".find-file", "Iva");
    await eventually("only the one with its capital", async () => String(await hits()) === "lib/iva.ts:2 Iva");
    await app.click(/Iva = 0\.19/, { within: ".hits" });
    await app.until("the file", () => document.querySelector(".cm-content")?.textContent?.includes("el impuesto") ?? false);
    await app.fill(".find-file", "no está en ninguno");
    await app.until("that there is none", () => document.querySelector(".hits .empty")?.textContent?.startsWith("Ningún archivo") ?? false);
    await perform(app, "file.find");
    await app.fill(".find-file", "");
    await app.until("the tree again", () => document.querySelector<HTMLElement>(".tree")?.offsetHeight !== 0);
    rmSync(join(root, "lib"), { recursive: true });
  });
});

describe("notices, under their bell", () => {
  it("the past ones are deleted one by one or all together, and a request is not", async () => {
    const id = await front(app);
    const report = (run: string, kind: string) => app.eval(({ id, run, kind }) => window.__cf.ipc.noticeReport({ projectId: "p", sessionId: id, runId: run, requestId: null, origin: "shell" }, kind, "observed", `orden ${run}`, null), { id, run, kind });
    for (const run of ["a", "b", "c"]) await report(run, "longCommand");
    await app.eval((id) => window.__cf.ipc.noticesSeen(id), id);
    await app.eval(() => window.__cf.workspace.setState({ noticesOpen: true }));
    await app.click(/^Anteriores/);
    const past = () => app.eval(() => [...document.querySelectorAll(".past li span")].map((one) => one.textContent));
    const before = (await past()).length;
    await app.click("Borrar «Terminó: orden b»");
    await eventually("one less", async () => (await past()).length === before - 1);
    expect(await past()).not.toContain("Terminó: orden b");
    await app.click("Limpiar");
    await app.until("none, and nothing to clear", () => !document.querySelector(".past li") && ![...document.querySelectorAll(".notices button")].some((one) => one.textContent === "Limpiar"));
    // They are not a part of the panel, and leave with Escape, with the bell and with a press outside.
    const tabs = () => app.eval(() => [...document.querySelectorAll(".inspector [role=tab]")].map((one) => one.firstChild?.nodeName === "#text" ? one.firstChild.textContent : one.childNodes[1]?.textContent).join());
    await app.eval(() => (window.__cf.workspace.setState({ inspectorTab: "files" }), window.__cf.settings.getState().set("inspector", true)));
    await eventually("only the two", async () => (await tabs()) === "Archivos,Cambios");
    const gone = () => app.until("they left", () => document.querySelector(".notices-sheet:not([inert])") === null);
    await app.eval(() => document.querySelector(".notices-sheet")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await gone();
    await app.click(/^Avisos/, { within: ".topbar" });
    await app.until("they are back", () => document.querySelector(".notices-sheet:not([inert])") !== null);
    await app.eval(() => document.querySelector(".topbar .spacer")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    await gone();
  });
});

describe("Git, at the right", () => {
  const rows = (which: string) => app.eval((which) => [...document.querySelectorAll(".git section")].filter((one) => one.querySelector("h3")?.textContent?.startsWith(which)).flatMap((one) => [...one.querySelectorAll(".changes .name")].map((name) => name.textContent!.trim())), which);
  const said = () => app.eval(() => document.querySelector(".git [role=alert]")?.textContent ?? "");
  it("what changed is staged and unstaged by file, and only what is staged is committed", async () => {
    writeFileSync(join(root, "src", "pago.ts"), "uno\ndos\ntres\n");
    writeFileSync(join(root, "nuevo.txt"), "1\n");
    await perform(app, "changes.show");
    await eventually("both", async () => (await rows("Cambios")).length === 2);
    await app.click("Preparar nuevo.txt");
    await eventually("it staged", async () => String(await rows("Preparados")) === "nuevo.txt");
    await app.click("Quitar nuevo.txt de lo preparado");
    await eventually("it back", async () => (await rows("Cambios")).length === 2);
    await app.click("Preparar src/pago.ts");
    await eventually("the other", async () => (await rows("Preparados")).length === 1);
    expect(await app.eval(() => [...document.querySelectorAll<HTMLButtonElement>(".git-commit button")].map((one) => one.disabled))).toEqual([true]);
    await app.fill(".git-commit textarea", "Cobra tres\n\nPorque sí.");
    await app.click("Confirmar 1");
    await eventually("the commit", async () => git("log", "-1", "--format=%B").trim() === "Cobra tres\n\nPorque sí.");
    expect(git("status", "--porcelain")).toBe("?? nuevo.txt");
    await eventually("the field empty", () => app.eval(() => document.querySelector<HTMLTextAreaElement>(".git-commit textarea")?.value === ""));
  });

  it("a branch without a place on the server is published, and later pushed and pulled", async () => {
    await app.click("Publicar");
    await eventually("it there", async () => execFileSync("git", ["-C", server, "log", "-1", "--format=%s", "--all"], { encoding: "utf8" }).trim() === "Cobra tres");
    await app.until("the usual button", () => document.querySelector(".git-branch")?.textContent?.includes("Subir"));
    await app.fill(".git-commit textarea", "Todo");
    await app.click("Confirmar todo");
    await app.until("one to push", () => /Subir\s*1/.test(document.querySelector(".git-branch")?.textContent ?? ""));
    expect(await app.eval(() => document.querySelector(".git-state")?.textContent)).toBe("1 confirmación sin subir");
    await app.click(/^Subir/, { within: ".git-branch" });
    await eventually("it pushed", async () => git("rev-parse", "origin/main") === git("rev-parse", "main"));
    const other = join(work, "otra copia");
    execFileSync("git", ["clone", "-q", server, other]);
    writeFileSync(join(other, "de-otra.txt"), "x");
    for (const args of [["add", "."], ["-c", "user.name=B", "-c", "user.email=b@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "De otra persona"], ["push", "-q"]]) execFileSync("git", ["-C", other, ...args]);
    await app.click("Bajar");
    await eventually("what somebody else did", async () => git("log", "-1", "--format=%s") === "De otra persona");
  });

  it("branches are made and changed, and why not is said in its place", async () => {
    await sleep(300);
    // Its button opens the list, puts it away and opens it again.
    const menu = () => app.eval(() => document.querySelector('[role="menu"]') !== null);
    for (const open of [true, false, true]) {
      await app.click("main", { within: ".git-branch" });
      await sleep(400);
      expect(await menu()).toBe(open);
    }
    await app.click("Nueva rama…", { within: '[role="menu"]' });
    await app.fill('[role="dialog"] input', "probando");
    await app.click("Crear", { within: '[role="dialog"]' });
    await eventually("the new one", async () => git("branch", "--show-current") === "probando");
    writeFileSync(join(root, "src", "pago.ts"), "otra cosa\n");
    git("commit", "-qam", "En la rama");
    writeFileSync(join(root, "src", "pago.ts"), "sin guardar\n");
    await app.until("the change", () => document.querySelector(".git .changes") !== null);
    await app.click("probando", { within: ".git-branch" });
    await app.click("main", { within: '[role="menu"]' });
    await eventually("why not", async () => (await said()) !== "");
    expect(git("branch", "--show-current")).toBe("probando");
    expect(readFileSync(join(root, "src", "pago.ts"), "utf8")).toBe("sin guardar\n");
  });

  it("another branch is not chosen while Git is at something, and right after it is", async () => {
    await app.eval(() => {
      const w = window as any, { ipc } = w.__cf, real = ipc.gitStage;
      ipc.gitStage = async (...all: unknown[]) => { ipc.gitStage = real; await new Promise((done) => (w.__go = done)); return real(...all); };
    });
    const closed = () => app.eval(() => document.querySelector<HTMLButtonElement>(".git-branch .branch")!.disabled);
    await app.click("Preparar src/pago.ts");
    await eventually("it at work", closed);
    await app.eval(() => (window as any).__go());
    await app.click("probando", { within: ".git-branch" });
    await app.click("Nueva rama…", { within: '[role="menu"]' });
    await app.fill('[role="dialog"] input', "otra");
    await app.click("Crear", { within: '[role="dialog"]' });
    await eventually("the other", async () => git("branch", "--show-current") === "otra");
    await app.click("otra", { within: ".git-branch" });
    await app.click("probando", { within: '[role="menu"]' });
    await eventually("the one before", async () => git("branch", "--show-current") === "probando");
    await app.click("Quitar src/pago.ts de lo preparado");
    await app.until("it back", () => document.querySelector('[aria-label="Descartar los cambios de src/pago.ts"]') !== null);
  });

  it("throws a change away only when told yes", async () => {
    await app.click("Descartar los cambios de src/pago.ts");
    await app.click("Cancelar", { within: '[role="dialog"]' });
    await sleep(200);
    expect(readFileSync(join(root, "src", "pago.ts"), "utf8")).toBe("sin guardar\n");
    await app.click("Descartar los cambios de src/pago.ts");
    await app.click("Descartar los cambios", { within: '[role="dialog"]' });
    // Git takes the file away and writes it anew: for an instant there is none.
    await eventually("as it was", async () => existsSync(join(root, "src", "pago.ts")) && readFileSync(join(root, "src", "pago.ts"), "utf8") === "otra cosa\n");
  });

  it("what is said about a line goes to the agent, written and not sent", async () => {
    writeFileSync(join(root, "src", "pago.ts"), "otra cosa\nmal hecho\n");
    await app.click(/pago\.ts/, { within: ".git" });
    await app.click("Comentar la línea 2");
    await app.fill(".say textarea", "Esto sobra");
    await app.click("Comentar", { within: ".say" });
    await app.until("it under its line", () => document.querySelector(".diff .said p")?.textContent === "Esto sobra");
    expect(await app.eval(() => document.querySelector(".review span")?.textContent)).toBe("1 comentario");
    await app.type("pegar\r", agent);
    await app.shows("listo", agent);
    await app.eval((id) => {
      const { ipc } = window.__cf;
      const own = ipc.termWrite;
      const all: string[] = ((window as unknown as { __given: string[] }).__given = []);
      ipc.termWrite = (to: string, data: string) => (to === id && all.push(data), own(to, data));
    }, agent);
    await app.click("Pasar al agente", { within: ".review" });
    await app.shows(/src\/pago\.ts:2/, agent);
    await app.shows("Esto sobra", agent);
    await app.until("nothing left to say", () => document.querySelector(".review") === null);
    // What the terminal was given: all of it as one paste, and no Enter after. The agent of the suite reads by lines,
    // and takes each one for sent whether it was or not.
    const given = await app.eval(() => (window as unknown as { __given: string[] }).__given.join(""));
    expect(given).toMatch(/^\x1b\[200~Revisé[^\x1b]*Esto sobra[^\x1b]*\x1b\[201~$/);
    git("checkout", "-q", "--", ".");
    await app.type("\u0015", agent);
  });

  it("the history tells what each commit did, of everything or of one file", async () => {
    const subjects = () => app.eval(() => [...document.querySelectorAll(".commit > .name")].map((one) => one.textContent));
    await perform(app, "changes.past");
    const all = git("log", "--format=%s").split("\n");
    await eventually("all of them", async () => String(await subjects()) === String(all));
    await app.click(/^Cobra tres/, { within: ".past-git" });
    await app.until("the rest of its message", () => document.querySelector(".commit-inside > p")?.textContent === "Porque sí.");
    await app.until("what it did", () => document.querySelector(".commit-inside .diff .line.add code")?.textContent === "tres");
    expect(await app.eval(() => document.querySelector(".commit-inside button.number"))).toBeNull();
    // Of one file, from the tree.
    await perform(app, "view.files");
    await app.click("Más acciones de LEEME.md");
    await app.click("Ver su historial");
    await eventually("only its own", async () => String(await subjects()) === "uno");
    await app.click("Ver el de todo");
    await eventually("all again", async () => String(await subjects()) === String(all));
  });
  it("the last commit is taken back with its message, and one of the server is not", async () => {
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(root, "deprisa.txt"), "1\n");
    git("add", "deprisa.txt");
    git("commit", "-qm", "Con prisa\n\nY sin mirar.");
    await app.until("it in the list", () => document.querySelector(".commit > .name")?.textContent === "Con prisa");
    await app.click("Deshacer la última confirmación");
    await app.click("Deshacer", { within: '[role="dialog"]' });
    await eventually("the one before", async () => git("rev-parse", "HEAD") === before);
    expect(git("status", "--porcelain")).toContain("A  deprisa.txt");
    await app.until("its message", () => document.querySelector<HTMLTextAreaElement>(".git-commit textarea")?.value === "Con prisa\n\nY sin mirar.");
    await app.fill(".git-commit textarea", "");
    git("rm", "-qf", "deprisa.txt");
  });

  it("the work of a copy apart is reviewed, taken to its branch and its copy removed", async () => {
    git("checkout", "-q", "main");
    const copy = join(work, "tienda-agente");
    git("worktree", "add", "-q", "-b", "agente", copy);
    writeFileSync(join(copy, "src", "pago.ts"), "pago nuevo\n");
    execFileSync("git", ["-C", copy, "commit", "-qam", "Pago nuevo"]);
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    await perform(app, "tab.new");
    await app.shows(/%/);
    await app.type(`cd '${copy}'\r`);
    await app.until("what it did", () => /Respecto a main.*1 confirmación · 1 archivo/.test(document.querySelector(".work-head")?.textContent ?? ""));
    await app.click(/^Respecto a main/);
    await app.click(/pago\.ts/, { within: ".work" });
    await app.until("its lines", () => /pago nuevo/.test(document.querySelector(".work .diff")?.textContent ?? ""));
    // Its server is a folder: there is no page where to propose it.
    expect(await app.eval(() => [...document.querySelectorAll(".work > .row button")].map((one) => one.textContent?.trim()))).toEqual(["Integrar en main", "Quitar la copia"]);
    await app.click("Integrar en main");
    await app.click("Integrar", { within: '[role="dialog"]' });
    await eventually("it there", async () => {
      // Git takes it away for a moment to put the new one.
      try { return readFileSync(join(root, "src", "pago.ts"), "utf8") === "pago nuevo\n"; } catch { return false; }
    });
    await app.until("nothing left to take", () => [...document.querySelectorAll<HTMLButtonElement>(".work button")].some((one) => /Integrar/.test(one.textContent ?? "") && one.disabled));
    await app.click("Quitar la copia", { within: ".work" });
    await app.click("Quitar la copia", { within: '[role="dialog"]' });
    await eventually("it gone", async () => !existsSync(copy) && !git("branch", "--list", "agente"));
    await eventually("its terminal closed", async () => !(await panes(app)).some((pane) => pane.cwd === copy));
    git("checkout", "-q", "probando");
    await app.eval((id) => window.__cf.workspace.setState((s: { tabs: { id: string; focused: string }[] }) => ({ active: s.tabs.find((tab) => tab.focused === id)?.id })), agent);
  });
});
