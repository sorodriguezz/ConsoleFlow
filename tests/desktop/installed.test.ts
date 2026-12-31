import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, perform, set, sleep } from "./page";

/** Without any agent nor Git: what needs them is not there, and comes when they do. */
const work = mkdtempSync(join(tmpdir(), "consoleflow-installed-"));
const NONE = { claude: "/nada", codex: "/nada", opencode: "/nada", agy: "/nada", gemini: "/nada" };
/** One that says when it is run. */
const program = (name: string) => {
  const file = join(work, name);
  writeFileSync(file, `#!/bin/sh\necho x >> '${file}.ran'\necho 1.2.3\n`);
  chmodSync(file, 0o755);
  return file;
};
let app: App;

const body = () => app.eval(() => document.body.innerText);
const tabs = () => app.eval(() => [...document.querySelectorAll(".inspector [role=tab]")].map((one) => one.textContent));
const rows = async () => {
  await perform(app, "app.palette");
  const all = await app.until("the palette", () => document.querySelectorAll(".chooser li").length > 0).then(() => app.eval(() => [...document.querySelectorAll(".chooser li")].map((one) => one.textContent ?? "").join("\n")));
  await perform(app, "app.palette");
  return all;
};
const settings = (section: string) => app.eval((section) => window.__cf.workspace.setState({ dialog: { type: "settings", section } }), section);
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));
const here = () => app.eval(() => window.__cf.settings.getState().settings.agentsHere as string[]);

beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  app = await launch(undefined, { CONSOLEFLOW_TEST_GIT: "http://127.0.0.1:9/git.tar.gz 1 0" });
  await app.shows(/%/);
  await app.click("Cancelar", { within: '[role="dialog"]' });
  await set(app, "agentPaths", NONE);
  await eventually("nobody", async () => (await here()).length === 0);
  await set(app, "inspector", true);
});
afterAll(closeAll);

describe("on a computer without agents or Git", () => {
  it("nothing speaks of agents, usage or changes", async () => {
    await app.until("the panel", () => document.querySelector(".inspector [role=tab]"));
    expect(await tabs()).toEqual(["Archivos"]);
    expect(await body()).not.toMatch(/agente|Consumo|Cambios/i);
    expect(await app.eval(() => document.querySelector('.sidebar [aria-label="Consumo"], .plan-left'))).toBeNull();
    expect(await app.eval(() => document.querySelector(".sidebar .new-agent")?.textContent)).toContain("Nueva terminal");
    // Its place in the settings stays: it is where they are brought from.
    expect((await rows()).replace("Ajustes: Agentes y Git", "")).not.toMatch(/agente|consumo|Cambios y Git/i);
  });

  it("the ones that open them do nothing", async () => {
    for (const action of ["agent.launch", "usage.show", "changes.show"]) await perform(app, action);
    await sleep(100);
    expect(await app.eval(() => window.__cf.workspace.getState().dialog)).toBeNull();
    expect(await app.eval(() => window.__cf.workspace.getState().inspectorTab)).toBe("files");
  });

  it("the settings only have how to bring them", async () => {
    await settings("agents");
    await app.until("where they are not", () => /No está en \/nada.*Instalar Git/.test(document.querySelector(".settings .section")?.textContent ?? ""));
    expect(await app.eval(() => document.querySelector(".settings .section")?.textContent)).not.toContain("Consumo");
    await settings("keys");
    await shut();
  });

  it("what a program that is gone said is forgotten", async () => {
    await set(app, "plans", [{ id: "codex", name: "Codex", plan: null, readAt: Date.now(), problem: null, detail: null, limits: [{ kind: "week", scope: null, used: 40, resetsAt: null }] }]);
    await set(app, "agentPaths", { ...NONE });
    await eventually("it is gone", async () => app.eval(() => window.__cf.settings.getState().settings.plans.length === 0));
  });
});

describe("when one is installed", () => {
  it("one that tells no limits brings the agents, and not the usage; and it is not run", async () => {
    const opencode = program("opencode");
    await set(app, "agentPaths", { ...NONE, opencode });
    await app.until("the button", () => document.querySelector(".sidebar .new-agent")?.textContent?.includes("Nuevo agente"));
    const all = await rows();
    expect(all).toContain("Iniciar un agente");
    expect(all).not.toMatch(/consumo/i);
    expect(await app.eval(() => document.querySelector('.sidebar [aria-label="Consumo"]'))).toBeNull();
    expect(existsSync(`${opencode}.ran`)).toBe(false);
    // A path given by hand that has nothing stays in the settings, to be able to correct it.
    await settings("agents");
    await app.until("its version", () => document.querySelector(".settings .items")?.textContent?.includes("1.2.3"));
    expect(await app.eval(() => document.querySelector(".settings .section")?.textContent)).not.toContain("Consumo");
    await shut();
  });

  it("one that tells them brings the usage", async () => {
    await set(app, "agentPaths", { ...NONE, codex: program("codex") });
    await app.until("the usage", () => document.querySelector('.sidebar [aria-label="Consumo"]'));
    expect(await rows()).toMatch(/Consumo/);
  });

  it("coming back to the window finds the one that was just installed", async () => {
    const late = join(work, "claude");
    await set(app, "agentPaths", { ...NONE, claude: late });
    await eventually("nobody", async () => (await here()).length === 0);
    program("claude");
    await sleep(5100);
    await app.eval(() => void window.dispatchEvent(new Event("focus")));
    await eventually("it is found", async () => (await here()).includes("claude"));
  });
});

