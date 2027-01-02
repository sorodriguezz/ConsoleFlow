import { type FlowRules, readProjectFlows } from "../lib/flow";
import { readRecipes, type Recipe } from "../lib/recipes";
import type { Tone } from "../lib/chime";
import { create } from "zustand";
import type { Plan, Profile, Snippet } from "../lib/contracts";
import { INSTEAD, type Shades, type TypingEffect } from "../lib/bursts";
import { lang, setLanguage } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import type { Action } from "../lib/keys";
import type { LimitShows } from "../lib/usage";
import { PROMPT, type PromptChoice, promptColors } from "../lib/prompt";
import type { Remote } from "../lib/remote";
import type { Job } from "../lib/schedule";
import { faceOf, readyFont, RETRO, scaleOf } from "../lib/fonts";
import { accentOf, DARK, isRainbow, LIGHT, palette, RAINBOW, type Theme } from "../lib/theme";
import { marked } from "../lib/marked";
import { isRetro, mixed, themeById } from "../lib/themes";

export interface Account {
  id: string;
  agent: string;
  name: string;
  /** It has the instructions, skills and settings of the main one. */
  share: boolean;
}

export type DividerLook = "light" | "laser" | "flow" | "rainbow" | "dots" | "plain";
export type ArrowLook = "arrow" | "double" | "solid" | "pill" | "circles" | "none";
export type DropLook = "acrylic" | "orbit" | "ripple" | "scan" | "float" | "dashes" | "none";
/** How the row of what ended is marked until it is read. */
export type UnreadLook = "orbit" | "aurora" | "shine" | "breath" | "bar" | "none";
export type FlashPlace = "window" | "pane";
export type FlashLook = "edge" | "comet" | "meteors" | "tide" | "ripple" | "confetti";
export type LimitLook = "bars" | "parts" | "fill" | "rings" | "numbers" | "list";
export interface Settings {
  language: "auto" | "es" | "en";
  /** `system`, `dark` or `light`: which of the two below is seen. */
  theme: string;
  /** The theme of each, and the one its colours are taken from when they are of another. */
  darkTheme: string;
  darkColors: string;
  lightTheme: string;
  lightColors: string;
  /** One of `ACCENTS`, a colour, or `theme`: the one that goes with what is on. */
  accent: string;
  /** In the dark, what wears the accent gives off light, and how much. */
  neon: boolean;
  neonLevel: number;
  /** With a theme of the retro ones, the screen of then too: its lines, its light and its letter. */
  tube: boolean;
  highContrast: boolean;
  motion: "system" | "less" | "full";
  zoom: number;
  themes: Theme[];
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
  /** What comes out of each letter that is typed, and how much of it. */
  typeEffect: TypingEffect;
  typeLevel: number;
  scrollback: number;
  copyOnSelect: boolean;
  /** A program may leave text in the clipboard. It never gets to read it. */
  programsCopy: boolean;
  /** How far the terminals go with the wheel or the trackpad. */
  scrollSpeed: number;
  /** A terminal lights up when its program rings. */
  bell: boolean;
  /** The icon in the Dock or the task bar calls when something waits and another app is in front. */
  bounce: boolean;
  optionIsMeta: boolean;
  screenReader: boolean;
  blocks: boolean;
  /** What helps while a command is written (`assist.ts`): what comes next in grey, its colours, the options of a program
   *  with Tab, and what was meant when it failed. */
  suggest: boolean;
  colorize: boolean;
  complete: boolean;
  correct: boolean;
  /** The command whose output is being gone through stays at the top. */
  sticky: boolean;
  /** A click on what is being written takes the cursor there. */
  clickMoves: boolean;
  prompt: PromptChoice;
  /** It was already said that there is no Git here. */
  gitOffered: boolean;
  /** Closing the window leaves everything running behind it, instead of quitting. */
  background: boolean;
  /** What each terminal showed comes back when the app opens. */
  recall: boolean;
  /** It was already said where it goes. */
  backgroundTold: boolean;
  shell: string;
  profiles: Profile[];
  /** The servers that are connected to. No password is among what is kept. */
  remotes: Remote[];
  /** What somebody asks the agents again and again. A `Snippet` whose `command` is the message. */
  prompts: Snippet[];
  /** What runs by itself. When it is the turn of each, and how it went, is in `schedule.ts`. */
  jobs: Job[];
  /** Asks once a day which are the latest versions of this app and of the agents that are here. */
  checkVersions: boolean;
  /** What was answered, when, and which ones were already told. */
  versions: { at: number; latest: Record<string, string>; told: Record<string, string> };
  keys: Partial<Record<Action, string>>;
  longCommandSeconds: number;
  notify: boolean;
  notifyDetail: boolean;
  sound: boolean;
  soundTone: Tone;
  soundLevel: number;
  /** Also for the terminal that is being looked at. */
  soundAlways: boolean;
  quiet: { on: boolean; from: string; to: string };
  mutedUntil: number;
  historyDefault: boolean;
  historyDays: number;
  historyExclude: string[];
  agentPaths: Record<string, string>;
  customAgents: [string, string][];
  /** The agents this computer had the last time it was looked at, to start with the right buttons. */
  agentsHere: string[];
  /** Asks each subscription how much is used, while its agent is being used. */
  planMeter: boolean;
  /** How what is left is drawn in the sidebar. */
  limitLook: LimitLook;
  limitShows: LimitShows;
  /** The accounts that were added, besides the main one of each agent. */
  accounts: Account[];
  projectFlows: Record<string, FlowRules>;
  /** What somebody does more than once, step by step (Flow Replay). */
  recipes: Recipe[];
  /** Reading the answer of an agent as a page: never, when somebody asks, or by itself when it is worth it. */
  reader: "off" | "ask" | "auto";
  /** What the main one is called, by agent. */
  accountNames: Record<string, string>;
  /** The one that is used in what is opened from now on, by agent. Without it, the main one. */
  accountNow: Record<string, string>;
  /** The window lights up for a moment when an agent finishes. */
  flash: boolean;
  flashLook: FlashLook;
  /** Where: over all of it, or only in the terminal where it finished. */
  flashPlace: FlashPlace;
  unreadLook: UnreadLook;
  /** Its light goes on until it is read, and not only when it happens. */
  unreadKeeps: boolean;
  /** In the colour of the app, and not in green. */
  unreadAccent: boolean;
  /** What is seen over a terminal while something is held there. */
  dropLook: DropLook;
  /** The line between two panes, while it is dragged. */
  dividerLook: DividerLook;
  /** Where it is going, beside the pointer. */
  arrowLook: ArrowLook;
  /** The last answer of each, to show something before asking again. */
  plans: Plan[];
  /** Reads the counts in the agents' own records. */
  usageLogs: boolean;
  /** Dictation: the microphone, or the system's; the language, or the system's; and the seconds of silence that end it. */
  voiceMic: string;
  voiceLanguage: string;
  voiceSilence: number;
  sidebar: boolean;
  sidebarWidth: number;
  /** Where phones come in over SSH, and for how many minutes they may type. Zero is until it is stopped. It never starts by itself. */
  sshIp: string;
  sshPort: number;
  sshMinutes: number;
  /** The files each project had open in the editor, by its folder. */
  editing: Record<string, { open: string[]; active: string | null }>;
  /** Whether the programs that know a language help in the editor. They may run part of the project they look at. */
  codeHelp: "ask" | "on" | "off";
  /** What was said of each project, by its folder. */
  codeHelpIn: Record<string, boolean>;
  /** How much of the room beside the terminals is the editor's. */
  editorShare: number;
  /** How Markdown, pages, tables and SVG are seen in the editor: as they look, as they are written, or both. */
  rendered: "view" | "code" | "both";
  inspector: boolean;
  inspectorWidth: number;
}

