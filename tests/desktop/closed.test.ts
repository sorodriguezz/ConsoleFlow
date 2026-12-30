import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { closePane, eventually, front, newTab, panes, perform, run, sleep, split } from "./page";

/** What was closed can be opened again, also another day. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-closed-")));
const profile = newProfile();
let app: App;
const options = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((one) => one.innerText.replace(/\s+/g, " ").trim()));
const closed = () => app.eval(() => window.__cf.workspace.getState().closed.length as number);
const layout = () => app.eval(() => { const s = window.__cf.workspace.getState(); return JSON.stringify(s.tabs.find((tab: { id: string }) => tab.id === s.active).root); });
const onDisk = () => readdirSync(profile).filter((name) => name.startsWith("consoleflow.db")).map((name) => readFileSync(join(profile, name), "latin1")).join("\n");

beforeAll(async () => {
  app = await launch(profile);
  await app.shows(/%/);
});
afterAll(closeAll);

it("a pane goes back to its place, under what it showed", async () => {
  const first = await front(app);
  await run(app, `cd '${work}'`);
  const second = await split(app);
  await run(app, "echo del-panel >> veces; cat veces", second);
  await split(app, "Down");
  await app.eval((id) => window.__cf.workspace.setState((s: { tabs: object[] }) => ({ tabs: s.tabs.map((tab) => ({ ...tab, focused: id })) })), second);
  const before = await layout();
  await closePane(app);
  expect(await layout()).not.toBe(before);
  await perform(app, "layout.restore");
  await eventually("its place", async () => (await layout()) === before);
  expect(await front(app)).toBe(second);
  await app.shows(/del-panel[\s\S]*(Restaurado|Restored)/, second);
  await app.shows(/%\s*$/, second);
  // Nothing ran again.
  expect(readFileSync(join(work, "veces"), "utf8")).toBe("del-panel\n");
  await run(app, "echo sigue", second);
  expect((await panes(app)).map((pane) => pane.id)).toContain(first);
  await closePane(app);
  await closePane(app);
});

it("of the ones where nothing was done only the last one stays", async () => {
  const before = await closed();
  for (const _ of [1, 2, 3]) {
    const id = await newTab(app);
    await app.shows(/%/, id);
    await closePane(app);
  }
  expect(await closed()).toBe(before + 1);
});

it("the list is there another day, opens the chosen one and forgets the one that is asked", async () => {
  mkdirSync(join(work, "tienda"));
  const id = await newTab(app);
  await app.shows(/%/, id);
  await run(app, `cd '${work}/tienda'`);
  await run(app, "echo de-la-tienda");
  await closePane(app);
  await sleep(1500);
  await app.kill();
  app = await launch(profile);
  await app.shows(/%/);
  await app.click("Terminales cerradas");
  await eventually("the list", async () => (await options()).length > 2);
  expect((await options())[0]).toMatch(/^tienda Zsh · hace \d+ (s|min) · .*tienda$/);
  if (process.env.SHOTS) (await sleep(500), await app.snapshot(join(process.env.SHOTS, "cerradas.png")));
  await app.fill(".chooser input", "tienda");
  await app.press("Enter");
  await app.shows(/de-la-tienda[\s\S]*(Restaurado|Restored)[\s\S]*%/, id);
  expect(await app.eval((id) => window.__cf.terms.get(id).snapshot().cwd as string, id)).toBe(join(work, "tienda"));

  await perform(app, "layout.closed");
  await app.click("Olvidarlas todas");
  await eventually("none", async () => (await closed()) === 0);
  await sleep(900);
  expect(onDisk()).toContain("de-la-tienda");
  await perform(app, "layout.restore");
  await app.until("it says so", () => document.body.innerText.includes("No hay ninguna terminal cerrada."));
});
