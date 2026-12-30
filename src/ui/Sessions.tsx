import { SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import type { FarSession } from "../lib/contracts";
import { brief } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText } from "../lib/ipc";
import { baseName } from "../lib/platform";
import { OURS } from "../lib/remote";
import { serverOf, sessionsOf } from "../state/far";
import { connectAgain } from "../state/remotes";
import { confirm, focusPane, launch, toast, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Chooser } from "./Chooser";

/** What stays in the `tmux` of a server: to go back to one, from here or from another computer, or to end it. */
export function Sessions({ pane: id }: { pane: string }) {
  const [found, setFound] = useState<FarSession[] | string | null>(null);
  const panes = useWorkspace((s) => s.panes);
  const pane = panes[id];
  useEffect(() => {
    let gone = false;
    const from = useWorkspace.getState().panes[id];
    if (from) void sessionsOf(from).catch(errorText).then((all) => gone || setFound(all));
    return () => {
      gone = true;
    };
  }, [id]);
  if (!pane) return null;
  const title = pane.title ?? pane.profile.name;
  const rows = (Array.isArray(found) ? found : []).map((one) => {
    const here = Object.values(panes).find((other) => other.remote?.session === one.name && serverOf(other) === serverOf(pane));
    const ours = one.name.startsWith(OURS);
    const what = [one.doing, baseName(one.dir)].filter(Boolean).join(" · ");
    const live = here && terms.get(here.id)?.snapshot().phase === "running";
    const end = async () => {
      const yes = await confirm({ title: t(`¿Terminar la sesión «${ours ? what : one.name}»?`, `End the session “${ours ? what : one.name}”?`), body: t("Se detendrá todo lo que corre en ella, en el servidor.", "Everything that runs in it will stop, on the server."), action: t("Terminar", "End"), danger: true });
      if (yes) await sessionsOf(pane, one.name).then(() => toast(t("Sesión terminada.", "Session ended.")), (error) => toast(errorText(error)));
    };
    return {
      id: one.name,
      name: ours ? what : one.name,
      detail: [!ours && what, live ? t("abierta aquí", "open here") : one.attached > 0 ? t("en uso en otro sitio", "in use elsewhere") : t(`sin nadie · quieta ${brief(one.idle)}`, `nobody in it · idle ${brief(one.idle)}`)].filter(Boolean).join(" · "),
      icon: <SquareTerminal size={15} aria-hidden="true" />,
      run: ({ meta }: { meta: boolean }) => {
        if (meta) return void end();
        if (!here) return void connectAgain(pane, "tab", one.name);
        // The one that had it is waiting to be connected again.
        if (terms.get(here.id)?.snapshot().phase === "restored") launch(here);
        focusPane(here.id);
      },
    };
  });
  return (
    <Chooser
      title={t(`Sesiones en ${title}`, `Sessions on ${title}`)}
      placeholder={t("Elige una para volver a ella", "Choose one to go back to it")}
      rows={rows}
      empty={found === null ? t("Preguntando al servidor…", "Asking the server…") : typeof found === "string" ? found : rows.length === 0 ? t("No hay ninguna sesión de tmux.", "There is no tmux session.") : t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↩ vuelve a ella · ⌘/Ctrl ↩ la termina, con lo que corre dentro", "↩ goes back to it · ⌘/Ctrl ↩ ends it, with what runs in it")}</p>}
    />
  );
}
