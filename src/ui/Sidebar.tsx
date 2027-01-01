import { Activity, ArchiveRestore, CalendarClock, ChevronDown, ChevronRight, Ellipsis, FolderOpen, Gauge, GitBranch, Hand, List, type LucideIcon, Play, Plus, Server, Settings2, X } from "lucide-react";
import { memo, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Project } from "../lib/contracts";
import { brief, clock, count, until } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { leaving, useGlide } from "../lib/motion";
import { useCompact } from "../lib/room";
import { shortPath } from "../lib/platform";
import { addressOf, type Remote } from "../lib/remote";
import { ACCENTS, sampleOf } from "../lib/theme";
import { accentNames } from "./accents";
import { amountOf, amountText, limitName, mainWindows } from "../lib/usage";
import { brieflyOf, isUnread, needsAnswer, useBells, useNotices } from "../state/attention";
import { hasAgents, hasGit, hasMeter, hasTalks } from "../state/installed";
import { agentOf } from "../state/plans";
import { byName, connect, editRemote, forgetRemote } from "../state/remotes";
import { type Settings, themeOf, useSettings } from "../state/settings";
import { accountOf, currentOf, hasMany, initialsOf, nameOf } from "../state/whose";
import { panesOf } from "../state/layout";
import { newerApp, newerOf } from "../state/versions";
import { activePane, activeProject, askText, canResume, closePane, closeTab, focusPane, forgetProject, launch, moveTab, openDialog, openTab, type Pane, paneTitle, renameTab, restartPane, saveNow, setPrefs, splitPane, useWorkspace, workingSince } from "../state/workspace";
import { keyFor, perform } from "./actions";
import { Divider, IconButton, Mark, ProgressBar, Segmented } from "./bits";
import { Lines } from "./Diff";
import { profileEntries, remoteEntries } from "./entries";
import { doingText } from "./Doing";
import { useDragged } from "./drag";
import { hasSession, PlanLine } from "./Limits";
import { UnreadLight, useUnread } from "./Looks";
import { PaneMark } from "./Marks";
import { type Entry, menuBelow, openMenu } from "./Menu";
import { Edge } from "./Edge";
import { useDoing, useTerm } from "./TopBar";
import { AccountList } from "./Accounts";
import { JobRows } from "./Jobs";
import { PlanCard } from "./Usage";

/** How many there are, in the colour their rows have. Another number comes in as a new one. */
const howMany = <T extends string>(value: T, name: string, Icon: LucideIcon, many = 0) => ({
  value,
  text: many ? `${name} ${many}` : name,
  title: name,
  body: (
    <>
      {/* In its place when the words do not fit. */}
      <Icon size={14} aria-hidden="true" />
      <span className="name">{name}</span>
      {many > 0 && <b key={many} className={`how-many ${value}`}>{many}</b>}
    </>
  ),
});

