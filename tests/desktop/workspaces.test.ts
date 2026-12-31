import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, panes, perform, set, sleep } from "./page";

/** Flow Workspaces: a project as a file. What it would run is read first, and only what was allowed runs. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-space-")));
const root = join(work, "api");
const shots = process.env.CONSOLEFLOW_LENS_PICTURES;
let app: App;
const file = (name: string, body: unknown) => {
  const path = join(work, name);
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body));
  return path;
};
const dialog = () => app.eval(() => document.querySelector(".flow-space") !== null);
const take = async (path: string) => {
  await app.choose(path);
  await perform(app, "flow.workspaceImport");
};

beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  for (const name of [".git", "web"]) mkdirSync(join(root, name), { recursive: true });
  app = await launch();
  await app.shows(/%/);
  await app.eval((cwd) => window.__cf.openTab({ cwd }), root);
  await app.shows(/api/);
});
afterAll(closeAll);

const shared = {
  version: 1,
  name: "API",
  tabs: [
    { title: "Desarrollo", layout: { split: "row", ratio: 0.6, first: { terminal: "servidor" }, second: { terminal: "web" } } },
    { layout: { terminal: "aparte" } },
  ],
  terminals: {
    servidor: { title: "Servidor", folder: ".", command: "pwd > servidor.txt && echo servidor-listo" },
    web: { folder: "web", command: "pwd > web.txt" },
    aparte: { folder: ".", command: "touch con-secreto.txt", secrets: ["CLAVE_QUE_NO_ESTA"] },
  },
  monitors: [{ name: "Listo", trigger: "text", match: "servidor-listo", pin: true }],
  pins: [{ name: "Docs", value: "localhost:3000/docs" }],
};

it("is shown whole before anything opens, and can be opened without running", async () => {
  const before = (await panes(app)).length;
  await take(file("consoleflow.json", shared));
  await app.until("the commands", () => document.querySelectorAll(".flow-space .space-tab code").length === 3);
  expect(await app.eval(() => [...document.querySelectorAll(".flow-space .space-tab code")].map((one) => one.textContent))).toEqual([
    "pwd > servidor.txt && echo servidor-listo", "pwd > web.txt", "cf-run --secret CLAVE_QUE_NO_ESTA -- touch con-secreto.txt",
  ]);
  await app.until("what is missing", () => document.querySelector(".space-tab .flow-problem")?.textContent?.includes("CLAVE_QUE_NO_ESTA"));
  await sleep(400);
  expect((await panes(app)).length).toBe(before);
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    for (const [width, height, size] of [[1280, 820, "ancha"], [560, 640, "estrecha"]] as const) {
      await app.resize(width, height);
      await eventually("the new size", () => app.eval((width) => Math.abs(innerWidth - width) < 3, width));
      expect(await app.eval(() => { const box = document.querySelector(".flow-space")!.getBoundingClientRect(); return [...document.querySelectorAll(".flow-space *")].filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().right > box.right).map((one) => `${one.tagName}.${one.className}`); })).toEqual([]);
      if (shots) (await sleep(350), await app.snapshot(join(shots, `espacio-${theme}-${size}.png`)));
    }
  }
  await app.resize(1280, 820);
  await app.click("Abrir sin ejecutar");
  await eventually("its terminals", async () => (await panes(app)).length === before + 3);
  await sleep(1500);
  expect(existsSync(join(root, "servidor.txt")) || existsSync(join(root, "web", "web.txt"))).toBe(false);
  const tab = await app.eval(() => window.__cf.workspace.getState().tabs.find((one: { title: string }) => one.title === "Desarrollo").root as { dir: string; ratio: number });
  expect(tab).toMatchObject({ dir: "row", ratio: 0.6 });
});

it("runs only what was left chosen, each in its folder, and brings its monitors", async () => {
  const before = (await panes(app)).length;
  await take(join(work, "consoleflow.json"));
  await app.until("the box of web", () => { const box = document.querySelector<HTMLInputElement>('[aria-label="Ejecutar en web"]'); box?.click(); return box !== null; });
  await app.click("Abrir y ejecutar 1 comando");
  await eventually("its terminals", async () => (await panes(app)).length === before + 3);
  await eventually("what it wrote", async () => existsSync(join(root, "servidor.txt")) && readFileSync(join(root, "servidor.txt"), "utf8").trim() === root, 15_000);
  await sleep(1500);
  expect(existsSync(join(root, "web", "web.txt"))).toBe(false);
  expect(existsSync(join(root, "con-secreto.txt"))).toBe(false);
  const rules = await app.eval(() => Object.values(window.__cf.settings.getState().settings.projectFlows) as { watches: { name: string }[]; pins: { name: string }[] }[]);
  // Twice opened, once there.
  expect(rules.map((one) => [one.watches.map((rule) => rule.name), one.pins.map((pin) => pin.name)])).toEqual([[["Listo"], ["Docs"]]]);
});

it("one that would go out of the project, or hides something, is refused", async () => {
  const before = (await panes(app)).length;
  const bad = (change: object) => ({ ...shared, tabs: [{ layout: { terminal: "a" } }], terminals: { a: { folder: ".", command: "ls", ...change } } });
  for (const [name, body, says] of [
    ["fuera.json", bad({ folder: "../otro" }), "dentro del proyecto"],
    ["oculto.json", bad({ command: "ls\nrm -rf x" }), "no se ven"],
    ["roto.json", "{", "JSON"],
  ] as const) {
    await take(file(name, body));
    await eventually(`it says ${says}`, async () => (await app.text()).includes(says));
    expect(await dialog()).toBe(false);
  }
  expect((await panes(app)).length).toBe(before);
});

it("goes to a file that opens again, and a key does not go in it", async () => {
  await perform(app, "flow.workspaceExport");
  await app.until("its terminals", () => document.querySelectorAll(".flow-space .field input.mono").length >= 7);
  const out = join(work, "salida.json");
  await app.fill(".flow-space .field input.mono", `export K=sk-ant-api03-${"aB3dE5fG7h".repeat(12)}`);
  await app.choose(out);
  await app.click("Guardar consoleflow.json…");
  await app.until("it is refused", () => document.querySelector(".flow-space .flow-problem")?.textContent?.includes("parece una clave"));
  expect(existsSync(out)).toBe(false);
  await app.fill(".flow-space .field input.mono", "cf-run --secret API_KEY -- pnpm dev");
  await app.click("Guardar consoleflow.json…");
  const text = await eventually("the file", async () => existsSync(out) && readFileSync(out, "utf8"));
  const made = JSON.parse(text);
  expect(made.terminals["terminal-1"]).toEqual({ folder: ".", command: "pnpm dev", secrets: ["API_KEY"] });
  expect(Object.values(made.terminals)).toContainEqual({ folder: "web" });
  expect(made.monitors).toHaveLength(1);
  expect(text).not.toContain(work);
  await take(out);
  await eventually("it opens again", dialog);
  await app.press("Escape");
});
