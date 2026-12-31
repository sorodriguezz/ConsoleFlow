import type { Terminal } from "@xterm/xterm";

/**
 * The history, in less memory. xterm.js keeps twelve bytes for each cell of the whole width, written or not: ten thousand
 * lines of 150 columns are 18 MB for each terminal, and most of it is blank. The lines that are out of sight are kept here
 * with one byte for each letter and one entry for each change of colour. Reading one, whoever does, puts it back as it was,
 * cell by cell: nothing outside this file has to know.
 */

/** What a line of xterm.js 6 has inside. */
export interface Line {
  _data: Uint32Array;
  /** The cells made of several letters, and the ones with more than a colour: nearly always, none. */
  _combined: Record<number, unknown>;
  _extendedAttrs: Record<number, unknown>;
  length: number;
}
const CELL = 3;
/** A cell of one column: the letter in the low bits, and the width over them. */
const ONE = 1 << 22;

/** `[cells kept, runs, 1 if a byte is enough for each letter, …runs of (cells, colour, background), …letters]`. The cells after
 *  the ones that are kept are like the last one. */
export function encode(data: Uint32Array): Uint32Array {
  const cells = data.length / CELL;
  let kept = cells;
  const end = (cells - 1) * CELL;
  while (kept > 1 && data[(kept - 2) * CELL] === data[end] && data[(kept - 2) * CELL + 1] === data[end + 1] && data[(kept - 2) * CELL + 2] === data[end + 2]) kept--;
  let runs = 0;
  let small = true;
  for (let i = 0; i < kept; i++) {
    const at = i * CELL;
    if (i === 0 || data[at + 1] !== data[at - 2] || data[at + 2] !== data[at - 1]) runs++;
    if (data[at] >>> 8 !== ONE >>> 8) small = false;
  }
  const letters = 3 + runs * 3;
  const packed = new Uint32Array(letters + (small ? Math.ceil(kept / 4) : kept));
  packed[0] = kept;
  packed[1] = runs;
  packed[2] = small ? 1 : 0;
  let run = 0;
  for (let i = 0; i < kept; i++) {
    const at = i * CELL;
    if (i === 0 || data[at + 1] !== data[at - 2] || data[at + 2] !== data[at - 1]) {
      run += 3;
      packed[run + 1] = data[at + 1];
      packed[run + 2] = data[at + 2];
    }
    packed[run]++;
    // By hand, and not with another view of it: asking for its buffer makes each one take three times as much.
    if (small) packed[letters + (i >> 2)] |= (data[at] & 255) << ((i & 3) * 8);
    else packed[letters + i] = data[at];
  }
  return packed;
}
export function decode(packed: Uint32Array, cells: number): Uint32Array {
  const data = new Uint32Array(cells * CELL);
  const [kept, runs, small] = packed;
  const letters = 3 + runs * 3;
  let i = 0;
  for (let run = 3; run < letters; run += 3)
    for (const to = i + packed[run]; i < to; i++) {
      data[i * CELL] = small ? ((packed[letters + (i >> 2)] >>> ((i & 3) * 8)) & 255) | ONE : packed[letters + i];
      data[i * CELL + 1] = packed[run + 1];
      data[i * CELL + 2] = packed[run + 2];
    }
  // Copied over itself, each time twice as much.
  const tail = kept * CELL;
  for (let to = tail; to < data.length; to = Math.min(data.length, to + (to - tail + CELL))) data.copyWithin(to, tail - CELL, Math.min(to, tail - CELL + data.length - to));
  return data;
}

const isEmpty = (all: object) => {
  for (const _ in all) return false;
  return true;
};
/** What the packed ones have where nearly none has anything: the same for all of them. */
const NONE: Record<number, unknown> = Object.freeze({});

/** A packed line is the same object with fewer numbers inside: with another shape, or with a property that does something when
 *  it is read, the engine makes every line slower, packed or not, and a long output went at half the speed. */
export const isPacked = (line: Line) => line._data.length !== line.length * CELL;
export function pack(line: Line): boolean {
  if (isPacked(line) || line.length < 2) return false;
  const packed = encode(line._data);
  if (packed.length >= line._data.length) return false;
  line._data = packed;
  if (isEmpty(line._combined)) line._combined = NONE;
  if (isEmpty(line._extendedAttrs)) line._extendedAttrs = NONE;
  return true;
}
/** As it was. */
export function unpack(line: Line) {
  line._data = decode(line._data, line.length);
  if (line._combined === NONE) line._combined = {};
  if (line._extendedAttrs === NONE) line._extendedAttrs = {};
}

export type Lines = { length: number; get(at: number): Line | undefined; recycle(): Line };
/** The ones of the list itself, from before the doors. */
const doors = new WeakMap<Lines, Lines["get"]>();
/** xterm.js asks its list for every line that it reads or writes: that is where they are put back. */
export function guard(lines: Lines) {
  if (doors.has(lines)) return;
  const { get, recycle } = lines;
  doors.set(lines, get);
  lines.get = function (at) {
    const line = get.call(this, at);
    if (line !== undefined && isPacked(line)) unpack(line);
    return line;
  };
  // With its history full, the new line is written over the oldest one: what it had does not matter, only its room.
  lines.recycle = function () {
    const line = recycle.call(this);
    if (isPacked(line)) line._data = new Uint32Array(line.length * CELL);
    return line;
  };
}
/** A line as it is kept, without putting it back. */
export const peek = (lines: Lines, at: number) => (doors.get(lines) ?? lines.get).call(lines, at);

