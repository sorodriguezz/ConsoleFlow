import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, newTab, panes, perform, set, sleep } from "./page";

/** The answer of an agent as a page, and what is attached to a message. */
const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-answer-")));
const shop = join(work, "tienda");
const shots = process.env.CONSOLEFLOW_LENS_PICTURES;
let app: App;
let id = "";
const LONG = `### Solución recomendada

**Guardar la talla en el pedido al crearlo.** Es la \`detalle_pedido\` del modelo:

| pedido | tipo | valor |
| --- | --- | --- |
| A | TALLA | M |
| B | TALLA | L |

- **Es genérico:** cuenta por tipo y valor.
- Cuentan solo los que reservan existencias (\`estado_pedido.reserva\`).
- <img src=x onerror="window.hacked=1"> no hace nada.

### Sus dos preguntas

1. **¿Quién consulta la talla?** El almacén. Más en [la guía](https://example.com/guia).
2. **¿Se guarda el color?** No; se guarda la etiqueta.
`;
beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  mkdirSync(join(shop, "carpeta"), { recursive: true });
  mkdirSync(join(work, "bin"));
  copyFileSync(claude, join(work, "bin/claude"));
  writeFileSync(join(work, "larga"), LONG);
  writeFileSync(join(work, "corta"), "Hecho: el puerto es el 5432 y no hay que tocar nada más.");
  writeFileSync(join(shop, "notas.txt"), "hola");
  app = await launch(undefined, { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex"), FAKE_OWN: "1" });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.includes("claude"), undefined, 15_000);
  const before = (await panes(app)).map((one) => one.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } } as any), shop);
  await app.click("Iniciar", { within: '[role="dialog"]' });
  id = await eventually("its pane", async () => (await panes(app)).find((one) => !before.includes(one.id))?.id);
  await app.shows("claude de prueba", id);
});
afterAll(closeAll);

const page = () => app.eval(() => document.querySelector(".answer .markdown")?.textContent ?? null);
const button = () => app.eval(() => { const one = document.querySelector<HTMLElement>(".answer-button"); return one && { worth: one.dataset.worth === "true" }; });
const says = async (file: string) => (await app.type(`responde ${join(work, file)}\r`, id));

it("a long answer is recommended, and opens only when it is asked for", async () => {
  await says("larga");
  await eventually("the button lit", async () => (await button())?.worth);
  await sleep(400);
  expect(await page()).toBeNull();
  await app.click("Leer la respuesta");
  await eventually("the page", async () => (await page())?.includes("Sus dos preguntas"));
  expect(await app.eval(() => {
    const box = document.querySelector(".answer .markdown")!;
    const count = (what: string) => box.querySelectorAll(what).length;
    return { h3: count("h3"), rows: count(".answer-table tr"), items: count("li"), code: count("code"), img: count("img"), bad: (window as any).hacked ?? null, raw: box.textContent!.includes("**") };
  })).toEqual({ h3: 2, rows: 3, items: 5, code: 2, img: 0, bad: null, raw: false });
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    for (const [width, height, size] of [[1280, 820, "ancha"], [560, 640, "estrecha"]] as const) {
      await app.resize(width, height);
      await eventually("the new size", () => app.eval((width) => Math.abs(innerWidth - width) < 3, width));
      expect(await app.eval(() => { const box = document.querySelector(".answer-page")!; return box.scrollWidth <= box.clientWidth; })).toBe(true);
      if (shots) (await sleep(350), await app.snapshot(join(shots, `lector-${theme}-${size}.png`)));
    }
  }
  await app.resize(1280, 820);
});

it("goes with Escape, and the terminal is as it was", async () => {
  await app.press("Escape");
  await eventually("the terminal", async () => (await page()) === null);
  await app.shows("Sus dos preguntas", id);
  await perform(app, "reader.toggle");
  await eventually("the page again", async () => (await page()) !== null);
  // Typing is seen where it goes.
  await app.type("h", id);
  await eventually("the terminal again", async () => (await page()) === null);
  await app.type("\x7f", id);
});

it("a short one is not recommended, and the one before is still there", async () => {
  await says("corta");
  await eventually("the button", async () => { const one = await button(); return one && !one.worth; });
  await sleep(1200);
  await app.click("Leer la respuesta");
  await eventually("the short one", async () => (await page())?.includes("5432"));
  await app.click("Respuesta anterior");
  await eventually("the long one", async () => (await page())?.includes("Solución recomendada"));
  await app.press("Escape");
});

it("opens by itself only if that was chosen, and off there is nothing", async () => {
  await set(app, "reader", "auto");
  await says("corta");
  await sleep(1500);
  expect(await page()).toBeNull();
  await says("larga");
  await eventually("by itself", async () => (await page())?.includes("Solución recomendada"));
  await app.press("Escape");
  await set(app, "reader", "off");
  await eventually("nothing", async () => (await button()) === null);
  await set(app, "reader", "ask");
});

/** In the message, whatever the width cuts it at. */
const typed = (what: RegExp) => eventually(String(what), async () => what.test((await app.screen(id)).replace(/\s/g, "")));

it("a file, a picture or a folder is attached from its button, and never sent", async () => {
  await app.click("Adjuntar al mensaje");
  await app.until("what can be", () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((one) => one.textContent).join("|") === "Imágenes…|Archivos…|Carpeta…");
  if (shots) (await sleep(1500), await app.snapshot(join(shots, "adjuntar.png")));
  await app.choose(join(shop, "notas.txt"));
  await app.click("Archivos…", { within: '[role="menu"]' });
  // What is in a folder of the system that comes and goes is copied to one that stays.
  await typed(/\/notas(-\w+)?\.txt/);
  await app.until("it under the message", () => document.querySelector(".given")?.textContent?.includes("notas.txt"));
  await app.choose(join(shop, "carpeta"));
  await app.click("Adjuntar al mensaje");
  await app.click("Carpeta…", { within: '[role="menu"]' });
  await typed(/tienda\/carpeta/);
  // A shell has no message to attach to.
  await newTab(app);
  await app.until("no button", () => !document.querySelector('[aria-label="Adjuntar al mensaje"]'));
});

it("typed in a shell and with the whole screen for it, as the real one, each one is read in its own", async () => {
  const both = [await newTab(app), await newTab(app)];
  for (const [at, one] of both.entries()) {
    await app.shows(/%/, one);
    await app.type(`FAKE_FULL=1 ${join(work, "bin/claude")}\r`, one);
    await app.shows("claude de prueba", one);
    await app.type(`responde ${join(work, at ? "corta" : "larga")}\r`, one);
    await app.shows(at ? "5432" : "se guarda la etiqueta", one);
  }
  for (const [at, one] of both.entries()) {
    await app.eval((id) => { const { tabs } = window.__cf.workspace.getState(); window.__cf.workspace.setState({ active: tabs.find((tab: any) => tab.focused === id).id }); }, one);
    const mine = `[data-pane="${one}"]`;
    await app.until("its button", (mine) => document.querySelector(`${mine} .answer-button`) !== null, mine, 15_000);
    await app.click("Leer la respuesta", { within: mine });
    await app.until("its answer", ({ mine, text }) => document.querySelector(`${mine} .answer .markdown`)?.textContent?.includes(text), { mine, text: at ? "5432" : "Solución recomendada" });
    await app.click("Terminal", { within: `${mine} .answer` });
  }
});
