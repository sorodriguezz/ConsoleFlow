/** Finding, in what a program draws, the piece of the message being written that stands for a file. The message is
 *  the program's: here it is only read, to know which keys take a piece of it away. */

/** What is on screen, cell by cell: `" "` is blank and `""` the second half of a wide letter. */
export interface Screen {
  cells: string[][];
  x: number;
  y: number;
}
interface Place {
  y: number;
  x: number;
}
export interface Piece {
  /** Just after it. */
  end: Place;
  /** How many times it takes going back to delete it: one when the program holds it as a single thing. */
  keys: number;
  /** A space goes after it, the one it was put with. */
  spaced: boolean;
  /** How many like it there are, to know that one went. */
  of: number;
}

/** A file put in the message: what was typed for it, and what it is. */
export interface Given {
  typed: string | null;
  kind: string;
}

const FRAME = /[\u2500-\u259f]/;
const ASKS = /^\s*[│┃]?\s*[›❯>](\s|$)/;
const CHIP = /\[(Image|PDF)#?(\d+)\]/g;
const blank = (cell: string) => cell === "" || cell.trim() === "" || FRAME.test(cell);

const bar = (row: string[]) => {
  const at = row.findIndex((cell) => cell !== "" && cell.trim() !== "");
  return at >= 0 && /[│┃]/.test(row[at]) ? at : -1;
};
const rule = (row: string[]) => {
  const drawn = row.filter((cell) => cell.trim() !== "");
  return drawn.length >= 8 && drawn.every((cell) => FRAME.test(cell));
};

/** The rows of the message where the cursor is. What was sent before looks just the same, and is not it. */
export function around({ cells, y }: Screen): [number, number] {
  const edge = bar(cells[y] ?? []);
  const goesOn = (row: string[] | undefined) => row !== undefined && !rule(row) && (edge < 0 || bar(row) === edge);
  const asks = (row: string[]) => ASKS.test(row.join(""));
  let top = y;
  while (!asks(cells[top] ?? []) && goesOn(cells[top - 1])) top--;
  let bottom = y;
  while (goesOn(cells[bottom + 1]) && !asks(cells[bottom + 1])) bottom++;
  return [top, bottom];
}

/** Its letters without spaces nor frames, so that it does not matter where a line was broken, and where each one is. */
function letters(screen: Screen) {
  const [top, bottom] = around(screen);
  let text = "";
  const at: Place[] = [];
  for (let y = top; y <= bottom; y++)
    screen.cells[y].forEach((cell, x, row) => {
      if (blank(cell)) return;
      for (let i = 0; i < cell.length; i++) at.push({ y, x: row[x + 1] === "" ? x + 2 : x + 1 });
      text += cell;
    });
  return { text, at };
}

function piece(screen: Screen, end: Place, keys: number, of: number): Piece {
  const row = screen.cells[end.y];
  const after = row.slice(end.x);
  const spaced = after.length > 0 && blank(after[0]) && ((screen.y === end.y && screen.x > end.x) || after.some((cell) => !blank(cell)));
  return { end, keys, spaced, of };
}

const chips = (text: string) => [...text.matchAll(CHIP)];

/**
 * The piece that stands for the file `at` of those given, each with what was typed for it. An agent that takes pictures
 * writes `[Image #2]` in its place, and OpenCode `[PDF 1]` too: they are numbered in the order they came. `null` when it is not there, and
 * `"unsure"` when it could be more than one.
 */
export function pieceOf(screen: Screen, given: Given[], at: number): Piece | "unsure" | null {
  const { text, at: places } = letters(screen);
  const bare = given.map((one) => (one.typed ?? "").replace(/\s/g, ""));
  const mine = bare[at];
  const found = mine ? text.lastIndexOf(mine) : -1;
  if (found >= 0) return piece(screen, places[found + mine.length - 1], [...(given[at].typed as string)].length, text.split(mine).length - 1);
  const chip = chipOf(text, given, at);
  if (!chip || chip === "unsure") return chip;
  return piece(screen, places[chip.one.index + chip.one[0].length - 1], 1, chip.of);
}
/** The one that the program wrote in the place of that file. */
function chipOf(text: string, given: Given[], at: number) {
  const { kind } = given[at];
  const written = ({ typed }: Given) => !!typed && text.includes(typed.replace(/\s/g, ""));
  const alike = given.flatMap((one, i) => (one.kind === kind && !written(one) ? [i] : []));
  const all = chips(text).filter((one) => one[1].toLowerCase() === kind);
  if (all.length === 0 || !alike.includes(at)) return null;
  if (all.length !== alike.length) return "unsure";
  return { one: all.sort((a, b) => Number(a[2]) - Number(b[2]) || a.index - b.index)[alike.indexOf(at)], of: all.length };
}
/** The number each file has in the message, when it is known. The program gives them, and some never use one again:
 *  without the first, the others are still the second and the third. */
export function numbersOf(screen: Screen, given: Given[]): (string | null)[] {
  const { text } = letters(screen);
  return given.map((_, at) => {
    const chip = chipOf(text, given, at);
    return chip && chip !== "unsure" ? chip.one[2] : null;
  });
}

export const compare = (a: Place, b: Place) => a.y - b.y || a.x - b.x;

/** About how many times an arrow has to be pressed between two places: a line may have been broken anywhere, so
 *  whoever presses them looks again. */
export function steps(screen: Screen, a: Place, b: Place): number {
  if (compare(a, b) > 0) return steps(screen, b, a);
  const [top] = around(screen);
  const first = screen.cells[top].findIndex((cell, x) => !blank(cell) && !(x < 40 && /[›❯>]/.test(cell)));
  let count = 0;
  for (let y = a.y; y <= b.y; y++) {
    const row = screen.cells[y];
    const last = row.findLastIndex((cell) => !blank(cell)) + 1;
    const from = y === a.y ? a.x : Math.max(0, first);
    const to = y === b.y ? b.x : last;
    count += row.slice(from, Math.max(from, to)).filter((cell) => cell !== "").length + (y < b.y ? 1 : 0);
  }
  const { text, at } = letters(screen);
  for (const one of chips(text)) {
    const start = at[one.index];
    if (compare(start, a) > 0 && compare(at[one.index + one[0].length - 1], b) <= 0) count -= one[0].length;
  }
  return Math.max(1, count);
}

/** What changes when a key arrives, and does not when something else on the screen does. */
export function traceOf(screen: Screen): string {
  const [top, bottom] = around(screen);
  return `${screen.y - top}:${screen.x}\n${screen.cells.slice(top, bottom + 1).map((row) => row.join("").trimEnd()).join("\n")}`;
}