export function Sidebar() {
  const width = useSettings((s) => s.settings.sidebarWidth);
  const compact = useCompact(useSettings((s) => s.settings.inspector));
  const projects = useWorkspace((s) => s.projects);
  const panes = useWorkspace((s) => s.panes);
  const tabs = useWorkspace((s) => s.tabs);
  const here = useWorkspace((s) => (activePane(s)?.remote ? undefined : activeProject(s)?.id));
  const { open, recent } = useMemo(() => {
    const used = new Set(Object.values(panes).filter((pane) => !pane.remote && !pane.job).map((pane) => pane.projectId));
    // In a fixed order: jumping around with each click would lose whoever is looking.
    const open = projects.filter((one) => used.has(one.id)).sort((a, b) => a.name.localeCompare(b.name));
    return { open, recent: projects.filter((one) => !used.has(one.id)).slice(0, 8) };
  }, [projects, panes]);
  // Only who they are: an agent at work changes what it is doing many times a minute, and that is of its own row.
  const agentIds = useWorkspace((s) => Object.values(s.panes).filter((pane) => !pane.job && (pane.agent || pane.id in s.observed)).map((pane) => pane.id).join(" "));
  const busyIds = useWorkspace((s) => Object.keys(s.panes).filter((id) => workingSince(s, id) !== null).join(" "));
  const asking = useNotices((s) => s.all.filter((n) => n.state === "open" && needsAnswer(n)).map((n) => n.sessionId).join(" "));
  // Without any agent to start, the button is the terminal's.
  const main = useSettings(hasAgents) ? ("agent.launch" as const) : ("tab.new" as const);
  const metered = useSettings(hasMeter);
  const limited = useSettings((s) => plansInUse(s.settings).length > 0);
  const clis = useWorkspace((s) => s.clis);
  const newApp = useSettings((s) => newerApp(s.settings) !== null);
  const news = useSettings((s) => newApp || !!clis?.some((cli) => cli.path && newerOf(cli.id, cli.version, s.settings)));
  const [only, setOnly] = useState<"all" | "waiting" | "working">("all");
  const agents = agentIds.split(" ").flatMap((id) => panes[id] ?? []);
  const waiting = agents.filter((pane) => asking.includes(pane.id));
  const working = agents.filter((pane) => busyIds.split(" ").includes(pane.id) && !waiting.includes(pane));
  // With one agent there is nothing to choose from, and without the buttons nothing says that some are missing.
  const filtered = compact || agents.length < 2 || only === "all" ? null : only === "waiting" ? waiting : working;
  // As they are in the tabs, for the keys that go from one to another to go down the list.
  const places = tabs.flatMap((tab) => panesOf(tab.root));
  const inside = (project: Project) => Object.values(panes).filter((pane) => pane.projectId === project.id && !pane.remote && !pane.job).sort((a, b) => places.indexOf(a.id) - places.indexOf(b.id));
  // Folded, only its name is left. Not where that name is not seen, nor when something is looked for.
  const folded = (project: Project) => !compact && !filtered && !!project.prefs.folded;
  const list = useRef<HTMLDivElement>(null);
  const moving = useRef<number | null>(null);
  const saved = useSettings((s) => s.settings.remotes);
  const jobs = useSettings((s) => s.settings.jobs);
  const order = [...open.map((one) => `${one.id}${folded(one)}`), "|", ...places, "|", ...Object.values(panes).map((one) => `${one.id}${one.projectId}`), "|", ...saved.map((one) => one.id), "|", ...jobs.map((one) => one.id), "|", ...recent.map((one) => one.id), only, compact].join();
  useGlide(list, ".entry, h3", order, { opacity: 0, transform: "translateX(-8px)" });
  return (
    <>
      <nav ref={leaving("left")} className={`sidebar ${compact ? "compact" : ""}`} style={compact ? undefined : { width }} aria-label={t("Proyectos y sesiones", "Projects and sessions")}>
        <header>
          <button type="button" className="new-agent" aria-label={main === "tab.new" ? t("Nueva terminal", "New terminal") : t("Nuevo agente", "New agent")} title={compact ? `${main === "tab.new" ? t("Nueva terminal", "New terminal") : t("Nuevo agente", "New agent")}  ${keyFor(main)}` : keyFor(main)} onClick={() => perform(main)}>
            <Plus size={15} />
            <span>{main === "tab.new" ? t("Nueva terminal", "New terminal") : t("Nuevo agente", "New agent")}</span>
            <kbd>{keyFor(main)}</kbd>
          </button>
          <IconButton label={t("Abrir una carpeta", "Open a folder")} shortcut={keyFor("project.open")} onClick={() => perform("project.open")}>
            <FolderOpen size={15} />
          </IconButton>
          <IconButton label={t("Conectar a un servidor por SSH", "Connect to a server over SSH")} onClick={() => perform("remote.connect")}>
            <Server size={15} />
          </IconButton>
          {/* Of the whole application: what is scheduled belongs to no project. */}
          <IconButton label={t("Programados", "Scheduled")} shortcut={keyFor("job.list")} onClick={() => perform("job.list")}>
            <CalendarClock size={15} />
          </IconButton>
        </header>
        {agents.length > 1 && (
          <Segmented
            label={t("Qué agentes mostrar", "Which agents to show")}
            value={only}
            options={[
              howMany("all", t("Todos", "All"), List),
              howMany("waiting", t("Esperan", "Waiting"), Hand, waiting.length),
              howMany("working", t("Trabajan", "Working"), Activity, working.length),
            ]}
            onChange={setOnly}
          />
        )}
        <div ref={list} className="sidebar-list">
          {filtered?.length === 0 && <p className="empty">{only === "waiting" ? t("Ninguno te espera.", "None is waiting for you.") : t("Ninguno está trabajando.", "None is working.")}</p>}
          {open.filter((project) => !filtered || filtered.some((pane) => pane.projectId === project.id)).map((project) => (
            <section key={project.id} aria-label={project.name}>
              <ProjectRow project={project} active={project.id === here} sessions={filtered ? undefined : inside(project).map((pane) => pane.id).join(" ")} />
              {!folded(project) && (
                <ul>
                  {inside(project)
                    .filter((pane) => !filtered || filtered.includes(pane))
                    .map((pane) => (
                      <SessionRow key={pane.id} pane={pane} compact={compact} movable={!compact && !filtered} />
                    ))}
                </ul>
              )}
            </section>
          ))}
          {!filtered && <Servers compact={compact} />}
          {!filtered && <JobRows compact={compact} />}
          {!compact && !filtered && recent.length > 0 && (
            <section aria-label={t("Recientes", "Recent")}>
              <h3>{t("Recientes", "Recent")}</h3>
              {recent.map((project) => (
                <ProjectRow key={project.id} project={project} active={false} recent />
              ))}
            </section>
          )}
        </div>
        {!compact && <Edge list={list} ids={places} order={order} onAll={filtered ? () => setOnly("all") : undefined} />}
        {metered && <Plans compact={compact} />}
        <footer>
          <button type="button" className="new-agent" title={`${t("Ajustes", "Settings")}  ${keyFor("app.settings")}`} aria-label={t("Ajustes", "Settings")} onClick={() => (news && !newApp ? openDialog({ type: "settings", section: "agents" }) : perform("app.settings"))}>
            <Settings2 size={15} />
            <span>{t("Ajustes", "Settings")}</span>
            {news && <i className="news" role="img" aria-label={t("Hay versiones nuevas", "There are new versions")} title={t("Hay versiones nuevas", "There are new versions")} />}
          </button>
          <IconButton label={t("Terminales cerradas", "Closed terminals")} shortcut={keyFor("layout.closed")} onClick={() => perform("layout.closed")}>
            <ArchiveRestore size={15} />
          </IconButton>
          {metered && !limited && (
            <IconButton label={t("Consumo", "Usage")} onClick={() => perform("usage.show")}>
              <Gauge size={15} />
            </IconButton>
          )}
        </footer>
      </nav>
      <Divider
        dir="row"
        label={t("Ancho del panel lateral", "Sidebar width")}
        value={width}
        onMove={(delta) => {
          // While it is dragged only the page knows it: what is kept changes once, when it is let go.
          const wide = (moving.current = Math.min(420, Math.max(160, (moving.current ?? width) + delta)));
          const side = list.current?.closest<HTMLElement>(".sidebar");
          if (side) side.style.width = `${wide}px`;
        }}
        onDone={() => {
          if (moving.current !== null) useSettings.getState().set("sidebarWidth", moving.current);
          moving.current = null;
        }}
      />
    </>
  );
}

