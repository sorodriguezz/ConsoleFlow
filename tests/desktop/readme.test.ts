import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, it } from "vitest";
import { apng, png } from "../services/files";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, panes, perform, run, set, sleep } from "./page";

/**
 * The pictures of the README, in each of its languages. The application is the real one; the projects, the agents, what
 * they say and the usage are made up.   pnpm pictures
 */
const out = process.env.CONSOLEFLOW_PICTURES && resolve(process.env.CONSOLEFLOW_PICTURES);
const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));

const WORDS = {
  en: {
    shop: "shop", file: "checkout.ts", home: "home.png",
    commits: ["First sketch", "Add up the order", "Round to the cent"],
    hello: "Claude Code · demo", ask: "\n● Allow $?  1 yes · 2 no", about: "Runs the tests of the project",
    fix: ["The total ignores the quantity. Fix it and run the tests", "\n● The price was added without the quantity.\n  I fixed it in src/checkout.ts, with the tax apart.\n  Now I will run the tests."],
    blog: ["Make the front page lighter", "\n● Done: the front page weighs half as much."],
    api: ["Review the routes", "\n● Reading src/routes.ts"],
    cards: "Make all the cards the same height, like here: ", match: "Write the text of this page: ",
    tests: ["adds up the order", "applies the tax", "rounds to the cent"],
    jobs: ["Backup", "Review the changes of the day", "Disk of the server"], task: "Review the changes of today and tell me what looks wrong",
  },
  es: {
    shop: "tienda", file: "pago.ts", home: "portada.png",
    commits: ["Primer esqueleto", "Calcula el total del pedido", "Redondea al centavo"],
    hello: "Claude Code · demostración", ask: "\n● ¿Permitir $?  1 sí · 2 no", about: "Ejecuta las pruebas del proyecto",
    fix: ["El total no cuenta la cantidad. Arréglalo y pasa las pruebas", "\n● El precio se sumaba sin la cantidad.\n  Lo corregí en src/pago.ts, con el impuesto aparte.\n  Ahora paso las pruebas."],
    blog: ["Haz más ligera la portada", "\n● Listo: la portada pesa la mitad."],
    api: ["Revisa las rutas", "\n● Leo src/routes.ts"],
    cards: "Que las tarjetas tengan el mismo alto, como aquí: ", match: "Escribe los textos de esta página: ",
    tests: ["suma el pedido", "aplica el impuesto", "redondea al centavo"],
    jobs: ["Copia de seguridad", "Repasar los cambios del día", "Disco del servidor"], task: "Repasa los cambios de hoy y dime qué se ve mal",
  },
};
type Language = keyof typeof WORDS;

/** Something that looks like a page. */
const page = png(1200, 700, (x, y) => {
  if (y < 56) return x > 40 && x < 180 && y > 20 && y < 36 ? [240, 240, 245] : [84, 62, 160];
  if (y > 90 && y < 330) return x > 40 && x < 1160 ? [226 - y / 12, 214 - y / 10, 250] : [250, 250, 252];
  const inside = x > 40 && x < 1160 && (x - 40) % 285 < 260;
  if (y > 370 && y < 560) return inside ? ([[205, 222, 250], [250, 222, 205], [208, 240, 220], [245, 215, 235]] as [number, number, number][])[Math.floor((x - 40) / 285)] : [250, 250, 252];
  if (y > 580 && y < 592) return inside && (x - 40) % 285 < 170 ? [70, 70, 80] : [250, 250, 252];
  return y > 606 && y < 616 && inside && (x - 40) % 285 < 90 ? [150, 150, 160] : [250, 250, 252];
});

