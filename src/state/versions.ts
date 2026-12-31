import { create } from "zustand";
import type { Failure } from "../lib/contracts";
import { count } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { platform } from "../lib/platform";
import { isNewer } from "../lib/version";
import { terms } from "../term/term";
import { namesOf } from "./installed";
import { settings, useSettings } from "./settings";
import { defaultProfile, detectAgents, listeners, openDialog, openTab, readyToLeave, toast, useWorkspace } from "./workspace";

/** Whether there is a newer version of this app and of the agents that are on this computer. One that is not
 *  here is not asked about. Nothing is downloaded by itself: it is said, and the user decides. */

const DAY = 24 * 3_600_000;
export const APP = "app";
export const RELEASES = "https://github.com/sorodriguezz/ConsoleFlow/releases/latest";

type Versions = {
  asking: boolean;
  problem: string | null;
  /** The next version of this app: how much of it has come, which one is already here, and whether it is taking the place of this one. */
  coming: [number, number] | null;
  ready: string | null;
  installing: boolean;
};
export const useVersions = create<Versions>(() => ({ asking: false, problem: null, coming: null, ready: null, installing: false }));

/** The newer version of one, or nothing. `installed` is what its program said of itself. */
export function newerOf(id: string, installed: string | null, s = settings()): string | null {
  const latest = s.versions.latest[id];
  return latest && isNewer(latest, installed) ? latest : null;
}
const NOTICE_AGENTS = ["agy", "codex", "claude"];
export const isNoticeAgent = (cli: { id: string; path: string | null; custom: boolean }) =>
  !!cli.path && !cli.custom && NOTICE_AGENTS.includes(cli.id);
export function agentUpdates(clis: ReturnType<typeof useWorkspace.getState>["clis"], s: ReturnType<typeof settings>) {
  return (clis ?? []).flatMap((cli) => {
    if (!isNoticeAgent(cli)) return [];
    const latest = newerOf(cli.id, cli.version, s);
    return latest ? [{ id: cli.id, name: cli.name, installed: cli.version, latest }] : [];
  });
}

export const newerApp = (s = settings()) => newerOf(APP, platform.version, s);

export async function checkVersions(): Promise<void> {
  if (useVersions.getState().asking) return;
  useVersions.setState({ asking: true, problem: null });
  try {
    const here = (await detectAgents()).filter((cli) => cli.path && !cli.custom);
    const answered = await ipc.versionsLatest([APP, ...here.map((cli) => cli.id)]);
    if (Object.keys(answered).length === 0) throw t("Nadie respondió. Revisa la conexión.", "Nobody answered. Check the connection.");
    // What was known of one that does not answer is still true. And that this is the last one is not said without knowing it.
    const latest = { ...settings().versions.latest, ...answered };
    if (!answered[APP] && !isNewer(latest[APP] ?? "", platform.version)) useVersions.setState({ problem: t("No se pudo saber si hay una versión nueva de ConsoleFlow. Prueba más tarde.", "Whether there is a new version of ConsoleFlow could not be known. Try later.") });
    const { told } = settings().versions;
    const installed: [string, string | null][] = [[APP, platform.version], ...here.map((cli): [string, string | null] => [cli.id, cli.version])];
    const news = installed.filter(([id, version]) => latest[id] && isNewer(latest[id], version)).map(([id]) => id);
    const fresh = news.filter((id) => told[id] !== latest[id]);
    useSettings.getState().set("versions", { at: Date.now(), latest, told: { ...told, ...Object.fromEntries(news.map((id) => [id, latest[id]])) } });
    // Each version is told once; after that it is where the versions are.
    if (fresh.length > 0) {
      const agents = fresh.filter((id) => id !== APP);
      const what = [fresh.includes(APP) && `ConsoleFlow ${latest[APP]}`, agents.length > 0 && namesOf(agents)].filter(Boolean).join(", ");
      const see = {
        label: t("Ver", "See"),
        run: () => {
          if (!fresh.includes(APP) && agents.some((id) => NOTICE_AGENTS.includes(id))) {
            openDialog(null);
            useWorkspace.setState({ noticesOpen: true });
          } else openDialog({ type: "settings", section: fresh.includes(APP) ? "general" : "agents" });
        },
      };
      toast(t(`Hay versiones nuevas: ${what}.`, `New ${count(fresh.length, "version")}: ${what}.`), agents.length === 0 && platform.updates ? { label: t("Actualizar", "Update"), run: () => void updateApp() } : see);
    }
  } catch (error) {
    useVersions.setState({ problem: errorText(error) });
  } finally {
    useVersions.setState({ asking: false });
  }
}

const failed = ({ code, message }: Partial<Failure>) =>
  code === "unreachable"
    ? t("No se pudo descargar. Revisa la conexión y prueba de nuevo.", "It could not be downloaded. Check the connection and try again.")
    : code === "unpublished"
      ? t("Todavía no hay un paquete para este equipo.", "There is no package for this computer yet.")
      : code === "unsigned"
        ? t("Lo descargado no lleva la firma de ConsoleFlow y no se instaló.", "What was downloaded is not signed by ConsoleFlow and was not installed.")
        : `${t("No se pudo instalar.", "It could not be installed.")}${message ? ` (${message})` : ""}`;

