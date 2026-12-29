import { X } from "lucide-react";
import { useRef, useState } from "react";
import { t } from "../lib/i18n";
import { leaving } from "../lib/motion";
import { useGitTool } from "../state/git";
import { hasGit } from "../state/installed";
import { useSettings } from "../state/settings";
import { activePane, activeProject, type InspectorTab, setPrefs, useWorkspace } from "../state/workspace";
import { Divider, IconButton, Mark } from "./bits";
import { Changes } from "./Changes";
import { Files } from "./Tree";

/** What goes with the terminals: the files of the project and its Git. */
export function Inspector() {
  // A server has its own.
  const far = useWorkspace((s) => activePane(s)?.remote !== undefined);
  const git = useGitTool(hasGit) || far;
  const chosen = useWorkspace((s) => s.inspectorTab);
  const tab = chosen === "changes" && !git ? "files" : chosen;
  const project = useWorkspace(activeProject);
  const general = useSettings((s) => s.settings.inspectorWidth);
  // While it is dragged, here; when it is let go, with the project.
  const [moving, setMoving] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  last.current = moving;
  const width = moving ?? project?.prefs.inspectorWidth ?? general;
  const changes = useWorkspace((s) => s.git[activePane(s)?.id ?? ""]?.info.changes ?? 0);
  const tabs: { id: InspectorTab; name: string; many: number }[] = [
    { id: "files", name: t("Archivos", "Files"), many: 0 },
    ...(git ? [{ id: "changes" as const, name: t("Cambios", "Changes"), many: changes }] : []),
  ];
  return (
    <>
      <Divider
        dir="row"
        label={t("Ancho del panel derecho", "Right panel width")}
        value={width}
        onMove={(delta) => {
          last.current = Math.min(window.innerWidth * 0.7, Math.max(260, (last.current ?? width) - delta));
          setMoving(last.current);
        }}
        onDone={() => {
          if (last.current !== null && project) setPrefs(project.id, { inspectorWidth: Math.round(last.current) });
          setMoving(null);
        }}
      />
      <aside ref={leaving("right")} className="inspector" style={{ width }} aria-label={t("Panel derecho", "Right panel")}>
        <header>
          <div role="tablist" aria-label={t("Panel derecho", "Right panel")}>
            {tabs.map((one) => (
              <button key={one.id} type="button" role="tab" aria-selected={tab === one.id} onClick={() => useWorkspace.setState({ inspectorTab: one.id })}>
                {tab === one.id && <Mark group="inspector" />}
                {one.name}
                {one.many > 0 && <small>{one.many}</small>}
              </button>
            ))}
          </div>
          <IconButton label={t("Cerrar el panel derecho", "Close the right panel")} onClick={() => useSettings.getState().set("inspector", false)}>
            <X size={14} />
          </IconButton>
        </header>
        <div key={tab} className="inspector-body" role="tabpanel" aria-label={tabs.find((one) => one.id === tab)?.name}>
          {tab === "files" && <Files />}
          {tab === "changes" && <Changes />}
        </div>
      </aside>
    </>
  );
}
