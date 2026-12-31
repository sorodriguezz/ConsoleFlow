import {
  ArchiveRestore, Bell, BookOpen, Bookmark, Bot, CalendarClock, Columns2, CornerUpLeft, FileSearch, Files, Focus, Folder, FolderOpen, Gauge, GitCommitHorizontal, GitCompare, History, Info, Keyboard, KeyRound, LayoutGrid, ListCollapse, ListFilter, LogOut, type LucideIcon, Maximize2, MessageSquareQuote, Mic, MessagesSquare, PanelLeft, PanelRight, Paperclip, PenLine, Plus, RotateCw, Rows2, Save, Search, Server, Settings2,
  SquareTerminal, SunMoon, TextSearch, X,
} from "lucide-react";
import { t } from "../lib/i18n";
import { type Action, ACTIONS } from "../lib/keys";
import { addressOf } from "../lib/remote";
import { shortPath } from "../lib/platform";
import { needsAnswer, useNotices } from "../state/attention";
import { isPossible } from "../state/installed";
import { panesOf } from "../state/layout";
import { byName, connect } from "../state/remotes";
import { settings } from "../state/settings";
import { activePane, activeTab, focusPane, openDialog, openTab, paneTitle, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { actionName, keyFor, perform } from "./actions";
import { shellsInOrder } from "./entries";
import { PaneMark } from "./Marks";
import { sections } from "./Settings";

/** What the palette offers. Before anything is typed, only what makes sense now, by what it is for; what is moved
 *  around with keys (the next tab, the size of the letter) and the rest is found by typing. */
export interface Row {
  id: string;
  name: string;
  detail?: string;
  key?: string;
  mono?: boolean;
  icon?: React.ReactNode;
  group?: string;
  /** Only when it is searched for. */
  quiet?: boolean;
  /** Takes it out of the list, which stays open. */
  forget?: { label: string; run: () => void };
  run: (event: { meta: boolean }) => void;
}

const ICONS: Partial<Record<Action, LucideIcon>> = {
  "tab.new": Plus,
  "tab.newWith": SquareTerminal,
  "remote.connect": Server,
  "agent.launch": Bot,
  "agent.past": MessagesSquare,
  "agent.prompts": MessageSquareQuote,
  "project.open": FolderOpen,
  "file.find": FileSearch,
  "file.search": TextSearch,
  "changes.past": GitCommitHorizontal,
  "history.search": History,
  "flow.timeline": History,
  "flow.replay": RotateCw,
  "flow.workspaceExport": LayoutGrid,
  "flow.workspaceImport": LayoutGrid,
  "command.saved": Bookmark,
  "job.list": CalendarClock,
  "secret.list": KeyRound,
  "pane.together": Keyboard,
  "block.filter": ListFilter,
  "layout.restore": CornerUpLeft,
  "layout.closed": ArchiveRestore,
  "layout.open": LayoutGrid,
  "layout.save": Save,
  "attention.next": Bell,
  "attention.show": Bell,
  "pane.splitRight": Columns2,
  "pane.splitDown": Rows2,
  "pane.maximize": Maximize2,
  "pane.restart": RotateCw,
  "pane.close": X,
  "terminal.find": Search,
  "draft.edit": PenLine,
  "voice.toggle": Mic,
  "file.attach": Paperclip,
  "reader.toggle": BookOpen,
  "view.files": Files,
  "changes.show": GitCompare,
  "usage.show": Gauge,
  "view.sidebar": PanelLeft,
  "view.inspector": PanelRight,
  "view.focus": Focus,
  "view.folded": ListCollapse,
  "view.theme": SunMoon,
  "app.settings": Settings2,
  "app.about": Info,
  "app.quit": LogOut,
};
const icon = (One: LucideIcon) => <One size={15} aria-hidden="true" />;

export function paletteRows(): Row[] {
  const { panes, projects, closed, layouts } = useWorkspace.getState();
  const here = activePane();
  const tab = activeTab();
  const several = tab !== undefined && panesOf(tab.root).length > 1;
  const asked = useNotices.getState().all.some((n) => n.state === "open" && needsAnswer(n));
  const act = (group: string, actions: Action[], when: Partial<Record<Action, boolean>> = {}): Row[] =>
    actions.filter(isPossible).map((action) => ({ id: action, name: actionName(action), key: keyFor(action), group, quiet: when[action] === false, icon: icon(ICONS[action] ?? SquareTerminal), run: () => perform(action) }));
  const hidden = (group: string, ...actions: Action[]) => act(group, actions, Object.fromEntries(actions.map((one) => [one, false])));

  const open = t("Abrir", "Open");
  const sessions = t("Ir a una sesión", "Go to a session");
  const terminal = t("Esta terminal", "This terminal");
  const view = t("Ver", "View");
  const servers = t("Servidores", "Servers");
  const recent = t("Proyectos", "Projects");
  const app = "ConsoleFlow";
  const used = new Set(Object.values(panes).filter((pane) => !pane.remote && !pane.job).map((pane) => pane.projectId));
  const away = projects.filter((project) => !used.has(project.id)).map((project) => project.id);
  const rows: Row[] = [
    // Somebody is waiting: before anything else.
    ...act(sessions, ["attention.next"], { "attention.next": asked }),
    ...Object.values(panes).map((pane) => ({
      id: pane.id,
      name: `${t("Ir a", "Go to")} ${paneTitle(pane, terms.get(pane.id)?.snapshot().title ?? "")}`,
      // Two in the same folder have the same name.
      detail: pane.remote ? `SSH · ${pane.remote.at}` : `${pane.profile.name} · ${shortPath(terms.get(pane.id)?.snapshot().cwd || pane.cwd)}`,
      group: sessions,
      quiet: pane.id === here?.id,
      icon: <PaneMark pane={pane} size={15} />,
      run: () => focusPane(pane.id),
    })),
    ...act(open, ["tab.new", "tab.newWith", "remote.connect", "agent.launch", "agent.prompts", "agent.past", "project.open", "file.find", "file.search", "command.saved", "job.list", "secret.list", "history.search", "layout.restore", "layout.closed", "layout.open"], { "layout.restore": closed.length > 0, "layout.closed": closed.length > 0, "layout.open": layouts.length > 0 }),
    ...shellsInOrder().map(({ profile }) => ({ id: `shell ${profile.id}`, name: t(`Nueva terminal con ${profile.name}`, `New terminal with ${profile.name}`), detail: profile.program, group: open, quiet: true, icon: icon(SquareTerminal), run: () => void openTab({ profile }) })),
    ...[...settings().remotes].sort(byName).map((one, at) => ({ id: `remote ${one.id}`, name: t(`Conectar con ${one.name}`, `Connect to ${one.name}`), detail: addressOf(one), group: servers, quiet: at >= 5, icon: icon(Server), run: () => void connect(one) })),
    ...act(terminal, ["pane.splitRight", "pane.splitDown", "pane.maximize", "pane.together", "terminal.find", "block.filter", "flow.lens", "flow.handoff", "flow.watch", "flow.timeline", "flow.replay", "flow.workspaceExport", "flow.workspaceImport", "draft.edit", "voice.toggle", "file.attach", "reader.toggle", "pane.restart", "pane.close"], { "pane.maximize": several, "pane.together": several, "block.filter": (terms.get(here?.id ?? "")?.snapshot().blocks.length ?? 0) > 0 }),
    ...hidden(terminal, "terminal.clear", "pane.next", "pane.previous", "pane.equalize", "tab.next", "tab.previous", "layout.save", "block.previous", "block.next", "block.previousFailed", "block.attachError", "file.openUnderCursor"),
    ...act(view, ["view.files", "changes.show", "changes.past", "attention.show", "usage.show", "view.sidebar", "view.inspector", "view.focus", "view.theme"]),
    ...hidden(view, "view.blocks", "view.folded", "zoom.in", "zoom.out", "zoom.reset"),
    ...projects.map((project) => ({ id: project.id, name: `${t("Abrir", "Open")} ${project.name}`, detail: shortPath(project.path), group: recent, quiet: !away.slice(0, 5).includes(project.id), icon: icon(Folder), run: () => void openTab({ cwd: project.path }) })),
    ...act(app, ["app.settings", "app.about", "app.quit"]),
    ...hidden(app, "window.close"),
    ...sections().map(({ id, name }) => ({ id: `settings ${id}`, name: `${t("Ajustes", "Settings")}: ${name}`, group: app, quiet: true, icon: icon(Settings2), run: () => openDialog({ type: "settings", section: id }) })),
  ];
  // Nothing that has a name is left without being found.
  const left = (Object.keys(ACTIONS) as Action[]).filter((action) => action !== "app.palette" && !rows.some((row) => row.id === action));
  return [...rows, ...hidden(app, ...left)];
}
