import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, newTab, run, sleep } from "./page";

/** The conversations of agents typed in a shell, after what nobody announces: a crash, a power cut, an agent that is killed. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-resume-")));
const service = (name: string) => fileURLToPath(new URL(`../services/${name}`, import.meta.url));
const profile = newProfile();
const CODEX = "380e5a9a-6d86-4833-b918-475901e5344b";
const env = { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex"), ZDOTDIR: join(work, "zsh"), FAKE_OWN: "1" };
let app: App;
let claude = "";
let codex = "";
let known = "";

const typed = (id: string) => app.eval((id) => window.__cf.workspace.getState().panes[id]?.typed ?? null, id);
const offered = (id: string) => app.eval((id) => { window.__cf.workspace.setState((s: any) => ({ active: s.tabs.find((tab: any) => tab.focused === id).id })); return new Promise<boolean>((done) => setTimeout(() => done(!!document.querySelector(`[data-pane="${id}"] .left-here`)), 80)); }, id);
const line = async (id: string) => (await app.screen(id)).replace(/\n/g, "");

beforeAll(async () => {
  for (const dir of ["bin", "zsh", "tienda", "codex/sessions/2026/01/01"]) mkdirSync(join(work, dir), { recursive: true });
  copyFileSync(service("claude.mjs"), join(work, "bin/claude"));
  copyFileSync(service("quiet-agent.mjs"), join(work, "bin/codex"));
  // Before any real one there may be, in every shell.
  writeFileSync(join(work, "zsh/.zshrc"), `export PATH='${join(work, "bin")}':$PATH\nPS1='%% '\n`);
  writeFileSync(join(work, "respuesta"), "Hecho: el puerto es el 5432 y no hay que tocar nada más.");
  app = await launch(profile, env);
  await app.shows(/%/);
});
afterAll(closeAll);

it("a crash takes neither the one that had answered nor the one that was in the middle of its first turn", async () => {
  claude = await newTab(app);
  await app.shows(/%/, claude);
  await run(app, `cd '${join(work, "tienda")}'`, claude);
  await app.type("claude\r", claude);
  await app.shows("claude de prueba", claude);
  // It is noted from the beginning, still without a name.
  await eventually("it is noted", async () => (await typed(claude))?.agent === "claude");
  await app.type(`responde ${join(work, "respuesta")}\r`, claude);
  await app.shows("5432", claude);
  await app.eval((id) => window.__cf.workspace.setState((s: any) => ({ active: s.tabs.find((tab: any) => tab.focused === id).id })), claude);
  await app.until("the reader", () => document.querySelector(".pane.focused .answer-button, .pane .answer-button"), undefined, 15_000);
  await app.click("Leer la respuesta");
  known = await eventually("its name", async () => (await typed(claude))?.conversation, 10_000);

  codex = await newTab(app);
  await app.shows(/%/, codex);
  await run(app, `cd '${join(work, "tienda")}'`, codex);
  await app.type("codex\r", codex);
  await app.shows("agente callado", codex);
  await app.type("hola\r", codex);
  writeFileSync(join(work, `codex/sessions/2026/01/01/rollout-2026-01-01T00-00-00-${CODEX}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: CODEX, cwd: join(work, "tienda") } })}\n`);
  await eventually("the name of the one that works", async () => (await typed(codex))?.conversation === CODEX, 12_000);
  await sleep(700);
  await app.kill();

  app = await launch(profile, env);
  await app.shows(/%/, claude);
  expect(await typed(claude)).toEqual({ agent: "claude", conversation: known });
  expect(await typed(codex)).toEqual({ agent: "codex", conversation: CODEX });
  await eventually("both are offered", async () => (await offered(claude)) && (await offered(codex)));
});

it("another crash before going on with them loses nothing, and all go on at once", async () => {
  await sleep(600);
  await app.kill();
  app = await launch(profile, env);
  await app.click("Continuar todas");
  await eventually("one", async () => (await line(claude)).includes(`claude --resume ${known}`), 10_000);
  await eventually("the other", async () => (await line(codex)).includes(`codex resume ${CODEX}`), 10_000);
  await app.shows(`retoma ${known}`, claude);
  expect(await offered(claude)).toBe(false);
});

const page = () => app.eval(() => document.querySelector(".pane.focused .answer .markdown, .pane .answer .markdown")?.textContent ?? null);
it("what it had answered before is still read as a page, gone on with by its name or from its own list", async () => {
  await offered(claude);
  await app.click("Leer la respuesta");
  await eventually("the answer of before", async () => (await page())?.includes("5432"));
  await app.press("Escape");
  await eventually("the terminal", async () => (await page()) === null);
  await app.type("fin\r", claude);
  await eventually("it was left", async () => (await typed(claude)) === null);
  // From its list: nobody says which one it was.
  await app.type("claude --resume\r", claude);
  await eventually("it is there", async () => (await app.screen(claude)).split("claude de prueba").length > 3);
  expect((await typed(claude))?.conversation).toBeUndefined();
  const record = join(work, "claude/projects", join(work, "tienda").replace(/[^a-zA-Z0-9]/g, "-"), `${known}.jsonl`);
  appendFileSync(record, `${JSON.stringify({ type: "mode", sessionId: known, cwd: join(work, "tienda") })}\n`);
  await app.click("Leer la respuesta");
  await eventually("the same answer", async () => (await page())?.includes("5432"));
  // And now it has a name for the next time.
  expect((await typed(claude))?.conversation).toBe(known);
  await app.press("Escape");
});

it("one that is killed is offered in its own shell, and one that was left is not", async () => {
  const other = await newTab(app);
  await app.shows(/%/, other);
  await app.type("claude\r", other);
  await app.shows("claude de prueba", other);
  await app.type("muere\r", other);
  await eventually("it is offered", () => offered(other));
  expect((await typed(other))?.agent).toBe("claude");
  await run(app, "true", other);
  expect(await typed(other)).toBeNull();
  await app.type("claude\r", other);
  await app.shows("claude de prueba", other);
  await app.type("fin\r", other);
  await eventually("it was left", async () => (await typed(other)) === null);
  expect(await offered(other)).toBe(false);
});
