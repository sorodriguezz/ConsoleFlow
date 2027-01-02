import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, perform, set, sleep } from "./page";

/** Themes, letters and numbers, as they are chosen in the settings. */
let app: App;
const setting = <T>(key: string) => app.eval((key) => window.__cf.settings.getState().settings[key], key) as Promise<T>;
const term = () => app.eval(() => { const [one] = window.__cf.terms.values(); const { theme, fontFamily, fontSize } = one.xterm.options; return { bg: theme.background as string, red: theme.red as string, cursor: theme.cursor as string, fontFamily: fontFamily as string, fontSize: fontSize as number }; });
const section = async (name: string) => { await app.click(name, { within: ".settings nav" }); };
const look = async (name: string) => { if (process.env.SHOTS) (await sleep(400), await app.snapshot(join(process.env.SHOTS, `${name}.png`))); };

beforeAll(async () => {
  app = await launch();
  await app.shows(/%/);
  await app.resize(1280, 800);
  await set(app, "theme", "dark");
  await perform(app, "app.settings");
});
afterAll(closeAll);

describe("themes", () => {
  it("one changes the terminal, and its background goes with the colours of another", async () => {
    await section("Apariencia");
    await app.click("Dracula", { within: ".settings" });
    await eventually("its ground", async () => (await term()).bg === "#282a36");
    expect(await term()).toMatchObject({ red: "#ff5555", cursor: "#bd93f9" });
    await app.click("Solo el fondo");
    await app.click("Amoled", { within: ".settings" });
    await eventually("black", async () => (await term()).bg === "#000000");
    expect((await term()).red).toBe("#ff5555");
    await app.until("it says it", () => document.querySelector(".theme-now")?.textContent === "Fondo de Amoled con los colores de Dracula");
    await app.click("Solo los colores");
    await look("mezcla");
    await app.click("Laser", { within: ".settings" });
    await eventually("its colours", async () => (await term()).red === "#ff3355");
    expect((await term()).bg).toBe("#000000");
  });

  it("one of the light is seen when it is chosen, and the dark one is still there", async () => {
    await app.click("Claros");
    await app.click("Todo");
    await app.click("Solarized Light");
    await eventually("the light", async () => (await setting("theme")) === "light");
    expect((await term()).bg).toBe("#fdf6e3");
    await app.click("Oscuro");
    await eventually("the dark", async () => (await term()).bg === "#000000");
    expect((await term()).red).toBe("#ff3355");
  });

  it("the rainbow is one more neon, and high contrast does without it", async () => {
    await app.click("Arcoíris neón");
    expect(await setting("accent")).toBe("neon-rainbow");
    await app.until("it is on", () => "rainbow" in document.documentElement.dataset);
    expect(await app.eval(() => getComputedStyle(document.querySelector('[aria-label="Arcoíris neón"]')!).backgroundImage)).toContain("conic-gradient");
    await app.eval(() => document.querySelector(".accent-rows")!.scrollIntoView({ block: "center" }));
    await look("arcoiris");
    await set(app, "highContrast", true);
    await app.until("it is off", () => !("rainbow" in document.documentElement.dataset));
    await set(app, "highContrast", false);
    await app.until("it is on again", () => "rainbow" in document.documentElement.dataset);
    if (process.env.SHOTS) {
      await set(app, "neon", true);
      await sleep(300);
      await look("arcoiris-neon");
      await app.click("Cerrar", { within: ".settings .page > header" });
      await perform(app, "pane.splitRight");
      await sleep(900);
      await look("arcoiris-paneles");
      await perform(app, "pane.close");
      await perform(app, "app.settings");
      await section("Apariencia");
      await set(app, "neon", false);
    }
    await set(app, "accent", "theme");
    await app.until("without it", () => !("rainbow" in document.documentElement.dataset));
  });

  it("a retro one brings the screen of then and its letter, that can be left out", async () => {
    await set(app, "fontFamily", "");
    const tube = () => app.eval(() => "tube" in document.documentElement.dataset);
    const { fontSize } = await term();
    await app.click("Todo");
    for (const [name, ground] of [["Phosphor", "#04140a"], ["Amber", "#170e04"]] as const) {
      await app.click(name, { within: ".settings" });
      await eventually("its ground", async () => (await term()).bg === ground);
      expect(await tube()).toBe(true);
      await eventually("its letter", async () => (await term()).fontFamily.startsWith('"VT323"'));
      expect((await term()).fontSize).toBe(Math.round(fontSize * 1.3));
      if (!process.env.SHOTS) continue;
      await look(`retro-${name}-ajustes`);
      await app.click("Cerrar", { within: ".settings .page > header" });
      await app.type("clear; ls -la /usr; printf '\\033[31mrojo \\033[32mverde \\033[33mamarillo \\033[34mazul \\033[1;37mnegrita\\033[0m ❯ ✓ ⏺ ─┐ añ\\n\\033[7m CHANGED  82 words  P: 3/5 \\033[0m\\n'\r");
      await look(`retro-${name}`);
      await perform(app, "app.settings");
      await section("Apariencia");
    }
    // What is over the terminals takes no click from them.
    expect(await app.eval(() => ["::before", "::after"].map((one) => getComputedStyle(document.querySelector(".panes")!, one).pointerEvents))).toEqual(["none", "none"]);
    await set(app, "fontFamily", "Fira Code");
    await eventually("the chosen letter", async () => (await term()).fontFamily.startsWith('"Fira Code Variable"'));
    await set(app, "fontFamily", "");
    await app.click(/^Pantalla de tubo/);
    await eventually("without it", async () => !(await tube()) && !(await term()).fontFamily.includes("VT323"));
    expect(await term()).toMatchObject({ bg: "#170e04", fontSize });
    await app.click(/^Pantalla de tubo/);
    await set(app, "highContrast", true);
    await eventually("nor in high contrast", async () => !(await tube()));
    await set(app, "highContrast", false);
    await app.click("Laser", { within: ".settings" });
    await eventually("nor with another", async () => !(await tube()) && (await term()).bg === "#0a0212");
    expect(await app.eval(() => [...document.querySelectorAll(".settings button, .settings label")].some((one) => one.textContent?.startsWith("Pantalla de tubo")))).toBe(false);
  });

  it("the glow is only of the dark", async () => {
    await app.click(/^Brillo neón/);
    await app.until("it is on", () => "neon" in document.documentElement.dataset);
    await app.eval(() => document.querySelector(".accent-rows")!.scrollIntoView({ block: "center" }));
    await look("acentos");
    await set(app, "theme", "light");
    await app.until("it is off", () => !("neon" in document.documentElement.dataset));
    await set(app, "theme", "dark");
  });
});

