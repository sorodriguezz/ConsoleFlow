import { Bell, ChevronDown, PanelLeft, PanelRight, Plus, Search, X } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { useGlide } from "../lib/motion";
import { t } from "../lib/i18n";
import { isMac } from "../lib/platform";
import { isUnread, needsAnswer, useBells, useNotices } from "../state/attention";
import { type Tab, panesOf } from "../state/layout";
import { agentOf } from "../state/plans";
import { useSettings } from "../state/settings";
import { closeTab, listsAll, moveTab, openTab, paneTitle, renameTab, selectTab, useWorkspace, askText, workingSince } from "../state/workspace";
import { agentUpdates } from "../state/versions";
import { termOf } from "../term/term";
import { keyFor, perform } from "./actions";
import { IconButton, Mark, ProgressBar } from "./bits";
import { PaneMark } from "./Marks";
import { useUnread } from "./Looks";
import { menuBelow, openMenu } from "./Menu";
import { profileEntries } from "./entries";
import { useCompact } from "../lib/room";
import { VoiceButton } from "./Voice";

export const useTerm = (id: string) => {
  const term = termOf(id);
  return useSyncExternalStore(term.subscribe, term.snapshot);
};

/** What some sessions are up to, in one mark: what waits for the user goes first. */
export function useDoing(ids: string[]): { state: "asks" | "failed" | "done" | "working" | "rang" | "idle"; label: string } {
  const asks = useNotices((s) => s.all.some((n) => n.state === "open" && needsAnswer(n) && ids.includes(n.sessionId)));
  const failed = useNotices((s) => s.all.some((n) => n.state === "open" && n.kind === "failed" && ids.includes(n.sessionId)));
  const working = useWorkspace((s) => ids.some((id) => workingSince(s, id) !== null));
  const news = useNotices((s) => ids.filter((id) => isUnread(s.all, id)).join(" "));
  const unread = useWorkspace((s) => news !== "" && news.split(" ").some((id) => workingSince(s, id) === null));
  const rang = useBells((s) => ids.some((id) => s[id]?.unseen));
  if (asks) return { state: "asks", label: t("espera tu respuesta", "waiting for you") };
  if (failed) return { state: "failed", label: t("algo falló", "something failed") };
  if (unread) return { state: "done", label: t("sin leer", "unread") };
  if (working) return { state: "working", label: t("trabajando", "working") };
  if (rang) return { state: "rang", label: t("sonó", "it rang") };
  return { state: "idle", label: "" };
}

function TabButton({ tab, at }: { tab: Tab; at: number }) {
  const active = useWorkspace((s) => s.active === tab.id);
  const pane = useWorkspace((s) => s.panes[tab.focused]);
  const view = useTerm(tab.focused);
  const { state, label } = useDoing(panesOf(tab.root));
  const marked = useUnread(state === "done");
  const agent = agentOf(pane);
  const count = panesOf(tab.root).length;
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const [shift, setShift] = useState(0);
  const title = tab.title ?? (pane ? paneTitle(pane, view.title) : "");
  const rename = async () => renameTab(tab.id, await askText({ title: t("Nombre de la pestaña", "Tab name"), label: t("Nombre", "Name"), value: tab.title ?? "", action: t("Guardar", "Save") }));
  return (
    <div
      className={`tab ${active ? "active" : ""} ${state === "done" ? "unread" : ""} ${shift ? "dragging" : ""}`}
      data-tab={tab.id}
      {...marked}
      style={shift ? { transform: `translateX(${shift}px)` } : undefined}
      onPointerDown={(e) => {
        if (e.button === 1) return void closeTab(tab.id);
        if (e.button !== 0 || (e.target as HTMLElement).closest(".close")) return;
        selectTab(tab.id);
        drag.current = { x: e.clientX, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const by = e.clientX - drag.current.x;
        if (!drag.current.moved && Math.abs(by) < 5) return;
        drag.current.moved = true;
        setShift(by);
      }}
      onPointerUp={(e) => {
        const moved = drag.current?.moved;
        drag.current = null;
        setShift(0);
        if (!moved) return;
        const others = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(".tab") ?? [])].filter((one) => one.dataset.tab !== tab.id);
        moveTab(tab.id, others.filter((one) => one.getBoundingClientRect().left + one.offsetWidth / 2 < e.clientX).length);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setShift(0);
      }}
      onDoubleClick={() => void rename()}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY }, [
          { label: t("Cambiar nombre…", "Rename…"), run: () => void rename() },
          { label: t("Mover a la izquierda", "Move left"), disabled: at === 0, run: () => moveTab(tab.id, at - 1) },
          { label: t("Mover a la derecha", "Move right"), run: () => moveTab(tab.id, at + 1) },
          "-",
          { label: t("Cerrar pestaña", "Close tab"), run: () => void closeTab(tab.id) },
        ]);
      }}
    >
      {active && <Mark group="tabs" />}
      {view.progress && <ProgressBar progress={view.progress} />}
      <button
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        aria-label={[title, count > 1 && t(`${count} paneles`, `${count} panes`), label].filter(Boolean).join(", ")}
        onKeyDown={(e) => {
          const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          if (e.altKey) moveTab(tab.id, Math.max(0, at + by));
          else (e.currentTarget.closest(".tabs")?.querySelectorAll<HTMLElement>("[role=tab]")[at + by] as HTMLElement | undefined)?.focus();
        }}
        onClick={() => selectTab(tab.id)}
      >
        <span className={`who ${agent ? "" : "shell"} ${state}`} title={label || undefined}>
          <PaneMark pane={pane} size={14} />
        </span>
        <span className="name">{title}</span>
        {count > 1 && <span className="count">{count}</span>}
      </button>
      <button type="button" className="close" aria-label={t(`Cerrar ${title}`, `Close ${title}`)} tabIndex={-1} onClick={() => void closeTab(tab.id)}>
        <X size={12} />
      </button>
    </div>
  );
}

