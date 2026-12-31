import type { Node } from "../state/layout";
import type { Pin, Trigger, Watch } from "./flow";
import { t } from "./i18n";

/** `consoleflow.json`: how a project is worked on, to be shared with it. It has names of secrets and never a value, folders
 *  inside the project and never outside, and commands that whoever opens it reads first. */
export interface WorkspaceTerminal {
  /** Inside the project, with `/`; "." is the project. */
  folder: string;
  title: string | null;
  agent: string | null;
  command: string | null;
  secrets: string[];
}
export interface WorkspaceFile {
  name: string;
  tabs: { title: string | null; root: Node }[];
  terminals: Record<string, WorkspaceTerminal>;
  monitors: Omit<Watch, "id">[];
  pins: Omit<Pin, "id">[];
}

const MOST = { tabs: 20, terminals: 40, monitors: 32, pins: 64, depth: 12, command: 4000, text: 1024 };
const SECRET = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const NAME = /^[\p{L}\p{N}_-]{1,64}$/u;

/** What is written at the prompt: with secrets, `cf-run` asks for each one, and the terminal does not see them. */
export const commandLine = ({ command, secrets }: Pick<WorkspaceTerminal, "command" | "secrets">) =>
  command && secrets.length ? `cf-run ${secrets.map((name) => `--secret ${name}`).join(" ")} -- ${command}` : command;

/** The other way round, for a command that is already written like that. */
export function splitSecrets(line: string): { command: string; secrets: string[] } {
  const match = /^\s*cf-run((?:\s+--secret(?:=|\s+)[A-Za-z_]\w*)+)\s+--\s+(\S.*)$/s.exec(line);
  if (!match) return { command: line.trim(), secrets: [] };
  return { command: match[2].trim(), secrets: [...match[1].matchAll(/--secret(?:=|\s+)(\w+)/g)].map((one) => one[1]) };
}

type Fields = Record<string, unknown>;
const wrong = (where: string, what: string) => new Error(`${where}: ${what}`);