export const DEFAULTS: Settings = {
  language: "en",
  theme: "system",
  darkTheme: "dark",
  darkColors: "",
  lightTheme: "light",
  lightColors: "",
  accent: "theme",
  neon: false,
  neonLevel: 60,
  tube: true,
  highContrast: false,
  motion: "system",
  zoom: 1,
  themes: [],
  fontFamily: "",
  fontSize: 12,
  lineHeight: 1.2,
  cursorStyle: "bar",
  cursorBlink: true,
  typeEffect: "none",
  typeLevel: 100,
  scrollback: 10_000,
  copyOnSelect: false,
  programsCopy: true,
  scrollSpeed: 1.5,
  bell: true,
  bounce: true,
  optionIsMeta: false,
  screenReader: false,
  blocks: true,
  suggest: true,
  colorize: true,
  complete: true,
  correct: true,
  sticky: true,
  clickMoves: true,
  prompt: PROMPT,
  gitOffered: false,
  background: true,
  recall: true,
  backgroundTold: false,
  shell: "",
  profiles: [],
  remotes: [],
  prompts: [],
  jobs: [],
  checkVersions: true,
  versions: { at: 0, latest: {}, told: {} },
  keys: {},
  longCommandSeconds: 15,
  notify: true,
  notifyDetail: false,
  sound: false,
  soundTone: "bell",
  soundLevel: 70,
  soundAlways: false,
  quiet: { on: false, from: "22:00", to: "08:00" },
  mutedUntil: 0,
  historyDefault: false,
  historyDays: 90,
  historyExclude: [],
  agentPaths: {},
  customAgents: [],
  agentsHere: [],
  planMeter: true,
  limitLook: "bars",
  limitShows: "left",
  accounts: [],
  projectFlows: {},
  recipes: [],
  reader: "ask",
  accountNames: {},
  accountNow: {},
  flash: true,
  flashLook: "edge",
  flashPlace: "window",
  unreadLook: "orbit",
  unreadKeeps: false,
  unreadAccent: false,
  dropLook: "acrylic",
  dividerLook: "light",
  arrowLook: "arrow",
  plans: [],
  usageLogs: false,
  voiceMic: "",
  voiceLanguage: "",
  voiceSilence: 20,
  sidebar: true,
  sidebarWidth: 232,
  sshIp: "",
  sshPort: 2222,
  sshMinutes: 30,
  editing: {},
  codeHelp: "ask",
  codeHelpIn: {},
  editorShare: 0.56,
  rendered: "view",
  inspector: false,
  inspectorWidth: 340,
};

