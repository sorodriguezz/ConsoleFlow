import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, run } from "./page";

// The lines that are out of sight take less memory, and nobody can tell.
let app: App;
let id: string;
beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
  id = await front(app);
});
afterAll(closeAll);

const packed = () =>
  app.eval((id) => {
    const { lines } = (window as any).__cf.terms.get(id).xterm._core._bufferService.buffers.normal;
    return lines._array.filter((line: any) => line && line._data.length !== line.length * 3).length;
  }, id);
/** All of it, with its colours. */
const all = () =>
  app.eval((id) => {
    const buffer = (window as any).__cf.terms.get(id).xterm.buffer.normal;
    return Array.from({ length: buffer.length }, (_, y) => {
      const line = buffer.getLine(y);
      return `${line.isWrapped ? "+" : ""}${line.translateToString(true)}|${[0, 6, 9].map((x) => `${line.getCell(x)?.getFgColor()},${line.getCell(x)?.getBgColor()},${line.getCell(x)?.isBold()}`).join(" ")}`;
    });
  }, id);

it("what went up is packed, and comes back the same: to read it, to find in it and with another width", async () => {
  await run(app, `for i in {1..3000}; do printf '\\033[3%dmlínea\\033[0m \\033[1;4%dm%d\\033[0m ñandú 漢字 e\\u0301 %s\\n' $((i%8)) $((i%7)) $i "$(printf 'x%.0s' {1..$((i%190))})"; done`, id);
  await eventually("its prompt", async () => (await all()).at(-1)!.includes("%"));
  const before = await all();
  await eventually("packed", async () => (await packed()) > 2900, 15_000);
  expect(await all()).toEqual(before);
  // Read, it is all as it was; and once nobody looks, it goes back.
  await app.eval((id) => (window as any).__cf.terms.get(id).packer.stir(), id);
  await eventually("packed again", async () => (await packed()) > 2900, 15_000);
  const found = await app.eval((id) => { const term = (window as any).__cf.terms.get(id); const found = term.search.findPrevious("1234 ñandú"); return [found, term.xterm.getSelection()]; }, id);
  expect(found).toEqual([true, "1234 ñandú"]);
  await eventually("packed after finding", async () => (await packed()) > 2800, 15_000);
  // Narrower and back: every letter goes to another place, and returns.
  const { cols, rows } = await app.eval((id) => { const { cols, rows } = (window as any).__cf.terms.get(id).xterm; return { cols, rows }; }, id);
  const text = (lines: string[]) => lines.map((line) => line.split("|")[0]).reduce<string[]>((whole, line) => (line.startsWith("+") ? [...whole.slice(0, -1), whole.at(-1) + line.slice(1)] : [...whole, line]), []).filter((line) => /^línea \d+ /.test(line));
  const said = text(before);
  await app.eval(({ id, rows }) => (window as any).__cf.terms.get(id).xterm.resize(61, rows), { id, rows });
  expect(text(await all())).toEqual(said);
  await app.eval(({ id, cols, rows }) => (window as any).__cf.terms.get(id).xterm.resize(cols, rows), { id, cols, rows });
  expect(text(await all())).toEqual(said);
}, 90_000);

it("the marks of the commands that are no longer remembered go with them", async () => {
  const other = await newTab(app);
  await app.shows(/%/, other);
  // As many as there is room for, and some more, without waiting for the shell.
  const left = await app.eval(async (id) => {
    const term = (window as any).__cf.terms.get(id);
    for (let i = 0; i < 560; i++) await new Promise<void>((done) => term.xterm.write(`\x1b]133;A\x07% \x1b]133;B\x07\x1b]7001;x\x07`, () => { term.pendingCommand = `orden ${i}`; term.xterm.write(`\r\n\x1b]133;C\x07hecho\r\n\x1b]133;D;0\x07`, done); }));
    return { blocks: term.snapshot().blocks.length, first: term.snapshot().blocks[0].command, markers: term.xterm.markers.length };
  }, other);
  expect(left).toMatchObject({ blocks: 500, first: "orden 60" });
  expect(left.markers).toBeLessThan(1530);
});
