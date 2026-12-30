/** Whether an agent that says nothing to the app is at work, from what it shows to whoever looks at it. */

/** A braille spinner in front of the title: Codex and Claude Code. The star is Gemini's. */
const TITLE = /^\s*[\u2801-\u28ff✦]/u;
export const titleSpins = (title: string) => TITLE.test(title);
/** The title without what turns in front of it: the app has its own mark for that. */
export const plainTitle = (title: string) => title.replace(/^\s*[\u2801-\u28ff✦✳◇◐◓◑◒]\s*/u, "");

/** The one of Antigravity and others: braille, and then what it is doing. */
const BRAILLE = /^[\s│┃|]*([\u2801-\u28ff]+)\s*\S/u;
/** The one of Claude Code. The same signs are bullets in a text: only with something that goes on after it. */
const STAR = /^\s*([·✢✳✶✻✽*])\s.*(?:…|\.\.\.)/u;
/** What turns in those lines, as it is at this moment: it is a spinner if a moment later it is another. */
export const spinner = (rows: string[]) => rows.map((row) => (BRAILLE.exec(row) ?? STAR.exec(row))?.[1] ?? "").join("");
/** Offered only while there is something to interrupt. */
export const canInterrupt = (rows: string[]) => rows.some((row) => /\besc(?:ape)? (?:to |again to )?interrupt\b/i.test(row));
