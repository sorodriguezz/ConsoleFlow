/** Themes are data: colours and nothing else. An imported one cannot bring styles, addresses or code. */

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  ui: { bg: string; panel: string; text: string };
  /** The sixteen of the terminal, apart from the interface: black…white, then the bright ones. */
  ansi: string[];
  /** The one that goes with it, for whoever has not chosen another. Without it, its blue. */
  accent?: string;
}

export const DARK: Theme = {
  id: "dark",
  name: "ConsoleFlow",
  dark: true,
  ui: { bg: "#161617", panel: "#0c0c0d", text: "#ededee" },
  ansi: ["#2e2e31", "#ff6b6b", "#5bd08a", "#f0c05a", "#64a8ff", "#c792f5", "#56cfe0", "#cfcfd3", "#77777e", "#ff9191", "#84e3a8", "#f8d685", "#94c4ff", "#dab4fb", "#86e2ee", "#fafafa"],
  accent: "#5aa2ff",
};
export const LIGHT: Theme = {
  id: "light",
  name: "ConsoleFlow",
  dark: false,
  ui: { bg: "#ffffff", panel: "#f1f1f2", text: "#1a1a1c" },
  ansi: ["#1a1a1c", "#c4281f", "#14773a", "#8a5a00", "#1560c9", "#8431a8", "#0b7285", "#5f5f66", "#4c4c53", "#d23c33", "#1f8a47", "#996600", "#2a6fd6", "#9940bf", "#12808f", "#3b3b40"],
  accent: "#1560c9",
};

/** The accents, each for both grounds. A neon is one on black; on white it is the same colour, deep enough to be read. */
export const ACCENTS = [
  { id: "blue", dark: "#5aa2ff", light: "#1560c9" },
  { id: "violet", dark: "#b18cff", light: "#6b42c8" },
  { id: "turquoise", dark: "#3ecfb8", light: "#0b7a70" },
  { id: "amber", dark: "#f5b341", light: "#8f5b00" },
  { id: "pink", dark: "#ff85b8", light: "#b02a6f" },
  { id: "red", dark: "#ff7070", light: "#c4281f" },
  { id: "orange", dark: "#ff9455", light: "#b04a0c" },
  { id: "lime", dark: "#b6dc4e", light: "#4f6f00" },
  { id: "green", dark: "#5bd08a", light: "#14773a" },
  { id: "cyan", dark: "#4fd0f0", light: "#0b708c" },
  { id: "indigo", dark: "#8f9bff", light: "#4a4fd0" },
  { id: "magenta", dark: "#e58bff", light: "#9a2bb5" },
  { id: "graphite", dark: "#a7afbd", light: "#545c6b" },
  { id: "neon-blue", dark: "#2f8bff", light: "#0052d6" },
  { id: "neon-cyan", dark: "#00f0ff", light: "#00707a" },
  { id: "neon-green", dark: "#39ff14", light: "#1c7500" },
  { id: "neon-yellow", dark: "#f5f02a", light: "#6e6a00" },
  { id: "neon-orange", dark: "#ff7a1a", light: "#ad4500" },
  { id: "neon-pink", dark: "#ff2bd6", light: "#b8008f" },
  { id: "neon-purple", dark: "#bf5cff", light: "#7a0be0" },
  // All of them where there is room for it (`rainbow.css`); where only one fits, this one.
  { id: "neon-rainbow", dark: "#d46bff", light: "#8a1fd1" },
] as const;
/** In their order. What is written over them is read on any of them. */
export const RAINBOW = {
  dark: ["#ff4d6d", "#ff8a1f", "#f5e02a", "#39ff14", "#00e5ff", "#4d9bff", "#c065ff"],
  light: ["#c4281f", "#ad4500", "#6e6a00", "#1c7500", "#00707a", "#0052d6", "#7a0be0"],
};
export const isRainbow = (accent: string) => accent === "neon-rainbow";
/** What a sample of an accent is painted with. */
export const sampleOf = (id: string | undefined, theme: Pick<Theme, "dark" | "accent" | "ansi">): string => {
  const all = RAINBOW[theme.dark ? "dark" : "light"];
  return id && isRainbow(id) ? `conic-gradient(${all.join(", ")}, ${all[0]})` : accentOf(id, theme);
};

