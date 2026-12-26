import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, PATIENCE } from "./driver";
import { eventually, run, set, sleep, split } from "./page";

/** Closing the window is not leaving: what runs in it goes on, is read, and is there on coming back. */
const work = mkdtempSync(join(tmpdir(), "consoleflow-background-"));
const beats = () => { try { return readFileSync(join(work, "beats"), "utf8").trim().split("\n"); } catch { return []; } };
const dialog = (app: App) => app.eval(() => document.querySelector('[role="dialog"] h2')?.textContent ?? null);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Where Linux is tried there is nobody to minimize a window: what is seen there is that closing it stops nothing. */
const hides = process.platform === "darwin";
const away = (app: App) => (hides ? eventually("it out of sight", async () => !(await app.seen())) : sleep(500));

describe.skipIf(process.platform === "win32")("the window is closed", () => {
  let app: App;
  let pid = 0;
  beforeAll(async () => {
    app = await launch();
    await app.shows(/%/);
    writeFileSync(join(work, "beat.sh"), "#!/bin/sh\necho $$ > pid\ni=0\nwhile :; do i=$((i+1)); echo latido $i; echo $i >> beats; sleep 0.2; done\n", { mode: 0o755 });
    await run(app, `cd '${work}'`);
    await app.type("./beat.sh\r");
    await app.shows("latido 3");
    pid = Number(readFileSync(join(work, "pid"), "utf8"));
  });
  afterAll(closeAll);

  it("nothing is asked, and what was running goes on and is read", async () => {
    expect(await app.seen()).toBe(true);
    await app.close();
    await away(app);
    expect(await dialog(app)).toBeNull();
    const before = beats().length;
    await sleep(4_000);
    expect(alive(pid)).toBe(true);
    const now = beats().length;
    expect(now - before).toBeGreaterThan(8);
    await app.shows(`latido ${now}`);
  });

  it("another one that says a lot does not wait for anybody to look", async () => {
    const id = await split(app);
    expect(await app.eval(() => document.hidden)).toBe(hides);
    // Several times what is kept waiting for the emulator: it only ends if somebody reads it.
    const started = Date.now();
    expect((await run(app, "seq 1 900000", id)).exit).toBe(0);
    await app.shows("900000", id);
    expect(Date.now() - started).toBeLessThan(5_000 * PATIENCE);
    expect(await app.seen()).toBe(!hides);
  });

  it("coming back finds the same process and all it said", async () => {
    await app.bringUp();
    await eventually("the window", () => app.seen());
    const id = await app.eval(() => [...window.__cf.terms.keys()][0] as string);
    expect(alive(pid)).toBe(true);
    expect(await app.screen(id)).toContain("latido 1\n");
    await app.shows(`latido ${beats().length + 2}`, id);
  });

  it("leaving from behind brings the window to ask, and staying stops nothing", async () => {
    await app.close();
    await away(app);
    await app.menu("app.quit");
    await eventually("the question", async () => (await dialog(app)) === "¿Salir de ConsoleFlow?");
    await eventually("the window", () => app.seen());
    await app.click("Cancelar", { within: '[role="dialog"]' });
    expect(alive(pid)).toBe(true);
  });

  it.runIf(process.platform === "darwin")("quitting from the Dock asks too", async () => {
    await app.close();
    await away(app);
    await app.terminate();
    await eventually("the question", async () => (await dialog(app)) === "¿Salir de ConsoleFlow?");
    await eventually("the window", () => app.seen());
    await app.click("Cancelar", { within: '[role="dialog"]' });
    expect(alive(pid)).toBe(true);
  });

  it("who prefers it to leave is asked before anything stops", async () => {
    await set(app, "background", false);
    await app.close();
    await eventually("the question", async () => (await dialog(app)) === "¿Salir de ConsoleFlow?");
    expect(await app.seen()).toBe(true);
    await app.click("Salir y detener", { within: '[role="dialog"]' });
    await eventually("it gone", async () => !alive(pid));
  });
});
