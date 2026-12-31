import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, panes, run, set, sleep, split } from "./page";

const mac = process.platform === "darwin";
// Not in the temporary folder of the system: what comes from there is copied.
const work = realpathSync(mkdtempSync(process.platform === "win32" ? join(process.env.TEMP ?? ".", "cf-") : mac ? "/tmp/cf-" : "/var/tmp/cf-"));
let app: App;
beforeAll(async () => {
  mkdirSync(join(work, "mi carpeta"));
  writeFileSync(join(work, "nota uno.txt"), "");
  app = await launch();
  await app.shows(/%/);
});
afterAll(closeAll);

const flat = async (id: string) => (await app.screen(id)).replace(/\n/g, "");
const boxOf = (selector: string) => app.eval((selector) => { const box = document.querySelector(selector)!.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }, selector);
const clear = (id: string) => app.type("\u0015", id);
/** Where some words are on the screen of a terminal. */
const wordAt = (id: string, word: string) => app.eval(({ id, word }) => {
  const { xterm } = window.__cf.terms.get(id);
  const box = xterm.element.querySelector(".xterm-screen").getBoundingClientRect();
  for (let y = xterm.rows - 1; y >= 0; y--) {
    const x = xterm.buffer.active.getLine(xterm.buffer.active.viewportY + y)?.translateToString(true).lastIndexOf(word) ?? -1;
    if (x >= 0) return { x: box.x + ((x + 1.5) * box.width) / xterm.cols, y: box.y + ((y + 0.5) * box.height) / xterm.rows };
  }
  throw new Error(`no ${word}`);
}, { id, word });
const drag = (from: { x: number; y: number }, to: { x: number; y: number }, wait = 60) => app.eval(async ({ from, to, wait }) => {
  const say = (on: EventTarget, type: string, at: { x: number; y: number }) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: at.x, clientY: at.y }));
  say(document.elementFromPoint(from.x, from.y)!, "pointerdown", from);
  say(window, "pointermove", { x: from.x + 10, y: from.y });
  const inside = document.querySelector(".dragged") !== null;
  say(window, "pointermove", to);
  await new Promise((done) => setTimeout(done, wait));
  const name = document.querySelector(".dragged")?.textContent ?? null;
  say(window, "pointerup", to);
  return { inside, name };
}, { from, to, wait });

describe.runIf(mac)("files let go by the system", () => {
  it("write their paths, files and folders, in the terminal they fall on", async () => {
    const left = await front(app);
    const right = await split(app);
    for (const id of [left, right]) {
      const at = await boxOf(`[data-pane="${id}"] .term-slot`);
      await app.drop(at.x, at.y, join(work, "nota uno.txt"), join(work, "mi carpeta"));
      await eventually("both paths", async () => (await flat(id)).includes(`'${join(work, "nota uno.txt")}' '${join(work, "mi carpeta")}'`));
      await clear(id);
    }
    // With the page in another size.
    await set(app, "zoom", 1.3);
    await sleep(400);
    const at = await boxOf(`[data-pane="${left}"] .term-slot`);
    await app.drop(at.x * 1.3, at.y * 1.3, join(work, "mi carpeta"));
    await eventually("the path", async () => (await flat(left)).includes(join(work, "mi carpeta")));
    await set(app, "zoom", 1);
    await clear(left);
  });
  it("beside the terminals, go to the one with the keyboard; and words are written as they are", async () => {
    const id = await front(app);
    const at = await boxOf(".sidebar");
    await app.drop(at.x, at.y, join(work, "mi carpeta"));
    await eventually("the path", async () => (await flat(id)).includes(join(work, "mi carpeta")));
    await clear(id);
    await app.choose("https://example.com/a?b=1");
    const inside = await boxOf(`[data-pane="${id}"] .term-slot`);
    await app.drop(inside.x, inside.y);
    await eventually("the address", async () => (await flat(id)).includes("https://example.com/a?b=1"));
    await clear(id);
  });
});