/** With its `sessions` it folds and unfolds them, and folded it says what they are up to. */
const ProjectRow = memo(function ProjectRow({ project, active, recent = false, sessions: ids }: { project: Project; active: boolean; recent?: boolean; sessions?: string }) {
  const sessions = ids?.split(" ");
  const folded = !!sessions && !!project.prefs.folded;
  const { state, label: doing } = useDoing(folded ? sessions : []);
  const news = state === "asks" || state === "failed" || state === "done";
  const marked = useUnread(state === "done");
  const fold = (folded: boolean, all = false) => {
    for (const one of all ? useWorkspace.getState().projects : [project]) if (!!one.prefs.folded !== folded) setPrefs(one.id, { folded });
  };
  // What is opened in it is to be seen.
  const start = (opening: Parameters<typeof openTab>[0]) => (fold(false), void openTab(opening));
  const waiting = useNotices((s) => s.all.filter((n) => n.state === "open" && n.projectId === project.id && needsAnswer(n)).length);
  // The sessions of a project are in its repository: any of them says on which branch it is.
  const git = useWorkspace((s) => Object.values(s.panes).filter((pane) => pane.projectId === project.id).map((pane) => s.git[pane.id]?.info).find((info) => info?.root === project.path));
  const open = () => {
    const pane = Object.values(useWorkspace.getState().panes).find((one) => one.projectId === project.id && !one.remote && !one.job);
    if (pane) focusPane(pane.id);
    else void openTab({ cwd: project.path });
  };
  const accent = (value: string | undefined) => setPrefs(project.id, { accent: value });
  const names = accentNames();
  const colorOf = (id: string) => sampleOf(id, themeOf(useSettings.getState()));
  const entries = (): Entry[] => [
    { label: t("Nueva pestaña aquí", "New tab here"), run: () => start({ cwd: project.path }) },
    { label: t("Ver los archivos", "See the files"), run: () => (open(), useWorkspace.setState({ inspectorTab: "files" }), useSettings.getState().set("inspector", true)) },
    ...(hasAgents() ? [{ label: t("Iniciar un agente aquí…", "Start an agent here…"), run: () => openDialog({ type: "agent", root: project.path }) }] : []),
    ...(hasTalks() ? [{ label: t("Conversaciones anteriores…", "Past conversations…"), run: () => openDialog({ type: "talks", project: project.id }) }] : []),
    {
      label: t("Cambiar nombre…", "Rename…"),
      run: () =>
        void askText({ title: t("Nombre del proyecto", "Project name"), label: t("Nombre", "Name"), value: project.name, action: t("Guardar", "Save") }).then((name) => name?.trim() && setPrefs(project.id, {}, name.trim())),
    },
    ...(sessions
      ? [
          "-" as const,
          { label: folded ? t("Desplegar", "Expand") : t("Plegar", "Collapse"), run: () => fold(!folded) },
          { label: t("Plegar todos", "Collapse all"), run: () => fold(true, true) },
          { label: t("Desplegar todos", "Expand all"), run: () => fold(false, true) },
        ]
      : []),
    "-",
    {
      label: t("Color", "Colour"),
      color: colorOf(project.prefs.accent ?? useSettings.getState().settings.accent),
      inside: [
        { label: t("El general", "The general one"), color: colorOf(useSettings.getState().settings.accent), checked: !project.prefs.accent, run: () => accent(undefined) },
        "-",
        ...ACCENTS.map((one) => ({ label: names[one.id], color: colorOf(one.id), checked: project.prefs.accent === one.id, run: () => accent(one.id) })),
      ],
    },
    "-",
    {
      label: t("Olvidar el proyecto", "Forget project"),
      danger: true,
      disabled: Object.values(useWorkspace.getState().panes).some((one) => one.projectId === project.id),
      run: () => void forgetProject(project.id),
    },
  ];
  return (
    <div className={`entry ${active ? "active" : ""} ${folded ? "folded" : ""} ${state === "done" ? "unread" : ""}`} data-project={project.id} data-news={news || undefined} {...marked}>
      <UnreadLight unread={state === "done"} />
      <button
        type="button"
        className={`project ${active ? "active" : ""} ${recent ? "recent" : ""}`}
        title={shortPath(project.path)}
        aria-expanded={sessions ? !folded : undefined}
        onClick={sessions ? () => fold(!folded) : open}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, entries());
        }}
      >
        {sessions && (
          <span className={`who folds ${state}`} title={doing || undefined}>
            {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </span>
        )}
        <span className="name">{project.name}</span>
        {folded && news && <small className={`says ${state}`}>{doing}</small>}
        {folded && <span className="count" aria-label={[t(`${sessions.length} sesiones`, count(sessions.length, "session")), doing].filter(Boolean).join(", ")}>{sessions.length}</span>}
        {git && (
          <small className="on" title={git.changes > 0 ? t(`${git.branch}, con ${git.changes} sin confirmar`, `${git.branch}, ${git.changes} uncommitted`) : git.branch}>
            <GitBranch size={11} />
            <span>{git.branch}</span>
            {git.changes > 0 && <i />}
          </small>
        )}
        {waiting > 0 && (
          <span className="badge" aria-label={t(`${waiting} por responder`, `${waiting} to answer`)}>
            {waiting}
          </span>
        )}
      </button>
      <span className="entry-tools">
        <IconButton label={t(`Nueva terminal en ${project.name}`, `New terminal in ${project.name}`)} onClick={() => start({ cwd: project.path })}>
          <Plus size={14} />
        </IconButton>
        <IconButton label={t(`Elegir el shell para ${project.name}`, `Choose the shell for ${project.name}`)} onClick={(e) => void menuBelow(e.currentTarget, profileEntries((profile) => start({ cwd: project.path, profile }), project.path))}>
          <ChevronDown size={13} />
        </IconButton>
        <IconButton label={t(`Más acciones de ${project.name}`, `More actions for ${project.name}`)} onClick={(e) => void menuBelow(e.currentTarget, entries())}>
          <Ellipsis size={14} />
        </IconButton>
      </span>
    </div>
  );
});

