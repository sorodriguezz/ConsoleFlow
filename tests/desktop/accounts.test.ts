import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, newTab, panes, perform, run, set, sleep } from "./page";

const claude = fileURLToPath(new URL("../services/claude.mjs", import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-accounts-")));
const own = join(work, "claude");
const profile = newProfile();
const folders = () => { const at = join(profile, "accounts", "claude"); return existsSync(at) ? readdirSync(at).map((id) => join(at, id)) : []; };
const kept = () => app.eval(() => { const { accounts, accountNow, plans } = window.__cf.settings.getState().settings; return { accounts, accountNow, plans } as { accounts: { id: string; name: string }[]; accountNow: Record<string, string>; plans: { account: string; plan: string }[] }; });
const add = async (name: string) => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "account", agent: "claude" } }));
  await app.fill('[role="dialog"] input:not([type=checkbox])', name);
  await app.click("Iniciar sesión", { within: '[role="dialog"]' });
};
const ring = () => app.eval(() => document.querySelector<HTMLElement>(".plan-left")!.click());
const picture = async (name: string) => { if (process.env.SHOTS) { await sleep(400); await app.snapshot(join(process.env.SHOTS, `${name}.png`)); } };
let app: App;

beforeAll(async () => {
  mkdirSync(join(own, "skills"), { recursive: true });
  writeFileSync(join(own, "CLAUDE.md"), "mis instrucciones");
  writeFileSync(join(own, "signed"), "");
  app = await launch(profile, { CLAUDE_CONFIG_DIR: own, CODEX_HOME: join(work, "codex") });
  await app.shows(/%/);
  await set(app, "agentPaths", { claude, codex: "/nada", agy: "/nada" });
  await app.until("the agents", () => window.__cf.workspace.getState().clis?.some((cli: { id: string; path: string | null }) => cli.id === "claude" && cli.path?.endsWith("claude.mjs")), undefined, 15_000);
});
afterAll(closeAll);

it("one that is given up leaves nothing", async () => {
  mkdirSync(join(own, "skills", "espera"));
  await add("Nunca");
  await app.until("the wait", () => document.querySelector(".signing-in") !== null);
  await eventually("its folder", async () => folders().length === 1);
  await app.click("Cancelar", { within: '[role="dialog"]' });
  await eventually("nothing", async () => folders().length === 0);
  expect((await kept()).accounts).toEqual([]);
  // What it was sharing is where it was.
  expect(existsSync(join(own, "skills", "espera"))).toBe(true);
  rmdirSync(join(own, "skills", "espera"));
});

it("another one signs in by itself, with the same instructions and not the same sign-in", async () => {
  await add("Personal");
  await eventually("it", async () => (await kept()).accounts.length === 1);
  const [folder] = folders();
  expect(lstatSync(join(folder, "CLAUDE.md")).isSymbolicLink()).toBe(true);
  expect(readFileSync(join(folder, "CLAUDE.md"), "utf8")).toBe("mis instrucciones");
  expect(lstatSync(join(folder, "signed")).isSymbolicLink()).toBe(false);
  expect(lstatSync(folder).mode & 0o077).toBe(0);
  await eventually("how much each has used", async () => (await kept()).plans.length === 2, 15_000);
  expect((await kept()).plans.map((one) => one.plan)).toEqual(["max", "pro"]);
});

it("its ring opens the accounts, and the chosen one is for what is opened next", async () => {
  await ring();
  await app.until("both", () => document.querySelectorAll('.accounts [role="radio"]').length === 2 && document.querySelectorAll(".accounts .limit").length === 6);
  expect(await app.eval(() => { const box = document.querySelector(".accounts")!.getBoundingClientRect(); return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth; })).toBe(true);
  await picture("cuentas");
  await app.click(/^Personal/, { within: ".accounts" });
  await app.until("it closed", () => document.querySelector(".accounts") === null);
  const [{ id }] = (await kept()).accounts;
  expect((await kept()).accountNow).toEqual({ claude: id });
  expect(await app.eval(() => document.querySelector(".plan-left")!.getAttribute("aria-label"))).toMatch(/^Claude Code, Personal, .*Semana: queda 77 %/);
  // The terminal that was open goes on with the one it had; a new one, where the agent is typed, has this one.
  await run(app, "echo cuenta=$CLAUDE_CONFIG_DIR.");
  await app.shows(`cuenta=${own}.`);
  const shell = await newTab(app);
  await app.shows(/%/, shell);
  await run(app, "echo cuenta=$(basename $CLAUDE_CONFIG_DIR).", shell);
  await app.shows(`cuenta=${id}.`, shell);
});

