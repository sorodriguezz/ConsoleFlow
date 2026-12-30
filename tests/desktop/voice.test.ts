import { appendFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, perform, set, sleep } from "./page";

/** Dictation, with a program in the place of the one that listens: no microphone is opened and macOS asks nothing. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-voice-")));
const at = (name: string) => join(work, name);
const LOOK = { mics: [{ id: "in", name: "Micrófono del MacBook" }, { id: "usb", name: "Micrófono USB" }], usual: "in", languages: ["en-US", "es-CL"], dictation: true, speech: "yes", mic: "yes" };
const EAR = `
const fs = require("fs"), work = ${JSON.stringify(work)};
const [what, language, mic] = process.argv.slice(2);
const say = (one) => fs.writeSync(1, JSON.stringify(one) + "\\n");
if (what === "--microphones") { process.stdout.write(fs.readFileSync(work + "/look")); }
else {
  fs.appendFileSync(work + "/starts", language + " " + mic + "\\n");
  fs.writeFileSync(work + "/say", "");
  if (fs.existsSync(work + "/deny")) { say({ kind: "problem", what: fs.readFileSync(work + "/deny", "utf8") }); process.exit(0); }
  const names = { in: "Micrófono del MacBook", usb: "Micrófono USB" };
  say({ kind: "mic", name: names[mic] || names.in, other: !!mic && !names[mic] });
  say({ kind: "listening" });
  let read = 0, half = "";
  setInterval(() => {
    const all = fs.readFileSync(work + "/say", "utf8");
    for (const line of all.slice(read).split("\\n").filter(Boolean)) { const one = JSON.parse(line); half = one.kind !== "text" ? half : one.last ? "" : one.text; say(one); }
    read = all.length;
  }, 15);
  process.stdin.on("data", () => { if (half) say({ kind: "text", text: half + ".", last: true }); process.exit(0); });
  process.stdin.on("end", () => process.exit(0));
}`;
let app: App;
const shot = async (name: string) => { if (process.env.SHOTS) { await sleep(350); await app.snapshot(join(process.env.SHOTS, `${name}.png`)); } };
const say = (text: string, last = true) => appendFileSync(at("say"), `${JSON.stringify({ kind: "text", text, last })}\n`);
const starts = () => (existsSync(at("starts")) ? readFileSync(at("starts"), "utf8").trim().split("\n") : []);
const state = () => app.eval(() => window.__cf.voice.getState().state as string);
const is = (what: string) => eventually(what, async () => (await state()) === what);
const press = (type: string, more: object = {}) => app.eval(({ type, more }) => void document.activeElement!.dispatchEvent(new KeyboardEvent(type, { key: "u", code: "KeyU", metaKey: true, shiftKey: true, bubbles: true, cancelable: true, ...more })), { type, more });
/** What the shell has written, which is what it was given. */
const line = async () => (await app.screen()).trim().split("\n").at(-1)!;

