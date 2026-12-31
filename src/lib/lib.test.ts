import type { UsageRow } from "./contracts";
import { until } from "./format";
import { agentIn, levelOf, mainWindows, modelName, summarize, tightest } from "./usage";
import { describe, expect, test } from "vitest";
import { readCsv } from "./csv";
import { duration } from "./format";
import { filter, score } from "./fuzzy";
import { ACTIONS, type Action, defaultKey, isReserved, keymap, keyOf, normal, showKey } from "./keys";
import { expand, usual, variables } from "./template";
import { drawPrompt, PIECES, PROMPT, promptColors, SCHEMES, STYLES } from "./prompt";
import { ACCENTS, contrast, DARK, distance, exportTheme, importTheme, LIGHT, palette, RAINBOW } from "./theme";
import { mixed, THEMES } from "./themes";

const press = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe("keys", () => {
  test.each([true, false])("no two actions share a key and none takes one from the shell (mac: %s)", (mac) => {
    const used = new Map<string, Action>();
    for (const action of Object.keys(ACTIONS) as Action[]) {
      const key = normal(defaultKey(action, mac), mac);
      if (!key) continue;
      expect(used.get(key), `${action} and ${used.get(key)} are both ${key}`).toBeUndefined();
      used.set(key, action);
      expect(isReserved(key), `${action} takes ${key}`).toBe(false);
      expect(key, "AltGr types letters").not.toMatch(/ctrl\+alt/);
    }
    expect(keymap({}, mac).size).toBe(used.size);
  });
  test("a press is told by its key, whatever letter comes out of it", () => {
    expect(keyOf(press("K", "KeyK", { metaKey: true, shiftKey: true }))).toBe("meta+shift+k");
    expect(keyOf(press("˚", "KeyK", { altKey: true }))).toBe("alt+k");
    expect(keyOf(press("л", "KeyK", { ctrlKey: true }))).toBe("ctrl+k");
    expect(keyOf(press("!", "Digit1", { metaKey: true, shiftKey: true }))).toBe("meta+shift+1");
    expect(keyOf(press("+", "Equal", { metaKey: true, shiftKey: true }))).toBe("meta+shift+=");
    expect(keyOf(press("Shift", "ShiftLeft", { shiftKey: true }))).toBe("");
    // An input method composing is not a shortcut.
    expect(keyOf(press("Process", "KeyA", { ctrlKey: true }))).toBe("");
  });
  test("a shell's keys cannot be taken", () => {
    for (const key of ["ctrl+c", "ctrl+d", "ctrl+r", "tab", "a", "shift+a", "enter"]) expect(isReserved(key), key).toBe(true);
    expect(isReserved("ctrl+shift+c")).toBe(false);
  });
  test("changing one frees the one it had", () => {
    const map = keymap({ "app.palette": "mod+p", "tab.new": "" }, true);
    expect(map.get("meta+p")).toBe("app.palette");
    expect(map.has("meta+k")).toBe(false);
    expect(map.has("meta+t")).toBe(false);
  });
  test("shown as each system writes them", () => {
    expect(showKey("mod+shift+k", true)).toBe("⌘⇧K");
    expect(showKey("mod+shift+k", false)).toBe("Ctrl+Shift+K");
  });
});

