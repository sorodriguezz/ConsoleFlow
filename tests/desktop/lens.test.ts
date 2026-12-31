import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, perform, run, set } from "./page";

let app: App;
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-lens-")));
/** With a folder in `CONSOLEFLOW_LENS_PICTURES`, what is seen is left there. */
const shots = process.env.CONSOLEFLOW_LENS_PICTURES;
const picture = async (name: string) => {
  if (!shots) return;
  await new Promise((done) => setTimeout(done, 350));
  await app.snapshot(join(shots, `${name}.png`));
};
const ROWS = 9_000;

beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  const names = ["Ñandú", "árbol", "zorro", "casa"];
  writeFileSync(join(work, "big.csv"), ["id,nombre,precio,nota", ...Array.from({ length: ROWS }, (_, i) => `${i + 1},${names[i % 4]} ${i + 1},${((i * 7919) % 10007) / 10},"fila ${i + 1}, ${"detalle ".repeat(i % 5 === 0 ? 20 : 1).trim()}"`)].join("\n") + "\n");
  copyFileSync(fileURLToPath(new URL("../fixtures/lens/vitest.txt", import.meta.url)), join(work, "vitest.txt"));
  copyFileSync(fileURLToPath(new URL("../fixtures/lens/pytest.txt", import.meta.url)), join(work, "pytest.txt"));
  app = await launch();
  await set(app, "scrollback", 50_000);
  await app.shows(/%/);
});
afterAll(closeAll);

const lens = () => perform(app, "flow.lens");
const shut = async () => {
  await app.press("Escape");
  await app.until("the lens to go", () => !document.querySelector(".flow-lens"));
};
const status = () => app.eval(() => document.querySelector('.lens-table-status [role="status"]')?.textContent);
const cells = () => app.eval(() => [...document.querySelectorAll('.lens-table [role="row"]:not(.lens-table-head)')].slice(0, 3).map((row) => [...row.children].map((cell) => cell.textContent)));
/** The line a jump left in sight, a third of the way down, and what is written there. */
const landed = (text: string) => eventually(`the terminal at ${text}`, () => app.eval((text) => {
  const s = window.__cf.workspace.getState();
  const { xterm } = window.__cf.terms.get(s.tabs.find((tab: { id: string }) => tab.id === s.active).focused);
  const { active } = xterm.buffer;
  for (let y = active.viewportY; y < active.viewportY + xterm.rows; y++) {
    // Where it stays, and not where it goes by.
    if (y - active.viewportY < xterm.rows / 2 && active.getLine(y).translateToString(true).includes(text)) return { at: y - active.viewportY, rows: xterm.rows as number, cols: xterm.cols as number };
  }
  return null;
}, text), 20_000);
/** Nothing inside goes past the window or its own box. */
const fits = () => app.eval(() => {
  const box = document.querySelector(".flow-lens")!.getBoundingClientRect();
  const out = [...document.querySelectorAll(".flow-lens .lens-bar > *, .lens-csv-tools > *, .lens-metrics > *, .lens-results-head > *, .lens-failures li, .flow-lens footer > *")]
    .filter((one) => { const at = one.getBoundingClientRect(); return at.left < box.left - 1 || at.right > box.right + 1; }).map((one) => one.className);
  return { out, inside: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, body: document.querySelector(".lens-body")!.clientHeight };
});
const sizes = [[1280, 820, "ancha"], [560, 640, "estrecha"]] as const;
const looks = async (name: string) => {
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    for (const [width, height, size] of sizes) {
      await app.resize(width, height);
      await eventually("the new size", () => app.eval((width) => Math.abs(innerWidth - width) < 3, width));
      const seen = await fits();
      expect(seen).toMatchObject({ out: [], inside: true });
      expect(seen.body).toBeGreaterThan(200);
      await picture(`${name}-${theme === "light" ? "claro" : "oscuro"}-${size}`);
    }
  }
  await app.resize(1280, 820);
};

