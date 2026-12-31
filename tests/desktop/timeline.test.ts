import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, notices, panes, perform, run, set, sleep } from "./page";

/** Flow Time Machine: what happened in a project, with what each thing left, and only where it may be kept. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-time-")));
const shots = process.env.CONSOLEFLOW_LENS_PICTURES;
const KEY = `sk-ant-api03-${"qW8eR7tY6u".repeat(12)}`;
const profile = newProfile();
let app: App;
const onDisk = () => readdirSync(profile).filter((name) => name.startsWith("consoleflow.db")).map((name) => readFileSync(join(profile, name), "latin1")).join("\n");
const line = () => app.eval(() => [...document.querySelectorAll(".time-line li code")].map((one) => one.textContent));
const evidence = () => app.eval(() => document.querySelector(".time-body")?.textContent ?? null);
const open = async () => {
  await perform(app, "flow.timeline");
  await app.until("the line", () => document.querySelector(".flow-time .time-line :is(ol, .lens-empty)"));
};
const shut = async () => {
  await app.press("Escape");
  await app.until("it to go", () => !document.querySelector(".flow-time"));
};

beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  for (const name of ["uno", "dos"]) mkdirSync(join(work, name, ".git"), { recursive: true });
  const agent = join(work, "agente");
  writeFileSync(agent, `#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\n[ -t 0 ] || exit 1\nprintf '\\033[?2004h'; echo "listo"; while read -r line; do echo "dijo $line"; done\n`);
  chmodSync(agent, 0o755);
  app = await launch(profile);
  await app.shows(/%/);
  await set(app, "agentPaths", { claude: agent, codex: "/nada", agy: "/nada" });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.join() === "claude", undefined, 15_000);
  await app.eval((cwd) => window.__cf.openTab({ cwd }), join(work, "uno"));
  await app.shows(/uno/);
});
afterAll(closeAll);

it("without permission it keeps nothing, and says so", async () => {
  await run(app, "echo antes-del-permiso");
  await open();
  expect(await app.text()).toContain("El historial está desactivado en este proyecto");
  expect(await line()).toEqual([]);
  await shut();
  await set(app, "historyDefault", true);
});

it("each command is there with its result and what it printed, without keys and without what is left out", async () => {
  await set(app, "historyExclude", ["echo privado"]);
  await run(app, "echo hola-mundo");
  await run(app, `echo ${KEY}`);
  await run(app, "echo privado-1");
  await run(app, " echo con-espacio");
  await run(app, "ls /no-existe-esto");
  await open();
  await eventually("the three", async () => (await line()).length === 3);
  expect(await line()).toEqual(["ls /no-existe-esto", "echo [•••]", "echo hola-mundo"]);
  await eventually("its evidence", async () => (await evidence())?.includes("No such file"));
  await app.click(/echo hola-mundo/, { within: ".time-line" });
  await eventually("the other", async () => (await evidence()) === "hola-mundo");
  await app.click(/•••/, { within: ".time-line" });
  await eventually("the hidden", async () => (await evidence()) === "[•••]");
  await app.click("Fallos");
  await eventually("only what failed", async () => (await line()).join() === "ls /no-existe-esto");
  await app.click("Todo");
  await app.fill(".flow-time input", "MUNDO");
  await eventually("what is looked for", async () => (await line()).join() === "echo hola-mundo");
  await app.click("Ver en la terminal");
  await app.until("it to go", () => !document.querySelector(".flow-time"));
  await sleep(300);
  expect(onDisk()).not.toContain(KEY.slice(0, 40));
  expect(onDisk()).not.toContain("privado-1");
});

it("a handoff is there with what was prepared, without what is not to be kept", async () => {
  const from = await front(app);
  await app.eval((cwd) => window.__cf.openTab({ cwd }), join(work, "uno"));
  await perform(app, "agent.launch");
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const agent = await eventually("the agent", async () => (await panes(app)).find((pane) => pane.agent === "claude"));
  await app.shows("listo", agent.id);
  const hand = async (goal: string, source: object) => {
    await app.eval(({ from, source }) => window.__cf.workspace.setState({ dialog: { type: "handoff", pane: from, source } }), { from, source });
    await app.fill(".handoff-detail > .field input", goal);
    await app.click("Preparar mensaje");
    await app.shows(goal, agent.id);
  };
  await hand("Revisar el saludo", { id: "a", kind: "output", title: "echo hola-mundo", origin: "zsh", text: "salida de hola" });
  await app.type("\r", agent.id);
  await hand("Revisar lo privado", { id: "b", kind: "output", title: "echo privado", origin: "zsh", text: "no-guardar-esto", unkept: true });
  await app.shows("no-guardar-esto", agent.id);
  await open();
  await app.click("Handoff", { within: ".flow-time .segmented" });
  await eventually("both", async () => (await line()).join() === "Revisar lo privado,Revisar el saludo");
  await eventually("what it had", async () => (await evidence())?.includes("Hubo fuentes que no se guardan"));
  expect(await evidence()).not.toContain("no-guardar-esto");
  await app.click(/el saludo/, { within: ".time-line" });
  await eventually("the first", async () => (await evidence())?.includes("salida de hola"));
  await shut();
});

it("another project has its own, and looking runs nothing", async () => {
  await app.eval((cwd) => window.__cf.openTab({ cwd }), join(work, "dos"));
  await app.shows(/dos/);
  const before = (await notices(app)).length;
  await open();
  expect(await line()).toEqual([]);
  await shut();
  expect((await notices(app)).length).toBe(before);
});

it("goes to a file, fits, and comes back the next day", async () => {
  await app.eval((cwd) => window.__cf.openTab({ cwd }), join(work, "uno"));
  await app.shows(/uno/);
  await open();
  await eventually("all of them", async () => (await line()).length === 5);
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    for (const [width, height, size] of [[1280, 820, "ancha"], [560, 640, "estrecha"]] as const) {
      await app.resize(width, height);
      await eventually("the new size", () => app.eval((width) => Math.abs(innerWidth - width) < 3, width));
      expect(await app.eval(() => {
        const box = document.querySelector(".flow-time")!.getBoundingClientRect();
        return [...document.querySelectorAll(".flow-time .lens-bar > *, .time-grid > *, .flow-time footer > *")].filter((one) => { const at = one.getBoundingClientRect(); return at.left < box.left - 1 || at.right > box.right + 1 || at.bottom > box.bottom + 1; }).map((one) => one.className);
      })).toEqual([]);
      if (shots) (await sleep(350), await app.snapshot(join(shots, `tiempo-${theme}-${size}.png`)));
    }
  }
  await app.resize(1280, 820);
  const file = join(work, "salida.md");
  await app.choose(file);
  await app.click("Exportar a Markdown…");
  const text = await eventually("the file", async () => { try { return readFileSync(file, "utf8"); } catch { return null; } });
  expect(text).toMatch(/^# uno · Flow Time Machine\n/);
  expect(text.indexOf("echo hola-mundo")).toBeLessThan(text.indexOf("ls /no-existe-esto"));
  expect(text).toContain("Handoff: Revisar el saludo");
  expect(text).not.toContain(KEY.slice(0, 40));
  await app.quit();
  app = await launch(profile);
  await app.until("its terminals", () => window.__cf.workspace.getState().ready);
  await app.eval((cwd) => window.__cf.openTab({ cwd }), join(work, "uno"));
  await open();
  await eventually("all of them", async () => (await line()).length === 5);
  await shut();
});

it("not keeping what terminals show takes away what commands printed, and deleting the history, all", async () => {
  await set(app, "recall", false);
  await open();
  await app.click(/echo hola-mundo/, { within: ".time-line" });
  await app.until("it is not kept", () => document.querySelector(".time-evidence .flow-empty")?.textContent?.startsWith("No se guardó"));
  await shut();
  await app.eval(async () => { const s = window.__cf.workspace.getState(); await window.__cf.ipc.historyClear(s.panes[s.tabs.find((tab: { id: string }) => tab.id === s.active).focused].projectId); });
  await open();
  expect(await line()).toEqual([]);
  await shut();
});
