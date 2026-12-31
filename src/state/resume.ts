import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { samePath } from "../lib/platform";
import { terms } from "../term/term";
import { agentOf } from "./plans";
import { lookFor, useReader } from "./reader";
import { runAt } from "./run";
import { accountOf } from "./whose";
import { canResume, goingOn, LAST, launch, listeners, noteTalk, type Pane, toast, useWorkspace, workingSince } from "./workspace";

/** Which conversation each agent has, known as soon as it can be: whoever turns the computer off gives no notice. The hooks
 *  of Claude Code say it when the app starts it. Of the others, and of the ones typed in a shell, it is looked for in the
 *  record that each keeps: the one written since the turn began. With doubts there is no name, and the agent asks. */

/** The record begins a moment after the message is sent. */
const BEGUN = 3000;
/** The reader has had its time by then, and it knows better: it looks at the screen. */
const ENDED = 5000;
/** Leaving does not wait longer than this. */
const MOST = 1500;

const state = () => useWorkspace.getState();
/** Its hooks say it. */
const told = (id: string) => !!state().statuses[id]?.conversation;
const nameOf = (pane: Pane) => (pane.agent ? (pane.conversation === LAST ? null : pane.conversation) : pane.typed?.conversation) ?? null;
const folderOf = (pane: Pane) => {
  const view = terms.get(pane.id)?.snapshot();
  return view?.busy?.cwd || view?.cwd || pane.cwd;
};

/** The one that can only be of this terminal, if there is just one. */
export const onlyOne = (found: string[], others: (string | null)[]): string | null => {
  const free = found.filter((one) => !others.includes(one));
  return free.length === 1 ? free[0] : null;
};

async function name(id: string, since: number) {
  const pane = state().panes[id];
  const agent = agentOf(pane);
  if (!pane || !agent || told(id)) return;
  const account = accountOf(pane, agent);
  const found = await ipc.agentConversations(agent, account, folderOf(pane), since).catch(() => []);
  const now = state().panes[id];
  if (!now || agentOf(now) !== agent) return;
  const others = Object.values(state().panes).filter((one) => one.id !== id && agentOf(one) === agent && accountOf(one, agent) === account);
  // Another one there, whose name is not known, could have written it.
  const alike = others.some((one) => !nameOf(one) && samePath(folderOf(one), folderOf(now)));
  const one = (alike ? null : onlyOne(found, others.map(nameOf))) ?? useReader.getState().shown[id]?.conversation;
  if (one) noteTalk(id, one);
}

/** Those are about to end, and it is the last time that it can be asked. */
async function nameAll(ids: string[]) {
  const unknown = ids.map((id) => state().panes[id]).filter((pane) => pane && agentOf(pane) && !told(pane.id) && !nameOf(pane));
  if (unknown.length === 0) return;
  const all = (async () => {
    // One after another: which one is of whom depends on the ones that are known.
    for (const { id } of unknown) if (!(await lookFor(id))) await name(id, Math.round(terms.get(id)?.snapshot().busy?.startedAt ?? performance.timeOrigin));
  })();
  await Promise.race([all.catch(() => {}), new Promise((done) => setTimeout(done, MOST))]);
}

export function startResume() {
  listeners.naming = nameAll;
  const turns = new Map<string, number>();
  useWorkspace.subscribe((now, before) => {
    if (now.panes === before.panes && now.statuses === before.statuses && now.observed === before.observed) return;
    for (const id of turns.keys()) if (!now.panes[id]) turns.delete(id);
    for (const id of Object.keys(now.panes)) {
      const since = workingSince(now, id);
      const was = turns.get(id);
      if (since !== null && was === undefined) {
        turns.set(id, since);
        setTimeout(() => void name(id, since), BEGUN);
      } else if (since === null && was !== undefined) {
        turns.delete(id);
        setTimeout(() => void name(id, was), ENDED);
      }
    }
  });
}

/** After opening the app: with several to go on with, all of them at once. Each terminal offers its own anyway. */
export function offerAll() {
  const left = Object.values(state().panes).filter((pane) => (canResume(pane) ? terms.get(pane.id)?.snapshot().phase === "restored" : goingOn(pane) !== null));
  if (left.length < 2) return;
  toast(t(`Quedaron ${left.length} conversaciones con agentes.`, `${left.length} conversations with agents were left open.`), { label: t("Continuar todas", "Continue all"), run: () => left.forEach(goOn) }, 30_000);
}
/** Unless somebody already did, or closed it. */
export function goOn({ id }: Pick<Pane, "id">) {
  const pane = state().panes[id];
  if (!pane) return;
  if (canResume(pane)) return void (terms.get(id)?.snapshot().phase === "restored" && launch(pane, true, true));
  const line = goingOn(pane);
  if (line && !terms.get(id)?.snapshot().busy) void runAt(id, line, false).catch((error) => toast(errorText(error)));
}
