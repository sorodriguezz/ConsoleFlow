import { isMac } from "./platform";

/** Every action with a name, a place in the palette and, for most, a key. */
export const ACTIONS = {
  "app.palette": "mod+k",
  "app.settings": "mod+,",
  "app.quit": "mod+q",
  "window.close": "",
  "app.about": "",
  "tab.new": "mod+t",
  "tab.newWith": "",
  "remote.connect": "",
  "tab.next": "ctrl+tab",
  "tab.previous": "ctrl+shift+tab",
  "pane.splitRight": "mod+d",
  "pane.splitDown": "mod+shift+d",
  "pane.close": "mod+w",
  "pane.maximize": "mod+shift+enter",
  "pane.next": "mod+]",
  "pane.previous": "mod+[",
  "pane.equalize": "",
  "pane.together": "mod+alt+i",
  "pane.restart": "",
  "layout.restore": "mod+shift+t",
  "layout.closed": "",
  "layout.save": "",
  "layout.open": "",
  "view.sidebar": "mod+b",
  "view.inspector": "mod+j",
  "view.focus": "mod+.",
  "view.blocks": "mod+shift+b",
  "view.folded": "mod+shift+o",
  "view.theme": "",
  "zoom.in": "mod+=",
  "zoom.out": "mod+-",
  "zoom.reset": "mod+0",
  "terminal.find": "mod+f",
  "terminal.clear": "mod+shift+k",
  "block.previous": "mod+up",
  "block.next": "mod+down",
  "block.previousFailed": "mod+shift+up",
  "block.attachError": "mod+shift+e",
  "block.filter": "",
  "reader.toggle": "mod+alt+r",
  "flow.lens": "",
  "flow.handoff": "",
  "flow.watch": "",
  "flow.timeline": "",
  "flow.replay": "",
  "flow.workspaceExport": "",
  "flow.workspaceImport": "",
  "file.openUnderCursor": "mod+shift+f",
  "file.attach": "mod+shift+a",
  "file.find": "mod+p",
  "file.search": "mod+alt+f",
  "history.search": "mod+shift+h",
  "command.saved": "mod+shift+s",
  "job.list": "",
  "secret.list": "",
  "view.files": "mod+shift+m",
  "draft.edit": "mod+e",
  "voice.toggle": "mod+shift+u",
  "agent.launch": "mod+shift+l",
  "agent.past": "",
  "agent.prompts": "mod+alt+p",
  "attention.next": "mod+shift+j",
  "attention.show": "mod+shift+i",
  "usage.show": "",
  "changes.show": "mod+shift+g",
  "changes.past": "",
  "project.open": "mod+o",
} as const;
export type Action = keyof typeof ACTIONS;

/** Off a Mac, Ctrl and a letter belong to the program in the terminal: the app's own add Shift. That
 *  leaves one key where a Mac has two, so these get another letter. Ctrl+Alt is not used: it is AltGr. */
const OTHERWISE: Partial<Record<Action, string>> = {
  "pane.splitDown": "ctrl+shift+s",
  "layout.restore": "ctrl+shift+z",
  "view.blocks": "ctrl+shift+y",
  "view.folded": "ctrl+shift+p",
  "block.attachError": "ctrl+shift+r",
  "file.openUnderCursor": "ctrl+shift+u",
  "attention.next": "ctrl+shift+x",
  "file.find": "ctrl+shift+n",
  "file.search": "alt+shift+f",
  "pane.together": "alt+shift+i",
  "reader.toggle": "alt+shift+r",
  "agent.prompts": "alt+shift+p",
  // The one of the other is the one that divides downwards.
  "command.saved": "alt+shift+s",
  // Only a Mac has it, and there the key is of another.
  "voice.toggle": "",
  // Theirs is the palette's.
  "terminal.clear": "alt+shift+k",
};

export function defaultKey(action: Action, mac = isMac()): string {
  const key = ACTIONS[action];
  if (mac || !key.startsWith("mod+")) return key;
  const rest = key.slice(4);
  return OTHERWISE[action] ?? (/^[a-z[\].]$/.test(rest) ? `ctrl+shift+${rest}` : `ctrl+${rest}`);
}

type Press = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
const NAMED: Record<string, string> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", " ": "space", Escape: "esc" };
/** What the punctuation keys are without Shift, by where they are. */
const CODES: Record<string, string> = { Equal: "=", Minus: "-", BracketLeft: "[", BracketRight: "]", Period: ".", Comma: "," };

/** A key press as it is written in the settings: `ctrl+shift+k`. Empty for a modifier alone. */
export function keyOf(e: Press): string {
  if (["Shift", "Control", "Alt", "Meta", "Dead", "Process", "Unidentified"].includes(e.key)) return "";
  let key = NAMED[e.key] ?? e.key.toLowerCase();
  // With Shift or Alt the letter that comes out is another one: what counts is the key.
  if (e.code.startsWith("Key") && (e.altKey || !/^[a-z]$/.test(key))) key = e.code.slice(3).toLowerCase();
  else if (e.code.startsWith("Digit")) key = e.code.slice(5);
  else if (e.shiftKey || e.altKey) key = CODES[e.code] ?? key;
  if (key === "+") key = "=";
  return [e.metaKey && "meta", e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift", key].filter(Boolean).join("+");
}
export const normal = (key: string, mac = isMac()) => {
  const parts = key.split("+");
  const last = key.endsWith("++") ? "+" : (parts.pop() ?? "");
  const has = new Set(parts.map((part) => (part === "mod" ? (mac ? "meta" : "ctrl") : part)));
  return [...["meta", "ctrl", "alt", "shift"].filter((part) => has.has(part)), last].join("+");
};

/** The keys that mean something inside every shell, which no action may take. */
const RESERVED = new Set(["c", "d", "r", "z", "a", "e", "k", "l", "u", "w", "v", "p", "n"].map((key) => `ctrl+${key}`).concat(["tab", "enter", "esc", "space", "up", "down", "left", "right", "backspace", "shift+tab"]));
export const isReserved = (key: string) => RESERVED.has(normal(key)) || !/(meta|ctrl|alt)\+/.test(normal(key));

export function keymap(own: Partial<Record<Action, string>>, mac = isMac()): Map<string, Action> {
  const map = new Map<string, Action>();
  // What somebody chose goes last, and so over a key that a newer version gives to something else.
  for (const action of (Object.keys(ACTIONS) as Action[]).sort((a, b) => Number(a in own) - Number(b in own))) {
    const key = own[action] ?? defaultKey(action, mac);
    if (key) map.set(normal(key, mac), action);
  }
  return map;
}

const SYMBOLS: Record<string, string> = { meta: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", up: "↑", down: "↓", left: "←", right: "→", enter: "↩", tab: "⇥", esc: "⎋", space: "␣" };
const WORDS: Record<string, string> = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", meta: "Win", up: "↑", down: "↓", left: "←", right: "→", enter: "Enter", tab: "Tab", esc: "Esc", space: "Space" };
export function showKey(key: string, mac = isMac()): string {
  if (!key) return "";
  const parts = normal(key, mac).split("+");
  return mac ? parts.map((p) => SYMBOLS[p] ?? p.toUpperCase()).join("") : parts.map((p) => WORDS[p] ?? p.toUpperCase()).join("+");
}
