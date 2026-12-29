import { create } from "zustand";
import type { Plan, Profile } from "../lib/contracts";
import { lang, setLanguage } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import type { Action } from "../lib/keys";
import { PROMPT, type PromptChoice, promptColors } from "../lib/prompt";
import type { Remote } from "../lib/remote";
import { DARK, LIGHT, palette, type Theme } from "../lib/theme";

export interface Account {
  id: string;
  agent: string;
  name: string;
  /** It has the instructions, skills and settings of the main one. */
  share: boolean;
}

export interface Settings {
  language: "auto" | "es" | "en";
  /** `system`, `dark`, `light` or the id of an own theme. */
  theme: string;
  accent: string;
  highContrast: boolean;
  motion: "system" | "less" | "full";
  zoom: number;
  themes: Theme[];
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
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
  /** Asks once a day which are the latest versions of this app and of the agents that are here. */
  checkVersions: boolean;
  /** What was answered, when, and which ones were already told. */
  versions: { at: number; latest: Record<string, string>; told: Record<string, string> };
  keys: Partial<Record<Action, string>>;
  longCommandSeconds: number;
  notify: boolean;
  notifyDetail: boolean;
  sound: boolean;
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
  /** The accounts that were added, besides the main one of each agent. */
  accounts: Account[];
  /** What the main one is called, by agent. */
  accountNames: Record<string, string>;
  /** The one that is used in what is opened from now on, by agent. Without it, the main one. */
  accountNow: Record<string, string>;
  /** The window lights up for a moment when an agent finishes. */
  flash: boolean;
  /** The last answer of each, to show something before asking again. */
  plans: Plan[];
  /** Reads the counts in the agents' own records. */
  usageLogs: boolean;
  sidebar: boolean;
  sidebarWidth: number;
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
  accent: "blue",
  highContrast: false,
  motion: "system",
  zoom: 1,
  themes: [],
  fontFamily: "",
  fontSize: 12,
  lineHeight: 1.2,
  cursorStyle: "bar",
  cursorBlink: true,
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
  prompt: PROMPT,
  gitOffered: false,
  background: true,
  recall: true,
  backgroundTold: false,
  shell: "",
  profiles: [],
  remotes: [],
  checkVersions: true,
  versions: { at: 0, latest: {}, told: {} },
  keys: {},
  longCommandSeconds: 15,
  notify: true,
  notifyDetail: false,
  sound: false,
  quiet: { on: false, from: "22:00", to: "08:00" },
  mutedUntil: 0,
  historyDefault: false,
  historyDays: 90,
  historyExclude: [],
  agentPaths: {},
  customAgents: [],
  agentsHere: [],
  planMeter: true,
  accounts: [],
  accountNames: {},
  accountNow: {},
  flash: true,
  plans: [],
  usageLogs: false,
  sidebar: true,
  sidebarWidth: 232,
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
  merged.quiet = { ...DEFAULTS.quiet, ...merged.quiet };
  // Before there were accounts, they were all of the main one.
  merged.plans = merged.plans.map((plan) => ({ ...plan, account: plan.account ?? "" }));
  setLanguage(merged.language, locale);
  useSettings.setState({ settings: merged });
  // There was a switch, "Local only", that kept the app from asking anything outside. Whoever had it on still
  // has everything it asks by itself off, and turns on what they want.
  if (stored.localOnly === true) {
    for (const key of ["checkVersions", "planMeter"] as const) useSettings.getState().set(key, false);
    void ipc.setSetting("localOnly", false);
  }
}

export function themeOf({ settings, systemDark }: Pick<Store, "settings" | "systemDark">): Theme {
  if (settings.theme === "dark") return DARK;
  if (settings.theme === "light") return LIGHT;
  return settings.themes.find((theme) => theme.id === settings.theme) ?? (systemDark ? DARK : LIGHT);
}
export const accentIn = (s: Pick<Store, "settings" | "projectAccent">) => s.projectAccent ?? s.settings.accent;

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
}

let told = "";
/** Tells the shells how the prompt looks, when that is not what they already know. */
export async function paintPrompt() {
  const state = useSettings.getState();
  const chosen = state.settings.prompt;
  const colors = promptColors(shownTheme(), accentIn(state), state.settings.highContrast, chosen);
  const prompt = { ...chosen, colors, english: lang() === "en" };
  const text = JSON.stringify(prompt);
  if (text === told) return;
  told = text;
  await ipc.promptSet(prompt).catch(() => {
    told = "";
  });
}
