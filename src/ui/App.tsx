import { X } from "lucide-react";
import { type CSSProperties, useEffect, useRef } from "react";
import { leaving, startMoving, useGlide } from "../lib/motion";
import { t } from "../lib/i18n";
import { useCompact } from "../lib/room";
import { useSettings } from "../state/settings";
import { dismissToast, useWorkspace } from "../state/workspace";
import { keyFor, perform } from "./actions";
import { Button, IconButton } from "./bits";
import { Desk } from "./Desk";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { MenuHost } from "./Menu";
import { Offers } from "./Offers";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { Writer } from "./Writer";

export function App() {
  const { sidebar, sidebarWidth, inspector, language } = useSettings((s) => s.settings);
  const focus = useWorkspace((s) => s.focusMode);
  const compact = useCompact(inspector);
  const side = !sidebar || compact ? "0px" : `min(${sidebarWidth}px, 26vw)`;
  // The list comes and goes at the left: what is worked on moves with its edge.
  const center = useRef<HTMLDivElement>(null);
  useGlide(center, null, `${sidebar && !focus}`);
  useEffect(startMoving, []);
  // Another language is another page: every word is said again.
  return (
    <div className={`app ${focus ? "focus-mode" : ""}`} key={language} style={{ "--side": side } as CSSProperties}>
      {!focus && <TopBar />}
      <div className="middle">
        {sidebar && !focus && <Sidebar />}
        <div className="sheet">
          <div ref={center} className="center">
            <Desk />
            <Writer />
          </div>
          {inspector && !focus && <Inspector />}
        </div>
      </div>
      {focus && (
        <button type="button" className="leave-focus" onClick={() => perform("view.focus")}>
          {t("Salir del modo enfoque", "Leave focus mode")} {keyFor("view.focus")}
        </button>
      )}
      <Dialogs />
      <Offers />
      <MenuHost />
      <Toasts />
    </div>
  );
}

function Toasts() {
  const toasts = useWorkspace((s) => s.toasts);
  const box = useRef<HTMLDivElement>(null);
  useGlide(box, ":scope > div", toasts.map((one) => one.id).join());
  return (
    <div ref={box} className="toasts" role="status" aria-live="polite">
      {toasts.map((one) => (
        <div key={one.id} ref={leaving("toast")}>
          <span>{one.text}</span>
          {one.action && (
            <Button
              kind="quiet"
              onClick={() => {
                dismissToast(one.id);
                one.action?.run();
              }}
            >
              {one.action.label}
            </Button>
          )}
          <IconButton label={t("Cerrar", "Close")} onClick={() => dismissToast(one.id)}>
            <X size={12} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
