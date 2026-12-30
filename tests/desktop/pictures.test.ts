import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { png } from "../services/files";
import { type App, closeAll, launch } from "./driver";
import { eventually, newTab, front, panes, perform, run, set, sleep } from "./page";

/**
 * The look at three sizes and both themes. Everything in it is made up: the projects, the agents and the usage. The
 * pictures of the README are in `readme.test.ts`.   SHOTS=<folder>
 */
const out = process.env.SHOTS && resolve(process.env.SHOTS);
const work = realpathSync(mkdtempSync("/tmp/cf-"));
const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
let app: App;

const git = (path: string, ...args: string[]) => execFileSync("git", ["-C", path, "-c", "user.name=Ana", "-c", "user.email=ana@example.com", ...args]);
function project(name: string) {
  const path = join(work, name);
  mkdirSync(join(path, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", path]);
  writeFileSync(join(path, "src", "pago.ts"), 'export function total(items: Item[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n');
  writeFileSync(join(path, "README.md"), `# ${name}\n`);
  for (const message of ["Primer esqueleto", "Calcula el total del pedido", "Redondea al centavo"]) {
    writeFileSync(join(path, "src", "notas.txt"), message);
    git(path, "add", ".");
    git(path, "commit", "-qm", message);
  }
  writeFileSync(join(path, "src", "pago.ts"), 'export function total(items: Item[], rate = 0.19) {\n  const net = items.reduce((sum, item) => sum + item.price * item.count, 0);\n  return Math.round(net * (1 + rate));\n}\n');
  return path;
}
async function start(folder: string, say: string) {
  const before = (await panes(app)).map((pane) => pane.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), folder);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const id = await eventually("the pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  await app.shows("claude de prueba", id);
  await app.type(`${say}\r`, id);
  return id;
}
/** No menu, notice or cursor in the middle of appearing. */
const settle = async () => {
  await app.eval(() => window.__cf.workspace.setState({ toasts: [] }));
  await sleep(450);
  // Without a graphics card they may still be half way.
  await app.eval(() => { for (const one of document.getAnimations()) if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish(); });
};
const seen: string[] = [];
async function take(name: string, size: [number, number] = [1280, 800], themes: ("light" | "dark")[] = ["light", "dark"]) {
  await app.resize(...size);
  for (const theme of themes) {
    await set(app, "theme", theme);
    await settle();
    const wrong = await app.eval(() => {
      const wide = document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight;
      const cut = [...document.querySelectorAll<HTMLElement>("button")].filter((one) => { const box = one.getBoundingClientRect(); return box.width > 0 && (box.right > innerWidth + 1 || box.left < -1) && !one.closest(".tabs, [role=tablist]"); });
      return { wide, cut: cut.map((one) => one.getAttribute("aria-label") ?? one.textContent), size: [innerWidth, innerHeight] };
    });
    expect(wrong, `${name} ${theme}`).toEqual({ wide: false, cut: [], size });
    if (out) await app.snapshot(join(out, `${name}-${theme === "light" ? "claro" : "oscuro"}.png`));
    seen.push(name);
  }
}

beforeAll(async () => {
  if (out) mkdirSync(out, { recursive: true });
  const logs = join(work, "claude", "projects", "p");
  mkdirSync(logs, { recursive: true });
  let seed = 11;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lines: string[] = [];
  let id = 0;
  for (let day = 70; day >= 0; day--)
    for (let hour = 8; hour < 21; hour++) {
      const start = new Date(new Date().setHours(hour, 0, 0, 0) - day * 86_400_000);
      const weekend = [0, 6].includes(start.getDay());
      if (start.getTime() > Date.now() || chance() < (weekend ? 0.85 : 0.4) + (hour === 13 ? 0.3 : 0)) continue;
      let at = start.getTime();
      lines.push(JSON.stringify({ type: "user", timestamp: new Date(at).toISOString(), message: { content: "x" } }));
      for (let step = 0; step < 4 + chance() * 22; step++) {
        at += 20_000 + chance() * 60_000;
        const model = chance() < 0.6 ? "claude-opus-5-6" : chance() < 0.7 ? "claude-sonnet-5-6" : "claude-haiku-5-5";
        lines.push(JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id: `m${id++}`, model, usage: { input_tokens: 40, cache_read_input_tokens: Math.round(90_000 * chance()), cache_creation_input_tokens: Math.round(3000 * chance()), output_tokens: Math.round(900 * chance()) } } }));
      }
    }
  writeFileSync(join(logs, "a.jsonl"), `${lines.join("\n")}\n`);
  const shell = join(work, "shell");
  mkdirSync(shell);
  writeFileSync(join(shell, ".zshrc"), "unset HISTFILE\n");
  mkdirSync(join(work, "ana"));
  app = await launch(undefined, { ZDOTDIR: shell, CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex"), HOME: join(work, "ana") });
  await app.shows(/\ue0b0/);
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  await set(app, "prompt", { ...(await app.eval(() => window.__cf.settings.getState().settings.prompt)), path: "name" });
}, 60_000);
afterAll(async () => { await closeAll(); });

describe("pictures", () => {
  it("the terminal, divided, at three sizes", async () => {
    const shop = project("tienda");
    await run(app, `cd ${shop}`);
    await app.type("clear\r");
    await sleep(200);
    await run(app, "git --no-pager log --oneline --color=always");
    await run(app, "git --no-pager diff --color=always --stat");
    await run(app, "cat src/pago.ts");
    await perform(app, "pane.splitRight");
    await eventually("two", async () => (await panes(app)).length === 2);
    await app.shows(/\ue0b0/);
    await run(app, "ls -1 src");
    await perform(app, "pane.splitDown");
    await eventually("three", async () => (await panes(app)).length === 3);
    await app.shows(/\ue0b0/);
    await run(app, "false");
    await run(app, "printf '\\033[32m✓\\033[0m prueba %d\\n' 1 2 3");
    await set(app, "inspector", false);
    const at = Date.now();
    const plan = (id: string, name: string, limits: [string, number, number][]) => ({ id, name, plan: null, problem: null, detail: null, readAt: 0, limits: limits.map(([kind, used, hours]) => ({ kind, scope: null, used, resetsAt: at + hours * 3_600_000, minutes: null })) });
    await set(app, "plans", [plan("claude", "Claude Code", [["session", 24, 2.4], ["weekly", 62, 80]]), plan("codex", "Codex CLI", [["session", 8, 3], ["weekly", 31, 60]]), plan("agy", "Antigravity", [["weekly", 12, 90]])]);
    await take("terminal", [1280, 800]);
    await take("terminal-1440", [1440, 900]);
    await take("terminal-3440", [3440, 1440]);
  });

  it("agents: one asks for permission", async () => {
    await app.resize(1440, 900);
    await app.shows(/\ue0b0/, await newTab(app));
    await start(project("blog"), "edita src/portada.ts");
    await start(project("api"), "usa src/rutas.rs");
    await start(join(work, "tienda"), "permiso pnpm test --run");
    await perform(app, "attention.show");
    await app.until("the request", () => document.querySelector(".notices-sheet .request") !== null, undefined, 10_000);
    await take("permiso", [1440, 900]);
    await perform(app, "attention.show");
    await perform(app, "changes.show");
    await app.until("the changed file", () => document.querySelector(".changes button") !== null);
    await app.eval(() => document.querySelector<HTMLElement>(".changes button")!.click());
    await app.until("its changes", () => document.querySelector(".inspector .diff") !== null);
    await take("cambios", [1440, 900], ["dark"]);
  });

  it("what the subscriptions and the agents use", async () => {
    await set(app, "plans", []);
    await perform(app, "usage.show");
    await app.until("the limits", () => document.querySelectorAll(".modal.usage .limit").length === 3, undefined, 12_000);
    await app.click("Leer los registros");
    await app.until("the tiles", () => document.querySelector(".tiles") !== null, undefined, 12_000);
    await app.eval(() => window.__cf.settings.getState().set("plans", window.__cf.settings.getState().settings.plans.filter((one: { id: string }) => one.id === "claude")));
    await take("consumo", [1280, 800]);
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
  });

  it("a picture given to an agent, and how the application looks", async () => {
    // Something that looks like a page, for the thumbnail.
    const page = (x: number, y: number): [number, number, number] => {
      if (y < 56) return x > 40 && x < 180 && y > 20 && y < 36 ? [240, 240, 245] : [84, 62, 160];
      if (y > 90 && y < 330) return x > 40 && x < 1160 ? [226 - y / 12, 214 - y / 10, 250] : [250, 250, 252];
      const column = Math.floor((x - 40) / 285);
      const inside = x > 40 && x < 1160 && (x - 40) % 285 < 260;
      if (y > 370 && y < 560) return inside ? ([[205, 222, 250], [250, 222, 205], [208, 240, 220], [245, 215, 235]] as [number, number, number][])[column] : [250, 250, 252];
      if (y > 580 && y < 592) return inside && (x - 40) % 285 < 170 ? [70, 70, 80] : [250, 250, 252];
      return y > 606 && y < 616 && inside && (x - 40) % 285 < 90 ? [150, 150, 160] : [250, 250, 252];
    };
    writeFileSync(join(work, "portada.png"), png(1200, 700, page));
    writeFileSync(join(work, "encargo.pdf"), "%PDF-1.4\n");
    await app.click(/^Claude Code/, { within: ".sidebar-list" });
    await set(app, "inspector", false);
    await perform(app, "pane.maximize");
    const id = await front(app);
    await app.type("La portada se ve así. Que las tarjetas tengan el mismo alto: ", id);
    await app.eval(async ({ id, paths }) => window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], paths), { id, paths: [join(work, "portada.png")] });
    await app.until("the thumbnail", () => document.querySelector(".given img") !== null);
    await app.eval(() => document.querySelector(".given button")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    await take("adjuntar", [1280, 800]);
    await app.type("\r", id);
    await perform(app, "pane.maximize");
    await perform(app, "app.settings");
    await app.click("Apariencia", { within: '[role="dialog"]' });
    await take("apariencia", [1280, 800], ["dark"]);
    await app.click("Prompt", { within: '[role="dialog"]' });
    await set(app, "prompt", { ...(await app.eval(() => window.__cf.settings.getState().settings.prompt)), style: "round", scheme: "vivid", twoLines: true, frame: true });
    await take("prompt", [1280, 800], ["dark"]);
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
  });

  it("a file of the project, beside the terminal", async () => {
    await set(app, "inspector", false);
    await app.click(/./, { within: '.sidebar section[aria-label="tienda"] li' });
    await app.shows(/╰─❯/, await newTab(app));
    await run(app, "git --no-pager log --oneline --color=always");
    await app.eval((path) => { const s = window.__cf.workspace.getState(); return window.__cf.openFile(s.panes[s.tabs.find((tab: { id: string }) => tab.id === s.active).focused], path); }, join(work, "tienda", "src", "pago.ts"));
    await app.until("the file", () => document.querySelector(".editor .cm-content")?.textContent?.includes("reduce"), undefined, 10_000);
    await perform(app, "view.files");
    await app.until("the tree", () => document.querySelector(".tree") !== null);
    await app.until("the file in it", () => document.querySelector('.tree [title="src/pago.ts"]') !== null);
    await take("editor", [1440, 900], ["dark"]);
  });
});