/** The connections there are and the ones that are saved, each in its place by its name: connecting moves nothing. */
function Servers({ compact }: { compact: boolean }) {
  const remotes = useSettings((s) => s.settings.remotes);
  const panes = useWorkspace((s) => s.panes);
  const open = Object.values(panes).filter((pane) => pane.remote && !pane.job);
  const closed = compact ? [] : remotes.filter((one) => !open.some((pane) => pane.remote?.id === one.id));
  const all = [...open.map((pane) => ({ name: pane.title ?? pane.profile.name, pane, saved: null })), ...closed.map((saved) => ({ name: saved.name, pane: null, saved }))].sort(byName);
  if (all.length === 0) return null;
  return (
    <section aria-label={t("Servidores", "Servers")}>
      <h3>{t("Servidores", "Servers")}</h3>
      <ul>{all.map(({ pane, saved }) => (pane ? <SessionRow key={pane.id} pane={pane} compact={compact} /> : <SavedRow key={saved.id} remote={saved} />))}</ul>
    </section>
  );
}
function SavedRow({ remote }: { remote: Remote }) {
  const entries = (): Entry[] => [
    { label: t("Conectar", "Connect"), run: () => void connect(remote) },
    { label: t("Conectar a la derecha", "Connect to the right"), run: () => void connect(remote, "row") },
    "-",
    { label: t("Editar…", "Edit…"), run: () => editRemote(remote) },
    { label: t("Duplicar…", "Duplicate…"), run: () => editRemote({ ...remote, id: undefined, name: t(`${remote.name} (copia)`, `${remote.name} (copy)`) }) },
    "-",
    { label: t("Quitar", "Remove"), danger: true, run: () => forgetRemote(remote) },
  ];
  return (
    <li className="entry">
      <button
        type="button"
        className="session saved"
        title={addressOf(remote)}
        onClick={() => void connect(remote)}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, entries());
        }}
      >
        <span className="who shell">
          <Server size={14} aria-hidden="true" />
        </span>
        <span className="name">{remote.name}</span>
      </button>
      <span className="entry-tools">
        <IconButton label={t(`Más acciones de ${remote.name}`, `More actions for ${remote.name}`)} onClick={(e) => void menuBelow(e.currentTarget, entries())}>
          <Ellipsis size={14} />
        </IconButton>
      </span>
    </li>
  );
}