describe("numbers", () => {
  const field = '.stepper input[aria-valuemax="32"]';
  const write = async (text: string) => { await app.fill(field, text); };
  it("go up and down, and stop at their ends", async () => {
    await section("Terminal");
    await app.click("Tamaño de letra: más");
    await eventually("13", async () => (await setting("fontSize")) === 13);
    expect((await term()).fontSize).toBe(13);
    await app.click("Tamaño de letra: menos");
    await eventually("12", async () => (await setting("fontSize")) === 12);
    await set(app, "fontSize", 32);
    await app.until("no more", () => document.querySelector<HTMLButtonElement>('[aria-label="Tamaño de letra: más"]')!.disabled);
  });
  it("one that does not fit says between which, and stays at the nearest", async () => {
    await write("99");
    await app.until("it says it", () => document.body.innerText.includes("Entre 8 y 32"));
    expect(await setting("fontSize")).toBe(32);
    await write("3");
    await app.press("Enter");
    await eventually("8", async () => (await setting("fontSize")) === 8);
    await write("");
    await app.eval((field) => document.querySelector<HTMLElement>(field)!.blur(), field);
    await app.until("it was", (field) => document.querySelector<HTMLInputElement>(field)!.value === "8", field);
    await set(app, "fontSize", 12);
  });
});

it("a letter that comes with the app is chosen from the list and used", async () => {
  const wide = () => app.eval(() => { const [one] = window.__cf.terms.values(); return one.xterm._core._renderService.dimensions.css.cell.width as number; });
  const before = await wide();
  await app.click(/^JetBrains Mono/, { within: ".settings" });
  await look("fuentes");
  await app.click(/^Source Code Pro/, { within: ".select-list" });
  await eventually("it is used", async () => (await term()).fontFamily.startsWith('"Source Code Pro Variable", '));
  expect(await app.eval(() => document.fonts.check('12px "Source Code Pro Variable"'))).toBe(true);
  expect(await wide()).toBeGreaterThan(0);
  expect(before).toBeGreaterThan(0);
});
