import type { PromptColors } from "./contracts";

/**
 * What the shells drew stays in the terminal with the colours of that moment, and a change of accent left the prompts before
 * it in the old one. So each colour of the prompt says of what it is: the last two bits of its red, its green and its blue,
 * which nobody sees, are the number of its part. A colour that was given here once is then known wherever it is found.
 */
const PIECES = ["who", "dir", "git", "env", "jobs", "took", "code", "clock"] as const;

/** The nearest one that ends in those two bits: never more than two steps of 255 away. */
function ending(channel: number, bits: number) {
  const near = (channel & ~3) | bits;
  return [near - 4, near, near + 4].filter((one) => one >= 0 && one <= 255).sort((a, b) => Math.abs(a - channel) - Math.abs(b - channel))[0];
}
const partOf = (color: number) => ((color >> 12) & 48) | ((color >> 6) & 12) | (color & 3);
function mark(hex: string, part: number) {
  const color = Number.parseInt(hex.slice(1), 16);
  return (ending(color >> 16, part >> 4) << 16) | (ending((color >> 8) & 255, (part >> 2) & 3) << 8) | ending(color & 255, part & 3);
}

/** Every one that was given, and the ones there are now, by the number of their part. */
const given = new Set<number>();
let now: number[] = [];

/** The same colours, each with its number. From here on they are the ones there are. */
export function marked(colors: PromptColors): PromptColors {
  now = [];
  // Neither 0 nor 63: those are the ends of plain black and plain white, that any program uses.
  const one = (hex: string) => {
    const part = now.length || 1;
    const color = mark(hex, part);
    now[part] = color;
    given.add(color);
    return `#${color.toString(16).padStart(6, "0")}`;
  };
  const paint = ({ ground, ink, plain }: PromptColors["card"]) => ({ ground: one(ground), ink: one(ink), plain: one(plain) });
  // Always in the same order: what was kept from the last time the app was open has these numbers too.
  return {
    pieces: Object.fromEntries(PIECES.map((piece) => [piece, paint(colors.pieces[piece])])),
    card: paint(colors.card),
    dim: one(colors.dim),
    dirty: one(colors.dirty),
    sign: one(colors.sign),
    failed: one(colors.failed),
  };
}

/** The colour that has now what was painted with this one, or the same if it is not of a prompt. */
export const today = (color: number) => (given.has(color) ? (now[partOf(color)] ?? color) : color);
