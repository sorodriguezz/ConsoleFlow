import DOMPurify from "dompurify";
import { Marked } from "marked";

const marked = new Marked({ gfm: true, breaks: false });

/**
 * Markdown as safe HTML. What it cannot bring: scripts, styles, forms, frames, and anything that would
 * be asked to another server just by being looked at, pictures included.
 *
 * With `local`, a file of a project: what it names beside it is left in `data-local`, for whoever shows it to
 * bring it, and the language of its code in `data-lang`.
 */
export function renderMarkdown(text: string, local = false): string {
  // What some files begin with is data about them, and not a title between two lines.
  const body = local ? text.replace(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/, (_, data: string) => `~~~yaml\n${data}\n~~~\n\n`) : text;
  const clean = DOMPurify.sanitize(marked.parse(body, { async: false }), {
    ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "a", "input", "kbd", "sub", "sup", ...(local ? ["img", "details", "summary", "div", "span", "picture"] : [])],
    ALLOWED_ATTR: ["href", "align", "type", "checked", "disabled", "start", ...(local ? ["src", "alt", "width", "height", "class", "open"] : [])],
    ALLOWED_URI_REGEXP: local ? /^(?:(?:https?|mailto):|(?![a-z][a-z0-9+.-]*:|[\\/]{2}))/i : /^(?:https?|mailto):/i,
    RETURN_DOM_FRAGMENT: true,
  }) as DocumentFragment;
  for (const input of clean.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  if (local) tie(clean);
  const holder = document.createElement("div");
  holder.append(clean);
  return holder.innerHTML;
}

function tie(clean: DocumentFragment) {
  for (const one of clean.querySelectorAll("[class]")) {
    const name = one.tagName === "CODE" && /(?:^|\s)language-(\S+)/.exec(one.className)?.[1];
    one.removeAttribute("class");
    if (name) one.setAttribute("data-lang", name);
  }
  for (const picture of clean.querySelectorAll("img")) {
    const src = picture.getAttribute("src") ?? "";
    picture.removeAttribute("src");
    if (src && !/^(https?:|mailto:|[\\/]{2})/i.test(src)) picture.setAttribute("data-local", src);
    // One of another server is not asked for: its name stays.
    else picture.replaceWith(picture.alt);
  }
  for (const link of clean.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href") ?? "";
    if (/^(https?|mailto):/i.test(href)) continue;
    link.setAttribute("href", "#");
    link.setAttribute("data-local", href);
  }
}