type Rgb = [number, number, number];
const HEX = /^#[0-9a-f]{6}$/i;
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hex = (color: number[]) => `#${color.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
/** `share` of the way from one colour to another. */
export const mix = (from: string, to: string, share: number) => {
  const [a, b] = [rgb(from), rgb(to)];
  return hex(a.map((channel, at) => channel + (b[at] - channel) * share));
};
/** How far apart two colours are, from 0 to 441. */
export const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((channel, at) => channel - rgb(b)[at]));
/** The colour, moved towards `ink` only as far as `ratio` against `ground` asks. */
export function readable(color: string, ground: string, ink: string, ratio: number): string {
  for (let step = 0; step <= 20; step++) {
    const mixed = mix(color, ink, step / 20);
    if (contrast(mixed, ground) >= ratio) return mixed;
  }
  return ink;
}

/** `theme` is the one of the theme, whichever it is. */
export function accentOf(id: string | undefined, theme: Pick<Theme, "dark" | "accent" | "ansi">): string {
  if (id && HEX.test(id)) return id.toLowerCase();
  const known = ACCENTS.find((accent) => accent.id === id);
  if (known) return theme.dark ? known.dark : known.light;
  return theme.accent ?? theme.ansi[4];
}

/** Everything the interface paints with, worked out from three colours and an accent. */
export function palette(theme: Theme, accent: string, highContrast: boolean): Record<string, string> {
  const { bg, panel } = theme.ui;
  const text = highContrast ? (theme.dark ? "#ffffff" : "#000000") : theme.ui.text;
  const base = accentOf(accent, theme);
  // The interface is written on the ground of the window and on the cards over it: it has to be read on both.
  const least = highContrast ? 7 : 4.5;
  const both = (color: string) => readable(readable(color, panel, text, least), bg, text, least);
  const onCard = (color: string) => readable(color, bg, text, least);
  const strong = both(base);
  const visible = readable(base, bg, text, 3);
  const [ink, away] = contrast(visible, "#ffffff") >= contrast(visible, "#0b0d11") ? ["#ffffff", "#000000"] : ["#0b0d11", "#ffffff"];
  const fill = readable(visible, ink, away, 4.5);
  const line = (share: number) => mix(bg, text, share);
  const [low, high] = luminance(bg) < luminance(panel) ? [bg, panel] : [panel, bg];
  // What floats is lighter than the lightest of the two; in the light, white.
  const raised = theme.dark ? mix(high, "#ffffff", 0.05) : mix(high, "#ffffff", 0.7);
  const veil = theme.dark ? high : low;
  // As much of the accent as lets what is written over it be read.
  let share = theme.dark ? 0.2 : 0.14;
  while (share > 0.02 && contrast(text, mix(veil, base, share)) < 4.5) share -= 0.02;
  const soft = mix(veil, base, share);
  return {
    "--bg": bg,
    "--panel": panel,
    "--raised": raised,
    // The same two steps over each of the grounds: the window's and the cards'.
    "--hover": mix(panel, text, theme.dark ? 0.07 : 0.045),
    "--active": mix(panel, text, theme.dark ? 0.12 : 0.09),
    "--ground-hover": mix(panel, text, theme.dark ? 0.07 : 0.045),
    "--ground-active": mix(panel, text, theme.dark ? 0.12 : 0.09),
    "--card-hover": mix(bg, text, theme.dark ? 0.055 : 0.04),
    "--card-active": mix(bg, text, theme.dark ? 0.105 : 0.08),
    "--text": text,
    // Over something already lit. Not the colour of a line, which in high contrast is nearly the one of the text.
    "--pressed": mix(panel, text, theme.dark ? 0.2 : 0.16),
    "--dim": both(mix(panel, text, highContrast ? 0.9 : 0.6)),
    "--line": line(highContrast ? 0.55 : theme.dark ? 0.075 : 0.09),
    "--line-strong": line(highContrast ? 0.8 : 0.2),
    "--thumb": theme.dark ? mix(veil, text, 0.17) : "#ffffff",
    "--lift": theme.dark ? "0 1px 2px rgb(0 0 0 / .35)" : "0 1px 3px rgb(0 0 0 / .14), 0 0 0 .5px rgb(0 0 0 / .06)",
    "--ink": text,
    "--on-ink": theme.dark ? low : high,
    "--accent": strong,
    "--accent-fill": fill,
    "--on-accent": ink,
    "--accent-soft": soft,
    "--ok": both(theme.dark ? "#5bd08a" : "#14773a"),
    "--warn": both(theme.dark ? "#f0c05a" : "#8a5a00"),
    "--bad": both(theme.dark ? "#ff6b6b" : "#c4281f"),
    // What an answer refers to, and what it proposes (`src/reader`).
    "--refers": both(theme.dark ? "#7db7ff" : "#1f5fbf"),
    "--plans": both(theme.dark ? "#c39bff" : "#7a3fc4"),
    // Drawn and not written: a yellow that can be read as text on white is brown.
    "--nearly": theme.dark ? "#ffcc33" : "#f0b400",
    "--over": theme.dark ? "#ff5a52" : "#e5342b",
    "--code-tag": onCard(theme.ansi[1]),
    "--code-string": onCard(theme.ansi[2]),
    "--code-number": onCard(theme.ansi[3]),
    "--code-name": onCard(theme.ansi[4]),
    "--code-keyword": onCard(theme.ansi[5]),
    "--code-type": onCard(theme.ansi[6]),
    "--add": mix(bg, theme.dark ? "#3fa35b" : "#37a054", theme.dark ? 0.22 : 0.15),
    "--del": mix(bg, theme.dark ? "#d0525a" : "#d5463d", theme.dark ? 0.22 : 0.13),
    "--shadow": theme.dark ? "0 0 0 1px rgb(0 0 0 / .5), 0 24px 64px -12px rgb(0 0 0 / .7)" : "0 24px 64px -16px rgb(0 0 0 / .28), 0 4px 12px rgb(0 0 0 / .06)",
  };
}

export function terminalTheme(theme: Theme, accent: string, highContrast: boolean) {
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  const colors: Record<string, string> = {};
  names.forEach((name, at) => {
    colors[name] = theme.ansi[at];
    colors[`bright${name[0].toUpperCase()}${name.slice(1)}`] = theme.ansi[at + 8];
  });
  const text = highContrast ? (theme.dark ? "#ffffff" : "#000000") : theme.ui.text;
  const base = accentOf(accent, theme);
  return {
    ...colors,
    background: theme.ui.bg,
    foreground: text,
    cursor: base,
    cursorAccent: theme.ui.bg,
    selectionBackground: mix(theme.ui.bg, base, theme.dark ? 0.38 : 0.28),
    scrollbarSliderBackground: `${text}26`,
    scrollbarSliderHoverBackground: `${text}40`,
    scrollbarSliderActiveBackground: `${text}59`,
  };
}

export const exportTheme = (theme: Theme) =>
  JSON.stringify({ format: "consoleflow-theme", version: 1, name: theme.name, dark: theme.dark, accent: theme.accent, ui: theme.ui, ansi: theme.ansi }, null, 2);

/** Takes from the file only what a theme is. Anything that is not a colour makes it not a theme. */
export function importTheme(text: string, id: string): Theme {
  const raw = text.trimStart().startsWith("{") ? (JSON.parse(text) as Record<string, unknown>) : fromTerminal(text);
  const ui = raw.ui as Record<string, unknown> | undefined;
  const color = (value: unknown): string => {
    if (typeof value !== "string" || !HEX.test(value)) throw new Error("COLOR");
    return value.toLowerCase();
  };
  if (raw.format !== "consoleflow-theme" || !ui || !Array.isArray(raw.ansi) || raw.ansi.length !== 16) throw new Error("FORMAT");
  const theme: Theme = {
    id,
    name: String(raw.name ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40) || "—",
    dark: raw.dark === true,
    ui: { bg: color(ui.bg), panel: color(ui.panel), text: color(ui.text) },
    ansi: raw.ansi.map(color),
    ...(raw.accent === undefined ? {} : { accent: color(raw.accent) }),
  };
  if (contrast(theme.ui.text, theme.ui.bg) < 4.5 || contrast(theme.ui.text, theme.ui.panel) < 4.5) throw new Error("CONTRAST");
  return theme;
}

/** The colours of a theme of Ghostty, Alacritty or iTerm2, told as one of ours. What is missing comes from the ones here. */
function fromTerminal(text: string): Record<string, unknown> {
  const found: { bg?: string; text?: string; ansi: (string | undefined)[] } = { ansi: Array<string | undefined>(16).fill(undefined) };
  const color = (value: string | undefined) => {
    const digits = /^["']?(?:#|0x)?([0-9a-f]{6})["']?$/i.exec(value?.trim() ?? "")?.[1];
    return digits && `#${digits}`;
  };
  if (text.includes("<plist")) {
    for (const [, name, dict] of text.matchAll(/<key>([^<]+) Color<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
      const part = (channel: string) => Number(new RegExp(`<key>${channel} Component</key>\\s*<(?:real|integer)>([\\d.eE+-]+)<`).exec(dict)?.[1] ?? Number.NaN) * 255;
      const parts = [part("Red"), part("Green"), part("Blue")];
      if (parts.some(Number.isNaN)) continue;
      const at = /^Ansi (\d+)$/.exec(name)?.[1];
      if (at !== undefined && Number(at) < 16) found.ansi[Number(at)] = hex(parts);
      else if (name === "Background") found.bg = hex(parts);
      else if (name === "Foreground") found.text = hex(parts);
    }
  } else {
    const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
    let section = "";
    for (const line of text.split("\n")) {
      section = /^\s*\[([\w.]+)\]/.exec(line)?.[1] ?? section;
      const [, key, value] = /^\s*([\w-]+)\s*=\s*(.+?)\s*$/.exec(line) ?? [];
      if (!key) continue;
      const slot = /^(\d+)\s*=\s*(.+)$/.exec(value);
      if (key === "palette" && slot && Number(slot[1]) < 16) found.ansi[Number(slot[1])] = color(slot[2]);
      else if (key === "background" && (section === "" || section === "colors.primary")) found.bg = color(value);
      else if (key === "foreground" && (section === "" || section === "colors.primary")) found.text = color(value);
      else if (section === "colors.normal" || section === "colors.bright") {
        const at = names.indexOf(key);
        if (at >= 0) found.ansi[at + (section === "colors.bright" ? 8 : 0)] = color(value.replace(/\s+#.*$/, ""));
      }
    }
  }
  if (!found.bg || !found.text) throw new Error("FORMAT");
  const dark = luminance(found.bg) < luminance(found.text);
  const usual = dark ? DARK : LIGHT;
  return {
    format: "consoleflow-theme",
    name: /^#+\s*(?:name:)?\s*([\w][\w .-]{1,38})\s*$/im.exec(text)?.[1] ?? "",
    dark,
    ui: { bg: found.bg, panel: mix(found.bg, found.text, dark ? 0.045 : 0.035), text: found.text },
    ansi: found.ansi.map((one, at) => one ?? found.ansi[at - 8] ?? usual.ansi[at]),
  };
}
