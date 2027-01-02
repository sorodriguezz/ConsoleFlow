import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, perform, run, set, sleep } from "./page";

/** What moves, and where each thing is in the settings. */
let app: App;
const shot = async (name: string) => { if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, `${name}.png`)); };
const setting = (key: string) => app.eval((key) => window.__cf.settings.getState().settings[key] as unknown, key);
const open = (section: string) => app.eval((section) => window.__cf.workspace.setState({ dialog: { type: "settings", section } }), section);
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));

beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
  await app.resize(1280, 800);
  await set(app, "theme", "dark");
  await set(app, "motion", "full");
});
afterAll(closeAll);

describe("the sections of the settings", () => {
  it("are together by what they are about, and each one has something", async () => {
    await open("general");
    await app.until("them", () => document.querySelector(".settings nav h3"));
    expect(await app.eval(() => [...document.querySelectorAll(".settings nav h3")].map((one) => one.textContent))).toEqual(["Aspecto", "Trabajo", "Agentes"]);
    const names = await app.eval(() => [...document.querySelectorAll(".settings nav button")].map((one) => one.textContent!));
    expect(names).toEqual(expect.arrayContaining(["General", "Atajos", "Apariencia", "Animaciones", "Prompt", "Terminal", "Comandos", "Historial", "Editor", "Agentes y Git", "Avisos"]));
    for (const name of names) {
      await app.click(name, { within: ".settings nav" });
      await eventually(name, () => app.eval((name) => document.querySelector(".settings .page h2")?.textContent === name && document.querySelector(".settings .section")!.childElementCount > 0, name));
      await sleep(process.env.SHOTS ? 350 : 0);
      await shot(`ajustes-${name.replace(/ /g, "-")}`);
    }
    // In a small window all of them are still reached.
    await app.resize(700, 480);
    await sleep(200);
    expect(await app.eval(() => { const nav = document.querySelector(".settings nav")!; nav.scrollTop = 9999; const [last, box] = [[...nav.querySelectorAll("button")].at(-1)!.getBoundingClientRect(), nav.getBoundingClientRect()]; return last.bottom <= box.bottom + 1; })).toBe(true);
    await shot("ajustes-pequeña");
    await app.resize(1280, 800);
  });
});

