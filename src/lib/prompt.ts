import type { Paint, PromptColors } from "./contracts";
import { t } from "./i18n";
import { contrast, distance, mix, palette, readable, type Theme } from "./theme";

/** How the app's own prompt looks. The shells draw it (`src-tauri/src/prompt.rs`); here it is only described. */
export const STYLES = ["ribbon", "round", "slant", "fade", "pills", "plain", "dots", "brackets", "words"] as const;
export const PIECES = ["who", "dir", "git", "env", "jobs", "took", "code", "clock"] as const;
export const SIGNS = { chevron: "❯", angle: "›", arrow: "➜", thin: "→", double: "»", dollar: "$", lambda: "λ", dot: "●" } as const;
export const SCHEMES = ["accent", "vivid", "soft", "gray"] as const;
export type PromptStyle = (typeof STYLES)[number];
export type PromptPiece = (typeof PIECES)[number];
export type PromptScheme = (typeof SCHEMES)[number];
export interface PromptChoice {
  /** `stock`: only where the shell still has the one it came with. */
  when: "stock" | "always" | "never";
  style: PromptStyle;
  scheme: PromptScheme;
  /** The folder alone, with the one above it, or whole. */
  path: "name" | "short" | "full";
  twoLines: boolean;
  /** Joins the two lines. Only when there are two. */
  frame: boolean;
  gap: boolean;
  icons: boolean;
  /** How many files changed, and how far from the remote. */
  count: boolean;
  sign: keyof typeof SIGNS;
  /** In the order they are drawn. */
  pieces: PromptPiece[];
}
export const PROMPT: PromptChoice = { when: "stock", style: "ribbon", scheme: "accent", path: "short", twoLines: false, frame: false, gap: false, icons: true, count: true, sign: "chevron", pieces: ["dir", "git", "env", "jobs", "took", "code"] };

const STRIPS: PromptStyle[] = ["ribbon", "round", "slant", "fade"];

export function promptColors(theme: Theme, accent: string, highContrast: boolean, { style, scheme }: Pick<PromptChoice, "style" | "scheme">): PromptColors {
  const p = palette(theme, accent, highContrast);
  const { bg } = theme.ui;
  const [text, dim, bad, warn, main] = [p["--text"], p["--dim"], p["--bad"], p["--warn"], p["--accent"]];
  const least = highContrast ? 7 : 4.5;
  const [, , green, yellow, blue, magenta, cyan] = theme.ansi;
  const step = (share: number) => mix(bg, text, theme.dark ? share : share * 0.75);
  const on = (ground: string) => (contrast("#ffffff", ground) >= contrast("#0b0d11", ground) ? "#ffffff" : "#0b0d11");
  const bare = (color: string) => readable(color, bg, text, least);
  const gray = (share: number, plain = dim): Paint => ({ ground: step(share), ink: text, plain });
  const full = (color: string): Paint => ({ ground: color, ink: on(color), plain: bare(color) });
  const soft = (color: string): Paint => {
    const ground = mix(bg, color, theme.dark ? 0.28 : 0.24);
    return { ground, ink: readable(color, ground, text, least), plain: bare(color) };
  };
  // Each its own, and nothing of nearly the colour of the folder. Whoever is left without one goes in grey.
  const used = [main];
  const own = (paint: (color: string) => Paint, liked: string) => {
    const color = [liked, blue, magenta, yellow, green, cyan].find((one) => used.every((other) => distance(one, other) > (other === main ? 85 : 0)));
    if (!color) return gray(0.3);
    used.push(color);
    return paint(color);
  };
  const colored = (paint: (color: string) => Paint) => ({ dir: paint(main), git: own(paint, green), who: own(paint, magenta), env: own(paint, yellow), jobs: own(paint, cyan), took: gray(0.24), code: paint(bad), clock: gray(0.16) });
  // No two greys are the same: whichever goes beside whichever, where one ends is seen.
  const grays = { who: gray(0.19), git: gray(0.13, text), env: gray(0.25), jobs: gray(0.29), took: gray(0.17), clock: gray(0.22) };
  const pieces: Record<PromptPiece, Paint> =
    scheme === "vivid" ? colored(full)
    : scheme === "soft" ? colored(soft)
    : scheme === "gray" ? { ...grays, dir: { ground: mix(bg, text, 0.82), ink: bg, plain: text }, code: full(bad) }
    : { ...grays, dir: full(main), code: full(bad) };
  // Over a colour of its own the mark of what changed is written like the rest; over a grey, or nothing, it stands out.
  const grounded = STRIPS.includes(style) || style === "pills";
  const dirty = !grounded ? warn : scheme === "accent" ? readable(warn, pieces.git.ground, text, 3) : pieces.git.ink;
  return { pieces, dim, dirty: scheme === "gray" && !grounded ? text : dirty, sign: scheme === "gray" ? text : main, failed: bad };
}

