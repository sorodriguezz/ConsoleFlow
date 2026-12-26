import DOMPurify from "dompurify";
import { Marked } from "marked";

const marked = new Marked({ gfm: true, breaks: false });

/**
 * Markdown as safe HTML. What it cannot bring: scripts, styles, forms, frames, and anything that would
 * be asked to another server just by being looked at, pictures included.
 */
export function renderMarkdown(text: string): string {
  const clean = DOMPurify.sanitize(marked.parse(text, { async: false }), {
    ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "a", "input", "kbd", "sub", "sup"],
    ALLOWED_ATTR: ["href", "align", "type", "checked", "disabled", "start"],
    ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i,
    RETURN_DOM_FRAGMENT: true,
  }) as DocumentFragment;
  for (const input of clean.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  const holder = document.createElement("div");
  holder.append(clean);
  return holder.innerHTML;
}
