/** The command line that is being written, read as a shell would: only as far as painting it and offering what comes
 *  next need it. Nothing here runs anything, and what is not understood is a plain word. */

export type Kind = "command" | "keyword" | "option" | "string" | "variable" | "operator" | "comment" | "word";
export interface Word {
  from: number;
  to: number;
  /** Without its quotes. */
  text: string;
  kind: Kind;
  /** Something in it is quoted or is a variable: it cannot be compared with a name. */
  odd: boolean;
}
export interface Span {
  from: number;
  to: number;
  kind: Kind;
}

const OPERATOR = /^(?:\d?>>?(?:&\d)?|&>>?|<<?<?|\|\||\|&|&&|;;|[|&;(){}])/;
/** After these, a command begins. */
const OPENS = new Set(["|", "||", "|&", "&&", ";", "&", "(", "{", ";;"]);
/** Words of the shell after which a command begins too. */
const KEYWORDS = new Set(["if", "then", "elif", "else", "do", "while", "until", "time", "!"]);
const ALONE = new Set(["fi", "done", "esac", "for", "in", "case", "select", "function"]);
/** Programs that run the one that is said after them. */
export const CARRIERS = new Set(["sudo", "doas", "env", "nohup", "command", "exec", "builtin", "xargs", "nice", "noglob", "npx", "bunx"]);

/** The words of a line, and the pieces of them that are painted apart. */
export function read(line: string): { words: Word[]; spans: Span[] } {
  const words: Word[] = [];
  const spans: Span[] = [];
  let at = 0;
  let starts = true;
  /** A file name comes: it is not the command. */
  let target = false;
  while (at < line.length) {
    if (/\s/.test(line[at])) {
      at++;
      continue;
    }
    if (line[at] === "#") {
      spans.push({ from: at, to: line.length, kind: "comment" });
      break;
    }
    const operator = OPERATOR.exec(line.slice(at))?.[0];
    // `{` alone opens a group; in `{a,b}` it is part of a word.
    if (operator && !(/^[{}]$/.test(operator) && /[^\s;)]/.test(line[at + 1] ?? " "))) {
      words.push({ from: at, to: at + operator.length, text: operator, kind: "operator", odd: false });
      spans.push({ from: at, to: at + operator.length, kind: "operator" });
      at += operator.length;
      if (OPENS.has(operator)) starts = true;
      else if (/[<>]/.test(operator) && !/&\d$/.test(operator)) target = true;
      continue;
    }
    const from = at;
    let text = "";
    const pieces: Span[] = [];
    while (at < line.length && !/[\s|&;()<>]/.test(line[at])) {
      const c = line[at];
      if (c === "\\") {
        text += line[at + 1] ?? "";
        at += 2;
      } else if (c === "'" || c === '"') {
        const begin = at++;
        while (at < line.length && line[at] !== c) {
          if (c === '"' && line[at] === "\\") at++;
          text += line[at] ?? "";
          at++;
        }
        at = Math.min(line.length, at + 1);
        pieces.push({ from: begin, to: at, kind: "string" });
        if (c === '"') for (const one of line.slice(begin, at).matchAll(/\$(?:\{[^}"]*\}?|\w+)/g)) pieces.push({ from: begin + one.index, to: begin + one.index + one[0].length, kind: "variable" });
      } else if (c === "$" && line[at + 1] === "(") {
        // What is inside is a command of its own.
        break;
      } else if (c === "$") {
        const name = /^\$(?:\{[^}]*\}?|\w+|[?!#$@*-])?/.exec(line.slice(at))![0];
        pieces.push({ from: at, to: at + name.length, kind: "variable" });
        text += name;
        at += name.length;
      } else {
        text += c;
        at++;
      }
    }
    at = Math.min(at, line.length);
    if (at === from) {
      // `$(`: the bracket is read in the next turn, and opens it.
      spans.push({ from: at, to: at + 1, kind: "operator" });
      at++;
      continue;
    }
    const odd = pieces.length > 0;
    const assigned = starts && !target && /^\w+=/.exec(line.slice(from, at));
    let kind: Kind = "word";
    if (target) target = false;
    else if (assigned) {
      pieces.unshift({ from, to: from + assigned[0].length - 1, kind: "variable" });
    } else if (starts && !odd && KEYWORDS.has(text)) kind = "keyword";
    else if (starts && !odd && ALONE.has(text)) {
      kind = "keyword";
      starts = false;
    } else if (/^--?[\w?]/.test(text) && line[from] === "-") kind = "option";
    else if (starts) {
      kind = "command";
      starts = !odd && CARRIERS.has(text);
    }
    words.push({ from, to: at, text, kind, odd });
    if (kind !== "word") spans.push({ from, to: at, kind });
    spans.push(...pieces);
  }
  return { words, spans: flat(spans, line.length) };
}

/** One after another: where two are in the same place, the last one is what is seen. */
function flat(spans: Span[], length: number): Span[] {
  const kinds = Array<Kind | null>(length).fill(null);
  for (const { from, to, kind } of spans) kinds.fill(kind, from, to);
  const out: Span[] = [];
  for (let at = 0; at < length; at++) {
    const kind = kinds[at];
    const last = out.at(-1);
    if (kind && last?.kind === kind && last.to === at) last.to++;
    else if (kind) out.push({ from: at, to: at + 1, kind });
  }
  // Two commands with nothing between them do not happen, but two options may touch only through a space, which is not painted.
  return out;
}

/** The command being written at the end of the line: its words so far, and the one the cursor is on, which may be empty. */
export function writing(line: string): { before: string[]; now: Word; plain: boolean } | null {
  const { words, spans } = read(line);
  if (spans.at(-1)?.kind === "comment") return null;
  const last = words.at(-1);
  const inside = last !== undefined && last.kind !== "operator" && last.to === line.length;
  const now: Word = inside ? last : { from: line.length, to: line.length, text: "", kind: "word", odd: false };
  const done = inside ? words.slice(0, -1) : words;
  // After `>` a file is named, and that is the shell's.
  if (done.at(-1)?.kind === "operator" && /[<>]/.test(done.at(-1)!.text)) return null;
  let from = 0;
  done.forEach((word, at) => {
    if (OPENS.has(word.text) && word.kind === "operator") from = at + 1;
  });
  let mine = done.slice(from);
  // Variables in front, `sudo -u somebody`: the command starts after them.
  const command = mine.findLastIndex((word) => word.kind === "command");
  mine = command >= 0 ? mine.slice(command) : [];
  if (now.kind === "command") mine = [];
  // An open quote is not finished: what is inside is not a name.
  const open = inside && /^['"]/.test(line[last.from]) && (last.to - last.from < 2 || line[last.to - 1] !== line[last.from]);
  return { before: mine.filter((word) => word.kind !== "operator").map((word) => word.text), now, plain: !open && !now.odd };
}
