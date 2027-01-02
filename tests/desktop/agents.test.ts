import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, notices, open, panes, perform, set, sleep } from "./page";

const service = (name: string) => fileURLToPath(new URL(`../services/${name}`, import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-agents-")));
const project = (name: string) => {
  const path = join(work, name);
  mkdirSync(path);
  execFileSync("git", ["init", "-q", "-b", "main", path]);
  writeFileSync(join(path, "nota.txt"), "uno\n");
  execFileSync("git", ["-C", path, "add", "."]);
  execFileSync("git", ["-C", path, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "x"]);
  return path;
};
let app: App;
const at: Record<string, string> = {};

/** The dialog, as a person uses it. */
async function start(folder: string, where: "tab" | "split" = "tab") {
  const before = (await panes(app)).map((pane) => pane.id);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), folder);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click(/^Junto a la terminal|^En una pestaña/, { within: '[role="dialog"]' });
  await app.click(where === "tab" ? "En una pestaña nueva" : /^Junto a la terminal/, { within: '[role="listbox"]' });
  await app.click(/^(Iniciar|Poner en cola)$/, { within: '[role="dialog"]' });
  const id = await eventually("the agent's pane", async () => (await panes(app)).find((pane) => !before.includes(pane.id))?.id);
  return id;
}

beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
  await set(app, "agentPaths", { claude: service("claude.mjs") });
  for (const name of ["tienda", "blog", "api"]) {
    at[name] = await start(project(name));
    await app.shows("claude de prueba", at[name]);
  }
});
afterAll(closeAll);

describe("three agents in three projects", () => {
  it("one asks, another fails and another finishes, each with its notice", async () => {
    await app.type("permiso touch a.txt\r", at.tienda);
    await app.type("falla\r", at.blog);
    // In front, what ends is seen at once and leaves nothing pending.
    await eventually("both", async () => (await open(app)).length === 2);
    const all = await open(app);
    expect(all.find((n) => n.sessionId === at.tienda)).toMatchObject({ kind: "permission", certainty: "structured", request: { action: "touch a.txt", tool: "Bash" } });
    expect(all.find((n) => n.sessionId === at.blog)).toMatchObject({ kind: "failed" });
    expect(new Set(all.map((n) => n.projectId)).size).toBe(2);

    await app.eval((id) => {
      const s = window.__cf.workspace.getState();
      s.panes[id] && window.__cf.perform("tab.new");
    }, at.api);
    await sleep(300);
    await app.type("termina\r", at.api);
    await eventually("the third", async () => (await open(app)).some((n) => n.sessionId === at.api && n.kind === "finished"));
  });

  it("the same end told twice is one notice", async () => {
    await app.type("repite\r", at.api);
    await app.type("repite\r", at.api);
    await sleep(500);
    expect((await notices(app)).filter((n) => n.sessionId === at.api && n.kind === "finished")).toHaveLength(1);
  });

  it("the way back leads to the exact pane, even with the tabs in another order", async () => {
    await app.eval((id) => {
      const s = window.__cf.workspace.getState();
      const tab = s.tabs.find((one: { focused: string }) => one.focused === id);
      window.__cf.workspace.setState({ tabs: [...s.tabs.filter((one: unknown) => one !== tab), tab] });
    }, at.tienda);
    expect(await front(app)).not.toBe(at.tienda);
    await perform(app, "attention.next");
    await eventually("its pane", async () => (await front(app)) === at.tienda);
    expect(await app.eval(() => document.activeElement?.classList.contains("xterm-helper-textarea"))).toBe(true);
    // Looking at it does not answer it.
    expect((await open(app)).some((n) => n.sessionId === at.tienda)).toBe(true);
  });

  it("answered in its terminal, its notice is over and answers nothing", async () => {
    const [asked] = (await open(app)).filter((n) => n.sessionId === at.tienda);
    await app.type("1\r", at.tienda);
    await app.shows("[touch a.txt] allow (cli)", at.tienda);
    await eventually("the notice to close", async () => (await notices(app)).find((n) => n.id === asked.id)?.state === "resolved");
    await expect(app.invoke("notice_answer", { id: asked.id, fingerprint: asked.fingerprint, approval: { decision: "deny" } })).rejects.toThrow();
  });

  it("two requests that read the same are two, and the answer to one is not the answer to the other", async () => {
    await app.type("doble rm b.txt\r", at.tienda);
    const two = await eventually("two requests", async () => { const now = (await open(app)).filter((n) => n.kind === "permission"); return now.length === 2 && now; });
    expect(two[0].request?.action).toBe(two[1].request?.action);
    await perform(app, "attention.show");
    await app.click("Rechazar", { within: ".notices" });
    await app.shows("[rm b.txt] deny (app)", at.tienda);
    await eventually("one left", async () => (await open(app)).filter((n) => n.kind === "permission").length === 1);
    expect(await app.screen(at.tienda)).not.toContain("allow (app)");
    await app.click("Permitir una vez", { within: ".notices" });
    await app.shows("[rm b.txt] allow (app)", at.tienda);
    await eventually("none left", async () => (await open(app)).filter((n) => n.kind === "permission").length === 0);
  });

  it("an answer that is for something else does nothing", async () => {
    await app.type("permiso touch c.txt\r", at.tienda);
    const asked = await eventually("the request", async () => (await open(app)).find((n) => n.kind === "permission"));
    // A long folder stays inside its box.
    await app.until("the box", () => document.querySelector(".notices .request") !== null);
    expect(await app.eval(() => { const box = document.querySelector<HTMLElement>(".notices .request")!; return box.scrollWidth <= box.clientWidth; })).toBe(true);
    await expect(app.invoke("notice_answer", { id: asked.id, fingerprint: "0".repeat(64), approval: { decision: "allow" } })).rejects.toThrow();
    expect((await open(app)).some((n) => n.id === asked.id)).toBe(true);
    await app.type("2\r", at.tienda);
    await app.shows("[touch c.txt] deny (cli)", at.tienda);
  });
});

