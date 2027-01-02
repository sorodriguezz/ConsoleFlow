import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, newTab, perform, run, set, sleep, split } from "./page";

const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-recall-")));
const KEY = `sk-ant-api03-${"zY9xW8vU7t".repeat(12)}`;
const profile = newProfile();
const onDisk = () => readdirSync(profile).filter((name) => name.startsWith("consoleflow.db")).map((name) => readFileSync(join(profile, name), "latin1")).join("\n");
const count = (text: string, what: RegExp) => [...text.matchAll(what)].length;
/** The colour of the first cell of the line that is only this. */
const colorOf = (text: string) => app.eval((text) => {
  const s = window.__cf.workspace.getState();
  const buffer = window.__cf.terms.get(s.tabs.find((tab: { id: string }) => tab.id === s.active).focused).xterm.buffer.active;
  for (let y = 0; y < buffer.length; y++) if (buffer.getLine(y).translateToString(true) === text) return buffer.getLine(y).getCell(0).getFgColor() as number;
  return null;
}, text);
let app: App;
/** The way out of whoever uses it: "Quit". It saves before leaving. */
const leave = async (stopping = false) => {
  const { pid } = app;
  await perform(app, "app.quit").catch(() => {});
  if (stopping) await app.click("Salir y detener").catch(() => {});
  await eventually("it left", async () => { try { process.kill(pid!, 0); return false; } catch { return true; } });
  await app.quit();
};

beforeAll(async () => {
  app = await launch(profile);
  await app.shows(/%/);
});
afterAll(closeAll);

it("a power cut leaves what the terminals showed, with its colours, and runs nothing again", async () => {
  await run(app, `cd '${work}'`);
  await run(app, "printf '\\033[31mrojo\\033[0m\\n'; echo x >> veces");
  await run(app, "seq 1 200 | tr '\\n' ' '; echo");
  const beside = await split(app);
  await run(app, "echo la-de-al-lado", beside);
  const other = await newTab(app);
  await app.shows(/%/, other);
  await run(app, "echo en-otra-pestaña");
  await sleep(1800);
  await app.kill();

  app = await launch(profile);
  await app.shows("en-otra-pestaña");
  await app.shows(/── Resta?ur|── Restored/);
  await app.shows("la-de-al-lado", beside);
  await app.eval(() => window.__cf.workspace.setState((s: { tabs: { id: string; root: { type: string } }[] }) => ({ active: s.tabs.find((tab) => tab.root.type !== "pane")!.id })));
  const first = await app.eval((id) => (Object.keys(window.__cf.workspace.getState().panes) as string[]).find((one) => window.__cf.workspace.getState().tabs.some((tab: { root: unknown }) => JSON.stringify(tab.root).includes(one) && JSON.stringify(tab.root).includes(id)) && one !== id)!, beside);
  await app.shows("199 200", first);
  await app.eval((id) => window.__cf.workspace.setState((s: { active: string; tabs: { id: string }[] }) => ({ tabs: s.tabs.map((tab) => (tab.id === s.active ? { ...tab, focused: id } : tab)) })), first);
  expect(await colorOf("rojo")).toBe(1);
  // The line that did not fit in a row is still one.
  expect(await app.screen(first)).toContain(Array.from({ length: 200 }, (_, at) => at + 1).join(" "));
  expect(readFileSync(join(work, "veces"), "utf8")).toBe("x\n");
  await run(app, "echo sigue-viva", first);
});

it("opening it again with nothing new does not pile anything up", async () => {
  const id = await front(app);
  await leave();
  app = await launch(profile);
  await app.shows("sigue-viva", id);
  await leave();
  app = await launch(profile);
  await app.shows("sigue-viva", id);
  await app.shows(/%\s*$/, id);
  const text = await app.screen(id);
  // The one of the first time, now part of what there was, and the one of today.
  expect(count(text, /── (Restaurado|Restored)/g)).toBe(2);
  // Its command may be broken by the edge, wherever the width of the window leaves it.
  expect(count(text.replace(/\n/g, ""), /echo sigue-viva/g)).toBe(1);
});

it("a terminal comes back where it was, also when what was typed there never went back to the prompt", async () => {
  const id = await newTab(app);
  await app.shows(/%/, id);
  const there = join(work, "con espacio", "proyecto");
  mkdirSync(there, { recursive: true });
  const cwd = () => app.eval((id) => window.__cf.terms.get(id).snapshot().cwd as string, id);
  expect(await cwd()).not.toBe(there);
  await app.type(`cd '${there}' && sleep 300\r`, id);
  await eventually("its folder", async () => (await cwd()) === there);
  await sleep(700);
  await app.kill();
  app = await launch(profile);
  await app.shows(/proyecto %/, id);
  expect(await cwd()).toBe(there);
  await run(app, "pwd > donde", id);
  expect(readFileSync(join(there, "donde"), "utf8").trim()).toBe(there);
});

