#!/usr/bin/env node
// Stands in for Claude Code in a terminal: it takes the hooks from `--settings`, as the real one does,
// and reports what it is told to by what is typed:
//   permiso <command>   asks; it is answered here with 1 (yes) or 2 (no), or from the app
//   pregunta <text>     asks something; any line answers it, and the answer comes back inside, as in the real one
//   doble <command>     asks the same thing twice, as two different requests
//   repite              reports its last end twice
//   termina / falla     ends the turn
//   edita <file>        changes a file, and says so · usa <file>: stays reading it
//   pegar               from now on, what is pasted arrives marked, as in the real one
//   responde <file>     answers with what is in that file, on its screen and in its record
//   cuenta <n>          repeats the message as the real one does, and answers with that many lines
//   muere / fin         it is killed · it is left
//   grita               prints something that looks like a question, and is not
// For the pictures of the README, `FAKE_STORY` says what it answers to each message, and which of the above it then does.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

if (process.argv.includes("--version")) {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
// Signing in, in its own folder: the real one opens the browser and waits.
const folder = process.env.CLAUDE_CONFIG_DIR ?? "";
if (process.argv[2] === "auth") {
  const signed = `${folder}/signed`;
  if (process.argv[3] === "logout") rmSync(signed, { force: true });
  else if (process.env.FAKE_LOGIN === "never" || existsSync(`${folder}/skills/espera`)) await new Promise((done) => setTimeout(done, 60_000));
  else await new Promise((done) => setTimeout(() => done(writeFileSync(signed, "")), 300));
  process.exit(0);
}
/** Its conversation. With `FAKE_OWN`, each one has its own, as in the real one. */
const SESSION = process.env.FAKE_OWN ? `s${process.pid}` : "s";
const other = folder.includes("/accounts/");
// Its control protocol, for the one question that is asked there: how much of the plan is used.
if (process.argv.includes("--input-format")) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { request_id, request } = JSON.parse(line);
    const limit = (group, percent, hours, model) => ({ kind: group, group, percent, resets_at: new Date(Date.now() + hours * 3_600_000).toISOString(), scope: model ? { model: { display_name: model } } : null });
    const answer = request.subtype === "get_usage" ? { subscription_type: other ? "pro" : "max", rate_limits_available: true, rate_limits: { limits: [limit("session", other ? 12 : Number(process.env.FAKE_USED ?? 42), 2.2), limit("weekly", other ? 23 : 68, 97), limit("weekly", 12, 97, "Fable")] } } : {};
    console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response: answer } }));
  }).on("close", () => process.exit(0));
} else void terminal();

async function terminal() {
const at = process.argv.indexOf("--settings");
const hooks = at > 0 ? JSON.parse(process.argv[at + 1]).hooks : {};
let turn = 0;
const waiting = [];
let asking = null;
const story = JSON.parse(process.env.FAKE_STORY ?? "{}");

async function tell(event, body, signal) {
  const hook = hooks[event]?.[0]?.hooks?.[0];
  if (!hook) return null;
  const headers = Object.fromEntries(Object.entries(hook.headers ?? {}).map(([name, value]) => [name, value.replace(/\$(\w+)/g, (_, key) => (hook.allowedEnvVars?.includes(key) ? (process.env[key] ?? "") : ""))]));
  const answer = await fetch(hook.url, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ hook_event_name: event, session_id: SESSION, prompt_id: `p${turn}`, cwd: process.cwd(), ...body }), signal });
  const text = await answer.text();
  return text ? JSON.parse(text) : null;
}
async function ask(command) {
  const input = { tool_name: "Bash", tool_input: { command, description: story.about ?? "Prueba" } };
  const stop = new AbortController();
  const typed = new Promise((resolve) => waiting.push(resolve));
  console.log(story.ask?.replace("$", command) ?? `¿Permitir ${command}? 1 sí · 2 no`);
  const far = tell("PermissionRequest", input, stop.signal).then((said) => said?.hookSpecificOutput?.decision?.behavior ?? new Promise(() => {}), () => new Promise(() => {}));
  const answer = await Promise.race([far.then((behavior) => ({ behavior, by: "app" })), typed.then((behavior) => ({ behavior, by: "cli" }))]);
  waiting.shift();
  if (answer.by === "cli") stop.abort();
  console.log(`[${command}] ${answer.behavior} (${answer.by})`);
  if (answer.behavior === "allow") await tell("PostToolUse", input);
}