export function TopBar() {
  const tabs = useWorkspace((s) => s.tabs);
  const row = useRef<HTMLDivElement>(null);
  useGlide(row, ":scope > .tab, :scope > .icon", tabs.map((one) => one.id).join());
  const notices = useNotices((s) => s.all);
  const showing = useWorkspace((s) => s.noticesOpen);
  const config = useSettings((s) => s.settings);
  const { sidebar, inspector } = config;
  const clis = useWorkspace((s) => s.clis);
  const updateCount = agentUpdates(clis, config).length;
  // The names are said once: with the sidebar open they are there.
  const beside = listsAll({ sidebar, inspector }, useCompact(inspector));
  const open = notices.filter((n) => n.state === "open");
  const asks = open.filter(needsAnswer).length;
  return (
    <header className={`topbar ${isMac() ? "mac" : ""}`} data-tauri-drag-region>
      <IconButton label={t("Panel lateral", "Sidebar")} shortcut={keyFor("view.sidebar")} active={sidebar} onClick={() => perform("view.sidebar")}>
        <PanelLeft size={16} />
      </IconButton>
      {!beside && (
        <div ref={row} className="tabs" role="tablist" aria-label={t("Pestañas", "Tabs")}>
          {tabs.map((tab, at) => (
            <TabButton key={tab.id} tab={tab} at={at} />
          ))}
          <IconButton
            label={t("Nueva pestaña", "New tab")}
            shortcut={keyFor("tab.new")}
            onClick={() => void openTab()}
            onContextMenu={(e) => {
              e.preventDefault();
              void menuBelow(e.currentTarget, profileEntries((profile) => void openTab({ profile })));
            }}
          >
            <Plus size={16} />
          </IconButton>
          <IconButton label={t("Nueva terminal con otro shell", "New terminal with another shell")} className="narrow" onClick={(e) => void menuBelow(e.currentTarget, profileEntries((profile) => void openTab({ profile })))}>
            <ChevronDown size={13} />
          </IconButton>
        </div>
      )}
      <div className="spacer" data-tauri-drag-region />
      <button type="button" className="search" aria-label={t("Paleta de comandos", "Command palette")} title={`${t("Paleta de comandos", "Command palette")}  ${keyFor("app.palette")}`} onClick={() => perform("app.palette")}>
        <Search size={13} />
        <span>{t("Buscar o ejecutar", "Search or run")}</span>
        <kbd>{keyFor("app.palette")}</kbd>
      </button>
      {isMac() && <VoiceButton />}
      <IconButton
        label={asks > 0 ? t(`Avisos: ${asks} por responder`, `Notices: ${asks} to answer`) : t("Avisos", "Notices")}
        shortcut={keyFor("attention.show")}
        active={showing}
        className={`bell ${asks > 0 ? "asks" : ""}`}
        onClick={() => perform("attention.show")}
      >
        <Bell size={16} />
        {open.length + updateCount > 0 && <span className="badge">{open.length + updateCount}</span>}
      </IconButton>
      <IconButton label={t("Panel derecho", "Right panel")} shortcut={keyFor("view.inspector")} active={inspector} onClick={() => perform("view.inspector")}>
        <PanelRight size={16} />
      </IconButton>
    </header>
  );
}
