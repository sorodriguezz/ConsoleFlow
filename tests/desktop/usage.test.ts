import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, panes, perform, run, set, sleep } from "./page";

const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const quiet = fileURLToPath(new URL("../services/quiet-agent.mjs", import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-usage-")));
const SECRET = "texto-de-una-conversacion";
let app: App;

const project = (name: string) => {
  const path = join(work, name);
  mkdirSync(join(path, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", path]);
  return path;
};
const start = async (folder: string) => {
  const before = (await panes(app)).map((pane) => pane.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), folder);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const id = await eventually("the agent's pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  await app.shows("claude de prueba", id);
  return id;
};
const plans = () => app.eval(() => window.__cf.settings.getState().settings.plans as { id: string; plan: string; problem: string | null; limits: { kind: string; used: number }[] }[]);
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));
const rows = () => app.eval(() => [...document.querySelectorAll(".sidebar .session.agent")].map((one) => one.textContent ?? ""));

beforeAll(async () => {
  // Records of a made-up afternoon, away from the ones of whoever is at the machine.
  const logs = join(work, "claude", "projects", "p");
  mkdirSync(logs, { recursive: true });
  const at = (minutes: number) => new Date(Date.now() - 7_200_000 + minutes * 60_000).toISOString();
  const answer = (id: string, minutes: number) => ({ type: "assistant", timestamp: at(minutes), message: { id, model: "claude-opus-5-6", content: SECRET, usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } } });
  writeFileSync(join(logs, "a.jsonl"), `${[{ type: "user", timestamp: at(0), message: { content: SECRET } }, answer("m1", 1), answer("m1", 1), answer("m2", 3)].map((one) => JSON.stringify(one)).join("\n")}\n`);
  app = await launch(undefined, { CLAUDE_CONFIG_DIR: join(work, "claude"), CODEX_HOME: join(work, "codex") });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  // They are looked for again, and until they are found there is no usage to show.
  await app.until("the agents", () => window.__cf.workspace.getState().clis?.some((cli: { id: string; path: string | null }) => cli.id === "claude" && cli.path?.endsWith("claude.mjs")), undefined, 15_000);
});
afterAll(closeAll);

describe("the subscriptions", () => {
  it("nobody is asked by opening the app", async () => expect(await plans()).toEqual([]));

  it("say what each program says, and stay in sight", async () => {
    await perform(app, "usage.show");
    await app.until("the limits", () => document.querySelectorAll(".modal.usage .limit").length === 3, undefined, 12_000);
    const said = await plans();
    expect(said.find((one) => one.id === "claude")).toMatchObject({ plan: "max", problem: null, limits: [{ used: 42 }, { used: 68 }, { used: 12 }] });
    await shut();
    // The fullest window is the one that matters.
    expect(await app.eval(() => document.querySelector(".plan-left")?.getAttribute("aria-label"))).toMatch(/^Claude Code, Semana: queda 32 %/);
    // Its mark says whose it is; pointing at it shows the rest.
    expect(await app.eval(() => document.querySelector(".plan-left svg.mark") !== null)).toBe(true);
    const point = (type: string) => app.eval((type) => { document.querySelector(".plan-left")!.dispatchEvent(new PointerEvent(type, { bubbles: true, relatedTarget: document.body })); }, type);
    await point("pointerover");
    await app.until("all its limits", () => document.querySelectorAll(".plan-peek .limit").length === 3);
    expect(await app.eval(() => document.querySelector(".plan-peek h4")?.textContent)).toContain("Claude Code");
    expect(await app.eval(() => { const box = document.querySelector(".plan-peek")!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth; })).toBe(true);
    await point("pointerout");
    await app.until("it goes", () => document.querySelector(".plan-peek") === null);
  });
});

describe("the row of what is left", () => {
  it("fits three in a narrow sidebar, and the settings keep their place", async () => {
    const before = await plans();
    const hour = 3_600_000;
    const one = (id: string, name: string, used: number[], left: number) => ({ id, name, account: "", plan: "pro", problem: null, readAt: Date.now(), limits: used.map((used, at) => ({ kind: at ? "weekly" : "session", scope: null, minutes: 300, used, resetsAt: Date.now() + left * hour })) });
    await app.eval((all) => window.__cf.settings.setState((s: any) => ({ settings: { ...s.settings, plans: all } })), [one("claude", "Claude Code", [0, 0], 3), one("codex", "Codex CLI", [60, 81], 3), one("agy", "Antigravity", [100, 30], 0.75)]);
    const seen = () => app.eval(() => {
      const inside = (it: Element) => { const [a, b] = [it.getBoundingClientRect(), document.querySelector(".sidebar")!.getBoundingClientRect()]; return a.width > 0 && a.left >= b.left && a.right <= b.right; };
      return { says: [...document.querySelectorAll<HTMLElement>(".plan-left b")].map((it) => it.innerText.replace(/\s/g, "")), cut: [...document.querySelectorAll<HTMLElement>(".plan-left b")].some((it) => it.scrollWidth > it.clientWidth), inside: [...document.querySelectorAll(".plan-left")].every(inside), settings: inside(document.querySelector('.sidebar footer [aria-label="Ajustes"] svg')!), word: document.querySelector<HTMLElement>(".sidebar footer .new-agent span")!.offsetWidth > 40 };
    });
    for (const width of [160, 232, 420]) {
      await set(app, "sidebarWidth", width);
      await sleep(150);
      expect(await seen(), String(width)).toEqual({ says: width === 160 ? ["100", "19", "44m"] : ["100%", "19%", "44m"], cut: false, inside: true, settings: true, word: true });
      if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, `limites-${width}.png`));
    }
    // The others fit too, from the narrowest one.
    // Also with the wide letters some systems have.
    for (const [look, face] of ["parts", "fill", "rings", "numbers", "list", "bars"].flatMap((look) => [[look, ""], [look, "Verdana"]])) {
      await set(app, "limitLook", look);
      await app.eval((face) => document.documentElement.style.setProperty("--ui", face), face);
      for (const width of [160, 232]) {
        await set(app, "sidebarWidth", width);
        await sleep(600);
        expect(await seen(), `${look} ${face} ${width}`).toMatchObject({ cut: false, inside: true, settings: true });
        if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, `limites-${look}-${width}.png`));
      }
    }
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "usage" } }));
    // Whose it is and its number are level in all of them.
    const level = () => app.eval(() => [...document.querySelectorAll(".left")].every((one) => { const [a, b] = [one.querySelector(".who-left")!, one.querySelector("b")!].map((it) => it.getBoundingClientRect()); return Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 2 && b.left > a.left; }));
    await app.until("each one, to choose", () => document.querySelectorAll(".limit-look").length === 6);
    expect(await level()).toBe(true);
    expect(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".limit-look, .limit-look b")].some((one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight + 1))).toBe(false);
    if (process.env.SHOTS) {
      await app.eval(() => document.querySelector(".limit-look")!.scrollIntoView({ block: "center" }));
      await sleep(400);
      await app.snapshot(join(process.env.SHOTS, "limites-elegir.png"));
    }
    await app.click("Barras");
    // What is left, or what is used: everywhere the same.
    await app.click("Lo usado");
    await app.until("used", () => /: usado \d+ %/.test(document.querySelector(".plan-left")?.getAttribute("aria-label") ?? "") && document.querySelector(".limit-look b")?.textContent === "28%");
    const both = await app.eval(() => { const one = document.querySelector(".plan-left")!; return [/usado (\d+)/.exec(one.getAttribute("aria-label")!)![1] + "%", one.querySelector("b")!.textContent]; });
    expect(both[0]).toBe(both[1]);
    if (process.env.SHOTS) (await sleep(300), await app.snapshot(join(process.env.SHOTS, "consumo-usado.png")));
    await app.click("Lo que queda");
    await app.until("left", () => /: queda \d+ %/.test(document.querySelector(".plan-left")?.getAttribute("aria-label") ?? ""));
    expect(await app.eval(() => window.__cf.settings.getState().settings.limitLook as string)).toBe("bars");
    await app.press("Escape");
    await set(app, "sidebarWidth", 232);
    if (process.env.SHOTS) {
      await app.resize(700, 600);
      await sleep(400);
      await app.snapshot(join(process.env.SHOTS, "limites-iconos.png"));
      await app.resize(1280, 800);
    }
    await app.eval((all) => window.__cf.settings.setState((s: any) => ({ settings: { ...s.settings, plans: all } })), before);
  });
});

