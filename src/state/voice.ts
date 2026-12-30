import { create } from "zustand";
import type { VoiceLook, VoiceSaid } from "../lib/contracts";
import { lang, t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { isMac, platform } from "../lib/platform";
import { asCommand, joined, pickLanguage } from "../lib/voice";
import { termOf } from "../term/term";
import { agentOf } from "./plans";
import { settings, useSettings } from "./settings";
import { activePane, openDialog, toast, useWorkspace } from "./workspace";

/** Dictation, with the recognition that comes with macOS (`voice.rs`). There is one, for the whole app: what is said
 *  is written wherever the keyboard is, a piece at a time, and never sent. */
export type VoiceState = "off" | "starting" | "asking" | "listening" | "ending";
interface Voice {
  state: VoiceState;
  /** In the settings, to see whether it hears: it is written nowhere. */
  trying: boolean;
  /** What is being said and may still be corrected. */
  words: string;
  /** What was heard while trying. */
  heard: string;
  level: number;
  mic: string;
  look: VoiceLook | null;
}
const OFF = { state: "off", trying: false, words: "", level: 0 } as const;
export const useVoice = create<Voice>(() => ({ ...OFF, heard: "", mic: "", look: null }));
const { getState: now, setState: change } = useVoice;

/** The microphones come and go: they are asked for each time they are shown. */
export async function lookVoice() {
  const look = await ipc.voiceLook().catch(() => null);
  if (look) change({ look });
  return look;
}

let turn = 0;
let silence: ReturnType<typeof setTimeout> | undefined;
/** Where the last piece went, to leave a space before the next. */
let last = "";
function wait() {
  clearTimeout(silence);
  silence = setTimeout(stopVoice, settings().voiceSilence * 1000);
}

/** `anyway`: it was already seen what is missing. */
export async function startVoice(trying = false, anyway = false) {
  if (!isMac()) return;
  const mine = ++turn;
  clearTimeout(silence);
  // Changed while it was listening: what was half said is not lost.
  if (now().words && !now().trying) write(now().words);
  last = "";
  change({ ...OFF, state: "starting", trying, heard: "" });
  try {
    // What was ready is not asked again: if it changed, macOS says so.
    const known = now().look;
    const look = known && isReady(known) ? known : await lookVoice();
    if (turn !== mine) return;
    const language = heardLanguage(look);
    if (!language || (look && !anyway && !isReady(look))) return guide(trying);
    const { voiceMic } = settings();
    await ipc.voiceStart(language, voiceMic, (said) => turn === mine && hear(said));
    // Put out while it was being turned on.
    if (turn !== mine) void ipc.voiceStop();
  } catch (error) {
    if (turn !== mine) return;
    change(OFF);
    toast(errorText(error));
  }
}

/** What was being said is still written. */
export function stopVoice() {
  clearTimeout(silence);
  const { state } = now();
  if (state === "off" || state === "ending") return;
  if (state !== "listening") {
    turn++;
    change(OFF);
  } else change({ state: "ending", level: 0 });
  void ipc.voiceStop();
}
export const toggleVoice = () => (["off", "ending"].includes(now().state) ? void startVoice() : stopVoice());

function hear(said: VoiceSaid) {
  switch (said.kind) {
    case "asking":
      return change({ state: "asking" });
    case "mic":
      if (said.other) toast(t(`El micrófono elegido no está conectado. Se usa «${said.name}».`, `The chosen microphone is not connected. Using “${said.name}”.`));
      return change({ mic: said.name });
    case "listening":
      if (now().state === "ending") return;
      wait();
      return change({ state: "listening" });
    case "level":
      return void (now().state === "listening" && change({ level: said.level }));
    case "text":
      if (now().state === "listening") wait();
      if (!said.last) return change({ words: said.text });
      change({ words: "" });
      return now().trying ? change((s) => ({ heard: s.heard + joined(s.heard, said.text) })) : write(said.text);
    case "problem":
      // It was already told to end, and what there was has been given.
      return void (now().state !== "ending" && give(said.what, said.why));
    case "done":
      clearTimeout(silence);
      // It ended without giving them.
      if (now().words && !now().trying) write(now().words);
      return change(OFF);
  }
}

/** The language that is listened to, if this computer has it. */
export const heardLanguage = (look: VoiceLook | null) => pickLanguage(settings().voiceLanguage, look?.languages ?? [], platform.locale, lang());
export const isReady = (look: VoiceLook) => look.dictation && look.speech === "yes" && look.mic === "yes" && heardLanguage(look) !== null;

/** What macOS wants first is not a failure: it is shown what is missing and where, before or after trying. */
function guide(trying: boolean) {
  turn++;
  clearTimeout(silence);
  change(OFF);
  openDialog({ type: "voice", trying });
}

function give(what: string, why = "") {
  const { trying } = now();
  if (["dictation-off", "speech-denied", "mic-denied", "no-language"].includes(what)) {
    void lookVoice();
    return guide(trying);
  }
  turn++;
  clearTimeout(silence);
  change(OFF);
  if (what === "no-microphone") return toast(t("No llega sonido de ningún micrófono.", "No sound comes from any microphone."));
  toast(t("El dictado se detuvo. Vuelve a intentarlo.", "Dictation stopped. Try again.") + (why && ` (${why})`));
}

/** The field the keyboard is in, when it is not a terminal's. */
function fieldInUse(): HTMLElement | null {
  const at = document.activeElement as HTMLElement | null;
  if (!at || at.closest(".xterm")) return null;
  if (at.isContentEditable || at instanceof HTMLTextAreaElement) return at;
  return at instanceof HTMLInputElement && !["checkbox", "radio", "range", "color", "button", "file"].includes(at.type) ? at : null;
}
/** The letter before the cursor. */
function before(field: HTMLElement): string {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field.value.slice(0, field.selectionStart ?? field.value.length).slice(-1);
  const at = window.getSelection();
  return at?.anchorNode?.nodeType === Node.TEXT_NODE ? (at.anchorNode.textContent ?? "").slice(0, at.anchorOffset).slice(-1) : "";
}

/** Where the keyboard is. Never with an Enter: whoever speaks reads it first. */
function write(said: string) {
  const text = said.replace(/\s+/g, " ").trim();
  if (!text) return;
  const field = fieldInUse();
  // As if it were typed: it can be undone, and what listens to the field hears of it.
  if (field) return void document.execCommand("insertText", false, joined(before(field), text));
  const pane = activePane();
  // Not behind a window that is open, where it would not be seen.
  const written = pane && !useWorkspace.getState().dialog && (() => {
    const words = agentOf(pane) || pane.remote ? text : asCommand(text);
    const done = termOf(pane.id).draft(last === pane.id ? ` ${words}` : words);
    last = pane.id;
    return done;
  })();
  if (!written) toast(t(`No había dónde escribir «${text}».`, `There was nowhere to write “${text}”.`), { label: t("Copiar", "Copy"), run: () => void ipc.clipboardWrite(text) });
}

/** A tap turns it on or off. Held, it listens until it is let go. */
const HELD = 500;
let since = 0;
export function voiceKey(event: KeyboardEvent) {
  if (event.repeat) return;
  since = ["off", "ending"].includes(now().state) ? Date.now() : 0;
  toggleVoice();
}

export function startVoiceKeys() {
  if (!isMac()) return;
  // With ⌘ down macOS does not tell when a letter is let go, only when ⌘ is. Any of them ends it.
  window.addEventListener("keyup", () => {
    if (since && Date.now() - since >= HELD) stopVoice();
    since = 0;
  }, true);
  window.addEventListener("blur", () => { since = 0; });
  // Nobody is heard by a window that is not there.
  document.addEventListener("visibilitychange", () => document.hidden && stopVoice());
  // Another one was chosen while it listens: that one, from now on.
  useSettings.subscribe(({ settings: a }, { settings: b }) => {
    if ((a.voiceMic !== b.voiceMic || a.voiceLanguage !== b.voiceLanguage) && ["starting", "asking", "listening"].includes(now().state)) void startVoice(now().trying);
  });
}
