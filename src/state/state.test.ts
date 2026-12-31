import { describe, expect, test, vi } from "vitest";
import type { Notice } from "../lib/contracts";
import { equalize, focusAfter, keepEven, type Node, panesOf, parseNode, remove, resize, split } from "./layout";

vi.mock("./workspace", () => ({ listeners: {}, useWorkspace: { getState: () => ({}) } }));
vi.mock("./settings", () => ({ settings: () => ({}), useSettings: { getState: () => ({}) } }));
const { setLanguage } = await import("../lib/i18n");
const { describe: say, detailOf, isQuiet, notificationText, pendingOf } = await import("./attention");
const { mayKeep } = await import("./history");

setLanguage("es", null);
const pane = (id: string): Node => ({ type: "pane", pane: id });

describe("splits", () => {
  const three = split(split(pane("a"), "a", "b", "row", "1"), "b", "c", "row", "2");
  test("open beside the one they come from, and close leaving the room", () => {
    expect(panesOf(three)).toEqual(["a", "b", "c"]);
    expect(panesOf(split(three, "a", "x", "column", "3", true))).toEqual(["x", "a", "b", "c"]);
    expect(remove(three, "b")).toEqual({ type: "split", id: "1", dir: "row", ratio: 0.5, a: pane("a"), b: pane("c") });
    expect(remove(pane("a"), "a")).toBeNull();
    expect(remove(three, "zz")).toBe(three);
  });
  test("three in a row are thirds", () => {
    const even = equalize(three) as Extract<Node, { type: "split" }>;
    expect(even.ratio).toBeCloseTo(1 / 3);
    expect((even.b as typeof even).ratio).toBe(0.5);
  });
  test("a row nobody resized stays even, and one that was resized is respected", () => {
    const two = split(pane("a"), "a", "b", "row", "1");
    expect(keepEven(two, three)).toEqual(equalize(three));
    expect(keepEven(equalize(three), remove(equalize(three), "b") as Node)).toMatchObject({ ratio: 0.5 });
    const mine = resize(two, "1", 0.7);
    expect(keepEven(mine, split(mine, "b", "c", "row", "2"))).toMatchObject({ ratio: 0.7, b: { ratio: 0.5 } });
  });
  test("none can be made to disappear", () => {
    expect((resize(three, "1", 0) as { ratio: number }).ratio).toBe(0.1);
    expect((resize(three, "1", 7) as { ratio: number }).ratio).toBe(0.9);
  });
  test("closing one goes to the one before", () => {
    const left = remove(three, "b") as Node;
    expect(focusAfter(left, "b", ["a", "b", "c"])).toBe("a");
    expect(focusAfter(remove(three, "a") as Node, "a", ["a", "b", "c"])).toBe("b");
  });
  test("a saved one is read with suspicion", () => {
    const known = new Set(["a", "c"]);
    expect(parseNode(JSON.parse(JSON.stringify(three)), known)).toEqual({ type: "split", id: "1", dir: "row", ratio: 0.5, a: pane("a"), b: pane("c") });
    for (const wrong of [null, 3, "x", {}, { type: "split" }, { type: "pane", pane: 7 }]) expect(parseNode(wrong, known)).toBeNull();
    expect(parseNode({ type: "split", dir: "diagonal", ratio: "x", a: pane("a"), b: pane("c") }, known)).toMatchObject({ dir: "row", ratio: 0.5 });
  });
});

const notice = (over: Partial<Notice>): Notice =>
  ({ id: "n", projectId: "p", sessionId: "s", runId: "r", requestId: null, origin: "claude", kind: "permission", certainty: "structured", title: "Claude", request: null, fingerprint: null, blockId: null, state: "open", createdAt: 1, how: null, ...over }) as Notice;