type Doing = "asks" | "failed" | "working" | "done" | "rang" | "idle";
/** Who it is, and under it what it is doing or did last. A shell that has not run anything takes one line. */
export const SessionRow = memo(function SessionRow({ pane, compact, movable = false }: { pane: Pane; compact: boolean; movable?: boolean }) {
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const [shift, setShift] = useState(0);
  const rang = useBells((s) => !!s[pane.id]?.unseen);
  // The name given to a tab of one terminal is the name of that terminal.
  const alone = useWorkspace((s) => s.tabs.find((tab) => tab.root.type === "pane" && tab.root.pane === pane.id));
  // The ones of a split go together: each says it to the one that follows.
  const joined = useWorkspace((s) => {
    const ids = panesOf(s.tabs.find((tab) => panesOf(tab.root).includes(pane.id))?.root ?? { type: "pane", pane: pane.id }).filter((id) => s.panes[id]?.projectId === pane.projectId && !s.panes[id].remote);
    const at = ids.indexOf(pane.id);
    return ids.length < 2 || pane.remote ? "" : at === 0 ? "first" : at === ids.length - 1 ? "last" : "between";
  });
  const view = useTerm(pane.id);
  const held = useDragged((s) => s?.over === pane.id);
  const status = useWorkspace((s) => s.statuses[pane.id]);
  const working = useWorkspace((s) => workingSince(s, pane.id));
  const front = useWorkspace((s) => s.tabs.find((tab) => tab.id === s.active)?.focused === pane.id);
  const notice = useNotices((s) => {
    const mine = s.all.filter((n) => n.state === "open" && n.sessionId === pane.id);
    return mine.some(needsAnswer) ? "asks" : mine.some((n) => n.kind === "failed") ? "failed" : isUnread(mine, pane.id) ? "done" : null;
  });
  const asked = useNotices((s) => s.all.find((n) => n.state === "open" && n.sessionId === pane.id && needsAnswer(n)));
  const before = useNotices((s) => s.all.findLast((n) => n.sessionId === pane.id && n.state === "resolved"));
  const agent = agentOf(pane);
  // The servers an agent starts and stops are not what somebody looks for in its row.
  const ports = useWorkspace((s) => (agent ? undefined : s.ports[pane.id]));
  const whose = useSettings((s) => (agent && !pane.remote && hasMany(agent, s.settings) ? nameOf(agent, accountOf(pane, agent, s.settings), s.settings) : null));
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const over = view.phase === "exited" || view.phase === "failed";
  // At work again, what it finished before is no longer the news.
  const busy = working !== null && !over;
  const state: Doing = notice === "done" && busy ? "working" : notice ?? (busy ? "working" : status?.state === "failed" ? "failed" : rang ? "rang" : "idle");
  const marked = useUnread(state === "done");
  useEffect(() => {
    if (!agent && !view.busy) return;
    const timer = setInterval(tick, state === "working" || (!agent && view.busy) ? 1000 : 30_000);
    return () => clearInterval(timer);
  }, [agent, state, view.busy]);
  const project = useWorkspace((s) => s.projects.find((one) => one.id === pane.projectId)?.name);
  // Under its project, a shell sitting in the project's folder is told by which shell it is.
  // What somebody called it is its name, even if it is the one of the project.
  const given = pane.title ?? alone?.title;
  const title = given ?? paneTitle(pane, view.title);
  const name = !given && title === project ? pane.profile.name : title;
  const last = agent ? undefined : (view.busy ?? view.blocks.at(-1));
  const far = pane.remote;
  const phase = far?.copy && over ? t("Falló", "Failed") : far && (over || view.phase === "restored") ? t("Sin conexión", "Not connected") : view.phase === "restored" ? t("Sin iniciar", "Not started") : over ? t("Terminó", "Ended") : "";
  const wrote = status?.edits.reduce((sum, one) => [sum[0] + one.added, sum[1] + one.removed], [0, 0]);
  const says =
    phase ||
    (state === "asks"
      ? asked?.request ? t(`Pide: ${asked.request.action}`, `Asks: ${asked.request.action}`) : asked?.title || t("Te espera", "Waiting for you")
      : state === "working"
        ? status?.doing ? doingText(status.doing) : status ? status.task || t("Pensando", "Thinking") : t("Trabajando", "Working")
        : state === "failed"
          ? t("Algo falló", "Something failed")
          : state === "done"
            ? t("Sin leer", "Unread")
            : before
              ? status ? brieflyOf(before) : `${brieflyOf(before)} · ${clock(before.createdAt)}`
              : status?.runId
                ? t("A la espera de un mensaje", "Waiting for a message")
                : t("En uso", "In use"));
  const resumes = view.phase === "restored" && canResume(pane);
  // An agent typed in a shell goes by what it says it is doing, and until it says something, by what was typed.
  const named = name !== pane.profile.name && name !== paneTitle(pane, "") && !/^[~/]/.test(name);
  const label = agent && !pane.agent && !given && !named ? view.busy?.command.split("\n")[0] : name;
  const start = view.phase === "restored" ? () => launch(pane, true, resumes) : over ? () => void restartPane(pane.id) : null;
  const beside = (dir: "row" | "column") => {
    focusPane(pane.id, false);
    void splitPane(dir, {}, pane.id);
  };
  const rename = async () => {
    const said = await askText({ title: t("Nombre de la sesión", "Session name"), label: t("Nombre", "Name"), value: pane.title ?? label ?? "", action: t("Guardar", "Save") });
    if (said === null || (!pane.title && said === label)) return;
    // Empty gives it back the name it had. It may have been closed meanwhile.
    useWorkspace.setState((s) => (s.panes[pane.id] ? { panes: { ...s.panes, [pane.id]: { ...s.panes[pane.id], title: said.trim() || null } } } : {}));
    if (alone?.title) renameTab(alone.id, null);
    void saveNow();
  };
  const entries = (): Entry[] => [
    { label: t("Cambiar nombre…", "Rename…"), run: () => void rename() },
    ...(start ? [{ label: far?.copy ? t("Reintentar", "Try again") : far ? (over ? t("Reconectar", "Reconnect") : t("Conectar", "Connect")) : over ? t("Abrir de nuevo", "Open again") : resumes ? t("Continuar la conversación", "Continue the conversation") : t("Iniciar", "Start"), run: start }] : []),
    ...(resumes ? [{ label: t("Empezar otra", "Start a new one"), run: () => launch(pane) }] : []),
    ...(ports ?? []).map((port) => ({ label: t(`Abrir localhost:${port}`, `Open localhost:${port}`), run: () => void ipc.openExternal(`http://localhost:${port}`) })),
    "-",
    ...(far
      ? remoteEntries(pane)
      : [
          { label: t("Dividir a la derecha", "Split right"), run: () => beside("row") },
          { label: t("Dividir hacia abajo", "Split down"), run: () => beside("column") },
          { label: t("Nueva pestaña aquí", "New tab here"), run: () => void openTab({ cwd: view.cwd || pane.cwd }) },
          "-" as const,
          ...(hasGit() ? [{ label: t("Ver los cambios", "See changes"), run: () => (focusPane(pane.id, false), perform("changes.show")) }] : []),
          { label: t("Copiar la ruta", "Copy path"), run: () => void navigator.clipboard.writeText(view.cwd || pane.cwd) },
        ]),
    "-",
    { label: agent ? t("Cerrar el agente", "Close agent") : t("Cerrar", "Close"), danger: true, run: () => void closePane(pane.id) },
  ];
  /** Its tab goes to where it was left, among the ones of its project. */
  const leave = (row: Element, y: number) => {
    const { tabs } = useWorkspace.getState();
    const tabOf = (id: string | undefined) => tabs.find((tab) => panesOf(tab.root).includes(id ?? ""));
    const own = tabOf(pane.id);
    const others = [...(row.closest("ul")?.querySelectorAll<HTMLElement>("[data-session]") ?? [])].filter((one) => tabOf(one.dataset.session) !== own);
    if (!own || others.length === 0) return;
    const next = others.find((one) => one.getBoundingClientRect().top + one.offsetHeight / 2 > y);
    const rest = tabs.filter((tab) => tab !== own);
    const near = tabOf((next ?? others[others.length - 1]).dataset.session);
    if (near) moveTab(own.id, rest.indexOf(near) + (next ? 0 : 1));
  };
  const since = working ?? (status ? status.lastActivity : (view.busy?.startedAt ?? null));
  const tall = agent !== null || last !== undefined;
  const heard = ports && ports.length > 0 && <span className="ports" title={ports.map((port) => t(`Servidor en localhost:${port}`, `Server on localhost:${port}`)).join("\n")}>{ports.slice(0, 2).map((port) => `:${port}`).join(" ")}{ports.length > 2 ? "…" : ""}</span>;
  return (
    <li
      data-session={pane.id}
      data-news={state === "asks" || state === "failed" || state === "done" || undefined}
      {...marked}
      className={`${held ? "taking " : ""}${shift ? "dragging " : ""}entry ${front ? "active" : ""} ${state === "done" ? "unread" : ""}`}
      style={shift ? { transform: `translateY(${shift}px)` } : undefined}
    >
      <UnreadLight unread={state === "done"} />
      {front && <Mark group="sessions" />}
      {joined && !compact && <i className={`joined ${joined}`} title={t("En la misma pestaña", "In the same tab")} />}
      {view.progress && <ProgressBar progress={view.progress} />}
      <button
        type="button"
        className={`session ${front ? "active" : ""} ${agent ? "agent" : ""} ${tall ? "tall" : ""}`}
        aria-current={front}
        aria-label={compact ? label : undefined}
        title={compact ? [label, agent ? says : last?.command.split("\n")[0]].filter(Boolean).join(" · ") : status?.task || last?.command || far?.at || undefined}
        onPointerDown={(e) => {
          drag.current = movable && e.button === 0 ? { y: e.clientY, moved: false } : null;
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const by = e.clientY - drag.current.y;
          if (!drag.current.moved && Math.abs(by) < 6) return;
          if (!drag.current.moved) e.currentTarget.setPointerCapture(e.pointerId);
          drag.current.moved = true;
          setShift(by);
        }}
        onPointerUp={(e) => {
          setShift(0);
          if (drag.current?.moved) leave(e.currentTarget, e.clientY);
          else drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
          setShift(0);
        }}
        // With the button in the middle, as in a tab.
        onAuxClick={(e) => e.button === 1 && void (alone ? closeTab(alone.id) : closePane(pane.id))}
        onClick={() => {
          // What was dragged is not also pressed.
          if (!drag.current?.moved) focusPane(pane.id);
          drag.current = null;
        }}
        onDoubleClick={() => void rename()}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, entries());
        }}
      >
        <span className={`who ${agent || notice || state === "rang" ? state : ""} ${agent ? "" : far && view.phase === "running" ? "live" : "shell"}`}>
          <PaneMark pane={pane} size={tall ? 16 : 14} />
        </span>
        <span className="name">{label}</span>
        {agent ? (
          <>
            <small className={`says ${state}`}>{whose && `${whose} · `}{says}</small>
            <small className="since">
              {wrote && wrote[0] + wrote[1] > 0 && <Lines added={wrote[0]} removed={wrote[1]} />}
              {since && !phase ? brief(Date.now() - since) : ""}
            </small>
          </>
        ) : last ? (
          <>
            <small className={`says ${!view.busy && last.exit ? "failed" : ""}`}>{phase || last.command.split("\n")[0]}</small>
            <small className="since">
              {heard}
              {view.busy ? brief(Date.now() - view.busy.startedAt) : last.exit ? t(`error ${last.exit}`, `error ${last.exit}`) : ""}
            </small>
          </>
        ) : (
          <small>{phase || heard}</small>
        )}
      </button>
      <span className="entry-tools">
        {start && (
          <IconButton label={far ? t(`Conectar con ${label}`, `Connect to ${label}`) : over ? t(`Abrir de nuevo ${label}`, `Open ${label} again`) : t(`Iniciar ${label}`, `Start ${label}`)} onClick={start}>
            <Play size={13} />
          </IconButton>
        )}
        <IconButton label={t(`Más acciones de ${label}`, `More actions for ${label}`)} onClick={(e) => void menuBelow(e.currentTarget, entries())}>
          <Ellipsis size={14} />
        </IconButton>
        <IconButton label={t(`Cerrar ${label}`, `Close ${label}`)} onClick={() => void closePane(pane.id)}>
          <X size={14} />
        </IconButton>
      </span>
    </li>
  );
});

