import { expect, test } from "vitest";
import { around, compare, numbersOf, pieceOf, type Screen, steps } from "./message";

/** What is drawn, with `¦` where the cursor is. */
function screen(...rows: string[]): Screen {
  const y = rows.findIndex((row) => row.includes("¦"));
  const x = [...rows[y]].indexOf("¦");
  return { y, x, cells: rows.map((row) => [...row.replace("¦", "").padEnd(70)]) };
}
const picture = { typed: "/tmp/uno.png", kind: "image" };
const RULE = "─".repeat(60);

test("a picture is found in the message, not in one that was sent", () => {
  // Claude Code, Codex and OpenCode, as they draw it.
  const claude = screen("❯ [Image #1] antes", RULE, "❯ hola [Image #2] medio [Image #3] fin¦", RULE, "  auto mode on");
  expect(around(claude)).toEqual([2, 2]);
  expect(pieceOf(claude, [picture, picture], 0)).toEqual({ end: { y: 2, x: 17 }, keys: 1, spaced: true, of: 2 });
  expect(pieceOf(claude, [picture, picture], 1)).toMatchObject({ end: { y: 2, x: 34 } });
  const codex = screen("› [Image #1] antes", "", "• Listo", "", "› hola [Image #1]¦", "", "  GPT-6.2 Sol high");
  expect(pieceOf(codex, [picture], 0)).toEqual({ end: { y: 4, x: 17 }, keys: 1, spaced: false, of: 1 });
  const opencode = screen("  ┃  [Image 1] antes", "", "  ┃", "  ┃  hola [Image 1] fin¦", "  ┃", "  ┃  Build", "  ╹▀▀▀▀▀▀▀▀▀▀▀▀");
  expect(around(opencode)).toEqual([2, 5]);
  expect(pieceOf(opencode, [picture], 0)).toMatchObject({ end: { y: 3, x: 19 }, of: 1 });
  const both = screen("  ┃  [Image 1] y [PDF 1] fin¦");
  expect(pieceOf(both, [{ typed: "/tmp/a.pdf", kind: "pdf" }, picture], 0)).toMatchObject({ end: { y: 0, x: 24 }, keys: 1, of: 1 });
});

test("each file is told the number it has in the message, which may not begin at one nor go in order", () => {
  expect(numbersOf(screen(RULE, "❯ hola [Image #3][Image #2]¦", RULE), [picture, picture])).toEqual(["2", "3"]);
  expect(numbersOf(screen("❯ '/tmp/a.pdf' [Image #4]¦"), [{ typed: "'/tmp/a.pdf'", kind: "pdf" }, picture])).toEqual([null, "4"]);
  expect(numbersOf(screen("❯ [Image #4]¦"), [picture, picture])).toEqual([null, null]);
});

test("one that is no longer there is not looked for elsewhere, and between several nobody guesses", () => {
  expect(pieceOf(screen("› [Image #1] antes", "", "› hola¦"), [picture], 0)).toBeNull();
  expect(pieceOf(screen("› [Image #1]¦"), [picture, picture], 0)).toBe("unsure");
  // A menu over the message: what is behind it is not touched.
  expect(pieceOf(screen("  [Image #1]", "❯ 1. Yes¦", "  2. No"), [picture], 0)).toBeNull();
});

test("a path is found although it is broken in two lines, and takes as many keys as letters", () => {
  const typed = "'/tmp/una carpeta/manual.pdf'";
  const broken = screen(RULE, "❯ mira '/tmp/una", "  carpeta/manual.pdf' y [Image #1] dime¦", RULE);
  const given = [{ typed, kind: "pdf" }, picture];
  expect(pieceOf(broken, given, 0)).toEqual({ end: { y: 2, x: 21 }, keys: typed.length, spaced: true, of: 1 });
  expect(pieceOf(broken, given, 1)).toMatchObject({ end: { y: 2, x: 34 }, keys: 1 });
});

test("a picture is one step for the arrows, and a wide letter too", () => {
  const one = screen("❯ hola [Image #1] fin¦");
  expect(steps(one, { y: 0, x: 7 }, one)).toBe(5);
  expect(steps(one, one, { y: 0, x: 17 })).toBe(4);
  const wide: Screen = { y: 0, x: 6, cells: [["❯", " ", "漢", "", "字", "", " "]] };
  expect(steps(wide, { y: 0, x: 2 }, wide)).toBe(2);
  expect(compare({ y: 1, x: 0 }, { y: 0, x: 9 })).toBeGreaterThan(0);
});
