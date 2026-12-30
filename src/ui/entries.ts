import type { Profile } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { readArgs } from "../lib/remote";
import { hasAgents } from "../state/installed";
import { connectAgain, download, editRemote, savedOf } from "../state/remotes";
import { useSettings } from "../state/settings";
import { copied, defaultProfile, focusPane, openDialog, type Pane, profiles, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { attachPaths } from "./files";
import type { Entry } from "./Menu";

/** The shells there are, with the one that opens by itself first. */
export function shellsInOrder(): { profile: Profile; own: boolean }[] {
  const own = defaultProfile();
  return [own, ...profiles().filter((one) => one.id !== own.id)].map((profile) => ({ profile, own: profile.id === own.id }));
}
export const byDefault = () => t("por defecto", "default");

/** The shells to choose from, as a menu, with where to change the one that opens by itself. */
export const profileEntries = (open: (profile: Profile) => void, root?: string): Entry[] => [
  ...shellsInOrder().map(({ profile, own }) => ({ label: profile.name, key: own ? byDefault() : undefined, run: () => open(profile) })),
  "-",
  ...(hasAgents() ? [{ label: t("Iniciar un agente…", "Start an agent…"), run: () => openDialog({ type: "agent", root }) }] : []),
  { label: t("Conectar por SSH…", "Connect over SSH…"), run: () => openDialog({ type: "remotes" }) },
  { label: t("Cambiar el shell por defecto…", "Change the default shell…"), run: () => openDialog({ type: "settings", section: "terminal" }) },
];

/** What is done with a connection that is open. */
export function remoteEntries(pane: Pane): Entry[] {
  const { remote } = pane;
  if (!remote) return [];
  const saved = savedOf(pane);
  const copyAddress = { label: t("Copiar la dirección", "Copy address"), run: () => void navigator.clipboard.writeText(remote.at).then(() => copied()) };
  if (remote.copy) return [copyAddress];
  return [
    { label: t("Ver sus archivos", "See its files"), run: () => (useSettings.getState().set("inspector", true), focusPane(pane.id), useWorkspace.setState({ inspectorTab: "files" })) },
    { label: t("Subir un archivo…", "Upload a file…"), run: () => void ipc.pickFile().then((path) => void (path && attachPaths(pane, [path]))) },
    { label: t("Bajar un archivo…", "Download a file…"), run: () => void download(pane) },
    "-",
    { label: t("Otra sesión en una pestaña", "Another session in a tab"), run: () => void connectAgain(pane, "tab") },
    { label: t("Otra sesión a la derecha", "Another session to the right"), run: () => void connectAgain(pane, "row") },
    { label: t("Otra sesión debajo", "Another session below"), run: () => void connectAgain(pane, "column") },
    { label: t("Sesiones del servidor…", "Sessions on the server…"), disabled: terms.get(pane.id)?.snapshot().phase !== "running", run: () => openDialog({ type: "sessions", pane: pane.id }) },
    "-",
    saved ? { label: t("Editar la conexión…", "Edit the connection…"), run: () => editRemote(saved) } : { label: t("Guardar la conexión…", "Save the connection…"), run: () => editRemote(readArgs(pane.profile.args) ?? {}, pane.id) },
    copyAddress,
  ];
}

/** Where another terminal still fits beside the one in front: to its right, below, or nowhere (a tab). */
export function roomBeside(): "row" | "column" | null {
  const box = document.querySelector(".pane.focused")?.getBoundingClientRect();
  if (!box) return "row";
  // The ones of its row make room too (`keepEven`).
  const row = [...document.querySelectorAll(".pane")].map((one) => one.getBoundingClientRect()).filter((one) => one.top === box.top && one.height === box.height).length;
  return (box.width * row) / (row + 1) >= 460 ? "row" : box.height >= 440 ? "column" : null;
}