it("keeps no key, nor what asked not to be remembered, and nothing at all when it is turned off", async () => {
  await run(app, `echo ${KEY}`);
  await run(app, " echo secreto-con-espacio");
  await run(app, "echo a-la-vista");
  await sleep(1800);
  const disk = onDisk();
  expect(disk).toContain("a-la-vista");
  expect(disk).not.toMatch(/zY9xW8vU7tzY9xW8vU7t|secreto-con-espacio/);
  // Nor one that is written and has not been run, when it is time to keep what there is.
  await set(app, "historyExclude", ["echo privado"]);
  for (const [typed, kept] of [["echo privado-a-medias", false], [" echo espacio-a-medias", false], ["echo visible-a-medias", true]] as const) {
    await run(app, "echo otra-vez");
    await app.type(typed);
    await app.shows(typed.trim());
    await sleep(1800);
    expect(onDisk().includes(typed.trim()), typed).toBe(kept);
    await app.type("\u0003");
    await sleep(300);
  }
  await set(app, "recall", false);
  await sleep(600);
  await leave();
  app = await launch(profile);
  await app.shows(/%/);
  await sleep(500);
  expect(await app.screen()).not.toMatch(/a-la-vista|Resta?ur|Restored/);
});

it("an agent typed in a shell can be gone on with, and does not start by itself", async () => {
  const claude = join(work, "bin/claude");
  mkdirSync(join(work, "bin"), { recursive: true });
  copyFileSync(fileURLToPath(new URL("../services/claude.mjs", import.meta.url)), claude);
  writeFileSync(join(work, "respuesta"), "Hecho: el puerto es el 5432 y no hay que tocar nada más.");
  await leave();
  const env = { CLAUDE_CONFIG_DIR: join(work, "claude"), FAKE_OWN: "1" };
  app = await launch(profile, env);
  const id = await newTab(app);
  await app.shows(/%/, id);
  await run(app, `export PATH='${join(work, "bin")}':$PATH`, id);
  await app.type("claude\r", id);
  await app.shows("claude de prueba", id);
  await app.type(`responde ${join(work, "respuesta")}\r`, id);
  await app.shows("5432", id);
  const typed = () => app.eval((id) => window.__cf.workspace.getState().panes[id].typed ?? null, id);
  await app.until("its answer is known", (id) => document.querySelector(`[data-pane="${id}"] .answer-button`) !== null, id, 15_000);
  await sleep(3500);
  await leave(true);
  app = await launch(profile, env);
  await app.until("it is offered", (id) => document.querySelector(`[data-pane="${id}"] .left-here`)?.textContent?.includes("Claude Code"), id, 15_000);
  expect(await typed()).toEqual({ agent: "claude", conversation: expect.stringMatching(/^s\d+$/) });
  const { conversation } = (await typed())!;
  await run(app, `export PATH='${join(work, "bin")}':$PATH`, id);
  // Something else was run: it is no longer offered.
  await app.until("it is gone", (id) => !document.querySelector(`[data-pane="${id}"] .left-here`), id);
  await app.eval(({ id, conversation }) => window.__cf.workspace.setState((s: any) => ({ panes: { ...s.panes, [id]: { ...s.panes[id], typed: { agent: "claude", conversation } } } })), { id, conversation });
  await app.click("Continuar la conversación", { within: `[data-pane="${id}"] .left-here` });
  await eventually("it goes on", async () => (await app.screen(id)).replace(/\n/g, "").includes(`claude --resume ${conversation}`));
  await app.until("and is not offered twice", (id) => !document.querySelector(`[data-pane="${id}"] .left-here`), id);
  await app.shows(`retoma ${conversation}`, id);
  // Closed with it inside, it is offered on opening it again.
  await perform(app, "pane.close");
  await app.click("Cerrar y detener");
  await eventually("it is closed", async () => app.eval((id) => !window.__cf.workspace.getState().panes[id], id));
  await perform(app, "layout.restore");
  await app.until("it is offered again", (id) => document.querySelector(`[data-pane="${id}"] .left-here`) !== null, id, 15_000);
  expect((await typed())?.agent).toBe("claude");
});
