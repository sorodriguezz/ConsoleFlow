import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, panes, perform, run, set, sleep } from "./page";

/** The final answers of the agents, read in another way, over a terminal that never hears of it. */
const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-reader-")));
const shop = join(work, "tienda");
const SHOTS = process.env.SHOTS;
const shot = async (name: string) => {
  if (!SHOTS) return;
  const large = (on: boolean) => app.eval((on) => window.__cf.workspace.setState((s: { tabs: { root: { kind?: string } }[] }) => ({ tabs: s.tabs.map((tab) => ({ ...tab, maximized: on })) })), on);
  await large(true);
  await sleep(450);
  await app.snapshot(join(SHOTS, `reader-${name}.png`));
  await large(false);
};
let app: App;

const LONG = `# Totales del carrito

Corregí el cálculo de los totales: el descuento se aplicaba después del impuesto. **Las 48 pruebas unitarias pasan** y una de integración falló.

## Cambios realizados

- Moví el descuento a \`src/cart/total.ts\`, antes del impuesto.
- Añadí \`discountOf()\` con sus casos:
  1. sin descuento
  2. con uno fijo
- Usa <Suspense> mientras carga, y <img src=x onerror="window.hacked=1"> no hace nada.

\`\`\`ts
export function total(lines: Line[]) {
  const net = lines.reduce((sum, line) => sum + line.price * line.count, 0);
  return net - discountOf(net);
}
\`\`\`

## Validación

| Suite | Resultado | Tiempo |
| --- | --- | --- |
| unit | 48 pasaron | 1,2 s |
| e2e | 1 fallaron | 14 s |

No se encontraron errores de tipos. Si falla en tu equipo, borra la caché con \`pnpm store prune\`.

> El redondeo es el de siempre.

## Pendientes

- Queda pendiente migrar los pedidos antiguos.
- ¿Quieres que borre la tabla \`orders_old\`?

Ojo: ese borrado es irreversible.

## Conclusión

El carrito cobra bien. Más en [la guía](https://example.com/guia) y en [el módulo](src/cart/total.ts).
`;
const SHORT = "Hecho: el puerto es el **5432** y no hay que tocar nada más.";
const files = { larga: LONG, corta: SHORT, rota: "## Sin cerrar\n\n**negrita sin fin\n\n| a | b\n| --\n\n```ts\nconst a = 1;\n\nmás texto [x](\n\n- uno\n  - dos", english: "## Summary\n\nI fixed the parser. All 12 tests pass.\n\n## Pending\n\nIt has not been tested on Windows. Should I publish it?" };