describe("the animations", () => {
  it("the one of the end of an agent is seen when it is chosen, and not when it is only read", async () => {
    await open("effects");
    await app.until("them", () => document.querySelectorAll(".of-flash").length === 6 && document.querySelectorAll(".of-drop").length === 6 && document.querySelectorAll(".of-divider:not(.of-arrows)").length === 6 && document.querySelectorAll(".of-arrows").length === 6);
    expect(await app.eval(() => document.querySelector("body > .flash, #root .flash:not(.look-try *)"))).toBeNull();
    for (const [name, look] of [["Cometa", "comet"], ["Estrellas fugaces", "meteors"], ["Marea", "tide"], ["Onda", "ripple"], ["Confeti", "confetti"], ["Borde", "edge"]]) {
      await app.click(name, { within: '[aria-label="Animación al terminar"]' });
      expect(await setting("flashLook")).toBe(look);
      await app.until("it", () => document.querySelector(".flash:not(.look-try *)"));
      expect(await app.eval(() => { const one = document.querySelector<HTMLElement>(".flash:not(.look-try *)")!; return [one.dataset.look, getComputedStyle(one).pointerEvents]; })).toEqual([look, "none"]);
      if (process.env.SHOTS) {
        await shut();
        await sleep(200);
        await app.eval((at) => { for (const one of document.getAnimations()) if ((one.effect as KeyframeEffect).target?.closest(".flash")) { one.pause(); one.currentTime = at; } }, look === "meteors" ? 760 : 480);
        await shot(`destello-${look}`);
        await open("effects");
        await app.until("again", () => document.querySelector(".of-flash"));
      }
    }
    await app.click("Sin animación", { within: '[aria-label="Animación al terminar"]' });
    expect(await setting("flash")).toBe(false);
    await app.click("Borde", { within: '[aria-label="Animación al terminar"]' });
    expect([await setting("flash"), await setting("flashLook")]).toEqual([true, "edge"]);
    // Only in its pane: it is tried over this page, and not over the window.
    await app.click("Solo su panel", { within: '[aria-label="Dónde se ve el destello"]' });
    expect(await setting("flashPlace")).toBe("pane");
    await app.until("it, here", () => document.querySelector(".settings .page > .flash"));
    await app.click("Toda la ventana", { within: '[aria-label="Dónde se ve el destello"]' });
    expect(await setting("flashPlace")).toBe("window");
    await app.click("Sin animación", { within: '[aria-label="Animación al adjuntar"]' });
    expect(await setting("dropLook")).toBe("none");
    await app.click("Acrílico", { within: '[aria-label="Animación al adjuntar"]' });
    await shot("animaciones");
    if (process.env.SHOTS) for (const [i, kind] of [".of-divider", ".of-arrows", ".of-drop", ".of-flash"].entries()) {
      await app.eval((kind) => document.querySelectorAll(kind)[3].scrollIntoView({ block: "center" }), kind);
      await sleep(300);
      await shot(`animaciones-${i}`);
    }
  });

  it("what was not read is marked as it was chosen, in its colour, and still or moving", async () => {
    await shut();
    const id = await front(app);
    const report = () => app.eval(async (id) => { const { workspace, ipc } = window.__cf; workspace.setState({ windowFocused: false }); await ipc.noticeReport({ projectId: workspace.getState().panes[id].projectId, sessionId: id, runId: crypto.randomUUID(), requestId: null, origin: "claude" }, "finished", "observed", "claude", null); }, id);
    const mark = () => app.eval((id) => { const one = document.querySelector<HTMLElement>(`[data-session="${id}"]`)!; return [one.matches(".unread"), one.dataset.unread, one.dataset.keeps, one.dataset.tint].join(); }, id);
    await report();
    await eventually("the one there is", async () => (await mark()) === "true,orbit,,");
    for (const [name, look] of [["Aurora", "aurora"], ["Reflejo", "shine"], ["Latido", "breath"], ["Barra de neón", "bar"], ["Sin animación", "none"], ["Luz que recorre", "orbit"]]) {
      await open("effects");
      await app.click(name, { within: '[aria-label="Marca de lo que no has leído"]' });
      expect(await setting("unreadLook")).toBe(look);
      await eventually(look, async () => (await mark()) === `true,${look},,`);
      if (!process.env.SHOTS) continue;
      if (look === "aurora") (await app.eval(() => document.querySelectorAll(".of-unread")[3].scrollIntoView({ block: "center" })), await sleep(300), await shot("sin-leer-elegir"));
      await shut();
      await sleep(200);
      await app.eval(() => { for (const one of document.getAnimations()) if ((one.effect as KeyframeEffect).target?.closest(".unread")) { one.pause(); one.currentTime = 700; } });
      await shot(`marca-${look}`);
    }
    await set(app, "unreadKeeps", true);
    await set(app, "unreadAccent", true);
    await eventually("both", async () => (await mark()) === "true,orbit,true,accent");
    // The one that goes on is a piece that the graphics card moves, and the only one: painting it at each frame took a third of a core.
    for (const look of ["orbit", "aurora", "shine"]) {
      await set(app, "unreadLook", look);
      await eventually(look, async () => (await mark()) === `true,${look},true,accent`);
      await sleep(50);
      expect(await app.eval((id) => {
        const row = document.querySelector(`[data-session="${id}"]`)!;
        return document.getAnimations().filter((one) => row.contains((one.effect as KeyframeEffect).target) && one.effect!.getComputedTiming().iterations === Infinity).map((one) => [...new Set((one.effect as KeyframeEffect).getKeyframes().flatMap(Object.keys))].filter((name) => !["offset", "computedOffset", "easing", "composite"].includes(name)).join());
      }, id)).toEqual(["transform"]);
    }
    await set(app, "unreadLook", "orbit");
    await set(app, "unreadKeeps", false);
    await set(app, "unreadAccent", false);
    await app.eval(() => window.__cf.cameBack(true));
    await eventually("read", async () => (await mark()).startsWith("false,,"));
    await open("effects");
  });

  it("with less motion there is none to choose of what is not seen", async () => {
    await set(app, "motion", "less");
    await app.until("only the still one", () => !document.querySelector(".of-flash, .of-divider") && document.querySelectorAll(".of-drop").length === 6);
    await set(app, "motion", "full");
    await app.until("them", () => document.querySelector(".of-flash"));
  });

  it("the one of attaching is the one over the terminal", async () => {
    await shut();
    const there = join(realpathSync(mkdtempSync(process.platform === "win32" ? join(tmpdir(), "cf-") : process.platform === "darwin" ? "/tmp/cf-" : "/var/tmp/cf-")), "cosas");
    mkdirSync(there);
    writeFileSync(join(there, "nota.txt"), "");
    const id = await front(app);
    await run(app, `cd '${there}' && git init -q . && ls -la`, id);
    await perform(app, "view.files");
    await app.until("the list", () => [...document.querySelectorAll('.tree [role="treeitem"]')].some((one) => one.textContent?.includes("nota.txt")));
    for (const look of ["orbit", "ripple", "scan", "float", "dashes", "none", "acrylic"]) {
      await set(app, "dropLook", look);
      await app.eval(() => {
        const row = [...document.querySelectorAll<HTMLElement>('.tree [role="treeitem"]')].find((one) => one.textContent?.includes("nota.txt"))!;
        const [from, to] = [row, document.querySelector(".pane.focused")!].map((one) => one.getBoundingClientRect());
        const say = (on: EventTarget, type: string, x: number, y: number) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
        say(row, "pointerdown", from.x + 20, from.y + 8);
        say(window, "pointermove", to.x + to.width / 2, to.y + to.height / 2);
      });
      await app.until("it", () => document.querySelector(".pane.focused .drop.on .drop-zone"));
      const seen = await app.eval(() => { const [zone, card, slot] = [".drop.on .drop-zone", ".drop.on .drop-card", ".pane.focused .term-slot"].map((one) => document.querySelector<HTMLElement>(one)!); const [a, b] = [zone, card].map((one) => one.getBoundingClientRect()); return { look: zone.dataset.look, wide: a.width > 300 && a.height > 200, middle: Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 2, blurred: getComputedStyle(slot).filter !== "none" }; });
      expect(seen).toEqual({ look, wide: true, middle: true, blurred: look === "acrylic" });
      if (look === "none") expect(await app.eval(() => document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest(".drop")).length)).toBe(0);
      if (process.env.SHOTS) (await sleep(700), await shot(`soltar-${look}`));
      await app.eval(() => window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 2, clientY: 2 })));
      await app.until("nothing", () => !document.querySelector(".drop.on"));
    }
  });

  it("the line between two panes has its own, and its arrow is only an arrow", async () => {
    await perform(app, "pane.splitRight");
    await app.until("the line", () => document.querySelector(".panes .divider"));
    for (const [look, arrow] of [["light", "arrow"], ["laser", "double"], ["flow", "solid"], ["rainbow", "pill"], ["dots", "circles"], ["plain", "none"]]) {
      await set(app, "dividerLook", look);
      await set(app, "arrowLook", arrow);
      await app.eval(async () => {
        const bar = document.querySelector<HTMLElement>(".panes .divider")!;
        bar.setPointerCapture = () => undefined;
        const box = bar.getBoundingClientRect();
        const say = (type: string, x: number) => bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: box.top + 200 }));
        say("pointerdown", box.left);
        await new Promise((done) => setTimeout(done, 80));
        say("pointermove", box.left + 12);
      });
      await sleep(600);
      const line = () => app.eval(() => document.querySelector<HTMLElement>(".panes .divider.held")?.dataset.look);
      expect(await line()).toBe(look);
      await shot(`barra-${look}`);
      if (arrow === "none") expect(await app.eval(() => document.querySelector("body > .divider-tips"))).toBeNull();
      else {
      const seen = await app.eval(() => { const way = document.querySelector<HTMLElement>("body > .divider-tips")!; const arrow = getComputedStyle(way.querySelector(".heading")!); return { look: way.dataset.look, ground: arrow.backgroundColor, border: arrow.borderTopWidth, width: arrow.width }; });
      expect(seen).toMatchObject({ look: arrow, border: "0px", width: arrow === "circles" ? "20px" : "14px" });
      if (arrow !== "circles") expect(seen.ground).toBe("rgba(0, 0, 0, 0)");
      }
      await app.eval(() => document.querySelector(".panes .divider")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 })));
      await app.until("it let go", () => !document.querySelector(".panes .divider.held, body > .divider-tips"));
    }
  });
});