describe("the activity", () => {
  it("is read only when it is asked for, counts each answer once, and keeps no text", async () => {
    const known = () => app.eval(() => window.__cf.ipc.usageRows(false, () => {}) as Promise<{ agent: string; input: number; output: number; prompts: number }[]>);
    expect(await known()).toEqual([]);
    await perform(app, "usage.show");
    await app.click("Leer los registros");
    await app.until("the tiles", () => document.querySelector(".tiles") !== null, undefined, 12_000);
    const sum = (await known()).reduce((all, one) => ({ input: all.input + one.input, output: all.output + one.output, prompts: all.prompts + one.prompts }), { input: 0, output: 0, prompts: 0 });
    expect(sum).toEqual({ input: 2000, output: 100, prompts: 1 });
    expect(readFileSync(join(app.profile, "consoleflow.db")).includes(SECRET)).toBe(false);
  });

  it("can be deleted, and is not read again by itself", async () => {
    await app.click("Borrar actividad…");
    await app.click("Borrar actividad", { within: '[role="alertdialog"], [role="dialog"]' });
    await eventually("it gone", async () => (await app.eval(() => window.__cf.ipc.usageRows(false, () => {}))).length === 0);
    expect(await app.eval(() => window.__cf.settings.getState().settings.usageLogs)).toBe(false);
    await shut();
    expect(readFileSync(join(work, "claude", "projects", "p", "a.jsonl"), "utf8")).toContain(SECRET);
  });
});