describe("new versions", () => {
  it("are asked only of what is here, and told once", async () => {
    const asked: string[] = [];
    let silent = true;
    const server = createServer((request, response) => {
      asked.push(request.url!);
      if (request.url === "/app") return void (silent ? response.writeHead(403) : response.writeHead(302, { location: "https://github.com/a/b/releases/tag/v99.0.0" })).end();
      const latest: Record<string, string> = { "/claude": '{"version":"1.2.4"}', "/codex": '{"version":"1.2.3"}' };
      response.end(latest[request.url!] ?? "nada");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const other = await launch(undefined, { CONSOLEFLOW_TEST_VERSIONS: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
    try {
      await other.shows(/%/);
      const claude = program("claude-nuevo");
      const upgraded = `${claude}.updated`;
      writeFileSync(claude, `#!/bin/sh\nif [ "$1" = update ]; then touch '${upgraded}'; elif [ -f '${upgraded}' ]; then echo 1.2.4; else echo 1.2.3; fi\n`);
      await set(other, "agentPaths", { ...NONE, claude, codex: program("codex-nuevo") });
      await other.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "general" } }));
      expect(asked).toEqual([]);
      // The agents answer and the app's does not: that it is the last one is not known.
      await other.click("Buscar ahora");
      await other.until("that it is not known", () => document.body.innerText.includes("No se pudo saber si hay una versión nueva"));
      expect(await other.eval(() => document.body.innerText.includes("Es la última"))).toBe(false);
      await other.eval(() => { const s = window.__cf.settings.getState(); s.set("versions", { at: 0, latest: {}, told: {} }); window.__cf.workspace.setState({ toasts: [] }); });
      asked.length = 0;
      silent = false;
      await other.click("Buscar ahora");
      await other.until("the one of the app", () => document.body.innerText.includes("Hay una versión nueva: 99.0.0"));
      expect(asked.sort()).toEqual(["/app", "/claude", "/codex"]);
      await other.until("it told", () => /Hay versiones nuevas: ConsoleFlow 99\.0\.0, Claude Code\./.test(document.querySelector(".toasts")?.textContent ?? ""));
      await other.click("Descargar");
      await eventually("its page", async () => other.browser.at(-1) === "https://github.com/sorodriguezz/ConsoleFlow/releases/latest");
      await other.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "agents" }, toasts: [] }));
      await other.until("the one of the agent", () => [...document.querySelectorAll("button")].filter((one) => /^Actualizar a/.test(one.textContent ?? "")).map((one) => one.textContent).join() === "Actualizar a 1.2.4");
      await other.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "general" } }));
      await other.click("Buscar ahora");
      await eventually("it asked again", async () => asked.length === 6);
      await sleep(400);
      expect(await other.eval(() => document.querySelector(".toasts")?.textContent ?? "")).toBe("");
      await other.eval(() => window.__cf.workspace.setState({ dialog: null }));
      await perform(other, "attention.show");
      await other.until("only the eligible CLI in Notices", () => {
        const text = document.querySelector(".notices")?.textContent ?? "";
        return text.includes("Claude Code tiene una actualización") && !text.includes("Codex") && !text.includes("Antigravity");
      });
      await other.click("Actualizar a 1.2.4", { within: ".notices" });
      await eventually("its updater ran", async () => existsSync(upgraded));
      await other.until("the installed version is read again", () => window.__cf.workspace.getState().clis?.some((cli: { id: string; version: string }) => cli.id === "claude" && cli.version === "1.2.4"));
      await perform(other, "attention.show");
      expect(await other.eval(() => document.querySelector(".notices")?.textContent)).not.toContain("Claude Code tiene una actualización");
    } finally {
      server.close();
    }
  });
});

it("whoever had «Solo local» on still has nothing asked by itself", async () => {
  const profile = newProfile();
  const before = await launch(profile);
  await before.eval(() => window.__cf.ipc.setSetting("localOnly", true));
  await before.quit();
  const after = await launch(profile);
  const asks = () => after.eval(() => { const { checkVersions, planMeter } = window.__cf.settings.getState().settings; return [checkVersions, planMeter]; });
  expect(await asks()).toEqual([false, false]);
  // It is told once: turned on again, they stay on.
  await set(after, "checkVersions", true);
  await sleep(500);
  await after.quit();
  const again = await launch(profile);
  expect(await again.eval(() => window.__cf.settings.getState().settings.checkVersions)).toBe(true);
  await again.quit();
});