describe("from a terminal to another", () => {
  it("a path goes whole, an address as it is, and what is selected too", async () => {
    const ids = await app.eval(() => [...document.querySelectorAll<HTMLElement>(".pane[data-pane]")].map((one) => one.dataset.pane!));
    if (ids.length < 2) ids.push(await split(app));
    const [from, to] = ids;
    await run(app, `cd '${work}' && mkdir -p sub && touch sub/foto.png && clear && echo ./sub/foto.png https://example.com/x`, from);
    const there = await boxOf(`[data-pane="${to}"] .term-slot`);
    expect(await drag(await wordAt(from, "./sub/foto.png"), there)).toEqual({ inside: false, name: "./sub/foto.png" });
    await eventually("the path", async () => (await flat(to)).includes(join(work, "sub/foto.png")));
    await clear(to);
    await drag(await wordAt(from, "https://example.com/x"), there);
    await eventually("the address", async () => (await flat(to)).includes("https://example.com/x"));
    await clear(to);
    await run(app, "echo palabras sueltas aqui", from);
    const word = await wordAt(from, "sueltas");
    await app.eval((id) => { const { xterm } = window.__cf.terms.get(id); const { active } = xterm.buffer; for (let y = active.length - 1; y >= 0; y--) { const x = active.getLine(y).translateToString(true).indexOf("palabras sueltas"); if (x === 0) return xterm.select(0, y, 16); } }, from);
    expect((await drag(word, there)).name).toBe("palabras sueltas");
    await eventually("the words", async () => (await flat(to)).includes("palabras sueltas"));
    expect(await flat(to)).not.toContain("palabras sueltas aqui");
    await clear(to);
  });
  it("one in another tab is reached by its tab, or by its row in the list", async () => {
    const from = await front(app);
    await run(app, `cd '${work}' && clear && echo ./sub/foto.png`, from);
    const other = await newTab(app);
    await app.shows(/%/, other);
    await app.eval((id) => window.__cf.workspace.setState((s: { tabs: { id: string; focused: string }[] }) => ({ active: s.tabs.find((tab) => tab.focused === id)!.id })), from);
    await app.until("it is in sight", (id) => document.querySelector(`[data-pane="${id}"]`) !== null, from);
    await sleep(200);
    await drag(await wordAt(from, "./sub/foto.png"), await boxOf(`[data-session="${other}"]`));
    await eventually("the path there", async () => (await flat(other)).includes(join(work, "sub/foto.png")));
    expect(await front(app)).toBe(other);
  });
});

describe("what comes from other programs", () => {
  it("a folder opens a terminal there", async () => {
    const before = (await panes(app)).map((pane) => pane.id);
    await app.openPaths(join(work, "mi carpeta"), join(work, "no-existe"));
    const opened = await eventually("its terminal", async () => (await panes(app)).filter((pane) => !before.includes(pane.id)).at(0));
    expect(opened.cwd).toBe(join(work, "mi carpeta"));
    await app.shows(/%/, opened.id);
    await run(app, "pwd", opened.id);
    expect(await flat(opened.id)).toContain(join(work, "mi carpeta"));
  });
});