/** A letter of a line, packed or not. The ones made of several give none. */
export function letterAt(line: Line, x: number): string {
  let letter: number;
  const { _data } = line;
  if (isPacked(line)) {
    const letters = 3 + _data[1] * 3;
    const at = Math.min(x, _data[0] - 1);
    letter = _data[2] ? (_data[letters + (at >> 2)] >>> ((at & 3) * 8)) & 255 : _data[letters + at];
  } else letter = _data[x * CELL];
  const code = letter & (1 << 21) ? 0 : letter & 0x1fffff;
  return code ? String.fromCodePoint(code) : "";
}

type Buffer = { lines: Lines; ybase: number; ydisp: number };
/** The lines of its history, if this version of xterm.js keeps them as it is known here. */
function linesOf(xterm: Terminal): Buffer | null {
  const buffer = (xterm as unknown as { _core?: { _bufferService?: { buffers?: { normal?: Buffer } } } })._core?._bufferService?.buffers?.normal;
  if (!buffer?.lines?.get || !buffer.lines.recycle) return null;
  if (doors.has(buffer.lines)) return buffer;
  const one = buffer.lines.get(0);
  return one && one._data instanceof Uint32Array && one._data.length === one.length * CELL && !!one._combined && !!one._extendedAttrs ? buffer : null;
}
const RGB = 3 << 24;
/** Changes the colours that are written in the terminal, one by one, without putting back the lines that are packed. */
export function recolor(xterm: Terminal, to: (color: number) => number) {
  const buffer = linesOf(xterm);
  if (!buffer) return;
  for (let y = 0; y < buffer.lines.length; y++) {
    const line = peek(buffer.lines, y);
    if (!line) continue;
    const { _data } = line;
    // Packed, there is one of each for a whole run.
    const [from, end] = isPacked(line) ? [CELL, CELL + _data[1] * CELL] : [0, _data.length];
    for (let at = from; at < end; at += CELL)
      for (let which = at + 1; which <= at + 2; which++) {
        const cell = _data[which];
        // The rest of its bits say whether it is bold, underlined and so on.
        if ((cell & RGB) === RGB) _data[which] = (cell & ~0xffffff) | to(cell & 0xffffff);
      }
  }
  xterm.refresh(0, xterm.rows - 1);
}
/** How a line of the history starts, and whether it goes on from the one before: without putting it back, since looking for
 *  what was asked goes through all of them again and again. */
export function startOf(xterm: Terminal, at: number): { wrapped: boolean; first: string; second: string } | undefined {
  const { active, normal } = xterm.buffer;
  const buffer = active.type === normal.type ? linesOf(xterm) : null;
  if (buffer) {
    const line = at >= 0 && at < buffer.lines.length ? (peek(buffer.lines, at) as (Line & { isWrapped: boolean }) | undefined) : undefined;
    return line && { wrapped: line.isWrapped, first: letterAt(line, 0), second: letterAt(line, 1) };
  }
  const line = active.getLine(at);
  return line && { wrapped: line.isWrapped, first: line.getCell(0)?.getChars() ?? "", second: line.getCell(1)?.getChars() ?? "" };
}

/** Bytes in a second: an agent that draws its spinner takes ten times less. */
const FAST = 200 * 1024;
const QUIET = 2000;

/** Of a terminal: packs what is out of sight once it has been quiet for a moment, a bit each time. */
export class Packer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private since = 0;
  private stirred = 0;
  private swept = 0;
  private at = 0;
  /** What had been printed at the last look, and when that was. */
  private last = { bytes: 0, at: Date.now() };
  constructor(private readonly xterm: Terminal, private readonly printed: () => number) {}

  /** Something was printed, read or resized. It happens at each write: with a timer taken away and set again each time, a long
   *  output went at two thirds of its speed. */
  stir() {
    this.stirred = Date.now();
    if (this.timer !== undefined) return;
    this.since = this.stirred;
    this.timer = setTimeout(() => this.look(), QUIET);
  }
  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  private look() {
    const at = Date.now();
    const bytes = this.printed();
    // In the middle of a long output these lines are about to go: packing them would only slow it down.
    const fast = bytes - this.last.bytes > FAST * Math.max(1, (at - this.last.at) / 1000);
    this.last = { bytes, at };
    // While it prints a little without a pause it is done too, now and then.
    const wait = fast ? QUIET : at - this.since > 15_000 ? 0 : this.stirred + QUIET - at;
    if (wait > 0) {
      this.timer = setTimeout(() => this.look(), Math.max(wait, 100));
      return;
    }
    this.swept = at;
    this.sweep();
  }
  private sweep() {
    this.timer = undefined;
    const buffer = linesOf(this.xterm);
    if (!buffer) return;
    guard(buffer.lines);
    const { rows } = this.xterm;
    const start = performance.now();
    const end = buffer.ybase - rows;
    for (; this.at < end; this.at++) {
      // What is being looked at, and a screen on each side.
      if (this.at >= buffer.ydisp - rows && this.at < buffer.ydisp + rows * 2) continue;
      const line = peek(buffer.lines, this.at);
      if (line) pack(line);
      if (this.at % 64 === 63 && performance.now() - start > 4) {
        this.timer = setTimeout(() => this.sweep(), 30);
        return;
      }
    }
    this.at = 0;
    // What was stirred between one part and the next.
    if (this.stirred > this.swept) this.stir();
  }
}