describe("a question", () => {
  it("no longer waits once it is answered, though the agent goes on working", async () => {
    await app.type("pregunta ¿Cuál de las dos?\r", at.tienda);
    await eventually("the question", async () => (await open(app)).some((n) => n.sessionId === at.tienda && n.kind === "question"));
    await app.until("that it waits", () => !!document.body.textContent?.includes("te espera"));
    await app.type("la primera\r", at.tienda);
    await app.shows("contestado: la primera", at.tienda);
    await eventually("it closed", async () => !(await open(app)).some((n) => n.kind === "question"));
    await app.until("that it works", () => !document.body.textContent?.includes("te espera"));
    const state = () => app.eval((id) => window.__cf.workspace.getState().statuses[id].state, at.tienda);
    expect(await state()).toBe("working");
    // Ignored from the tray, it is at work again there too.
    await app.type("pregunta ¿Y ahora?\r", at.tienda);
    const asked = await eventually("another", async () => (await open(app)).find((n) => n.kind === "question"));
    expect(await state()).toBe("waiting");
    await app.invoke("notice_dismiss", { id: asked.id });
    await eventually("at work", async () => (await state()) === "working");
    await app.until("that it says so", () => !document.body.textContent?.includes("te espera"));
    await app.type("da igual\r", at.tienda);
    await app.shows("contestado: da igual", at.tienda);
    await app.type("termina\r", at.tienda);
  });
});

describe("what is not a request", () => {
  it("text that looks like one, and silence, are not taken for one", async () => {
    const before = (await notices(app)).filter((n) => n.kind === "permission" || n.kind === "question").length;
    await app.type("grita\r", at.tienda);
    await app.shows("Approve? (y/n)", at.tienda);
    await perform(app, "tab.new");
    const shell = await eventually("a shell", async () => { const id = await front(app); return id !== at.tienda && id; });
    await app.shows(/%/, shell);
    await app.type("echo 'Approve?'; printf '\\033]9;Aprueba esto\\007'; sleep 2\r", shell);
    await perform(app, "tab.new");
    await sleep(2_500);
    const now = await notices(app);
    expect(now.filter((n) => n.kind === "permission" || n.kind === "question")).toHaveLength(before);
    // What a program says about itself is shown as that: its word, with nothing to answer.
    for (const said of now.filter((n) => n.title === "Aprueba esto")) expect(said).toMatchObject({ kind: "info", certainty: "untrusted", request: null });
  });
});

