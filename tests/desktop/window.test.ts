import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { closePane, eventually, front, newTab, perform, set, sleep } from "./page";

/** The window is an application's, not a browser's; and it can be used with the keyboard and in English. */
const mac = process.platform === "darwin";
const work = mkdtempSync(join(tmpdir(), "consoleflow-window-"));
let app: App;
beforeAll(async () => { app = await launch(); await app.shows(/%/); });
afterAll(closeAll);

const middleOf = (selector: string) => app.eval((selector) => { const box = document.querySelector(selector)!.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }, selector);
const items = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].map((one) => one.innerText.split("\n")[0].trim()));
const tabs = () => app.eval(() => { const s = window.__cf.workspace.getState(); return { all: s.tabs.map((tab: { id: string }) => tab.id) as string[], active: s.active as string }; });
const cmd = (code: string, key: string, more: KeyboardEventInit = {}) => app.press(key, { code, metaKey: mac, altKey: !mac, ...more });
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));

it("a dialog gives the keys back to where the user was writing", async () => {
  await perform(app, "draft.edit");
  await app.until("the writer", () => document.querySelector(".writer textarea") !== null);
  for (const where of [".writer textarea", ".pane.focused .xterm-helper-textarea"]) {
    // A button pressed with the mouse does not keep the keys: nobody has them when the dialog opens.
    await app.eval(() => { (document.activeElement as HTMLElement)?.blur(); window.__cf.workspace.setState({ dialog: { type: "settings" } }); });
    await app.until("the dialog", () => document.querySelector('[role="dialog"]') !== null);
    await shut();
    await app.until("the keys back", (where) => document.activeElement === document.querySelector(where), where);
    if (where.startsWith(".writer")) await app.click("Cancelar", { within: ".writer" });
    await app.until("the terminal alone", () => document.querySelector(".writer") === null);
  }
});
it("the rows of the settings are equally wide, whether or not the bar to scroll is there", async () => {
  await perform(app, "app.settings");
  await app.until("the dialog", () => document.querySelector('[role="dialog"]') !== null);
  const seen = new Set<string>();
  // General fits and the shortcuts do not: WebKit laid out again only some of the rows between one and the other.
  for (const at of [0, 7, 0, 7, 1, 7, 2, 7]) {
    await app.eval((at) => document.querySelectorAll<HTMLElement>('[role="dialog"] nav button')[at].click(), at);
    await sleep(120);
    for (const width of await app.eval(() => [...document.querySelectorAll(".items > *")].map((one) => (one as HTMLElement).offsetWidth))) seen.add(String(width));
  }
  expect([...seen]).toHaveLength(1);
  await shut();
});
it.runIf(mac)("in full screen the tabs take the room of the window's buttons, and give it back", async () => {
  // The system's answer is made up: a real full screen would take the display from whoever is working.
  const left = () => app.eval(() => document.querySelector(".topbar button")!.getBoundingClientRect().left);
  const say = (full: boolean) =>
    app.eval(async (full) => {
      // Tauri's own `invoke` cannot be replaced, but what it asks goes out through `fetch`.
      const page = window as unknown as { kept?: typeof fetch; __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } };
      const kept = (page.kept ??= window.fetch.bind(window));
      window.fetch = (url, how) => (decodeURIComponent(String(url)).endsWith("window|is_fullscreen") ? Promise.resolve(new Response(String(full), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } })) : kept(url, how));
      await page.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://resize", payload: { width: 1, height: 1 } });
    }, full);
  expect(await left()).toBeGreaterThanOrEqual(80);
  await say(true);
  await eventually("the room taken", async () => (await left()) < 20);
  await say(false);
  await eventually("the room given back", async () => (await left()) >= 80);
});
it("opens in English, whatever the computer speaks, until another language is chosen", () => {
  expect(app.opened).toBe("en");
});
it.skipIf(process.platform === "win32")("the sidebar says the branch, what each one did last and where it listens", async () => {
  const id = await front(app);
  const row = () => app.eval(() => ({ name: document.querySelector(".session.active .name")?.textContent, says: document.querySelector(".session.active .says")?.textContent, since: document.querySelector(".session.active .since")?.textContent }));
  await app.type("false\r", id);
  await eventually("what it did last", async () => (await row()).says === "false");
  expect((await row()).since).toBe("error 1");
  expect((await row()).name).not.toBe("false");
  await app.type(`${JSON.stringify(process.execPath)} -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>console.log("en el",s.address().port))'\r`, id);
  await app.shows(/en el \d+/, id);
  const port = /en el (\d+)/.exec((await app.screen(id)).split("\n").filter((line) => /^en el/.test(line)).at(-1)!)![1];
  await eventually("its port", async () => (await row()).since?.includes(`:${port}`), 15_000);
  await app.type("\u0003", id);
  await eventually("it gone", async () => !(await row()).since?.includes(`:${port}`), 40_000);
}, 70_000);
it("in a small window what is worked on keeps its room, and nothing is lost: the sidebar is made of marks", async () => {
  const wide = (selector: string) => app.eval((selector) => (document.querySelector(selector) as HTMLElement | null)?.offsetWidth ?? 0, selector);
  await app.resize(1280, 800);
  await eventually("the whole sidebar", async () => (await wide(".sidebar")) > 200);
  // The sheet is round at its four corners and almost reaches the edges.
  const edges = () => app.eval(() => { const box = document.querySelector(".sheet")!.getBoundingClientRect(); return { round: getComputedStyle(document.querySelector(".sheet")!).borderRadius, right: innerWidth - box.right, bottom: innerHeight - box.bottom }; });
  const { round, right, bottom } = await edges();
  expect([round, right, bottom]).toEqual(["12px", 6, 6]);
  const sessions = await app.eval(() => document.querySelectorAll(".sidebar .session").length);
  await app.resize(640, 420);
  await eventually("the marks", async () => (await wide(".sidebar")) < 60);
  expect(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".sidebar .session")].map((one) => [one.offsetWidth, !!one.getAttribute("aria-label"), /* The app says it itself while it is pointed at. */ !!one.title || one.matches(":hover")]))).toEqual(Array(sessions).fill([36, true, true]));
  expect(await wide(".center")).toBeGreaterThan(580);
  await app.resize(1280, 800);
  await eventually("all of it again", async () => (await wide(".sidebar")) > 200);
});

