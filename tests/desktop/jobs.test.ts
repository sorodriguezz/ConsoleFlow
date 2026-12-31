import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, open, panes, perform, set, sleep } from "./page";

/** What runs by itself: a command, something on a server and an agent, each at its time and where nobody looks. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-jobs-")));
const profile = newProfile();
const env = { CONSOLEFLOW_TEST_SSH: work };
let app: App;

type Run = { how: string; says?: string; skipped?: number; end?: number };
const job = (id: string, what: object, more: object = {}) => ({ id, name: id, on: false, what, cwd: work, when: { kind: "every", count: 1, unit: "h" }, late: false, tell: false, ...more });
const jobs = () => app.eval(() => window.__cf.settings.getState().settings.jobs as { id: string; name: string; on: boolean; when: { kind: string } }[]);
const runs = (id: string) => app.eval((id) => (window.__cf.jobs.getState().runs[id] ?? []) as Run[], id);
const ended = (id: string, times = 1) => eventually(`${id} to end`, async () => { const all = await runs(id); return all.length >= times && all[0].how !== "running" && all[0]; }, 15_000);
const paneOf = (id: string) => app.eval((id) => window.__cf.jobs.getState().panes[id] as string, id);
const tabs = () => app.eval(() => window.__cf.workspace.getState().tabs.length as number);
const lines = (name: string) => (existsSync(join(work, name)) ? readFileSync(join(work, name), "utf8").trim().split("\n") : []);
const now = async (id: string) => { await perform(app, "job.list"); await app.click(`Ejecutar ahora ${id}`, { within: '[role="dialog"]' }); await app.press("Escape"); };
const look = async (name: string) => { if (process.env.SHOTS) (await sleep(500), await app.snapshot(join(process.env.SHOTS, `${name}.png`))); };

beforeAll(async () => {
  writeFileSync(join(work, "ssh"), `#!/bin/sh\necho "$*" >> "${work}/asked"\nwhile [ "$1" != -- ]; do shift; done\n[ "$2" = cerrado ] && exit 255\nshift 2\nexec sh -c "$*"\n`);
  writeFileSync(join(work, "agente"), `#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\n[ -t 0 ] || exit 1\necho "$*" >> "${work}/tareas"\nfor n in 1 2 3 4 5 6; do echo "Working ($n s, esc to interrupt)"; sleep .3; done; clear\nwhile read -r line; do [ "$line" = fin ] && exit 0; echo "dijo $line"; done\n`);
  for (const name of ["ssh", "agente"]) chmodSync(join(work, name), 0o755);
  writeFileSync(join(work, "config"), "");
  app = await launch(profile, env);
  await app.shows(/%/);
  await app.resize(1280, 860);
});
afterAll(closeAll);

it("one is written down, and it runs by itself every so often without taking the place of anything", async () => {
  // From the top of the sidebar, as it belongs to no project: the menu of one does not offer it.
  await app.click(/^Elegir el shell para/);
  await app.until("the menu", () => !!document.querySelector('[role="menu"]')?.textContent?.includes("Conectar por SSH"));
  expect(await app.eval(() => document.querySelector('[role="menu"]')!.textContent)).not.toContain("Programados");
  await app.press("Escape");
  await app.eval(() => window.__cf.settings.getState().set("sidebarWidth", 160));
  await look("lateral-estrecho");
  await app.eval(() => window.__cf.settings.getState().set("sidebarWidth", 240));
  await look("lateral");
  await app.click("Programados", { within: ".sidebar > header" });
  await look("programados-vacio");
  await app.click("Programar algo…");
  await app.fill(".modal.job textarea", "echo vuelta >> vueltas; echo hecho-$((40+2))");
  await app.click("Cada cierto tiempo");
  await app.click("minutos", { within: ".modal.job" });
  await app.click("segundos", { within: ".select-list" });
  await app.fill('.modal.job .stepper input', "2");
  await app.until("it says so", () => document.body.innerText.includes("Entre 5 y 999"));
  await app.fill('.modal.job .stepper input', "5");
  await app.eval(() => (document.activeElement as HTMLElement).blur());
  await app.fill(".modal.job .field:last-of-type input", "Vueltas");
  await look("programar");
  await app.click("Guardar");
  await eventually("it is saved", async () => (await jobs()).length === 1);
  const [one] = await jobs();
  // In the folder of the tests, which the window of the system would have given.
  await set(app, "jobs", [{ ...one, cwd: work }]);
  await app.press("Escape");
  const [before, was] = [await tabs(), await front(app)];
  await eventually("two turns", async () => lines("vueltas").length >= 2, 20_000);
  expect(await tabs()).toBe(before);
  expect(await front(app)).toBe(was);
  const all = await ended(one.id, 2);
  expect(all.how).toBe("ok");
  await look("programados-lateral");
  await set(app, "jobs", [{ ...one, cwd: work, on: false }]);
});

it("its terminal is there to be seen, and closing it does not take it away", async () => {
  const [{ id }] = await jobs();
  const before = await tabs();
  await app.click(/^Vueltas/, { within: 'section[aria-label="Programados"]' });
  const pane = await paneOf(id);
  expect(await front(app)).toBe(pane);
  // One turn under another.
  await app.shows(/hecho-42[\s\S]*── [\s\S]*hecho-42/, pane);
  await perform(app, "pane.close");
  await eventually("it goes behind", async () => (await tabs()) === before);
  expect((await panes(app)).map((one) => one.id)).toContain(pane);
});

it("what fails is told, with where to look; one at work is not started twice, and can be stopped", async () => {
  await set(app, "jobs", [job("falla", { kind: "command", command: "exit 3" }), job("larga", { kind: "command", command: "sleep 60" })]);
  await now("falla");
  expect(await ended("falla")).toMatchObject({ how: "failed", says: "código 3" });
  const notice = await eventually("its notice", async () => (await open(app)).find((one) => one.title === "falla"));
  expect(notice).toMatchObject({ kind: "failed", sessionId: await paneOf("falla") });

  await now("larga");
  await eventually("it runs", async () => (await runs("larga"))[0]?.how === "running" && (await paneOf("larga")));
  await app.eval(() => { const s = window.__cf.jobs; s.setState({ next: { ...s.getState().next, larga: Date.now() } }); const set = window.__cf.settings.getState(); set.set("jobs", set.settings.jobs.map((one: { id: string }) => (one.id === "larga" ? { ...one, on: true, when: { kind: "once", at: Date.now() + 700 } } : one))); });
  await eventually("it is skipped", async () => (await runs("larga"))[0].skipped === 1);
  // For once: it does not wait for another turn.
  expect((await jobs()).find((one) => one.id === "larga")?.on).toBe(false);
  await perform(app, "job.list");
  await look("programados");
  await app.click("Detener larga", { within: '[role="dialog"]' });
  expect(await ended("larga")).toMatchObject({ how: "stopped" });
  await app.press("Escape");
});

it("on a server, with and without tmux, and never waiting for a password", async () => {
  await set(app, "remotes", ["tienda", "cerrado"].map((host) => ({ id: host, name: host, host, user: "", port: "", key: "", jump: "", tunnels: "", command: "", keepAlive: false, forwardAgent: false })));
  await set(app, "jobs", [
    job("disco", { kind: "remote", remote: "tienda", command: "echo desde-$((40+2))", keep: false }),
    job("largo", { kind: "remote", remote: "tienda", command: "echo dentro", keep: true }),
    job("sinpaso", { kind: "remote", remote: "cerrado", command: "ls", keep: false }),
  ]);
  await now("disco");
  expect((await ended("disco")).how).toBe("ok");
  await app.shows("desde-42", await paneOf("disco"));
  await now("sinpaso");
  expect(await ended("sinpaso")).toMatchObject({ how: "failed", says: expect.stringContaining("no se pudo conectar") });
  await now("largo");
  await eventually("tmux is asked for", async () => lines("asked").some((one) => one.includes("cf-job-largo")));
  for (const line of lines("asked").filter((one) => !one.startsWith("-G"))) expect(line).toContain("-o BatchMode=yes");
});

it("an agent stays running when quiet and ends when its process exits", async () => {
  await set(app, "agentPaths", { claude: "/nada", codex: join(work, "agente"), agy: "/nada" });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.join() === "codex", undefined, 15_000);
  await set(app, "jobs", [job("repaso", { kind: "agent", agent: "codex", task: "Repasa los cambios", account: "" })]);
  await now("repaso");
  await eventually("it starts", async () => lines("tareas").some((one) => one.endsWith("-- Repasa los cambios")));
  const first = await paneOf("repaso");
  await eventually("it becomes quiet", async () => app.eval((id) => window.__cf.workspace.getState().observed[id] === null, first));
  await sleep(4500);
  expect((await runs("repaso"))[0].how).toBe("running");
  await app.click(/^repaso/, { within: 'section[aria-label="Programados"]' });
  await app.type("fin\r", first);
  expect((await ended("repaso")).how).toBe("ok");
  await now("repaso");
  const second = await eventually("another one", async () => { const id = await paneOf("repaso"); return id !== first && id; });
  expect((await panes(app)).find((one) => one.id === first)).toMatchObject({ agent: "codex" });
  await app.shows("esc to interrupt", second);
  await app.type("fin\r", second);
  await ended("repaso", 2);
});

it("another day nothing of it opens by itself, and what was missed is said or done, as was chosen", async () => {
  const at = Date.now() - 3_600_000;
  const [late, missed] = [job("tarde", { kind: "command", command: "echo tarde >> tarde" }, { on: true, late: true, when: { kind: "once", at } }), job("perdida", { kind: "command", command: "echo no >> perdida" }, { on: true, when: { kind: "once", at } })];
  await set(app, "jobs", [late, missed]);
  await sleep(600);
  // As if it had been long ago.
  await app.eval(() => { const { next, runs } = window.__cf.jobs.getState(); return window.__cf.ipc.setSetting("jobTimes", { next: { ...next, tarde: Date.now() - 3_600_000, perdida: Date.now() - 3_600_000 }, runs }); });
  await app.kill();
  app = await launch(profile, env);
  // In front there is the conversation that was opened, which waits to be started.
  await app.until("it is ready", () => window.__cf?.workspace.getState().ready === true);
  await eventually("the late one", async () => lines("tarde").length === 1);
  expect((await runs("perdida"))[0].how).toBe("missed");
  expect(lines("perdida")).toEqual([]);
  await app.until("it says it", () => document.body.innerText.includes("no se ejecutó a su hora"));
  expect((await jobs()).every((one) => !one.on)).toBe(true);
  expect((await panes(app)).filter((one) => (one as unknown as { job?: string }).job)).toHaveLength(1);
});

it("removing one takes its terminal with it, and can be undone", async () => {
  await ended("tarde");
  const pane = await paneOf("tarde");
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "job", job: window.__cf.settings.getState().settings.jobs.find((one: { id: string }) => one.id === "tarde") } }));
  await look("editar");
  await app.click("Quitar", { within: '[role="dialog"]' });
  await eventually("it goes", async () => (await jobs()).length === 1);
  expect((await panes(app)).map((one) => one.id)).not.toContain(pane);
  await app.click("Deshacer");
  await eventually("it is back", async () => (await jobs()).length === 2);
});