interface Store {
  settings: Settings;
  systemDark: boolean;
  /** Of the project in front, over the general one. */
  projectAccent: string | null;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  reset: (keys: (keyof Settings)[]) => void;
}

const saving = new Map<string, ReturnType<typeof setTimeout>>();
/** A slider moves a hundred times a second; the database hears where it stopped. */
function save(key: keyof Settings, value: unknown) {
  clearTimeout(saving.get(key));
  saving.set(key, setTimeout(() => (saving.delete(key), void ipc.setSetting(key, value)), 250));
}
/** Before leaving: whatever was still waiting to be saved. */
export async function flushSettings() {
  const { settings } = useSettings.getState();
  const keys = [...saving.keys()] as (keyof Settings)[];
  for (const timer of saving.values()) clearTimeout(timer);
  saving.clear();
  await Promise.all(keys.map((key) => ipc.setSetting(key, settings[key])));
}

export const useSettings = create<Store>((set) => ({
  settings: DEFAULTS,
  systemDark: true,
  projectAccent: null,
  set: (key, value) => {
    // First the turn to be saved: who hears of the change may want it saved at once.
    save(key, value);
    set((s) => ({ settings: { ...s.settings, [key]: value } }));
  },
  reset: (keys) => {
    for (const key of keys) save(key, DEFAULTS[key]);
    set((s) => ({ settings: { ...s.settings, ...Object.fromEntries(keys.map((key) => [key, DEFAULTS[key]])) } }));
  },
}));

