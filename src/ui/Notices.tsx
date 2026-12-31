import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clock } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { useLeaving } from "../lib/motion";
import { describe, detailOf, goTo, isQuiet, needsAnswer, pendingOf, useNotices } from "../state/attention";
import { hasAgents } from "../state/installed";
import { agentUpdates, checkVersions, isNoticeAgent, updateAgent, useVersions } from "../state/versions";
import { useSettings } from "../state/settings";
import { projectOf, useWorkspace } from "../state/workspace";
import { Button, IconButton } from "./bits";
import { menuBelow } from "./Menu";
import { answerableHere, Request } from "./Request";

const close = () => useWorkspace.setState({ noticesOpen: false });

/** What is waiting, under its bell and over whatever is there. */
export function Notices() {
  const open = useWorkspace((s) => s.noticesOpen);
  return open ? <Sheet /> : null;
}
function Sheet() {
  const box = useRef<HTMLDivElement>(null);
  const held = useLeaving(box, "menu");
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const own = box.current;
    own?.focus();
    return () => {
      // Whoever went to a session with it already has the keyboard there.
      if (document.activeElement === document.body || own?.contains(document.activeElement)) before?.focus();
    };
  }, []);
  useEffect(() => {
    // The bell puts it away by itself, and its menu is over it.
    const away = (e: PointerEvent) => (e.target as HTMLElement).closest(".notices-sheet, .bell, .menu, .toasts") || close();
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, []);
  return (
    <div
      ref={held}
      className="notices-sheet"
      role="dialog"
      aria-label={t("Avisos", "Notices")}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <List />
    </div>
  );
}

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
const howText = (how: string) => HOW[how]?.() ?? how;

function List() {
  const all = useNotices((s) => s.all);
  const s = useSettings((one) => one.settings);
  const agents = useSettings(hasAgents);
  const clis = useWorkspace((state) => state.clis);
  const updates = agentUpdates(clis, s);
  const asking = useVersions((state) => state.asking);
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
        {clis?.some(isNoticeAgent) && (
          <Button kind="quiet" disabled={asking} onClick={() => void checkVersions()}>
            {asking ? t("Buscando…", "Checking…") : t("Buscar actualizaciones", "Check for updates")}
          </Button>
        )}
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
      {pending.length === 0 && updates.length === 0 && <p className="empty">{t("Nada pendiente.", "Nothing is waiting.")} <small>{agents ? t("Aquí verás los permisos y lo que termine.", "Permissions and what finishes show up here.") : t("Aquí verás lo que termine.", "What finishes shows up here.")}</small></p>}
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
      {updates.map(({ id, name, installed, latest }) => (
        <article key={id}>
          <header>
            <strong>{t(`${name} tiene una actualización`, `${name} has an update`)}</strong>
            <small>{t(`Instalada ${installed}`, `Installed ${installed}`)}</small>
          </header>
          <footer>
            <Button kind="main" onClick={() => void updateAgent(id)}>
              {t(`Actualizar a ${latest}`, `Update to ${latest}`)}
            </Button>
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
