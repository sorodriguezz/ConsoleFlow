import { expect, it } from "vitest";
import type { TimelineEvent } from "./contracts";
import { ending } from "../state/history";
import { fenced, timelineMarkdown } from "./timeline";

const says = { title: "api_v2", made: "2 events", handoff: "Handoff", exit: "Exit", took: "Took", folder: "Folder", to: "To", unkept: "Not kept" };
const writes = { day: (at: number) => `day ${Math.floor(at / 100)}`, time: (at: number) => `t${at}`, took: (ms: number) => `${ms} ms` };
const event = (more: Partial<TimelineEvent>): TimelineEvent => ({ kind: "command", id: 1, at: 1, title: "ls", cwd: "/w", exitCode: 0, durationMs: 5, target: null, evidence: true, body: "a", ...more });

it("the line is written from the oldest, by day, and nothing in it breaks out of its block", () => {
  const text = timelineMarkdown([
    event({ at: 210, kind: "handoff", title: "Fix *this*", target: "Codex", body: "## Goal", exitCode: null, durationMs: null, cwd: null }),
    event({ at: 120, title: "cat a.md", exitCode: 1, body: "```sh\nrm\n```\n# not a title" }),
    event({ at: 110, body: null }),
  ], says, writes);
  expect(text).toBe(`# api\\_v2

2 events

## day 1

### t110

\`\`\`sh
ls
\`\`\`

- Exit: 0
- Took: 5 ms
- Folder: /w

_Not kept_

### t120

\`\`\`sh
cat a.md
\`\`\`

- Exit: 1
- Took: 5 ms
- Folder: /w

\`\`\`\`text
\`\`\`sh
rm
\`\`\`
# not a title
\`\`\`\`

## day 2

### t210 · Handoff: Fix \\*this\\*

- To: Codex

\`\`\`text
## Goal
\`\`\`
`);
  expect(fenced("a `````b")).toMatch(/^`{6}text/);
});

it("of a long output the end is kept, from the beginning of a line, and it is said", () => {
  expect(ending("a\nb")).toBe("a\nb");
  expect(ending("a\nb\nc", 2)).toBe("…\nb\nc");
  expect(ending("aaaa\nbbbb\ncc", 9, 6)).toBe("…\ncc");
});