beforeAll(async () => {
  mkdirSync(shop);
  // By its name, as somebody would have it.
  mkdirSync(join(work, "bin"));
  copyFileSync(claude, join(work, "bin/claude"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  writeFileSync(join(work, "enorme"), LONG.repeat(120));
  app = await launch(undefined, { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex"), FAKE_OWN: "1" });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude });
  await app.until("the agents", () => window.__cf.workspace.getState().clis?.some((cli: { id: string; path: string | null }) => cli.id === "claude" && cli.path?.endsWith("claude.mjs")), undefined, 15_000);
  await run(app, `cd "${shop}"`);
});
afterAll(closeAll);

const reader = (some: Record<string, unknown>) => app.eval((some) => window.__cf.settings.getState().set("reader", { ...window.__cf.settings.getState().settings.reader, ...some }), some);
const seen = (id: string) =>
  app.eval((id) => {
    const pane = document.querySelector(`[data-pane="${id}"]`)!;
    const one = pane.querySelector<HTMLElement>(".reader");
    return { mode: one?.dataset.mode ?? null, pill: pane.querySelector(".reader-chip[data-ready]") !== null, chip: pane.querySelector(".reader-chip")?.textContent ?? null, text: one?.querySelector<HTMLElement>(".reader-text, .reader-quick")?.textContent ?? "" };
  }, id);
const mode = (id: string, wanted: string | null) => eventually(`mode ${wanted}`, async () => (await seen(id)).mode === wanted);
/** By its name, in that terminal. */
const press = (id: string, name: string) => app.eval(({ id, name }) => {
  const button = [...document.querySelectorAll<HTMLElement>(`[data-pane="${id}"] button`)].find((one) => (one.getAttribute("aria-label") ?? one.textContent) === name);
  if (!button) throw new Error(`no button ${name}`);
  button.click();
}, { id, name });
async function agent() {
  const before = (await panes(app)).map((pane) => pane.id);
  await perform(app, "agent.launch");
  await app.click("Claude Code", { within: '[role="dialog"]' }).catch(() => {});
  await app.click(/^(Iniciar|Poner en cola)$/, { within: '[role="dialog"]' });
  const id = await eventually("its pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  await app.shows("claude de prueba", id);
  return id;
}
async function answers(id: string, name: string) {
  const turn = () => app.eval((id) => window.__cf.workspace.getState().statuses[id], id) as Promise<{ runId: string; state: string } | undefined>;
  const before = (await turn())?.runId;
  await app.type(`responde ${join(work, name)}\r`, id);
  await eventually("its end", async () => { const now = await turn(); return now?.state === "ready" && now.runId !== before; });
}
const pid = (id: string) => app.eval((id) => window.__cf.workspace.getState().statuses[id]?.conversation as string, id);
/** What it shows, letter by letter. */
const screen = (id: string) => app.eval((id) => window.__cf.terms.get(id).rowsOf(null).map((row: { text: string }) => row.text).join("\n") as string, id);
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
/** What the marks of Markdown and the addresses of its links are not read. */
const words = (text: string) => letters(text.replace(/```\w*/g, "").replace(/^\s*\d+\. /gm, "").replace(/\]\([^)]*\)/g, ""));

let one: string;
it("off, there is nothing of it and nothing is asked", async () => {
  one = await agent();
  await answers(one, "larga");
  await sleep(700);
  expect(await seen(one)).toEqual({ mode: null, pill: false, chip: null, text: "" });
});

it("turning it on starts nothing again, and leaves the terminal as it was", async () => {
  const before = [await screen(one), await pid(one)];
  await reader({ on: true });
  await eventually("its bar", async () => (await seen(one)).pill);
  expect(await seen(one)).toMatchObject({ mode: null, chip: "Leer" });
  expect([await screen(one), await pid(one)]).toEqual(before);
  await shot("original");
});

it("the enhanced one has every word, in its order, and what it says is not run", async () => {
  await press(one, "Leer la respuesta final");
  await mode(one, "smart");
  await eventually("all of it", async () => (await seen(one)).text.includes("El carrito cobra bien"));
  expect(letters((await seen(one)).text)).toBe(words(LONG));
  const shape = await app.eval((id) => {
    const box = document.querySelector(`[data-pane="${id}"] .reader-text`)!;
    return { hacked: "hacked" in window, img: box.querySelectorAll("img, script, iframe, [onerror], [style]").length, rows: box.querySelectorAll("tr").length, inner: box.querySelectorAll("li ol li").length, code: box.querySelectorAll("pre code span").length > 5, marks: [...box.querySelectorAll<HTMLElement>("[data-is]")].map((one) => [one.dataset.is, one.querySelector(".reader-key")?.textContent]) };
  }, one);
  expect(shape).toMatchObject({ hacked: false, img: 0, rows: 3, inner: 2 });
  expect(shape.marks).toEqual([["failed", "falló"], ["verified", "No se encontraron errores"], ["pending", "Queda pendiente"], ["decision", "Quieres que"], ["risk", "irreversible"]]);
  await eventually("its code in colours", () => app.eval((id) => document.querySelectorAll(`[data-pane="${id}"] .reader-text pre code span`).length > 5, one));
  expect(await app.eval((id) => new Set([...document.querySelectorAll(`[data-pane="${id}"] .reader-text pre code span`)].map((one) => getComputedStyle(one).color)).size, one)).toBeGreaterThan(1);
  await shot("mejorada");
});

it("what is being written stays in sight under it", async () => {
  const room = await app.eval((id) => {
    const pane = document.querySelector(`[data-pane="${id}"]`)!;
    return pane.querySelector(".pane-body")!.getBoundingClientRect().bottom - pane.querySelector(".reader")!.getBoundingClientRect().bottom;
  }, one);
  expect(room).toBeGreaterThan(20);
  await app.type("hola", one);
  await sleep(200);
  expect((await seen(one)).mode).toBe("smart");
  await app.type("\x7f\x7f\x7f\x7f", one);
});

it("goes and comes back as many times as wanted, and copies what was written", async () => {
  const before = await screen(one);
  for (let i = 0; i < 6; i++) {
    await press(one, "Volver a la terminal");
    await mode(one, null);
    await press(one, "Leer la respuesta final");
    await mode(one, "smart");
  }
  expect(await screen(one)).toBe(before);
  await app.eval(() => Object.assign(window, { copies: [] as string[] }) && Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void (window as unknown as { copies: string[] }).copies.push(text), readText: async () => "" } }));
  await press(one, "Más");
  await app.click("Copiar la respuesta original", { within: ".menu" });
  expect(await app.eval(() => (window as unknown as { copies: string[] }).copies.pop())).toBe(LONG);
});

it("its index goes to each part, a section can be folded and a search opens it", async () => {
  const parts = await app.eval((id) => [...document.querySelectorAll(`[data-pane="${id}"] .reader-parts button`)].map((one) => one.textContent), one);
  expect(parts).toEqual(["Totales del carrito", "Cambios realizados", "Validación", "Pendientes", "Conclusión"]);
  await press(one, "Plegar Validación");
  const hidden = () => app.eval((id) => [...document.querySelectorAll<HTMLElement>(`[data-pane="${id}"] .reader-text > [hidden]`)].length, one);
  expect(await hidden()).toBe(3);
  await press(one, "Buscar en la respuesta");
  await eventually("where to write", () => app.eval(() => document.activeElement?.closest(".reader-find") !== null));
  await app.fill(".reader-find input", "e2e");
  await eventually("found", () => app.eval(() => document.querySelector(".reader-find small")?.textContent === "1 de 1"));
  await eventually("unfolded", async () => (await hidden()) === 0);
  await press(one, "Cerrar la búsqueda");
  await eventually("closed", () => app.eval(() => document.querySelector(".reader-find") === null));
});

it("with another width, what was at the top is still there", async () => {
  const top = () => app.eval((id) => {
    const page = document.querySelector(`[data-pane="${id}"] .reader-page`)!;
    return Math.round(page.querySelector('[data-n="5"]')!.getBoundingClientRect().top - page.getBoundingClientRect().top);
  }, one);
  await app.eval((id) => {
    const page = document.querySelector(`[data-pane="${id}"] .reader-page`)!;
    page.scrollTop += page.querySelector('[data-n="5"]')!.getBoundingClientRect().top - page.getBoundingClientRect().top - 10;
  }, one);
  await sleep(100);
  for (const on of [true, false]) {
    await app.eval((on) => window.__cf.workspace.setState((s: { tabs: object[] }) => ({ tabs: s.tabs.map((tab) => ({ ...tab, maximized: on })) })), on);
    await sleep(300);
    expect(Math.abs((await top()) - 10)).toBeLessThan(3);
  }
});

it("the guided one goes through every block, one at a time and only when asked", async () => {
  await press(one, "Guiada");
  await mode(one, "focus");
  const now = () => app.eval((id) => {
    const all = [...document.querySelectorAll<HTMLElement>(`[data-pane="${id}"] .here`)];
    return { many: all.length, at: Number(all[0]?.dataset.n), of: document.querySelectorAll(`[data-pane="${id}"] [data-n]`).length, foot: document.querySelector(`[data-pane="${id}"] .reader-foot small`)?.textContent };
  }, one);
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-pane="${id}"] .reader-page`)?.focus(), one);
  await app.press("Home");
  await eventually("the first", async () => (await now()).at === 0);
  const { of } = await now();
  for (let i = 1; i < of; i++) {
    await app.press("ArrowDown");
    await eventually(`block ${i}`, async () => (await now()).at === i);
  }
  expect(await now()).toEqual({ many: 1, at: of - 1, of, foot: `${of} de ${of}` });
  await app.eval((id) => {
    const block = document.querySelector<HTMLElement>(`[data-pane="${id}"] [data-n="4"]`);
    const page = block!.closest(".reader-page")!;
    page.scrollTop += block!.getBoundingClientRect().top - page.getBoundingClientRect().top - 20;
    block?.click();
  }, one);
  await eventually("the pressed one", async () => (await now()).at === 4);
  await sleep(600);
  expect((await now()).at).toBe(4);
  // Only the page has moved, and not what is around it.
  expect(await app.eval(() => [...document.querySelectorAll(".pane, .pane-body, .reader")].map((one) => one.scrollTop).filter(Boolean))).toEqual([]);
  // With another width, what was being read is still in sight.
  const inSight = () => app.eval((id) => {
    const [here, page] = [".here", ".reader-page"].map((one) => document.querySelector(`[data-pane="${id}"] ${one}`)!.getBoundingClientRect());
    return here.top >= page.top && here.bottom <= page.bottom;
  }, one);
  const wide = (on: boolean) => app.eval((on) => window.__cf.workspace.setState((s: { tabs: object[] }) => ({ tabs: s.tabs.map((tab) => ({ ...tab, maximized: on })) })), on);
  for (const on of [true, false]) {
    await wide(on);
    await sleep(300);
    expect(await inSight()).toBe(true);
  }
  await shot("guiada");
  // Another tab, and back: it goes on where it was.
  const tab = await front(app);
  await newTab(app);
  await perform(app, "tab.previous");
  await eventually("back", async () => (await front(app)) === tab);
  await eventually("where it was", async () => (await now()).at === 4);
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-pane="${id}"] .reader-page`)?.focus(), one);
  await app.press("Escape");
  await mode(one, "smart");
});

it("the quick one is made of its sentences, says so, and goes to where each one is", async () => {
  await press(one, "Resumen");
  await mode(one, "quick");
  const found = await app.eval((id) => {
    const box = document.querySelector(`[data-pane="${id}"] .reader-quick`)!;
    return { origin: box.querySelector(".reader-origin")?.textContent, groups: [...box.querySelectorAll("section")].map((one) => one.getAttribute("aria-label")), all: [...box.querySelectorAll("li button")].map((one) => one.textContent ?? "") };
  }, one);
  expect(found.origin).toContain("sin IA");
  expect(found.groups.slice(0, 2)).toEqual(["Decisiones que te pide", "Lo que falló"]);
  for (const text of found.all) expect(words(LONG)).toContain(words(text));
  expect(found.all.join()).toContain("irreversible");
  await shot("resumen");
  await press(one, "¿Quieres que borre la tabla orders_old?");
  await mode(one, "smart");
  await press(one, "Resumen");
  await press(one, "Copiar el extracto");
  expect(await app.eval(() => (window as unknown as { copies: string[] }).copies.pop())).toMatch(/^\[Extracto de la respuesta de Claude/);
});

it("one answer in a way does not change the others, and while it works there is only the terminal", async () => {
  await answers(one, "corta");
  await eventually("the new one, as the session says", async () => { const now = await seen(one); return now.pill && now.mode === null; });
  await press(one, "Leer la respuesta final");
  await mode(one, "smart");
  expect((await seen(one)).text).toContain("5432");
  // A short one needs no index.
  expect(await app.eval((id) => document.querySelector(`[data-pane="${id}"] .reader-index`), one)).toBeNull();
  await press(one, "Respuesta anterior");
  await eventually("the one before", async () => (await seen(one)).text.includes("Totales del carrito") || (await seen(one)).mode === "quick");
  await app.type("permiso ls\r", one);
  await app.shows("¿Permitir ls?", one);
  // Nothing of it in the header either.
  expect(await seen(one)).toMatchObject({ mode: null, pill: false, chip: null });
  await app.type("1\r", one);
  await app.shows("[ls] allow (cli)", one);
  await app.type("termina\r", one);
  await sleep(900);
  expect(await seen(one)).toMatchObject({ mode: null });
});

let two: string;
it("the way of a session is only of that session, and the automatic one looks at how long it is", async () => {
  two = await agent();
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-pane="${id}"] .reader-chip`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 600, clientY: 60 })), two);
  await eventually("its menu", () => app.eval(() => document.querySelector(".menu") !== null));
  await app.click(/^Al terminar, en esta sesión/, { within: ".menu" });
  await eventually("the ways", () => app.eval(() => [...document.querySelectorAll(".menu button")].some((one) => one.textContent?.includes("Automático"))));
  await app.eval(() => [...document.querySelectorAll<HTMLElement>(".menu button")].find((one) => one.textContent?.includes("Automático"))?.click());
  await eventually("chosen", () => app.eval((id) => window.__cf.workspace.getState().panes[id].reader === "auto", two));
  await answers(two, "corta");
  await eventually("a short one", async () => (await seen(two)).pill);
  await answers(two, "enorme");
  await mode(two, "smart");
  const saved = await app.eval(({ one, two }) => { const { panes } = window.__cf.workspace.getState(); return [panes[one].reader ?? null, panes[two].reader]; }, { one, two });
  expect(saved).toEqual([null, "auto"]);
  await reader({ own: false });
  await mode(two, null);
  await reader({ own: true });
  await mode(two, "smart");
});