// As the real one does, on the other screen of the terminal.
if (process.env.FAKE_FULL) process.stdout.write("\x1b[?1049h\x1b[H");
console.log(story.hello ?? "claude de prueba");
if (other) console.log("con otra cuenta");
const again = process.argv.indexOf("--resume");
if (again > 0) console.log(`retoma ${process.argv[again + 1]}`);
createInterface({ input: process.stdin }).on("line", async (line) => {
  const told = story.lines?.[line.trim()];
  if (told) console.log(told.say);
  const [word, ...rest] = (told?.does ?? line).replace(/\x1b\[20[01]~/g, "").trim().split(" ");
  const text = rest.join(" ");
  if (asking) return asking(line);
  if (word === "1" || word === "2") return waiting[0]?.(word === "1" ? "allow" : "deny");
  if (word === "pegar") return process.stdout.write("\x1b[?2004hlisto\n");
  if (word === "muere") return process.kill(process.pid, "SIGKILL");
  if (word === "fin") return process.exit(0);
  if (word === "grita") return console.log("Approve? (y/n)");
  if (word === "repite") return void (await tell("Stop", {}));
  turn++;
  await tell("UserPromptSubmit", { prompt: line });
  if (word === "cuenta") return void (console.log(`\x1b[1A\x1b[2K❯ ${line}\n\n● Voy\n${Array.from({ length: Number(rest[0]) }, (_, i) => `  línea ${i + 1}`).join("\n")}\n`), await tell("Stop", {}));
  // What it answers is on its screen, cut to its width, and whole in its record.
  if (word === "responde") {
    const said = readFileSync(text, "utf8");
    if (process.env.FAKE_WORKS) await new Promise((done) => setTimeout(done, Number(process.env.FAKE_WORKS)));
    const record = join(folder, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(record, { recursive: true });
    const put = (what) => appendFileSync(join(record, `${SESSION}.jsonl`), `${JSON.stringify({ sessionId: SESSION, cwd: process.cwd(), timestamp: new Date().toISOString(), ...what })}\n`);
    put({ type: "user", message: { role: "user", content: line } });
    put({ type: "assistant", message: { id: `m${turn}-${Date.now()}`, stop_reason: "end_turn", content: [{ type: "text", text: said }] } });
    console.log(`\n\x1b[32m●\x1b[0m ${said.split("\n").flatMap((one) => one.match(/.{1,70}/g) ?? [""]).join("\n  ")}\n`);
    if (process.stdout.rows) process.stdout.write(`${"─".repeat(process.stdout.columns)}\n❯ `);
    return void (await tell("Stop", {}));
  }
  if (word === "permiso") return ask(text);
  if (word === "pregunta") {
    const input = { questions: [{ question: text }] };
    const answered = new Promise((resolve) => (asking = resolve));
    await tell("PermissionRequest", { tool_name: "AskUserQuestion", tool_input: input });
    console.log(text);
    const answer = await answered;
    asking = null;
    await tell("PostToolUse", { tool_name: "AskUserQuestion", tool_input: { ...input, answers: { [text]: answer } } });
    return console.log(`contestado: ${answer}`);
  }
  if (word === "doble") return void Promise.all([ask(text), ask(text)]);
  if (word === "edita") {
    const input = { tool_name: "Edit", tool_input: { file_path: `${process.cwd()}/${text}`, old_string: "uno", new_string: "uno\ndos\ntres" } };
    await tell("PreToolUse", input);
    await new Promise((done) => setTimeout(done, 700));
    await tell("PostToolUse", input);
    return void (await tell("Stop", {}));
  }
  if (word === "usa") return void (await tell("PreToolUse", { tool_name: "Read", tool_input: { file_path: `${process.cwd()}/${text}` } }));
  if (word === "termina") return void (await tell("Stop", {}));
  if (word === "falla") return void (await tell("StopFailure", { error: "rate_limit" }));
});
}
