import { ChevronRight, GitMerge, GitPullRequest, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { GitInfo, Work as Done } from "../lib/contracts";
import { count } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { shortPath } from "../lib/platform";
import { pullUrl } from "../lib/pull";
import { closePane, confirm, forgetProject, openTab, toast, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Button } from "./bits";
import { type Act, Change, STATE } from "./Changes";

/** What a branch has done since it left the one it comes from, and what is done with it when it is ready: to
 *  look at it whole, to take it there, to propose it, and to take its copy away. */
export function Work({ info, busy, act }: { info: GitInfo; busy: string | null; act: Act }) {
  const { root, branch } = info;
  const git = useWorkspace((s) => Object.values(s.git).find((one) => one?.info.root === root));
  const [work, setWork] = useState<Done | null>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  useEffect(() => {
    // Asked again when something was done from here, and when Git says something else.
    if (busy) return;
    let old = false;
    ipc.gitWork(root).then((found) => !old && setWork(found), () => !old && setWork(null));
    return () => {
      old = true;
    };
  }, [root, branch, git, busy]);
  if (!work || (work.commits === 0 && work.files.length === 0 && !work.main)) return null;
  const { base, main } = work;
  const commits = (n: number) => t(n === 1 ? "1 confirmación" : `${n} confirmaciones`, count(n, "commit"));
  const url = pullUrl(work.remote, branch, work.basePublished ? base : null);
  const loose = info.changes > 0;
  const nothing = work.commits === 0;
  const why = loose ? t("Confirma antes los cambios de esta copia.", "Commit the changes of this copy first.") : nothing ? t(`Todo está ya en ${base}.`, `Everything is already in ${base}.`) : undefined;

  const merge = async () => {
    const yes = await confirm({
      title: t(`¿Integrar ${branch} en ${base}?`, `Merge ${branch} into ${base}?`),
      body: t(
        `Se lleva ${commits(work.commits)} a ${shortPath(main as string)}. Si algo choca, se deshace y esa carpeta queda como estaba. No se sube nada.`,
        `Takes ${commits(work.commits)} to ${shortPath(main as string)}. If something clashes it is undone and that folder stays as it was. Nothing is pushed.`,
      ),
      action: t("Integrar", "Merge"),
    });
    if (yes && (await act("merge", () => ipc.gitMerge(root)))) toast(t(`${branch} ya está en ${base}.`, `${branch} is now in ${base}.`), { label: t("Quitar la copia", "Remove the copy"), run: () => void remove() });
  };
  const propose = async () => {
    if (await act("push", () => ipc.gitSync(root, "push"))) await ipc.openExternal(url as string);
  };
  const inside = () => Object.values(useWorkspace.getState().panes).filter((pane) => {
    const at = terms.get(pane.id)?.snapshot().cwd || pane.cwd;
    if (pane.remote) return false;
    return at === root || at.startsWith(`${root}/`) || at.startsWith(`${root}\\`);
  });
  const remove = async () => {
    const here = inside().length;
    const yes = await confirm({
      title: t("¿Quitar esta copia de trabajo?", "Remove this working copy?"),
      body: [
        t(`Se borra la carpeta ${shortPath(root)}, también lo que Git ignora en ella (.env, dependencias).`, `The folder ${shortPath(root)} is deleted, with what Git ignores in it (.env, dependencies).`),
        here > 0 && t(here === 1 ? "Se cierra la terminal que está ahí." : `Se cierran las ${here} terminales que están ahí.`, here === 1 ? "The terminal that is there is closed." : `The ${here} terminals that are there are closed.`),
        t(`La rama ${branch} solo se borra si todo lo suyo ya está integrado.`, `The branch ${branch} is only deleted if all of it is already merged.`),
      ].filter(Boolean).join(" "),
      action: t("Quitar la copia", "Remove the copy"),
      danger: true,
    });
    if (!yes) return;
    let gone = false;
    const done = await act("remove", async () => {
      gone = await ipc.gitWorktreeRemove(root);
    });
    if (!done) return;
    const { panes, projects } = useWorkspace.getState();
    const leaving = inside();
    const project = projects.find((one) => one.path === root);
    // The work goes on where the copy came from.
    if (!Object.values(panes).some((pane) => !leaving.includes(pane) && projects.find((one) => one.id === pane.projectId)?.path === main)) await openTab({ cwd: main as string });
    for (const pane of leaving) await closePane(pane.id, true);
    if (project) await forgetProject(project.id);
    toast(gone ? t(`Se quitaron la copia y la rama ${branch}.`, `The copy and the branch ${branch} were removed.`) : t(`Se quitó la copia. La rama ${branch} sigue ahí: tiene algo sin integrar.`, `The copy was removed. The branch ${branch} is still there: it has something that is not merged.`));
  };

  return (
    <section className="work" aria-label={t(`Respecto a ${base}`, `Compared to ${base}`)}>
      <button type="button" className="work-head" aria-expanded={open} title={t("Revisar todo lo de esta rama", "Review everything in this branch")} onClick={() => setOpen(!open)}>
        <ChevronRight size={13} className={open ? "open" : ""} />
        <span className="name">{t(`Respecto a ${base}`, `Compared to ${base}`)}</span>
        <small>
          {[work.commits > 0 && commits(work.commits), count(work.files.length, t("archivo", "file")), work.behind > 0 && t(`le faltan ${work.behind}`, `${work.behind} behind`)].filter(Boolean).join(" · ")}
        </small>
      </button>
      {open && (
        <ul className="changes">
          {work.files.length === 0 && <li className="dim">{t("No hay diferencias.", "There are no differences.")}</li>}
          {work.files.slice(0, 500).map((one) => {
            const at = one.path.lastIndexOf("/") + 1;
            return (
              <li key={one.path}>
                <div className="entry">
                  <button type="button" aria-expanded={file === one.path} title={one.path} onClick={() => setFile(file === one.path ? null : one.path)}>
                    <span className="name">
                      {one.path.slice(at)} <small>{one.path.slice(0, Math.max(0, at - 1))}</small>
                    </span>
                    <small className={one.state}>{STATE[one.state]()}</small>
                  </button>
                </div>
                {file === one.path && <Change root={root} file={one} since={work.since} />}
              </li>
            );
          })}
        </ul>
      )}
      <div className="row wrap">
        {main && (
          <Button title={why ?? t(`Lleva esta rama a ${base}, en este equipo (git merge)`, `Takes this branch to ${base}, on this computer (git merge)`)} disabled={busy !== null || why !== undefined} onClick={() => void merge()}>
            <GitMerge size={13} /> {t(`Integrar en ${base}`, `Merge into ${base}`)}
          </Button>
        )}
        {url && work.commits > 0 && (
          <Button title={t("Sube la rama y abre en el navegador la página para proponerla", "Pushes the branch and opens the page to propose it in the browser")} disabled={busy !== null} onClick={() => void propose()}>
            <GitPullRequest size={13} /> {t("Abrir un PR", "Open a PR")}
          </Button>
        )}
        {main && (
          <Button kind="quiet" title={loose ? why : shortPath(root)} disabled={busy !== null || loose} onClick={() => void remove()}>
            <Trash2 size={13} /> {t("Quitar la copia", "Remove the copy")}
          </Button>
        )}
      </div>
    </section>
  );
}