describe.runIf(process.platform === "darwin")("dictation", () => {
  beforeAll(async () => {
    writeFileSync(at("look"), JSON.stringify(LOOK));
    writeFileSync(at("ear.cjs"), EAR);
    writeFileSync(at("ear"), `#!/bin/sh\nexec "${process.execPath}" "${at("ear.cjs")}" "$@"\n`);
    chmodSync(at("ear"), 0o755);
    app = await launch(newProfile(), { CONSOLEFLOW_TEST_VOICE: at("ear") });
    await app.shows(/%/);
    await app.resize(1280, 800);
    await set(app, "theme", "dark");
    await set(app, "voiceLanguage", "es-CL");
  });
  afterAll(async () => {
    await closeAll();
    rmSync(work, { recursive: true, force: true });
  });
  beforeEach(async () => {
    if ((await state()) !== "off") await perform(app, "voice.toggle");
    await is("off");
    await app.eval(() => window.__cf.workspace.setState({ dialog: null, toasts: [] }));
  });

  it("writes in the terminal what is said, as a command and without running it", async () => {
    await app.click("Dictar");
    await is("listening");
    expect(starts()).toEqual(["es-CL"]);
    say("Echo hola", false);
    await app.until("the words", () => document.querySelector(".voice-words")?.textContent === "Echo hola");
    expect(await line()).not.toContain("hola");
    appendFileSync(at("say"), `${JSON.stringify({ kind: "level", level: 0.8 })}\n`);
    await app.until("how loud it is", () => document.querySelector<HTMLElement>(".voice-level")?.style.getPropertyValue("--loud") === "0.8");
    await shot("dictado-terminal");
    say("Echo hola.");
    await eventually("it in the terminal", async () => (await line()).endsWith("echo hola"));
    say("Mundo.");
    await eventually("the rest", async () => (await line()).endsWith("echo hola mundo"));
    // What was half said when it is stopped is not lost.
    say("Fin", false);
    await app.until("it", () => document.querySelector(".voice-words")?.textContent === "Fin");
    await app.click("Detener el dictado", { within: ".voice-pill" });
    await is("off");
    await eventually("the end", async () => (await line()).endsWith("echo hola mundo fin"));
    await app.until("the pill gone", () => !document.querySelector(".voice-pill"));
    await app.type("\x03");
  });

  it("the key turns it on and off, and held it listens until it is let go", async () => {
    await press("keydown");
    await press("keydown", { repeat: true });
    await press("keyup", { key: "Meta", code: "MetaLeft", metaKey: false });
    await is("listening");
    await sleep(600);
    expect(await state()).toBe("listening");
    await press("keydown");
    await is("off");
    await press("keyup");
    await press("keydown");
    await is("listening");
    await sleep(560);
    await press("keydown", { repeat: true });
    expect(await state()).toBe("listening");
    await press("keyup", { key: "Meta", code: "MetaLeft", metaKey: false });
    await is("off");
  });

  it("the keys of the app work with the keyboard out of the terminals too", async () => {
    const was = await app.eval(() => window.__cf.settings.getState().settings.inspector);
    await app.eval(() => (document.activeElement as HTMLElement).blur());
    await press("keydown", { key: "j", code: "KeyJ", shiftKey: false });
    await eventually("the panel", async () => (await app.eval(() => window.__cf.settings.getState().settings.inspector)) !== was);
    await set(app, "inspector", was);
  });

  it("writes in the field the keyboard is in, as a sentence", async () => {
    await perform(app, "app.palette");
    await app.until("the field", () => document.activeElement instanceof HTMLInputElement);
    await press("keydown");
    await is("listening");
    say("Hola.");
    say("Qué tal");
    await app.until("it", () => (document.activeElement as HTMLInputElement).value === "Hola. Qué tal");
    await press("keydown");
    await is("off");
    expect(await line()).not.toContain("Hola");
  });

  it("does not write behind a window, and what was said can still be taken", async () => {
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "about" } }));
    await app.until("it", () => document.querySelector(".modal"));
    await app.eval(() => (document.activeElement as HTMLElement).blur());
    await perform(app, "voice.toggle");
    await is("listening");
    say("Esto no.");
    await app.until("the notice", () => document.querySelector(".toasts")?.textContent?.includes("«Esto no.»"));
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    expect(await line()).not.toContain("esto no");
  });

  it("another microphone is chosen while it listens, and one that is gone is told", async () => {
    await perform(app, "voice.toggle");
    await is("listening");
    await app.until("its name", () => document.querySelector(".voice-mic")?.textContent === "Micrófono del MacBook");
    await app.click("Micrófono del MacBook", { within: ".voice-pill" });
    await app.until("the list", () => document.querySelector(".menu")?.textContent?.includes("Micrófono USB"));
    await shot("dictado-menu");
    await app.click("Micrófono USB", { within: ".menu" });
    await app.until("the other", () => document.querySelector(".voice-mic")?.textContent === "Micrófono USB");
    expect(starts().at(-1)).toBe("es-CL usb");
    await is("listening");
    await set(app, "voiceMic", "gone");
    await app.until("the notice", () => document.querySelector(".toasts")?.textContent?.includes("no está conectado"));
    await set(app, "voiceMic", "");
  });

  it("ends by itself after a silence, and says what is missing", async () => {
    await set(app, "voiceSilence", 0.4);
    await perform(app, "voice.toggle");
    await is("listening");
    await is("off");
    await set(app, "voiceSilence", 20);
    // Something that was ready and is not any more: it is told by macOS, and it is shown what to do and not an error.
    for (const [what, now, words, page] of [
      ["dictation-off", { dictation: false }, "Está apagado", "Keyboard-Settings"],
      ["speech-denied", { speech: "no" }, "Está negado", "Privacy_SpeechRecognition"],
      ["mic-denied", { mic: "no" }, "Está negado", "Privacy_Microphone"],
      ["no-language", { languages: ["ja-JP"] }, "Tu idioma", "Keyboard-Settings"],
    ] as const) {
      writeFileSync(at("deny"), what);
      await perform(app, "voice.toggle");
      writeFileSync(at("look"), JSON.stringify({ ...LOOK, ...now }));
      await app.until(what, (words) => document.querySelector(".voice-setup")?.textContent?.includes(words), words);
      expect(await app.eval(() => [document.querySelector(".toasts")?.textContent ?? "", document.querySelector<HTMLButtonElement>(".voice-setup footer .main")!.disabled])).toEqual(["", true]);
      await shot(`dictado-falta-${what}`);
      await app.click("Abrir", { within: ".voice-setup" });
      await eventually("the page", async () => app.browser.at(-1)?.includes(page));
      await app.click("Ahora no", { within: ".voice-setup" });
      writeFileSync(at("look"), JSON.stringify(LOOK));
      await app.eval(async () => window.__cf.voice.setState({ look: await window.__cf.ipc.voiceLook() }));
    }
    rmSync(at("deny"));
  });

  it("shows what is missing before listening, and goes on when it is there", async () => {
    const count = starts().length;
    writeFileSync(at("look"), JSON.stringify({ ...LOOK, dictation: false, speech: "ask", mic: "ask" }));
    await app.eval(() => window.__cf.voice.setState({ look: null }));
    await app.click("Dictar");
    await app.until("what is missing", () => document.querySelector(".voice-setup")?.textContent?.includes("Está apagado"));
    expect(starts().length).toBe(count);
    expect(await state()).toBe("off");
    await shot("dictado-antes");
    // It is turned on in the settings of the system.
    writeFileSync(at("look"), JSON.stringify({ ...LOOK, speech: "ask", mic: "ask" }));
    await app.until("it to be seen", () => !document.querySelector<HTMLButtonElement>(".voice-setup footer .main")?.disabled);
    await set(app, "theme", "light");
    await shot("dictado-antes-listo");
    await set(app, "theme", "dark");
    await app.click("Empezar a dictar");
    await is("listening");
    expect(await app.eval(() => document.querySelector(".voice-setup"))).toBeNull();
    await perform(app, "voice.toggle");
    await is("off");
    // The same from the settings, which is where it goes back to.
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "dictation" } }));
    await app.click("Ver qué falta");
    await app.until("it", () => !document.querySelector<HTMLButtonElement>(".voice-setup footer .main")?.disabled);
    await app.click("Probar", { within: ".voice-setup" });
    await is("listening");
    expect(await app.eval(() => window.__cf.voice.getState().trying)).toBe(true);
    writeFileSync(at("look"), JSON.stringify(LOOK));
  });

  it("is chosen and tried in the settings, where nothing is written", async () => {
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "dictation" } }));
    await app.until("the microphones", () => document.querySelector(".settings .section")?.textContent?.includes("Micrófono"));
    await shot("dictado-ajustes");
    await app.click("Probar", { within: ".settings" });
    await is("listening");
    say("Uno dos.");
    say("Tres", false);
    await app.until("what it heard", () => document.querySelector(".voice-try")?.textContent?.includes("Uno dos. Tres"));
    expect(await app.eval(() => document.querySelector(".voice-pill"))).toBeNull();
    await shot("dictado-probar");
    // Leaving the section puts it out.
    await app.click("General", { within: ".settings nav" });
    await is("off");
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    expect(await line()).not.toMatch(/uno|tres/i);
    await set(app, "theme", "light");
    await perform(app, "voice.toggle");
    await is("listening");
    say("Revisa las pruebas que fallan y dime por qué, sin cambiar todavía ningún archivo del proyecto", false);
    await app.until("it", () => document.querySelector(".voice-words")?.textContent?.startsWith("Revisa"));
    // The end is what is seen, and it fits in a small window.
    await app.resize(700, 480);
    await shot("dictado-claro");
    expect(await app.eval(() => { const box = document.querySelector(".voice-pill")!.getBoundingClientRect(); return box.left >= 0 && box.right <= window.innerWidth; })).toBe(true);
  });
});