it("a new agent can have another one only for itself, and says whose it is", async () => {
  const before = (await panes(app)).map((pane) => pane.id);
  await perform(app, "agent.launch");
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.until("the accounts", () => document.querySelectorAll('.account-picker [role="radio"]').length === 2);
  await picture("agente");
  await app.click(/^Principal/, { within: ".account-picker" });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const id = await eventually("its pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  await app.shows("claude de prueba", id);
  expect(await app.screen(id)).not.toContain("con otra cuenta");
  await app.until("its name", () => document.querySelector(".pane.focused .account-chip")?.textContent === "Principal" && [...document.querySelectorAll(".session.agent .says")].some((one) => one.textContent?.startsWith("Principal · ")));
  // Another beside it, with the other one.
  await app.click("Principal", { within: ".pane.focused" });
  await app.click(/^Abrir otra con Personal/, { within: '[role="menu"]' });
  const other = await eventually("the other", async () => (await panes(app)).find((pane) => !before.includes(pane.id) && pane.id !== id)?.id);
  await app.shows("con otra cuenta", other);
  await picture("sesiones");
});

it("the window lights up when an agent finishes, and not when that is off", async () => {
  const lit = () => app.eval(() => { const one = document.querySelector(".flash"); return one ? getComputedStyle(one).pointerEvents : null; });
  const agent = (await panes(app)).findLast((pane) => pane.agent)!.id;
  await set(app, "flash", false);
  await app.type("hola\r", agent);
  await app.type("termina\r", agent);
  await sleep(1200);
  expect(await lit()).toBeNull();
  await set(app, "flash", true);
  await app.type("hola\r", agent);
  await app.type("termina\r", agent);
  await eventually("the light", async () => (await lit()) === "none");
});

it("or only the pane where it finished, exactly over it, and nothing when it is not in sight", async () => {
  const agent = (await panes(app)).findLast((pane) => pane.agent)!.id;
  await set(app, "flashPlace", "pane");
  await sleep(1600);
  const lights = () => app.eval(() => [...document.querySelectorAll<HTMLElement>(".pane > .flash")].map((one) => {
    const box = (what: Element) => { const { left, top, width, height } = what.getBoundingClientRect(); return [left, top, width, height].map(Math.round).join(); };
    return { of: one.parentElement!.dataset.pane, fits: box(one) === box(one.parentElement!) };
  }));
  expect(await lights()).toEqual([]);
  const many = await app.eval(() => document.querySelectorAll(".pane").length);
  expect(many).toBeGreaterThan(1);
  await app.type("hola\r", agent);
  await app.type("termina\r", agent);
  await eventually("its light", async () => (await lights()).length > 0);
  expect(await lights()).toEqual([{ of: agent, fits: true }]);
  await picture("destello-panel");
  // Over its terminal, and under a window that is over the terminals.
  const onTop = () => app.eval(() => {
    const light = document.querySelector<HTMLElement>(".pane > .flash")!;
    light.style.pointerEvents = "auto";
    const { left, top, width, height } = light.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    light.style.pointerEvents = "";
    return hit === light;
  });
  expect(await onTop()).toBe(true);
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "terminal" } }));
  await app.until("the settings", () => document.querySelector(".settings .field .select"));
  expect(await onTop()).toBe(false);
  // The name of a list does not open it; the list itself does.
  const opened = () => app.eval(() => document.querySelector(".settings .field .select")!.getAttribute("aria-expanded"));
  await app.eval(() => document.querySelector<HTMLElement>(".settings .field:has(.select) label")!.click());
  await sleep(200);
  expect(await opened()).not.toBe("true");
  await app.eval(() => document.querySelector<HTMLElement>(".settings .field .select")!.click());
  await eventually("the list", async () => (await opened()) === "true");
  await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
  // Behind another tab nothing lights up, and coming back does not show it late.
  await newTab(app);
  await sleep(1600);
  await app.type("hola\r", agent);
  await app.type("termina\r", agent);
  await sleep(1500);
  expect(await lights()).toEqual([]);
  await perform(app, "pane.close");
  await eventually("back", () => app.eval((id) => !!document.querySelector(`[data-pane="${id}"]`), agent));
  await sleep(300);
  expect(await lights()).toEqual([]);
  await set(app, "flashPlace", "window");
});

