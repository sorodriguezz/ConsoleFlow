import { describe, expect, test } from "vitest";
import { setLanguage } from "./i18n";
import { nextAfter, sayWhen, shellFor, type When, wrongWhen } from "./schedule";

setLanguage("es", null);
const at = (text: string) => new Date(text).getTime();
// A Tuesday.
const now = at("2026-12-29T10:00:00");

describe("when it is its turn", () => {
  const daily = (time: string, days = [0, 1, 2, 3, 4, 5, 6]): When => ({ kind: "daily", time, days });
  test("once, and never again", () => {
    const when: When = { kind: "once", at: now + 5 };
    expect(nextAfter(when, now)).toBe(now + 5);
    expect(nextAfter(when, now + 5)).toBeNull();
  });
  test("each day: today if there is still time, or the next of its days", () => {
    expect(nextAfter(daily("10:30"), now)).toBe(at("2026-12-29T10:30:00"));
    expect(nextAfter(daily("10:00"), now)).toBe(at("2026-12-30T10:00:00"));
    expect(nextAfter(daily("09:00", [1]), now)).toBe(at("2027-01-04T09:00:00"));
    expect(nextAfter(daily("09:00", [2]), now)).toBe(at("2027-01-05T09:00:00"));
    expect(nextAfter(daily("09:00", []), now)).toBeNull();
  });
  test("every so often: it keeps its pace, and what was missed is not piled up", () => {
    const when: When = { kind: "every", count: 10, unit: "m" };
    expect(nextAfter(when, now)).toBe(now + 600_000);
    expect(nextAfter(when, now + 40, now)).toBe(now + 600_000);
    expect(nextAfter(when, now + 3_600_001, now)).toBe(now + 4_200_000);
  });
  test("what cannot be is said", () => {
    expect(wrongWhen({ kind: "once", at: now - 1 }, now)).toBe("Ese momento ya pasó.");
    expect(wrongWhen({ kind: "once", at: Number.NaN }, now)).toBe("Falta el día o la hora.");
    expect(wrongWhen(daily("25:00"), now)).toBe("Falta la hora.");
    expect(wrongWhen(daily("08:00", []), now)).toBe("Elige al menos un día.");
    expect(wrongWhen({ kind: "every", count: 1, unit: "s" }, now)).toBe("Entre 5 y 999.");
    expect(wrongWhen({ kind: "every", count: 5, unit: "s" }, now)).toBeNull();
  });
  test("as somebody would say it", () => {
    expect(sayWhen(daily("09:00"))).toBe("todos los días a las 09:00");
    expect(sayWhen(daily("09:00", [5, 1, 2, 3, 4]))).toBe("de lunes a viernes a las 09:00");
    expect(sayWhen(daily("09:00", [0, 3]))).toBe("mié, dom a las 09:00");
    expect(sayWhen({ kind: "every", count: 1, unit: "h" })).toBe("cada hora");
    expect(sayWhen({ kind: "every", count: 30, unit: "s" })).toBe("cada 30 s");
  });
});

test("each shell takes one command in its way", () => {
  const args = (program: string, own: string[] = []) => shellFor({ program, args: own }, "a && b");
  expect(args("/bin/zsh", ["-l"])).toEqual(["-l", "-i", "-c", "a && b"]);
  expect(args("C:\\Windows\\System32\\cmd.exe")).toEqual(["/d", "/c", "a && b"]);
  expect(args("C:\\pwsh.exe")[2]).toMatch(/^a && b\n/);
  expect(args("wsl.exe", ["-d", "Ubuntu"])).toEqual(["-d", "Ubuntu", "--", "sh", "-lc", "a && b"]);
  expect(args("/bin/sh")).toEqual(["-c", "a && b"]);
});
