import { expect, test } from "vitest";
import { brief, stopwatch } from "../lib/format";
import { loadSettings, repaints, useSettings } from "./settings";

const now = useSettings.getState();
const change = (over: object) => ({ ...now, settings: { ...now.settings, ...over } });

test("a panel that got wider or what is left of a plan paints no terminal again", () => {
  for (const over of [{ sidebarWidth: 300 }, { sidebar: !now.settings.sidebar }, { inspector: true }, { editorShare: 0.3 }, { plans: [] }, { versions: { at: 1, latest: {}, told: {} } }]) expect(repaints(change(over), now)).toBe(false);
});
test("a colour, a letter or the prompt does, and so does asking for it", () => {
  for (const over of [{ accent: "red" }, { theme: "light" }, { fontSize: 20 }, { cursorBlink: !now.settings.cursorBlink }, { prompt: { ...now.settings.prompt } }, { sidebarWidth: 1, motion: "less" }]) expect(repaints(change(over), now)).toBe(true);
  expect(repaints({ ...now }, now)).toBe(true);
  expect(repaints(change({}), now)).toBe(true);
  expect(repaints({ ...now, projectAccent: "red" }, now)).toBe(true);
  expect(repaints({ ...now, systemDark: !now.systemDark }, now)).toBe(true);
});
test("the time at work runs as a clock", () => {
  expect([7_000, 760_000, 3_725_000, -5].map(stopwatch)).toEqual(["0:07", "12:40", "1:02:05", "0:00"]);
  expect(brief(760_000)).toBe("12 min");
});
test("an effect that was changed for another is the new one for who had it", () => {
  for (const [had, has] of [["wave", "lightning"], ["trail", "fireworks"], ["fire", "fire"]]) {
    loadSettings({ typeEffect: had }, "es");
    expect(useSettings.getState().settings.typeEffect).toBe(has);
  }
  loadSettings({ flashLook: "corners" }, "es");
  expect(useSettings.getState().settings.flashLook).toBe("meteors");
});