describe("attention", () => {
  test("what needs an answer goes first, and then the oldest", () => {
    const all = [notice({ id: "1", kind: "finished", createdAt: 1 }), notice({ id: "2", createdAt: 9 }), notice({ id: "3", kind: "question", createdAt: 5 }), notice({ id: "4", state: "resolved" })];
    expect(pendingOf(all).map((n) => n.id)).toEqual(["3", "2", "1"]);
  });
  test("quiet hours go past midnight", () => {
    const at = (hour: number, minute = 0) => new Date(2026, 11, 25, hour, minute);
    const night = { quiet: { on: true, from: "22:00", to: "08:00" }, mutedUntil: 0 };
    expect([21, 22, 3, 8].map((hour) => isQuiet(night, at(hour)))).toEqual([false, true, true, false]);
    const nap = { quiet: { on: true, from: "14:30", to: "15:00" }, mutedUntil: 0 };
    expect([isQuiet(nap, at(14, 29)), isQuiet(nap, at(14, 30)), isQuiet(nap, at(15))]).toEqual([false, true, false]);
    expect(isQuiet({ ...night, quiet: { ...night.quiet, on: false } }, at(3))).toBe(false);
    expect(isQuiet({ quiet: { on: false, from: "", to: "" }, mutedUntil: at(12).getTime() }, at(11))).toBe(true);
  });
  test("outside the app, commands and paths are only said if the user asked for them", () => {
    const secret = "curl -H 'Authorization: x' /Users/ana/plan";
    const request = { tool: "Bash", action: secret, cwd: "/Users/ana", reason: null, diff: null, canRemember: false } as Notice["request"];
    for (const n of [notice({ request }), notice({ kind: "longCommand", origin: "shell", title: secret }), notice({ kind: "failed", origin: "shell", title: secret }), notice({ kind: "info", title: secret }), notice({ kind: "question", title: secret })]) {
      const said = JSON.stringify(notificationText(n, "Tienda", false));
      expect(said).not.toMatch(/curl|Users|Authorization/);
      expect(said).toContain("Tienda");
    }
    expect(notificationText(notice({ request }), "Tienda", true).body).toBe(secret);
    expect(notificationText(notice({ kind: "question", title: "¿Cuál?" }), "Tienda", true).body).toBe("¿Cuál?");
  });
  test("a notice names who asks, and not the tool or the question", () => {
    expect(say(notice({ title: "Bash" }))).toBe("Claude Code pide permiso");
    const asked = notice({ kind: "question", title: "¿Qué base de datos?" });
    expect([say(asked), detailOf(asked)]).toEqual(["Claude Code tiene una pregunta", "¿Qué base de datos?"]);
    expect(say(notice({ title: "Codex CLI", origin: "codex" }))).toBe("Codex CLI pide permiso");
    expect(detailOf(notice({ kind: "failed", title: "Claude Code" }))).toBe("");
  });
});

test("the history leaves out what the user leaves out", () => {
  expect(mayKeep("npm test", [])).toBe(true);
  for (const command of [" export X=1", "", "  "]) expect(mayKeep(command, [])).toBe(false);
  expect(mayKeep("vault read x", ["vault "])).toBe(false);
  expect(mayKeep("vaulted", ["vault "])).toBe(true);
});

describe("which agents are asked how much is left", () => {
  test("the ones in use and, once, the ones that are here and never said it", async () => {
    const { toAsk } = await import("./plans");
    const plan = (id: string, readAt: number) => ({ id, readAt }) as never;
    const here = ["claude", "codex", "agy"];
    const now = 10_000_000_000;
    expect(toAsk(new Set([null]), { plans: [], agentsHere: here }, now)).toEqual([]);
    expect(toAsk(new Set(["claude"]), { plans: [plan("claude", now), plan("codex", 0)], agentsHere: here }, now)).toEqual(["agy"]);
    expect(toAsk(new Set(["claude"]), { plans: [plan("claude", 0), plan("codex", 0), plan("agy", 0)], agentsHere: here }, now)).toEqual(["claude"]);
    expect(toAsk(new Set(["claude"]), { plans: [plan("claude", now)], agentsHere: ["claude"] }, now)).toEqual([]);
  });
});

describe("how an answer is shown", () => {
  test("what is chosen for it goes before its session, and its session before all", async () => {
    const { modeOf, wishOf } = await import("../reader/state");
    const { READER } = await import("../reader/looks");
    // Off until somebody turns it on.
    expect(READER).toMatchObject({ on: false, mode: "original" });
    const answer = { id: "a", at: 1, text: "corta" };
    const shown = { agent: "claude", conversation: "c", all: [answer], at: 0, modes: {}, live: true, picked: null };
    const pane = (reader?: string) => ({ reader }) as never;
    const s = { ...READER, mode: "quick" as const };
    expect([wishOf(pane(), s), wishOf(pane("focus"), s), wishOf(pane("focus"), { ...s, own: false })]).toEqual(["quick", "focus", "quick"]);
    expect(modeOf(shown, answer, "focus", s, false)).toBe("focus");
    expect(modeOf({ ...shown, modes: { a: "original" } }, answer, "focus", s, false)).toBe("original");
    expect(modeOf({ ...shown, modes: { b: "original" } }, answer, "focus", s, false)).toBe("focus");
    expect(modeOf(shown, answer, "auto", s, false)).toBe("original");
    expect(modeOf(shown, answer, "auto", { ...s, autoFrom: 1 }, false)).toBe("smart");
    expect(modeOf(shown, answer, "smart", s, true)).toBe("original");
  });
  test("it is of a terminal only if its end is there", async () => {
    const { isIn } = await import("../reader/state");
    const text = "# Listo\n\nCorregí **el cálculo** de los totales del carrito y todas las pruebas de la tienda pasan sin problemas.";
    expect(isIn("● Listo\n  Corregí el cálculo de los totales del\n  carrito y todas las pruebas de la\n│ tienda pasan sin problemas.\n❯ ", text)).toBe(true);
    expect(isIn("● Otra cosa que no tiene nada que ver con las pruebas de la tienda\n❯ ", text)).toBe(false);
    expect([isIn("● Hola\n❯", "Hola"), isIn("● Chao", "Hola"), isIn("lo que sea", "")]).toEqual([true, false, false]);
  });
});