/** The records of an agent that has been used for some weeks. */
function records(home: string) {
  const logs = join(home, "claude", "projects", "p");
  mkdirSync(logs, { recursive: true });
  let seed = 11;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lines: string[] = [];
  let id = 0;
  for (let day = 70; day >= 0; day--)
    for (let hour = 8; hour < 21; hour++) {
      const start = new Date(new Date().setHours(hour, 0, 0, 0) - day * 86_400_000);
      if (start.getTime() > Date.now() || chance() < ([0, 6].includes(start.getDay()) ? 0.85 : 0.4) + (hour === 13 ? 0.3 : 0)) continue;
      let at = start.getTime();
      lines.push(JSON.stringify({ type: "user", timestamp: new Date(at).toISOString(), message: { content: "x" } }));
      for (let step = 0; step < 4 + chance() * 22; step++) {
        at += 20_000 + chance() * 60_000;
        const model = chance() < 0.6 ? "claude-opus-5-6" : chance() < 0.7 ? "claude-sonnet-5-6" : "claude-haiku-5-5";
        lines.push(JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id: `m${id++}`, model, usage: { input_tokens: 40, cache_read_input_tokens: Math.round(90_000 * chance()), cache_creation_input_tokens: Math.round(3000 * chance()), output_tokens: Math.round(900 * chance()) } } }));
      }
    }
  writeFileSync(join(logs, "a.jsonl"), `${lines.join("\n")}\n`);
}

