#!/usr/bin/env node
// Stands in for an agent that has the whole screen, as Claude Code does: it moves by itself with the wheel, leaves at the top
// the message that led to what is seen, and goes to it when that row is pressed, but not with a double click. Each line sent to
// it is another message.
if (process.argv.includes("--version")) {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
const said = [["primero", 90], ["segundo", 4], ["tercero", 120], ["cuarto", 70]];
let [top, writing] = [Infinity, ""];
let pressed = { x: 0, at: 0 };
const view = () => {
  const text = ["", " agente a pantalla completa", "", ...said.flatMap(([what, lines], n) => [`❯ ${what}`, "", ...Array.from({ length: lines }, (_, i) => `  ${n + 1}.${i + 1}`), ""])];
  const height = process.stdout.rows - 4;
  const end = Math.max(0, text.length - height);
  top = Math.max(0, Math.min(end, top));
  const over = top < end ? text.findLastIndex((row, y) => y <= top && row.startsWith("❯")) : -1;
  return { text, height, over };
};
const draw = () => {
  const { text, height, over } = view();
  const rows = text.slice(top, top + height);
  while (rows.length < height) rows.push("");
  if (over >= 0) rows[0] = `\x1b[48;5;237m${text[over].padEnd(process.stdout.columns)}\x1b[0m`;
  const rule = "─".repeat(process.stdout.columns);
  process.stdout.write(`\x1b[H${[...rows, rule, `❯ ${writing}`, rule, "  listo"].map((row) => `${row}\x1b[K`).join("\r\n")}`);
};
process.stdin.setRawMode?.(true);
process.stdout.write("\x1b[?1049h\x1b[?1003h\x1b[?1006h");
process.stdout.on("resize", draw);
process.stdin.on("data", (data) => {
  const keys = String(data).replace(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g, (_, button, x, row, how) => {
    if (button === "64") top -= 2;
    else if (button === "65") top += 2;
    else if (button === "0" && how === "M" && row === "1") {
      const twice = Math.abs(x - pressed.x) < 2 && Date.now() - pressed.at < 500;
      pressed = { x: Number(x), at: Date.now() };
      if (!twice && view().over >= 0) top = view().over;
    }
    view();
    return "";
  });
  if (keys === "\x03") return process.stdout.write("\x1b[?1003l\x1b[?1049l", () => process.exit(0));
  for (const key of keys.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "")) {
    if (key === "\r") [said[said.length], writing, top] = [[writing, 30], "", Infinity];
    else if (key >= " ") writing += key;
  }
  draw();
});
draw();