describe("what a program says of itself", () => {
  let id: string;
  const view = () => app.eval((id) => { const { progress } = window.__cf.terms.get(id).snapshot(); return progress; }, id);
  it("text for the clipboard, unless it was turned off", async () => {
    id = await front(app);
    await app.eval((id) => { const kept: string[] = ((window as any).__clip = []); window.__cf.terms.get(id).on({ clip: (text: string) => kept.push(text) }); }, id);
    await run(app, "printf '\\033]52;c;%s\\007' \"$(printf 'hola clip' | base64)\"", id);
    await set(app, "programsCopy", false);
    await run(app, "printf '\\033]52;c;%s\\007' \"$(printf 'otra' | base64)\"", id);
    expect(await app.eval(() => (window as any).__clip)).toEqual(["hola clip"]);
  });
  it("how far it is, in its terminal and in its tab, until it ends", async () => {
    await app.type("printf '\\033]9;4;1;40\\007'; sleep 1.5\r", id);
    await app.until("the bar", () => document.querySelectorAll('.progress[aria-valuenow="40"]').length === 2);
    await app.until("no bar", () => document.querySelector(".progress") === null);
    expect(await view()).toBeNull();
  });
  it("that it rang: a light, and a mark in its tab when nobody sees it", async () => {
    // Whoever is at the machine may be in another window, and what rings behind it is not seen.
    await app.eval(() => window.__cf.workspace.setState({ windowFocused: true }));
    await run(app, "printf '\\a'", id);
    await app.until("the light", (id) => document.querySelector(`[data-pane="${id}"] .rang`) !== null, id);
    expect(await app.eval(() => document.querySelector(".sidebar .who.rang"))).toBeNull();
    await app.type("sleep 1; printf '\\a'\r", id);
    await newTab(app);
    await app.until("the mark", () => document.querySelector(".sidebar .session:not(.active) .who.rang") !== null);
    // Coming back to it, the light of before is not lit again: from one agent to another it was a flash with no reason.
    await app.eval(() => document.querySelector<HTMLElement>(".sidebar .session:has(.who.rang) .session-main, .sidebar .session:has(.who.rang)")!.click());
    await app.until("it in front", (id) => document.querySelector(`[data-pane="${id}"]`) !== null, id);
    expect(await app.eval(() => document.querySelector(".rang"))).toBeNull();
    // What rings right after another is the same ring.
    await sleep(400);
    await run(app, "printf '\\a'", id);
    await app.until("a new light", (id) => document.querySelector(`[data-pane="${id}"] .rang`) !== null, id);
    await newTab(app);
  });
});

