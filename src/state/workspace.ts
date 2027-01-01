import { create } from "zustand";
import type { AgentStatus, Attachment, Changed, Cli, GitInfo, Profile, Project, ProjectPrefs, Secret, Snippet } from "../lib/contracts";
import type { HandoffSource } from "../lib/flow";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName, platform, samePath, within } from "../lib/platform";
import { isCompact } from "../lib/room";
import { agentIn } from "../lib/usage";
import { addressOf, OURS, readArgs, type Remote, sshArgs, wrongWith } from "../lib/remote";
import type { Job } from "../lib/schedule";
import type { WorkspaceFile } from "../lib/workspaceFile";
import type { SessionSays } from "../term/osc";
import { type Block, closeTerm, type Held, terms, termOf, type Typed } from "../term/term";
import { equalize, focusAfter, keepEven, type Node, panesOf, parseNode, remove, resize, split, type Tab } from "./layout";
import { flushSettings, settings, useSettings } from "./settings";
import { accountOf, accountsNow } from "./whose";

export interface Pane {
  id: string;
  profile: Pick<Profile, "name" | "program" | "args" | "env">;
  cwd: string;
  projectId: string;
  agent: string | null;
  title: string | null;
  /** The one its agent had, to go on with it another day: its name, or `LAST` for the ones that do not say it. */
  conversation?: string;
  /** The agent somebody typed in its shell and did not leave, and its conversation when it is known. */
  typed?: { agent: string; conversation?: string };
  /** The other computer it is connected to: its saved connection, if it has one, and its address. `cwd` and the project
   *  are then the ones it was opened from, where the next terminal opens. */
  remote?: { id: string | null; at: string; /** It takes files there or brings them, and ends. */ copy?: boolean; /** The terminal whose connection it goes through. */ via?: string; /** What runs there stays there, and in which session. */ persist?: boolean; session?: string };
  /** The account of each agent there, when it is not the main one. It does not change while the terminal is open. */
  accounts?: Record<string, string>;
  /** What is scheduled that it belongs to. It needs no tab: it is behind until somebody wants to see it. */
  job?: string;
  /** What an agent was started with. Not kept: a restored agent starts empty. */
  task?: string;
}
export type InspectorTab = "files" | "changes";
export type Dialog =
  | { type: "palette"; query?: string }
  | { type: "settings"; section?: string }
  | { type: "history" }
  | { type: "lens"; pane: string; block: string; command: string; output: string; truncated: boolean }
  | { type: "handoff"; pane: string | null; source?: HandoffSource }
  | { type: "watch"; pane: string; selection?: string }
  /** What happened in a project, to look at it. */
  | { type: "timeline"; project: string }
  /** The project as a file, to take it out, or one to look at before opening it. */
  /** What is done step by step: one of them, or one to write down. */
  | { type: "recipes"; project: string; id?: string; draft?: string[] }
  | { type: "workspaceOut"; project: string }
  | { type: "workspaceIn"; project: string; file: WorkspaceFile }
  /** A file to look at, and not to edit. */
  | { type: "view"; file: Attachment; line: number | null }
  /** Where a name is used, to go to one of them. */
  | { type: "uses"; name: string; places: { id: string; path: string; line: number; text: string; go: () => void }[] }
  | { type: "agent"; root?: string; task?: string }
  | { type: "account"; agent: string }
  | { type: "about" }
  /** What dictation needs before it can listen. `trying`: from the settings, where it goes back to. */
  | { type: "voice"; trying: boolean }
  | { type: "usage" }
  | { type: "layouts" }
  | { type: "shells" }
  | { type: "remotes" }
  /** The commands somebody keeps, one to write down, and one whose holes are filled. */
  | { type: "commands" }
  | { type: "command"; snippet: Partial<Snippet> }
  | { type: "fill"; pane: string; snippet: Snippet }
  /** The same with the prompts, which are for an agent. */
  | { type: "prompts" }
  | { type: "prompt"; snippet: Partial<Snippet> }
  | { type: "fillPrompt"; snippet: Snippet }
  /** What is used by its name, and one to write down or to change. */
  | { type: "secrets" }
  | { type: "secret"; secret: Partial<Secret> }
  /** What runs by itself, and one of them to write down or to change. */
  | { type: "jobs" }
  | { type: "job"; job: Partial<Job> }
  /** The terminals that were closed, to open one again. */
  | { type: "closed" }
  /** One to write down: with its `id`, the one that is being changed. And the session it was made for. */
  | { type: "remote"; remote: Partial<Remote>; pane?: string }
  /** The conversations the agents had, first the ones of that project or of the one in front. */
  | { type: "talks"; project?: string }
  /** The sessions that there are on the server of that terminal. */
  | { type: "sessions"; pane: string }
  | { type: "confirm"; title: string; body: string; action: string; danger?: boolean; detail?: string; /** A third way out, neither going on nor back. */ other?: string; onOther?: () => void; done: (yes: boolean) => void }
  | { type: "ask"; title: string; label: string; value: string; action: string; done: (value: string | null) => void };
export interface Toast {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
  /** Something was copied, and how much: short, with its own mark, and nothing to press. */
  copied?: { note: string };
}
/** A tab that was closed, or a pane of one. */
export interface Closed {
  tab: Tab;
  panes: Pane[];
  name: string;
  at: number;
  /** Nothing was done in it. */
  blank?: boolean;
  /** Of a pane: the tab it was in, and how that was. Only while the app is open. */
  from?: { tab: string; root: Node };
}

interface Store {
  ready: boolean;
  shells: Profile[];
  projects: Project[];
  layouts: [string, string, unknown][];
  tabs: Tab[];
  active: string;
  panes: Record<string, Pane>;
  closed: Closed[];
  focusMode: boolean;
  inspectorTab: InspectorTab;
  /** What is waiting, under the bell. */
  noticesOpen: boolean;
  /** The list of the terminals that are not in sight. */
  awayOpen: boolean;
  /** What is looked for in the files: their names, or what is written in them. */
  looksFor: "names" | "text";
  dialog: Dialog | null;
  toasts: Toast[];
  clis: Cli[] | null;
  statuses: Record<string, AgentStatus>;
  /** The agents that say nothing by themselves, as their terminal shows them: at work since then, or not. */
  observed: Record<string, number | null>;
  /** What each session wrote in its turns, the newest first. Only while the app is open. */
  turns: Record<string, AgentStatus[]>;
  git: Record<string, { info: GitInfo; files: Changed[] } | null>;
  /** Of the connections: the folder of the server that is being looked at. */
  far: Record<string, Far>;
  /** What each session listens on. */
  ports: Record<string, number[]>;
  finding: string | null;
  /** The output that is being looked at by lines: the one of a block, or all there is. */
  filtering: { pane: string; block: string | null } | null;
  folded: string | null;
  windowFocused: boolean;
}

/** The folder of a server that is in the panel. */
export interface Far {
  /** `ssh://name/path`; empty until the server says it. */
  root: string;
  home: string;
  /** Where the terminal is, or the folder that was chosen. */
  at: string;
  /** It goes where the terminal goes. */
  followed: boolean;
  chosen: string | null;
  /** Why it cannot be looked at. It is not asked again until somebody says so. */
  problem: string | null;
}

export const useWorkspace = create<Store>(() => ({
  ready: false,
  shells: [],
  projects: [],
  layouts: [],
  tabs: [],
  active: "",
  panes: {},
  closed: [],
  focusMode: false,
  inspectorTab: "files",
  noticesOpen: false,
  awayOpen: false,
  looksFor: "names",
  dialog: null,
  toasts: [],
  clis: null,
  statuses: {},
  observed: {},
  turns: {},
  git: {},
  far: {},
  ports: {},
  finding: null,
  filtering: null,
  folded: null,
  windowFocused: true,
}));
const get = useWorkspace.getState;
const set = useWorkspace.setState;

