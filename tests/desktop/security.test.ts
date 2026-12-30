import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, perform, run, set, sleep } from "./page";

const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-security-")));
const KEY = `sk-ant-api03-${"zY9xW8vU7t".repeat(5)}`;
const STORED = "clave-guardada-de-senuelo-1234567890";
const profile = newProfile();
let app: App;
let server: Server;
const hits: string[] = [];
const at: Record<string, string> = {};

const here = () => app.eval(() => { const s = window.__cf.workspace.getState(); const { projectId } = s.panes[s.tabs.find((tab: { id: string }) => tab.id === s.active).focused]; return s.projects.find((one: { id: string }) => one.id === projectId) as { id: string; name: string; prefs: { accent?: string; history?: boolean } }; });
const enter = async (name: string) => { await run(app, `cd '${at[name]}'`); await eventually(name, async () => (await here())?.name === name); return (await here()).id; };
const kept = (id: string) => app.eval((id) => window.__cf.ipc.historySearch(id, "", 50) as Promise<{ command: string }[]>, id).then((all) => all.map((one) => one.command));
/** Everything the app left on disk, in one go. */
const onDisk = (folder = profile): string => readdirSync(folder, { withFileTypes: true }).map((one) => (one.isDirectory() ? onDisk(join(folder, one.name)) : one.isFile() && statSync(join(folder, one.name)).size < 5e7 ? readFileSync(join(folder, one.name), "latin1") : "")).join("\n");

