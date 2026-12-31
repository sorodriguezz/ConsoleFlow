import { t } from "../lib/i18n";
import { type Doc, minutesOf } from "./document";

/** How answers are read, and with which letters. Kept with the rest of the settings. */
export type Mode = "original" | "smart" | "focus" | "quick";
/** What is wanted for the ones to come: `auto` looks at how long each one is. */
export type Wish = Mode | "auto";

export interface ReaderSettings {
  on: boolean;
  mode: Wish;
  /** Each session may have its own. */
  own: boolean;
  /** What `auto` counts, and from how many it is a long one. */
  autoBy: "words" | "lines" | "sections" | "minutes";
  autoFrom: number;
  font: "system" | "serif" | "mono";
  size: number;
  /** In letters. */
  width: number;
  line: number;
  /** Between paragraphs, in times the size of the letter. */
  gap: number;
  marks: boolean;
  colors: "theme" | "safe" | "none";
  index: boolean;
  fold: boolean;
  /** How much is seen of what is not being read, in the guided one. */
  dim: number;
  ruler: boolean;
}
export const READER: ReaderSettings = { on: false, mode: "original", own: true, autoBy: "words", autoFrom: 250, font: "system", size: 15, width: 72, line: 1.65, gap: 0.9, marks: true, colors: "theme", index: true, fold: true, dim: 0.35, ruler: false };

export const WISHES: Wish[] = ["original", "smart", "focus", "quick", "auto"];
export const wishName = (wish: Wish) =>
  ({
    original: t("Original", "Original"),
    smart: t("Lectura mejorada", "Enhanced reading"),
    focus: t("Lectura guiada", "Guided reading"),
    quick: t("Resumen rápido", "Quick summary"),
    auto: t("Automático", "Automatic"),
  })[wish];

const COUNT: Record<ReaderSettings["autoBy"], (doc: Doc) => number> = { words: (doc) => doc.words, lines: (doc) => doc.lines, sections: (doc) => doc.sections.length, minutes: minutesOf };
export const isLong = (doc: Doc, by: Pick<ReaderSettings, "autoBy" | "autoFrom">) => COUNT[by.autoBy](doc) >= by.autoFrom;

const FONTS: Record<ReaderSettings["font"], string> = { system: "var(--ui)", serif: 'ui-serif, "New York", Charter, "Iowan Old Style", Georgia, Cambria, serif', mono: "var(--mono)" };
export const styleOf = (s: ReaderSettings) =>
  ({ "--read-font": FONTS[s.font], "--read-size": `${s.size}px`, "--read-width": `${s.width}ch`, "--read-line": s.line, "--read-gap": `${s.gap}em`, "--read-dim": s.dim }) as React.CSSProperties;
