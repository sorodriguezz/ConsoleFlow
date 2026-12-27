import { X } from "lucide-react";
import { useRef, useState } from "react";
import { clock } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { leaving } from "../lib/motion";
import { describe, detailOf, goTo, isQuiet, needsAnswer, pendingOf, useNotices } from "../state/attention";
import { useGitTool } from "../state/git";
import { hasAgents, hasGit } from "../state/installed";
import { useSettings } from "../state/settings";
import { activePane, activeProject, type InspectorTab, projectOf, setPrefs, useWorkspace } from "../state/workspace";
import { Button, Divider, IconButton, Mark } from "./bits";
import { Changes } from "./Changes";
import { menuBelow } from "./Menu";
import { answerableHere, Request } from "./Request";
import { Files } from "./Tree";

/** What goes with the terminals: the files of the project, its Git and what is waiting. */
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
  const waiting = useNotices((s) => pendingOf(s.all).length);
  const changes = useWorkspace((s) => s.git[activePane(s)?.id ?? ""]?.info.changes ?? 0);
  const tabs: { id: InspectorTab; name: string; many: number }[] = [
    { id: "files", name: t("Archivos", "Files"), many: 0 },
    ...(git ? [{ id: "changes" as const, name: t("Cambios", "Changes"), many: changes }] : []),
    { id: "notices", name: t("Avisos", "Notices"), many: waiting },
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
          {tab === "notices" && <Notices />}
        </div>
      </aside>
    </>
  );
}

// --- What is waiting -------------------------------------------------------------------------------

const CERTAINTY = {
  structured: () => "",
  observed: () => t("visto por la terminal", "seen by the terminal"),
  untrusted: () => t("lo dice el programa", "the program says so"),
};
const HOW: Record<string, () => string> = {
  allowed: () => t("permitido", "allowed"),
  denied: () => t("rechazado", "rejected"),
  elsewhere: () => t("resuelto en su terminal", "resolved in its terminal"),
  resolved: () => t("resuelto en su terminal", "resolved in its terminal"),
  expired: () => t("caducó", "expired"),
  ended: () => t("la sesión siguió o terminó", "the session moved on or ended"),
  seen: () => t("visto", "seen"),
  dismissed: () => t("descartado", "dismissed"),
};
export const howText = (how: string) => HOW[how]?.() ?? how;

function Notices() {
  const all = useNotices((s) => s.all);
  const s = useSettings((one) => one.settings);
  const agents = useSettings(hasAgents);
  const [past, setPast] = useState(false);
  const pending = pendingOf(all);
  const closed = all.filter((n) => n.state === "resolved").reverse();
  // What asks for something is answered, not cleared.
  const clearable = closed.length > 0 || pending.some((n) => !needsAnswer(n));
  const mute = (hours: number) => useSettings.getState().set("mutedUntil", hours === 0 ? 0 : Date.now() + hours * 3_600_000);
  const muted = s.mutedUntil > Date.now();
  return (
    <div className="notices">
      <div className="row">
        <span className="dim">
          {muted ? t(`En silencio hasta las ${clock(s.mutedUntil)}`, `Muted until ${clock(s.mutedUntil)}`) : isQuiet(s, new Date()) ? t("En horario de silencio", "In quiet hours") : ""}
        </span>
        <span className="spacer" />
        {clearable && (
          <Button kind="quiet" title={t("Quita todos los avisos, menos los que esperan una respuesta", "Takes every notice away, except the ones that wait for an answer")} onClick={() => void ipc.noticesClear()}>
            {t("Limpiar", "Clear")}
          </Button>
        )}
        <Button
          kind="quiet"
          onClick={(e) =>
            void menuBelow(e.currentTarget, [
              { label: t("Una hora", "One hour"), run: () => mute(1) },
              { label: t("Cuatro horas", "Four hours"), run: () => mute(4) },
              { label: t("Volver a avisar", "Notify again"), disabled: !muted, run: () => mute(0) },
            ])
          }
        >
          {t("Silenciar", "Mute")}
        </Button>
      </div>
      {pending.length === 0 && <p className="empty">{t("Nada pendiente.", "Nothing is waiting.")} <small>{agents ? t("Aquí verás los permisos y lo que termine.", "Permissions and what finishes show up here.") : t("Aquí verás lo que termine.", "What finishes shows up here.")}</small></p>}
      {pending.map((n) => (
        <article key={n.id} className={needsAnswer(n) ? "asks" : ""}>
          <header>
            <strong>{describe(n)}</strong>
            <small>
              {[projectOf(n.projectId)?.name, clock(n.createdAt), CERTAINTY[n.certainty]()].filter(Boolean).join(" · ")}
            </small>
          </header>
          {detailOf(n) && <p>{detailOf(n)}</p>}
          {n.request && n.fingerprint && <Request id={n.id} fingerprint={n.fingerprint} request={n.request} answerable={answerableHere(n)} />}
          <footer>
            <Button kind="quiet" onClick={() => void goTo(n.id)}>
              {t("Ir a la sesión", "Go to the session")}
            </Button>
            {!(n.request && n.fingerprint) && (
              <Button kind="quiet" onClick={() => void ipc.noticeDismiss(n.id)}>
                {t("Descartar", "Dismiss")}
              </Button>
            )}
          </footer>
        </article>
      ))}
      {closed.length > 0 && (
        <>
          <button type="button" className="link" aria-expanded={past} onClick={() => setPast(!past)}>
            {past ? t("Ocultar los anteriores", "Hide earlier ones") : t(`Anteriores (${closed.length})`, `Earlier (${closed.length})`)}
          </button>
          {past && (
            <ul className="past">
              {closed.slice(0, 100).map((n) => (
                <li key={n.id}>
                  <div>
                    <span>{describe(n)}</span>
                    <small>
                      {clock(n.createdAt)}
                      {n.how && ` · ${howText(n.how)}`}
                    </small>
                  </div>
                  <IconButton label={t(`Borrar «${describe(n)}»`, `Delete “${describe(n)}”`)} onClick={() => void ipc.noticesClear(n.id)}>
                    <X size={12} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
