import { create } from "zustand";
import type { Failure, GitTool } from "../lib/contracts";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { settings, useSettings } from "./settings";
import { confirm, refreshAllGit, toast } from "./workspace";

/** The `git` there is, and the one being brought when there is none. */
export const useGitTool = create<{ tool: GitTool | null; progress: [number, number] | null }>(() => ({ tool: null, progress: null }));

export async function lookForGit() {
  const tool = await ipc.gitToolStatus().catch(() => null);
  if (tool) useGitTool.setState({ tool });
  return tool;
}

const problem = ({ code, message }: Partial<Failure>) =>
  code === "unreachable"
      ? t("No se pudo llegar a GitHub. Revisa la conexión y prueba de nuevo.", "GitHub could not be reached. Check the connection and try again.")
      : code === "interrupted"
        ? t("La descarga se cortó y no se guardó nada. Prueba de nuevo.", "The download was cut and nothing was kept. Try again.")
        : `${t("No se pudo instalar Git.", "Git could not be installed.")}${message ? ` (${message})` : ""}`;

/** What Git said, in words when it is one of the usual ones; otherwise, as it said it. */
export function gitProblem(error: unknown): string {
  const said = errorText(error);
  const has = (pattern: RegExp) => pattern.test(said);
  if (said === "NO_REMOTE") return t("Este repositorio no tiene un servidor. Añádelo en la terminal con git remote add origin y su dirección.", "This repository has no server. Add it in the terminal with git remote add origin and its address.");
  if (said === "DETACHED") return t("No estás en ninguna rama. Crea una para poder subir.", "You are not on any branch. Create one to be able to push.");
  if (said === "UNCOMMITTED") return t("Hay cambios sin confirmar en esta copia. Confírmalos o descártalos antes.", "There are uncommitted changes in this copy. Commit or discard them first.");
  if (said === "CONFLICTS") return t("Las dos ramas cambiaron las mismas líneas. No se integró nada y la carpeta principal quedó como estaba. Trae antes la otra rama a esta copia, en la terminal con git merge, y resuélvelo aquí.", "Both branches changed the same lines. Nothing was merged and the main folder stays as it was. Bring the other branch into this copy first, in the terminal with git merge, and solve it here.");
  if (said === "MERGING") return t("En la carpeta principal hay otra integración a medias. Termínala antes.", "Another merge is half done in the main folder. Finish it first.");
  if (said === "PUBLISHED") return t("Esa confirmación ya está en el servidor y otros pueden tenerla. Para anularla, haz una nueva con git revert.", "That commit is already on the server and others may have it. To cancel it, make a new one with git revert.");
  if (said === "FIRST") return t("Es la primera confirmación: no hay nada antes de ella.", "It is the first commit: there is nothing before it.");
  if (said === "MERGED") return t("Esa confirmación junta dos ramas y no se deshace desde aquí.", "That commit joins two branches and is not undone from here.");
  if (said === "MOVED") return t("Ya hay otra confirmación después de esa.", "There is already another commit after that one.");
  if (said === "TIMEOUT") return t("El servidor tardó más de cinco minutos y se dejó de esperar.", "The server took more than five minutes and the wait was given up.");
  if (has(/tell me who you are|empty ident/i)) return t("Git no sabe quién firma. Dilo una vez en la terminal:\ngit config --global user.name \"Tu nombre\"\ngit config --global user.email tu@correo", "Git does not know who signs. Say it once in the terminal:\ngit config --global user.name \"Your name\"\ngit config --global user.email you@mail");
  if (has(/could not read (Username|Password)|terminal prompts disabled|Authentication failed|Permission denied \(|Host key verification failed/i)) return t("El servidor pide identificarse y aquí no se puede responder. Hazlo una vez en la terminal, con git push o git pull.", "The server asks for a sign-in, which cannot be answered here. Do it once in the terminal, with git push or git pull.");
  if (has(/Not possible to fast-forward|divergent/i)) return t("Aquí y en el servidor hay confirmaciones distintas. Júntalas en la terminal, con git pull --rebase o git pull --no-rebase.", "There are different commits here and on the server. Join them in the terminal, with git pull --rebase or git pull --no-rebase.");
  if (has(/\[rejected\]|fetch first|non-fast-forward/i)) return t("El servidor tiene confirmaciones que aquí faltan. Baja primero.", "The server has commits that are missing here. Pull first.");
  if (has(/would be overwritten/i)) return t("Hay cambios sin confirmar que se perderían. Confírmalos o descártalos antes.", "There are uncommitted changes that would be lost. Commit or discard them first.");
  if (has(/Could not resolve host|unable to access|Connection (refused|timed out)/i)) return t("No se pudo llegar al servidor. Revisa la conexión.", "The server could not be reached. Check the connection.");
  return said;
}

export async function installGit() {
  if (useGitTool.getState().progress) return;
  useGitTool.setState({ progress: [0, useGitTool.getState().tool?.downloadBytes ?? 0] });
  try {
    const done = await ipc.gitToolInstall((progress) => useGitTool.setState((s) => (s.progress ? { progress } : s)));
    toast(done ? t("Git está listo. Las terminales abiertas lo encuentran desde su próxima línea.", "Git is ready. The terminals that are open find it from their next line.") : t("Descarga cancelada. No se guardó nada.", "Download cancelled. Nothing was kept."));
  } catch (error) {
    toast(problem(error as Failure));
  }
  useGitTool.setState({ progress: null });
  await lookForGit();
  refreshAllGit();
}

export async function removeGit() {
  const yes = await confirm({
    title: t("¿Quitar el Git de ConsoleFlow?", "Remove ConsoleFlow's Git?"),
    body: t("Se borra solo el que trajo la aplicación. Sin otro Git en el equipo, dejarás de ver la rama y los cambios.", "Only the one the app brought is deleted. Without another Git on this machine you will stop seeing the branch and the changes."),
    action: t("Quitar Git", "Remove Git"),
  });
  if (!yes) return;
  await ipc.gitToolRemove().catch((error) => toast(errorText(error)));
  await lookForGit();
  refreshAllGit();
}

/** Asked once, the first time the app starts where there is none. After that it is in the settings. */
export async function offerGit() {
  const tool = await lookForGit();
  if (!tool || tool.found || !tool.downloadBytes || settings().gitOffered) return;
  useSettings.getState().set("gitOffered", true);
  const yes = await confirm({
    title: t("No hay Git en este equipo. ¿Instalarlo?", "There is no Git on this machine. Install it?"),
    body: t(
      `ConsoleFlow lo usa para la rama, los cambios y las copias de trabajo. Se descargan ${bytes(tool.downloadBytes)} de GitHub y queda en la carpeta de la aplicación, sin tocar el sistema. También puedes hacerlo después en Ajustes, Terminal.`,
      `ConsoleFlow uses it for the branch, the changes and the working copies. ${bytes(tool.downloadBytes)} are downloaded from GitHub and kept in the app's folder, without touching the system. You can also do it later in Settings, Terminal.`,
    ),
    action: t("Instalar Git", "Install Git"),
  });
  if (yes) void installGit();
}
