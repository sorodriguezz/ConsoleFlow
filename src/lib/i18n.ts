/**
 * The interface in Spanish and in English. Both are written where they are used, so one cannot be
 * changed and the other forgotten. What a command prints, and the commands themselves, are never
 * translated. English unless another one is chosen.
 */
export type Language = "es" | "en";
let current: Language = "en";

export const lang = (): Language => current;
export const t = (es: string, en: string): string => (current === "es" ? es : en);

export function setLanguage(choice: "auto" | Language, locale: string | null): Language {
  current = choice === "auto" ? (locale?.toLowerCase().startsWith("es") ? "es" : "en") : choice;
  if (typeof document !== "undefined") document.documentElement.lang = current;
  return current;
}