export const activeTab = (s = get()): Tab | undefined => s.tabs.find((tab) => tab.id === s.active);
export const activePane = (s = get()): Pane | undefined => s.panes[activeTab(s)?.focused ?? ""];
export const projectOf = (id: string | undefined, s = get()) => s.projects.find((project) => project.id === id);
export const activeProject = (s = get()) => projectOf(activePane(s)?.projectId, s);
/** The folder whose files are in the panel and in the editor: of the project in front, or of the server it is connected
 *  to. Empty while the server has not said it. */
export const rootInFront = (s = get()): string => {
  const pane = activePane(s);
  return pane?.remote ? (s.far[pane.remote.via ?? pane.id]?.root ?? "") : (projectOf(pane?.projectId, s)?.path ?? "");
};
/** Where the terminal in front is, inside that folder. In a repository all of it is shown, and `at` is only pointed out;
 *  anywhere else only the folder it is in is shown, `dir`. */
export function placeInFront(s = get()): { dir: string; at: string } {
  const pane = activePane(s);
  const root = projectOf(pane?.projectId, s)?.path;
  const inside = pane && !pane.remote && root ? (within(root, pane.cwd) ?? "") : "";
  if (!pane || /(^|\/)\.git(\/|$)/.test(inside)) return { dir: "", at: "" };
  // `null` is that there is no repository; until Git answers, nothing is known and nothing is moved.
  return s.git[pane.id] === null ? { dir: inside, at: "" } : { dir: "", at: inside };
}
/** That folder, whole: where something new begins. */
export function folderInFront(): string {
  const [root, { dir }] = [rootOf(activeProject()), placeInFront()];
  return !dir ? root : root.includes("\\") ? `${root}\\${dir.replaceAll("/", "\\")}` : `${root.replace(/\/$/, "")}/${dir}`;
}
/** The folder an agent or a search works on: the repository, or the project itself. */
export const rootOf = (project: Project | undefined) => project?.path ?? platform.home;
export const visiblePanes = (s = get()): string[] => {
  const tab = activeTab(s);
  return !tab ? [] : tab.maximized ? [tab.focused] : panesOf(tab.root);
};

export const openDialog = (dialog: Dialog | null) => set({ dialog });
export function toast(text: string, action?: Toast["action"], ms = action ? 9000 : 5000) {
  const id = crypto.randomUUID();
  set((s) => ({ toasts: [...s.toasts.filter((one) => one.text !== text), { id, text, action }].slice(-3) }));
  setTimeout(() => dismissToast(id), ms);
}
/** The same wherever it comes from. Said often, so it is small and does not stay for long. */
export function copied(text = "") {
  const id = crypto.randomUUID();
  const [count, lines] = [[...text].length, text.trimEnd().split("\n").length];
  const note = !text ? "" : lines > 1 ? t(`${lines} líneas`, `${lines} lines`) : count === 1 ? t("1 carácter", "1 character") : t(`${count} caracteres`, `${count} characters`);
  set((s) => ({ toasts: [...s.toasts.filter((one) => !one.copied), { id, text: t("Copiado", "Copied"), copied: { note } }].slice(-3) }));
  setTimeout(() => dismissToast(id), 1600);
}
export const dismissToast = (id: string) => set((s) => ({ toasts: s.toasts.filter((one) => one.id !== id) }));
export const confirm = (ask: Omit<Extract<Dialog, { type: "confirm" }>, "type" | "done">) =>
  new Promise<boolean>((done) => openDialog({ type: "confirm", ...ask, done }));
/** The same with a third answer: `yes`, the other one, or null when it is left as it was. */
export const choose = (ask: { title: string; body: string; action: string; other: string }) =>
  new Promise<"yes" | "other" | null>((done) => openDialog({ type: "confirm", ...ask, onOther: () => done("other"), done: (yes) => done(yes ? "yes" : null) }));
export const askText = (ask: Omit<Extract<Dialog, { type: "ask" }>, "type" | "done">) =>
  new Promise<string | null>((done) => openDialog({ type: "ask", ...ask, done }));

// --- Projects -------------------------------------------------------------------------------------

async function learnProject(path: string): Promise<Project> {
  const project = await ipc.projectFor(path);
  set((s) => ({ projects: [project, ...s.projects.filter((one) => one.id !== project.id)] }));
  return project;
}
export function setPrefs(id: string, prefs: Partial<ProjectPrefs>, name?: string) {
  const project = projectOf(id);
  if (!project) return;
  const next = { ...project, name: name ?? project.name, prefs: { ...project.prefs, ...prefs } };
  set((s) => ({ projects: s.projects.map((one) => (one.id === id ? next : one)) }));
  void ipc.updateProject(id, next.name, next.prefs);
  followAccent();
}
export async function forgetProject(id: string) {
  await ipc.forgetProject(id);
  set((s) => ({ projects: s.projects.filter((one) => one.id !== id), closed: s.closed.filter((one) => one.panes.every((pane) => pane.projectId !== id)) }));
  const { prompts, projectFlows } = settings();
  if (projectFlows[id]) {
    const { [id]: _removed, ...remaining } = projectFlows;
    useSettings.getState().set("projectFlows", remaining);
  }
  if (prompts.some((one) => one.projectId === id)) useSettings.getState().set("prompts", prompts.filter((one) => one.projectId !== id));
  settle();
  void listeners.keeping();
}
function followAccent() {
  const projectAccent = activeProject()?.prefs.accent ?? null;
  if (useSettings.getState().projectAccent !== projectAccent) useSettings.setState({ projectAccent });
}

// --- Panes ----------------------------------------------------------------------------------------

export function profiles(): Profile[] {
  const { shells } = get();
  return [...shells, ...settings().profiles];
}
export function defaultProfile(): Profile {
  const all = profiles();
  return all.find((one) => one.id === settings().shell) ?? all[0];
}

interface Opening {
  cwd?: string;
  profile?: Pick<Profile, "name" | "program" | "args" | "env"> & { cwd?: string };
  agent?: string | null;
  task?: string;
  title?: string | null;
  remote?: Pane["remote"];
  accounts?: Record<string, string>;
  /** One that its agent had before, to go on with it. */
  conversation?: string;
}
async function newPane({ cwd, profile, agent = null, task, title = null, remote, accounts = accountsNow(), conversation }: Opening): Promise<Pane> {
  const chosen = profile ?? defaultProfile();
  const from = activePane();
  const where = cwd ?? (chosen.cwd || (from && terms.get(from.id)?.snapshot().cwd) || from?.cwd || platform.home);
  const project = await learnProject(where);
  const { name, program, args, env } = chosen;
  return { id: crypto.randomUUID(), profile: { name, program, args, env }, cwd: where, projectId: project.id, agent, title, task, remote, accounts: remote ? undefined : accounts, conversation };
}
export async function openTab(opening: Opening = {}): Promise<string> {
  const pane = await newPane(opening);
  const tab: Tab = { id: crypto.randomUUID(), title: null, root: { type: "pane", pane: pane.id }, focused: pane.id, maximized: false };
  set((s) => {
    const at = s.tabs.findIndex((one) => one.id === s.active) + 1;
    return { panes: { ...s.panes, [pane.id]: pane }, tabs: [...s.tabs.slice(0, at), tab, ...s.tabs.slice(at)], active: tab.id };
  });
  launch(pane, true, opening.conversation !== undefined);
  listeners.shown();
  settle();
  return pane.id;
}
export async function splitPane(dir: "row" | "column", opening: Opening = {}, target?: string): Promise<string> {
  // What it goes beside may be in a tab that is not the one in front.
  const tab = (target && get().tabs.find((one) => panesOf(one.root).includes(target))) || activeTab();
  if (!tab) return openTab(opening);
  const beside = target && panesOf(tab.root).includes(target) ? target : tab.focused;
  const pane = await newPane(opening);
  set((s) => ({
    active: tab.id,
    panes: { ...s.panes, [pane.id]: pane },
    tabs: s.tabs.map((one) =>
      one.id === tab.id ? { ...one, root: keepEven(one.root, split(one.root, beside, pane.id, dir, crypto.randomUUID())), focused: pane.id, maximized: false } : one,
    ),
  }));
  launch(pane, true, opening.conversation !== undefined);
  listeners.shown();
  settle();
  return pane.id;
}

