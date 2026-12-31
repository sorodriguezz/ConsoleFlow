import { expect, test } from "vitest";
import { decode, encode, guard, isPacked, letterAt, type Line, type Lines, pack, peek, recolor, unpack } from "./pack";

const ONE = 1 << 22;
const line = (cells: [number, number, number][]): Line => ({ _data: Uint32Array.from(cells.flat()), _combined: {}, _extendedAttrs: {}, length: cells.length });
const text = (s: string, fg = 0, bg = 0): [number, number, number][] => [...s].map((one) => [one.codePointAt(0)! | ONE, fg, bg]);
const blank = (n: number, bg = 0): [number, number, number][] => Array.from({ length: n }, () => [ONE, 0, bg]);
let seed = 7;
const any = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

test("a line comes back as it was, cell by cell", () => {
  const all = [
    blank(80),
    blank(2),
    [...text("hola"), ...blank(76)],
    [...text("error", 0x04ff0000), ...text(" y ", 5, 0x10000000), ...blank(140, 7)],
    text("llena del todo"),
    // Of two columns, with its second half empty; and one made of several letters, that is kept apart.
    [[0x6f22 | (2 << 22), 1, 0], [0, 1, 0], ...text("字x"), [3 | (1 << 21) | ONE, 0, 1 << 28], ...blank(30)],
    [...blank(10), [0xffffffff, 0xffffffff, 0xffffffff]],
  ] as [number, number, number][][];
  for (let i = 0; i < 400; i++) all.push(Array.from({ length: 2 + any(200) }, () => [any(3) ? ONE | any(256) : any(2 ** 31 - 1), any(3), any(2)]));
  for (const cells of all) {
    const data = Uint32Array.from(cells.flat());
    expect(decode(encode(data), cells.length)).toEqual(data);
  }
});
test("what is mostly blank takes much less", () => {
  expect(encode(Uint32Array.from([...text("a".repeat(60)), ...blank(90)].flat())).byteLength).toBeLessThan(120);
});
test("it is put back with what it had apart, and the new things of one are not of the others", () => {
  const [one, other] = [line([...text("hola"), ...blank(20)]), line([...text("hola"), ...blank(20)])];
  const was = one._data.slice();
  one._combined[2] = "é";
  expect([pack(one), isPacked(one), pack(one), pack(other)]).toEqual([true, true, false, true]);
  unpack(one);
  unpack(other);
  expect([one._data, one._combined, one._extendedAttrs, isPacked(one)]).toEqual([was, { 2: "é" }, {}, false]);
  one._extendedAttrs[1] = "raya";
  expect([other._extendedAttrs, other._combined]).toEqual([{}, {}]);
});
test("whoever asks its list for one gets it as it was; and the one that is written over has its room", () => {
  const all = [line([...text("uno"), ...blank(20)]), line([...text("dos"), ...blank(20)])];
  const was = all.map((one) => one._data.slice());
  const lines: Lines = { length: 2, get: (at) => all[at], recycle: () => all[0] };
  guard(lines);
  guard(lines);
  all.forEach(pack);
  expect([peek(lines, 1) === all[1], isPacked(all[1])]).toEqual([true, true]);
  expect([lines.get(1)!._data, lines.get(7)]).toEqual([was[1], undefined]);
  expect([isPacked(all[0]), lines.recycle()._data.length]).toEqual([true, was[0].length]);
});
test("a letter is read without putting the line back", () => {
  for (const cells of [[...text("❯ hola"), ...blank(9)], [...text("> a"), ...blank(9)], blank(9)]) {
    const one = line(cells);
    const letters = () => [0, 1, 2].map((x) => letterAt(one, x));
    const was = letters();
    expect(was).toEqual(cells.slice(0, 3).map(([cell]) => (cell & 0x1fffff ? String.fromCodePoint(cell & 0x1fffff) : "")));
    pack(one);
    expect([letters(), isPacked(one)]).toEqual([was, true]);
  }
});

test("the colours of what is written change, packed or not, and nothing else of it", () => {
  const [old, fresh, bold, other] = [0xff2bd5, 0xf5f029, 1 << 27, 0x123456];
  const cells = (color: number) => [...text("dir", bold | (3 << 24) | color, (3 << 24) | other), ...text("x", (3 << 24) | other, (3 << 24) | color), ...text("número", color, color), ...blank(60)];
  const list = [line(cells(old)), line(cells(old))];
  const lines = { length: 2, get: (at: number) => list[at], recycle: () => list[0] } as Lines;
  let drawn = 0;
  const xterm = { rows: 1, refresh: () => drawn++, _core: { _bufferService: { buffers: { normal: { lines, ybase: 1, ydisp: 1 } } } } };
  guard(lines);
  pack(list[0]);
  recolor(xterm as never, (color) => (color === old ? fresh : color));
  expect(isPacked(list[0])).toBe(true);
  const wanted = Uint32Array.from([...text("dir", bold | (3 << 24) | fresh, (3 << 24) | other), ...text("x", (3 << 24) | other, (3 << 24) | fresh), ...text("número", old, old), ...blank(60)].flat());
  for (const at of [0, 1]) expect(lines.get(at)!._data).toEqual(wanted);
  expect(drawn).toBe(1);
});