describe("agents at once", () => {
  it("one more starts at once, however many there are", async () => {
    const fourth = await start(join(work, "api"));
    await app.shows("claude de prueba", fourth);
  });

  it("Shift and Enter is another line for the agent, and not its message sent", async () => {
    const id = await start(join(work, "api"));
    await app.shows("claude de prueba", id);
    const sent = await app.eval((id) => {
      const term = window.__cf.terms.get(id);
      const all: string[] = [];
      const send = term.send.bind(term);
      term.send = (data: string) => void all.push(data);
      term.xterm.write("\x1b[?2004h");
      return new Promise<string[]>((done) => term.xterm.write("", () => {
        term.xterm.textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, shiftKey: true, bubbles: true, cancelable: true }));
        term.send = send;
        done(all);
      }));
    }, id);
    expect(sent).toEqual(["\x1b\r"]);
  });

  it("beginning again asks before stopping it, and is no news", async () => {
    const id = await start(join(work, "api"));
    await app.shows("claude de prueba", id);
    const failed = async () => (await notices(app)).filter((n) => n.sessionId === id && n.kind === "failed").length;
    await perform(app, "pane.restart");
    await app.until("the question", () => /^¿Reiniciar y detener/.test(document.querySelector('[role="dialog"] h2')?.textContent ?? ""));
    await app.click("Reiniciar", { within: '[role="dialog"]' });
    await app.until("it again", (id) => window.__cf.terms.get(id).snapshot().phase === "running", id);
    await sleep(600);
    expect(await failed()).toBe(0);
  });

  it("what ended while nobody looked is seen on coming back", async () => {
    const id = await front(app);
    await app.eval(() => window.__cf.workspace.setState({ windowFocused: false }));
    // Closing one that was doing nothing is no news; the end of what it was asked is.
    await app.type("hola\r", id);
    await app.type("termina\r", id);
    const mine = async () => (await notices(app)).filter((n) => n.sessionId === id && n.state === "open");
    await eventually("the notice", async () => (await mine()).length > 0);
    await app.eval(() => window.__cf.cameBack(true));
    await eventually("it seen", async () => (await mine()).length === 0);
  });

  it("says when another one is already in the same folder, and offers a copy apart", async () => {
    await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), join(work, "api"));
    await app.until("the warning", () => document.querySelector('[role="dialog"] .warning')?.textContent?.includes("ya trabaja en esta carpeta"));
    await app.click(/^Trabajar en una copia aparte/, { within: '[role="dialog"]' });
    await app.fill('[role="dialog"] input[placeholder="agente/tarea"]', "agente/prueba");
    await app.click("Iniciar", { within: '[role="dialog"]' });
    const made = await eventually("the copy", async () => (await panes(app)).find((pane) => pane.agent && !Object.values(at).includes(pane.id) && pane.cwd !== join(work, "api"))?.cwd);
    expect(readFileSync(join(made, "nota.txt"), "utf8")).toBe("uno\n");
    expect(execFileSync("git", ["-C", made, "branch", "--show-current"], { encoding: "utf8" }).trim()).toBe("agente/prueba");
    expect(execFileSync("git", ["-C", join(work, "api"), "branch", "--show-current"], { encoding: "utf8" }).trim()).toBe("main");
  });
});

it("an agent that was open does not start again by itself, and goes on with its conversation when told to", async () => {
  const profile = newProfile();
  const first = await launch(profile);
  await first.shows(/%/);
  await set(first, "agentPaths", { claude: service("claude.mjs") });
  const was = app;
  app = first;
  const id = await start(join(work, "blog"));
  app = was;
  await first.shows("claude de prueba", id);
  // Its name is known from the first message.
  await first.type("termina\r", id);
  await eventually("its name", () => first.eval((id) => window.__cf.workspace.getState().panes[id].conversation === "s", id));
  await sleep(1_200);
  await first.quit();
  const second = await launch(profile);
  await eventually("its pane", async () => (await panes(second)).some((pane) => pane.agent));
  await second.until("it to say so", () => document.querySelector(".ended")?.textContent?.includes("no se reinicia solo"));
  await second.click("Continuar la conversación", { within: ".ended" });
  await second.shows("retoma s", id);
});

it("what it was told stays in sight while its answer goes by, and takes back to it", async () => {
  const id = at.api;
  await app.eval((id) => { const s = window.__cf.workspace.getState(); window.__cf.workspace.setState({ active: s.tabs.find((tab: { focused: string }) => tab.focused === id).id }); }, id);
  const seen = () => app.eval(() => document.querySelector(".above:not([inert]) code")?.textContent ?? null);
  await app.type("cuenta 90 primero\r", id);
  await eventually("the first", async () => (await seen()) === "cuenta 90 primero");
  await app.type("cuenta 120 segundo\r", id);
  await eventually("the second", async () => (await seen()) === "cuenta 120 segundo");
  if (process.env.SHOTS) (await sleep(500), await app.snapshot(join(process.env.SHOTS, "mensaje-arriba.png")));
  // Further up, the one that led to what is there.
  await app.eval((id) => window.__cf.terms.get(id).xterm.scrollLines(-150), id);
  await eventually("the first again", async () => (await seen()) === "cuenta 90 primero");
  await app.eval((id) => window.__cf.terms.get(id).xterm.scrollToBottom(), id);
  await eventually("the second again", async () => (await seen()) === "cuenta 120 segundo");
  await app.click(/cuenta 120/, { within: ".above" });
  await eventually("it is on screen", async () => app.eval((id) => { const { buffer, rows } = window.__cf.terms.get(id).xterm; const { active } = buffer; return Array.from({ length: rows }, (_, y) => active.getLine(active.viewportY + y).translateToString(true)).includes("❯ cuenta 120 segundo"); }, id));
  // With the switch off there is none.
  await app.eval((id) => window.__cf.terms.get(id).xterm.scrollToBottom(), id);
  await set(app, "sticky", false);
  await eventually("it is gone", async () => (await seen()) === null);
  await set(app, "sticky", true);
});
