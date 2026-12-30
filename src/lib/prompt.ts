import type { Paint, PromptColors } from "./contracts";
import { t } from "./i18n";
import { contrast, distance, mix, palette, readable, type Theme } from "./theme";

/** How the app's own prompt looks. The shells draw it (`src-tauri/src/prompt.rs`); here it is only described. */
export const STYLES = ["ribbon", "round", "fade", "pills", "slant", "pixel", "badge", "underline", "plain", "dots", "brackets", "words"] as const;
export const PIECES = ["who", "dir", "git", "env", "jobs", "took", "code", "clock"] as const;
export const SIGNS = { chevron: "❯", angle: "›", arrow: "➜", thin: "→", double: "»", dollar: "$", lambda: "λ", dot: "●" } as const;
/** Sets of their own, whatever the theme is: of the folder, the branch, who, the environment and what is in the background. */
export const SETS = {
  neon: ["#ff2bd6", "#00e5ff", "#f5f02a", "#39ff14", "#a855ff"],
  sunset: ["#ff6b4a", "#c2408f", "#ffb84d", "#7a3fa8", "#ff8fa3"],
  ocean: ["#1b6fd1", "#19b5c9", "#0b3f7a", "#5fd6b4", "#7ea8f0"],
  forest: ["#2f7d4f", "#b8c04a", "#7a5a35", "#1f5a5a", "#8fc79a"],
  candy: ["#ff7ab8", "#8f7bff", "#5fd3f5", "#ffd166", "#7be0ad"],
  ember: ["#d9381e", "#ff9f1c", "#7f1d1d", "#ffd23f", "#b45309"],
  ice: ["#8ecdf7", "#4a7fc1", "#d3e9f7", "#6fb7c9", "#a8b6e6"],
  berry: ["#8e2de2", "#e0457b", "#4b2a86", "#f28ab2", "#5b6ee1"],
  retro: ["#d65d0e", "#98971a", "#458588", "#d79921", "#b16286"],
  pastel: ["#a7c7f9", "#b8e6c1", "#e3c4f5", "#fbe3a6", "#f9bfc4"],
} as const;
export const SCHEMES = ["accent", "tones", "vivid", "soft", "gray", ...(Object.keys(SETS) as (keyof typeof SETS)[]), "own"] as const;
/** The ones that have a colour somebody can choose. */
export const COLORED = ["dir", "git", "who", "env", "jobs"] as const;
export type PromptStyle = (typeof STYLES)[number];
export type PromptPiece = (typeof PIECES)[number];
export type PromptScheme = (typeof SCHEMES)[number];
export interface PromptChoice {
  /** `stock`: only where the shell still has the one it came with. */
  when: "stock" | "always" | "never";
  style: PromptStyle;
  scheme: PromptScheme;
  /** Of `COLORED`, for the scheme `own`. */
  own: string[];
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
export const PROMPT: PromptChoice = { when: "stock", style: "ribbon", scheme: "accent", own: [...SETS.candy], path: "short", twoLines: false, frame: false, gap: false, icons: true, count: true, sign: "chevron", pieces: ["dir", "git", "env", "jobs", "took", "code"] };

/** One strip from end to end: with one line its point is already the sign. */
export const STRIPS: PromptStyle[] = ["ribbon", "round", "fade"];

export function promptColors(theme: Theme, accent: string, highContrast: boolean, { style, scheme, own: chosen = PROMPT.own }: Pick<PromptChoice, "style" | "scheme"> & Partial<Pick<PromptChoice, "own">>): PromptColors {
  const p = palette(theme, accent, highContrast);
  const { bg } = theme.ui;
  const [text, dim, bad, warn, main] = [p["--text"], p["--dim"], p["--bad"], p["--warn"], p["--accent"]];
  const least = highContrast ? 7 : 4.5;
  const [, , green, yellow, blue, magenta, cyan] = theme.ansi;
  const step = (share: number) => mix(bg, text, theme.dark ? share : share * 0.75);
  // In the middle neither is far enough: there it is plain black.
  const on = (ground: string) => ["#ffffff", "#0b0d11"].filter((ink) => contrast(ink, ground) >= 4.5).sort((a, b) => contrast(b, ground) - contrast(a, ground))[0] ?? "#000000";
  // The text of some themes is not enough over a ground that is not theirs.
  const over = (ink: string, ground: string) => (contrast(ink, ground) >= 4.5 ? ink : on(ground));
  const bare = (color: string) => readable(color, bg, text, least);
  const gray = (share: number, plain = dim): Paint => ({ ground: step(share), ink: over(text, step(share)), plain });
  const full = (color: string): Paint => ({ ground: color, ink: on(color), plain: bare(color) });
  const soft = (color: string): Paint => {
    const ground = mix(bg, color, theme.dark ? 0.28 : 0.24);
    return { ground, ink: over(readable(color, ground, text, least), ground), plain: bare(color) };
  };
  // With a red accent what failed is a darker red, or it would be one with the folder.
  const wrong = distance(bad, main) > 20 ? bad : mix(bad, "#000000", 0.35);
  // Each its own, and nothing of nearly the colour of the folder. Whoever is left without one goes in a grey no other has.
  const used = [main, wrong];
  const spare = [0.3, 0.35, 0.4, 0.45, 0.5, 0.55];
  const own = (paint: (color: string) => Paint, liked: string) => {
    const color = [liked, blue, magenta, yellow, green, cyan].find((one) => used.every((other) => distance(one, other) > (other === main ? 85 : 0)) && distance(paint(one).ground, paint(main).ground) > 20);
    if (!color) return gray(spare.splice(Math.max(0, spare.findIndex((share) => distance(step(share), paint(main).ground) > 20)), 1)[0]);
    used.push(color);
    return paint(color);
  };
  const colored = (paint: (color: string) => Paint) => ({ dir: paint(main), git: own(paint, green), who: own(paint, magenta), env: own(paint, yellow), jobs: own(paint, cyan), took: gray(0.24), code: paint(wrong), clock: gray(0.16) });
  const set = ([dir, git, who, env, jobs]: readonly string[]) => ({ dir: full(dir), git: full(git), who: full(who), env: full(env), jobs: full(jobs), took: gray(0.24), code: full(wrong), clock: gray(0.16) });
  // The accent, from itself towards the ground.
  const tone = (share: number) => {
    const ground = mix(main, bg, share);
    return { ground, ink: on(ground), plain: bare(mix(main, text, share * 0.6)) };
  };
  const tones = { dir: tone(0), git: tone(0.3), who: tone(0.5), env: tone(0.6), jobs: tone(0.68), took: gray(0.24), code: full(wrong), clock: gray(0.16) };
  // No two greys are the same: whichever goes beside whichever, where one ends is seen.
  const grays = { who: gray(0.19), git: gray(0.13, text), env: gray(0.25), jobs: gray(0.29), took: gray(0.17), clock: gray(0.22) };
  const painted: Record<PromptPiece, Paint> =
    scheme === "vivid" ? colored(full)
    : scheme === "soft" ? colored(soft)
    : scheme === "gray" ? { ...grays, dir: { ground: mix(bg, text, 0.82), ink: over(bg, mix(bg, text, 0.82)), plain: text }, code: full(wrong) }
    : scheme === "tones" ? tones
    : scheme === "own" ? set(COLORED.map((_, at) => (/^#[0-9a-f]{6}$/i.test(chosen[at] ?? "") ? chosen[at] : PROMPT.own[at])))
    : scheme in SETS ? set(SETS[scheme as keyof typeof SETS])
    : { ...grays, dir: full(main), code: full(wrong) };
  // Over a colour of its own the mark of what changed is written like the rest; over a grey, or nothing, it stands out.
  const card = gray(0.12);
  // All in one ground, where each is told by its own colour.
  const one = (paint: Paint): Paint => ({ ...paint, ground: step(0.15), ink: readable(paint.plain, step(0.15), text, 4.5) });
  // Beside the card, the grey ones would be one with it.
  const apart = (paint: Paint): Paint => (distance(paint.ground, card.ground) > 12 ? paint : { ...gray(0.34), plain: paint.plain });
  const pieces = style === "round" || style === "badge" ? (Object.fromEntries(PIECES.map((piece) => [piece, (style === "round" ? one : apart)(painted[piece])])) as Record<PromptPiece, Paint>) : painted;
  const grounded = STRIPS.includes(style) || style in SHAPED || style === "badge";
  const under = style === "badge" ? card.ground : pieces.git.ground;
  const dirty = !grounded ? warn : scheme === "accent" || style === "badge" || style === "round" ? readable(warn, under, text, 3) : pieces.git.ink;
  return { pieces, card, dim: style === "round" ? readable(dim, step(0.15), text, 3) : dim, dirty: scheme === "gray" && !grounded ? text : dirty, sign: scheme === "gray" ? text : main, failed: bad };
}

/** The ends and joins, drawn as shapes: between two letters there would be a line of light. */
export type Shape = "round-start" | "round-end" | "arrow" | "slant-start" | "slant-end" | "pixel-start" | "pixel-end" | "fade-start" | "fade-end" | "bar-join" | "guide-start" | "guide-end";
const ENDS: Partial<Record<PromptStyle, [start: Shape, join: Shape, end: Shape]>> = {
  ribbon: ["round-start", "arrow", "arrow"],
  round: ["round-start", "bar-join", "round-end"],
  fade: ["fade-start", "fade-end", "fade-end"],
};
/** One for each piece, and apart. */
const SHAPED: Partial<Record<PromptStyle, [start: Shape, end: Shape]>> = { pills: ["round-start", "round-end"], slant: ["slant-start", "slant-end"], pixel: ["pixel-start", "pixel-end"] };
const ICONS: Record<PromptPiece, string> = { who: "\uf007", dir: "\uf07b", git: "\ue725", env: "\uf1b2", jobs: "\uf013", took: "\uf252", code: "✕", clock: "\uf017" };
/** Without them a number alone would say nothing. */
const ALWAYS: PromptPiece[] = ["git", "code", "jobs"];

export interface Stretch {
  text: string;
  color: string;
  ground?: string;
  bold?: boolean;
  shape?: Shape;
  under?: boolean;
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
  const shaped = SHAPED[style];
  const frame = twoLines && choice.frame;
  const line: Stretch[] = frame ? [{ text: "", shape: "guide-start", color: c.dim }, { text: style === "dots" ? "" : " ", color: c.dim }] : [];
  const shown = choice.pieces.filter((piece) => values[piece]);
  shown.forEach((piece, at) => {
    const { ground, ink, plain } = c.pieces[piece];
    // Said with words, its drawing would say it twice.
    const icon = (style === "words" ? icons && piece === "code" : icons || ALWAYS.includes(piece)) ? `${ICONS[piece]} ` : "";
    const said = `${icon}${values[piece]}${piece === "git" && choice.count ? far : ""}`;
    const mark = piece === "git" && changed ? ` ●${choice.count ? changed : ""}` : "";
    if (ends) {
      const next = shown[at + 1];
      if (!at) line.push({ text: "", shape: ends[0], color: ground });
      line.push({ text: ` ${said}`, color: ink, ground }, { text: mark, color: c.dirty, ground }, { text: " ", color: ink, ground });
      line.push({ text: "", shape: next ? ends[1] : ends[2], color: next && ends[1] === "bar-join" ? c.dim : ground, ground: next && c.pieces[next].ground });
      if (!next) line.push({ text: " ", color: ink });
    } else if (style === "badge") {
      line.push({ text: ` ${icon}`, color: ink, ground }, { text: ` ${said.slice(icon.length)}`, color: c.card.ink, ground: c.card.ground }, { text: mark, color: c.dirty, ground: c.card.ground }, { text: " ", color: ink, ground: c.card.ground }, { text: " ", color: ink });
    } else if (shaped) {
      line.push({ text: "", shape: shaped[0], color: ground }, { text: said, color: ink, ground }, { text: mark, color: c.dirty, ground }, { text: "", shape: shaped[1], color: ground }, { text: " ", color: ink });
    } else {
      const under = style === "underline";
      if (style === "dots") line.push({ text: "─┤ ", color: c.dim });
      if (style === "brackets") line.push({ text: "[", color: c.dim });
      if (style === "words") line.push({ text: words[piece], color: c.dim });
      line.push({ text: said, color: plain, bold: piece === "dir", under }, { text: mark, color: c.dirty, under });
      line.push({ text: style === "brackets" ? "] " : style === "dots" ? " ├─" : under ? "  " : " ", color: c.dim });
    }
  });
  const sign: Stretch = { text: `${SIGNS[choice.sign]} `, color: values.code ? c.failed : c.sign };
  if (style === "dots" && !twoLines && shown.length) line.push({ text: " ", color: c.dim });
  const lines = twoLines ? [line, [...(frame ? [{ text: "", shape: "guide-end" as const, color: c.dim }] : []), sign]] : [ends && shown.length ? line : [...line, sign]];
  return lines.map((one) => one.filter((part) => part.text || part.shape));
}
