import { beforeEach, expect, test, vi } from "vitest";
import type { RemoteEvent, RemoteScreen, ShareChoice } from "../src/lib/ipc";
import { renewRemote, screenOf, startRemote, stopRemote, useRemote } from "../src/state/remote";

const mock = vi.hoisted(() => ({
  frame: vi.fn(async (_ticket: string, _screen: unknown) => {}),
  terms: new Map<string, unknown>(),
  renew: vi.fn(async (_until: number) => {}),
  start: vi.fn(async (_ip: string, _port: number, _until: number, _choices: unknown[], _words: unknown, _hear: (event: RemoteEvent) => void) => ({ address: "127.0.0.1:2222", fingerprint: "SHA256:test" })),
  toast: vi.fn(),
  native: vi.fn(async () => true),
}));
vi.mock("../src/lib/ipc", () => ({ ipc: { remoteStart: mock.start, remoteStop: async () => {}, remoteFrame: mock.frame, remoteRenew: mock.renew, notifyNative: mock.native } }));
vi.mock("../src/term/term", () => ({ terms: mock.terms }));
vi.mock("../src/state/settings", () => ({ settings: () => ({ sshMinutes: 30 }) }));
vi.mock("../src/state/workspace", () => ({ toast: mock.toast, useWorkspace: { getState: () => ({ windowFocused: false }) } }));

type Look = { bold?: boolean; fg?: number; rgb?: number; hidden?: boolean };
/** A terminal of so many lines at the end of that text. A letter in capitals is red and bold. */
function made(all: string[], rows: number, more: { x?: number; y?: number; full?: boolean; look?: (letter: string) => Look } = {}) {
  const look = more.look ?? ((letter: string): Look => (/[A-Z]/.test(letter) ? { bold: true, fg: 1 } : {}));
  const cell = (letter: string) => {
    const { bold, fg, rgb, hidden } = look(letter);
    const no = () => 0;
    return { getWidth: () => 1, getChars: () => (letter === " " ? "" : letter), isInvisible: () => hidden ?? false, isBold: () => bold ?? false, isDim: no, isItalic: no, isUnderline: no, isInverse: no, isStrikethrough: no, isFgRGB: () => rgb !== undefined, isFgPalette: () => fg !== undefined, getFgColor: () => rgb ?? fg ?? 0, isBgRGB: no, isBgPalette: no, getBgColor: no };
  };
  const dispose = vi.fn();
  let write = () => {};
  const xterm = {
    rows,
    modes: { mouseTrackingMode: "none", bracketedPasteMode: true, applicationCursorKeysMode: false },
    buffer: { active: { type: more.full ? "alternate" : "normal", get baseY() { return all.length - rows; }, cursorX: more.x ?? 0, cursorY: more.y ?? rows - 1, getNullCell: () => ({}), getLine: (n: number) => (all[n] === undefined ? undefined : { length: all[n].length, getCell: (i: number) => cell(all[n][i]) }) } },
    onWriteParsed: (fn: () => void) => ((write = fn), { dispose }),
    onResize: () => ({ dispose }),
  };
  return { xterm: xterm as never, dispose, write: () => write(), snapshot: () => ({ phase: "running" }) };
}
const text = (screen: RemoteScreen) => screen.lines.map((runs) => runs.map(([text]) => text).join(""));
const choices: ShareChoice[] = [{ id: "pane", label: "Pane", access: "read" }];

beforeEach(async () => {
  await stopRemote();
  vi.useRealTimers();
  vi.clearAllMocks();
  mock.terms.clear();
});