describe("themes", () => {
  const accents = [...ACCENTS.map((one) => one.id), "#777777", "#ffff00", "#000080"];
  test.each(THEMES)("text can be read with every accent, $id", (theme) => {
    for (const accent of accents)
      for (const high of [false, true]) {
        const p = palette(theme, accent, high);
        const least = high ? 7 : 4.5;
        for (const name of ["--dim", "--accent", "--ok", "--warn", "--bad"]) expect(contrast(p[name], p["--panel"]), `${accent} ${name} ${high}`).toBeGreaterThanOrEqual(least);
        expect(contrast(p["--text"], p["--active"]), `${accent} on active`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p["--text"], p["--accent-soft"]), `${accent} on soft`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p["--on-accent"], p["--accent-fill"]), `${accent} button`).toBeGreaterThanOrEqual(4.5);
      }
  });
  test.each(THEMES)("what is written over the rainbow can be read on all of it, $id", (theme) => {
    const ink = palette(theme, "neon-rainbow", false)["--on-accent"];
    for (const one of RAINBOW[theme.dark ? "dark" : "light"]) expect(contrast(one, ink), one).toBeGreaterThanOrEqual(4.5);
  });
  test("the terminal's colours can be read on its ground", () => {
    // Also with the colours of any other, which is how they are mixed.
    for (const theme of THEMES.flatMap((one) => [one, ...THEMES.filter((other) => other.dark === one.dark).map((other) => mixed(one, other))])) theme.ansi.forEach((color, at) => at !== 0 && expect(contrast(color, theme.ui.bg), `${theme.id} ${at}`).toBeGreaterThanOrEqual(3));
  });
  test("each has its own name, and says what it is", () => {
    expect(new Set(THEMES.map((one) => one.id)).size).toBe(THEMES.length);
    for (const one of THEMES) expect([one.dark, one.ansi.length], one.id).toEqual([one.family !== "light", 16]);
    for (const one of THEMES.filter((one) => one.family === "black")) expect(one.ui.bg).toBe("#000000");
  });
  test("one goes out and comes back the same", () => {
    expect(importTheme(exportTheme(LIGHT), "x")).toEqual({ ...LIGHT, id: "x" });
  });
  test("what is not a theme does not come in", () => {
    const raw = JSON.parse(exportTheme(DARK));
    const reading = (change: object) => () => importTheme(JSON.stringify({ ...raw, ...change }), "x");
    expect(reading({ ui: { ...raw.ui, bg: "url(https://x)" } })).toThrow("COLOR");
    expect(reading({ ansi: raw.ansi.slice(1) })).toThrow("FORMAT");
    expect(reading({ format: "other" })).toThrow("FORMAT");
    expect(reading({ ui: { ...raw.ui, text: raw.ui.bg } })).toThrow("CONTRAST");
    expect(() => importTheme("hola = 1", "x")).toThrow("FORMAT");
    expect(importTheme(JSON.stringify({ ...raw, name: "<b>Mío</b>", css: "body{}" }), "x")).toEqual({ ...DARK, id: "x", name: "bMíob" });
  });
});

