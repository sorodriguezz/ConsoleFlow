import { expect, test } from "vitest";
import { onlyOne } from "./resume";
import { wasCut } from "./workspace";

test("a conversation is of a terminal only when it can be of no other", () => {
  expect(onlyOne(["a"], [])).toBe("a");
  expect(onlyOne(["a", "b"], ["b", null])).toBe("a");
  expect(onlyOne(["a", "b"], [null])).toBeNull();
  expect(onlyOne(["a"], ["a"])).toBeNull();
  expect(onlyOne([], [])).toBeNull();
});
test("leaving an agent is not the same as losing it", () => {
  // Left, given up with Ctrl+C, or not said.
  expect([0, 130, null].map((exit) => wasCut(exit, true))).toEqual([false, false, false]);
  // Killed, or its terminal gone.
  expect([129, 137, 143].map((exit) => wasCut(exit, false))).toEqual([true, true, true]);
  // It failed: `claude --nada` does too, and there was no conversation there.
  expect([wasCut(1, true), wasCut(1, false)]).toEqual([true, false]);
});
