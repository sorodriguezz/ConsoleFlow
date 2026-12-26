import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, panes, perform, run, set, sleep } from "./page";

const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const quiet = fileURLToPath(new URL("../services/quiet-agent.mjs", import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-usage-")));
const SECRET = "texto-de-una-conversacion";
let app: App;

const project = (name: string) => {
  const path = join(work, name);
  mkdirSync(join(path, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", path]);
  return path;
};
const start = async (folder: string) => {
  const before = (await panes(app)).map((pane) => pane.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), folder);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const id = await eventually("the agent's pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  await app.shows("claude de prueba", id);
  return id;
};
const plans = () => app.eval(() => window.__cf.settings.getState().settings.plans as { id: string; plan: string; problem: string | null; limits: { kind: string; used: number }[] }[]);
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));
const rows = () => app.eval(() => [...document.querySelectorAll(".sidebar .session.agent")].map((one) => one.textContent ?? ""));

beforeAll(async () => {
  // Records of a made-up afternoon, away from the ones of whoever is at the machine.
  const logs = join(work, "claude", "projects", "p");
  mkdirSync(logs, { recursive: true });
  const at = (minutes: number) => new Date(Date.now() - 7_200_000 + minutes * 60_000).toISOString();
  const answer = (id: string, minutes: number) => ({ type: "assistant", timestamp: at(minutes), message: { id, model: "claude-opus-5-6", content: SECRET, usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } } });
  writeFileSync(join(logs, "a.jsonl"), `${[{ type: "user", timestamp: at(0), message: { content: SECRET } }, answer("m1", 1), answer("m1", 1), answer("m2", 3)].map((one) => JSON.stringify(one)).join("\n")}\n`);
  app = await launch(undefined, { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex") });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  // They are looked for again, and until they are found there is no usage to show.
  await app.until("the agents", () => window.__cf.workspace.getState().clis?.some((cli: { id: string; path: string | null }) => cli.id === "claude" && cli.path?.endsWith("claude.mjs")), undefined, 15_000);
});
afterAll(closeAll);

describe("the subscriptions", () => {
  it("nobody is asked by opening the app", async () => expect(await plans()).toEqual([]));

  it("with Local only, nor by opening the window", async () => {
    await set(app, "localOnly", true);
    await perform(app, "usage.show");
    await app.until("the reason", () => document.querySelector(".modal.usage")?.textContent?.includes("Solo local"));
    await sleep(400);
    expect(await plans()).toEqual([]);
    await shut();
    await set(app, "localOnly", false);
  });

  it("say what each program says, and stay in sight", async () => {
    await perform(app, "usage.show");
    await app.until("the limits", () => document.querySelectorAll(".modal.usage .limit").length === 3, undefined, 12_000);
    const said = await plans();
    expect(said.find((one) => one.id === "claude")).toMatchObject({ plan: "max", problem: null, limits: [{ used: 42 }, { used: 68 }, { used: 12 }] });
    await shut();
    // The fullest window is the one that matters.
    expect(await app.eval(() => document.querySelector(".plan-ring")?.getAttribute("aria-label"))).toMatch(/^Claude Code, Semana: 68 %/);
    // Its mark says whose it is; pointing at it shows the rest.
    expect(await app.eval(() => document.querySelector(".plan-ring svg.mark") !== null)).toBe(true);
    const point = (type: string) => app.eval((type) => { document.querySelector(".plan-ring")!.dispatchEvent(new PointerEvent(type, { bubbles: true, relatedTarget: document.body })); }, type);
    await point("pointerover");
    await app.until("all its limits", () => document.querySelectorAll(".plan-peek .limit").length === 3);
    expect(await app.eval(() => document.querySelector(".plan-peek h4")?.textContent)).toContain("Claude Code");
    expect(await app.eval(() => { const box = document.querySelector(".plan-peek")!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth; })).toBe(true);
    await point("pointerout");
    await app.until("it goes", () => document.querySelector(".plan-peek") === null);
  });
});

describe("the activity", () => {
  it("is read only when it is asked for, counts each answer once, and keeps no text", async () => {
    const known = () => app.eval(() => window.__cf.ipc.usageRows(false, () => {}) as Promise<{ agent: string; input: number; output: number; prompts: number }[]>);
    expect(await known()).toEqual([]);
    await perform(app, "usage.show");
    await app.click("Leer los registros");
    await app.until("the tiles", () => document.querySelector(".tiles") !== null, undefined, 12_000);
    const sum = (await known()).reduce((all, one) => ({ input: all.input + one.input, output: all.output + one.output, prompts: all.prompts + one.prompts }), { input: 0, output: 0, prompts: 0 });
    expect(sum).toEqual({ input: 2000, output: 100, prompts: 1 });
    expect(readFileSync(join(app.profile, "consoleflow.db")).includes(SECRET)).toBe(false);
  });

  it("can be deleted, and is not read again by itself", async () => {
    await app.click("Borrar actividad…");
    await app.click("Borrar actividad", { within: '[role="alertdialog"], [role="dialog"]' });
    await eventually("it gone", async () => (await app.eval(() => window.__cf.ipc.usageRows(false, () => {}))).length === 0);
    expect(await app.eval(() => window.__cf.settings.getState().settings.usageLogs)).toBe(false);
    await shut();
    expect(readFileSync(join(work, "claude", "projects", "p", "a.jsonl"), "utf8")).toContain(SECRET);
  });
});

describe("agents at work", () => {
  let [shop, blog] = ["", ""];
  it("each one says what it is doing, and what it asks for", async () => {
    shop = await start(project("tienda"));
    await app.type("usa src/pago.ts\r", shop);
    blog = await start(project("blog"));
    await app.type("permiso cargo test\r", blog);
    await eventually("both", async () => (await rows()).some((row) => row.includes("Lee src/pago.ts")) && (await rows()).some((row) => row.includes("Pide: cargo test")));
  });

  it("the list can show only the ones that wait, or the ones that work", async () => {
    await app.click(/^Esperan 1/, { within: ".sidebar" });
    await eventually("one", async () => (await rows()).length === 1 && (await rows())[0].includes("cargo test"));
    await app.click(/^Trabajan 1/, { within: ".sidebar" });
    await eventually("the other", async () => (await rows()).length === 1 && (await rows())[0].includes("src/pago.ts"));
    await app.click("Todos", { within: ".sidebar" });
    await app.type("2\r", blog);
  });

  it("what a turn changed is told apart from the rest", async () => {
    await app.type("edita src/rutas.ts\r", blog);
    await perform(app, "changes.show");
    await app.until("the turn", () => /edita src\/rutas\.ts.*1 archivo.*\+3.*1/.test(document.querySelector(".turns")?.textContent ?? ""), undefined, 10_000);
  });

  it("one that was typed by hand is recognised too", async () => {
    await perform(app, "tab.new");
    await app.shows(/%/);
    writeFileSync(join(work, "claude-falso"), "");
    await run(app, `claude() { sleep 3; }`);
    await app.type("claude --resume\r");
    const id = await front(app);
    await app.until("its mark", () => [...document.querySelectorAll(".sidebar .session.agent .name")].some((one) => one.textContent === "claude --resume"));
    await app.type("\u0003", id);
  });

  // Codex turns its title and Antigravity a line of its screen: neither of them tells the app anything.
  it.each(["codex", "agy"])("%s is seen working, though it says nothing", async (name) => {
    const program = join(work, name);
    copyFileSync(quiet, program);
    await perform(app, "tab.new");
    await app.shows(/%/);
    const id = await front(app);
    const row = () => app.eval((name) => [...document.querySelectorAll(".sidebar .session.agent")].map((one) => ({ text: one.textContent ?? "", working: !!one.querySelector(".who.working") })).find((one) => one.text.includes(name)) ?? null, name);
    const tab = () => app.eval(() => !!document.querySelector('[role="tab"][aria-selected="true"] .who.working'));
    await app.type(`${program}\r`, id);
    await app.shows("agente callado", id);
    await eventually("its row", async () => (await row()) !== null);
    // Neither what is typed nor a list that looks like a spinner is work.
    await app.type("lista\r", id);
    await app.shows("enter to confirm", id);
    await sleep(900);
    expect(await row()).toMatchObject({ working: false });
    await app.type("hola\r", id);
    await eventually("at work", async () => (await row())?.working && (await row())?.text.includes("Trabajando") && (await tab()));
    await app.type("basta\r", id);
    await app.shows("¡Hola!", id);
    await eventually("at rest", async () => !(await row())?.working && !(await tab()));
    expect((await row())?.text).not.toMatch(/[\u2801-\u28ff]/u);
    await app.type("fin\r", id);
    await eventually("gone", async () => (await row()) === null);
  });
});