it("the settings take what the window gives them", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "appearance" } }));
  const size = () => app.eval(() => { const box = document.querySelector(".modal.settings")!.getBoundingClientRect(); return { wide: Math.round(box.width), high: Math.round(box.height), in: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, window: [innerWidth, innerHeight] }; });
  await app.resize(1000, 640);
  await eventually("in a small one", async () => { const now = await size(); return now.window[0] === 1000 && now.in && now.high === now.window[1] - 48; });
  const small = await size();
  await app.resize(1360, 820);
  await eventually("in a larger one", async () => { const now = await size(); return now.in && now.wide > small.wide + 100 && now.high > small.high + 80; });
  if (process.env.SHOTS) (await sleep(300), await app.snapshot(join(process.env.SHOTS, "ajustes-grande.png")));
  await app.resize(1280, 800);
  await app.press("Escape");
});

it("a session has its buttons in the sidebar: more actions, a name and closing", async () => {
  const button = (label: RegExp) => app.eval((source) => { const one = [...document.querySelectorAll<HTMLElement>(".sidebar-list .entry-tools button")].filter((one) => new RegExp(source).test(one.getAttribute("aria-label") ?? "")).at(-1)!; const shown = Number(getComputedStyle(one.parentElement!).opacity); one.click(); return shown; }, label.source);
  const sessions = () => app.eval(() => [...document.querySelectorAll(".sidebar .session .name")].map((one) => one.textContent));
  const before = (await sessions()).length;
  await button(/^Nueva terminal en/);
  await eventually("another one", async () => (await sessions()).length === before + 1);
  await app.shows(/%/);
  // Nobody is pointing at it: they are not seen, and while its menu is open they are.
  expect(await button(/^Más acciones de (?!.*proyecto)/)).toBe(0);
  await app.until("the menu", () => document.querySelector('[role="menu"]') !== null);
  await app.until("its button", () => getComputedStyle(document.querySelector('.entry-tools:has([aria-expanded="true"])')!).opacity === "1");
  expect(await items()).toEqual(["Cambiar nombre…", "Dividir a la derecha", "Dividir hacia abajo", "Nueva pestaña aquí", "Ver los cambios", "Copiar la ruta", "Cerrar"]);
  await app.click("Cambiar nombre…", { within: '[role="menu"]' });
  await app.until("the question", () => document.querySelector('[role="dialog"] input') !== null);
  // The field starts with the name it has, ready to be written over, and takes the whole width.
  const field = await app.eval(() => { const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!; return { value: input.value, chosen: input.selectionEnd! - input.selectionStart!, share: input.offsetWidth / input.parentElement!.offsetWidth }; });
  expect(field.value).not.toBe("");
  expect(field.chosen).toBe(field.value.length);
  expect(field.share).toBeGreaterThan(0.85);
  await app.eval(() => { const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "servidor"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await app.click("Guardar", { within: '[role="dialog"]' });
  await eventually("its name", async () => (await sessions()).includes("servidor"));
  await button(/^Cerrar servidor$/);
  await eventually("it closed", async () => { const now = await sessions(); return now.length === before && !now.includes("servidor"); });
});
it("Escape closes a dialog even when what had the keys has gone", async () => {
  await perform(app, "app.settings");
  await app.until("the dialog", () => document.querySelector('[role="dialog"]') !== null);
  await app.eval(() => {
    document.querySelector<HTMLElement>('[role="dialog"] .page :is(.section input, .section button)')!.focus();
    [...document.querySelectorAll<HTMLElement>('[role="dialog"] nav button')].at(-1)!.click();
  });
  // The section chosen has them: with the ones of the first, two would look chosen.
  await app.until("the last section", () => document.activeElement?.matches("nav button:last-child[aria-current]") === true);
  await app.eval(() => (document.activeElement as HTMLElement).blur());
  await app.until("nobody has the keys", () => document.activeElement === document.body);
  await app.press("Escape");
  await app.until("it closed", () => document.querySelector('[role="dialog"]') === null);
});

describe("the right button", () => {
  it.runIf(mac)("never brings the web view's menu", async () => {
    for (const selector of ["header", ".sidebar", ".status, footer"]) {
      const at = await middleOf(selector);
      expect((await app.rightClick(at.x, at.y)).menu, selector).toBe(false);
      await app.press("Escape");
    }
  });
  it.runIf(mac)("on the terminal brings the terminal's", async () => {
    const at = await middleOf(".pane-body");
    expect((await app.rightClick(at.x, at.y)).menu).toBe(false);
    const all = await eventually("the menu", async () => { const now = await items(); return now.length > 0 && now; });
    expect(all).toEqual(expect.arrayContaining(["Pegar", "Dividir a la derecha"]));
    expect(all.join()).not.toMatch(/Recargar|Reload|Inspe/);
    await app.press("Escape");
    await app.until("it gone", () => !document.querySelector('[role="menu"]'));
  });
});

describe("with the keyboard", () => {
  it("each number goes to its tab, and a key of one's own wins", async () => {
    await perform(app, "tab.new");
    await perform(app, "tab.new");
    const { all } = await eventually("three", async () => { const now = await tabs(); return now.all.length === 3 && now; });
    await cmd("Digit1", "1");
    await eventually("the first", async () => (await tabs()).active === all[0]);
    await cmd("Digit9", "9");
    await eventually("the last", async () => (await tabs()).active === all[2]);
    await set(app, "keys", { "view.sidebar": mac ? "mod+1" : "alt+1" });
    const seen = () => app.eval(() => document.querySelector(".sidebar") !== null);
    const before = await seen();
    await cmd("Digit1", "1");
    await eventually("the sidebar to change", async () => (await seen()) !== before);
    expect((await tabs()).active).toBe(all[2]);
    await cmd("Digit1", "1");
    await set(app, "keys", {});
  });
  it.runIf(mac)("each side panel has its key, from the terminal too, and it can be another one", async () => {
    const seen = () => app.eval(() => [".sidebar", ".inspector"].map((one) => document.querySelector(one) !== null).join());
    const [left, right] = (await seen()).split(",").map((one) => one === "true");
    await app.eval(() => document.querySelector<HTMLElement>(".pane.focused .xterm-helper-textarea")!.focus());
    await cmd("KeyB", "b");
    await eventually("the left one", async () => (await seen()) === `${!left},${right}`);
    await cmd("KeyJ", "j");
    await eventually("the right one", async () => (await seen()) === `${!left},${!right}`);
    await set(app, "keys", { "view.sidebar": "mod+shift+l", "view.inspector": "mod+shift+r" });
    await cmd("KeyL", "l", { shiftKey: true });
    await cmd("KeyR", "r", { shiftKey: true });
    await eventually("both, with the new ones", async () => (await seen()) === `${left},${right}`);
    expect(await app.eval(() => document.querySelector('.topbar [aria-label="Panel lateral"]')!.getAttribute("title"))).toMatch(/L$/);
    await set(app, "keys", {});
  });
  it("what a button does is said by the app, a little after it is pointed at", async () => {
    const seen = await app.eval(async () => {
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      const one = document.querySelector<HTMLElement>('.topbar [aria-label="Panel lateral"]')!;
      const other = document.querySelector<HTMLElement>('.topbar [aria-label="Panel derecho"]')!;
      const tip = document.querySelector<HTMLElement>(".app-tip")!;
      const over = (it: Element) => it.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
      const says = () => (tip.hidden ? "" : [...tip.childNodes].map((part) => part.textContent).join("|"));
      const title = one.title;
      over(document.body);
      await wait(400);
      over(one.firstElementChild!);
      await wait(150);
      const soon = says();
      await wait(600);
      const [then, own, box] = [says(), one.title, tip.getBoundingClientRect()];
      const inside = box.left >= 0 && box.top >= one.getBoundingClientRect().bottom && box.right <= window.innerWidth;
      over(other);
      await wait(250);
      const next = says();
      other.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }));
      const pressed = says();
      over(document.body);
      return { soon, then, own, inside, next, pressed, back: one.title === title && other.title !== "" };
    });
    expect(seen).toMatchObject({ soon: "", own: "", inside: true, pressed: "", back: true });
    expect(seen.then).toMatch(/^Panel lateral\|\S+B$/);
    expect(seen.next).toMatch(/^Panel derecho/);
    if (process.env.SHOTS) {
      await app.eval(() => void document.querySelector('.topbar [aria-label="Panel lateral"]')!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })));
      await sleep(800);
      await app.snapshot(join(process.env.SHOTS, "tip.png"));
      await app.eval(() => void document.body.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    }
  });
  it("the palette finds with a few letters, and gives the keyboard back", async () => {
    await perform(app, "app.palette");
    await app.fill('[role="dialog"] input', "dvd der");
    await app.until("the action", () => document.querySelector('[role="dialog"] [role="option"]')?.textContent?.includes("Dividir a la derecha"));
    await app.press("Escape");
    await app.until("the terminal to have it", () => document.activeElement?.classList.contains("xterm-helper-textarea"));
  });

  it("the palette begins with what makes sense now, by groups, and the rest is found by typing", async () => {
    const list = () => app.eval(() => [...document.querySelectorAll(".chooser li")].map((one) => ({ group: one.classList.contains("group"), text: one.querySelector("span")?.textContent ?? one.textContent! })));
    await perform(app, "app.palette");
    await app.until("the palette", () => document.querySelectorAll(".chooser li").length > 0);
    const all = await list();
    expect(all[0].group).toBe(true);
    const groups = all.filter((one) => one.group).map((one) => one.text);
    expect(groups).toEqual([...new Set(groups)]);
    expect(groups).toEqual(expect.arrayContaining(["Abrir", "Esta terminal", "Ver", "ConsoleFlow"]));
    const names = all.map((one) => one.text);
    expect(names).toEqual(expect.arrayContaining(["Nueva pestaña", "Nueva terminal con otro shell…", "Dividir a la derecha", "Ajustes"]));
    // What is done with keys is not in the way.
    for (const name of ["Pestaña siguiente", "Panel anterior", "Aumentar la interfaz"]) {
      expect(names).not.toContain(name);
      await app.fill('[role="dialog"] input', name);
      await app.until(name, (name) => document.querySelector('.chooser [role="option"] span')?.textContent === name, name);
    }
    expect((await list()).some((one) => one.group)).toBe(false);
    await app.press("Escape");
  });

  it("another shell is chosen beside the button of a new one, here and in a project, and by its name", async () => {
    // Both at once: between two questions the one in front may close.
    const shell = () => app.eval(() => { const s = window.__cf.workspace.getState(); return s.panes[s.tabs.find((tab: { id: string }) => tab.id === s.active)?.focused]?.profile.name as string | undefined; });
    const start = await front(app);
    const opened = async (before: string) => { await eventually("the new one", async () => (await front(app)) !== before); expect(await shell()).toBe("Bash"); await perform(app, "pane.close"); };
    // With the tabs, which are there when the sidebar is not.
    await set(app, "sidebar", false);
    await app.click("Nueva terminal con otro shell");
    await set(app, "sidebar", true);
    await app.until("the default one first", () => /por defecto$/.test(document.querySelector('[role="menu"] button')?.textContent ?? ""));
    await app.click("Bash", { within: '[role="menu"]' });
    await opened(start);
    await eventually("the one before", async () => ![undefined, null, "Bash"].includes(await shell()));
    const second = await front(app);
    await app.click(/^Elegir el shell para/, { within: ".sidebar" });
    await app.click("Bash", { within: '[role="menu"]' });
    await opened(second);
    await eventually("the one before", async () => ![undefined, null, "Bash"].includes(await shell()));
    const third = await front(app);
    await perform(app, "tab.newWith");
    await app.fill('[role="dialog"] input', "bash");
    await app.press("Enter");
    await opened(third);
    // With the tabs, which are there when the sidebar is not.
    await set(app, "sidebar", false);
    await app.click("Nueva terminal con otro shell");
    await set(app, "sidebar", true);
    await app.click("Cambiar el shell por defecto…");
    await app.until("where it is changed", () => document.querySelector(".settings nav [aria-current]")?.textContent === "Terminal");
    await app.press("Escape");
  });

  it("stays in the terminal just opened, though the one before was due to get it", async () => {
    const before = await newTab(app);
    // The next frame is late, as in a busy computer or with the window hidden.
    await app.eval(() => {
      const w = window as any;
      w.__late = { real: w.requestAnimationFrame, all: [] };
      w.requestAnimationFrame = (run: FrameRequestCallback) => w.__late.all.push(run);
      w.__cf.perform("pane.next");
      w.__cf.perform("pane.splitRight");
    });
    const keys = () => app.eval(() => document.activeElement?.closest<HTMLElement>("[data-pane]")?.dataset.pane);
    const opened = await eventually("the new one with the keyboard", async () => { const id = await front(app); return id !== before && (await keys()) === id && id; });
    await app.eval(() => {
      const { real, all } = (window as any).__late;
      window.requestAnimationFrame = real;
      for (const run of all) run(performance.now());
    });
    expect([await front(app), await keys()]).toEqual([opened, opened]);
    await closePane(app);
    await closePane(app);
  });
});

