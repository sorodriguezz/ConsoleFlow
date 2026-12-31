import { t } from "../lib/i18n";
import { type Doc, sentences } from "./document";
import { inherited, type Meaning, meaningOf, titleOf } from "./meaning";

/**
 * A quick look made of the sentences of the answer, letter by letter, each one with the block it is from. No model takes part,
 * so it cannot say what the answer does not; what it can do is leave something out, and that is why it says how much.
 */
export type Group = "decisions" | "failed" | "problems" | "risks" | "pending" | "limits" | "done" | "changed" | "verified" | "next";
export interface Taken {
  text: string;
  block: number;
}
export interface Extract {
  /** How it begins to answer, or what it concludes. */
  main: Taken | null;
  groups: { id: Group; all: Taken[] }[];
  /** How many sentences are in it, and how many there were. */
  taken: number;
  of: number;
  /** Code and tables, which are not told here. */
  apart: number;
}

const GROUP: Record<Meaning, Group | null> = { decision: "decisions", failed: "failed", problem: "problems", risk: "risks", warn: "risks", pending: "pending", limit: "limits", done: "done", changed: "changed", verified: "verified", advice: "next", plan: "next", note: null };
/** What cannot be missed goes first, and is never cut (`ui`). */
export const GROUPS: Group[] = ["decisions", "failed", "problems", "risks", "pending", "limits", "done", "changed", "verified", "next"];
export const URGENT: Group[] = ["decisions", "failed", "risks", "pending", "limits"];
/** What is done or checked is so because the agent says it. */
export const groupName = (id: Group): string =>
  ({
    decisions: t("Decisiones que te pide", "Decisions it asks of you"),
    failed: t("Lo que falló", "What failed"),
    problems: t("Problemas encontrados", "Problems found"),
    risks: t("Riesgos y advertencias", "Risks and warnings"),
    pending: t("Pendiente", "Pending"),
    limits: t("Límites y sin comprobar", "Limits and not checked"),
    done: t("Dice que completó", "It says it completed"),
    changed: t("Dice que cambió", "It says it changed"),
    verified: t("Dice que comprobó", "It says it checked"),
    next: t("Recomienda o propone", "It recommends or proposes"),
  })[id];

/** Under one of these titles, a sentence is of it although it sounds like something else. */
const FIRM: Meaning[] = ["pending", "risk", "decision", "limit"];
const STRONG: Meaning[] = ["failed", "decision", "risk", "warn"];

export function extract(doc: Doc): Extract {
  const groups = new Map<Group, Taken[]>(GROUPS.map((id) => [id, []]));
  let of = 0;
  let taken = 0;
  let apart = 0;
  doc.blocks.forEach((block, at) => {
    if (block.kind === "heading" || doc.sections.some((one) => one.at === at)) return;
    if (block.kind === "code") return void apart++;
    if (block.kind === "table") apart++;
    const title = inherited(doc, at);
    for (const one of sentences(block)) {
      const own = meaningOf(one.said)?.is ?? null;
      // Of a table, only the rows that say that something is wrong.
      if (block.kind === "table" && !(own && STRONG.includes(own))) continue;
      of++;
      const is = title && FIRM.includes(title) && !(own && STRONG.includes(own)) ? title : (own ?? title);
      const group = is && GROUP[is];
      // `Pasos:` introduces the ones that come, and says nothing without them. `Añadí dos casos:` does say something.
      if (!group || (!own && /:$/.test(one.text))) continue;
      taken++;
      groups.get(group)?.push({ text: one.text, block: at });
    }
  });
  return { main: mainOf(doc), groups: GROUPS.map((id) => ({ id, all: groups.get(id) ?? [] })).filter((one) => one.all.length > 0), taken, of, apart };
}

function mainOf(doc: Doc): Taken | null {
  const concluded = doc.sections.find((one) => titleOf(one.title) === "end");
  const from = concluded ? concluded.at + 1 : 0;
  const at = doc.blocks.findIndex((block, i) => i >= from && (block.kind === "text" || block.kind === "item") && !doc.sections.some((one) => one.at === i));
  if (at < 0) return null;
  const all = sentences(doc.blocks[at]);
  // Its first sentence, and the next one when the first is only a word.
  const text = all.length > 1 && all[0].text.length < 24 ? doc.blocks[at].text.slice(all[0].from, all[1].to) : all[0]?.text;
  return text ? { text, block: at } : null;
}
export const quoted = (found: Extract, agent: string): string =>
  [
    t(`[Extracto de la respuesta de ${agent}: son frases suyas, y no están todas]`, `[Extract of the answer of ${agent}: they are its own sentences, and not all of them]`),
    ...(found.main ? ["", found.main.text] : []),
    ...found.groups.flatMap(({ id, all }) => ["", `${groupName(id)}:`, ...all.map((one) => `- ${one.text}`)]),
  ].join("\n");
