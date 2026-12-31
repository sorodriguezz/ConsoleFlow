import { expect, test } from "vitest";
import { marked, today } from "./marked";
import { PIECES, PROMPT, promptColors, SCHEMES } from "./prompt";
import { DARK, LIGHT } from "./theme";

const number = (hex: string) => Number.parseInt(hex.slice(1), 16);
const far = (a: string, b: string) => Math.max(...[16, 8, 0].map((by) => Math.abs(((number(a) >> by) & 255) - ((number(b) >> by) & 255))));
const flat = (colors: ReturnType<typeof marked>) => [...PIECES.map((piece) => colors.pieces[piece]), colors.card].flatMap((one) => [one.ground, one.ink, one.plain]).concat(colors.dim, colors.dirty, colors.sign, colors.failed);

test("what was drawn with any colours before has the ones of now, each part its own", () => {
  const all = [DARK, LIGHT].flatMap((theme) => ["neon-pink", "neon-yellow", "blue"].flatMap((accent) => SCHEMES.map((scheme) => promptColors(theme, accent, false, { ...PROMPT, scheme }))));
  const before = all.map((colors) => {
    const drawn = marked(colors);
    // Nobody sees the difference.
    flat(drawn).forEach((one, at) => expect(far(one, flat(colors as typeof drawn)[at])).toBeLessThanOrEqual(3));
    expect(new Set(flat(drawn)).size).toBe(flat(drawn).length);
    return flat(drawn).map(number);
  });
  for (const drawn of before) expect(drawn.map(today)).toEqual(before.at(-1));
  for (const other of [0, 0xffffff, 0x194c7f]) expect(today(other)).toBe(other);
});
