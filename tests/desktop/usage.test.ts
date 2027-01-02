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
    // Both main windows are visible in the sidebar.
    expect(await app.eval(() => document.querySelector(".plan-left")?.getAttribute("aria-label"))).toMatch(/^Claude Code, Sesión: queda 58 %.*, Semana: queda 32 %/);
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
      expect(await seen(), String(width)).toEqual({ says: width === 160 ? ["100", "100", "40", "19", "44m", "70"] : ["100%", "100%", "40%", "19%", "44m", "70%"], cut: false, inside: true, settings: true, word: true });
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
    // Each agent has its mark once, and its limits are level and under the ones of the others.
    const level = () => app.eval(() => [...document.querySelectorAll(".plan-box")].every((box) => {
      const lines = [...box.querySelectorAll(".plan-left")].map((line) => ({ marks: line.querySelectorAll("svg.mark").length, cells: [...line.querySelectorAll(".left")].map((one) => one.getBoundingClientRect()) }));
      return lines.every(({ marks, cells }) => marks === 1 && cells.length === 2 && Math.abs(cells[0].top - cells[1].top) < 1 && cells.every((cell, at) => Math.abs(cell.left - lines[0].cells[at].left) < 1));
    }));
    await app.until("each one, to choose", () => document.querySelectorAll(".limit-look").length === 6);
    expect(await level()).toBe(true);
    expect(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".limit-look, .limit-look b")].filter((one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight + 1).map((one) => `${one.className} ${one.textContent} ${one.scrollWidth}/${one.clientWidth} ${one.scrollHeight}/${one.clientHeight}`))).toEqual([]);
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
    // One that only has a week keeps it under the weeks of the others.
    await app.eval((week) => window.__cf.settings.setState((s: any) => ({ settings: { ...s.settings, limitLook: "fill", theme: "dark", plans: s.settings.plans.map((plan: any) => (plan.id === "agy" ? { ...plan, limits: [week] } : plan)) } })), { kind: "weekly", scope: null, minutes: null, used: 94, resetsAt: null });
    await sleep(600);
    const lefts = await app.eval(() => [...document.querySelectorAll(".sidebar .plan-left")].map((line) => [...line.querySelectorAll(".left")].at(-1)!.getBoundingClientRect().left));
    expect(new Set(lefts).size).toBe(1);
    if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "limites-solo-semana.png"));
    await set(app, "limitLook", "bars");
    await set(app, "theme", "light");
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

  it("its header says what it does and for how long, and what it was asked when that is pressed", async () => {
    await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), shop);
    const said = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".pane-head button.state")].find((one) => one.getClientRects().length > 0)?.textContent ?? "");
    await eventually("the step and the time", async () => /^Lee (src\/)?pago\.ts\s*\d+:\d\d$/.test(await said()));
    await app.eval(() => [...document.querySelectorAll<HTMLElement>(".pane-head button.state")].find((one) => one.getClientRects().length > 0)!.click());
    await app.until("the message", () => document.querySelector(".told")?.textContent?.includes("usa src/pago.ts"));
    await app.press("Escape");
    await app.until("it gone", () => !document.querySelector(".told"));
    await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), blog);
  });

  it("its buttons come beside its name, and the time below does not move", async () => {
    const look = () => app.eval((id) => {
      const row = document.querySelector<HTMLElement>(`[data-session="${id}"]`)!;
      const box = (what: string) => row.querySelector(what)!.getBoundingClientRect();
      return { right: box(".since").right, time: box(".since").top, tools: box(".entry-tools svg:last-child").bottom, shown: getComputedStyle(row.querySelector(".entry-tools")!).opacity };
    }, blog);
    const before = await look();
    // As with the pointer over it: the keyboard on its menu shows them the same.
    await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .entry-tools button`)!.click(), blog);
    await eventually("its buttons", async () => (await look()).shown === "1");
    if (process.env.SHOTS) await app.snapshot(`${process.env.SHOTS}/fila.png`);
    const after = await look();
    expect(after.right).toBeCloseTo(before.right, 0);
    expect(after.tools).toBeLessThanOrEqual(after.time + 1);
    await app.press("Escape");
  });

  it("only an agent that is its own process can be answered from a phone", async () => {
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "remote" } }));
    await app.until("the terminals", () => document.querySelector(".settings")?.textContent?.includes("Terminales"));
    const offered: string[] = [];
    for (const at of await app.eval(() => [...document.querySelectorAll<HTMLElement>('.settings [aria-haspopup="listbox"]')].map((_, i) => i).slice(2))) {
      await app.eval((at) => [...document.querySelectorAll<HTMLElement>('.settings [aria-haspopup="listbox"]')][at].click(), at);
      await app.until("its list", () => !!document.querySelector('[role="option"]'));
      offered.push(await app.eval(() => [...document.querySelectorAll('[role="option"]')].map((one) => one.textContent).join()));
      await app.eval(() => document.querySelector<HTMLElement>('[role="option"]')!.click());
      await app.until("it closed", () => !document.querySelector('[role="option"]'));
    }
    expect(offered.filter((one) => one === "Privada,Solo lectura,Responder,Control")).toHaveLength(2);
    expect(offered).toContain("Privada,Solo lectura,Control");
    await shut();
  });

  it("the list can show only the ones that wait, or the ones that work", async () => {
    expect(await app.eval(() => [...document.querySelectorAll(".sidebar .how-many")].map((one) => one.textContent))).toEqual(["1", "1"]);
    // Words while they all fit, and icons when they do not: nothing is cut on the way.
    for (const width of [300, 260, 232, 220, 210, 200, 190, 180, 170, 160]) {
      await set(app, "sidebarWidth", width);
      await sleep(250);
      const seen = await app.eval(() => {
        const box = document.querySelector<HTMLElement>(".sidebar > .segmented")!;
        const shown = (what: string) => [...box.querySelectorAll<HTMLElement>(what)].filter((one) => one.getClientRects().length > 0);
        return { inner: box.clientWidth, words: shown(".name").length, icons: shown("svg").length, cut: shown(".name").filter((one) => one.scrollWidth > one.clientWidth).length + shown("button").filter((one) => one.scrollWidth > one.clientWidth).length };
      });
      if (process.env.SHOTS) console.log(width, JSON.stringify(seen));
      expect({ width, cut: seen.cut, kinds: [seen.words, seen.icons].sort() }).toEqual({ width, cut: 0, kinds: [0, 3] });
      if (width === 300) expect(seen.words).toBe(3);
      if (width === 160) expect(seen.icons).toBe(3);
    }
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
    // A list as wide as its panel, and not a mark.
    expect(await app.eval(() => document.querySelector(".turns")!.getBoundingClientRect().width)).toBeGreaterThan(150);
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

  it.each(["codex", "agy"])("%s does not announce completion when the terminal becomes quiet", async (name) => {
    const program = join(work, name);
    copyFileSync(quiet, program);
    const id = await newTab(app);
    await app.shows(/%/, id);
    await app.type(`${program}\r`, id);
    await app.shows("agente callado", id);
    await app.type("hola\r", id);
    const observed = () => app.eval((id) => window.__cf.workspace.getState().observed[id], id);
    await eventually("at work", async () => (await observed()) != null);
    await newTab(app);
    await app.type("basta\r", id);
    await eventually("at rest", async () => (await observed()) === null);
    await sleep(2500);
    const ended = await app.eval(async (id) => (await window.__cf.ipc.notices()).some((n: { kind: string; sessionId: string }) => n.kind === "finished" && n.sessionId === id), id);
    expect(ended).toBe(false);
    await app.type("fin\r", id);
  });
});