it("half a number written in the settings cuts nothing", async () => {
  const kept = () => app.eval(() => window.__cf.settings.getState().settings.scrollback as number);
  const write = (value: string) => app.eval((value) => {
    const input = [...document.querySelectorAll<HTMLInputElement>('.settings .stepper input')].find((one) => one.getAttribute("aria-valuemax") === "200000")!;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  }, value);
  const before = await kept();
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "terminal" } }));
  await app.until("the field", () => document.querySelector('.settings input[aria-valuemax="200000"]') !== null);
  await write("200");
  await sleep(100);
  expect(await kept()).toBe(before);
  await write("20000");
  await app.eval(() => (document.activeElement as HTMLElement).blur());
  await eventually("the whole one", async () => (await kept()) === 20_000);
  await shut();
  await set(app, "scrollback", before);
});

describe("the look", () => {
  it("a theme of another terminal is seen before it is kept, and can be taken away", async () => {
    writeFileSync(join(work, "nord"), "background = 2e3440\nforeground = d8dee9\npalette = 1=#bf616a\n");
    const back = () => app.eval(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toLowerCase());
    const before = await back();
    await perform(app, "app.settings");
    await app.click("Apariencia", { within: '[role="dialog"]' });
    await app.choose(join(work, "nord"));
    await app.click("Importar…");
    await eventually("it tried", async () => (await back()) === "#2e3440");
    await app.click("Descartar");
    await eventually("the one before", async () => (await back()) === before);
    await app.choose(join(work, "nord"));
    await app.click("Importar…");
    await app.click("Usar este tema");
    await app.choose(join(work, "fuera.json"));
    await app.click("Exportar…");
    await eventually("the file", async () => { try { return JSON.parse(readFileSync(join(work, "fuera.json"), "utf8")); } catch { return null; } });
    await app.click("Quitar «Importado 1»");
    // It was a dark one: what is left is the usual dark, not a jump to the light.
    await eventually("the usual dark", async () => (await back()) === "#161617");
    await set(app, "theme", "system");
    await eventually("the one before", async () => (await back()) === before);
    await shut();
  });
  it("without motion nothing moves, and with high contrast the lines are stronger", async () => {
    const line = () => app.eval(() => getComputedStyle(document.documentElement).getPropertyValue("--line").trim());
    const before = await line();
    await set(app, "highContrast", true);
    await eventually("other lines", async () => (await line()) !== before);
    await set(app, "highContrast", false);
    await set(app, "motion", "less");
    await sleep(100);
    expect(await app.eval(() => Math.max(...[...document.querySelectorAll("*")].map((one) => Number.parseFloat(getComputedStyle(one).transitionDuration) || 0)))).toBeLessThan(0.01);
    // What closes is gone at once.
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "about" } }));
    await app.until("the window", () => document.querySelector(".modal") !== null);
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    await sleep(20);
    expect(await app.eval(() => document.querySelectorAll(".modal, .leaving").length)).toBe(0);
    await set(app, "motion", "system");
  });
  it("what closes leaves without being in the way, and a pane that moves changes its size only once", async () => {
    await set(app, "motion", "full");
    const left = await app.eval(async () => {
      const turn = () => new Promise((done) => setTimeout(done));
      window.__cf.workspace.setState({ dialog: { type: "about" } });
      while (!document.querySelector(".modal")) await turn();
      window.__cf.workspace.setState({ dialog: null });
      while (!document.querySelector(".leaving")) await turn();
      const gone = document.querySelector<HTMLElement>(".leaving")!;
      return { inert: gone.inert, inside: document.getElementById("root")!.contains(gone) };
    });
    expect(left).toEqual({ inert: true, inside: false });
    await app.until("nothing left of it", () => document.querySelector(".leaving, .modal") === null);
    const id = await front(app);
    await app.eval((id) => {
      const heard = ((window as unknown as { __sizes: number[] }).__sizes = []) as number[];
      window.__cf.terms.get(id).xterm.onResize(({ cols }: { cols: number }) => heard.push(cols));
    }, id);
    await perform(app, "pane.splitRight");
    await app.until("two", () => document.querySelectorAll("[data-pane]").length === 2);
    await sleep(500);
    expect(await app.eval(() => (window as unknown as { __sizes: number[] }).__sizes.length)).toBe(1);
    // Nothing goes on moving once it is in its place.
    expect(await app.eval(() => document.getAnimations().filter((one) => one.playState === "running" && Number.isFinite(one.effect?.getComputedTiming().endTime as number)).length)).toBe(0);
    await perform(app, "pane.close");
    await app.until("one", () => document.querySelectorAll("[data-pane]").length === 1);
    await set(app, "motion", "system");
  });
});

