import { read } from "./line";
import { SPECS } from "./specs";

/** What was probably meant when a command failed because of how it was written. It is only offered: nobody runs it but
 *  whoever reads it. */

/** How many letters have to be changed, taken, put or swapped to go from one to the other. */
export function distance(a: string, b: string, most = 3): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [before, last, now] = [[] as number[], Array.from({ length: b.length + 1 }, (_, at) => at), [] as number[]];
  for (let i = 1; i <= a.length; i++) {
    now = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      now[j] = Math.min(last[j] + 1, now[j - 1] + 1, last[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) now[j] = Math.min(now[j], before[j - 2] + 1);
    }
    [before, last] = [last, now];
  }
  return last[b.length];
}

/** The closest name, if there is one that is close enough. In `first` are the ones that are used: they win a draw. */
export function nearest(word: string, names: Iterable<string>, first: (name: string) => number = () => 0): string | null {
  // Of a word of two letters nearly any other is close: only the same two the other way round.
  const most = word.length < 6 ? 1 : 2;
  let best: { name: string; points: number } | null = null;
  for (const name of names) {
    if (name === word) continue;
    const far = distance(word.toLowerCase(), name.toLowerCase(), most);
    const same = [...word].sort().join("") === [...name].sort().join("");
    if (far > most || (word.length < 3 && !same)) continue;
    // The same letters in another order is the usual mistake of who writes fast; and the first one is seldom wrong.
    const points = far + (same ? 0 : 0.5) + (name[0] === word[0] ? 0 : 0.4) - Math.min(0.9, first(name) * 0.3);
    if (!best || points < best.points || (points === best.points && name < best.name)) best = { name, points };
  }
  return best?.name ?? null;
}

const EVERYDAY = new Set("git docker npm pnpm yarn bun node python python3 pip pip3 cargo rustc go make cmake kubectl brew gh code vim nvim nano cat ls cd cp mv rm mkdir touch grep rg find sed awk curl wget ssh scp tar zip unzip sudo echo less head tail tmux htop top ps kill open claude codex terraform aws java mvn gradle ruby rails php composer clear exit history man which psql mysql redis-cli".split(" "));
/** The ones of the shell itself, which are not files. */
export const BUILTINS = "cd echo exit export alias source history jobs fg bg kill pwd read set test type unset wait eval exec clear".split(" ");

export interface Known {
  /** What can be run by its name. */
  programs: Iterable<string>;
  /** The ones used here before. */
  used: Set<string>;
  /** The ones of `package.json`. */
  scripts: string[];
}

export function correct(command: string, exit: number | null, output: string, known: Known): string | null {
  if (!exit || command.includes("\n") || command.length > 400) return null;
  const { words } = read(command);
  /** The same with another word in the place of the last one that is `wrong`. */
  const swap = (wrong: string, right: string | null | undefined, only: (at: number) => boolean = () => true) => {
    const word = words.find((one, at) => one.text === wrong && !one.odd && only(at));
    return word && right && right !== wrong ? command.slice(0, word.from) + right + command.slice(word.to) : null;
  };
  const first = (name: string) => (known.used.has(name) ? 2 : 0) + (EVERYDAY.has(name) ? 1 : 0);
  const text = output.slice(-4000);
  const said = (pattern: RegExp) => pattern.exec(text)?.[1];

  // Git says by itself what is missing for the first push.
  const upstream = said(/^\s*(git push --set-upstream \S+ \S+)\s*$/m);
  if (upstream && /^git\s+push\b/.test(command)) return upstream === command ? null : upstream;

  // "The most similar command is", "a command with a similar name exists", "Did you mean this?".
  const wrong = said(/^git: '([^']+)' is not a git command/m) ?? said(/no such (?:sub)?command: [`']([^`']+)[`']/) ?? said(/unknown (?:sub)?command:? "?([\w-]+)"?/i) ?? said(/docker: '([\w-]+)' is not a docker command/) ?? said(/^Unknown command: "?([\w-]+)"?/m);
  if (wrong) {
    const near = said(/similar commands? (?:is|are)\s+([\w-]+)/) ?? said(/similar name exists: `([^`]+)`/) ?? said(/Did you mean this\?\s+(?:[\w.-]+ )?([\w-]+)/i);
    const tool = words.find((word) => word.kind === "command" && SPECS[word.text])?.text;
    return swap(wrong, near ?? (tool ? nearest(wrong, Object.keys(SPECS[tool].subs ?? {})) : null), (at) => at > 0);
  }
  const script = said(/[Mm]issing script:? "?([\w:.-]+)"?/) ?? said(/Command "([\w:.-]+)" not found/) ?? said(/Script not found "([\w:.-]+)"/);
  if (script) return swap(script, nearest(script, known.scripts), (at) => at > 0);

  // It is there, and the system was not told that it is a program.
  if (exit === 126 && /permission denied/i.test(text)) {
    const file = words.find((word) => word.kind === "command");
    if (file && !file.odd && /^\.{0,2}\//.test(file.text)) return `chmod +x ${file.text} && ${command}`;
  }
  const missing = exit === 127 ? (said(/command not found: (\S+)/) ?? said(/(\S+): command not found/) ?? said(/Unknown command:? (\S+)/)) : (said(/'([^']+)' is not recognized/) ?? said(/The term '([^']+)' is not/) ?? said(/"([^"]+)" no se reconoce/));
  const name = missing && words.some((word) => word.text === missing) ? missing : exit === 127 ? words.find((word) => word.kind === "command")?.text : undefined;
  if (!name || name.includes("/")) return null;
  return swap(name, nearest(name, new Set([...known.programs, ...known.used, ...BUILTINS]), first), (at) => words[at].kind === "command");
}