function fields(value: unknown, where: string, known: string[]): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw wrong(where, t("tiene que ser un objeto", "it has to be an object"));
  // What is not understood may be what matters: it is said, and not skipped.
  const strange = Object.keys(value).find((key) => !known.includes(key));
  if (strange !== undefined) throw wrong(where, t(`no se conoce «${strange}»`, `“${strange}” is not known`));
  return value as Fields;
}
function list(value: unknown, where: string, most: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw wrong(where, t("tiene que ser una lista", "it has to be a list"));
  if (value.length > most) throw wrong(where, t(`hay más de ${most}`, `there are more than ${most}`));
  return value;
}
/** One line that is seen whole: nothing in it turns the text around, hides or presses a key. */
function line(value: unknown, where: string, most = MOST.text): string {
  if (typeof value !== "string" || !value.trim()) throw wrong(where, t("falta el texto", "the text is missing"));
  if (value.length > most) throw wrong(where, t("es demasiado largo", "it is too long"));
  if (/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw wrong(where, t("tiene caracteres que no se ven", "it has characters that cannot be seen"));
  return value.trim();
}
const optional = (value: unknown, where: string) => (value === undefined || value === null ? null : line(value, where));
const yes = (value: unknown, where: string, usual: boolean) => {
  if (value === undefined) return usual;
  if (typeof value !== "boolean") throw wrong(where, t("tiene que ser true o false", "it has to be true or false"));
  return value;
};

export function insideFolder(value: string): string | null {
  const path = value.replaceAll("\\", "/");
  if (path.startsWith("/") || path.startsWith("~") || /^[A-Za-z]:/.test(path)) return null;
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  return parts.includes("..") ? null : parts.join("/") || ".";
}

export function readWorkspace(text: string): WorkspaceFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(t("No es un archivo JSON válido.", "It is not a valid JSON file."));
  }
  const file = fields(raw, "consoleflow.json", ["$schema", "version", "name", "tabs", "terminals", "monitors", "pins"]);
  if (file.version !== 1) throw wrong("version", t("esta versión de ConsoleFlow solo entiende la 1", "this version of ConsoleFlow only understands 1"));

  const entries = Object.entries(fields(file.terminals, "terminals", Object.keys((file.terminals as object) ?? {})));
  if (entries.length === 0 || entries.length > MOST.terminals) throw wrong("terminals", t(`tiene que haber entre 1 y ${MOST.terminals}`, `there have to be between 1 and ${MOST.terminals}`));
  const terminals = Object.fromEntries(entries.map(([name, value]) => {
    const where = `terminals.${name}`;
    if (!NAME.test(name) || name === "__proto__") throw wrong(where, t("ese nombre no vale", "that name is not valid"));
    const one = fields(value, where, ["folder", "title", "agent", "command", "secrets"]);
    const folder = insideFolder(one.folder === undefined ? "." : line(one.folder, `${where}.folder`));
    if (folder === null) throw wrong(`${where}.folder`, t("tiene que estar dentro del proyecto", "it has to be inside the project"));
    const secrets = list(one.secrets, `${where}.secrets`, 16).map((secret) => {
      if (typeof secret !== "string" || !SECRET.test(secret)) throw wrong(`${where}.secrets`, t("solo van nombres de secretos", "only names of secrets go there"));
      return secret;
    });
    const command = one.command === undefined || one.command === null ? null : line(one.command, `${where}.command`, MOST.command);
    const agent = optional(one.agent, `${where}.agent`);
    if (agent && command) throw wrong(where, t("un agente no lleva comando", "an agent takes no command"));
    if (!command && secrets.length) throw wrong(where, t("hay secretos sin comando", "there are secrets without a command"));
    return [name, { folder, title: optional(one.title, `${where}.title`), agent, command, secrets: [...new Set(secrets)] }];
  }));

  const used = new Set<string>();
  const node = (value: unknown, where: string, depth: number): Node => {
    if (depth > MOST.depth) throw wrong(where, t("hay demasiadas divisiones", "there are too many splits"));
    const one = fields(value, where, ["terminal", "split", "ratio", "first", "second"]);
    if (one.terminal !== undefined) {
      const name = line(one.terminal, `${where}.terminal`);
      if (!Object.hasOwn(terminals, name)) throw wrong(where, t(`no hay ninguna terminal «${name}»`, `there is no terminal “${name}”`));
      if (used.has(name)) throw wrong(where, t(`«${name}» está dos veces`, `“${name}” is there twice`));
      used.add(name);
      return { type: "pane", pane: name };
    }
    if (one.split !== "row" && one.split !== "column") throw wrong(`${where}.split`, "row | column");
    const ratio = one.ratio ?? 0.5;
    if (typeof ratio !== "number" || !(ratio >= 0.1 && ratio <= 0.9)) throw wrong(`${where}.ratio`, "0.1 – 0.9");
    return { type: "split", id: where, dir: one.split, ratio, a: node(one.first, `${where}.first`, depth + 1), b: node(one.second, `${where}.second`, depth + 1) };
  };
  const tabs = list(file.tabs, "tabs", MOST.tabs).map((value, at) => {
    const one = fields(value, `tabs[${at}]`, ["title", "layout"]);
    return { title: optional(one.title, `tabs[${at}].title`), root: node(one.layout, `tabs[${at}].layout`, 0) };
  });
  const lost = Object.keys(terminals).find((name) => !used.has(name));
  // A command nobody would see where it goes.
  if (lost !== undefined) throw wrong(`terminals.${lost}`, t("no está en ninguna pestaña", "it is in no tab"));

  const monitors = list(file.monitors, "monitors", MOST.monitors).map((value, at) => {
    const where = `monitors[${at}]`;
    const one = fields(value, where, ["name", "trigger", "match", "notify", "pin"]);
    if (!["text", "regex", "exit", "http"].includes(String(one.trigger))) throw wrong(`${where}.trigger`, "text | regex | exit | http");
    return { name: line(one.name, `${where}.name`), trigger: one.trigger as Trigger, match: line(one.match, `${where}.match`), notify: yes(one.notify, `${where}.notify`, true), pin: yes(one.pin, `${where}.pin`, false) };
  });
  const pins = list(file.pins, "pins", MOST.pins).map((value, at) => {
    const one = fields(value, `pins[${at}]`, ["name", "value"]);
    return { name: line(one.name, `pins[${at}].name`), value: line(one.value, `pins[${at}].value`) };
  });
  return { name: optional(file.name, "name") ?? "", tabs, terminals, monitors, pins };
}

export function writeWorkspace(file: WorkspaceFile): string {
  const node = (one: Node): unknown => (one.type === "pane" ? { terminal: one.pane } : { split: one.dir, ratio: Math.round(one.ratio * 1000) / 1000, first: node(one.a), second: node(one.b) });
  const terminals = Object.fromEntries(Object.entries(file.terminals).map(([name, one]) => [name, {
    folder: one.folder,
    ...(one.title && { title: one.title }),
    ...(one.agent && { agent: one.agent }),
    ...(one.command && { command: one.command }),
    ...(one.command && one.secrets.length > 0 && { secrets: one.secrets }),
  }]));
  return `${JSON.stringify({
    version: 1,
    ...(file.name && { name: file.name }),
    tabs: file.tabs.map((tab) => ({ ...(tab.title && { title: tab.title }), layout: node(tab.root) })),
    terminals,
    ...(file.monitors.length > 0 && { monitors: file.monitors }),
    ...(file.pins.length > 0 && { pins: file.pins }),
  }, null, 2)}\n`;
}
