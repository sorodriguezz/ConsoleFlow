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
/** The ones in the message, in a line. */
export const chipsIn = (screen: Screen) => chips(letters(screen).text).join(" ");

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
/** What is known of a file put in the message, from looking at it again and again. */
export interface Mark {
  /** The one the program gave it. Some never use one again: without the first, the others are still the second and the third. */
  number: string | null;
  /** Which it is among those of its kind, from the beginning of the message. */
  place: number;
  /** It has been in the message. One that has not may still be on its way. */
  seen: boolean;
  /** It was, and somebody deleted it there. Undoing brings it back. */
  out: boolean;
}
export const NEW: Mark = { number: null, place: 0, seen: false, out: false };

/** There is a message to look at, and not a menu in its place, which also has its mark: `❯ 1. Yes`. */
function writing(screen: Screen): boolean {
  const row = screen.cells[around(screen)[0]] ?? [];
  const text = row.join("");
  return ASKS.test(text) ? !/^\s*[│┃]?\s*[›❯>]\s*\d+\. /.test(text) : bar(row) >= 0;
}

/** Looks at the message again: which files are still in it, and with what number. What is not clear stays as it was. */
export function follow(screen: Screen, given: Given[], was: Mark[]): Mark[] {
  if (!writing(screen)) return was;
  const { text, at } = letters(screen);
  const next = [...was];
  const typed = given.map((one) => (one.typed ?? "").replace(/\s/g, ""));
  const written = typed.map((mine, i) => mine !== "" && text.split(mine).length - 1 > typed.slice(0, i).filter((one) => one === mine).length);
  written.forEach((here, i) => here && (next[i] = { ...NEW, seen: true }));
  for (const kind of new Set(given.map((one) => one.kind))) {
    const mine = given.flatMap((one, i) => (one.kind === kind && !written[i] ? [i] : []));
    const drawn = chips(text).filter((one) => one[1].toLowerCase() === kind);
    const stays = (i: number, chip: RegExpExecArray) => (next[i] = { number: chip[2], place: drawn.indexOf(chip), seen: true, out: false });
    const leaves = (i: number) => was[i].seen && (next[i] = { ...was[i], out: true });
    const byNumber = [...drawn].sort((a, b) => Number(a[2]) - Number(b[2]) || a.index - b.index);
    const inOrder = (some: number[]) => some.forEach((i, n) => stays(i, byNumber[n]));
    /** Each with the number it had, and what is left over for those that never had one. */
    const asBefore = () => {
      const left = [...byNumber];
      const none: number[] = [];
      for (const i of mine) {
        const found = left.findIndex((chip) => chip[2] === was[i].number);
        if (found >= 0) stays(i, left.splice(found, 1)[0]);
        else if (was[i].number === null) none.push(i);
        else leaves(i);
      }
      if (left.length === none.length) none.forEach((i, n) => stays(i, left[n]));
    };
    const live = mine.filter((i) => !was[i].out);
    const known = live.filter((i) => was[i].seen);
    if (drawn.length === 0) mine.forEach(leaves);
    // With a gap, the program does not count again, and a number is always of the same one.
    else if (byNumber.some((one, n) => Number(one[2]) !== n + 1)) asBefore();
    else if (drawn.length === live.length) inOrder(live);
    else if (drawn.length === known.length) inOrder(known);
    else if (drawn.length < known.length) {
      // It may have counted again, and then the numbers do not say which one went. It was where the cursor is.
      const row = [...known].sort((a, b) => was[a].place - was[b].place);
      const before = drawn.filter((one) => compare(at[one.index + one[0].length - 1], screen) <= 0).length;
      const gone = row.slice(before, before + known.length - drawn.length);
      if (gone.length < known.length - drawn.length) asBefore();
      else {
        gone.forEach(leaves);
        inOrder(known.filter((i) => !gone.includes(i)));
      }
    } else if (byNumber.every((one) => mine.some((i) => was[i].number === one[2]))) asBefore();
  }
  return next;
}

/** Whether a line may begin a message: agents write what they were told against the edge, and what they say, further in. */
export const mayAsk = (first: string, second: string) => /[›❯>]/.test(first) || (first.trim() === "" && /[›❯>]/.test(second));
/** What was sent in the message that begins in the first of these rows, or nothing: it may be a menu, or the one that is being
 *  written, which goes between two lines. `before` is the row over it. */
