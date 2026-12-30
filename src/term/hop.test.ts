import { describe, expect, it } from "vitest";
import { headOf, hopDown, hopUp, type Inside, seenIn } from "./hop";

/** An agent with the whole screen, as Claude Code draws it: its row at the top only while there is something under. */
function agent(turns: [string, number][], pace = 2) {
  const text = turns.flatMap(([said, lines], n) => [`❯ ${said}`, ...(said.includes("largo") ? ["  y sigue en otra línea"] : []), "", ...Array.from({ length: lines }, (_, i) => `  ${n}.${i}`), ""]);
  const starts = text.flatMap((row, y) => (row.startsWith("❯") ? [y] : []));
  const [height, foot] = [20, ["─".repeat(20), "❯ borrador", "─".repeat(20), "  modo"]];
  const all = ["", " Agente", "", ...text];
  const at = starts.map((y) => y + 3);
  const end = Math.max(0, all.length - height);
  let top = end;
  let stop = false;
  const over = () => (top < end ? at.findLast((y) => y <= top) : undefined);
  const on: Inside = {
    rows: () => {
      const rows = Array.from({ length: height }, (_, y) => all[top + y] ?? "");
      const head = over();
      if (head !== undefined) rows[0] = all[head].includes("largo") ? `${all[head].slice(0, -2)}…` : all[head];
      return [...rows, ...foot];
    },
    wheel: (steps) => void (top = Math.max(0, Math.min(end, top + steps * pace))),
    press: () => void (top = Math.min(end, over() ?? top)),
    stopped: () => stop,
  };
  let landed: string | null = null;
  const up = async () => {
    const found = await hopUp(on, landed);
    landed = seenIn(on.rows());
    return found;
  };
  const down = async () => (await hopDown(on), (landed = seenIn(on.rows())));
  /** Which message is the first thing seen. */
  const here = () => at.indexOf(top);
  return { on, up, down, here, atEnd: () => top === end, halt: () => (stop = true) };
}

it("knows the message at the top", () => {
  expect(headOf("❯ hazlo ya")).toBe("hazlo ya");
  expect(headOf("> hazlo ya")).toBe("hazlo ya");
  expect(headOf("  ❯ no")).toBeNull();
  expect(headOf("")).toBeNull();
});

// They wait for what is drawn, as in the app: on a busy computer that takes longer.
describe.each([1, 2, 3])("with a wheel of %i lines", { timeout: 20_000 }, (pace) => {
  it("goes through all of them, one by one, up and down", async () => {
    const one = agent([["uno", 40], ["dos", 3], ["tres", 1], ["cuatro", 50], ["cinco", 40]], pace);
    for (const which of [4, 3, 2, 1, 0]) expect([await one.up(), one.here()]).toEqual([true, which]);
    expect(await one.up()).toBe(false);
    for (const which of [1, 2, 3, 4]) expect([await one.down(), one.here()][1]).toBe(which);
    await one.down();
    expect(one.atEnd()).toBe(true);
  });
  it("knows the ones of several lines, that are cut at the top", async () => {
    const one = agent([["largo primero", 30], ["largo segundo", 2], ["largo tercero", 40]], pace);
    for (const which of [2, 1, 0]) expect([await one.up(), one.here()]).toEqual([true, which]);
    for (const which of [1, 2]) expect([await one.down(), one.here()][1]).toBe(which);
  });
  it("tells apart the ones that say the same", async () => {
    const one = agent([["sigue", 40], ["sigue", 2], ["sigue", 40], ["sigue", 40]], pace);
    for (const which of [3, 2, 1, 0]) expect([await one.up(), one.here()]).toEqual([true, which]);
    for (const which of [1, 2, 3]) expect([await one.down(), one.here()][1]).toBe(which);
  });
});

it("leaves it where it is when somebody else moves it", async () => {
  const one = agent([["uno", 90], ["dos", 90]]);
  one.halt();
  await one.down();
  expect(await one.up()).toBe(false);
  expect(one.atEnd()).toBe(true);
});