export const settings = () => useSettings.getState().settings;

export function loadSettings(stored: Record<string, unknown>, locale: string | null) {
  const known = Object.fromEntries(
    Object.entries(stored).filter(([key, value]) => {
      if (!(key in DEFAULTS)) return false;
      const like = DEFAULTS[key as keyof Settings];
      return typeof like === typeof value && Array.isArray(like) === Array.isArray(value) && value !== null;
    }),
  ) as Partial<Settings>;
  const merged = { ...DEFAULTS, ...known };
  merged.prompt = { ...DEFAULTS.prompt, ...merged.prompt };
  merged.versions = { ...DEFAULTS.versions, ...merged.versions };
  merged.projectFlows = readProjectFlows(merged.projectFlows);
  merged.recipes = readRecipes(merged.recipes);
  if (!["off", "ask", "auto"].includes(merged.reader)) merged.reader = DEFAULTS.reader;
  merged.quiet = { ...DEFAULTS.quiet, ...merged.quiet };
  // Before there were accounts, they were all of the main one.
  merged.plans = merged.plans.map((plan) => ({ ...plan, account: plan.account ?? "" }));
  // There was one theme for both, and an imported one took the place of the light and of the dark.
  const imported = merged.themes.find((one) => one.id === merged.theme);
  if (imported) Object.assign(merged, imported.dark ? { theme: "dark", darkTheme: imported.id } : { theme: "light", lightTheme: imported.id });
  if ((merged.flashLook as string) === "corners") merged.flashLook = "meteors";
  merged.typeEffect = INSTEAD[merged.typeEffect] ?? merged.typeEffect;
  setLanguage(merged.language, locale);
  useSettings.setState({ settings: merged });
  // There was a switch, "Local only", that kept the app from asking anything outside. Whoever had it on still
  // has everything it asks by itself off, and turns on what they want.
  if (stored.localOnly === true) {
    for (const key of ["checkVersions", "planMeter"] as const) useSettings.getState().set(key, false);
    void ipc.setSetting("localOnly", false);
  }
}

const isDark = ({ settings, systemDark }: Pick<Store, "settings" | "systemDark">) => (settings.theme === "system" ? systemDark : settings.theme !== "light");
type Chosen = Pick<Settings, "darkTheme" | "darkColors" | "lightTheme" | "lightColors" | "themes">;
let last: { key: string; own: Theme[]; theme: Theme } | null = null;
/** The one that is seen in the dark, or in the light. One that is gone leaves the app's own. */
export function schemeOf(chosen: Chosen, dark: boolean): Theme {
  const [ground, colors] = dark ? [chosen.darkTheme, chosen.darkColors] : [chosen.lightTheme, chosen.lightColors];
  const key = `${dark} ${ground} ${colors}`;
  if (last?.key === key && last.own === chosen.themes) return last.theme;
  const find = (id: string) => [themeById(id, chosen.themes)].find((one) => one?.dark === dark);
  const base = find(ground) ?? (dark ? DARK : LIGHT);
  const theme = mixed(base, find(colors) ?? base);
  last = { key, own: chosen.themes, theme };
  return theme;
}
export const themeOf = (state: Pick<Store, "settings" | "systemDark">): Theme => schemeOf(state.settings, isDark(state));