export function sentText(rows: string[], before: string): string | null {
  const said = /^\s?[›❯>]\s+(\S.*)$/.exec(rows[0] ?? "")?.[1].trim();
  if (!said || /^\d+\. /.test(said) || /[─━]{8}/.test(before)) return null;
  const more = rows.slice(1);
  const end = more.findIndex((row) => !/^\s+\S/.test(row) || /^\s*[⎿└•●⏺]/.test(row));
  if (/[─━]{8}/.test(more[end] ?? "")) return null;
  return [said, ...more.slice(0, end < 0 ? undefined : end).map((row) => row.trim())].join(" ");
}

/** Which of those sent with that number is the one in `row`, counting from the last: a program that begins again in each
 *  message has several. `rows` is all that is on the terminal, and `end` where the message being written begins. */
export function sentAt(rows: string[], end: number, row: number, column: number, chip: string): number | null {
  let count = 0;
  let inside = false;
  let found: number | null = null;
  const seen: [number, number][] = [];
  for (let y = 0; y < end; y++) {
    if (ASKS.test(rows[y])) inside = true;
    else if (!rows[y].trim() || /^\S/.test(rows[y]) || /^\s*[⎿└]/.test(rows[y])) inside = false;
    if (inside) for (let x = rows[y].indexOf(chip); x >= 0; x = rows[y].indexOf(chip, x + 1)) seen.push([y, x]);
  }
  for (const [y, x] of seen.reverse()) {
    if (y === row && x === column) found = count;
    count++;
  }
  return found;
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

/** Part of the message being written, chosen on the screen. */
export interface Chosen {
  start: Place;
  end: Place;
  /** How many times it takes going back from its end to delete what is seen of it, and how many more it may take: where a line
   *  was broken there may have been something or not. */
  keys: number;
  more: number;
  /** The letters there are before it, with the mark it begins with. */
  before: number;
}
const lettersBefore = (screen: Screen, place: Place) => letters(screen).at.filter((one) => compare(one, place) <= 0).length;
export const writtenBefore = (screen: Screen) => lettersBefore(screen, screen);

/** Where the lines of the message begin, and the nearest place of one of them: without what is drawn around it, nor what
 *  there is after a line. */
function limits(screen: Screen) {
  const first = screen.cells[around(screen)[0]];
  const mark = first.findIndex((cell, x) => x < 40 && /[›❯>]/.test(cell));
  const edge = mark >= 0 ? mark + 2 : bar(first) + 3;
  const within = ({ x, y }: Place, row = screen.cells[y]): Place => {
    const last = Math.max(row.findLastIndex((cell) => !blank(cell)) + (row.at(-1) === "" ? 2 : 1), y === screen.y ? screen.x : 0);
    return { y, x: Math.min(Math.max(x, edge), Math.max(edge, last)) };
  };
  return { edge, within };
}
/** Where the cursor goes when that place is pressed, if it is of the message being written. */
export function placeIn(screen: Screen, place: Place): Place | null {
  const [top, bottom] = around(screen);
  return writing(screen) && place.y >= top && place.y <= bottom ? limits(screen).within(place) : null;
}

/** What is between two places of the screen, of the message where the cursor is. Nothing when it begins out of it: then it
 *  was chosen to be read, or copied. */
export function chosenIn(screen: Screen, start: Place, end: Place): Chosen | null {
  const [top, bottom] = around(screen);
  if (!writing(screen) || start.y < top || start.y > bottom) return null;
  const { edge, within } = limits(screen);
  let from = within(start);
  let to = within(end.y > bottom ? { y: bottom, x: screen.cells[bottom].length } : end);
  // Half of a picture is all of it: the program holds it as one thing.
  const { text, at } = letters(screen);
  const held = chips(text).map((one) => {
    const begin = at[one.index];
    return { start: { y: begin.y, x: begin.x - 1 }, end: at[one.index + one[0].length - 1] };
  }).filter((one) => compare(one.end, from) > 0 && compare(one.start, to) < 0);
  for (const one of held) {
    if (compare(one.start, from) < 0) from = one.start;
    if (compare(one.end, to) > 0) to = one.end;
  }
  if (compare(from, to) >= 0) return null;
  let keys = held.length;
  for (let y = from.y; y <= to.y; y++) {
    const row = screen.cells[y];
    const until = y === to.y ? to.x : within({ y, x: row.length }).x;
    for (let x = y === from.y ? from.x : edge; x < until; x++) if (row[x] !== "" && !held.some((one) => compare({ y, x }, one.start) >= 0 && compare({ y, x }, one.end) < 0)) keys++;
  }
  return keys > 0 ? { start: from, end: to, keys, more: to.y - from.y, before: lettersBefore(screen, from) } : null;
}
