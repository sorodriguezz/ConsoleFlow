import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, panes, perform, run, set } from "./page";

/** What was talked about before with agents that only say how they were started. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-talks-")));
const [shop, blog, gone] = ["tienda", "blog", "borrada"].map((name) => join(work, name));
const id = (n: number) => `${n}80e5a9a-6d86-4833-b918-475901e5344b`;
let app: App;

const options = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((one) => one.innerText.replace(/\s+/g, " ").trim()));
const said = (text: string) => app.until(`it says ${text}`, (text) => document.body.innerText.includes(text), text);
const claude = (home: string, n: number, dir: string, text: string) => {
  mkdirSync(join(home, "projects/uno"), { recursive: true });
  writeFileSync(join(home, "projects/uno", `${id(n)}.jsonl`), `${JSON.stringify({ type: "user", cwd: dir, entrypoint: "cli", message: { content: text } })}\n`);
};
const choose = async (text: string) => {
  await perform(app, "agent.past");
  await eventually("the list", async () => (await options()).length > 0);
  await app.fill(".chooser input", text);
  await eventually("only it", async () => (await options()).length === 1);
};

beforeAll(async () => {
  for (const dir of [shop, blog, gone]) (mkdirSync(dir), execFileSync("git", ["init", "-q", dir]));
  claude(join(work, "claude"), 1, shop, "arregla el carrito");
  claude(join(work, "claude"), 2, gone, "lo de antes");
  const day = join(work, "codex/sessions/2026/12/29");
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, `rollout-x-${id(3)}.jsonl`), [{ type: "session_meta", payload: { id: id(3), cwd: blog, source: "cli" } }, { type: "event_msg", payload: { type: "user_message", message: "mira los índices" } }].map((one) => `${JSON.stringify(one)}\n`).join(""));
  const agent = join(work, "agente");
  writeFileSync(agent, `#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\n[ -t 0 ] || exit 1\necho "con: $*"; echo "en: $(pwd)"; while read -r line; do echo "dijo $line"; done\n`);
  chmodSync(agent, 0o755);
  app = await launch(newProfile(), { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex") });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude: agent, codex: agent, agy: "/nada" });
  await app.until("the agents", () => window.__cf.settings.getState().settings.agentsHere.join() === "claude,codex", undefined, 15_000);
  await run(app, `cd "${shop}"`);
  await eventually("the project", () => app.eval(() => window.__cf.workspace.getState().projects.some((one: { name: string }) => one.name === "tienda")));
  rmSync(gone, { recursive: true });
});
afterAll(closeAll);

it("the ones of the project go first, and the ones of other folders after", async () => {
  await perform(app, "agent.past");
  await eventually("the three", async () => (await options()).length === 3);
  expect((await options())[0]).toMatch(/^arregla el carrito tienda · hace \d+ (s|min)$/);
  expect(await app.eval(() => [...document.querySelectorAll(".chooser .group")].map((one) => one.textContent))).toEqual(["En tienda", "En otras carpetas"]);
  if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "conversaciones.png"));
  await app.press("Escape");
});

it("the chosen one goes on in its folder, and choosing it again goes to where it is", async () => {
  await choose("carrito");
  await app.press("Enter");
  await app.shows(`--resume ${id(1)}`);
  await app.shows(`en: ${shop}`);
  const [pane, count] = [await front(app), (await panes(app)).length];
  await perform(app, "tab.previous");
  await choose("carrito");
  await app.press("Enter");
  await eventually("the same one", async () => (await front(app)) === pane);
  expect(await panes(app)).toHaveLength(count);
});

it("one of Codex too, by its name and not the last one", async () => {
  await choose("índices");
  await app.press("Enter");
  await app.shows(`con: resume ${id(3)}`);
  await app.shows(`en: ${blog}`);
});

it("one whose folder is gone says it and opens nothing", async () => {
  const before = (await panes(app)).length;
  await choose("lo de antes");
  await app.press("Enter");
  await said("esa carpeta ya no está");
  expect(await panes(app)).toHaveLength(before);
});
