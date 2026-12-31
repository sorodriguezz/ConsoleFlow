import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, perform, set, sleep, split } from "./page";

/** The tabs above, for whoever has the sidebar closed: each terminal has its own, also the ones of a divided one. */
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

it("each terminal of a divided one has its tab, which takes to it", async () => {
  expect(await above()).toEqual([]);
  await set(app, "sidebar", false);
  await eventually("the tabs", async () => (await above()).join() === [one, two, three].join());
  expect(await app.eval(() => document.querySelectorAll(".tab.divided").length)).toBe(2);
  for (const id of [one, two, three]) {
    await press(id, "[role=tab]");
    expect(await front(app)).toBe(id);
    expect(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".tab.active")].map((tab) => tab.dataset.of))).toEqual([id]);
    if (shots && id === two) (await sleep(500), await app.snapshot(join(shots, "pestanas-division.png")));
  }
});

it("the keys follow what is seen", async () => {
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
  await ends(three);
  await eventually("of the window", async () => (await lights()).join() === "window");
});

it("closing one leaves the others of its split", async () => {
  await press(two, ".close");
  await eventually("it is gone", async () => (await above()).join() === [one, three].join());
  expect(await app.eval(() => document.querySelectorAll(".tab.divided").length)).toBe(0);
});