describe("reading it", () => {
  it("an address cut by the edge is one, from any of its lines", async () => {
    const id = await front(app);
    await app.shows(/%/, id);
    const long = `https://example.com/${"abcdefghij".repeat(30)}/fin`;
    await run(app, `clear; echo ${long}`, id);
    const found = await app.eval((id) => {
      const term = window.__cf.terms.get(id);
      const { active } = term.xterm.buffer;
      const out: string[] = [];
      for (let y = 1; y <= active.length; y++) for (const link of term.links(y)) out.push(link.text);
      return out;
    }, id);
    expect(found.filter((one) => one === long).length).toBeGreaterThan(1);
    expect(found.filter((one) => one !== long && one.startsWith("http"))).toEqual([]);
  });
  it("what an agent draws as selected has the colour of the selection here, and only while it has the mouse", async () => {
    const id = await newTab(app);
    await app.shows(/%/, id);
    const said = await app.eval(async (id) => {
      const term = window.__cf.terms.get(id);
      const write = (text: string) => new Promise<void>((done) => term.xterm.write(text, done));
      const ground = () => `#${term.xterm.buffer.active.getLine(0).getCell(0).getBgColor().toString(16).padStart(6, "0")}`;
      const draw = "\x1b[H\x1b[48;2;25;76;127mhola\x1b[0m";
      const out: string[] = [];
      await write(`\x1b[?1049h${draw}`);
      out.push(ground());
      term.agent = true;
      await write(draw);
      out.push(ground());
      await write(`\x1b[?1000h${draw}`);
      out.push(ground() === term.xterm.options.theme.selectionBackground ? "here" : ground());
      term.agent = false;
      await write("\x1b[?1000l\x1b[?1049l");
      return out;
    }, id);
    expect(said).toEqual(["#194c7f", "#194c7f", "here"]);
  });
  it("the wheel moves one line for each one gone over, in a program that takes the mouse", async () => {
    const id = await front(app);
    await app.type("printf '\\033[?1049h\\033[?1000h\\033[?1006h'; sleep 4; printf '\\033[?1000l\\033[?1049l'\r", id);
    await app.until("the mouse", (id) => window.__cf.terms.get(id).xterm.modes.mouseTrackingMode === "vt200", id);
    const said = await app.eval((id) => {
      const { xterm } = window.__cf.terms.get(id);
      const screen = xterm.element.querySelector(".xterm-screen") as HTMLElement;
      const box = screen.getBoundingClientRect();
      const sent: string[] = [];
      const off = xterm.onData((data: string) => sent.push(data));
      const cell = box.height / xterm.rows;
      const wheel = (deltaY: number) => screen.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, clientX: box.x + 50, clientY: box.y + 50 }));
      for (let i = 0; i < 40; i++) wheel(cell / 4);
      const slow = sent.length;
      wheel(-cell * 12.1);
      off.dispose();
      return { slow, fast: sent.length - slow, last: sent.at(-1) };
    }, id);
    expect(said.slow).toBeGreaterThanOrEqual(mac ? 9 : 3);
    expect(said.slow).toBeLessThanOrEqual(10);
    expect(said.fast).toBe(mac ? 12 : 4);
    expect(said.last).toContain("[<64;");
  });
  it("the colours of a command do not stay on what is drawn over it", async () => {
    const id = await newTab(app);
    await app.shows(/%/, id);
    const colours = () => app.eval((id) => { const term = window.__cf.terms.get(id); return { written: term.paint.decorations.length as number, left: term.painted.length as number }; }, id);
    await app.type("printf '\\033[2J\\033[HNecesitas Node'; sleep 1", id);
    await eventually("its colours", async () => (await colours()).written > 0);
    await app.type("\r", id);
    await app.shows(/^Necesitas Node/m, id);
    await eventually("none left", async () => (await colours()).left === 0);
    // What stays as it was keeps its own.
    await sleep(1200);
    await app.type("echo hola", id);
    await eventually("its colours", async () => (await colours()).written > 0);
    await app.type("\r", id);
    await sleep(300);
    expect((await colours()).left).toBeGreaterThan(0);
  });
  it("nor are they seen over a program that takes the whole screen, and they are there on leaving it", async () => {
    const id = await newTab(app);
    await app.shows(/%/, id);
    // What xterm.js would colour, by row, whatever screen it is of.
    const colours = () => app.eval((id) => { const { xterm } = window.__cf.terms.get(id); return [xterm.buffer.active.type, [...xterm._core._decorationService.decorations].filter((one: any) => one.options.foregroundColor).length > 0]; }, id);
    await app.type("printf '\\033[?1049h\\033[Hpero prefiere su libertad'; sleep 2; printf '\\033[?1049l'", id);
    await eventually("its colours", async () => (await colours())[1]);
    await app.type("\r", id);
    await app.shows(/^pero prefiere/m, id);
    expect(await colours()).toEqual(["alternate", false]);
    await eventually("back with them", async () => (await colours()).join() === "normal,true");
  });
  it("nor when it is drawn over and goes up at once, nor when the terminal changes its width", async () => {
    const id = await newTab(app);
    await app.shows(/%/, id);
    const colours = () => app.eval((id) => { const term = window.__cf.terms.get(id); return { written: term.paint.decorations.length as number, left: term.painted.length as number }; }, id);
    // As an agent that draws its whole conversation again, in one go.
    const script = join(work, "agente");
    writeFileSync(script, `#!/usr/bin/env node\nprocess.stdout.write("\\x1b[H" + Array.from({ length: 200 }, (_, i) => "\\x1b[KRead " + i + " files").join("\\r\\n") + "\\r\\n");\n`, { mode: 0o755 });
    await app.type("clear\r", id);
    await app.type(`node ${script}`, id);
    await eventually("its colours", async () => (await colours()).written > 0);
    await app.type("\r", id);
    await app.shows("Read 199 files", id);
    await eventually("none left", async () => (await colours()).left === 0);
    // What only went up, and is as it was, keeps its own; but not where another width takes its letters elsewhere.
    await app.type(`echo ${"a".repeat(60)} | cat; seq 1 100`, id);
    await eventually("its colours", async () => (await colours()).written > 0);
    await app.type("\r", id);
    await app.shows(/^100$/m, id);
    await sleep(300);
    expect((await colours()).left).toBeGreaterThan(0);
    const wrong = () => app.eval((id) => { const term = window.__cf.terms.get(id); const buffer = term.xterm.buffer.normal; return term.painted.filter((one: any) => buffer.getLine(one.decoration.marker.line)?.translateToString(false, one.x, one.x + one.width) !== one.text).length as number; }, id);
    await app.resize(700, 800);
    await sleep(500);
    expect(await wrong()).toBe(0);
    await app.resize(1280, 800);
    await sleep(500);
    expect(await wrong()).toBe(0);
  });
  it("nor when what is drawn over it erased the line of another one", async () => {
    // Which one is erased matters: xterm.js looks for each colour by its line, and one without a line sent it astray.
    for (const row of [3, 5, 7]) {
      const id = await newTab(app);
      await app.shows(/%/, id);
      for (const word of ["uno", "dos", "tres", "cuatro"]) {
        await app.type(`echo '${word}'`, id);
        await sleep(150);
        await app.type("\r", id);
        await app.shows(new RegExp(`^${word}`, "m"), id);
        await sleep(150);
      }
      await app.type(`printf '\\033[${row};1H\\033[J\\033[H'; for n in 1 2 3 4 5 6 7 8 9; do printf 'Claude Code Claude Code Claude Code\\n'; done; sleep 1`, id);
      await sleep(200);
      await app.type("\r", id);
      await app.shows(/^Claude Code/m, id);
      await sleep(200);
      const over = await app.eval((id) => {
        const { xterm } = window.__cf.terms.get(id);
        const service = xterm._core._decorationService;
        const all: string[] = [];
        for (let y = 0; y < 9; y++) for (let x = 0; x < 34; x++) for (const one of service.getDecorationsAtCell(x, xterm.buffer.active.baseY + y)) if (one.options.foregroundColor) all.push(`${x},${y}`);
        return all;
      }, id);
      expect(over, `erasing from ${row}`).toEqual([]);
      expect(await app.eval((id) => window.__cf.terms.get(id).xterm._core._decorationService._decorations._array.filter((one: any) => one.isDisposed).length, id)).toBe(0);
      await sleep(900);
    }
  });
  it.runIf(mac)("by words and to the ends of the line, as everywhere on a Mac", async () => {
    const id = await front(app);
    await sleep(1200);
    await app.type("uno dos tres", id);
    const press = (key: string, keys: object) => app.eval(({ key, keys, id }) => { window.__cf.terms.get(id).xterm.textarea.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...keys })); }, { key, keys, id });
    await press("ArrowLeft", { altKey: true });
    await app.type("X", id);
    await eventually("before the last word", async () => (await flat(id)).includes("uno dos Xtres"));
    await press("ArrowLeft", { metaKey: true });
    await app.type("Y", id);
    await eventually("at the start", async () => (await flat(id)).includes("Yuno dos Xtres"));
    await press("Backspace", { metaKey: true });
    await eventually("nothing", async () => !(await flat(id)).includes("dos Xtres"));
  });
});

