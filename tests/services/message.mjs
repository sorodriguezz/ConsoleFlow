#!/usr/bin/env node
// Writes a message the way the agents do: a pasted picture is held as one thing, `[Image #1]`, that the arrows jump
// over and one key deletes; lines are broken by words, and the cursor of the terminal is where it writes.
import { existsSync } from "node:fs";

let parts = [];
let at = 0;
let pictures = 0;
let drawn = 0;

function draw() {
  const width = process.stdout.columns;
  const rows = [""];
  let cursor = [0, 0];
  // By words, each with the spaces after it.
  const words = [[]];
  parts.forEach((part, i) => (words.at(-1).push([part, i]), part === " " && words.push([])));
  for (const word of words) {
    const long = word.reduce((sum, [part]) => sum + part.length, 0);
    if (rows.at(-1) && rows.at(-1).length + long > width - 4) rows.push("");
    for (const [part, i] of word) {
      if (rows.at(-1).length + part.length > width - 3) rows.push("");
      if (i === at) cursor = [rows.length - 1, rows.at(-1).length];
      rows[rows.length - 1] += part;
    }
  }
  if (at === parts.length) cursor = [rows.length - 1, rows.at(-1).length];
  const rule = "─".repeat(width - 1);
  const text = [rule, ...rows.map((row, i) => (i ? "  " : "❯ ") + row), rule].join("\r\n");
  process.stdout.write(`\x1b[?2026h${drawn ? `\x1b[${drawn}A` : ""}\r\x1b[J${text}\x1b[${rows.length - cursor[0]}A\r\x1b[${cursor[1] + 2}C\x1b[?2026l`);
  drawn = cursor[0] + 1;
}

process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdout.write("\x1b[?2004h");
process.stdin.on("data", (data) => {
  for (const [key, pasted] of data.matchAll(/\x1b\[200~([\s\S]*?)\x1b\[201~|\x1b[[O][CD]|[\s\S]/gu)) {
    if (pasted !== undefined) {
      const path = pasted.trim().replace(/^'(.*)'$/, "$1");
      const put = /\.png$/.test(path) && existsSync(path) ? [`[Image #${++pictures}]`, " "] : [...pasted];
      parts.splice(at, 0, ...put);
      at += put.length;
    } else if (key === "\x03") {
      process.stdout.write("\x1b[?2004l\x1b[J\r\n");
      process.exit(0);
    } else if (key === "\r") {
      process.stdout.write(`\x1b[${drawn}A\r\x1b[J❯ ${parts.join("")}\r\n\r\n`);
      [parts, at, drawn] = [[], 0, 0];
    } else if (/^\x1b.D$/.test(key)) at = Math.max(0, at - 1);
    else if (/^\x1b.C$/.test(key)) at = Math.min(parts.length, at + 1);
    else if (key === "\x7f") at > 0 && parts.splice(--at, 1);
    else parts.splice(at++, 0, key);
  }
  draw();
});
draw();
