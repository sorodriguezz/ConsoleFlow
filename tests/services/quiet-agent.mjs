#!/usr/bin/env node
// Stands in for the agents that say nothing to the app. Called `codex` it turns its title; called `agy`,
// a line of its screen. "hola" makes it work for a while; "lista" prints what looks like a spinner and is not.
import { basename } from "node:path";
import { createInterface } from "node:readline";

if (process.argv.includes("--version")) {
  console.log("1.0.0");
  process.exit(0);
}
const titled = basename(process.argv[1]) === "codex";
const turns = titled ? "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏" : "⣷⣯⣟⡿⢿⣻⣽⣾";
const title = (text) => process.stdout.write(`\x1b]0;${text}\x07`);
console.log("agente callado");
if (titled) title("tienda");
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "lista") return console.log("* uno...\n· dos...\n⣷ tres\nenter to confirm · esc to cancel");
  if (line === "fin") return process.exit(0);
  if (line !== "hola") return;
  let at = 0;
  const timer = setInterval(() => {
    const mark = turns[at++ % turns.length];
    if (titled) title(`${mark} tienda`);
    else process.stdout.write(`\r${mark} Generating...`);
    if (at < 25) return;
    clearInterval(timer);
    if (titled) title("Saluda | tienda");
    console.log("\r¡Hola! ¿En qué te ayudo?");
  }, 100);
});