it("a very long one is painted without holding anything up", async () => {
  await press(two, "Volver a la terminal");
  await mode(two, null);
  const longest = await app.eval(async (id) => {
    let worst = 0;
    let last = performance.now();
    let on = true;
    const tick = () => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
      if (on) setTimeout(tick);
    };
    tick();
    const start = performance.now();
    [...document.querySelectorAll<HTMLElement>(`[data-pane="${id}"] .reader-chip`)][0]?.click();
    const blocks = () => document.querySelectorAll(`[data-pane="${id}"] .reader-text > *`).length;
    while (blocks() === 0) await new Promise((done) => setTimeout(done, 1));
    const first = performance.now() - start;
    for (let was = -1; was !== blocks(); ) {
      was = blocks();
      await new Promise((done) => setTimeout(done, 150));
    }
    on = false;
    return { first: Math.round(first), worst: Math.round(worst), blocks: blocks() };
  }, two);
  console.log(`${Math.round((LONG.length * 120) / 1024)} KB:`, longest);
  expect(longest.blocks).toBeGreaterThan(1500);
  expect(longest.worst).toBeLessThan(400);
});

it.each(["rota", "english"])("reads one that is %s", async (name) => {
  await answers(two, name);
  await eventually("it", async () => { const now = await seen(two); return now.pill || now.mode !== null; });
  if ((await seen(two)).mode === null) await press(two, "Leer la respuesta final");
  await mode(two, "smart");
  const text = letters((await seen(two)).text);
  expect(text).toBe(name === "rota" ? letters("Sin cerrar negrita sin fin a b const a 1 más texto x uno dos") : words(files.english));
  if (name === "english") expect(await app.eval((id) => [...document.querySelectorAll<HTMLElement>(`[data-pane="${id}"] [data-is]`)].map((one) => one.dataset.is), two)).toEqual(["verified", "decision"]);
});