it("a sound is made when an agent finishes where nobody is looking, though the app is in front", async () => {
  // What gets to the speakers is measured, at almost no volume.
  await app.eval(() => {
    const heard: { state: string; peak: number }[] = ((window as any).heard = []);
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...rest: any[]) {
      if (to === this.context.destination) {
        const one = { state: "", peak: 0 };
        heard.push(one);
        const meter = this.context.createAnalyser();
        connect.call(this, meter as any);
        const read = setInterval(() => {
          const all = new Float32Array(meter.fftSize);
          meter.getFloatTimeDomainData(all);
          one.peak = Math.max(one.peak, ...all);
          if (one.state !== "closed") one.state = this.context.state;
          if (one.state === "closed") clearInterval(read);
        }, 10);
      }
      return connect.call(this, to, ...rest);
    } as typeof connect;
  });
  const heard = () => app.eval(() => (window as any).heard as { state: string; peak: number }[]);
  const inFront = () => app.eval(() => window.__cf.workspace.setState({ windowFocused: true }));
  const agent = (await panes(app)).findLast((pane) => pane.agent)!.id;
  const ends = async () => {
    await inFront();
    await app.type("hola\r", agent);
    await inFront();
    await app.type("termina\r", agent);
    await sleep(1500);
  };
  await set(app, "soundLevel", 10);
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), agent);
  await set(app, "sound", true);
  await ends();
  expect(await heard()).toEqual([]);
  await newTab(app);
  await set(app, "sound", false);
  await ends();
  expect(await heard()).toEqual([]);
  await set(app, "sound", true);
  await ends();
  await eventually("it sounds, once, and leaves nothing open", async () => (await heard()).length === 1 && (await heard())[0].state === "closed");
  expect((await heard())[0].peak).toBeGreaterThan(0.001);
  await set(app, "sound", false);
});

it("what is taken from the list of files to a terminal is written there: a file, and a folder", async () => {
  // Not in the temporary folder of the system: what comes from there is copied.
  const there = join(realpathSync(mkdtempSync(process.platform === "win32" ? join(work, "cf-") : process.platform === "darwin" ? "/tmp/cf-" : "/var/tmp/cf-")), "mis cosas");
  mkdirSync(join(there, "una carpeta"), { recursive: true });
  writeFileSync(join(there, "nota.txt"), "");
  const id = await newTab(app);
  await app.shows(/%/, id);
  await run(app, `cd '${there}' && git init -q .`, id);
  await perform(app, "view.files");
  await app.until("the list", () => document.querySelectorAll('.tree [role="treeitem"]').length >= 2);
  const take = (name: string) => app.eval(async (name) => {
    const row = [...document.querySelectorAll<HTMLElement>('.tree [role="treeitem"]')].find((one) => one.textContent?.includes(name))!;
    const [from, to] = [row, document.querySelector(".pane.focused")!].map((one) => one.getBoundingClientRect());
    const say = (on: EventTarget, type: string, x: number, y: number) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
    say(row, "pointerdown", from.x + 20, from.y + 8);
    say(window, "pointermove", to.x + to.width / 2, to.y + to.height / 2);
    await new Promise((done) => setTimeout(done, 60));
    const seen = document.querySelector(".dragged")?.textContent === name && document.querySelector(".pane.focused .drop.on") !== null;
    say(window, "pointerup", to.x + to.width / 2, to.y + to.height / 2);
    return seen;
  }, name);
  expect(await take("una carpeta")).toBe(true);
  await eventually("the folder", async () => (await app.screen(id)).replace(/\n/g, "").includes(`'${join(there, "una carpeta")}'`));
  expect(await take("nota.txt")).toBe(true);
  await eventually("the file", async () => (await app.screen(id)).replace(/\n/g, "").includes(`'${join(there, "nota.txt")}'`));
  expect(await app.eval(() => document.querySelector(".dragged, .drop.on"))).toBeNull();
  await app.type("\u0003", id);
});

it("one in use is not taken away; free, it goes with its folder and what it shared stays", async () => {
  const { accounts: [{ id }] } = await kept();
  const removing = async () => {
    await ring();
    await app.click("Más acciones de Personal", { within: ".accounts" });
    await app.click("Quitar de ConsoleFlow…", { within: '[role="menu"]' });
  };
  await removing();
  await app.until("why not", () => document.querySelector(".toasts")?.textContent?.includes("está en uso"));
  expect(folders()).toHaveLength(1);
  await app.eval((id) => window.__cf.workspace.setState((s: { panes: Record<string, { accounts?: Record<string, string> }> }) => ({ panes: Object.fromEntries(Object.entries(s.panes).map(([key, pane]) => [key, pane.accounts?.claude === id ? { ...pane, accounts: {} } : pane])) })), id);
  await app.eval(() => document.querySelector(".accounts") && document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await app.until("it closed", () => document.querySelector(".accounts") === null);
  await removing();
  await app.click("Quitar", { within: '[role="dialog"].modal' });
  await eventually("none", async () => (await kept()).accounts.length === 0 && folders().length === 0);
  expect(await kept()).toMatchObject({ accountNow: {}, plans: [{ account: "" }] });
  expect(readFileSync(join(own, "CLAUDE.md"), "utf8")).toBe("mis instrucciones");
});