/** What an agent takes as its first message, for the ones known to take it. */
const TASK: Record<string, (task: string) => string[]> = {
  claude: (task) => ["--", task],
  codex: (task) => ["--", task],
  opencode: (task) => ["--prompt", task],
  // Together: what starts with a dash would be another option.
  agy: (task) => [`--prompt-interactive=${task}`],
};
export const takesTask = (agent: string) => agent in TASK;

export const LAST = "last";
/** How each one goes on with a conversation. Claude Code says which one it had; of the others only the last
 *  one can be asked for, unless it was chosen from the ones before (`Talks.tsx`). */
const RESUME: Record<string, (pane: Pane) => string[]> = {
  claude: ({ conversation }) => ["--resume", conversation as string],
  // With two in the same folder, the last one is of only one of them: it asks which.
  codex: (pane) => (pane.conversation !== LAST ? ["resume", pane.conversation as string] : Object.values(get().panes).filter((one) => one.agent === "codex" && one.cwd === pane.cwd && accountOf(one, "codex") === accountOf(pane, "codex")).length > 1 ? ["resume"] : ["resume", "--last"]),
  opencode: () => ["--continue"],
  agy: ({ conversation }) => (conversation === LAST ? ["--continue"] : ["--conversation", conversation as string]),
  gemini: () => ["--resume", "latest"],
};
export const canResume = (pane: Pane) => pane.agent !== null && pane.agent in RESUME && !!pane.conversation;
/** What was typed there is what there is to go on with, until something else is. It is noted as it happens: a power cut does not
 *  wait for anybody to save. */
function setTyped(id: string, typed: Pane["typed"]) {
  const was = get().panes[id]?.typed;
  if (!get().panes[id] || (was?.agent === typed?.agent && was?.conversation === typed?.conversation)) return;
  set((s) => ({ panes: { ...s.panes, [id]: { ...s.panes[id], typed } } }));
  settle();
}
function typedNow(pane: Pane, command: string) {
  const agent = agentIn(command);
  if (pane.agent || pane.remote || pane.job) return;
  if (!agent || !(agent in RESUME)) return setTyped(pane.id, undefined);
  const before = pane.typed?.conversation;
  const said = command.match(/\s(?:--resume|--conversation|-r|resume)[ =]([\da-f]{8}-[\da-f-]{27})(?=\s|$)/)?.[1];
  setTyped(pane.id, { agent, conversation: said ?? (before && command.split(/[\s=]/).includes(before) ? before : undefined) });
}
/** Left by whoever was there, there is nothing to go on with. Cut short by a signal, or by a failure of its own, there is. */
export const wasCut = (exit: number | null, known: boolean) => exit !== null && exit !== 0 && exit !== 130 && (exit > 128 || known);
/** Its name, found in the record of its agent. The hooks of Claude Code already say the ones that the app starts. */
export function noteTalk(id: string, conversation: string) {
  const pane = get().panes[id];
  if (pane?.typed) setTyped(id, { ...pane.typed, conversation });
  else if (pane?.agent === "codex" || pane?.agent === "agy") noteConversation(id, conversation);
}
/** What goes on with it, to be typed in its shell. When which one it was is not known, those that can ask do. */
export function goingOn(pane: Pane): string | null {
  const { agent, conversation } = pane.typed ?? {};
  if (!agent || !(agent in RESUME) || pane.agent) return null;
  const known = typeof conversation === "string" && /^\w[\w.-]*$/.test(conversation) ? conversation : null;
  if (!known && agent === "claude") return "claude --resume";
  if (!known && agent === "codex") return "codex resume";
  return [agent, ...RESUME[agent]({ ...pane, agent, conversation: known ?? LAST })].join(" ");
}
export const forgetTyped = (id: string) => setTyped(id, undefined);
export function noteConversation(id: string, conversation: string | undefined) {
  if (!get().panes[id] || get().panes[id].conversation === conversation) return;
  set((s) => ({ panes: { ...s.panes, [id]: { ...s.panes[id], conversation } } }));
  settle();
}

/** Agents running in terminals. */
export const busyAgents = (s = get()) => Object.values(s.panes).filter((pane) => pane.agent && ["starting", "running"].includes(terms.get(pane.id)?.snapshot().phase ?? ""));

/** The session of a terminal on its server: always the same one, to be found again. */
const ownSession = (id: string) => `${OURS}${id.slice(0, 8)}`;
export const isKept = (id: string) => {
  const view = terms.get(id)?.snapshot();
  return view?.phase === "running" && view.kept;
};
/** With what a connection is opened: as it is written down, and into its session if it has one. */
function connecting(pane: Pane): string[] {
  const plain = pane.remote?.persist ? readArgs(pane.profile.args) : null;
  if (!plain || !pane.remote) return pane.profile.args;
  const session = pane.remote.session ?? ownSession(pane.id);
  if (!pane.remote.session) {
    set((s) => (s.panes[pane.id]?.remote ? { panes: { ...s.panes, [pane.id]: { ...s.panes[pane.id], remote: { ...(s.panes[pane.id].remote as NonNullable<Pane["remote"]>), session } } } } : {}));
    settle();
  }
  return sshArgs(plain, session);
}

export function launch(pane: Pane, fresh = true, resume = false) {
  const term = termOf(pane.id);
  wire(pane.id);
  // What the one before was doing ended with it, also when it had no time to say so.
  if (pane.agent && get().statuses[pane.id]) set((s) => ({ statuses: Object.fromEntries(Object.entries(s.statuses).filter(([id]) => id !== pane.id)) }));
  const again = resume && canResume(pane);
  const task = again ? RESUME[pane.agent as string](pane) : pane.agent && pane.task ? (TASK[pane.agent]?.(pane.task) ?? []) : [];
  // Claude Code will say its name with the first message; the others have one from now on.
  if (pane.agent && !again) noteConversation(pane.id, pane.agent in RESUME && pane.agent !== "claude" ? LAST : undefined);
  const { program, env } = pane.profile;
  const args = connecting(pane);
  // One that was taken away since is not looked for.
  const accounts = Object.fromEntries(Object.keys(pane.accounts ?? {}).map((agent) => [agent, accountOf(pane, agent)]).filter(([, id]) => id));
  void refreshGit(pane.id, pane.cwd);
  return term.start({ accounts, program, args: [...args, ...task], env, cwd: pane.cwd, projectId: pane.projectId, agent: pane.agent, remote: pane.remote !== undefined, via: pane.remote?.via }, fresh);
}