it("if it cannot be painted, the terminal is there", async () => {
  await press(two, "Volver a la terminal");
  await app.eval(() => {
    const real = document.createTreeWalker;
    Object.assign(window, { mend: () => (document.createTreeWalker = real) });
    document.createTreeWalker = () => { throw new Error("broken on purpose"); };
  });
  await press(two, "Leer la respuesta final");
  await eventually("it is said", () => app.eval(() => [...document.querySelectorAll(".toast")].some((one) => one.textContent?.includes("No se pudo mostrar la respuesta"))));
  expect((await seen(two)).mode).toBeNull();
  await app.eval(() => (window as unknown as { mend: () => void }).mend());
  await answers(two, "corta");
  await eventually("the next one", async () => (await seen(two)).pill);
});

it("typed in a shell, it is the one that is on its screen; and when nobody can know, none", async () => {
  const shells = [await newTab(app), await newTab(app)];
  for (const id of shells) {
    await run(app, `cd "${shop}"`, id);
    await app.type(`${join(work, "bin/claude")}\r`, id);
    await app.shows("claude de prueba", id);
  }
  const [first, second] = shells;
  const works = async (id: string, name: string) => {
    // Nothing but its screen says that it works.
    await app.eval((id) => window.__cf.workspace.setState((s: { observed: Record<string, number | null> }) => ({ observed: { ...s.observed, [id]: Date.now() } })), id);
    await app.type(`responde ${join(work, name)}\r`, id);
    await sleep(500);
    await app.eval((id) => window.__cf.workspace.setState((s: { observed: Record<string, number | null> }) => ({ observed: { ...s.observed, [id]: null } })), id);
  };
  await Promise.all([works(first, "larga"), works(second, "english")]);
  await perform(app, "tab.previous");
  await eventually("in the first", async () => (await front(app)) === first);
  await eventually("its bar", async () => (await seen(first)).pill);
  await press(first, "Leer la respuesta final");
  await mode(first, "smart");
  expect((await seen(first)).text).toContain("Totales del carrito");
  await perform(app, "tab.next");
  await eventually("in the second", async () => (await front(app)) === second);
  await eventually("its bar", async () => (await seen(second)).pill);
  await press(second, "Leer la respuesta final");
  await mode(second, "smart");
  expect((await seen(second)).text).toContain("I fixed the parser");
  // Turned on once they had finished, it finds them too; and so does whoever asks for a way with it on.
  await reader({ on: false });
  await eventually("nothing", async () => !(await seen(second)).pill && !(await seen(second)).mode);
  await reader({ on: true });
  await eventually("its bar, late", async () => (await seen(second)).pill);
  await reader({ on: false });
  await reader({ on: true, mode: "smart" });
  await mode(second, "smart");
  expect((await seen(second)).text).toContain("I fixed the parser");
  await reader({ mode: "original" });
});

