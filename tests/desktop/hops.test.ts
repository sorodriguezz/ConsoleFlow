import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, panes, run, set, sleep } from "./page";

const service = (name: string) => fileURLToPath(new URL(`../services/${name}`, import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-hops-")));
let app: App;
beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
});
afterAll(closeAll);

/** Each arrow, and whether it can be pressed. */
const arrows = () => app.eval(() => [...document.querySelectorAll<HTMLButtonElement>(".hops:not([inert]) button")].map((one) => !one.disabled));
const press = (name: string) => app.click(name, { within: ".hops:not([inert])" });
/** The first rows that are seen. */
const top = (id: string, rows = 3) => app.eval(({ id, rows }: { id: string; rows: number }) => {
  const { active } = window.__cf.terms.get(id).xterm.buffer;
  return Array.from({ length: rows }, (_, y) => active.getLine(active.viewportY + y)?.translateToString(true).trimEnd() ?? "") as string[];
}, { id, rows });
async function agent(name: string) {
  await set(app, "agentPaths", { claude: service(name) });
  const before = (await panes(app)).map((pane) => pane.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), work);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click(/^Junto a la terminal|^En una pestaña/, { within: '[role="dialog"]' });
  await app.click("En una pestaña nueva", { within: '[role="listbox"]' });
  await app.click(/^(Iniciar|Poner en cola)$/, { within: '[role="dialog"]' });
  return eventually("its pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
}

it("goes from one command to another, only when one is out of sight", async () => {
  await run(app, "echo uno");
  await run(app, "echo dos");
  await sleep(400);
  expect(await arrows()).toEqual([]);
  await run(app, "seq 1 200");
  await run(app, "seq 1 300");
  const id = await front(app);
  await eventually("only up", async () => (await arrows()).join() === "true,false");
  for (const command of ["seq 1 300", "seq 1 200"]) {
    await press("Comando anterior");
    await eventually(command, async () => (await top(id)).some((row) => row.endsWith(command)));
  }
  await eventually("both", async () => (await arrows()).join() === "true,true");
  if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "flechas-shell.png"));
  await press("Comando siguiente");
  await eventually("the one after", async () => (await top(id)).some((row) => row.endsWith("seq 1 300")));
  await press("Comando siguiente");
  await eventually("the end", async () => (await arrows()).join() === "true,false");
});

it("goes from one message to another, and leaves each one in sight", async () => {
  const id = await agent("claude.mjs");
  await app.shows("claude de prueba", id);
  await app.type("cuenta 90 primero\r", id);
  await app.shows("línea 90", id);
  await sleep(300);
  expect(await arrows()).toEqual([]);
  await app.type("cuenta 120 segundo\r", id);
  await app.shows("línea 120", id);
  await app.type("cuenta 100 tercero\r", id);
  await eventually("only up", async () => (await arrows()).join() === "true,false");
  /** The first one that nothing covers. */
  const seen = () => app.eval((id) => {
    const term = window.__cf.terms.get(id);
    const { active } = term.xterm.buffer;
    const bar = document.querySelector(".above:not([inert])")?.getBoundingClientRect().bottom ?? 0;
    const screen = [...document.querySelectorAll(".xterm-screen")].map((one) => one.getBoundingClientRect()).find((one) => one.width > 0)!;
    const from = Math.max(0, Math.ceil((bar - screen.top) / (screen.height / term.xterm.rows) - 0.2));
    return Array.from({ length: 3 }, (_, y) => active.getLine(active.viewportY + from + y).translateToString(true)).find((row) => row.startsWith("❯"));
  }, id);
  for (const which of ["100 tercero", "120 segundo", "90 primero"]) {
    await press("Mensaje anterior");
    await eventually(which, async () => (await seen()) === `❯ cuenta ${which}`);
  }
  await eventually("none before", async () => (await arrows()).join() === "false,true").catch(async (error) => {
    const there = await app.eval((id) => {
      const { xterm } = window.__cf.terms.get(id);
      const { viewportY, baseY } = xterm.buffer.active;
      const rows = Array.from({ length: xterm.rows + 3 }, (_, y) => xterm.buffer.active.getLine(Math.max(0, viewportY - 3 + y))?.translateToString(true));
      return { viewportY, baseY, size: [xterm.cols, xterm.rows, innerWidth, innerHeight], rows };
    }, id);
    throw new Error(`${error.message}: ${JSON.stringify({ arrows: await arrows(), ...there })}`);
  });
  for (const which of ["120 segundo", "100 tercero"]) {
    await press("Mensaje siguiente");
    await eventually(which, async () => (await seen()) === `❯ cuenta ${which}`);
    if (process.env.SHOTS && which === "120 segundo") (await sleep(1_200), await app.snapshot(join(process.env.SHOTS, "flechas-mensaje.png")));
  }
});

it("goes through the messages of an agent that has the whole screen, without touching what is being written", async () => {
  const id = await agent("fullscreen.mjs");
  await app.shows("4.70", id);
  await app.type("borrador", id);
  await app.shows("❯ borrador", id);
  expect(await arrows()).toEqual([]);
  // The keys do it from the end, where its row is not there yet.
  await app.eval(() => window.__cf.perform("block.previous"));
  const at = async (name: string, first: string) => eventually(name, async () => { const rows = await top(id); return rows[0] === `❯ ${name}` && rows[2] === `  ${first}`; });
  await at("cuarto", "4.1");
  await eventually("both", async () => (await arrows()).join() === "true,true");
  if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "flechas-completa.png"));
  for (const [name, first] of [["tercero", "3.1"], ["segundo", "2.1"], ["primero", "1.1"]]) {
    await press("Mensaje anterior");
    await at(name, first);
    await sleep(150);
  }
  await press("Mensaje anterior");
  await eventually("none before", async () => (await arrows()).join() === "false,true");
  for (const [name, first] of [["segundo", "2.1"], ["tercero", "3.1"], ["cuarto", "4.1"]]) {
    await press("Mensaje siguiente");
    await at(name, first);
    await sleep(150);
  }
  await press("Mensaje siguiente");
  await eventually("the end", async () => (await arrows()).join() === "true,false");
  await app.shows("4.70", id);
  // Asked for in a hurry, none is lost.
  await app.eval(() => { for (let n = 0; n < 3; n++) window.__cf.perform("block.previous"); });
  await at("segundo", "2.1");
  await app.eval(() => { for (const one of ["next", "next", "previous"]) window.__cf.perform(`block.${one}`); });
  await at("tercero", "3.1");
  await app.shows("❯ borrador", id);
});