it("Escape closes the window in front even when a terminal has the keys, and does not reach it", async () => {
  const id = await front(app);
  await app.eval((id) => {
    (window as unknown as { __heard: string }).__heard = "";
    window.__cf.terms.get(id).xterm.onData((data: string) => ((window as unknown as { __heard: string }).__heard += data));
    window.__cf.workspace.setState({ dialog: { type: "settings", section: "general" } });
  }, id);
  await app.until("the window", () => document.querySelector(".modal") !== null);
  await app.eval((id) => window.__cf.terms.get(id).focus(), id);
  await app.press("Escape", { code: "Escape", keyCode: 27 } as KeyboardEventInit);
  await app.until("it closed", () => document.querySelector(".modal") === null);
  expect(await app.eval(() => (window as unknown as { __heard: string }).__heard)).toBe("");
});

describe("the menu of a button", () => {
  const menus = () => app.eval(() => document.querySelectorAll('[role="menu"]:not([inert])').length);
  it("goes away with the same button, and opens again with it", async () => {
    for (const shown of [1, 0, 1, 0]) {
      await app.click(/^Más acciones de /);
      await eventually(`${shown} open`, async () => (await menus()) === shown);
      // And it stays so.
      await sleep(60);
      expect(await menus()).toBe(shown);
    }
  });
  it("of another one opens at once", async () => {
    await app.click(/^Más acciones de /);
    await app.click(/^Más acciones de /, { nth: 1 });
    await sleep(60);
    expect(await menus()).toBe(1);
    await app.click(/^Más acciones de /, { nth: 1 });
    expect(await menus()).toBe(0);
  });
});

