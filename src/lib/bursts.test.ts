import { describe, expect, it } from "vitest";
import { bitsOf, type Cell, drawnOf, TYPING } from "./bursts";

const row = (text: string): Cell[] => [...text].map((chars, x) => ({ chars, x, y: 0, width: 1 }));
const text = (cells: Cell[]) => cells.map((one) => one.chars).join("");

describe("what is typed", () => {
  it("is found once it is drawn, though the rest is still on its way", () => {
    expect(text(drawnOf([..."ab"], row("% ab")))).toBe("ab");
    expect(text(drawnOf([..."abc"], row("% ab")))).toBe("ab");
    expect(drawnOf([..."ab"], row("% ab")).map((one) => one.x)).toEqual([2, 3]);
  });
  it("is not said when it is not drawn", () => {
    expect(drawnOf([..."clave"], row("Password: "))).toEqual([]);
    expect(drawnOf([..."clave"], row("Password: ***"))).toEqual([]);
    expect(drawnOf([], row("abc"))).toEqual([]);
  });
  it("leaves something of each kind, and more with more strength", () => {
    const of = (kind: (typeof TYPING)[number], level: number) => bitsOf(kind, { x: 0, y: 0, width: 8, height: 18 }, level, { accent: "#fff", many: ["#f00", "#0f0"] });
    expect(of("none", 1)).toEqual([]);
    for (const kind of TYPING.slice(1)) expect(of(kind, 1).length, kind).toBeGreaterThan(0);
    expect(of("fire", 2).length).toBeGreaterThan(of("fire", 0.5).length);
  });
});
