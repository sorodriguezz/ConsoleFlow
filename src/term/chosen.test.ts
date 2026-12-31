import { expect, test } from "vitest";
import { retint } from "./chosen";

const seen = (...params: number[]) => (retint(params, params.length, 0x39ff14), params.join(";"));
test("only the ground of a selection takes another colour", () => {
  expect(seen(48, 2, 25, 76, 127)).toBe("48;2;57;255;20");
  expect(seen(1, 38, 2, 255, 255, 255, 48, 2, 191, 220, 255)).toBe("1;38;2;255;255;255;48;2;57;255;20");
  for (const same of ["38;2;25;76;127", "48;2;25;76;128", "48;2;25;76", "38;5;48;2;25;76;127", "38;2;48;2;25;76;127"]) expect(seen(...same.split(";").map(Number))).toBe(same);
});
