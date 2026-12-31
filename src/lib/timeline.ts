import type { TimelineEvent } from "./contracts";

/** The words of the file, in the language of the window. */
export interface Says {
  title: string;
  made: string;
  handoff: string;
  exit: string;
  took: string;
  folder: string;
  to: string;
  unkept: string;
}
interface Writes {
  day: (at: number) => string;
  time: (at: number) => string;
  took: (ms: number) => string;
}

/** A block of code that nothing inside of it can close. */
export function fenced(text: string, kind = "text"): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${kind}\n${text}\n${fence}`;
}
const inline = (text: string) => text.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>#|~]/g, "\\$&");

/** What happened, from the oldest to the newest, by day. What was not kept is said, and never made up. */
export function timelineMarkdown(events: TimelineEvent[], says: Says, writes: Writes): string {
  const out = [`# ${inline(says.title)}`, says.made];
  let day = "";
  for (const one of [...events].reverse()) {
    const now = writes.day(one.at);
    if (now !== day) out.push(`## ${(day = now)}`);
    if (one.kind === "handoff") {
      out.push(`### ${writes.time(one.at)} · ${says.handoff}: ${inline(one.title)}`, `- ${says.to}: ${inline(one.target ?? "")}`);
    } else {
      const facts = [
        one.exitCode !== null && `- ${says.exit}: ${one.exitCode}`,
        one.durationMs !== null && `- ${says.took}: ${writes.took(one.durationMs)}`,
        one.cwd && `- ${says.folder}: ${inline(one.cwd)}`,
      ];
      out.push(`### ${writes.time(one.at)}`, fenced(one.title, "sh"), facts.filter(Boolean).join("\n"));
    }
    out.push(one.body === null ? `_${says.unkept}_` : one.body ? fenced(one.body) : "");
  }
  return `${out.filter(Boolean).join("\n\n")}\n`;
}
