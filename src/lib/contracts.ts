/** What this side and the Rust one say to each other. Mirrors `src-tauri/src/contracts.rs` and friends. */

export interface Hunk {
  oldStart: number;
  newStart: number;
  lines: string[];
}
export interface ToolRequest {
  tool: string;
  action: string;
  arguments: unknown;
  cwd: string;
  reason: string | null;
  diff: Hunk[] | null;
  canRemember: boolean;
}
export type Approval = { decision: "allow" } | { decision: "allowSession" } | { decision: "deny"; message?: string };
export type NoticeKind = "permission" | "question" | "maybeWaiting" | "finished" | "failed" | "longCommand" | "info";
export type Certainty = "structured" | "observed" | "untrusted";
export interface Source {
  projectId: string;
  sessionId: string;
  runId: string;
  requestId: string | null;
  origin: string;
}
export interface Notice extends Source {
  id: string;
  kind: NoticeKind;
  certainty: Certainty;
  title: string;
  createdAt: number;
  state: "open" | "resolved";
  how: string | null;
  seen: boolean;
  request: ToolRequest | null;
  fingerprint: string | null;
  blockId: string | null;
}

export interface Profile {
  id: string;
  name: string;
  program: string;
  args: string[];
  cwd: string;
  env: [string, string][];
  custom: boolean;
}
export interface Project {
  id: string;
  path: string;
  name: string;
  prefs: ProjectPrefs;
  lastUsed: number;
}
export interface ProjectPrefs {
  accent?: string;
  history?: boolean;
  /** Its sessions are put away under its name, in the sidebar. */
  folded?: boolean;
  inspectorWidth?: number;
}
/** Something that happened in a project: a command, or what was prepared for an agent. */
export interface TimelineEvent {
  kind: "command" | "handoff";
  id: number;
  at: number;
  title: string;
  cwd: string | null;
  exitCode: number | null;
  durationMs: number | null;
  target: string | null;
  evidence: boolean;
  /** Only when it is asked for whole. */
  body: string | null;
}
export type TimelineKind = "all" | "command" | "failed" | "handoff";
export interface Suggestion {
  command: string;
  uses: number;
  lastUsed: number;
  lastExit: number | null;
}
export interface Snippet {
  id: string;
  projectId: string | null;
  name: string;
  command: string;
}
/** Only what can be told: its value does not come here. */
export interface Secret {
  name: string;
  note: string;
  /** The commands that do not ask again. */
  always: { key: string; line: string; cwd: string }[];
}
export interface GitInfo {
  root: string;
  branch: string;
  /** The commit it is at. Empty before the first one. */
  head: string;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  changes: number;
  conflicts: number;
  worktree: boolean;
}
/** A language, and the program that knows it if there is one. */
export interface Listed {
  id: string;
  program: string | null;
  install: string;
}
export interface LangPlace {
  program: string;
  /** The folder it is started in. */
  base: string;
}
export type LangSaid = { message: string } | { ended: string };
/** What an agent ended a turn with, as it wrote it. */
export interface Answer {
  id: string;
  at: number;
  text: string;
}
/** What an agent said at the end of a turn, exactly as it wrote it. */
export interface Answer {
  id: string;
  at: number;
  text: string;
}
/** A conversation that an agent had on this computer. */
export interface Talk {
  agent: string;
  /** Empty for the main one. */
  account: string;
  id: string;
  title: string;
  dir: string;
  /** Whether its folder is still there. */
  there: boolean;
  at: number;
}
/** A session of the `tmux` of a server. */
export interface FarSession {
  name: string;
  /** How many are in it. */
  attached: number;
  /** Since something last happened in it, in milliseconds. */
  idle: number;
  /** The program in front, and its folder. */
  doing: string;
  dir: string;
}
/** Where the terminal of a connection is, on its server. */
export interface FarSeen {
  home: string;
  dir: string;
  /** That is where its terminal is, and not only a folder to begin with. */
  followed: boolean;
  git: [GitInfo, Changed[]] | null;
}
/** What a branch has done since it left the one it comes from. */
export interface Work {
  main: string | null;
  base: string;
  basePublished: boolean;
  since: string;
  commits: number;
  behind: number;
  files: Changed[];
  remote: string | null;
}
export interface Changed {
  path: string;
  from: string | null;
  state: "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflict";
  staged: boolean;
  /** Changed again after it was staged. */
  partly: boolean;
}
/** A commit, as the history lists it. */
export interface Past {
  id: string;
  author: string;
  at: number;
  subject: string;
  /** The branches and tags that are at it. */
  names: string[];
}
/** A line that has what was looked for, and where in it. */
export interface Hit {
  path: string;
  line: number;
  text: string;
  from: number;
  to: number;
}
export interface FileDiff {
  path: string;
  binary: boolean;
  tooBig: boolean;
  hunks: Hunk[];
}