/** What the terminal tells, taken to where it matters. Set once by the parts that listen. */
export const listeners = {
  command: (_pane: Pane, _block: Block) => {},
  finished: (_pane: Pane, _block: Block) => {},
  notification: (_pane: Pane, _text: string) => {},
  bell: (_pane: Pane) => {},
  exit: (_pane: Pane) => {},
  /** What is scheduled has to run again, because somebody asked its terminal to. */
  again: (_job: string) => {},
  key: (_event: KeyboardEvent): boolean => false,
  /** What is written at its prompt, or null when it has none now. */
  typed: (_pane: Pane, _typed: Typed | null) => {},
  /** A key at the prompt, before the shell gets it: true when it was for what is offered there. */
  offered: (_pane: Pane, _event: KeyboardEvent): boolean => false,
  files: (_pane: Pane, _files: File[]) => {},
  /** What was typed in it, as its program gets it. */
  input: (_pane: Pane, _data: string) => {},
  closed: (_id: string) => {},
  /** They are about to go, and still show what they showed. */
  parting: (_ids: string[]) => {},
  /** What those showed when they were closed. */
  showed: async (_ids: string[]): Promise<Map<string, [string, number]>> => new Map(),
  /** Somebody went to a terminal: it has to be in sight. */
  shown: () => {},
  open: (_pane: Pane, _text: string) => {},
  picture: (_pane: Pane, _number: string, _which: () => number | null): Attachment | null => null,
  held: (_pane: Pane, _event: PointerEvent, _what: Held) => {},
  peek: (_file: Attachment | null, _x?: number, _y?: number) => {},
  view: (_file: Attachment) => {},
  /** Those are about to end: the conversations that are not known yet have to be asked for now. */
  naming: async (_ids: string[]): Promise<void> => {},
  /** What a connection says of the session it is in. */
  session: (_pane: Pane, _says: SessionSays) => {},
  /** The session of that connection has to end, with what runs in it: false when it could not. */
  ending: async (_pane: Pane): Promise<boolean> => false,
  /** Something may have changed on the server of that connection. */
  look: async (_pane: Pane): Promise<void> => {},
  /** These terminals are about to be closed: false when what is not saved made somebody stay. */
  closing: async (_ids: string[]): Promise<boolean> => true,
  /** Something was printed in it. */
  printed: (_pane: Pane) => {},
  /** What the terminals show has to be on disk now. */
  keeping: async (): Promise<void> => {},
  /** False when what is not saved made somebody stay. */
  leaving: async (): Promise<boolean> => true,
};
function wire(id: string) {
  const pane = () => get().panes[id];
  const when = <A extends unknown[]>(run: (pane: Pane, ...args: A) => void) => (...args: A) => {
    const one = pane();
    if (one) run(one, ...args);
  };
  termOf(id).on({
    cwd: (path) => void moved(id, path),
    command: when((one, block: Block) => {
      // `cd project && claude`: it is there, and it will not be back at its prompt to say so for a long time.
      if (!one.remote) setTimeout(() => void findFolders([id]), 1200);
      typedNow(one, block.command);
      listeners.command(one, block);
    }),
    finished: when((one, block: Block) => {
      void refreshGit(one.id);
      if (agentIn(block.command) && !wasCut(block.exit, !!one.typed?.conversation)) forgetTyped(id);
      listeners.finished(one, block);
    }),
    notification: when((one, text: string) => listeners.notification(one, text)),
    bell: when((one) => listeners.bell(one)),
    session: when((one, says: SessionSays) => listeners.session(one, says)),
    printed: when((one) => listeners.printed(one)),
    working: (since) =>
      set((s) => {
        const { [id]: _was, ...observed } = s.observed;
        return { observed: since === undefined ? observed : { ...observed, [id]: since } };
      }),
    exit: when((one) => {
      // It ended because it was asked to begin again: that is no news.
      if (restarting.has(id)) return;
      listeners.exit(one);
      // `exit` at the prompt is the way to close it; what failed or was an agent stays to be read.
      const { exit } = termOf(id).snapshot();
      if (one.agent || one.job || exit?.exitCode !== 0 || exit.signal) return;
      if (one.remote?.copy) toast(t(`Listo: ${one.profile.name}.`, `Done: ${one.profile.name}.`));
      void closePane(id, true);
    }),
    key: (event) => listeners.key(event),
    typed: when((one, typed: Typed | null) => listeners.typed(one, typed)),
    offered: (event) => {
      const one = pane();
      return one !== undefined && listeners.offered(one, event);
    },
    files: when((one, files: File[]) => listeners.files(one, files)),
    input: when((one, data: string) => listeners.input(one, data)),
    open: when((one, text: string) => listeners.open(one, text)),
    picture: (number, which) => {
      const one = pane();
      return one ? listeners.picture(one, number, which) : null;
    },
    peek: (file, x, y) => listeners.peek(file, x, y),
    view: (file) => listeners.view(file),
    held: when((one, event: PointerEvent, what: Held) => listeners.held(one, event, what)),
    clip: async (text) => {
      const done = await navigator.clipboard.writeText(text).then(() => true, () => ipc.clipboardWrite(text));
      if (done) copied(text);
    },
    copied: (text) => (text !== null ? copied(text) : toast(t("No se pudo copiar.", "It could not be copied."))),
    confirmPaste: (text) =>
      confirm({
        title: t("¿Pegar varias líneas?", "Paste several lines?"),
        body: t("Este programa ejecuta cada línea en cuanto la recibe.", "This program runs each line as soon as it gets it."),
        detail: text.slice(0, 2000),
        action: t("Pegar y ejecutar", "Paste and run"),
      }),
  });
}

/** The project of a folder that is in no repository: the closest one that is known and has it, or else itself. */
async function folderFor(path: string): Promise<string | null> {
  if (/[\\/]\.git([\\/]|$)/.test(path)) return null;
  const has = (one: Project) => (samePath(one.path, path) ? "" : within(one.path, path));
  const [closest] = get().projects.filter((one) => has(one) !== null).sort((a, b) => b.path.length - a.path.length);
  if (!closest) return path;
  // Through a link it may be somewhere else, and from the project it could not be read.
  return ipc.listFolder(closest.path, has(closest) as string).then(() => closest.path, (error) => (errorText(error) === "OUTSIDE" ? path : closest.path));
}
async function moved(id: string, path: string) {
  const change = (next: Partial<Pane>) => set((s) => (s.panes[id] ? { panes: { ...s.panes, [id]: { ...s.panes[id], ...next } } } : {}));
  // The folder is saved now: Git may take long to answer, and the program may not last that long.
  change({ cwd: path });
  settle();
  const root = (await refreshGit(id, path))?.info.root ?? (await folderFor(path));
  const pane = get().panes[id];
  if (!root || !pane || pane.cwd !== path || projectOf(pane.projectId)?.path === root) return;
  const { id: projectId } = await learnProject(root);
  if (get().panes[id]?.cwd !== path) return;
  change({ projectId });
  settle();
}
/** Where the shells that are busy really are. At their prompt they say it themselves. */
export async function findFolders(ids = Object.keys(get().panes)) {
  const known = ids.flatMap((id) => {
    const view = terms.get(id)?.snapshot();
    const pane = get().panes[id];
    return pane && !pane.remote && !pane.agent && view?.phase === "running" && view.busy ? [[id, view.cwd || pane.cwd]] : [];
  });
  if (known.length === 0) return;
  const found = await ipc.termFolders(Object.fromEntries(known)).catch(() => ({}));
  for (const [id, path] of Object.entries(found)) if (terms.get(id)?.snapshot().busy) terms.get(id)?.wentTo(path);
}
const asking = new Map<string, number>();
/** The end of `cd` asks about the folder that was left while the new one is being asked about: only the last question counts. */
export const refreshAllGit = () => {
  for (const id of Object.keys(get().panes)) void refreshGit(id);
};
export async function refreshGit(id: string, path = terms.get(id)?.snapshot().cwd || get().panes[id]?.cwd) {
  const pane = get().panes[id];
  if (pane?.remote) return (await listeners.look(pane), get().git[id] ?? null);
  if (!path) return null;
  const turn = (asking.get(id) ?? 0) + 1;
  asking.set(id, turn);
  const found = await ipc.gitStatus(path).catch(() => null);
  const next = found ? { info: found[0], files: found[1] } : null;
  if (asking.get(id) === turn && get().panes[id] && JSON.stringify(get().git[id]) !== JSON.stringify(next)) set((s) => ({ git: { ...s.git, [id]: next } }));
  return next;
}

