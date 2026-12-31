import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, perform, run, set, sleep } from "./page";

/** Flow Replay and Compare: steps that were read, that stop, that ask before publishing, and that are compared by the same. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-replay-")));
const root = join(work, "api");
const shots = process.env.CONSOLEFLOW_LENS_PICTURES;
const KEY = `sk-ant-api03-${"qW8eR7tY6u".repeat(12)}`;
let app: App;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", ...args], { cwd: root, encoding: "utf8" });
const project = () => app.eval(() => { const s = window.__cf.workspace.getState(); return s.projects.find((one: { name: string }) => one.name === "api").id as string; });
const recipe = async (name: string, commands: string[], checks: { at: number; kind: string; value: string }[] = []) => {
  const projectId = await project();
  const steps = commands.map((command, at) => ({ id: `${name}-${at}`, command, asks: false }));
  await app.eval((made) => { const s = window.__cf.settings.getState(); s.set("recipes", [...s.settings.recipes.filter((one: { id: string }) => one.id !== made.id), made]); }, { id: name, projectId, name, steps, checks: checks.map((one, at) => ({ id: `${name}-c${at}`, step: steps[one.at].id, kind: one.kind, value: one.value })) } as any);
};
const show = async (name: string) => {
  // It is of the project in front, and what ran before may have left another one.
  await app.eval((args) => window.__cf.workspace.setState({ dialog: { type: "recipes", project: args.project, id: args.name } } as any), { project: await project(), name });
  await app.until("it", () => document.querySelector(".flow-replay .replay-steps"));
};
const shut = async () => (await app.press("Escape"), await app.until("it to go", () => !document.querySelector(".flow-replay")));
const runs = () => app.eval(() => [...document.querySelectorAll(".replay-runs li")].map((one) => one.textContent ?? ""));

beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  mkdirSync(root);
  git("init", "-q");
  writeFileSync(join(root, "a.txt"), "a");
  git("add", ".");
  git("commit", "-qm", "uno");
  app = await launch();
  await app.shows(/%/);
  await set(app, "historyDefault", true);
  await app.eval((cwd) => window.__cf.openTab({ cwd }), root);
  await app.shows(/api/);
});
afterAll(closeAll);

it("is made of what was already done, chosen in the timeline, and edited", async () => {
  const id = await front(app);
  await run(app, "echo compila", id);
  await run(app, "echo prueba web", id);
  await perform(app, "flow.timeline");
  await app.until("the line", () => document.querySelectorAll(".time-line li").length >= 2);
  await app.click("Elegir para una receta");
  await app.eval(() => { for (const one of document.querySelectorAll<HTMLElement>(".time-line li button")) if (/echo (compila|prueba)/.test(one.textContent ?? "")) one.click(); });
  await app.click("Crear receta (2)");
  await app.until("its steps", () => [...document.querySelectorAll<HTMLInputElement>(".replay-steps input.mono")].map((one) => one.value).join("|") === "echo compila|echo prueba web");
  await app.fill(".flow-replay .field input", "Probar");
  await app.fill('[aria-label="Comando del paso 2"]', "echo prueba {{destino=web}}");
  await app.click("Añadir criterio");
  await app.click("Guardar receta");
  await app.until("what will run", () => [...document.querySelectorAll(".replay-steps.view code")].map((one) => one.textContent).join("|") === "echo compila|echo prueba web");
  await app.fill(".replay-values input", "móvil");
  await app.until("the preview follows", () => document.querySelector(".replay-steps.view li:last-child code")?.textContent === "echo prueba móvil");
  expect(await runs()).toEqual([]);
  await shut();
});

it("runs in order where it is seen, and stops at the first error", async () => {
  await recipe("falla", ["touch uno.txt", "false", "touch tres.txt"]);
  await show("falla");
  await sleep(500);
  expect(existsSync(join(root, "uno.txt"))).toBe(false);
  await app.click("Ejecutar 3 comandos");
  await eventually("it stopped", async () => (await runs())[0]?.includes("Se detuvo por un error en el paso 2"), 20_000);
  expect(existsSync(join(root, "uno.txt"))).toBe(true);
  expect(existsSync(join(root, "tres.txt"))).toBe(false);
  await shut();
});

it("asks before publishing, each time, and a no goes no further", async () => {
  const remote = join(work, "remoto.git");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  git("remote", "add", "origin", remote);
  const branch = git("branch", "--show-current").trim();
  const there = () => execFileSync("git", ["--git-dir", remote, "branch"], { encoding: "utf8" }).trim();
  await recipe("publica", ["echo antes", `git push -q origin {{rama=${branch}}}`, "touch despues.txt"]);
  await show("publica");
  await app.click("Ejecutar 3 comandos");
  await app.until("it asks", () => document.querySelector(".replay-ask code")?.textContent?.startsWith("git push"), undefined, 20_000);
  if (shots) await app.snapshot(join(shots, "replay-permiso.png"));
  await sleep(600);
  expect(there()).toBe("");
  await app.click("No, detener aquí");
  await eventually("no permission", async () => (await runs())[0]?.includes("Sin permiso para el paso 2"));
  expect(there()).toBe("");
  await app.click("Ejecutar 3 comandos");
  await app.until("it asks again", () => document.querySelector(".replay-ask code"), undefined, 20_000);
  await app.click("Permitir este paso");
  await eventually("all of it", async () => (await runs())[0]?.includes("Completa"), 20_000);
  expect(there()).toContain(branch);
  expect(existsSync(join(root, "despues.txt"))).toBe(true);
  await shut();
});

it("two runs are compared by what was asked of both, and not if the recipe changed", async () => {
  await set(app, "recall", true);
  await recipe("compara", ["echo hola {{quien=ana}}"], [{ at: 0, kind: "has", value: "hola ana" }, { at: 0, kind: "exit", value: "0" }]);
  await show("compara");
  await app.click("Ejecutar 1 comando");
  await eventually("one", async () => (await runs()).length === 1, 20_000);
  await app.fill(".replay-values input", "eva");
  await app.click("Ejecutar 1 comando");
  await eventually("two", async () => (await runs()).length === 2, 20_000);
  await app.eval(() => { for (const one of document.querySelectorAll<HTMLElement>(".replay-runs input")) one.click(); });
  await app.until("the comparison", () => document.querySelector(".replay-compare")?.textContent?.includes("A cumple 2 de 2 criterios y B cumple 1."));
  const said = await app.eval(() => document.querySelector(".replay-compare")!.textContent!);
  for (const one of ["ana", "eva", "salida distinta", "no se cumple"]) expect(said).toContain(one);
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    for (const [width, height, size] of [[1280, 820, "ancha"], [560, 640, "estrecha"]] as const) {
      await app.resize(width, height);
      await eventually("the new size", () => app.eval((width) => Math.abs(innerWidth - width) < 3, width));
      expect(await app.eval(() => { const box = document.querySelector(".flow-replay")!.getBoundingClientRect(); return [...document.querySelectorAll(".flow-replay *")].filter((one) => !one.closest(".replay-table") && one.getClientRects().length > 0 && one.getBoundingClientRect().right > box.right).map((one) => `${one.tagName}.${one.className}`); })).toEqual([]);
      if (shots) {
        await app.eval(() => document.querySelector(".replay-compare")!.scrollIntoView({ block: "end" }));
        await sleep(350);
        await app.snapshot(join(shots, `replay-${theme}-${size}.png`));
      }
    }
  }
  await app.resize(1280, 820);
  await shut();
  // It was kept, and is still there with the recipe changed: nothing is concluded then.
  await recipe("compara", ["echo hola {{quien=ana}}"], [{ at: 0, kind: "exit", value: "0" }]);
  await show("compara");
  await app.click("Ejecutar 1 comando");
  await eventually("three", async () => (await runs()).length === 3, 20_000);
  await app.eval(() => { for (const one of [...document.querySelectorAll<HTMLElement>(".replay-runs input")].slice(0, 2)) one.click(); });
  await app.until("it says so", () => document.querySelector(".replay-compare [role=alert]")?.textContent?.includes("La receta cambió"));
  await shut();
});

it("keeps only what the history may, and never a key", async () => {
  await recipe("clave", [`echo ${KEY}`]);
  await show("clave");
  await app.click("Ejecutar 1 comando");
  await eventually("it ran", async () => (await runs())[0]?.includes("Completa"), 20_000);
  await shut();
  const of = async (recipe: string) => (await app.eval((args) => (window as any).__TAURI_INTERNALS__.invoke("runs", { ...args, keepDays: 0 }), { projectId: await project(), recipe })) as { outputs: string[] | null }[];
  const found = await of("clave");
  expect(found).toHaveLength(1);
  // The recipe itself is of whoever wrote it; the run has it hidden.
  expect(JSON.stringify(found)).not.toContain(KEY);
  await set(app, "historyDefault", false);
  await recipe("callada", ["echo nada-de-esto"]);
  await show("callada");
  await app.click("Ejecutar 1 comando");
  await eventually("it ran", async () => (await runs())[0]?.includes("Completa"), 20_000);
  expect(await of("callada")).toEqual([]);
  await shut();
});