export type FileKind = "image" | "svg" | "pdf" | "markdown" | "docx" | "csv" | "json" | "text" | "other";
export interface Attachment {
  id: string;
  name: string;
  path: string | null;
  kind: FileKind;
  mime: string | null;
  bytes: number;
  width: number | null;
  height: number | null;
  origin: string;
  sensitive: boolean;
  problem: string | null;
}
export type DocBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string; list: boolean }
  | { type: "table"; rows: string[][] };

export interface Cli {
  id: string;
  name: string;
  path: string | null;
  version: string | null;
  terminal: "hooks" | "terminal";
  custom: boolean;
}
export interface AgentStatus {
  sessionId: string;
  runId: string;
  conversation: string;
  state: "ready" | "working" | "waiting" | "completed" | "failed" | "ended";
  task: string;
  since: number;
  lastActivity: number;
  doing: [tool: string, target: string] | null;
  edits: Edited[];
}
export interface Edited {
  path: string;
  added: number;
  removed: number;
}
export interface PlanLimit {
  kind: "session" | "weekly" | "monthly" | "other";
  scope: string | null;
  used: number;
  resetsAt: number | null;
  minutes: number | null;
}
export interface Plan {
  id: string;
  /** Which of its accounts; empty for the main one. */
  account: string;
  name: string;
  plan: string | null;
  limits: PlanLimit[];
  problem: "signedOut" | "none" | "failed" | null;
  detail: string | null;
  readAt: number;
}
export interface UsageRow {
  hour: number;
  agent: string;
  model: string;
  input: number;
  cached: number;
  output: number;
  prompts: number;
  ms: number;
}
export interface Failure {
  code: string;
  message: string;
}
export interface Boot {
  settings: Record<string, unknown>;
  projects: Project[];
  shells: Profile[];
  layouts: [string, string, unknown][];
  home: string;
  version: string;
  os: "macos" | "linux" | "windows" | string;
  arch: string;
  locale: string | null;
  startedMs: number;
  test: boolean;
  updates: boolean;
}
/** `prompt.rs` */
export interface Paint {
  ground: string;
  ink: string;
  /** The colour of what is written without a ground. */
  plain: string;
}
export interface PromptColors {
  pieces: Record<string, Paint>;
  dim: string;
  dirty: string;
  sign: string;
  failed: string;
  /** Under the text of the style whose colour is only behind the icon. */
  card: Paint;
}
/** `git_tool.rs` */
/** A file or folder of a project's tree. */
export interface Entry {
  name: string;
  isDir: boolean;
  ignored: boolean;
}
/** What a search finds: its path in the project. */
export interface Found {
  path: string;
  isDir: boolean;
  ignored: boolean;
}
export interface FileText {
  text: string;
  stamp: string;
  readOnly: boolean;
}
export interface GitTool {
  found: boolean;
  path: string | null;
  version: string | null;
  /** The one this app brought. */
  own: boolean;
  downloadBytes: number | null;
  offered: string;
}
/** `ssh.rs` */
export interface Ssh {
  program: string | null;
  /** The one that copies files. */
  copier: string | null;
  /** The ones of `~/.ssh/config`. */
  hosts: { alias: string; address: string }[];
}

/** What only the disk or a program knows of what can be written next. */
export type OfferKind = "programs" | "branches" | "remotes" | "tags" | "stashes" | "scripts" | "targets" | "containers" | "images" | "volumes" | "networks" | "services" | "contexts";
export interface Offer {
  name: string;
  about: string;
}

/** Text of a terminal with its style, as the numbers of an SGR sequence; `null` is a line that was cut by the edge. */
export type Run = [style: string | null, text: string];

/** What there is to dictate with: `usual` is the microphone the system uses. */
export interface VoiceLook {
  mics: { id: string; name: string }[];
  usual: string | null;
  /** The ones understood without going out of this computer. */
  languages: string[];
  /** Whether macOS has its own dictation on, without which it recognizes nothing. */
  dictation: boolean;
  /** What was answered to macOS: `ask` is nothing yet. */
  speech: "yes" | "no" | "ask";
  mic: "yes" | "no" | "ask";
}
/** What is told while somebody dictates. `last`: that piece no longer changes. `other`: the chosen one was not there. */
export type VoiceSaid =
  | { kind: "asking" | "listening" | "done" }
  | { kind: "mic"; name: string; other: boolean }
  | { kind: "level"; level: number }
  | { kind: "text"; text: string; last: boolean }
  | { kind: "problem"; what: string; why?: string };
