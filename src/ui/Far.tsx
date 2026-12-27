import { FolderInput } from "lucide-react";
import { useEffect } from "react";
import { t } from "../lib/i18n";
import { isWindows } from "../lib/platform";
import { readFar } from "../lib/remote";
import { chooseFar, goFar, lookFar, tryFarAgain } from "../state/far";
import { type Pane, useWorkspace } from "../state/workspace";
import { Button, IconButton } from "./bits";
import { type Entry, menuBelow } from "./Menu";

/** How often the server is asked while its files are in sight. On Windows each question signs in again. */
const EVERY = () => (isWindows() ? 20_000 : 3000);

/** Keeps the folder of the server of that terminal up to date while whoever calls it is in sight. */
export function useFar(pane: Pane | undefined) {
  const id = pane?.remote ? (pane.remote.via ?? pane.id) : null;
  useEffect(() => {
    if (!id) return;
    void lookFar(id);
    const timer = setInterval(() => document.hidden || void lookFar(id), EVERY());
    return () => clearInterval(timer);
  }, [id]);
  return useWorkspace((s) => (id ? s.far[id] : undefined));
}

/** What there is instead of its files while the server has not said where they are, or cannot. */
export function NoFar({ pane }: { pane: Pane }) {
  const id = pane.remote?.via ?? pane.id;
  const far = useWorkspace((s) => s.far[id]);
  const name = pane.title ?? pane.profile.name;
  if (!far?.problem) return <p className="empty">{t(`Cuando entres en ${name}, aquí verás sus archivos.`, `When you are in ${name}, its files show up here.`)}</p>;
  return (
    <div className="empty far-problem" role="alert">
      <p>{far.problem}</p>
      <Button onClick={() => tryFarAgain(id)}>{t("Reintentar", "Try again")}</Button>
    </div>
  );
}

/** Which folder of the server is seen: where its terminal is, or one that somebody chooses. */
export function FarFolder({ pane }: { pane: Pane }) {
  const id = pane.remote?.via ?? pane.id;
  const far = useWorkspace((s) => s.far[id]);
  const real = useWorkspace((s) => s.panes[id]);
  if (!far || !real) return null;
  const dir = readFar(far.root)?.dir ?? "/";
  const entries = (): Entry[] => [
    { label: t("Ir donde esté la terminal", "Go where the terminal is"), checked: far.chosen === null, run: () => void goFar(id, null) },
    { label: t("Subir una carpeta", "Go up a folder"), disabled: dir === "/", run: () => void goFar(id, dir.slice(0, dir.lastIndexOf("/")) || "/") },
    { label: t("Otra carpeta…", "Another folder…"), run: () => void chooseFar(real) },
  ];
  return (
    <IconButton label={t("Elegir la carpeta del servidor", "Choose the folder of the server")} onClick={(e) => void menuBelow(e.currentTarget, entries())}>
      <FolderInput size={14} />
    </IconButton>
  );
}
