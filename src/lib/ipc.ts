import { Channel, invoke } from "@tauri-apps/api/core";
import type * as C from "./contracts";
import type { PromptChoice } from "./prompt";

/** What a phone may do in a terminal. `answer` is text for an agent, without the keys that interrupt or end it. */
export type Access = "read" | "answer" | "control";
export type ShareChoice = { id: string; label: string; access: Access };
export type Phone = { name: string; fingerprint: string };
export type RemoteAddress = { ip: string; kind: "self" | "local" | "tailscale" | "vpn" | "virtual" };
export type RemoteStatus = { address: string; fingerprint: string };
/** What the phone reads. */
export type RemoteWords = Record<"read" | "answer" | "control" | "closed" | "keys" | "choose" | "connecting" | "writing" | "free" | "full" | "expired" | "above", string>;
export type RemoteEvent =
  | { type: "in"; session: number; device: string; ip: string }
  | { type: "out"; session: number }
  | { type: "look"; session: number; ticket: string; id: string; rows: number }
  | { type: "size"; ticket: string; rows: number }
  | { type: "scroll"; ticket: string; by: number | null }
  | { type: "leave"; session: number; ticket: string };
/** Each line is pieces of text with the numbers of their colours, as in `CSI … m`. */
export type RemoteScreen = { lines: [string, string][][]; x: number; y: number; top: number; up: number; full: boolean; mouse: boolean; paste: boolean; arrows: boolean };
type FlowMatches = (string | null)[];

