import { expect, test } from "vitest";
import { around, chosenIn, compare, follow, placeIn, type Given, type Mark, NEW, pieceOf, type Screen, sentAt, sentText, steps } from "./message";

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

/** What is known after looking at each of them, one after another. */
const seen = (given: Given[], ...screens: Screen[]) => screens.reduce<Mark[]>((was, one) => follow(one, given, was), given.map(() => NEW));
const numbers = (all: Mark[]) => all.map((one) => (one.out ? "out" : one.number));

test("each file is told the number it has in the message, which may not begin at one nor go in order", () => {
  expect(numbers(seen([picture, picture], screen(RULE, "❯ hola [Image #3][Image #2]¦", RULE)))).toEqual(["2", "3"]);
  expect(numbers(seen([{ typed: "'/tmp/a.pdf'", kind: "pdf" }, picture], screen("❯ '/tmp/a.pdf' [Image #4]¦")))).toEqual([null, "4"]);
  expect(numbers(seen([picture, picture], screen("❯ [Image #4]¦")))).toEqual([null, null]);
});

test("one deleted in the message is out, the others stay, and undoing brings it back", () => {
  const two = [picture, picture];
  const both = screen("❯ [Image #2] y [Image #3]¦");
  expect(numbers(seen([picture], screen("❯ [Image #3]¦"), screen("❯ ¦")))).toEqual(["out"]);
  expect(numbers(seen(two, both, screen("❯ y [Image #3]¦")))).toEqual(["out", "3"]);
  expect(numbers(seen(two, both, screen("❯ [Image #2] y ¦")))).toEqual(["2", "out"]);
  expect(numbers(seen(two, both, screen("❯ ¦"), both))).toEqual(["2", "3"]);
  expect(numbers(seen(two, both, screen("❯ ¦"), screen("❯ [Image #3]¦")))).toEqual(["out", "3"]);
  // One more, after deleting the first.
  const left = [...seen(two, both, screen("❯ [Image #3]¦")), NEW];
  const three = [picture, picture, picture];
  expect(numbers(follow(screen("❯ [Image #3]¦"), three, left))).toEqual(["out", "3", null]);
  expect(numbers(follow(screen("❯ [Image #3][Image #4]¦"), three, left))).toEqual(["out", "3", "4"]);
});

test("in a program that counts again, the one that went was where the cursor is", () => {
  const two = [picture, picture];
  const both = screen("› [Image #1] y [Image #2]¦");
  expect(numbers(seen(two, both, screen("› ¦ y [Image #1]")))).toEqual(["out", "1"]);
  expect(numbers(seen(two, both, screen("› [Image #1] y ¦")))).toEqual(["1", "out"]);
});

test("one that has not arrived yet is not out, nor is any while there is something else in its place", () => {
  expect(seen([picture], screen("❯ ¦"), screen("❯ ¦"))).toEqual([NEW]);
  expect(numbers(seen([picture], screen("❯ [Image #1]¦"), screen("  Do you want it?", "❯ 1. Yes¦", "  2. No")))).toEqual(["1"]);
  const path = { typed: "/tmp/manual.pdf", kind: "pdf" };
  expect(numbers(seen([path], screen("❯ /tmp/manual.pdf ¦"), screen("❯ /tmp/manual.pd¦")))).toEqual(["out"]);
  expect(numbers(seen([path, path], screen("❯ /tmp/manual.pdf /tmp/manual.pdf ¦"), screen("❯ /tmp/manual.pdf ¦")))).toEqual([null, "out"]);
});

test("of those already sent with the same number, each is told from the last", () => {
  const rows = ["› [Image #1] uno", "", "• Veo [Image #1]", "", "› dos", "  [Image #1]", "", "› ahora"];
  expect(sentAt(rows, 7, 0, 2, "[Image #1]")).toBe(1);
  expect(sentAt(rows, 7, 5, 2, "[Image #1]")).toBe(0);
  expect(sentAt(rows, 7, 2, 6, "[Image #1]")).toBeNull();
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

test("what was sent is told from what is being written, from a menu and from what the agent says", () => {
  expect(sentText(["❯ arregla el borde, y que", "  la línea sea fina", "", "● Voy"], "")).toBe("arregla el borde, y que la línea sea fina");
  expect(sentText(["› uno", "• Veo", "", ""], "")).toBe("uno");
  expect(sentText(["> /model", "  ⎿  Set model", "", ""], "")).toBe("/model");
  for (const [rows, before] of [[["❯ a medias", RULE], RULE], [["❯ a medias", "  todavía", RULE], ""], [["❯ 1. Yes", "  2. No"], ""], [["❯", RULE], ""], [["  dijo > algo"], ""]] as [string[], string][]) expect(sentText(rows, before)).toBeNull();
});

test("what is chosen of the message is known by how to delete it, and what is not of it is left", () => {
  const one = screen("❯ antes de esto", RULE, "❯ hola que tal¦", RULE, "  auto mode on");
  const at = (y: number, a: number, b: number, to = y) => chosenIn(one, { y, x: a }, { y: to, x: b });
  expect(at(2, 7, 11)).toEqual({ start: { y: 2, x: 7 }, end: { y: 2, x: 11 }, keys: 4, more: 0, before: 5 });
  // All of the row, with the mark and what is empty after it.
  expect(at(2, 0, 70)).toMatchObject({ start: { x: 2 }, end: { x: 14 }, keys: 12, before: 1 });
  expect(at(2, 7, 9, 4)).toMatchObject({ end: { y: 2, x: 14 }, keys: 7 });
  expect(at(0, 2, 7)).toBeNull();
  expect(at(0, 2, 7, 2)).toBeNull();
  expect(at(4, 2, 7)).toBeNull();
  // Half of a picture is all of it, and one key.
  const picture = screen("❯ mira [Image #1] y¦");
  expect(chosenIn(picture, { y: 0, x: 10 }, { y: 0, x: 19 })).toMatchObject({ start: { y: 0, x: 7 }, keys: 3, before: 5 });
  // In two rows: the edge is not of it, and there may be a space where it was broken.
  const two = screen("❯ una linea que se", "  rompe aqui¦");
  expect(chosenIn(two, { y: 0, x: 16 }, { y: 1, x: 7 })).toMatchObject({ keys: 7, more: 1 });
  expect(chosenIn(screen("❯ 1. Yes¦"), { y: 0, x: 2 }, { y: 0, x: 5 })).toBeNull();
});

test("a click goes to the nearest place of the message, and out of it to none", () => {
  const one = screen("❯ antes", RULE, "❯ hola que tal¦", "  y mas", RULE, "  auto mode on");
  const at = (y: number, x: number) => placeIn(one, { y, x });
  expect([at(2, 7), at(2, 0), at(2, 60), at(3, 50)]).toEqual([{ y: 2, x: 7 }, { y: 2, x: 2 }, { y: 2, x: 14 }, { y: 3, x: 7 }]);
  expect([at(0, 3), at(5, 3)]).toEqual([null, null]);
  expect(placeIn(screen("❯ 1. Yes¦", "  2. No"), { y: 1, x: 3 })).toBeNull();
});