/** The font of the terminals and of the editor, over the one that comes with the app. */
export const faceNow = () => faceOf(fontNow());
/** As big as it is drawn. */
export const sizeNow = () => Math.round(settings().fontSize * (faceNow() ? scaleOf(fontNow()) : 1));
/** Whoever chose a letter keeps it. */
export const fontNow = () => settings().fontFamily || (tubeNow() ? RETRO : "");
/** Whether what is seen is the screen of then. */
export const tubeNow = () => settings().tube && !settings().highContrast && isRetro(shownTheme());
/** Read before it is used. Whoever draws hears of it like of any other change. */
export async function getFont() {
  if (await readyFont(fontNow())) useSettings.setState((s) => ({ settings: { ...s.settings } }));
}
export const accentIn = (s: Pick<Store, "settings" | "projectAccent">) => s.projectAccent ?? s.settings.accent;

/** The colours of what comes out of a letter. */
export function typingShades(): Shades {
  const theme = shownTheme();
  return { accent: accentOf(accentIn(useSettings.getState()), theme), many: theme.ansi.slice(1, 7) };
}

/** What the colours, the terminals or the prompt are made from. */
const LOOKS: (keyof Settings)[] = [
  "language", "theme", "darkTheme", "darkColors", "lightTheme", "lightColors", "themes", "accent", "neon", "neonLevel", "tube", "highContrast", "motion", "zoom",
  "fontFamily", "fontSize", "lineHeight", "cursorStyle", "cursorBlink", "scrollback", "scrollSpeed", "optionIsMeta", "screenReader", "prompt",
];
/** Whether everything has to be painted again. All the terminals are, also the ones that are not seen: it is not for a
 *  panel that got wider, nor for what is left of a plan. A change of nothing is somebody asking for it. */
export function repaints(now: Store, before: Store): boolean {
  if (now.systemDark !== before.systemDark || now.projectAccent !== before.projectAccent) return true;
  const [a, b] = [now.settings, before.settings];
  const changed = (Object.keys(a) as (keyof Settings)[]).filter((key) => a[key] !== b[key]);
  return changed.length === 0 || changed.some((key) => LOOKS.includes(key));
}

/** What looks different while it is being tried out in the settings, without being saved. */
let trying: Theme | null = null;
export function tryTheme(theme: Theme | null) {
  trying = theme;
  useSettings.setState((s) => ({ ...s }));
}
export const shownTheme = () => trying ?? themeOf(useSettings.getState());

export function paint() {
  const state = useSettings.getState();
  const theme = shownTheme();
  const root = document.documentElement;
  for (const [name, value] of Object.entries(palette(theme, accentIn(state), state.settings.highContrast))) root.style.setProperty(name, value);
  root.style.colorScheme = theme.dark ? "dark" : "light";
  root.dataset.theme = theme.dark ? "dark" : "light";
  root.dataset.contrast = state.settings.highContrast ? "high" : "normal";
  root.dataset.motion = state.settings.motion;
  const lit = theme.dark && state.settings.neon && !state.settings.highContrast;
  if (lit) root.dataset.neon = "";
  else delete root.dataset.neon;
  // In high contrast, what is chosen is told by one colour.
  if (isRainbow(accentIn(state)) && !state.settings.highContrast) {
    const all = RAINBOW[theme.dark ? "dark" : "light"];
    root.dataset.rainbow = "";
    root.style.setProperty("--rainbow", all.join(", "));
    root.style.setProperty("--rainbow-first", all[0]);
  } else delete root.dataset.rainbow;
  if (tubeNow()) root.dataset.tube = "";
  else delete root.dataset.tube;
  root.style.setProperty("--neon", String(state.settings.neonLevel / 100));
}

let told = "";
/** Tells the shells how the prompt looks, when that is not what they already know: whether it was something new. */
export async function paintPrompt() {
  const state = useSettings.getState();
  const chosen = state.settings.prompt;
  const colors = promptColors(shownTheme(), accentIn(state), state.settings.highContrast, chosen);
  const prompt = { ...chosen, colors: marked(colors), english: lang() === "en" };
  const text = JSON.stringify(prompt);
  if (text === told) return false;
  told = text;
  await ipc.promptSet(prompt).catch(() => {
    told = "";
  });
  return true;
}