/** Since when an agent is at work. The ones that say it themselves know better than their terminal. */
export const workingSince = (s: Pick<Store, "statuses" | "observed">, id: string): number | null => {
  const status = s.statuses[id];
  return status ? (status.state === "working" ? status.since : null) : (s.observed[id] ?? null);
};

/** What closing this would stop, in words; nothing when it is only a shell at its prompt. */
async function atWork(ids: string[]): Promise<string[]> {
  const names = await Promise.all(
    ids.map(async (id) => {
      const term = terms.get(id);
      const phase = term?.snapshot().phase;
      if (!term || (phase !== "running" && phase !== "starting")) return null;
      const pane = get().panes[id];
      // One that already did its part is only waiting, and its conversation can be gone on with.
      if (pane?.job && pane.agent && workingSince(get(), id) === null && get().statuses[id]?.state !== "waiting") return null;
      if (pane?.job) return pane.title;
      if (pane?.agent) return pane.profile.name;
      // Nothing stops: it is there on coming back.
      if (isKept(id)) return null;
      // What runs there is not known here, and it may end with the connection.
      if (pane?.remote?.copy) return pane.profile.name;
      if (pane?.remote) return t(`la conexión con ${pane.title ?? pane.profile.name}`, `the connection to ${pane.title ?? pane.profile.name}`);
      const front = await ipc.termForeground(id).catch(() => null);
      return front && !front.isShell ? front.name : null;
    }),
  );
  return names.filter((name): name is string => name !== null);
}

const CUTS = () => t("Lo que esté corriendo en ese servidor puede detenerse.", "What is running on that server may stop.");

export async function closePane(id: string, ended = false) {
  const tab = get().tabs.find((one) => panesOf(one.root).includes(id));
  if (!tab) return;
  if (get().panes[id]?.job) return putAway(id);
  if (!ended) {
    const pane = get().panes[id];
    if (isKept(id)) {
      const said = await choose({
        title: t(`¿Cerrar la conexión con ${pane.title ?? pane.profile.name}?`, `Close the connection to ${pane.title ?? pane.profile.name}?`),
        body: t("Lo que esté corriendo sigue en el servidor. Para volver, conecta otra vez y elige «Sesiones del servidor…».", "What is running goes on, on the server. To come back, connect again and choose “Sessions on the server…”."),
        action: t("Cerrar la conexión", "Close the connection"),
        other: t("Detenerlo todo", "Stop it all"),
      });
      if (!said || (said === "other" && !(await listeners.ending(pane)))) return;
      // On its way out it may have closed by itself.
      if (!get().panes[id]) return;
    }
    const running = await atWork([id]);
    if (running.length > 0) {
      const yes = await confirm(
        get().panes[id]?.remote && !get().panes[id].remote?.copy
          ? { title: t(`¿Cerrar ${running[0]}?`, `Close ${running[0]}?`), body: CUTS(), action: t("Cerrar la conexión", "Close the connection"), danger: true }
          : {
              title: t(`¿Cerrar y detener ${running[0]}?`, `Close and stop ${running[0]}?`),
              body: t("Se detendrá junto con todo lo que haya iniciado.", "It will stop, along with everything it started."),
              action: t("Cerrar y detener", "Close and stop"),
              danger: true,
            },
      );
      if (!yes) return;
    }
    if (!(await listeners.closing([id]))) return;
    await listeners.naming([id]);
    // On its way out it may have closed by itself.
    if (!get().panes[id]) return;
  }
  const rest = remove(tab.root, id);
  if (!rest) return finishTab(tab);
  const gone = closing({ id: crypto.randomUUID(), title: null, root: { type: "pane", pane: id }, focused: id, maximized: false }, { tab: tab.id, root: tab.root });
  const root = keepEven(tab.root, rest);
  const focused = tab.focused === id ? focusAfter(root, id, panesOf(tab.root)) : tab.focused;
  closeTerm(id);
  listeners.closed(id);
  set((s) => {
    const { [id]: _gone, ...panes } = s.panes;
    return { panes, closed: gone(s.closed), tabs: s.tabs.map((one) => (one.id === tab.id ? { ...one, root, focused, maximized: false } : one)) };
  });
  settle();
}
/** What is scheduled is not stopped by not looking at it: it goes back behind. */
function putAway(id: string, say = true) {
  const tab = get().tabs.find((one) => panesOf(one.root).includes(id));
  if (!tab) return;
  const rest = remove(tab.root, id);
  set((s) => {
    const at = s.tabs.indexOf(tab);
    if (rest) return { tabs: s.tabs.map((one) => (one === tab ? { ...one, root: keepEven(tab.root, rest), focused: tab.focused === id ? focusAfter(rest, id, panesOf(tab.root)) : tab.focused, maximized: false } : one)) };
    const tabs = s.tabs.filter((one) => one !== tab);
    return { tabs, active: s.active === tab.id ? (tabs[Math.max(0, at - 1)]?.id ?? "") : s.active };
  });
  const pane = get().panes[id];
  if (say && pane && ["starting", "running"].includes(terms.get(id)?.snapshot().phase ?? "")) toast(t(`«${pane.title}» sigue en segundo plano.`, `“${pane.title}” goes on in the background.`), { label: t("Ver", "See"), run: () => focusPane(id) });
  if (get().tabs.length === 0) void openTab({ cwd: pane?.cwd });
  else settle();
}
/** It ends, with what runs in it, and nothing of it is left. */
export function discard(id: string) {
  putAway(id, false);
  closeTerm(id);
  listeners.closed(id);
  set((s) => ({ panes: Object.fromEntries(Object.entries(s.panes).filter(([other]) => other !== id)) }));
}
/** Runs that where nobody has to be looking: in the terminal it had, or in a new one. Says which one, once it has started. */
export async function runBehind(job: string, opening: Opening, last?: string): Promise<string> {
  let was = last ? get().panes[last] : undefined;
  if (was && was.cwd !== opening.cwd) (discard(was.id), (was = undefined));
  // Somebody opened that conversation, and may be in the middle of it: it stays theirs.
  if (was?.agent && get().tabs.some((tab) => panesOf(tab.root).includes(was?.id ?? ""))) {
    const { job: _job, ...theirs } = was;
    set((s) => ({ panes: { ...s.panes, [theirs.id]: theirs } }));
    settle();
    was = undefined;
  }
  const made = await newPane(opening);
  const pane = { ...made, job, id: was?.id ?? made.id };
  const term = was && terms.get(was.id);
  if (term) {
    restarting.add(pane.id);
    await ipc.termClose(pane.id).catch(() => {});
    restarting.delete(pane.id);
  }
  set((s) => {
    const { [pane.id]: _was, ...statuses } = s.statuses;
    return { statuses, panes: { ...s.panes, [pane.id]: pane } };
  });
  // One under another, as in a record. What draws the whole screen starts with it clean.
  const goesOn = !term || (!pane.agent && !term.snapshot().alternate);
  if (term && goesOn) term.divide();
  await launch(pane, goesOn);
  return pane.id;
}
export async function closeTab(id: string) {
  const whole = get().tabs.find((one) => one.id === id);
  if (!whole) return;
  for (const pane of panesOf(whole.root)) if (get().panes[pane]?.job) putAway(pane);
  const tab = get().tabs.find((one) => one.id === id);
  if (!tab) return;
  const running = await atWork(panesOf(tab.root));
  if (running.length > 0) {
    const yes = await confirm({
      title: t("¿Cerrar la pestaña?", "Close the tab?"),
      body: t(`Se detendrá: ${running.join(", ")}.`, `This will stop: ${running.join(", ")}.`),
      action: t("Cerrar y detener", "Close and stop"),
      danger: true,
    });
    if (!yes) return;
  }
  if (!(await listeners.closing(panesOf(tab.root)))) return;
  await listeners.naming(panesOf(tab.root));
  if (!get().tabs.some((one) => one.id === tab.id)) return;
  const stay = panesOf(tab.root).filter(isKept).map((one) => get().panes[one].title ?? get().panes[one].profile.name);
  finishTab(tab);
  if (stay.length > 0) toast(t(`Sigue en su servidor: ${stay.join(", ")}.`, `Still on its server: ${stay.join(", ")}.`));
}
/** How many can be opened again. */
const MOST = 40;
/** What is kept of what is about to be closed, as the list will be with it. */
function closing(tab: Tab, from?: Closed["from"]): (list: Closed[]) => Closed[] {
  const ids = panesOf(tab.root);
  const panes = ids.map((id) => ({ ...get().panes[id], cwd: terms.get(id)?.snapshot().cwd || get().panes[id].cwd, task: undefined }));
  // Opened again it would copy again.
  if (panes.some((pane) => pane.remote?.copy)) return (list) => list;
  listeners.parting(ids);
  const view = terms.get(ids[0])?.snapshot();
  const [first] = panes;
  const blank = ids.length === 1 && !first.agent && !first.remote && !first.title && !tab.title && view?.integrated === true && !view.recalled && view.blocks.length === 0;
  const name = tab.title ?? paneTitle(panes.find((pane) => pane.id === tab.focused) ?? first, "");
  // Of those where nothing was done only the last one is worth it, for whoever closed it by mistake.
  return (list) => [...list.filter((one) => !one.blank), { tab, panes, name, at: Date.now(), blank, from }].slice(-MOST);
}
function finishTab(tab: Tab) {
  const ids = panesOf(tab.root);
  const { cwd } = get().panes[ids[0]];
  const gone = closing(tab);
  for (const id of ids) (closeTerm(id), listeners.closed(id));
  set((s) => {
    const at = s.tabs.findIndex((one) => one.id === tab.id);
    const tabs = s.tabs.filter((one) => one.id !== tab.id);
    return {
      tabs,
      active: s.active === tab.id ? (tabs[Math.max(0, at - 1)]?.id ?? "") : s.active,
      panes: Object.fromEntries(Object.entries(s.panes).filter(([id]) => !ids.includes(id))),
      closed: gone(s.closed),
    };
  });
  if (get().tabs.length === 0) void openTab({ cwd: terms.get(ids[0])?.snapshot().cwd || cwd });
  else settle();
}

