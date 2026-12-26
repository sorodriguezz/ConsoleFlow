import { X } from "lucide-react";
import { t } from "../lib/i18n";
import { useSettings } from "../state/settings";
import { dismissToast, useWorkspace } from "../state/workspace";
import { keyFor, perform } from "./actions";
import { Button, IconButton } from "./bits";
import { Desk } from "./Desk";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { MenuHost } from "./Menu";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { Writer } from "./Writer";

export function App() {
  const { sidebar, inspector, language } = useSettings((s) => s.settings);
  const focus = useWorkspace((s) => s.focusMode);
  // Another language is another page: every word is said again.
  return (
    <div className={`app ${focus ? "focus-mode" : ""}`} key={language}>
      {!focus && <TopBar />}
      <div className="middle">
        {sidebar && !focus && <Sidebar />}
        <div className="center">
          <Desk />
          <Writer />
        </div>
        {inspector && !focus && <Inspector />}
      </div>
      {focus && (
        <button type="button" className="leave-focus" onClick={() => perform("view.focus")}>
          {t("Salir del modo enfoque", "Leave focus mode")} {keyFor("view.focus")}
        </button>
      )}
      <Dialogs />
      <MenuHost />
      <Toasts />
    </div>
  );
}

function Toasts() {
  const toasts = useWorkspace((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((one) => (
        <div key={one.id}>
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
