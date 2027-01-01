import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "../lib/i18n";
import { type News, useNews } from "../state/attention";
import { panesOf } from "../state/layout";
import { agentOf } from "../state/plans";
import { awayOf, focusPane, paneTitle, tabsInOrder, useWorkspace, workingSince } from "../state/workspace";
import { UnreadLight, useUnread } from "./Looks";
import { PaneMark } from "./Marks";
import { SessionRow } from "./Sidebar";
import { useTerm } from "./TopBar";

/** How many are named above. The rest are counted: the bar would fill up again. */
const NAMED = 2;
const SAYS = {
  asks: () => t("espera tu respuesta", "waiting for you"),
  failed: () => t("algo falló", "something failed"),
  done: () => t("sin leer", "unread"),
};

/** The terminals with nothing of theirs in sight. What ends in one, or waits there, comes up by its name; all of them are
 *  in a list. `quiet` is for where there is nothing above: it is only there when there is something to say. */
export function Away({ quiet = false }: { quiet?: boolean }) {
  const ids = useWorkspace((s) => awayOf(s).join(" ")).split(" ").filter(Boolean);
  const news = useNews(ids);
  const working = useWorkspace((s) => ids.some((id) => workingSince(s, id) !== null));
  const open = useWorkspace((s) => s.awayOpen);
  const button = useRef<HTMLButtonElement>(null);
  const named = news.slice(0, NAMED);
  const rest = news.slice(NAMED);
  const asks = rest.some((one) => one.state === "asks");
  const unread = rest.length > 0 && !asks;
  const marked = useUnread(unread);
  const gone = ids.length === 0 || (quiet && news.length === 0);
  // Without its button the list would come back by itself the next time.
  useEffect(() => {
    if (gone) useWorkspace.setState({ awayOpen: false });
  }, [gone]);
  useEffect(() => () => useWorkspace.setState({ awayOpen: false }), []);
  if (gone) return null;
  const says = rest.length > 0 ? (asks ? t(`+${rest.length} por ver`, `+${rest.length} to see`) : t(`+${rest.length} sin leer`, `+${rest.length} unread`)) : t(`${ids.length} más`, `${ids.length} more`);
  return (
    <div className={`unseen ${quiet ? "quiet" : ""}`} role="group" aria-label={t("Terminales que no están a la vista", "Terminals that are not in sight")}>
      {named.map((one) => (
        <Named key={one.id} news={one} />
      ))}
      <button
        ref={button}
        type="button"
        className={`others ${asks ? "needs" : unread ? "unread" : ""}`}
        {...marked}
        data-away
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t(`Las otras terminales: ${says}`, `The other terminals: ${says}`)}
        title={t("Ver las otras terminales", "See the other terminals")}
        onClick={() => useWorkspace.setState({ awayOpen: !open })}
      >
        <UnreadLight unread={unread} />
        {working && rest.length === 0 && <i className="at-work" aria-hidden="true" />}
        <span className="name">{says}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && <AwayList ids={ids} first={news[0]?.id} button={button} />}
    </div>
  );
}

function Named({ news: { id, state } }: { news: News }) {
  const pane = useWorkspace((s) => s.panes[id]);
  const tab = useWorkspace((s) => s.tabs.find((one) => panesOf(one.root).includes(id)));
  const project = useWorkspace((s) => (pane && !pane.remote ? s.projects.find((one) => one.id === pane.projectId)?.name : undefined));
  const view = useTerm(id);
  const marked = useUnread(state === "done");
  if (!pane || !tab) return null;
  const title = (tab.root.type === "pane" ? tab.title : null) ?? paneTitle(pane, view.title);
  return (
    <div className={`tab far ${state === "done" ? "unread" : `needs ${state}`}`} data-tab={tab.id} data-of={id} {...marked}>
      <UnreadLight unread={state === "done"} />
      <button type="button" className="go" aria-label={[title, project, SAYS[state]()].filter(Boolean).join(", ")} title={[title, project, SAYS[state]()].filter(Boolean).join(" · ")} onClick={() => focusPane(id)}>
        <span className={`who ${agentOf(pane) ? "" : "shell"} ${state}`}>
          <PaneMark pane={pane} size={14} />
        </span>
        <span className="name">{title}</span>
        {project && project !== title && <small className="name">{project}</small>}
      </button>
    </div>
  );
}

/** By project and always in the same order, as in the sidebar. */
function AwayList({ ids, first, button }: { ids: string[]; first?: string; button: React.RefObject<HTMLButtonElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const panes = useWorkspace((s) => s.panes);
  const projects = useWorkspace((s) => s.projects);
  const front = useWorkspace((s) => `${s.active} ${s.tabs.find((one) => one.id === s.active)?.focused}`);
  const was = useRef(front);
  const close = () => useWorkspace.setState({ awayOpen: false });
  useEffect(() => {
    if (was.current !== front) close();
  }, [front]);
  useLayoutEffect(() => {
    const at = button.current?.getBoundingClientRect();
    if (!box.current || !at) return;
    box.current.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - box.current.offsetWidth - 8))}px`;
    box.current.style.top = `${at.bottom + 6}px`;
    (box.current.querySelector<HTMLElement>(`[data-session="${first}"] .session`) ?? box.current.querySelector<HTMLElement>(".session"))?.focus();
  }, []);
  useEffect(() => {
    const away = (e: Event) => {
      // Its button puts it away by itself, and the menu and the dialogs of a row are part of it.
      if (!(e.target instanceof Element && e.target.closest(".away-list, [data-away], .menu, .veil"))) close();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("resize", close);
    };
  }, []);
  const order = tabsInOrder().flatMap((tab) => panesOf(tab.root)).filter((id) => ids.includes(id) && panes[id]);
  const groups = new Map<string, string[]>();
  for (const id of order) {
    const pane = panes[id];
    const name = pane.remote ? t("Servidores", "Servers") : (projects.find((one) => one.id === pane.projectId)?.name ?? "");
    groups.set(name, [...(groups.get(name) ?? []), id]);
  }
  return createPortal(
    <div
      ref={box}
      className="away-list"
      role="dialog"
      aria-label={t("Las otras terminales", "The other terminals")}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (e.key === "Escape") {
          close();
          button.current?.focus();
        } else if (by) {
          const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".session")];
          all[(all.indexOf(document.activeElement as HTMLElement) + by + all.length) % all.length]?.focus();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {[...groups].map(([name, own]) => (
        <section key={name} aria-label={name}>
          <h3>{name}</h3>
          <ul>
            {own.map((id) => (
              <SessionRow key={id} pane={panes[id]} compact={false} />
            ))}
          </ul>
        </section>
      ))}
    </div>,
    document.body,
  );
}