export function focusPane(id: string, takeKeys = true) {
  let tab = get().tabs.find((one) => panesOf(one.root).includes(id));
  // It was behind.
  if (!tab && get().panes[id]?.job) {
    tab = { id: crypto.randomUUID(), title: null, root: { type: "pane", pane: id }, focused: id, maximized: false };
    const shown = tab;
    set((s) => ({ tabs: [...s.tabs, shown] }));
  }
  if (!tab) return;
  if (takeKeys) listeners.shown();
  if (tab.focused !== id || get().active !== tab.id) {
    set((s) => ({ active: tab.id, tabs: s.tabs.map((one) => (one.id === tab.id ? { ...one, focused: id } : one)) }));
    settle();
  }
  if (!takeKeys) return;
  // By the next frame somebody may have begun to write in the editor: it is not taken from them.
  const writing = () => document.activeElement?.closest(".editor") ?? null;
  const before = writing();
  // Nor from another terminal opened or chosen meanwhile: a frame may take long to come.
  requestAnimationFrame(() => (before || !writing()) && activeTab()?.focused === id && terms.get(id)?.focus());
}
export function selectTab(id: string) {
  const tab = get().tabs.find((one) => one.id === id);
  if (tab) focusPane(tab.focused);
}
/** The sidebar with its names is the list of what is open. Without it, or made of marks alone, the tabs are. */
export const listsAll = (s: { sidebar: boolean; inspector: boolean }, compact = isCompact(s.inspector)) => s.sidebar && !compact;
/** The tabs in the order they are listed: by project, and the servers after them. */
export function tabsInOrder(): Tab[] {
  const { tabs, panes, projects } = get();
  const place = (tab: Tab) => {
    const pane = panes[panesOf(tab.root)[0]];
    return { far: Number(!!pane?.remote || !!pane?.job), name: (!pane?.remote && projects.find((one) => one.id === pane?.projectId)?.name) || "" };
  };
  return tabs.map((tab) => ({ tab, at: place(tab) })).sort((a, b) => a.at.far - b.at.far || a.at.name.localeCompare(b.at.name)).map(({ tab }) => tab);
}
/** Every one has its row in sight, beside. */
export const listed = () => !get().focusMode && listsAll(settings());
/** The one in front is seen above, with the ones of its split: the sidebar does not say the names. */
const tabsAbove = () => !get().focusMode && !listsAll(settings());
/** The terminals with nothing of theirs in sight: all but the ones of the tab in front, or but the ones that are seen when
 *  there are no tabs either. */
export function awayOf(s: Pick<Store, "tabs" | "active" | "focusMode">): string[] {
  const tab = s.tabs.find((one) => one.id === s.active);
  const near = !tab ? [] : s.focusMode && tab.maximized ? [tab.focused] : panesOf(tab.root);
  return s.tabs.flatMap((one) => panesOf(one.root)).filter((id) => !near.includes(id));
}
/** Where the keys of the tabs go, one after another. Above, each terminal of a divided one has its own. Also to the ones with no tab in sight. */
export const stopsInOrder = (): string[] => tabsInOrder().flatMap((tab) => (tabsAbove() ? panesOf(tab.root) : [tab.focused]));
export function stepTab(by: 1 | -1) {
  const stops = stopsInOrder();
  const at = stops.indexOf(activeTab()?.focused ?? "");
  if (stops.length > 1) focusPane(stops[(at + by + stops.length) % stops.length]);
}
export function stepPane(by: 1 | -1) {
  const tab = activeTab();
  if (!tab) return;
  const all = panesOf(tab.root);
  focusPane(all[(all.indexOf(tab.focused) + by + all.length) % all.length]);
}
export function moveTab(id: string, to: number) {
  set((s) => {
    const tab = s.tabs.find((one) => one.id === id);
    if (!tab) return {};
    const rest = s.tabs.filter((one) => one.id !== id);
    return { tabs: [...rest.slice(0, to), tab, ...rest.slice(to)] };
  });
  settle();
}
const changeTab = (change: (tab: Tab) => Partial<Tab>, id = get().active) => {
  set((s) => ({ tabs: s.tabs.map((tab) => (tab.id === id ? { ...tab, ...change(tab) } : tab)) }));
  settle();
};
export const renameTab = (id: string, title: string | null) => changeTab(() => ({ title: title?.trim() || null }), id);
export const toggleMaximize = () => changeTab((tab) => ({ maximized: !tab.maximized && panesOf(tab.root).length > 1 }));
export const resizeSplit = (id: string, ratio: number) => changeTab((tab) => ({ root: resize(tab.root, id, ratio) }));
export const equalizePanes = () => changeTab((tab) => ({ root: equalize(tab.root) }));