/** One for each agent: of the account that is used now. */
const plansInUse = (all: Settings) =>
  [...new Set(all.plans.filter((plan) => plan.limits.length > 0 || hasMany(plan.id, all)).map((plan) => plan.id))].flatMap((id) => {
    const mine = all.plans.filter((plan) => plan.id === id);
    const now = mine.find((plan) => plan.account === currentOf(id, all));
    return now ? [now] : mine.length > 0 ? [{ ...mine[0], account: currentOf(id, all), plan: null, limits: [], problem: null }] : [];
  });
/** How much is left of each subscription, always in sight. Pointing at one says all its limits; pressing it, the accounts of
 *  that agent, and the way to the whole view. */
function Plans({ compact }: { compact: boolean }) {
  const all = useSettings((s) => s.settings);
  // Made of marks there is no room for a name or a number.
  const look = compact && all.limitLook !== "rings" ? "bars" : all.limitLook;
  const [seen, setSeen] = useState<{ id: string; left: number; bottom: number } | null>(null);
  const [open, setOpen] = useState<{ id: string; left: number; bottom: number } | null>(null);
  const known = plansInUse(all);
  // Over the row, so that the others stay in sight.
  const over = (id: string, tile: HTMLElement) => {
    const box = tile.closest(".plan-box")!.getBoundingClientRect();
    return { id, left: box.left, bottom: window.innerHeight - box.top + 8 };
  };
  if (known.length === 0) return null;
  const both = hasSession(known);
  const peek = open ? undefined : known.find((plan) => plan.id === seen?.id);
  return (
    <div className="plan-box" data-look={look} data-both={both || undefined} role="group" aria-label={t("Consumo", "Usage")}>
      {known.map((plan) => {
        const windows = mainWindows(plan);
        const summary = windows.map((limit) => {
          const again = limit.resetsAt ? t(` · se renueva en ${until(limit.resetsAt - Date.now())}`, ` · renews in ${until(limit.resetsAt - Date.now())}`) : "";
          return `${limitName(limit)}: ${amountText(Math.round(amountOf(limit.used, all.limitShows)), all.limitShows)}${again}`;
        });
        const name = hasMany(plan.id, all) ? nameOf(plan.id, plan.account, all) : null;
        return (
          <button
            key={plan.id}
            type="button"
            className="plan-left"
            aria-haspopup="dialog"
            aria-expanded={open?.id === plan.id}
            aria-label={[plan.name, name, ...summary].filter(Boolean).join(", ")}
            onPointerEnter={(e) => setSeen(over(plan.id, e.currentTarget))}
            onPointerLeave={() => setSeen(null)}
            onFocus={(e) => e.currentTarget.matches(":focus-visible") && setSeen(over(plan.id, e.currentTarget))}
            onBlur={() => setSeen(null)}
            onClick={(e) => {
              const at = over(plan.id, e.currentTarget);
              setSeen(null);
              setOpen((was) => (was?.id === plan.id ? null : at));
            }}
          >
            <PlanLine plan={plan} look={look} both={both} compact={compact} whose={name && initialsOf(plan.id, plan.account, all)} />
          </button>
        );
      })}
      {seen &&
        peek &&
        createPortal(
          <div className="plan-peek" aria-hidden="true" style={{ left: seen.left, bottom: seen.bottom }}>
            <PlanCard plan={peek} />
          </div>,
          document.body,
        )}
      {open && <AccountList key={open.id} agent={open.id} at={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
