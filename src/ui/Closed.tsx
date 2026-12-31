import { Trash2 } from "lucide-react";
import { useMemo } from "react";
import { brief } from "../lib/format";
import { t } from "../lib/i18n";
import { shortPath } from "../lib/platform";
import { agentName } from "../state/installed";
import { forgetClosed, reopen, toast, useWorkspace } from "../state/workspace";
import { Chooser } from "./Chooser";
import { PaneMark } from "./Marks";
import type { Row } from "./palette";

/** The terminals that were closed, the last one first: each opens again in its folder, under what it showed. One where an
 *  agent was typed is told by it, and offers to go on with it. */
export function Closed() {
  const closed = useWorkspace((s) => s.closed);
  const rows = useMemo<Row[]>(() => {
    const now = Date.now();
    return [...closed].reverse().map((one) => {
      const pane = one.panes.find((pane) => pane.id === one.tab.focused) ?? one.panes[0];
      const what = one.panes.length > 1 ? t(`${one.panes.length} paneles`, `${one.panes.length} panes`) : pane.typed ? agentName(pane.typed.agent) : pane.profile.name;
      return {
        id: one.tab.id,
        name: one.name,
        // The folder last: it is what can be cut, and when is what tells two alike apart.
        detail: [what !== one.name && what, t(`hace ${brief(now - one.at)}`, `${brief(now - one.at)} ago`), pane.remote ? pane.remote.at : shortPath(pane.cwd)].filter(Boolean).join(" · "),
        icon: <PaneMark pane={pane.typed ? { ...pane, agent: pane.typed.agent } : pane} size={15} />,
        forget: { label: t("Olvidar", "Forget"), run: () => forgetClosed(one) },
        run: () => void reopen(one),
      };
    });
  }, [closed]);
  const all: Row[] = rows.length > 1 ? [...rows, { id: "none", name: t("Olvidarlas todas", "Forget them all"), icon: <Trash2 size={15} aria-hidden="true" />, run: () => (forgetClosed(), toast(t("Se olvidaron las terminales cerradas.", "The closed terminals were forgotten."))) }] : rows;
  return (
    <Chooser
      title={t("Terminales cerradas", "Closed terminals")}
      placeholder={t("Busca por nombre o carpeta", "Search by name or folder")}
      rows={all}
      empty={rows.length === 0 ? t("No hay ninguna.", "There is none.") : t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↩ la abre con lo que mostraba, sin repetir nada · ⌘/Ctrl ↩ la olvida", "↩ opens it with what it showed, and runs nothing again · ⌘/Ctrl ↩ forgets it")}</p>}
    />
  );
}