const restarting = new Set<string>();
export async function restartPane(id: string, resume = false) {
  const pane = get().panes[id];
  if (!pane || restarting.has(id)) return;
  if (pane.job && !resume) return listeners.again(pane.job);
  const running = await atWork([id]);
  if (running.length > 0) {
    const yes = await confirm(
      pane.remote && !pane.remote.copy
        ? { title: t(`¿Cortar ${running[0]} y abrirla de nuevo?`, `Cut ${running[0]} and open it again?`), body: CUTS(), action: t("Reconectar", "Reconnect"), danger: true }
        : {
            title: t(`¿Reiniciar y detener ${running[0]}?`, `Restart and stop ${running[0]}?`),
            body: t("Se detendrá junto con todo lo que haya iniciado.", "It will stop, along with everything it started."),
            action: t("Reiniciar", "Restart"),
            danger: true,
          },
    );
    if (!yes || !get().panes[id]) return;
  }
  restarting.add(id);
  await ipc.termClose(id).catch(() => {});
  restarting.delete(id);
  launch({ ...pane, task: undefined, cwd: terms.get(id)?.snapshot().cwd || pane.cwd }, false, resume);
  focusPane(id);
}

// --- Keeping and bringing back the layout -----------------------------------------------------------

interface Saved {
  version: 1;
  tabs: Tab[];
  active: string;
  panes: Pane[];
}
const snapshot = (): Saved => {
  const { tabs, active, panes } = get();
  return {
    version: 1,
    tabs,
    active,
    // What is scheduled runs when it is its turn, and not on opening the app.
    panes: Object.values(panes).filter((pane) => !pane.job).map(({ task: _task, ...pane }) => ({ ...pane, cwd: terms.get(pane.id)?.snapshot().cwd || pane.cwd })),
  };
};
let saving: ReturnType<typeof setTimeout> | undefined;
function settle() {
  followAccent();
  clearTimeout(saving);
  saving = setTimeout(() => void saveNow(), 400);
}
export function saveNow() {
  clearTimeout(saving);
  if (!get().ready) return Promise.resolve();
  // Where a pane goes back to is of now: tomorrow it opens in a tab.
  return ipc.layoutSave("current", "", { ...snapshot(), closed: get().closed.map(({ from: _from, ...one }) => one) });
}

function readSaved(raw: unknown): Saved | null {
  const saved = raw as Partial<Saved> | null;
  if (saved?.version !== 1 || !Array.isArray(saved.tabs) || !Array.isArray(saved.panes)) return null;
  const panes = saved.panes.filter((pane) => typeof pane?.id === "string" && typeof pane.cwd === "string" && typeof pane.profile?.program === "string");
  const known = new Set(panes.map((pane) => pane.id));
  const tabs = saved.tabs.flatMap((tab): Tab[] => {
    const root: Node | null = parseNode(tab?.root, known);
    if (!root) return [];
    const inside = panesOf(root);
    return [{ id: String(tab.id), title: typeof tab.title === "string" ? tab.title : null, root, focused: inside.includes(tab.focused) ? tab.focused : inside[0], maximized: tab.maximized === true }];
  });
  if (tabs.length === 0) return null;
  const used = new Set(tabs.flatMap((tab) => panesOf(tab.root)));
  return { version: 1, tabs, panes: panes.filter((pane) => used.has(pane.id)), active: tabs.some((tab) => tab.id === saved.active) ? String(saved.active) : tabs[0].id };
}

/** Puts the panes back with new shells in their folders, under what they showed. Nothing that ran before is run again; an agent
 *  is left waiting for the user to start it. */
function bringBack(saved: Saved, past?: Map<string, [string, number]>, into?: Tab) {
  set((s) => ({
    tabs: into ? s.tabs.map((one) => (one.id === into.id ? into : one)) : [...s.tabs, ...saved.tabs],
    active: into?.id ?? saved.active,
    panes: { ...s.panes, ...Object.fromEntries(saved.panes.map((pane) => [pane.id, pane])) },
  }));
  renewRemotes();
  for (const pane of saved.panes) {
    const showed = past?.get(pane.id);
    if (showed) termOf(pane.id).recall(...showed);
    // Nor is another computer called without being asked to.
    if (pane.agent || pane.remote) {
      wire(pane.id);
      termOf(pane.id).hold(pane.remote ? "" : pane.cwd);
    } else launch(pane);
  }
}
/** What a session is connected to, as its saved connection says now. One that is gone leaves it as it was. */
export function renewRemotes() {
  const { remotes } = settings();
  const { panes } = get();
  const next = Object.fromEntries(
    Object.entries(panes).map(([id, pane]) => {
      if (!pane.remote?.id) return [id, pane];
      const saved = remotes.find((one) => one.id === pane.remote?.id);
      if (!saved || wrongWith(saved)) return [id, { ...pane, remote: { ...pane.remote, id: null } }];
      return [id, { ...pane, remote: { ...pane.remote, id: saved.id, at: addressOf(saved), persist: saved.persist || (pane.remote.session !== undefined && pane.remote.session !== ownSession(pane.id)) || undefined }, profile: { ...pane.profile, name: saved.name, args: sshArgs(saved) } }];
    }),
  );
  set({ panes: next });
  if (get().ready) settle();
}
const renamed = (saved: Saved): Saved => {
  const ids = new Map<string, string>();
  const taken = new Set(Object.values(get().panes).map((pane) => pane.remote?.session));
  const fresh = (id: string) => ids.get(id) ?? (ids.set(id, crypto.randomUUID()), ids.get(id) as string);
  const again = (node: Node): Node => (node.type === "pane" ? { type: "pane", pane: fresh(node.pane) } : { ...node, id: fresh(node.id), a: again(node.a), b: again(node.b) });
  return {
    version: 1,
    active: fresh(saved.active),
    tabs: saved.tabs.map((tab) => ({ ...tab, id: fresh(tab.id), root: again(tab.root), focused: fresh(tab.focused) })),
    // It goes back to its session, unless another terminal is in it: both would write in the same place.
    panes: saved.panes.map((pane) => ({ ...pane, id: fresh(pane.id), remote: pane.remote && { ...pane.remote, session: taken.has(pane.remote.session) ? undefined : pane.remote.session } })),
  };
};
export function openSaved(raw: unknown) {
  const saved = readSaved(raw);
  if (!saved) return toast(t("Esa distribución ya no se puede abrir.", "That layout can no longer be opened."));
  bringBack(renamed(saved));
  settle();
}
/** Tabs that come from a file, each terminal in its folder: nothing is run in them, and an agent waits to be started. By
 *  the name each terminal had in the file, the one it has now. */