/** Every call to the Rust side, with its types. Nothing else in the page says `invoke`. */
export const ipc = {
  boot: () => invoke<C.Boot>("boot"),
  setSetting: (key: string, value: unknown) => invoke<void>("set_setting", { key, value }),
  setMenuLanguage: (language: string) => invoke<void>("set_menu_language", { language }),
  quit: () => invoke<void>("app_quit"),
  windowHide: () => invoke<void>("window_hide"),
  openExternal: (url: string) => invoke<void>("open_external", { url }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  diagnostics: () => invoke<unknown>("diagnostics"),
  saveText: (name: string, text: string) => invoke<string | null>("save_text", { name, text }),
  openText: () => invoke<string | null>("open_text"),
  pickFolder: () => invoke<string | null>("pick_folder"),
  pickFiles: (pictures = false) => invoke<string[]>("pick_files", { pictures }),
  pickFile: () => invoke<string | null>("pick_file"),
  pasteIntoPage: () => invoke<boolean>("paste_into_page"),
  openedTake: () => invoke<{ path: string; folder: boolean }[]>("opened_take"),
  droppedText: () => invoke<string | null>("dropped_text"),
  clipboardWrite: (text: string) => invoke<boolean>("clipboard_write", { text }),
  notifyNative: (id: string, title: string, body: string, sound: boolean) => invoke<boolean>("notify_native", { id, title, body, sound }),

  remoteDevices: () => invoke<Phone[]>("remote_devices"),
  remoteDeviceAdd: (name: string, key: string) => invoke<Phone[]>("remote_device_add", { name, key }),
  remoteDeviceRemove: (name: string) => invoke<Phone[]>("remote_device_remove", { name }),
  remoteAddresses: () => invoke<RemoteAddress[]>("remote_addresses"),
  /** `until`: when typing ends, in milliseconds. Zero is until it is stopped. */
  remoteStart: (ip: string, port: number, until: number, choices: ShareChoice[], words: RemoteWords, onEvent: (event: RemoteEvent) => void) => {
    const events = new Channel<RemoteEvent>();
    events.onmessage = onEvent;
    return invoke<RemoteStatus>("remote_start", { ip, port, until, choices, words, events });
  },
  remoteStop: () => invoke<void>("remote_stop"),
  remoteRenew: (until: number) => invoke<void>("remote_renew", { until }),
  remoteKick: (name: string) => invoke<void>("remote_kick", { name }),
  remoteFrame: (ticket: string, screen: RemoteScreen) => invoke<void>("remote_frame", { ticket, screen }),
  termOpen: (
    spec: { id: string; program: string; args: string[]; cwd: string; env: [string, string][]; cols: number; rows: number; projectId: string; agent: string | null },
    onData: (data: ArrayBuffer | { exitCode: number | null; signal: string | null }) => void,
  ) => {
    const output = new Channel<ArrayBuffer | { exitCode: number | null; signal: string | null }>();
    output.onmessage = onData;
    return invoke<{ pid: number | null; cwd: string; integrated: boolean; hooked: boolean }>("term_open", { spec, output });
  },
  termWrite: (id: string, data: string) => invoke<void>("term_write", { id, data }),
  termAck: (id: string, bytes: number) => invoke<void>("term_ack", { id, bytes }),
  termResize: (id: string, cols: number, rows: number) => invoke<void>("term_resize", { id, cols, rows }),
  termClose: (id: string) => invoke<void>("term_close", { id }),
  termWaitForJobs: (id: string, since: number) => invoke<number | null>("term_wait_for_jobs", { id, since }),
  flowMatch: (patterns: { pattern: string; regex: boolean }[], output: string) => invoke<FlowMatches>("flow_match", { patterns, output }),
  flowProbe: (address: string) => invoke<boolean>("flow_probe", { address }),
  termForeground: (id: string) => invoke<{ name: string; isShell: boolean } | null>("term_foreground", { id }),
  termStats: () => invoke<{ id: string; pid: number | null; pending: number; unacked: number; read: number }[]>("term_stats"),
  termPorts: () => invoke<Record<string, number[]>>("term_ports"),
  quotePaths: (program: string, paths: string[]) => invoke<string>("quote_paths", { program, paths }),

  projectFor: (path: string) => invoke<C.Project>("project_for", { path }),
  projects: () => invoke<C.Project[]>("projects"),
  updateProject: (id: string, name: string, prefs: C.ProjectPrefs) => invoke<void>("update_project", { id, name, prefs }),
  forgetProject: (id: string) => invoke<void>("forget_project", { id }),
  historyAdd: (projectId: string, entry: { command: string; cwd: string; exitCode: number | null; startedAt: number; durationMs: number | null; output: string | null }, keepDays: number) =>
    invoke<void>("history_add", { projectId, entry, keepDays }),
  historySuggest: (projectId: string, prefix: string, limit = 6) => invoke<C.Suggestion[]>("history_suggest", { projectId, prefix, limit }),
  historySearch: (projectId: string, needle: string, limit = 80) => invoke<C.Suggestion[]>("history_search", { projectId, needle, limit }),
  historyClear: (projectId: string) => invoke<number>("history_clear", { projectId }),
  runAdd: (projectId: string, run: { id: string; recipe: string; at: number; body: unknown; outputs: (string | null)[] | null }, keepDays: number) => invoke<void>("run_add", { projectId, run, keepDays }),
  runs: (projectId: string, recipe: string, keepDays: number) => invoke<{ id: string; at: number; body: unknown; outputs: unknown }[]>("runs", { projectId, recipe, keepDays }),
  hideSecrets: (texts: string[]) => invoke<string[]>("hide_secrets", { texts }),
  historyForgetOutputs: () => invoke<void>("history_forget_outputs"),
  handoffAdd: (projectId: string, handoff: { at: number; title: string; target: string; body: string }, keepDays: number) => invoke<void>("handoff_add", { projectId, handoff, keepDays }),
  timeline: (projectId: string, asked: { needle: string; kind: C.TimelineKind; keepDays: number; limit: number; full: boolean }) => invoke<C.TimelineEvent[]>("timeline", { projectId, asked }),
  timelineEvidence: (projectId: string, kind: string, id: number, keepDays: number) => invoke<string | null>("timeline_evidence", { projectId, kind, id, keepDays }),
  secretsList: () => invoke<C.Secret[]>("secrets_list"),
  /** `was` is the one that changes. Without a value it keeps its own. */
  secretSave: (was: string | null, name: string, note: string, value: string | null) => invoke<void>("secret_save", { was, name, note, value }),
  secretRemove: (name: string) => invoke<void>("secret_remove", { name }),
  secretForget: (key: string) => invoke<void>("secret_forget", { key }),
  snippets: (projectId: string) => invoke<C.Snippet[]>("snippets", { projectId }),
  snippetSave: (snippet: C.Snippet) => invoke<void>("snippet_save", { snippet }),
  snippetDelete: (id: string) => invoke<void>("snippet_delete", { id }),
  layoutSave: (id: string, name: string, body: unknown) => invoke<void>("layout_save", { id, name, body }),
  layoutDelete: (id: string) => invoke<void>("layout_delete", { id }),
  screensSave: (screens: [string, C.Run[]][], open: string[]) => invoke<void>("screens_save", { screens, open }),
  screensRead: (panes: string[]) => invoke<[string, string, number][]>("screens_read", { panes }),

  promptSet: (prompt: PromptChoice & { colors: C.PromptColors; english: boolean }) => invoke<void>("prompt_set", { prompt }),
  gitToolStatus: () => invoke<C.GitTool>("git_tool_status"),
  gitToolInstall: (onProgress: (progress: [number, number]) => void) => {
    const progress = new Channel<[number, number]>();
    progress.onmessage = onProgress;
    return invoke<boolean>("git_tool_install", { progress });
  },
  gitToolCancel: () => invoke<void>("git_tool_cancel"),
  gitToolRemove: () => invoke<void>("git_tool_remove"),
  gitStatus: (path: string) => invoke<[C.GitInfo, C.Changed[]] | null>("git_status", { path }),
  /** Against the last commit, or against the one `since` says. */
  gitDiff: (root: string, path: string, from: string | null, since: string | null = null) => invoke<C.FileDiff>("git_diff", { root, path, from, since }),
  /** With `path`, the ones of that file. */
  gitLog: (root: string, path: string | null, skip: number, limit: number) => invoke<C.Past[]>("git_log", { root, path, skip, limit }),
  gitCommitFiles: (root: string, id: string) => invoke<[message: string, files: C.Changed[]]>("git_commit_files", { root, id }),
  gitCommitDiff: (root: string, path: string, from: string | null, id: string) => invoke<C.FileDiff>("git_commit_diff", { root, path, from, id }),
  /** Answers its message. */
  gitUndoCommit: (root: string, id: string) => invoke<string>("git_undo_commit", { root, id }),
  gitStage: (root: string, paths: string[], on: boolean) => invoke<void>("git_stage", { root, paths, on }),
  gitDiscard: (root: string, path: string) => invoke<void>("git_discard", { root, path }),
  gitCommit: (root: string, message: string, all: boolean) => invoke<void>("git_commit", { root, message, all }),
  gitSync: (root: string, what: "push" | "pull" | "fetch") => invoke<void>("git_sync", { root, what }),
  gitBranches: (root: string) => invoke<string[]>("git_branches", { root }),
  gitSwitch: (root: string, branch: string, create: boolean) => invoke<void>("git_switch", { root, branch, create }),
  gitWorktrees: (path: string) => invoke<{ path: string; branch: string }[]>("git_worktrees", { path }),
  gitWorktreeAdd: (path: string, branch: string) => invoke<{ path: string; branch: string }>("git_worktree_add", { path, branch }),
  gitWork: (root: string) => invoke<C.Work | null>("git_work", { root }),
  gitMerge: (root: string) => invoke<void>("git_merge", { root }),
  /** Whether its branch went with it. */
  gitWorktreeRemove: (root: string) => invoke<boolean>("git_worktree_remove", { root }),
  resolvePath: (cwd: string, text: string) => invoke<{ path: string; isDir: boolean; line: number | null } | null>("resolve_path", { cwd, text }),
  searchText: (root: string, dir: string, text: string) => invoke<{ all: C.Hit[]; cut: boolean }>("search_text", { root, dir, text }),
  findFiles: (root: string, query: string, limit: number) => invoke<C.Found[]>("find_files", { root, query, limit }),

  listFolder: (root: string, path: string) => invoke<C.Entry[]>("list_folder", { root, path }),
  /** Null when it is still what it was at `unless`. */
  fileRead: (root: string, path: string, unless: string | null) => invoke<C.FileText | null>("file_read", { root, path, unless }),
  fileSave: (root: string, path: string, text: string, stamp: string | null) => invoke<string>("file_save", { root, path, text, stamp }),
  fileCreate: (root: string, path: string, folder: boolean) => invoke<void>("file_create", { root, path, folder }),
  fileRename: (root: string, from: string, to: string) => invoke<void>("file_rename", { root, from, to }),
  fileBrowse: (root: string, path: string) => invoke<void>("file_browse", { root, path }),
  fileRemove: (root: string, path: string) => invoke<void>("file_remove", { root, path }),

  /** With `keep`, for a program that may read it later. */
  attachPath: (path: string, keep = false) => invoke<C.Attachment>("attach_path", { path, keep }),
  attachBytes: (name: string, bytes: ArrayBuffer | Uint8Array, origin: string) =>
    invoke<C.Attachment>("attach_bytes", bytes, { headers: { "x-name": encodeURIComponent(name), "x-origin": encodeURIComponent(origin) } }),
  attachRemove: (id: string) => invoke<void>("attach_remove", { id }),
  attachRead: (id: string, from = 0, count = 128 * 1024 * 1024) => invoke<ArrayBuffer>("attach_read", { id, from, count }),
  attachThumbnail: (id: string, side: number) => invoke<ArrayBuffer>("attach_thumbnail", { id, side }),
  attachDocx: (id: string) => invoke<C.DocBlock[]>("attach_docx", { id }),

  notices: () => invoke<C.Notice[]>("notices"),
  noticeAnswer: (id: string, fingerprint: string, approval: C.Approval) => invoke<void>("notice_answer", { id, fingerprint, approval }),
  noticeReport: (source: C.Source, kind: C.NoticeKind, certainty: C.Certainty, title: string, blockId: string | null) =>
    invoke<C.Notice | null>("notice_report", { source, kind, certainty, title, blockId }),
  noticeDismiss: (id: string) => invoke<void>("notice_dismiss", { id }),
  /** One that is over, or all of them and the news. What asks for something stays. */
  noticesClear: (id: string | null = null) => invoke<void>("notices_clear", { id }),
  noticesSeen: (sessionId: string) => invoke<void>("notices_seen", { sessionId }),

  plansRead: (ids: string[] | null) => invoke<C.Plan[]>("plans_read", { ids }),
  /** False when it was given up. */
  accountSignIn: (agent: string, id: string, share: boolean) => invoke<boolean>("account_sign_in", { agent, id, share }),
  accountGiveUp: (id: string) => invoke<void>("account_give_up", { id }),
  accountRemove: (agent: string, id: string) => invoke<void>("account_remove", { agent, id }),
  termFolders: (known: Record<string, string>) => invoke<Record<string, string>>("term_folders", { known }),
  usageRows: (read: boolean, onProgress: (progress: [done: number, all: number]) => void) => {
    const progress = new Channel<[number, number]>();
    progress.onmessage = onProgress;
    return invoke<C.UsageRow[]>("usage_rows", { read, progress });
  },
  usageForget: () => invoke<void>("usage_forget"),
  voiceLook: () => invoke<C.VoiceLook>("voice_look"),
  /** An empty `mic` is the system's. */
  voiceStart: (language: string, mic: string, onSaid: (said: C.VoiceSaid) => void) => {
    const tell = new Channel<C.VoiceSaid>();
    tell.onmessage = onSaid;
    return invoke<void>("voice_start", { language, mic, tell });
  },
  voiceStop: () => invoke<void>("voice_stop"),
  voiceSettings: (of: "microphone" | "speech" | "language") => invoke<void>("voice_settings", { of }),
  updateDownload: (onProgress: (progress: [number, number]) => void) => {
    const progress = new Channel<[number, number]>();
    progress.onmessage = onProgress;
    return invoke<string>("update_download", { progress });
  },
  updateInstall: () => invoke<void>("update_install"),
  versionsLatest: (ids: string[]) => invoke<Record<string, string>>("versions_latest", { ids }),
  offers: (cwd: string, kind: C.OfferKind) => invoke<C.Offer[]>("offers", { cwd, kind }),
  farLook: (ask: { pane: string; name: string; args: string[]; dir: string | null; last: string | null }) => invoke<C.FarSeen>("far_look", ask),
  langList: () => invoke<C.Listed[]>("lang_list"),
  langFind: (root: string, path: string, id: string) => invoke<C.LangPlace | null>("lang_find", { root, path, id }),
  langStart: (ask: { session: string; root: string; path: string; id: string }, onSaid: (said: C.LangSaid) => void) => {
    const tell = new Channel<C.LangSaid>();
    tell.onmessage = onSaid;
    return invoke<void>("lang_start", { ...ask, tell });
  },
  langSend: (session: string, message: string) => invoke<void>("lang_send", { session, message }),
  langStop: (session: string) => invoke<void>("lang_stop", { session }),
  /** The sessions there are, after ending one if it is said. */
  agentAnswers: (agent: string, account: string, dir: string, conversation: string | null, since: number) => invoke<{ conversation: string; all: C.Answer[] }[]>("agent_answers", { agent, account, dir, conversation, since }),
  /** The ones of that folder where something was written since then. */
  agentConversations: (agent: string, account: string, dir: string, since: number) => invoke<string[]>("agent_conversations", { agent, account, dir, since }),
  agentTalks: (agents: string[]) => invoke<C.Talk[]>("agent_talks", { agents }),
  farSessions: (ask: { pane: string; name: string; args: string[]; end: string | null }) => invoke<C.FarSession[]>("far_sessions", ask),
  sshLook: () => invoke<C.Ssh>("ssh_look"),
  agentsDetect: (versions: boolean) => invoke<C.Cli[]>("agents_detect", { versions }),
};

/** The words of an error, whether it came as text or as a `Failure`. */
export const errorText = (error: unknown): string =>
  typeof error === "string" ? error : ((error as { message?: string })?.message ?? String(error));