it("a divider lights up from where it is taken, and points to where it goes", async () => {
  await split(app);
  // Whatever the system says: with less motion there is no light, and the Macs of GitHub ask for less.
  await set(app, "motion", "full");
  await app.until("all the motion", () => document.documentElement.dataset.motion === "full");
  await app.until("the line", () => document.querySelector(".panes .divider") !== null);
  const seen = await app.eval(async () => {
    const bar = document.querySelector<HTMLElement>(".panes .divider")!;
    const box = bar.getBoundingClientRect();
    bar.setPointerCapture = () => {};
    const say = (type: string, x: number) => bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: box.y + 100 }));
    const frame = () => new Promise((done) => setTimeout(done, 80));
    say("pointerdown", box.x);
    await frame();
    say("pointermove", box.x - 40);
    await frame();
    const held = { lit: bar.querySelector(".lit") !== null, way: document.querySelector<HTMLElement>(".divider-tips")?.dataset.way, at: bar.style.getPropertyValue("--at"), moved: Math.round(bar.getBoundingClientRect().x - box.x) };
    say("pointerup", box.x - 40);
    await new Promise((done) => setTimeout(done, 700));
    return { ...held, after: bar.querySelector(".lit") === null && document.querySelector(".divider-tips") === null && !document.documentElement.dataset.dragging };
  });
  expect(seen).toMatchObject({ lit: true, way: "-1", at: "100px", after: true });
  expect(Math.abs(seen.moved + 40)).toBeLessThanOrEqual(2);
});