/** The ends and joins, drawn as shapes: between two letters there would be a line of light. */
export type Shape = "round-start" | "round-end" | "arrow" | "slant-start" | "slant-end" | "fade-start" | "fade-end" | "guide-start" | "guide-end";
const ENDS: Partial<Record<PromptStyle, [start: Shape, join: Shape, end: Shape]>> = {
  ribbon: ["round-start", "arrow", "arrow"],
  round: ["round-start", "round-end", "round-end"],
  slant: ["slant-start", "slant-end", "slant-end"],
  fade: ["fade-start", "arrow", "fade-end"],
};
const ICONS: Record<PromptPiece, string> = { who: "\uf007", dir: "\uf07b", git: "\ue725", env: "\uf1b2", jobs: "\uf013", took: "\uf252", code: "✕", clock: "\uf017" };
/** Without them a number alone would say nothing. */
const ALWAYS: PromptPiece[] = ["git", "code", "jobs"];

export interface Stretch {
  text: string;
  color: string;
  ground?: string;
  bold?: boolean;
  shape?: Shape;
}
export interface Sample {
  values: Partial<Record<PromptPiece, string>>;
  changed?: number;
  far?: string;
}

/** The same drawing as the shells', for the settings to show it. */
export function drawPrompt(choice: PromptChoice, c: PromptColors, { values, changed = 0, far = "" }: Sample): Stretch[][] {
  const { style, twoLines, icons } = choice;
  const words: Record<PromptPiece, string> = { who: "", dir: t("en ", "in "), git: t("rama ", "on "), env: t("con ", "with "), jobs: t("en segundo plano ", "in background "), took: t("tardó ", "took "), code: t("falló con ", "failed with "), clock: t("a las ", "at ") };
  const ends = ENDS[style];
  const frame = twoLines && choice.frame;
  const line: Stretch[] = frame ? [{ text: "", shape: "guide-start", color: c.dim }, { text: " ", color: c.dim }] : [];
  const shown = choice.pieces.filter((piece) => values[piece]);
  shown.forEach((piece, at) => {
    const { ground, ink, plain } = c.pieces[piece];
    const icon = icons || (style !== "words" && ALWAYS.includes(piece)) ? `${ICONS[piece]} ` : "";
    const said = `${icon}${values[piece]}${piece === "git" && choice.count ? far : ""}`;
    const mark = piece === "git" && changed ? ` ●${choice.count ? changed : ""}` : "";
    if (ends) {
      const next = shown[at + 1];
      if (!at) line.push({ text: "", shape: ends[0], color: ground });
      line.push({ text: ` ${said}`, color: ink, ground }, { text: mark, color: c.dirty, ground }, { text: " ", color: ink, ground });
      line.push({ text: "", shape: next ? ends[1] : ends[2], color: ground, ground: next && c.pieces[next].ground });
      if (!next) line.push({ text: " ", color: ink });
    } else if (style === "pills") {
      line.push({ text: "", shape: "round-start", color: ground }, { text: said, color: ink, ground }, { text: mark, color: c.dirty, ground }, { text: "", shape: "round-end", color: ground }, { text: " ", color: ink });
    } else {
      if (style === "dots" && at) line.push({ text: "· ", color: c.dim });
      if (style === "brackets") line.push({ text: "[", color: c.dim });
      if (style === "words") line.push({ text: words[piece], color: c.dim });
      line.push({ text: said, color: plain, bold: piece === "dir" }, { text: mark, color: c.dirty });
      line.push({ text: style === "brackets" ? "] " : " ", color: c.dim });
    }
  });
  const sign: Stretch = { text: `${SIGNS[choice.sign]} `, color: values.code ? c.failed : c.sign };
  const lines = twoLines ? [line, [...(frame ? [{ text: "", shape: "guide-end" as const, color: c.dim }] : []), sign]] : [ends && shown.length ? line : [...line, sign]];
  return lines.map((one) => one.filter((part) => part.text || part.shape));
}
