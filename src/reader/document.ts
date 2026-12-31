import { Marked, type Token, type Tokens } from "marked";

/**
 * An answer as a document: its blocks, in their order and with their own words, and the sections they are in. It is
 * derived from the text and never takes its place: whoever wants the answer has it apart, as it was written.
 */

const escape = (text: string) => text.replace(/[&<>"]/g, (one) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[one] as string);

/** What looks like HTML in an answer is something it says, and it is read as it is written. A picture is its name and where
 *  it is: looking at an answer asks nobody for anything. */
export const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html: ({ text, block }) => (block ? `<p data-raw="">${escape(text.trimEnd())}</p>` : escape(text)),
    image: ({ text, href }) => `<a href="${escape(href)}">${escape(text || href)}</a>`,
  },
});

export interface Block {
  kind: "heading" | "text" | "item" | "code" | "table" | "quote";
  /** Of a heading, from 1 to 6. */
  level: number;
  /** Its own words, without what is nested in it. */
  text: string;
  /** The same, letter by letter, with what is written as code hidden: a file called `error.ts` is not an error. */
  said: string;
  /** Which part it is of, in `parts`. */
  part: number;
}
export interface Section {
  /** The block of its title. */
  at: number;
  /** The one after its last. */
  end: number;
  level: number;
  title: string;
}
export interface Doc {
  /** The parts it is painted by. The blocks of each one go in the order in which they are found in it. */
  parts: Token[];
  blocks: Block[];
  sections: Section[];
  words: number;
  lines: number;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const HIDDEN = "\u00a7";

/** The words of a piece, as they are seen. The lists inside are of others. */
function wordsOf(tokens: Token[] | undefined, hide: boolean): string {
  return (tokens ?? [])
    .map((token): string => {
      if (token.type === "list" || token.type === "checkbox") return "";
      if (token.type === "br") return "\n";
      if (token.type === "codespan" || token.type === "code") return hide ? HIDDEN.repeat(token.text.length) : token.text;
      if (token.type === "image") return token.text || token.href;
      if (token.type === "space") return "";
      if ("tokens" in token && token.tokens?.length) return wordsOf(token.tokens, hide);
      return ("text" in token ? String(token.text) : token.raw).replace(/&(amp|lt|gt|quot|#39);/g, (one) => ENTITIES[one]);
    })
    .join("");
}

/** The colours and the bells of a terminal, in what was selected there. */
// biome-ignore lint: they are control characters on purpose
export const plain = (text: string) => text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])/g, "").replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

export function read(text: string): Doc {
  const all = marked.lexer(plain(text));
  const parts = all.filter((token) => token.type !== "space" && token.type !== "def");
  const blocks: Block[] = [];
  const add = (kind: Block["kind"], part: number, tokens: Token[] | undefined, level = 0) => blocks.push({ kind, level, part, text: wordsOf(tokens, false), said: wordsOf(tokens, true) });
  const list = (one: Tokens.List, part: number) => {
    for (const item of one.items) {
      add("item", part, item.tokens);
      for (const inner of item.tokens) if (inner.type === "list") list(inner as Tokens.List, part);
    }
  };
  parts.forEach((token, part) => {
    if (token.type === "heading") add("heading", part, token.tokens, token.depth);
    else if (token.type === "list") list(token as Tokens.List, part);
    else if (token.type === "code") add("code", part, [token]);
    else if (token.type === "blockquote") add("quote", part, token.tokens);
    else if (token.type === "table") {
      const { header, rows } = token as Tokens.Table;
      const row = (cells: Tokens.TableCell[], hide: boolean) => cells.map((cell) => wordsOf(cell.tokens, hide)).join(" · ");
      const every = (hide: boolean) => [header, ...rows].map((cells) => row(cells, hide)).join("\n");
      blocks.push({ kind: "table", level: 0, part, text: every(false), said: every(true) });
    } else if (token.type !== "hr") add("text", part, "tokens" in token && token.tokens ? token.tokens : [token]);
  });
  return { parts, blocks, sections: sectionsOf(blocks, parts), words: blocks.reduce((sum, block) => sum + (block.text.match(/\S+/g)?.length ?? 0), 0), lines: text.split("\n").filter((line) => line.trim()).length };
}

/** A line that is all in bold, or a short one that ends in a colon with something under it, is a title for whoever wrote it. */
function isTitle(block: Block, token: Token): boolean {
  if (block.kind !== "text" || block.text.length > 70 || block.text.includes("\n")) return false;
  const inside = "tokens" in token ? (token.tokens ?? []) : [];
  return inside.length === 1 && inside[0].type === "strong";
}

function sectionsOf(blocks: Block[], parts: Token[]): Section[] {
  let titles = blocks.flatMap((block, at) => (block.kind === "heading" ? [{ at, level: block.level, title: block.text }] : []));
  if (titles.length === 0) titles = blocks.flatMap((block, at) => (isTitle(block, parts[block.part]) ? [{ at, level: 2, title: block.text.replace(/:$/, "") }] : []));
  return titles.map((one, i) => ({ ...one, end: titles.slice(i + 1).find((next) => next.level <= one.level)?.at ?? blocks.length }));
}
/** The innermost one a block is in. */
export const sectionOf = (doc: Doc, at: number) => doc.sections.findLast((one) => one.at <= at && at < one.end) ?? null;

/** In minutes, at a quiet pace for something technical. */
export const minutesOf = (doc: Doc) => doc.words / 200;

/** The sentences of a block, with where each one is. */
export function sentences({ text, said }: Pick<Block, "text" | "said">): { from: number; to: number; text: string; said: string }[] {
  const out: { from: number; to: number; text: string; said: string }[] = [];
  let from = 0;
  const cut = (to: number) => {
    const [before, after] = [text.slice(from, to).search(/\S/), text.slice(from, to).trimEnd().length];
    if (before >= 0) out.push({ from: from + before, to: from + after, text: text.slice(from + before, from + after), said: said.slice(from + before, from + after) });
    from = to;
  };
  // Not after a number nor an initial: `1. ` and `v1.2` do not end anything.
  for (const { index, 0: end } of said.matchAll(/[.!?…]+[)"'»”*]*\s+(?=[\p{Lu}\d¿¡"«“(§`])|\n+/gu)) {
    if (/(^|\s)(\d+|\p{Lu}|p\. ?ej|ej|etc|e\.g|i\.e|vs)\.\s*$/iu.test(said.slice(from, index + 1)) && end.trim() === ".") continue;
    cut(index + end.length);
  }
  cut(text.length);
  return out;
}
