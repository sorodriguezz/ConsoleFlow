import { useEffect, useMemo, useState } from "react";
import type { Talk } from "../lib/contracts";
import { brief } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName, shortPath } from "../lib/platform";
import { TALKERS } from "../state/installed";
import { settings } from "../state/settings";
import { accountsNow, hasMany, nameOf } from "../state/whose";
import { activeProject, detectAgents, focusPane, openTab, splitPane, toast, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Chooser } from "./Chooser";
import { roomBeside } from "./entries";
import { AgentMark } from "./Marks";
import type { Row } from "./palette";

const within = (dir: string, root: string) => dir === root || dir.startsWith(`${root.replace(/[/\\]$/, "")}/`) || dir.startsWith(`${root.replace(/[/\\]$/, "")}\\`);

async function goBack(talk: Talk, beside: boolean) {
  // Two in the same conversation would write over each other.
  const open = Object.values(useWorkspace.getState().panes).find((pane) => pane.agent === talk.agent && pane.conversation === talk.id);
  if (open && ["starting", "running"].includes(terms.get(open.id)?.snapshot().phase ?? "")) return focusPane(open.id);
  if (!talk.there) return toast(t(`Esa conversación era de ${shortPath(talk.dir)}, y esa carpeta ya no está.`, `That conversation was of ${shortPath(talk.dir)}, and that folder is gone.`));
  if (!useWorkspace.getState().clis) await detectAgents();
  const cli = useWorkspace.getState().clis?.find((one) => one.id === talk.agent);
  if (!cli?.path) return toast(t("Ese agente ya no está en este equipo.", "That agent is no longer on this computer."));
  // With the account it was had with: another one does not have it.
  const opening = { cwd: talk.dir, agent: talk.agent, conversation: talk.id, profile: { name: cli.name, program: cli.path, args: [], env: [] }, accounts: { ...accountsNow(), [talk.agent]: talk.account } };
  const room = beside ? roomBeside() : null;
  await (room ? splitPane(room, opening) : openTab(opening));
}

/** What was talked about with the agents, also outside this app: to go on where it was left. */
export function Talks({ project: id }: { project?: string }) {
  const [found, setFound] = useState<Talk[] | string | null>(null);
  useEffect(() => {
    let gone = false;
    void ipc.agentTalks(TALKERS.filter((one) => settings().agentsHere.includes(one))).catch(errorText).then((all) => gone || setFound(all));
    return () => {
      gone = true;
    };
  }, []);
  const project = useWorkspace((s) => s.projects.find((one) => one.id === id)) ?? activeProject();
  const rows = useMemo<Row[]>(() => {
    const all = Array.isArray(found) ? found : [];
    const here = (one: Talk) => project !== undefined && within(one.dir, project.path);
    const now = Date.now();
    return [...all.filter(here), ...all.filter((one) => !here(one))].map((one) => ({
      id: `${one.agent}-${one.account}-${one.id}`,
      name: one.title,
      detail: [hasMany(one.agent) && nameOf(one.agent, one.account), baseName(one.dir), t(`hace ${brief(now - one.at)}`, `${brief(now - one.at)} ago`)].filter(Boolean).join(" · "),
      group: here(one) ? t(`En ${project?.name}`, `In ${project?.name}`) : t("En otras carpetas", "In other folders"),
      icon: <AgentMark agent={one.agent} size={15} />,
      run: ({ meta }) => void goBack(one, meta),
    }));
  }, [found, project]);
  return (
    <Chooser
      title={t("Conversaciones anteriores", "Past conversations")}
      placeholder={t("Busca por título o carpeta", "Search by title or folder")}
      rows={rows}
      empty={found === null ? t("Buscando…", "Looking for them…") : typeof found === "string" ? found : rows.length === 0 ? t("Aún no hay ninguna.", "There is none yet.") : t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↩ la retoma en una pestaña · ⌘/Ctrl ↩ junto a la terminal actual", "↩ goes on with it in a tab · ⌘/Ctrl ↩ beside the current terminal")}</p>}
    />
  );
}