describe("a big table", () => {
  it("opens whole though its rows wrap, with only what is seen in the page", async () => {
    await run(app, `cat ${work}/big.csv`);
    await lens();
    await app.until("the table", () => document.querySelectorAll('.lens-table [role="row"]').length > 5);
    expect(await status()).toBe(`${(ROWS).toLocaleString("es")} de ${(ROWS).toLocaleString("es")} filas`);
    expect(await cells()).toMatchObject([["1", "Ñandú 1", "0", expect.stringContaining("fila 1, detalle")], ["2", "árbol 2", "791.9", "fila 2, detalle"], ["3", "zorro 3", "583.1", "fila 3, detalle"]]);
    expect(await app.eval(() => document.querySelectorAll('.lens-table [role="row"]').length)).toBeLessThan(80);
  });

  it("is searched, filtered by a column and put in order", async () => {
    await app.fill('.lens-search input', "ARBOL");
    await eventually("the search", async () => (await status())?.startsWith((ROWS / 4).toLocaleString("es")));
    await app.click("Columna para filtrar");
    await app.click("id", { within: ".select-list" });
    await app.fill(".lens-column-filter", "899");
    await eventually("the filter", async () => (await cells()).every(([id, name]) => id!.includes("899") && name!.startsWith("árbol")) && (await cells()).length > 0);
    await app.click("Limpiar");
    await eventually("all of them", async () => (await status())?.startsWith((ROWS).toLocaleString("es")));
    const sorted = (way: string) => app.until(`in order, ${way}`, (way) => document.querySelectorAll('.lens-table [role="columnheader"]')[2].getAttribute("aria-sort") === way, way);
    await app.eval(() => { document.querySelector(".lens-table")!.scrollTop = 90_000; });
    await app.click("precio", { within: ".lens-table-head" });
    await sorted("ascending");
    await eventually("the least first", async () => (await cells())[0]?.[2] === "0");
    expect(await app.eval(() => document.querySelector(".lens-table")!.scrollTop)).toBe(0);
    await app.click("precio", { within: ".lens-table-head" });
    await sorted("descending");
    const prices = (await cells()).map((row) => Number(row[2]));
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    expect(prices[0]).toBeGreaterThan(1000);
  });

  it("goes to its end with the head in sight, and says when nothing is left", async () => {
    await app.eval(() => { const box = document.querySelector(".lens-table")!; box.scrollTop = box.scrollHeight; });
    await app.until("the last row", (rows) => !!document.querySelector(`.lens-table [aria-rowindex="${rows + 1}"]`), ROWS);
    expect(await app.eval(() => {
      const box = document.querySelector(".lens-table")!.getBoundingClientRect();
      const last = [...document.querySelectorAll('.lens-table [role="row"]')].at(-1)!.getBoundingClientRect();
      return { head: Math.abs(document.querySelector(".lens-table-head")!.getBoundingClientRect().top - box.top) < 3, last: last.bottom <= box.bottom + 1 };
    })).toEqual({ head: true, last: true });
    await app.fill('.lens-search input', "no está");
    await app.until("nothing", () => document.querySelector(".lens-empty")?.textContent === "Ninguna fila coincide con el filtro.");
    await app.click("Limpiar");
  });

  it("fits wide and narrow, light and dark, and keeps the text", async () => {
    await looks("tabla");
    await app.click("Texto");
    await app.until("the text", () => document.querySelector(".flow-original")?.textContent?.startsWith("id,nombre,precio,nota\n1,"));
    await shut();
  });
});

describe("tests that failed", () => {
  it("are counted and named, and fit", async () => {
    await run(app, `cat ${work}/vitest.txt`);
    await lens();
    await app.until("the results", () => document.querySelector(".lens-results"));
    expect(await app.eval(() => [...document.querySelectorAll(".lens-metrics > div")].map((one) => one.textContent))).toEqual(["Total5", "Aprobadas1", "Fallidas2", "Omitidas2", "Archivos sin cargar1"]);
    expect(await app.eval(() => [...document.querySelectorAll(".lens-failures code")].map((one) => one.textContent))).toEqual(["b.test.js", "a.test.js > breaks", "a.test.js > group > nested breaks"]);
    await looks("pruebas");
  });

  it("are gone to, also when the width changed after they were read", async () => {
    await app.click("Ir al primer fallo");
    await app.until("the lens to go", () => !document.querySelector(".flow-lens"));
    const wide = await landed("FAIL  b.test.js");
    expect(wide.at).toBeLessThan(wide.rows / 2);

    // Read wide, with long lines before the failure, and gone to narrow.
    await run(app, `cat ${work}/big.csv | head -400; cat ${work}/pytest.txt`);
    await lens();
    await app.until("the results", () => document.querySelector(".lens-results"));
    await app.resize(560, 640);
    await eventually("another width", async () => (await app.eval(() => { const [one] = window.__cf.terms.values(); return one.xterm.cols as number; })) < wide.cols - 20, 20_000);
    await app.click(/TestGroup::test_nested/);
    const narrow = await landed("TestGroup.test_nested ");
    expect(narrow.cols).toBeLessThan(wide.cols);
    expect(narrow.at).toBeLessThan(narrow.rows / 2);

    // And the other way round: read narrow, gone to wide.
    await lens();
    await app.until("the results", () => document.querySelector(".lens-results"));
    await app.resize(1280, 820);
    await eventually("the width it had", async () => (await app.eval(() => { const [one] = window.__cf.terms.values(); return one.xterm.cols as number; })) > narrow.cols + 20);
    await app.click("Ir al primer fallo");
    await landed("ERROR at setup of test_error");
  });

  it("that left the terminal are said to have, with the text that was read", async () => {
    await lens();
    await app.until("the results", () => document.querySelector(".lens-results"));
    await app.eval((id) => window.__cf.terms.get(id).xterm.clear(), await front(app));
    await app.click("Ir al primer fallo");
    await app.until("the notice", () => document.querySelector('.flow-lens [role="alert"]')?.textContent?.startsWith("Esa línea ya no está disponible"));
    expect(await app.eval(() => {
      const mark = document.querySelector(".flow-original mark")!;
      const at = mark.getBoundingClientRect(), box = document.querySelector(".flow-original")!.getBoundingClientRect();
      return { text: mark.textContent, seen: at.top >= box.top && at.bottom <= box.bottom };
    })).toEqual({ text: expect.stringContaining("ERROR at setup of test_error"), seen: true });
    await picture("linea-perdida");
    await shut();
  });
});