it("in any terminal, what is selected can be read", async () => {
  const id = await newTab(app);
  await run(app, `cat "${join(work, "larga")}"`, id);
  await app.eval((id) => window.__cf.terms.get(id).xterm.selectAll(), id);
  await perform(app, "reader.selection");
  await mode(id, "smart");
  expect(await app.eval((id) => document.querySelector(`[data-pane="${id}"] .reader-who`)?.textContent, id)).toBe("Selección de la terminal");
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-pane="${id}"] .reader-page`)?.focus(), id);
  await app.press("Escape");
  await mode(id, null);
});

it("its settings are kept, with a preview, in the light too", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "terminal" } }));
  await eventually("the preview", () => app.eval(() => document.querySelector(".reader-preview [data-is]") !== null));
  await app.eval(() => document.querySelector(".reader-preview")?.scrollIntoView({ block: "center" }));
  await shot("ajustes");
  await reader({ size: 19, font: "serif" });
  await eventually("in the preview", () => app.eval(() => getComputedStyle(document.querySelector(".reader-preview .reader-text")!).fontSize === "19px"));
  await sleep(400);
  const kept = await app.eval(async () => ((await window.__cf.ipc.boot()) as { settings: { reader: { size: number; on: boolean } } }).settings.reader);
  expect(kept).toMatchObject({ size: 19, on: true });
  await app.press("Escape");
  await reader({ size: 15, font: "system" });
  await app.eval((id) => window.__cf.terms.get(id) && window.__cf.workspace.getState().tabs.forEach((tab: { id: string }) => JSON.stringify(tab).includes(id) && window.__cf.workspace.setState({ active: tab.id })), one);
  await set(app, "theme", "light");
  await answers(one, "larga");
  await eventually("its bar", async () => (await seen(one)).pill);
  await press(one, "Leer la respuesta final");
  await mode(one, "smart");
  await shot("clara");
  await set(app, "theme", "dark");
});

// `BENCH=1`: what it costs to a terminal to have it on, and how long an answer takes to be there.
it.runIf(process.env.BENCH)("costs nothing to who only prints", async () => {
  const id = await newTab(app);
  const took: Record<string, number[]> = { off: [], on: [] };
  let turn = 100;
  const print = async () => {
    turn++;
    await app.type(`seq 1 300000; echo fin-$((${turn}+0))\r`, id);
    await app.shows(`fin-${turn}`, id);
  };
  await print();
  for (let i = 0; i < 6; i++)
    for (const on of i % 2 ? [true, false] : [false, true]) {
      await reader({ on });
      const start = Date.now();
      await print();
      took[on ? "on" : "off"].push(Date.now() - start);
    }
  await reader({ on: true });
  await app.eval((id) => window.__cf.terms.get(id) && window.__cf.workspace.getState().tabs.forEach((tab: { id: string }) => JSON.stringify(tab).includes(id) && window.__cf.workspace.setState({ active: tab.id })), one);
  const until: number[] = [];
  for (let i = 0; i < 10; i++) {
    await answers(one, i % 2 ? "corta" : "larga");
    const start = Date.now();
    await eventually("its bar", async () => (await seen(one)).pill);
    until.push(Date.now() - start);
  }
  const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];
  console.log("BENCH", JSON.stringify({ off: middle(took.off), on: middle(took.on), took, bar: middle(until), until }));
});

it("nothing of this reached the agent, and off it leaves nothing", async () => {
  const id = await pid(one);
  const { readdirSync } = await import("node:fs");
  const folder = join(work, "claude/projects", readdirSync(join(work, "claude/projects"))[0]);
  const asked = readFileSync(join(folder, `${id}.jsonl`), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.type === "user").map((line) => line.message.content);
  expect(asked.slice(0, 3)).toEqual([`responde ${join(work, "larga")}`, `responde ${join(work, "corta")}`, `responde ${join(work, "larga")}`]);
  await reader({ on: false });
  await eventually("nothing", async () => { const now = await seen(one); return now.mode === null && !now.pill && now.chip === null; });
});