async function pictures(language: Language, to: string) {
  const say = WORDS[language];
  mkdirSync(to, { recursive: true });
  const work = realpathSync(mkdtempSync("/tmp/cf-"));
  const home = join(work, "ana");
  const shell = join(work, "shell");
  for (const dir of [home, shell]) mkdirSync(dir);
  writeFileSync(join(shell, ".zshrc"), "unset HISTFILE\n");
  writeFileSync(join(home, ".gitconfig"), "[color]\n\tui = always\n[core]\n\tpager = cat\n");
  records(work);
  const project = (name: string, file: string) => {
    const path = join(home, name);
    const git = (...args: string[]) => execFileSync("git", ["-C", path, "-c", "user.name=Ana", "-c", "user.email=ana@example.com", ...args]);
    mkdirSync(join(path, "src"), { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", path]);
    writeFileSync(join(path, "src", file), "export function total(items: Item[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n");
    writeFileSync(join(path, "README.md"), `# ${name}\n`);
    for (const message of say.commits) {
      writeFileSync(join(path, "CHANGELOG.md"), `${message}\n`);
      git("add", ".");
      git("commit", "-qm", message);
    }
    writeFileSync(join(path, "src", file), "export function total(items: Item[], rate = 0.19) {\n  const net = items.reduce((sum, item) => sum + item.price * item.count, 0);\n  return Math.round(net * (1 + rate));\n}\n");
    return path;
  };
  const [shop, blog, api] = [project(say.shop, say.file), project("blog", "index.ts"), project("api", "routes.ts")];
  writeFileSync(join(home, say.home), page);
  const tests = join(shop, "node_modules", ".bin", "vitest");
  mkdirSync(join(tests, ".."), { recursive: true });
  writeFileSync(join(shop, ".git", "info", "exclude"), "node_modules\n");
  writeFileSync(tests, `#!/bin/sh\n${say.tests.map((one) => `printf ' \\033[32m✓\\033[0m ${one}\\n'`).join("\n")}\nprintf '\\n \\033[1;32m3 passed\\033[0m \\033[2m(0.4 s)\\033[0m\\n'\n`, { mode: 0o755 });

  const story = { hello: say.hello, ask: say.ask, about: say.about, lines: { [say.fix[0]]: { say: say.fix[1], does: "permiso pnpm test" }, [say.blog[0]]: { say: say.blog[1], does: "edita src/index.ts" }, [say.api[0]]: { say: say.api[1], does: "usa src/routes.ts" } } };
  const app: App = await launch(undefined, { ZDOTDIR: shell, CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex"), HOME: home, NPM_CONFIG_UPDATE_NOTIFIER: "false", FAKE_STORY: JSON.stringify(story) });
  const dialog = (dialog: object | null) => app.eval((dialog) => window.__cf.workspace.setState({ dialog }), dialog);
  const settle = async () => {
    await app.eval(() => window.__cf.workspace.setState({ toasts: [] }));
    await sleep(500);
    await app.eval(() => { for (const one of document.getAnimations()) if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish(); });
  };
  const take = async (name: string) => { await settle(); await app.snapshot(join(to, `${name}.png`)); };
  /** An agent in a project, beside the terminal in front. */
  const start = async (root: string) => {
    const before = (await panes(app)).map((pane) => pane.id);
    await dialog({ type: "agent", root });
    await app.click(/^Claude Code/, { within: '[role="dialog"]' });
    await app.click(/^(Iniciar|Start)$/, { within: '[role="dialog"]' });
    const id = await eventually("the agent", async () => (await panes(app)).find((pane) => !before.includes(pane.id) && pane.agent)?.id);
    await app.shows(say.hello, id);
    return id;
  };
  const clear = async () => { await app.type("clear\r"); await sleep(400); };
  const goTo = (id: string) => app.click(/./, { within: `[data-session="${id}"]` });
  const closeIt = async (id: string) => { await goTo(id); await perform(app, "pane.close"); await eventually("it closes", async () => !(await panes(app)).some((one) => one.id === id)); };

  await app.sharpest();
  await app.until("a sharp screen", () => devicePixelRatio >= 2);
  await app.resize(1240, 775);
  await app.shows(/\ue0b0/);
  await app.eval((language) => window.__cf.setLanguage(language, language), language);
  await set(app, "language", language);
  await set(app, "theme", "dark");
  await set(app, "motion", "full");
  await set(app, "historyDefault", true);
  // Without the grain of the one it comes with, which weighs four times as much in a picture.
  await set(app, "dropLook", "ripple");
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  await set(app, "prompt", { ...(await app.eval(() => window.__cf.settings.getState().settings.prompt)), path: "name" });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.includes("claude"), undefined, 15_000);
  const first = await front(app);

  // Two agents side by side, which is where a picture goes from one to the other.
  await run(app, `cd ${blog}`);
  await clear();
  const one = await start(blog);
  const two = await start(api);
  await closeIt(first);
  await app.type(`${say.blog[0]}\r`, one);
  await app.type(`${say.api[0]}\r`, two);
  await sleep(1200);
  await app.type(say.cards, one);
  await app.eval(async ({ id, path }) => window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], [path]), { id: one, path: join(home, say.home) });
  await app.until("the thumbnail", () => document.querySelector(".given img") !== null);
  await app.type(say.match, two);
  await app.eval(async (id) => {
    const on = (type: string, target: EventTarget, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
    const thumb = document.querySelector(".given button")!;
    const [from, over] = [thumb, document.querySelector(`.pane[data-pane="${id}"]`)!].map((one) => one.getBoundingClientRect());
    on("pointerdown", thumb, from.x + 20, from.y + 20);
    on("pointermove", window, over.x + over.width * 0.62, over.y + over.height * 0.68);
  }, two);
  await app.until("where it falls", () => document.querySelector(".drop.on .drop-zone"));
  await sleep(300);
  await take("share");
  await app.eval((id) => { const over = document.querySelector(`.pane[data-pane="${id}"]`)!.getBoundingClientRect(); window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: over.x + over.width / 2, clientY: over.y + over.height / 2 })); }, two);
  await app.until("it is in both", () => document.querySelectorAll(".given img").length === 2);

  // The project: an agent, and two terminals beside it.
  const shell1 = await newTab(app);
  await app.shows(/\ue0b0/, shell1);
  await run(app, `cd ${shop}`);
  await clear();
  const agent = await start(shop);
  await goTo(shell1);
  await run(app, "git log --oneline", shell1);
  await run(app, "git diff --stat", shell1);
  await run(app, "ls src", shell1);
  await perform(app, "pane.splitDown");
  const shell2 = await eventually("another", async () => { const id = await front(app); return id !== shell1 && id; });
  await app.shows(/\ue0b0/, shell2);
  await run(app, "npx vitest", shell2);
  await app.type(`${say.fix[0]}\r`, agent);
  await sleep(700);
  // Another one finishes meanwhile, where nobody is looking.
  await app.type("\x15edita src/index.ts\r", one);
  await app.until("its row", (id) => document.querySelector(`[data-session="${id}"].unread`), one);
  const at = Date.now();
  const plan = (id: string, name: string, limits: [string, number, number][]) => ({ id, name, account: "", plan: null, problem: null, detail: null, readAt: at, limits: limits.map(([kind, used, hours]) => ({ kind, scope: null, used, resetsAt: at + hours * 3_600_000, minutes: null })) });
  await set(app, "plans", [plan("claude", "Claude Code", [["session", 24, 2.4], ["weekly", 62, 80]])]);
  await take("terminal");

  await goTo(agent);
  await perform(app, "attention.show");
  await app.until("the request", () => document.querySelector(".notices-sheet .request"), undefined, 10_000);
  await take("permission");
  await perform(app, "attention.show");

  await perform(app, "pane.maximize");
  await set(app, "inspectorWidth", 560);
  await perform(app, "changes.show");
  await app.until("the changed file", () => document.querySelector(".changes button"));
  await app.eval(() => document.querySelector<HTMLElement>(".changes button")!.click());
  await app.until("its changes", () => document.querySelector(".inspector .diff"));
  await take("changes");
  await set(app, "inspector", false);
  await set(app, "inspectorWidth", 340);
  await perform(app, "pane.maximize");

  // What finished and has not been read, and how it can look.
  await dialog({ type: "settings", section: "effects" });
  await app.until("the marks", () => document.querySelectorAll(".of-unread").length === 6);
  await app.eval(() => document.querySelectorAll(".of-unread")[3].scrollIntoView({ block: "center" }));
  await take("unread");
  await dialog(null);

  // The light that says that an agent finished, one look after another.
  await app.resize(1000, 625);
  const frames = mkdtempSync(join(work, "frames-"));
  const shots: string[] = [];
  for (const look of ["comet", "confetti"]) {
    await set(app, "flashLook", look);
    await dialog({ type: "settings", section: "effects" });
    await app.click(/^(Probar|Try it)$/, { within: ".settings" });
    await app.until("the light", () => { const all = document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest(".flash:not(.look-try *)")); for (const one of all) one.pause(); return all.length > 0; });
    await dialog(null);
    await app.until("no dialog", () => !document.querySelector(".settings"));
    for (let step = 1; step <= 12; step++) {
      await app.eval((at) => { for (const one of document.getAnimations()) if ((one.effect as KeyframeEffect).target?.closest(".flash:not(.look-try *)")) one.currentTime = at * Number(one.effect!.getComputedTiming().endTime); }, step / 13);
      const path = join(frames, `${look}-${step}.png`);
      await app.snapshot(path);
      shots.push(path);
    }
    await app.eval(() => { for (const one of document.getAnimations()) if ((one.effect as KeyframeEffect).target?.closest(".flash")) one.finish(); });
    await sleep(200);
  }
  execFileSync("sips", ["-Z", "720", ...shots], { stdio: "ignore" });
  writeFileSync(join(to, "finished.png"), apng(shots.map((path) => readFileSync(path)), 110));
  await app.resize(1240, 775);

  // What was run in this project the last days.
  const projectId = (await panes(app)).find((pane) => pane.id === shell1)!.projectId;
  const ran: [string, number, number][] = [["pnpm dev", 14, 0], ["pnpm test", 11, 0], ["git push", 8, 0], ["docker compose up -d", 6, 0], ["pnpm build", 5, 1], ["git switch -c cart", 2, 0], ["psql -h localhost shop", 3, 0], ["curl -s localhost:3000/health", 4, 0]];
  await app.eval(async ({ projectId, cwd, ran }) => {
    await window.__cf.ipc.historyClear(projectId);
    for (const [command, times, exitCode] of ran) for (let n = 0; n < times; n++) await window.__cf.ipc.historyAdd(projectId, { command, cwd, exitCode, startedAt: Date.now() - n * 7_200_000 - 60_000, durationMs: 900, output: null }, 90);
  }, { projectId, cwd: shop, ran });
  await goTo(shell1);
  await perform(app, "history.search");
  await app.until("the history", () => document.querySelectorAll('[role="option"]').length >= 8);
  await take("history");
  await dialog(null);

  const every = (id: string, name: string, what: object, when: object) => ({ id, name, on: true, what, cwd: shop, when, late: false, tell: true });
  await set(app, "remotes", [{ id: "web", name: "web", host: "web.example.com", user: "ana", port: "", key: "", jump: "", tunnels: "", command: "", keepAlive: false, forwardAgent: false }]);
  await set(app, "jobs", [
    every("a", say.jobs[0], { kind: "command", command: "./backup.sh" }, { kind: "every", count: 6, unit: "h" }),
    every("b", say.jobs[1], { kind: "agent", agent: "claude", task: say.task, account: "" }, { kind: "every", count: 24, unit: "h" }),
    every("c", say.jobs[2], { kind: "remote", remote: "web", command: "df -h", keep: false }, { kind: "every", count: 30, unit: "m" }),
  ]);
  await sleep(300);
  await app.eval(() => window.__cf.jobs.setState({ runs: Object.fromEntries([["a", 95], ["b", 340], ["c", 12]].map(([id, ago]) => [id, [{ at: Date.now() - Number(ago) * 60_000, end: Date.now() - Number(ago) * 60_000 + 40_000, how: "ok" }]])) }));
  await perform(app, "job.list");
  await take("scheduled");
  await dialog(null);
  await set(app, "jobs", []);
  await set(app, "remotes", []);

  await app.resize(1200, 780);
  await set(app, "theme", "light");
  await set(app, "usageLogs", true);
  await perform(app, "usage.show");
  await app.until("the tiles", () => document.querySelector(".tiles"), undefined, 15_000);
  await app.until("the limits", () => document.querySelectorAll(".modal.usage .limit").length >= 2, undefined, 15_000);
  await app.eval(() => window.__cf.settings.getState().set("plans", window.__cf.settings.getState().settings.plans.filter((one: { id: string }) => one.id === "claude")));
  await take("usage");
  await dialog(null);
  await set(app, "theme", "dark");

  await set(app, "darkTheme", "synthwave");
  await set(app, "neon", true);
  await dialog({ type: "settings", section: "appearance" });
  await app.until("the themes", () => document.querySelector(".gallery"));
  await take("themes");
  await set(app, "darkTheme", "dark");
  await set(app, "neon", false);
  await dialog({ type: "settings", section: "prompt" });
  await set(app, "prompt", { ...(await app.eval(() => window.__cf.settings.getState().settings.prompt)), style: "round", scheme: "vivid", twoLines: true, frame: true });
  await take("prompt");
  await dialog(null);

  await app.resize(1240, 775);
  const last = await newTab(app);
  await app.shows(/╰─❯/, last);
  await run(app, `cd ${shop}`);
  await clear();
  await run(app, "npx vitest");
  await app.eval(({ id, path }) => window.__cf.openFile(window.__cf.workspace.getState().panes[id], path), { id: last, path: join(shop, "src", say.file) });
  await app.until("the file", () => document.querySelector(".editor .cm-content")?.textContent?.includes("reduce"), undefined, 10_000);
  await perform(app, "view.files");
  await app.until("the file in the list", (file) => document.querySelector(`.tree [title="src/${file}"]`), say.file);
  await take("editor");
  rmSync(work, { recursive: true, force: true });
}
afterAll(closeAll);
describe.runIf(out)("the pictures of the README", () => {
  for (const language of ["en", "es"] as const) it.concurrent(language, () => pictures(language, join(out as string, language)), 170_000);
});
