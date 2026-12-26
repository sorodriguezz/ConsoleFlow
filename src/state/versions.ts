import { create } from "zustand";
import { count } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { isWindows, platform } from "../lib/platform";
import { isNewer } from "../lib/version";
import { terms } from "../term/term";
import { namesOf } from "./installed";
import { settings, useSettings } from "./settings";
import { detectAgents, listeners, openDialog, openTab, toast, useWorkspace } from "./workspace";

/** Whether there is a newer version of this app and of the agents that are on this computer. One that is not
 *  here is not asked about. Nothing is downloaded: it is said, and the user decides. */

const DAY = 24 * 3_600_000;
export const APP = "app";
export const RELEASES = "https://github.com/sorodriguezz/ConsoleFlow/releases/latest";

export const useVersions = create<{ asking: boolean; problem: string | null }>(() => ({ asking: false, problem: null }));

/** The newer version of one, or nothing. `installed` is what its program said of itself. */
export function newerOf(id: string, installed: string | null, s = settings()): string | null {
  const latest = s.versions.latest[id];
  return latest && isNewer(latest, installed) ? latest : null;
}
export const newerApp = (s = settings()) => newerOf(APP, platform.version, s);

export async function checkVersions(): Promise<void> {
  if (useVersions.getState().asking || settings().localOnly) return;
  useVersions.setState({ asking: true, problem: null });
  try {
    const here = (await detectAgents()).filter((cli) => cli.path && !cli.custom);
    const latest = await ipc.versionsLatest([APP, ...here.map((cli) => cli.id)]);
    if (Object.keys(latest).length === 0) throw t("Nadie respondió. Revisa la conexión.", "Nobody answered. Check the connection.");
    const { told } = settings().versions;
    const installed: [string, string | null][] = [[APP, platform.version], ...here.map((cli): [string, string | null] => [cli.id, cli.version])];
    const news = installed.filter(([id, version]) => latest[id] && isNewer(latest[id], version)).map(([id]) => id);
    const fresh = news.filter((id) => told[id] !== latest[id]);
    useSettings.getState().set("versions", { at: Date.now(), latest, told: { ...told, ...Object.fromEntries(news.map((id) => [id, latest[id]])) } });
    // Each version is told once; after that it is where the versions are.
    if (fresh.length > 0) {
      const agents = fresh.filter((id) => id !== APP);
      const what = [fresh.includes(APP) && `ConsoleFlow ${latest[APP]}`, agents.length > 0 && namesOf(agents)].filter(Boolean).join(", ");
      toast(t(`Hay versiones nuevas: ${what}.`, `New ${count(fresh.length, "version")}: ${what}.`), { label: t("Ver", "See"), run: () => openDialog({ type: "settings", section: fresh.includes(APP) ? "general" : "agents" }) });
    }
  } catch (error) {
    useVersions.setState({ problem: errorText(error) });
  } finally {
    useVersions.setState({ asking: false });
  }
}

/** Once a day, and not while the window is opening: to know which one is installed, each has to be run. */
export function startVersions() {
  const look = () => {
    if (settings().checkVersions && !settings().localOnly && !document.hidden && Date.now() - settings().versions.at > DAY) void checkVersions();
  };
  setTimeout(look, 20_000);
  setInterval(look, 30 * 60_000);
}

/** What each one says to be brought up to date with. */
const UPDATE: Record<string, string> = { claude: "claude update", codex: "codex update", opencode: "opencode upgrade", agy: "agy update", gemini: "npm install -g @google/gemini-cli@latest" };
const UPDATES = /\b(claude|codex|agy) update\b|\bopencode upgrade\b|gemini-cli@latest/;
export const canUpdate = (id: string) => id in UPDATE;

/** In a terminal of its own, where what it says and what it asks is seen. */
export async function updateAgent(id: string) {
  const own = settings().agentPaths[id];
  let command = UPDATE[id];
  if (own && id !== "gemini") {
    const program = isWindows() ? `& '${own.replace(/'/g, "''")}'` : await ipc.quotePaths("sh", [own]).catch(() => null);
    if (!program) return toast(t("Ese nombre no se puede escribir en una terminal sin riesgo.", "That name cannot be typed in a terminal safely."));
    command = command.replace(/^\S+/, () => program);
  }
  openDialog(null);
  const pane = await openTab({ cwd: platform.home });
  // Until its prompt is there, the shell is not reading.
  for (let turn = 0; turn < 100; turn++) {
    const term = terms.get(pane);
    if (!term) return;
    if (term.snapshot().phase === "running" && term.xterm.buffer.active.getLine(0)?.translateToString(true).trim()) return term.run(command);
    await new Promise((done) => setTimeout(done, 100));
  }
}
/** The one that is there now is another: it is asked again which. */
export function watchUpdates() {
  const finished = listeners.finished;
  listeners.finished = (pane, block) => {
    finished(pane, block);
    if (UPDATES.test(block.command) && useWorkspace.getState().clis) void detectAgents();
  };
}