/** Brings the next version of this app and opens it in the place of this one. With something running it asks first,
 *  once it is here; whoever says no finds it ready later. */
export async function updateApp() {
  const { coming, installing } = useVersions.getState();
  if (coming || installing) return;
  // Where it is seen how it goes.
  openDialog({ type: "settings", section: "general" });
  useVersions.setState({ problem: null });
  try {
    if (!useVersions.getState().ready) {
      useVersions.setState({ coming: [0, 0] });
      const ready = await ipc.updateDownload((coming) => useVersions.setState((s) => (s.coming ? { coming } : s)));
      useVersions.setState({ coming: null, ready });
    }
    const go = await readyToLeave(
      t("¿Actualizar y reiniciar ConsoleFlow?", "Update and restart ConsoleFlow?"),
      t("Detener y actualizar", "Stop and update"),
      t("Tus pestañas y carpetas estarán al volver a abrir, y podrás continuar las conversaciones.", "Your tabs and folders will be there when it opens again, and the conversations can go on."),
    );
    if (!go) return;
    useVersions.setState({ installing: true, ready: null });
    // As on quitting: the terminals that end now were closed by nobody, and what was saved stays as it was.
    useWorkspace.setState({ ready: false });
    await ipc.updateInstall();
  } catch (error) {
    const problem = failed(error as Failure);
    useWorkspace.setState({ ready: true });
    useVersions.setState({ problem, coming: null, installing: false });
    if (useWorkspace.getState().dialog?.type !== "settings") toast(problem);
  }
}

/** Once a day, and not while the window is opening: to know which one is installed, each has to be run. */
export function startVersions() {
  const look = () => {
    const { checkVersions: enabled, versions } = settings();
    if (!enabled || document.hidden) return;
    const here = useWorkspace.getState().clis?.filter(isNoticeAgent) ?? [];
    if (Date.now() - versions.at > DAY || here.some((cli) => !versions.latest[cli.id])) void checkVersions();
    else if (here.some((cli) => !cli.version) && !useVersions.getState().asking) void detectAgents();
  };
  let ready = false;
  setTimeout(() => {
    ready = true;
    look();
  }, 20_000);
  setInterval(look, 30 * 60_000);
  useWorkspace.subscribe((now, before) => {
    if (!ready || !now.clis || now.clis === before.clis) return;
    const changed = now.clis.some((cli) =>
      isNoticeAgent(cli) && !before.clis?.some((one) => one.id === cli.id && one.path === cli.path),
    );
    if (changed) look();
  });
}

/** What each one says to be brought up to date with. */
const UPDATE: Record<string, string> = { claude: "claude update", codex: "codex update", opencode: "opencode upgrade", agy: "agy update", gemini: "npm install -g @google/gemini-cli@latest" };
const UPDATES = /(?:claude|codex|agy)(?:\.exe|\.cmd)?['"]? update\s*$|opencode(?:\.exe|\.cmd)?['"]? upgrade\s*$|gemini-cli@latest/i;
export const canUpdate = (id: string) => Object.hasOwn(UPDATE, id);

const updating = new Map<string, string>();

/** In a terminal of its own, where what it says and what it asks is seen. */
export async function updateAgent(id: string) {
  if (!canUpdate(id)) return;
  const cli = (await detectAgents(false)).find((one) => one.id === id && !one.custom);
  const own = cli?.path;
  if (!own) return toast(t("Esta CLI ya no está instalada.", "This CLI is no longer installed."));
  let command = UPDATE[id];
  const profile = defaultProfile();
  if (id !== "gemini") {
    const quoted = await ipc.quotePaths(profile.program, [own]).catch(() => null);
    const powerShell = /(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(profile.program);
    const program = quoted && (powerShell ? `& ${quoted}` : quoted);
    if (!program) return toast(t("Ese nombre no se puede escribir en una terminal sin riesgo.", "That name cannot be typed in a terminal safely."));
    command = command.replace(/^\S+/, () => program);
  }
  openDialog(null);
  useWorkspace.setState({ noticesOpen: false });
  const pane = await openTab({ cwd: platform.home, profile });
  // Until its prompt is there, the shell is not reading.
  for (let turn = 0; turn < 100; turn++) {
    const term = terms.get(pane);
    if (!term) return;
    if (term.snapshot().phase === "running" && term.xterm.buffer.active.getLine(0)?.translateToString(true).trim()) {
      updating.set(pane, command);
      return term.run(command);
    }
    await new Promise((done) => setTimeout(done, 100));
  }
}
/** The one that is there now is another: it is asked again which. */
export function watchUpdates() {
  const finished = listeners.finished;
  useWorkspace.subscribe((now, before) => {
    if (now.panes === before.panes) return;
    for (const id of updating.keys()) if (!now.panes[id]) updating.delete(id);
  });
  listeners.finished = (pane, block) => {
    finished(pane, block);
    if (updating.get(pane.id) === block.command) {
      updating.delete(pane.id);
      void ipc.termWaitForJobs(pane.id, block.startedAt).catch(() => null).then(() => detectAgents());
    } else if (UPDATES.test(block.command) && useWorkspace.getState().clis) void detectAgents();
  };
}