export async function openArranged(tabs: { title: string | null; root: Node }[], openings: Record<string, Opening>): Promise<Record<string, string>> {
  const made = Object.fromEntries(await Promise.all(Object.entries(openings).map(async ([name, opening]) => [name, await newPane(opening)] as const)));
  const placed = (node: Node): Node => (node.type === "pane" ? { type: "pane", pane: made[node.pane].id } : { ...node, id: crypto.randomUUID(), a: placed(node.a), b: placed(node.b) });
  const all = tabs.map(({ title, root }): Tab => {
    const own = placed(root);
    return { id: crypto.randomUUID(), title, root: own, focused: panesOf(own)[0], maximized: false };
  });
  bringBack({ version: 1, tabs: all, active: all[0].id, panes: Object.values(made) });
  settle();
  return Object.fromEntries(Object.entries(made).map(([name, pane]) => [name, pane.id]));
}
/** The last one that was closed, or that one, under what it showed. */
export async function reopen(which?: Closed) {
  const one = which ?? get().closed.at(-1);
  if (!one) return toast(t("No hay ninguna terminal cerrada.", "There is no closed terminal."));
  const ids = one.panes.map((pane) => pane.id);
  const past = await listeners.showed(ids);
  // Asked for twice, it is opened once.
  if (!get().closed.includes(one)) return;
  set((s) => ({ closed: s.closed.filter((other) => other !== one) }));
  // It goes back to its session, unless another terminal is in it: both would write in the same place.
  const taken = new Set(Object.values(get().panes).map((pane) => pane.remote?.session));
  const panes = one.panes.map((pane) => ({ ...pane, remote: pane.remote && { ...pane.remote, session: taken.has(pane.remote.session) ? undefined : pane.remote.session } }));
  // To its place, if the ones that were beside it are still there.
  const { from } = one;
  const there = from && get().tabs.find((tab) => tab.id === from.tab);
  const same = there && panesOf(there.root).sort().join() === panesOf(from.root).filter((id) => id !== ids[0]).sort().join();
  bringBack({ version: 1, tabs: [one.tab], panes, active: one.tab.id }, past, same ? { ...there, root: from.root, focused: ids[0], maximized: false } : undefined);
  focusPane(one.tab.focused);
  settle();
}
/** Those are not to be opened again, and what they showed goes too. Without saying which, all of them. */
export function forgetClosed(which?: Closed) {
  set((s) => ({ closed: which ? s.closed.filter((one) => one !== which) : [] }));
  settle();
  void listeners.keeping();
}
function readClosed(raw: unknown): Closed[] {
  const list = (raw as { closed?: unknown } | null)?.closed;
  if (!Array.isArray(list)) return [];
  return list.flatMap((one: Partial<Closed> | null): Closed[] => {
    const saved = readSaved({ version: 1, tabs: [one?.tab], panes: one?.panes, active: "" });
    return saved && typeof one?.at === "number" ? [{ tab: saved.tabs[0], panes: saved.panes, name: String(one.name), at: one.at, blank: one.blank === true }] : [];
  });
}
const lastOne = (layouts: [string, string, unknown][]) => layouts.find(([id]) => id === "current")?.[2] ?? null;
/** The terminals that were open the last time. */
export const savedPanes = (layouts: [string, string, unknown][]) => readSaved(lastOne(layouts))?.panes.map((pane) => pane.id) ?? [];
export async function saveLayoutAs() {
  const name = await askText({ title: t("Guardar esta distribución", "Save this layout"), label: t("Nombre", "Name"), value: "", action: t("Guardar", "Save") });
  if (!name?.trim()) return;
  const id = crypto.randomUUID();
  const now = snapshot();
  // A layout is where things go; what was being talked about is of today.
  const body = { ...now, panes: now.panes.map(({ conversation: _was, typed: _typed, ...pane }) => pane) };
  await ipc.layoutSave(id, name.trim(), body);
  set((s) => ({ layouts: [...s.layouts, [id, name.trim(), body]] }));
}

export async function startWorkspace(layouts: [string, string, unknown][], past?: Map<string, [string, number]>) {
  const saved = readSaved(lastOne(layouts));
  set({ layouts: layouts.filter(([id]) => id !== "current"), closed: readClosed(lastOne(layouts)) });
  if (saved) bringBack(saved, past);
  else await openTab({ cwd: platform.home });
  set({ ready: true });
  followAccent();
  for (const id of Object.keys(get().panes)) void refreshGit(id);
}

/** Everything is about to end: false when somebody would rather stay. After it, what there is is saved. */
export async function readyToLeave(title: string, action: string, after = ""): Promise<boolean> {
  if (!(await listeners.leaving())) return false;
  const running = [...new Set(await atWork(Object.keys(get().panes)))].join(", ");
  // The computer may be going off, and nobody be there to answer.
  const named = listeners.naming(Object.keys(get().panes)).then(saveNow).catch(() => {});
  if (running) {
    const body = [t(`Se detendrá: ${running}.`, `This will stop: ${running}.`), after].filter(Boolean).join(" ");
    if (!(await confirm({ title, body, action, danger: true }))) return false;
  }
  await Promise.all([findFolders(), named]);
  await Promise.all([saveNow(), flushSettings(), listeners.keeping()]).catch(() => {});
  return true;
}
export async function requestQuit() {
  if (await readyToLeave(t("¿Salir de ConsoleFlow?", "Quit ConsoleFlow?"), t("Salir y detener", "Quit and stop"))) {
    // The shells end now, one by one: that is not somebody closing them, and what was saved stays as it was.
    set({ ready: false });
    await ipc.quit();
  }
}

/** The window goes; what runs in it stays, and is there on coming back. Nothing is asked: nothing is lost. */
export async function closeWindow() {
  if (!settings().background) return requestQuit();
  // On Windows new icons start out of sight, and who does not know would think it was closed.
  if (platform.os === "windows" && !settings().backgroundTold) {
    useSettings.getState().set("backgroundTold", true);
    void ipc.notifyNative("background", t("ConsoleFlow sigue abierto", "ConsoleFlow is still open"), t("Lo que corre en sus terminales continúa. Vuelve desde su icono, junto al reloj.", "What runs in its terminals goes on. Come back from its icon, beside the clock."), false).catch(() => {});
  }
  await findFolders();
  // As when leaving: the computer may be turned off before anybody comes back.
  await Promise.all([saveNow(), flushSettings(), listeners.keeping()]).catch(() => {});
  await ipc.windowHide();
}

let looking = 0;
/** The agents there are. Their versions take running each of them, so they are only for whoever shows them. */
export async function detectAgents(versions = true): Promise<Cli[]> {
  const turn = ++looking;
  // The other side reads the paths from what is saved.
  await flushSettings();
  const known = get().clis ?? [];
  const found = await ipc.agentsDetect(versions).catch((error) => void toast(errorText(error)));
  if (!found) return known;
  const clis = found.map((cli) => ({ ...cli, version: cli.version ?? known.find((one) => one.id === cli.id && one.path === cli.path)?.version ?? null }));
  if (turn !== looking) return clis;
  set({ clis });
  const here = clis.filter((cli) => cli.path).map((cli) => cli.id);
  const { set: keep } = useSettings.getState();
  if (here.join("\n") !== settings().agentsHere.join("\n")) keep("agentsHere", here);
  // What a program that is gone said is not of use to anybody.
  if (settings().plans.some((plan) => !here.includes(plan.id))) keep("plans", settings().plans.filter((plan) => here.includes(plan.id)));
  return clis;
}

/** What a pane is called: what the user said, what the program says, or where it is. */
export function paneTitle(pane: Pane, title: string): string {
  if (pane.title) return pane.title;
  if (pane.agent || pane.remote) return pane.profile.name;
  // Many shells put "user@host: folder" there, which the folder already says.
  return title && !/^[\w.-]+@[\w.-]+:/.test(title) && !title.includes(pane.profile.program) ? title : baseName(pane.cwd);
}
