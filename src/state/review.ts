import { create } from "zustand";
import { t } from "../lib/i18n";

/** What is said about lines of a change, until it is given to the agent. By repository, and only while the app
 *  is open. */
export interface Remark {
  id: string;
  root: string;
  path: string;
  /** The line it had, in the file as it is now, or as it was if it is one that goes. */
  line: number;
  gone: boolean;
  /** The line itself: it says which one it was when the numbers have moved. */
  code: string;
  text: string;
}
export const useReview = create<{ all: Remark[] }>(() => ({ all: [] }));

export const remark = (one: Omit<Remark, "id">) => useReview.setState((s) => ({ all: [...s.all, { ...one, id: crypto.randomUUID() }] }));
export const unremark = (id: string) => useReview.setState((s) => ({ all: s.all.filter((one) => one.id !== id) }));
export const clearReview = (root: string) => useReview.setState((s) => ({ all: s.all.filter((one) => one.root !== root) }));

/** All of them as one message: where, which line and what about it. */
export function reviewText(all: Remark[]): string {
  const sorted = [...all].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const lines = sorted.map((one) => `${one.path}:${one.line}${one.gone ? ` ${t("(línea quitada)", "(removed line)")}` : ""}\n> ${one.code.trim()}\n${one.text.trim()}`);
  return `${t("Revisé los cambios. Corrige esto:", "I reviewed the changes. Please address this:")}\n\n${lines.join("\n\n")}\n`;
}
