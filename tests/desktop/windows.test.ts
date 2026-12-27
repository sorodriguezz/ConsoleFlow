import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, newTab, notices, open, panes, perform, run, set, sleep } from "./page";

/** Windows with its own shells: the other suites speak zsh. */
const work = join(realpathSync.native(mkdtempSync(join(tmpdir(), "consoleflow-windows-"))), "año nuevo");
const shop = join(work, "tienda");
const profile = newProfile();
let app: App;

const shells = () => app.eval(() => window.__cf.workspace.getState().shells as { id: string; name: string }[]);
const tab = async (shell: string) => {
  await set(app, "shell", shell);
  return newTab(app);
};
const waiting = (id: string) => app.eval((id) => window.__cf.terms.get(id)?.snapshot().cwd as string | undefined, id);

beforeAll(async () => {
  mkdirSync(shop, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "develop", shop]);
  writeFileSync(join(shop, "nota.txt"), "uno\r\n");
  app = await launch(profile);
  await app.shows(/>|\$|❯|\ue0b0/, undefined, 30_000);
});
afterAll(closeAll);

it("finds the shells this machine has, and starts in one of them", async () => {
  const found = (await shells()).map((one) => one.id);
  expect(found).toEqual(expect.arrayContaining(["powershell", "cmd", "bash"]));
  expect(await app.eval(() => document.querySelector('[role="dialog"]'))).toBeNull();
});

describe.each([
  { shell: "pwsh", three: "cmd /c exit 3", enter: `cd '${shop}'` },
  { shell: "powershell", three: "cmd /c exit 3", enter: `cd '${shop}'` },
  { shell: "bash", three: "(exit 3)", enter: `cd '${shop}'` },
])("$shell", ({ shell, three, enter }) => {
  let id = "";
  it("knows each command, how it ended and where it is", async ({ skip }) => {
    if (!(await shells()).some((one) => one.id === shell)) return skip();
    id = await tab(shell);
    await app.shows(/\ue0b0/, id, 30_000);
    expect(await run(app, "echo hola-ñandú", id)).toMatchObject({ command: "echo hola-ñandú", exit: 0 });
    await app.shows(/\nhola-ñandú/, id);
    expect((await run(app, three, id)).exit).toBe(3);
    await run(app, enter, id);
    await eventually("the folder", async () => (await waiting(id))?.replaceAll("/", "\\").toLowerCase() === shop.toLowerCase());
  });
  it("draws the prompt of the app, with the branch", async ({ skip }) => {
    if (!id) return skip();
    await app.shows(/tienda.*develop/, id);
  });
});

it("cmd works too, without marks", async () => {
  const id = await tab("cmd");
  await app.shows(/>\s*$/, id, 20_000);
  await app.type("echo hola-%OS%\r", id);
  await app.shows("hola-Windows_NT", id);
});

it("connects with the ssh of the system, and says what it said", async () => {
  await perform(app, "remote.connect");
  // Nobody listens there: it is the program of Windows that says so.
  await app.fill(".chooser input", "ssh -p 1 nadie@127.0.0.1");
  await app.press("Enter");
  await app.until("the end", () => document.querySelector(".pane.focused .ended")?.textContent?.includes("no se pudo abrir") ?? false, undefined, 30_000);
  await app.shows(/127\.0\.0\.1 port 1/);
  await app.click("Cerrar", { within: ".pane.focused .ended" });
});

it("what is running in a pane ends with it", async () => {
  const id = await tab("cmd");
  await app.shows(/>\s*$/, id, 20_000);
  await app.type("ping -n 777 127.0.0.1\r", id);
  await app.shows("127.0.0.1", id);
  const pings = () => execFileSync("powershell", ["-NoProfile", "-Command", "@(Get-CimInstance Win32_Process -Filter \"name='PING.EXE'\" | Where-Object CommandLine -match '777').Count"], { encoding: "utf8" }).trim();
  expect(pings()).toBe("1");
  await perform(app, "pane.close");
  await app.click("Cerrar y detener");
  await eventually("it to end", async () => pings() === "0", 15_000);
});