beforeAll(async () => {
  server = createServer((request, response) => { hits.push(request.url ?? ""); response.end("x"); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ["tienda", "blog"]) {
    at[name] = join(work, name);
    mkdirSync(at[name]);
    execFileSync("git", ["init", "-q", at[name]]);
  }
  writeFileSync(join(at.tienda, "LEEME.md"), `# Hola\n![x](${url}/imagen.png)\n<img src="${url}/img.png" onerror="window.__malo=1"><iframe src="${url}/marco"></iframe><script>window.__malo=1</script><style>@import url(${url}/estilo)</style><link rel="stylesheet" href="${url}/hoja"><a href="javascript:window.__malo=1">trampa</a> [bueno](${url}/pagina)\n\n<svg><image href="${url}/svg.png"/></svg>`);
  writeFileSync(join(at.tienda, "dibujo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>window.__malo=1</script><image href="${url}/dentro.png" width="9" height="9"/><rect width="40" height="40"/></svg>`);
  app = await launch(profile);
  await app.shows(/%/);
});
afterAll(async () => { await closeAll(); server.close(); });

describe("what is looked at", () => {
  const see = (name: string) => app.eval(async (path) => { const { ipc } = window.__cf; const a = await ipc.attachPath(path); return a as { id: string; name: string; kind: string }; }, join(at.tienda, name));
  it.each(["LEEME.md", "dibujo.svg"])("%s asks nothing to any server and runs nothing", async (name) => {
    await enter("tienda");
    const file = await see(name);
    await app.eval((file) => window.__cf.workspace.setState({ dialog: { type: "view", file, line: null } }), file);
    await app.until("it", () => document.querySelector('[role="dialog"] .preview') !== null);
    await sleep(700);
    expect(hits).toEqual([]);
    expect(await app.eval(() => "__malo" in window)).toBe(false);
    expect(await app.eval(() => document.querySelectorAll(".preview iframe, .preview script, .preview link, .preview style, .preview [onerror], .preview a[href^=javascript]").length)).toBe(0);
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
  });
});

describe("the history", () => {
  it("keeps nothing until it is allowed, then hides keys, and leaves out what it was told", async () => {
    const id = await enter("tienda");
    await run(app, "echo antes-de-permitir");
    expect(await kept(id)).toEqual([]);
    await perform(app, "app.settings");
    await app.click("Historial", { within: '[role="dialog"]' });
    await app.click(/^Recordar los de este proyecto/, { within: '[role="dialog"]' });
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    await eventually("it allowed", async () => (await here()).prefs.history === true);
    await set(app, "historyExclude", ["vault "]);
    await run(app, "echo recordado");
    await run(app, `echo ${KEY} > /dev/null`);
    await run(app, " echo con-espacio");
    await run(app, "vault login 2>/dev/null");
    const all = await eventually("the commands", async () => { const now = await kept(id); return now.length >= 2 && now; });
    expect(all.join("\n")).toContain("echo recordado");
    expect(all.join("\n")).not.toMatch(/antes-de-permitir|con-espacio|vault/);
    expect(all.join("\n")).not.toContain(KEY);
  });

  it("of one project is not offered in another", async () => {
    const other = await enter("blog");
    expect((await kept(other)).join("\n")).not.toContain("recordado");
    expect(await app.eval((id) => window.__cf.ipc.historySuggest(id, "echo", 10), other)).toEqual([]);
  });
});

describe("keys", () => {
  it("are nowhere on disk, nor in what is copied to report a problem, nor in the environment of a shell", async () => {
    const told = JSON.stringify(await app.eval(() => window.__cf.ipc.diagnostics()));
    await run(app, "env | grep -c senuelo-1234567890");
    const env = (await app.screen()).split("\n").filter((line) => /^\d+$/.test(line)).at(-1);
    expect(env).toBe("0");
    for (const place of [told, onDisk(), app.stderr, JSON.stringify(await app.eval(() => ({ ...localStorage })))]) {
      expect(place).not.toContain(STORED);
      expect(place).not.toContain(KEY);
    }
    expect(told).not.toContain(work);
  });
});

describe("two projects", () => {
  /** To a session of that project, from the list. */
  const enterFrom = (name: string) => app.eval((name) => [...document.querySelectorAll<HTMLElement>(".sidebar section")].find((one) => one.getAttribute("aria-label") === name)!.querySelector<HTMLElement>(".session")!.click(), name);
  it("each keeps its colour after starting again, and nothing runs twice", async () => {
    const shop = await enter("tienda");
    await app.click("Dividir a la derecha");
    await sleep(600);
    await app.shows(/%/);
    const blog = await enter("blog");
    await app.eval(() => { const button = [...document.querySelectorAll<HTMLElement>(".sidebar .project")].find((one) => one.textContent?.includes("tienda"))!; const box = button.getBoundingClientRect(); button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + 5, clientY: box.y + 5 })); });
    await app.click("Color", { within: '[role="menu"]' });
    // One under the other, and all inside the window.
    expect(await app.eval(() => { const box = document.querySelector<HTMLElement>('[role="menu"][aria-label="Color"]')!; const all = [...box.querySelectorAll("button")].map((one) => one.getBoundingClientRect()); const own = box.getBoundingClientRect(); return { below: all.every((one, at) => at === 0 || one.top >= all[at - 1].bottom), wide: box.scrollWidth > box.clientWidth, inside: own.top >= 0 && own.bottom <= innerHeight && own.right <= innerWidth }; })).toEqual({ below: true, wide: false, inside: true });
    if (process.env.SHOTS) (await sleep(300), await app.snapshot(join(process.env.SHOTS, "menu-color.png")));
    await app.click("Turquesa", { within: '[role="menu"][aria-label="Color"]' });
    await run(app, `echo una-vez >> '${join(work, "veces")}'`);
    const accent = () => app.eval(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    const general = await accent();
    await enterFrom("tienda");
    await eventually("its colour", async () => (await accent()) !== general);
    const own = await accent();
    await enterFrom("blog");
    await eventually("the general one", async () => (await accent()) === general);
    await sleep(700);
    await app.quit();

    app = await launch(profile);
    await app.shows(/%/);
    const back = await app.eval(() => window.__cf.workspace.getState().projects as { id: string; prefs: { accent?: string } }[]);
    expect(back.find((one) => one.id === shop)?.prefs.accent).toBe("turquoise");
    expect(back.find((one) => one.id === blog)?.prefs.accent).toBeUndefined();
    await enterFrom("tienda");
    await eventually("its colour again", async () => (await accent()) === own);
    await sleep(500);
    expect(readFileSync(join(work, "veces"), "utf8")).toBe("una-vez\n");
    expect((await kept(blog)).join("\n")).not.toContain("recordado");
  });
});