describe("agents at work", () => {
  let [shop, blog] = ["", ""];
  it("each one says what it is doing, and what it asks for", async () => {
    shop = await start(project("tienda"));
    await app.type("usa src/pago.ts\r", shop);
    blog = await start(project("blog"));
    await app.type("permiso cargo test\r", blog);
    await eventually("both", async () => (await rows()).some((row) => row.includes("Lee src/pago.ts")) && (await rows()).some((row) => row.includes("Pide: cargo test")));
  });

  it("the list can show only the ones that wait, or the ones that work", async () => {
    expect(await app.eval(() => [...document.querySelectorAll(".sidebar .how-many")].map((one) => one.textContent))).toEqual(["1", "1"]);
    // However narrow, what is cut is the word and never the number.
    await set(app, "sidebarWidth", 160);
    await sleep(400);
    if (process.env.SHOTS) await app.snapshot(`${process.env.SHOTS}/estrecha.png`);
    expect(await app.eval(() => {
      const box = document.querySelector(".sidebar > .segmented")!.getBoundingClientRect();
      return [...document.querySelectorAll(".sidebar .how-many")].every((one) => one.getBoundingClientRect().right <= box.right && one.scrollWidth <= one.clientWidth);
    })).toBe(true);
    await set(app, "sidebarWidth", 232);
    if (process.env.SHOTS) {
      await sleep(400);
      await app.snapshot(`${process.env.SHOTS}/numeros.png`);
      await set(app, "theme", "dark");
      await sleep(500);
      await app.snapshot(`${process.env.SHOTS}/numeros-oscuro.png`);
      await set(app, "theme", "light");
    }
    await app.click(/^Esperan 1/, { within: ".sidebar" });
    await eventually("one", async () => (await rows()).length === 1 && (await rows())[0].includes("cargo test"));
    await app.click(/^Trabajan 1/, { within: ".sidebar" });
    await eventually("the other", async () => (await rows()).length === 1 && (await rows())[0].includes("src/pago.ts"));
    await app.click("Todos", { within: ".sidebar" });
    await app.type("2\r", blog);
  });

  it("what a turn changed is told apart from the rest", async () => {
    await app.type("edita src/rutas.ts\r", blog);
    await perform(app, "changes.show");
    await app.until("the turn", () => /edita src\/rutas\.ts.*1 archivo.*\+3.*1/.test(document.querySelector(".turns")?.textContent ?? ""), undefined, 10_000);
  });

  it("one that was typed by hand is recognised too", async () => {
    await app.shows(/%/, await newTab(app));
    writeFileSync(join(work, "claude-falso"), "");
    await run(app, `claude() { sleep 3; }`);
    await app.type("claude --resume\r");
    const id = await front(app);
    await app.until("its mark", () => [...document.querySelectorAll(".sidebar .session.agent .name")].some((one) => one.textContent === "claude --resume"));
    await app.type("\u0003", id);
  });

  // Codex turns its title and Antigravity a line of its screen: neither of them tells the app anything.
  it.each(["codex", "agy"])("%s is seen working, though it says nothing", async (name) => {
    const program = join(work, name);
    copyFileSync(quiet, program);
    const id = await newTab(app);
    await app.shows(/%/, id);
    const row = () => app.eval((id) => { const one = document.querySelector(`[data-session="${id}"] .session.agent`); return one && { text: one.textContent ?? "", working: !!one.querySelector(".who.working") }; }, id);
    await app.type(`${program}\r`, id);
    await app.shows("agente callado", id);
    await eventually("its row", async () => (await row()) !== null);
    // Neither what is typed nor a list that looks like a spinner is work.
    await app.type("lista\r", id);
    await app.shows("enter to confirm", id);
    await sleep(900);
    expect(await row()).toMatchObject({ working: false });
    await app.type("hola\r", id);
    await eventually("at work", async () => (await row())?.working && (await row())?.text.includes("Trabajando"));
    await app.type("basta\r", id);
    await app.shows("¡Hola!", id);
    await eventually("at rest", async () => !(await row())?.working);
    expect((await row())?.text).not.toMatch(/[\u2801-\u28ff]/u);
    await app.type("fin\r", id);
    await eventually("gone", async () => (await row()) === null);
  });

  // Nothing but its screen says that it stopped: `claude` typed in a shell is like this too.
  it.each(["codex", "agy"])("%s that finished where nobody was looking stays unread until it is opened", async (name) => {
    const program = join(work, name);
    copyFileSync(quiet, program);
    // Whoever is at the machine may be in another window, and what ends behind it is not seen.
    const inFront = () => app.eval(() => window.__cf.workspace.setState({ windowFocused: true }));
    const id = await newTab(app);
    await app.shows(/%/, id);
    const look = () => app.eval((id) => {
      const row = document.querySelector(`[data-session="${id}"] .session`)!;
      const { tabs, active } = window.__cf.workspace.getState();
      const tab = tabs.find((one: { focused: string }) => one.focused === id);
      return { unread: !!row.closest(".entry.unread") && !!row.querySelector(".who.done") && row.textContent!.includes("Sin leer"), working: !!row.querySelector(".who.working"), front: tab.id === active };
    }, id);
    await app.type(`${program}\r`, id);
    await app.shows("agente callado", id);
    // In front, its end is seen as it happens.
    await app.type("hola\r", id);
    await eventually("at work", async () => (await look()).working);
    await sleep(3300);
    await app.type("basta\r", id);
    await eventually("at rest", async () => !(await look()).working);
    await sleep(2500);
    await inFront();
    await sleep(300);
    expect(await look()).toEqual({ unread: false, working: false, front: true });
    // From another tab, it is not.
    await app.type("hola\r", id);
    await eventually("at work again", async () => (await look()).working);
    await newTab(app);
    await sleep(3300);
    await app.type("basta\r", id);
    await eventually("unread", async () => (await look()).unread);
    expect(await look()).toEqual({ unread: true, working: false, front: false });
    // Its row says it, and not a message over the rest.
    expect(await app.eval(() => document.querySelector(".toasts")?.textContent ?? "")).not.toMatch(/terminó/);
    if (process.env.SHOTS) {
      await set(app, "theme", name === "agy" ? "dark" : "light");
      for (const at of [0, 1]) {
        await app.snapshot(join(process.env.SHOTS, `sin-leer-${name}-${at}.png`));
        await sleep(3000);
      }
    }
    // Working again is what counts, and its new end is news again.
    await app.type("hola\r", id);
    await eventually("busy", async () => (await look()).working && !(await look()).unread);
    await app.type("basta\r", id);
    await eventually("unread again", async () => (await look()).unread);
    await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), id);
    await eventually("read", async () => {
      await inFront();
      const now = await look();
      return now.front && !now.unread;
    });
    // An answer of a moment is news too, if something was asked.
    await newTab(app);
    await app.type("hola\r", id);
    await eventually("a moment", async () => (await look()).working);
    await app.type("basta\r", id);
    await eventually("unread, though short", async () => (await look()).unread);
    await app.type("fin\r", id);
  });
});
