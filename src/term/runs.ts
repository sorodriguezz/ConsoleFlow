import type { IBuffer, IBufferCell } from "@xterm/xterm";
import type { Run } from "../lib/contracts";

const color = (base: 38 | 48, rgb: boolean, palette: boolean, value: number): string =>
  rgb ? `${base};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}` : palette ? `${base};5;${value}` : "";

/** How a cell is drawn, as the numbers of an SGR sequence. */
export function styleOf(cell: IBufferCell): string {
  if (cell.isAttributeDefault()) return "";
  return [
    cell.isBold() ? "1" : "",
    cell.isDim() ? "2" : "",
    cell.isItalic() ? "3" : "",
    cell.isUnderline() ? "4" : "",
    cell.isInverse() ? "7" : "",
    cell.isInvisible() ? "8" : "",
    cell.isStrikethrough() ? "9" : "",
    color(38, cell.isFgRGB(), cell.isFgPalette(), cell.getFgColor()),
    color(48, cell.isBgRGB(), cell.isBgPalette(), cell.getBgColor()),
  ]
    .filter(Boolean)
    .join(";");
}

/** The lines from `from` to `to`, to draw them again: with their colours, and the ones that did not fit in one row whole,
 *  so that they fit in another width. */
export function runsOf(buffer: IBuffer, from: number, to: number, cols: number, skip: (y: number) => boolean): Run[] {
  const runs: Run[] = [];
  const add = (style: string | null, text: string) => {
    const last = runs.at(-1);
    if (last && last[0] === style && style !== null) last[1] += text;
    else runs.push([style, text]);
  };
  const cell = buffer.getNullCell();
  let before: "none" | "full" | "short" = "none";
  for (let y = from; y < to; y++) {
    const line = buffer.getLine(y);
    if (!line || skip(y)) continue;
    // A program that jumps by itself at the edge goes on with the same line, and nobody says so: what is looked for in
    // the text has to see it whole.
    if (before !== "none" && !(line.isWrapped && before === "full")) add(before === "full" ? null : "", "\r\n");
    const goesOn = y + 1 < to && buffer.getLine(y + 1)?.isWrapped === true;
    // What is after its last letter is nothing, unless it has a colour behind.
    let end = Math.min(cols, line.length);
    if (!goesOn)
      while (end > 0) {
        line.getCell(end - 1, cell);
        if (cell.getChars().trim() || !cell.isBgDefault() || cell.isInverse() || cell.getWidth() === 0) break;
        end--;
      }
    for (let x = 0; x < end; x++) {
      line.getCell(x, cell);
      if (cell.getWidth() !== 0) add(styleOf(cell), cell.getChars() || " ");
    }
    before = goesOn || end >= cols ? "full" : "short";
  }
  return runs;
}
