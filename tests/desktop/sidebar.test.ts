import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, panes, perform, run, set, sleep, split } from "./page";

/** What is open is listed once: beside, by project, and over the terminals only when the sidebar is not there. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-sidebar-")));
let app: App;
beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
});
afterAll(closeAll);

const tabs = () => app.eval(() => document.querySelectorAll(".tab").length);
/** The sessions of a project as they are listed, or `null` if it is folded. */
const listed = (name: string) => app.eval((name) => {
  const section = [...document.querySelectorAll(".sidebar section")].find((one) => one.getAttribute("aria-label") === name);
  return section?.querySelector("ul") ? [...section.querySelectorAll<HTMLElement>("[data-session]")].map((one) => one.dataset.session as string) : null;
}, name);
async function enter(name: string) {
  mkdirSync(join(work, name));
  await newTab(app);
  await run(app, `git init -q '${join(work, name)}' && cd '${join(work, name)}'`);
  const id = await front(app);
  await eventually("its project", async () => (await listed(name))?.includes(id));
  return id;
}
const SHOTS = process.env.SHOTS;

let shop: string[] = [];
let blog: string;
it("the tabs are there only when the sidebar does not say the names", async () => {
  shop = [await enter("tienda")];
  shop.push(await newTab(app), await newTab(app));
  await eventually("three", async () => (await listed("tienda"))?.join() === shop.join());
  blog = await enter("blog");
  expect(await app.eval(() => document.querySelector(".tabs, .topbar [aria-label='Nueva pestaña']"))).toBeNull();
  await perform(app, "view.sidebar");
  // The one that is open, and the rest in one button.
  await eventually("its tab", async () => (await tabs()) === 1);
  expect(await app.eval(() => document.querySelector(".unseen .others")?.textContent)).toBe("4 más");
  await perform(app, "view.sidebar");
  await eventually("no tabs", async () => (await tabs()) === 0);
  await app.resize(700, 500);
  await eventually("its tab, beside the marks", async () => (await tabs()) === 1);
  await app.resize(1280, 800);
  await eventually("no tabs again", async () => (await tabs()) === 0);
});

it("the keys go down the list as it is seen", async () => {
  const all = await app.eval(() => [...document.querySelectorAll<HTMLElement>(".sidebar [data-session]")].map((one) => one.dataset.session as string));
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), all[0]);
  for (const next of [...all.slice(1), all[0]]) {
    await perform(app, "tab.next");
    expect(await front(app)).toBe(next);
  }
});

it("a session is taken to another place of its project, and that does not open it", async () => {
  const was = await front(app);
  await app.eval(({ from, to }) => {
    const [one, other] = [from, to].map((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!);
    const [a, b] = [one, other].map((it) => it.getBoundingClientRect());
    // The pointer is made up: the page cannot hold it.
    one.setPointerCapture = () => {};
    const say = (type: string, y: number) => one.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: a.x + 40, clientY: y }));
    say("pointerdown", a.y + 10);
    say("pointermove", a.y - 10);
    say("pointermove", b.y + 4);
    say("pointerup", b.y + 4);
    one.click();
  }, { from: shop[2], to: shop[0] });
  shop = [shop[2], shop[0], shop[1]];
  await eventually("the new order", async () => (await listed("tienda"))?.join() === shop.join());
  expect(await front(app)).toBe(was);
});

it("a project folds under its name, says what goes on in it, and is still folded another day", async () => {
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), blog);
  await app.click(/^tienda/, { within: ".sidebar" });
  await eventually("folded", async () => (await listed("tienda")) === null);
  expect(await listed("blog")).toEqual([blog]);
  const head = () => app.eval(() => { const one = [...document.querySelectorAll(".sidebar .entry.folded")][0]; return { count: one.querySelector(".count")?.textContent, unread: one.matches(".unread"), open: one.querySelector(".project")?.getAttribute("aria-expanded") }; });
  expect(await head()).toEqual({ count: "3", unread: false, open: "false" });
  await set(app, "longCommandSeconds", 1);
  await app.type("sleep 2\r", shop[0]);
  await eventually("unread", async () => (await head()).unread);
  if (SHOTS) (await set(app, "theme", "dark"), await sleep(3200), await app.snapshot(join(SHOTS, "plegado.png")));
  const kept = await app.eval(() => window.__cf.ipc.projects().then((all: { name: string; prefs: { folded?: boolean } }[]) => all.find((one) => one.name === "tienda")?.prefs.folded));
  expect(kept).toBe(true);
  // Opening something in it shows it.
  await app.eval(() => document.querySelector<HTMLElement>('[aria-label="Nueva terminal en tienda"]')!.click());
  await eventually("unfolded", async () => (await listed("tienda"))?.length === 4);
  shop.push(await front(app));
});

it("a session closes from its row, and a split is seen to be one", async () => {
  await app.shows(/%/);
  const other = await split(app);
  await eventually("joined", () => app.eval(() => document.querySelectorAll(".sidebar .joined").length === 2));
  if (SHOTS) (await sleep(500), await app.snapshot(join(SHOTS, "lista.png")));
  const before = (await panes(app)).length;
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .entry-tools button:last-child`)!.click(), other);
  await eventually("closed", async () => (await panes(app)).length === before - 1);
  await eventually("alone", () => app.eval(() => document.querySelectorAll(".sidebar .joined").length === 0));
});

it("a name somebody gave is the one that is seen, even if it is the one of the project", async () => {
  const id = await enter("runeval");
  const shown = () => app.eval((id) => document.querySelector(`[data-session="${id}"] .name`)?.textContent, id);
  await eventually("the shell's", async () => (await shown()) === "Zsh");
  const rename = async (name: string) => {
    await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), id);
    await app.fill("[role=dialog] input", name);
    await app.click("Guardar", { within: "[role=dialog]" });
  };
  await rename("runeval");
  await eventually("the one given", async () => (await shown()) === "runeval");
  // Empty gives it back the one it had.
  await rename("");
  await eventually("the shell's again", async () => (await shown()) === "Zsh");
  // Given in its tab, while the sidebar was away.
  await app.eval((id) => window.__cf.workspace.setState((s: any) => ({ tabs: s.tabs.map((tab: any) => (tab.focused === id ? { ...tab, title: "runeval" } : tab)) })), id);
  await eventually("the one of the tab", async () => (await shown()) === "runeval");
});