describe("the prompt", () => {
  const all = THEMES.flatMap((theme) => ["theme", ...ACCENTS.map((one) => one.id)].flatMap((id) => SCHEMES.map((scheme) => ({ theme, id, scheme }))));
  test.each(["ribbon", "plain", "round", "badge"] as const)("%s can be read with every theme, accent and set of colours, and one piece is told from the next", (style) => {
    // Thousands of them: what is wrong is told at the end, and not asked one by one.
    const wrong: string[] = [];
    const check = (good: boolean, what: string) => good || wrong.push(what);
    for (const { theme, id, scheme } of all) {
      const c = promptColors(theme, id, false, { style, scheme });
      const where = `${theme.id} ${id} ${scheme}`;
      for (const [piece, { ground, ink, plain }] of Object.entries(c.pieces)) {
        check(contrast(ink, ground) >= 4.5, `${where} ${piece}`);
        check(contrast(plain, theme.ui.bg) >= 4.5, `${where} ${piece} plain`);
      }
      check(contrast(c.dirty, style === "plain" ? theme.ui.bg : style === "badge" ? c.card.ground : c.pieces.git.ground) >= 3, `${where} dirty`);
      if (style === "round" || style === "badge") continue;
      check(new Set(PIECES.map((piece) => c.pieces[piece].ground)).size === PIECES.length, `${where} grounds`);
      for (const piece of ["who", "git"]) check(distance(c.pieces[piece].ground, c.pieces.dir.ground) > 20, `${where} ${piece} beside the folder`);
    }
    expect(all.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  }, 30_000);
  test("says the same in every style, and nothing of what is not there", () => {
    const c = promptColors(DARK, "blue", false, PROMPT);
    for (const style of STYLES) {
      const text = (values: object) => drawPrompt({ ...PROMPT, style, pieces: ["git", "dir", "code"] }, c, { values, changed: 3, far: " ↑1" }).flat().map((one) => one.text).join("");
      expect(text({ dir: "tienda", git: "main", code: "2" }), style).toMatch(/main ↑1 ●3.*tienda.*✕ +2/);
      expect(text({ dir: "tienda" }), style).not.toMatch(/●|✕/);
    }
  });
});

describe("themes of other terminals", () => {
  test("Ghostty, with what it leaves out taken from the usual ones", () => {
    const theme = importTheme("# Nord\npalette = 0=#3b4252\npalette = 9=bf616a\nbackground = 2e3440\nforeground = #d8dee9\ncursor-color = #fff", "x");
    expect(theme).toMatchObject({ name: "Nord", dark: true, ui: { bg: "#2e3440", text: "#d8dee9" } });
    expect([theme.ansi[0], theme.ansi[8], theme.ansi[9], theme.ansi[1]]).toEqual(["#3b4252", "#3b4252", "#bf616a", DARK.ansi[1]]);
  });
  test("Alacritty: each colour in its section", () => {
    const theme = importTheme("[colors.primary]\nbackground = '#fafafa'\nforeground = '0x383a42'\n[colors.cursor]\nbackground = '#ff0000'\n[colors.normal]\nred = '#e45649' # rojo\n[colors.bright]\nred = '#ca1243'", "x");
    expect(theme).toMatchObject({ dark: false, ui: { bg: "#fafafa", text: "#383a42" } });
    expect([theme.ansi[1], theme.ansi[9]]).toEqual(["#e45649", "#ca1243"]);
  });
  test("iTerm2: its parts go from 0 to 1", () => {
    const one = (name: string, r: number, g: number, b: number) => `<key>${name} Color</key>\n<dict><key>Blue Component</key><real>${b}</real><key>Green Component</key><real>${g}</real><key>Red Component</key><real>${r}</real></dict>`;
    const theme = importTheme(`<?xml version="1.0"?><plist><dict>${one("Ansi 1", 1, 0, 0.5)}${one("Background", 0, 0, 0)}${one("Foreground", 1, 1, 1)}</dict></plist>`, "x");
    expect([theme.ui.bg, theme.ui.text, theme.ansi[1]]).toEqual(["#000000", "#ffffff", "#ff0080"]);
  });
});

describe("usage", () => {
  test("is yellow with 25 left and red with 10, by the number that is read", () => {
    expect([0, 74.4, 74.6, 75, 89.4, 89.6, 90, 100].map(levelOf)).toEqual(["calm", "calm", "warn", "warn", "warn", "bad", "bad", "bad"]);
  });

  const now = new Date(2026, 11, 25, 17, 30).getTime();
  const row = (daysAgo: number, hour: number, more: Partial<UsageRow> = {}): UsageRow => ({ hour: Math.floor(new Date(2026, 11, 25 - daysAgo, hour).getTime() / 3_600_000), agent: "claude", model: "claude-opus-5-6", input: 100, cached: 90, output: 10, prompts: 1, ms: 60_000, ...more });
  test("each day of the period is there, and what came before is only compared", () => {
    const usage = summarize([row(0, 9), row(6, 0), row(7, 23), row(20, 1), row(0, 9, { agent: "codex", model: "gpt", input: 1000 })], 7, null, now);
    expect(usage.days.map((day) => day.input)).toEqual([100, 0, 0, 0, 0, 0, 1100]);
    expect(usage.before?.input).toBe(100);
    expect(usage.hours[4][9]).toBe(120_000);
    expect(usage.models.map((one) => one.name)).toEqual(["gpt", "claude-opus-5-6"]);
  });
  test("with one agent chosen the list still has them all", () => {
    const usage = summarize([row(0, 9), row(1, 9, { agent: "codex", model: "gpt" })], 30, "codex", now);
    expect([usage.total.input, usage.models.length, usage.agents.length, usage.before]).toEqual([100, 1, 2, null]);
  });
  test("everything starts where the records do; nothing is one empty day", () => {
    expect(summarize([row(3, 9)], 0, null, now).days).toHaveLength(4);
    expect(summarize([], 0, null, now).days).toHaveLength(1);
  });
  test("a window that started again no longer counts", () => {
    const limit = (used: number, resetsAt: number | null) => ({ kind: "weekly" as const, scope: null, used, resetsAt, minutes: null });
    const plan = { id: "x", account: "", name: "x", plan: null, problem: null, detail: null, readAt: 0 };
    expect(tightest({ ...plan, limits: [limit(95, now - 1), limit(20, now + 1)] }, now)?.used).toBe(20);
    expect(tightest({ ...plan, limits: [] }, now)).toBeNull();
  });
  test("session and weekly readings stay visible in that order", () => {
    const week = { kind: "weekly" as const, scope: null, used: 67, resetsAt: null, minutes: null };
    const session = { ...week, kind: "session" as const, used: 5 };
    const model = { ...week, scope: "Model", used: 97 };
    const plan = { id: "x", account: "", name: "x", plan: null, problem: null, detail: null, readAt: 0 };
    expect(mainWindows({ ...plan, limits: [model, week, session] }, now)).toEqual([session, week]);
    expect(mainWindows({ ...plan, limits: [model] }, now)).toEqual([model]);
  });
  test("an agent typed by hand is known by its name", () => {
    expect(["claude", "FOO=1 codex --yolo", "/opt/bin/claude -c", "claude.exe", "echo claude", "claudia", ""].map(agentIn)).toEqual(["claude", "codex", "claude", "claude", null, null, null]);
  });
  test("names as people say them", () => {
    expect(["claude-opus-5-6", "claude-haiku-4-5-20251001", "claude-sonnet-5", "gpt-6.2-sol"].map(modelName)).toEqual(["Opus 5.6", "Haiku 4.5", "Sonnet 5", "gpt-6.2-sol"]);
    expect([until(90 * 60_000), until(97 * 3_600_000), until(10)]).toEqual(["1 h 30 min", "4 d 1 h", "1 min"]);
  });
});

test("fuzzy: accents do not matter and what matches whole goes first", () => {
  expect(score("sesion", "Sesión nueva")).not.toBeNull();
  expect(score("zz", "Ajustes")).toBeNull();
  expect(filter(["Dividir abajo", "Abrir archivo", "Ajustes"], "aj", (x) => x)[0]).toBe("Ajustes");
  expect(filter(["b", "a"], " ", (x) => x)).toEqual(["b", "a"]);
});

test("templates: a hole may say what it usually is", () => {
  const text = "curl {{url=http://localhost:{puerto}}} -p {{puerto=8080}} -p {{puerto=9}} {{ruta}}";
  expect(variables("ssh {{host}} -p {{ puerto = 22 }}")).toEqual(["host", "puerto"]);
  // The first one that says it is the one that counts.
  expect(usual("{{puerto=8080}} {{puerto=9}} {{ruta}} {{nada=}}")).toEqual({ puerto: "8080", nada: "" });
  expect(expand("-p {{puerto=8080}} {{ruta}}", {})).toBe("-p 8080 {{ruta}}");
  expect(expand("-p {{puerto=8080}}", { puerto: "1" })).toBe("-p 1");
  // One with braces inside is not a hole, and stays as it was.
  expect(expand(text, { ruta: "/x" })).toContain("{{url=http://localhost:{puerto}}}");
});
test("templates: only what is filled in changes", () => {
  expect(variables("scp {{archivo}} {{ destino }}:{{archivo}}")).toEqual(["archivo", "destino"]);
  expect(expand("echo {{a}} {{b}} $HOME", { a: "$(x) {{b}}" })).toBe("echo $(x) {{b}} {{b}} $HOME");
});

test("csv: quotes, breaks inside them and other separators", () => {
  expect(readCsv('a;b\r\n"x;1";"di ""eso""\nya"\n;\n')).toEqual([["a", "b"], ["x;1", 'di "eso"\nya'], ["", ""]]);
  expect(readCsv('"one,two,three";value\nname;7')).toEqual([["one,two,three", "value"], ["name", "7"]]);
  expect(readCsv("a,b")).toEqual([["a", "b"]]);
  expect(readCsv("a\n".repeat(50), 10)).toHaveLength(10);
});

test("durations", () => {
  expect([12, 59_000, 61_000, 3_720_000].map(duration)).toEqual(["12 ms", "59 s", "1 min 1 s", "1 h 2 min"]);
});

test("the week before is only compared with when the records cover it", () => {
  const now = new Date(2026, 5, 20, 12).getTime();
  const row = (days: number) => ({ hour: Math.floor((now - days * 86_400_000) / 3_600_000), agent: "claude", model: "m", input: 10, cached: 0, output: 1, prompts: 1, ms: 1000 });
  expect(summarize([row(1), row(9)], 7, null, now).before).toBeNull();
  expect(summarize([row(1), row(9), row(20)], 7, null, now).before?.input).toBe(10);
});
