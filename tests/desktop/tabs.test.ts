import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, perform, set, sleep, split } from "./page";

/** The tabs above, for whoever has the sidebar closed: the one that is open with its splits. The rest are one button, and
 *  what ends in one of them is not hidden. */
let app: App;
let one = "";
let two = "";
let three = "";
const shots = process.env.SHOTS;
const above = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".tabs .tab")].map((tab) => tab.dataset.of));
const press = (id: string, what: string) => app.eval(({ id, what }) => document.querySelector<HTMLElement>(`.tab[data-of="${id}"] ${what}`)!.click(), { id, what });

beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
  await app.resize(1280, 800);
  one = await front(app);
  two = await split(app);
  three = await newTab(app);
  await app.shows(/%/, three);
});
afterAll(closeAll);

const others = () => app.eval(() => document.querySelector(".unseen .others")?.textContent ?? null);
const named = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".unseen .tab")].map((tab) => `${tab.dataset.of} ${tab.classList.contains("unread") ? "unread" : "needs"}`));
const tell = (id: string, kind: "finished" | "failed" = "finished") =>
  app.eval(({ id, kind }) => window.__cf.ipc.noticeReport({ projectId: window.__cf.workspace.getState().panes[id].projectId, sessionId: id, runId: crypto.randomUUID(), requestId: null, origin: "claude" }, kind, "observed", "Prueba", null), { id, kind });
const go = (id: string) => app.eval((id) => { const s = window.__cf.workspace.getState(); window.__cf.workspace.setState({ active: s.tabs.find((tab: { root: unknown }) => JSON.stringify(tab.root).includes(id)).id }); }, id);

it("only the one that is open has tabs, one for each of its splits", async () => {
  expect(await above()).toEqual([]);
  await set(app, "sidebar", false);
  await eventually("its tab", async () => (await above()).join() === three);
  expect(await others()).toBe("2 más");
  await go(one);
  await eventually("the ones of the split", async () => (await above()).join() === [one, two].join());
  expect(await app.eval(() => document.querySelectorAll(".tab.divided").length)).toBe(2);
  expect(await others()).toBe("1 más");
  for (const id of [one, two]) {
    await press(id, "[role=tab]");
    expect(await front(app)).toBe(id);
    expect(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".tab.active")].map((tab) => tab.dataset.of))).toEqual([id]);
  }
  if (shots) (await sleep(500), await app.snapshot(join(shots, "pestanas-division.png")));
});

it("the others are in a list, that takes to them and goes", async () => {
  await app.click(/^Las otras terminales/);
  const rows = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".away-list [data-session]")].map((row) => row.dataset.session));
  await eventually("the list", async () => (await rows()).join() === three);
  await app.press("Escape");
  await eventually("no list", async () => (await rows()).length === 0);
  await app.click(/^Las otras terminales/);
  await app.eval((id) => document.querySelector<HTMLElement>(`.away-list [data-session="${id}"] .session`)!.click(), three);
  expect(await front(app)).toBe(three);
  await eventually("no list", async () => (await rows()).length === 0);
  expect(await above()).toEqual([three]);
});

it("what ends out of sight comes up by its name until it is opened; two at most, and what failed goes first", async () => {
  const more = [await newTab(app), await newTab(app)];
  await app.shows(/%/, more[1]);
  await tell(one);
  await eventually("its name", async () => (await named()).join() === `${one} unread`);
  await tell(three);
  await tell(two);
  await eventually("the third is counted", async () => (await others()) === "+1 sin leer");
  expect(await named()).toEqual([`${one} unread`, `${three} unread`]);
  await tell(more[0], "failed");
  await eventually("what failed goes first", async () => (await named())[0] === `${more[0]} needs`);
  expect(await others()).toBe("+2 sin leer");
  if (shots) (await sleep(1800), await app.snapshot(join(shots, "pestanas-avisos.png")));
  // Opening the split reads the two of it.
  await press(one, ".go");
  await eventually("read", async () => (await named()).join() === [`${more[0]} needs`, `${three} unread`].join());
  // The same with nothing above.
  await perform(app, "view.focus");
  await eventually("in focus too", async () => (await app.eval(() => document.querySelectorAll(".unseen.quiet .tab").length)) === 2);
  if (shots) (await sleep(300), await app.snapshot(join(shots, "pestanas-enfoque.png")));
  await press(three, ".go");
  expect(await front(app)).toBe(three);
  await press(more[0], ".go");
  await eventually("nothing to say", async () => (await app.eval(() => document.querySelector(".unseen"))) === null);
  await perform(app, "view.focus");
  await go(more[1]);
  for (const id of more) {
    await go(id);
    await perform(app, "pane.close");
    await eventually("it closes", async () => !(await app.eval((id) => id in window.__cf.workspace.getState().panes, id)));
  }
  await go(three);
});