test("the colours go apart from the text, and what is hidden does not go", () => {
  const { xterm } = made(["ab CD  ", "x*y"], 2, { look: (one) => (one === "*" ? { hidden: true } : one === "x" ? { rgb: 0x0102ff } : /[A-Z]/.test(one) ? { bold: true, fg: 1 } : {}) });
  expect(screenOf(xterm, 2, 0).lines).toEqual([[["ab ", ""], ["CD", "1;38;5;1"]], [["x", "38;2;1;2;255"], [" y", ""]]]);
});
test("a small phone follows the cursor, and goes up to the first line of the history and no further", () => {
  const { xterm } = made(["1", "2", "3", "4", "5", "6"], 4, { x: 1 });
  const at = (up: number) => { const one = screenOf(xterm, 2, up); return [...text(one), one.up, one.top]; };
  expect(at(0)).toEqual(["5", "6", 0, 2]);
  expect(at(1)).toEqual(["4", "5", 1, 2]);
  expect(at(99)).toEqual(["1", "2", 4, 2]);
  // One with more lines than the terminal.
  expect(text(screenOf(xterm, 6, 0))).toEqual(["3", "4", "5", "6", "", ""]);
});
test("a program with the whole screen has no history", () => {
  expect(screenOf(made(["1", "2", "3"], 2, { full: true }).xterm, 2, 5)).toMatchObject({ up: 0, full: true });
});

test("each phone is sent what it looks at, grouped, and nothing once it goes or its terminal is another", async () => {
  vi.useFakeTimers();
  const all = ["1", "2", "3", "4"];
  const pane = made(all, 2);
  mock.terms.set("pane", pane);
  await startRemote("127.0.0.1", 2222, choices);
  const hear = mock.start.mock.calls[0][5];
  const last = () => mock.frame.mock.calls.at(-1)! as [string, RemoteScreen];
  hear({ type: "in", session: 1, device: "iPhone", ip: "10.0.0.2" });
  expect(mock.toast).toHaveBeenCalled();
  expect(mock.native).toHaveBeenCalled();
  expect(mock.frame).not.toHaveBeenCalled();
  hear({ type: "look", session: 1, ticket: "a", id: "pane", rows: 2 });
  await vi.advanceTimersByTimeAsync(0);
  expect([last()[0], text(last()[1])]).toEqual(["a", ["3", "4"]]);
  expect(useRemote.getState().guests).toEqual([{ session: 1, device: "iPhone", ip: "10.0.0.2", looking: "pane" }]);
  for (let i = 0; i < 100; i++) pane.write();
  await vi.advanceTimersByTimeAsync(61);
  expect(mock.frame).toHaveBeenCalledTimes(2);
  // After a quiet moment the first one does not wait.
  await vi.advanceTimersByTimeAsync(100);
  pane.write();
  await vi.advanceTimersByTimeAsync(1);
  expect(mock.frame).toHaveBeenCalledTimes(3);
  // Up in the history, what arrives does not move what is being read.
  hear({ type: "scroll", ticket: "a", by: 1 });
  await vi.advanceTimersByTimeAsync(1);
  expect(text(last()[1])).toEqual(["2", "3"]);
  all.push("5", "6");
  pane.write();
  await vi.advanceTimersByTimeAsync(61);
  expect([text(last()[1]), last()[1].up]).toEqual([["2", "3"], 3]);
  hear({ type: "scroll", ticket: "a", by: null });
  await vi.advanceTimersByTimeAsync(1);
  expect(text(last()[1])).toEqual(["5", "6"]);
  // The same pane with another process.
  const sent = mock.frame.mock.calls.length;
  mock.terms.set("pane", made(["secret"], 1));
  pane.write();
  await vi.advanceTimersByTimeAsync(61);
  expect(mock.frame).toHaveBeenCalledTimes(sent);
  hear({ type: "leave", session: 1, ticket: "a" });
  expect(pane.dispose).toHaveBeenCalledTimes(2);
  await stopRemote();
  hear({ type: "in", session: 2, device: "late", ip: "" });
  expect(useRemote.getState()).toMatchObject({ server: null, guests: [] });
});

test("the time to type ends by itself, and can be renewed", async () => {
  vi.useFakeTimers();
  await startRemote("127.0.0.1", 2222, choices);
  expect(mock.start.mock.calls[0][2]).toBe(Date.now() + 30 * 60_000);
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(useRemote.getState().expired).toBe(true);
  await renewRemote();
  expect(mock.renew).toHaveBeenCalledWith(Date.now() + 30 * 60_000);
  expect(useRemote.getState().expired).toBe(false);
});
