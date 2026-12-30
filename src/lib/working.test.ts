import { describe, expect, test } from "vitest";
import { canInterrupt, plainTitle, spinner, titleSpins } from "./working";

describe("whether an agent is at work", () => {
  test("by its title", () => {
    expect(["⠇ tienda", "⠂ Arregla el pago", "✦  Working… (tienda)"].map(titleSpins)).toEqual([true, true, true]);
    expect(["✳ Claude Code", "Saluda | tienda", "◇  Ready (tienda)", "", "tienda ⠇"].map(titleSpins)).toEqual([false, false, false, false, false]);
    expect(["⠇ tienda", "✳ Claude Code", "◐ Arregla el pago", "Saluda | tienda"].map(plainTitle)).toEqual(["tienda", "Claude Code", "Arregla el pago", "Saluda | tienda"]);
  });
  test("by what turns on its screen", () => {
    expect(spinner(["> como me llamo", "⣷ Generating...", "esc to cancel"])).toBe("⣷");
    expect(spinner(["✻ Cogitating… (3s)"])).toBe("✻");
    // Finished, a list, and a mark with nothing beside it.
    expect(spinner(["✻ Cogitated for 1s · done 12:31 am", "* uno", "· dos", "⣷", "¡Hola! ¿En qué te ayudo?"])).toBe("");
  });
  test("by offering to interrupt it, which is not to cancel a question", () => {
    expect(canInterrupt(["Working (3s • esc to interrupt)"])).toBe(true);
    expect(canInterrupt(["■■■⬝⬝  esc interrupt"])).toBe(true);
    expect(canInterrupt(["enter to confirm · esc to cancel", "description to interrupt"])).toBe(false);
  });
});