describe("in English", () => {
  it("nothing is left in Spanish, in any window", async () => {
    await app.eval(() => { window.__cf.setLanguage("en", "en"); window.__cf.settings.getState().set("language", "en"); });
    const spanish = /[áéíóúñ¿¡]|\b(de|la|el|los|las|para|con|sin|una|que|abrir|cerrar|nuevo|nueva|ajustes|guardar|borrar)\b/i;
    const words = () => app.eval(() => {
      const seen = [...document.querySelectorAll<HTMLElement>("body *")].filter((one) => !one.closest(".xterm, .term-slot, pre, code, option, .sidebar-list, .file-list, .status, [lang]"));
      return seen.flatMap((one) => [one.getAttribute("aria-label"), one.getAttribute("title"), one.getAttribute("placeholder"), ...[...one.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent)]).filter((one): one is string => Boolean(one?.trim()));
    });
    const wrong: string[] = [];
    const look = async (where: string) => { await sleep(150); for (const word of await words()) if (spanish.test(word)) wrong.push(`${where}: ${word}`); };
    await look("window");
    for (const action of ["remote.connect", "usage.show", "agent.launch", "app.palette", "history.search", "draft.edit", "app.about"]) { await perform(app, action); await look(action); await shut(); }
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "remote", remote: { jump: "x" } } })); await look("remote"); await shut();
    await perform(app, "app.settings");
    for (const at of [0, 1, 2, 3, 4, 5, 6, 7]) { await app.eval((at) => document.querySelectorAll<HTMLElement>('[role="dialog"] nav button')[at]?.click(), at); await look(`settings ${at}`); }
    await shut();
    for (const panel of ["file.search", "changes.past", "attention.show"]) { await perform(app, panel); await look(panel); }
    expect([...new Set(wrong)]).toEqual([]);
    expect(await app.eval(() => document.documentElement.lang)).toBe("en");
  });
});