it("closing the window stops nothing, and leaves an icon to come back from", async () => {
  const id = await tab("cmd");
  await app.shows(/>\s*$/, id, 20_000);
  // Beginning again would count from one.
  await app.type("for /L %i in (1,1,9999) do @(echo latido %i& ping -n 2 127.0.0.1 >nul)\r", id);
  await app.shows("latido 2", id);
  const beats = async () => Math.max(...[...(await app.screen(id)).matchAll(/latido (\d+)/g)].map((one) => Number(one[1])));
  const asked = () => app.eval(() => document.querySelector('[role="dialog"] h2')?.textContent ?? null);
  await app.close();
  // Without the icon it would only be minimized.
  await eventually("it out of sight", () => app.hidden());
  console.info("icon, at once:", await app.icon());
  expect(await asked()).toBeNull();
  const before = await beats();
  await eventually("it going on, and read", async () => (await beats()) >= before + 3, 15_000);
  expect(await app.hidden()).toBe(true);
  await app.bringUp();
  await eventually("the window", () => app.seen());
  expect(await beats()).toBeGreaterThanOrEqual(before + 3);

  await app.close();
  await eventually("it out of sight again", () => app.hidden());
  await app.menu("app.quit");
  await eventually("the question", async () => (await asked()) === "¿Salir de ConsoleFlow?");
  await eventually("the window, to answer", () => app.seen());
  await app.click("Cancelar", { within: '[role="dialog"]' });
  const then = await beats();
  await eventually("it still going on", async () => (await beats()) > then, 15_000);
  await perform(app, "pane.close");
  await app.click("Cerrar y detener");
});

it("a file is changed keeping its line endings, and Git sees it", async () => {
  await app.choose(shop);
  await perform(app, "project.open");
  await eventually("the project", async () => (await panes(app)).some((pane) => pane.cwd.toLowerCase() === shop.toLowerCase()));
  await perform(app, "view.files");
  await app.click(/^nota\.txt/, { within: ".tree" });
  await app.until("it, open", () => document.querySelector(".cm-content")?.textContent?.includes("uno"));
  await app.eval(() => { document.querySelector<HTMLElement>(".cm-content")!.focus(); document.execCommand("insertText", false, "cero\n"); });
  await app.press("s", { code: "KeyS", ctrlKey: true });
  await eventually("it, saved", async () => readFileSync(join(shop, "nota.txt"), "utf8") === "cero\r\nuno\r\n");
  await perform(app, "changes.show");
  await app.until("its change", () => document.querySelector(".inspector")?.textContent?.includes("nota.txt"));
});

it("an agent installed as npm does it asks, and is answered from the app", async () => {
  // npm leaves a `.cmd` beside the program: what the agent is given goes through cmd.exe.
  const claude = join(work, "claude.cmd");
  const program = join(work, "claude.mjs");
  writeFileSync(program, `import { writeFileSync } from "node:fs";\nif (!process.argv.includes("--version")) writeFileSync(${JSON.stringify(join(work, "dicho.json"))}, JSON.stringify(process.argv.slice(2)));\nawait import(${JSON.stringify(new URL("../services/claude.mjs", import.meta.url).href)});\n`);
  writeFileSync(claude, `@"${process.execPath}" "%~dp0claude.mjs" %*\r\n`);
  // Nothing of it is a command, and it arrives as it was written.
  const task = String.raw`arregla "el pago" & echo x > colado.txt | %OS% ^ C:\src\ 100%`;
  await set(app, "agentPaths", { claude, codex: "Z:\\nada", agy: "Z:\\nada" });
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), shop);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.fill('[role="dialog"] textarea', task);
  await app.click("Iniciar", { within: '[role="dialog"]' });
  const id = await eventually("the agent's pane", async () => (await panes(app)).find((pane) => pane.agent)?.id);
  await app.shows("claude de prueba", id, 20_000);
  expect(JSON.parse(readFileSync(join(work, "dicho.json"), "utf8")).at(-1)).toBe(task);
  expect([work, shop].some((dir) => existsSync(join(dir, "colado.txt")))).toBe(false);
  await app.type("permiso cargo test\r", id);
  const asked = await eventually("its request", async () => (await open(app)).find((one) => one.sessionId === id));
  expect(asked.request).toMatchObject({ action: "cargo test", tool: "Bash" });
  await app.invoke("notice_answer", { id: asked.id, fingerprint: asked.fingerprint, approval: { decision: "allow" } });
  await app.shows("[cargo test] allow (app)", id);
  await eventually("the notice to close", async () => (await notices(app)).find((one) => one.id === asked.id)?.state !== "open");
});

it("comes back with its folders, and runs nothing again", async () => {
  await sleep(1_000);
  const before = (await panes(app)).filter((pane) => !pane.agent).length;
  await app.quit();
  app = await launch(profile);
  expect((await panes(app)).filter((pane) => !pane.agent).length).toBe(before);
  expect((await panes(app)).some((pane) => pane.cwd.toLowerCase() === shop.toLowerCase())).toBe(true);
  expect(existsSync(join(shop, "nota.txt"))).toBe(true);
});