it("in the sidebar, a folded project says it, and a row out of sight is one press away", async () => {
  await set(app, "sidebar", true);
  await app.until("the list", () => document.querySelector(".sidebar-list"));
  await tell(one);
  await app.until("its row", () => document.querySelector(".sidebar [data-session][data-news]"));
  const project = await app.eval((id) => window.__cf.workspace.getState().panes[id].projectId, one);
  const fold = () => app.eval((id) => document.querySelector<HTMLElement>(`[data-project="${id}"] .project`)!.click(), project);
  await fold();
  await app.until("the project says it", () => /sin leer/.test(document.querySelector(".entry.folded.unread")?.textContent ?? ""));
  await fold();
  await app.resize(1280, 330);
  await app.eval(() => { const list = document.querySelector(".sidebar-list")!; (list as HTMLElement).style.maxHeight = "60px"; list.scrollTop = 9999; });
  await app.until("the way to it", () => document.querySelector(".edge button")?.textContent === "1 sin leer");
  if (shots) (await sleep(300), await app.snapshot(join(shots, "pestanas-borde.png")));
  await app.eval(() => document.querySelector<HTMLElement>(".edge button")!.click());
  await app.until("it is in sight", () => !document.querySelector(".edge"));
  await app.eval(() => ((document.querySelector(".sidebar-list") as HTMLElement).style.maxHeight = ""));
  await app.resize(1280, 800);
  await go(one);
  await eventually("read", async () => (await app.eval(() => document.querySelector(".sidebar [data-news]"))) === null);
  await set(app, "sidebar", false);
});

it("dragging the sidebar keeps its width once, and its terminal changes size when it rests", async () => {
  await set(app, "sidebar", true);
  await app.until("the divider", () => document.querySelector('[aria-label="Ancho del panel lateral"]'));
  // What the panel moved by opening has its size already.
  await sleep(400);
  const seen = await app.eval(async (id) => {
    const bar = document.querySelector<HTMLElement>('[aria-label="Ancho del panel lateral"]')!;
    bar.setPointerCapture = () => {};
    const term = window.__cf.terms.get(id);
    let [kept, sizes, painted] = [0, 0, 0];
    const own = term.restyle;
    term.restyle = function () { painted++; own.call(this); };
    const stop = window.__cf.settings.subscribe(() => kept++);
    const sized = term.xterm.onResize(() => sizes++);
    const box = bar.getBoundingClientRect();
    const send = (type: string, x: number) => bar.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: 200 }));
    send("pointerdown", box.left);
    for (let i = 1; i <= 20; i++) (send("pointermove", box.left + i * 4), await new Promise(requestAnimationFrame));
    const during = [kept, sizes, document.querySelector<HTMLElement>(".sidebar")!.offsetWidth];
    send("pointerup", box.left + 80);
    await new Promise((done) => setTimeout(done, 400));
    stop();
    sized.dispose();
    delete term.restyle;
    return { during, after: [kept, sizes, painted], width: window.__cf.settings.getState().settings.sidebarWidth };
  }, one);
  expect(seen).toEqual({ during: [0, 0, 312], after: [1, 1, 0], width: 312 });
  await set(app, "sidebarWidth", 232);
  await set(app, "sidebar", false);
});

it("the keys follow what is seen", async () => {
  await go(three);
  await app.eval((id) => window.__cf.workspace.setState((s: any) => ({ tabs: s.tabs.map((tab: any) => (JSON.stringify(tab.root).includes(id) ? { ...tab, focused: id } : tab)) })), one);
  await perform(app, "tab.next");
  expect(await front(app)).toBe(one);
  await perform(app, "tab.next");
  expect(await front(app)).toBe(two);
  await perform(app, "tab.previous");
  expect(await front(app)).toBe(one);
});

it("the light at the end is of the whole window, wherever it finished", async () => {
  await set(app, "flashPlace", "pane");
  const ends = (id: string) => app.eval((id) => window.__cf.ipc.noticeReport({ projectId: window.__cf.workspace.getState().panes[id].projectId, sessionId: id, runId: crypto.randomUUID(), requestId: null, origin: "claude" }, "finished", "observed", "Prueba", null), id);
  const lights = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".flash")].map((light) => (light.closest(".pane") ? "pane" : "window")));
  await go(one);
  await ends(three);
  await eventually("of the window", async () => (await lights()).join() === "window");
});

it("closing one leaves the others of its split", async () => {
  await go(one);
  await press(two, ".close");
  await eventually("it is gone", async () => (await above()).join() === one);
  expect(await app.eval(() => document.querySelectorAll(".tab.divided").length)).toBe(0);
});
