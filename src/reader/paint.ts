import DOMPurify from "dompurify";
import type { Token } from "marked";
import { type Block, marked } from "./document";
import type { Mark } from "./meaning";

/**
 * A part of an answer as something to look at. What it says is not trusted: it is only text with some shape, without styles,
 * scripts, pictures or anything that is asked to a server. What is added to help reading goes in attributes, and never among
 * its words.
 */
const COMMAND = /^(?:\$ |(?:sudo|git|gh|npm|npx|pnpm|yarn|bun|node|deno|python3?|pip3?|uv|cargo|rustup|go|make|docker|kubectl|brew|apt|curl|ssh|cd|ls|cat|rm|mv|cp|mkdir|claude|codex|agy|opencode|gemini)\s)/;
const FILE = /^(?:~?\/|\.{1,2}\/)?[\w@.+-]+(?:\/[\w@.+ -]+)*\.[A-Za-z]\w{0,9}(?::\d+(?:[:-]\d+)?)?$|^(?:~?\/|\.{1,2}\/)[\w@.+-]+(?:\/[\w@.+-]+)*\/?$/;
const CALL = /^[\w$.:#]+(?:<[^>]*>)?\([^)]*\)$/;
export const refOf = (code: string) => (COMMAND.test(code) ? "command" : FILE.test(code) ? "file" : CALL.test(code) ? "call" : null);

function shaped(part: Token): DocumentFragment {
  const clean = DOMPurify.sanitize(marked.parser([part]), {
    ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "a", "input"],
    ALLOWED_ATTR: ["href", "align", "type", "checked", "disabled", "start", "class", "data-raw"],
    ALLOW_DATA_ATTR: false,
    // Without a scheme it is something of the project, for whoever shows it to look for.
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|(?![a-z][a-z0-9+.-]*:|[\\/]{2}))/i,
    RETURN_DOM_FRAGMENT: true,
  }) as DocumentFragment;
  for (const one of clean.querySelectorAll("[class]")) {
    const name = one.tagName === "CODE" && /(?:^|\s)language-(\S+)/.exec(one.className)?.[1];
    one.removeAttribute("class");
    if (name) one.setAttribute("data-lang", name);
  }
  for (const link of clean.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? "";
    // Where it goes is seen before going.
    link.title = href;
    if (/^(https?|mailto):/i.test(href)) continue;
    link.dataset.file = href;
    link.setAttribute("href", "#");
  }
  for (const code of clean.querySelectorAll<HTMLElement>("code:not(pre code)")) {
    const ref = refOf(code.textContent ?? "");
    if (ref) code.dataset.ref = ref;
  }
  return clean;
}

/** With its blocks numbered as in the document: the first one of this part is `from`. */
export function paint(part: Token, from: number, blocks: Block[], marks: Mark[]): DocumentFragment {
  const piece = shaped(part);
  // What an item says goes apart from the list it has inside.
  for (const item of piece.querySelectorAll("li")) {
    const own = document.createElement("div");
    own.append(...[...item.childNodes].filter((node) => !["UL", "OL"].includes(node.nodeName)));
    item.prepend(own);
  }
  const all = part.type === "list" ? [...piece.querySelectorAll<HTMLElement>("li > div:first-child")] : [piece.firstElementChild as HTMLElement | null];
  all.forEach((element, i) => {
    if (!element || part.type === "hr") return;
    element.dataset.n = String(from + i);
    const mark = marks.find((one) => one.block === from + i);
    if (mark) say(element, blocks[from + i], mark);
  });
  return piece;
}

/** Its words that say it, in its colour. When they are not all together, the mark at its side is enough. */
function say(element: HTMLElement, block: Block, mark: Mark) {
  element.dataset.is = mark.is;
  const words = block.text.slice(mark.from, mark.to);
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let gone = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const at = node.data.indexOf(words, Math.max(0, mark.from - gone - 3));
    if (at >= 0 && gone + node.length >= mark.from) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + words.length);
      return range.surroundContents(Object.assign(document.createElement("span"), { className: "reader-key" }));
    }
    gone += node.length;
  }
}
