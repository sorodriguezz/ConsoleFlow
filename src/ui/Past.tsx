import { ChevronRight, Ellipsis, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import type { Changed, GitInfo, Past as Commit } from "../lib/contracts";
import { brief, count } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { baseName } from "../lib/platform";
import { useSettings } from "../state/settings";
import { confirm, toast, useWorkspace } from "../state/workspace";
import { Button, IconButton } from "./bits";
import { type Act, Change, STATE } from "./Changes";
import { canTell, tellAgent } from "./files";
import { type Entry, menuBelow, openMenu } from "./Menu";

/** Whether it is unfolded, and of which file when it is only of one. */
const usePast = create<{ open: boolean; file: { root: string; path: string } | null }>(() => ({ open: false, file: null }));
/** Shows it, of everything or of one file. */
export function showPast(file: { root: string; path: string } | null = null) {
  usePast.setState({ open: true, file });
  useWorkspace.setState({ inspectorTab: "changes" });
  useSettings.getState().set("inspector", true);
  requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(".past-git")?.scrollIntoView({ block: "start" })));
}

const STEP = 30;
const when = (at: number) => {
  const ago = Date.now() - at;
  return ago < 7 * 86_400_000 ? brief(ago) : new Date(at).toLocaleDateString(lang(), { day: "numeric", month: "short", ...(ago > 300 * 86_400_000 ? { year: "numeric" } : {}) });
};

/** The commits of this branch: what each one said and changed. The last one can be taken back while it is only here. */
export function Past({ info, busy, act, onUndone }: { info: GitInfo; busy: string | null; act: Act; onUndone: (message: string) => void }) {
  const { root } = info;
  const { open, file } = usePast();
  const path = file?.root === root ? file.path : null;
  const [all, setAll] = useState<Commit[]>([]);
  const [many, setMany] = useState(STEP);
  const [more, setMore] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => (setMany(STEP), setChosen(null), setAll([])), [root, path]);
  // One made in a terminal moves the head; a push, what is ahead.
  useEffect(() => {
    if (!open || busy) return;
    let old = false;
    ipc.gitLog(root, path, 0, many + 1).then(
      (found) => {
        if (old) return;
        setMore(found.length > many);
        setAll(found.slice(0, many));
      },
      (error) => old || toast(errorText(error)),
    );
    return () => {
      old = true;
    };
  }, [open, root, path, many, busy, info.head, info.ahead]);
  // What is on the server is somebody else's too. The other side asks again before doing it.
  const undoable = !path && (info.upstream === null || info.ahead > 0);
  const undo = async (one: Commit) => {
    const yes = await confirm({
      title: t("¿Deshacer la última confirmación?", "Undo the last commit?"),
      body: t(`«${one.subject}» deja de estar en la historia. Sus cambios vuelven a Preparados y no se pierde nada.`, `“${one.subject}” leaves the history. Its changes go back to Staged and nothing is lost.`),
      action: t("Deshacer", "Undo"),
    });
    if (!yes) return;
    let message = "";
    if (await act("undo", async () => void (message = await ipc.gitUndoCommit(root, one.id)))) onUndone(message);
  };
  const entries = (one: Commit, first: boolean): Entry[] => [
    { label: t("Copiar el identificador", "Copy the identifier"), run: () => void navigator.clipboard.writeText(one.id).then(() => toast(t("Copiado.", "Copied."))) },
    { label: t("Copiar el mensaje", "Copy the message"), run: () => void ipc.gitCommitFiles(root, one.id).then(([message]) => navigator.clipboard.writeText(message)).then(() => toast(t("Copiado.", "Copied."))) },
    ...(canTell() ? [{ label: t("Pasar al agente", "Give to the agent"), run: () => void tellAgent(`${t("La confirmación", "The commit")} ${one.id.slice(0, 10)} («${one.subject}») `) }] : []),
    ...(first && undoable ? ["-" as const, { label: t("Deshacer esta confirmación…", "Undo this commit…"), run: () => void undo(one) }] : []),
  ];
  return (
    <section className="past-git" aria-label={t("Historial", "History")}>
      <button type="button" className="work-head" aria-expanded={open} onClick={() => usePast.setState({ open: !open })}>
        <ChevronRight size={13} className={open ? "open" : ""} />
        <span className="name">{t("Historial", "History")}</span>
      </button>
      {open && path && (
        <p className="past-of" title={path}>
          <span className="name">{t(`Solo ${baseName(path)}`, `Only ${baseName(path)}`)}</span>
          <IconButton label={t("Ver el de todo", "See the one of everything")} onClick={() => usePast.setState({ file: null })}>
            <X size={12} />
          </IconButton>
        </p>
      )}
      {open && (
        <ul className="commits">
          {all.map((one, at) => (
            <li key={one.id}>
              <div className="entry">
                <button
                  type="button"
                  className="commit"
                  aria-expanded={chosen === one.id}
                  title={`${one.subject}\n${one.author} · ${new Date(one.at).toLocaleString(lang())} · ${one.id.slice(0, 10)}`}
                  onClick={() => setChosen(chosen === one.id ? null : one.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openMenu({ x: e.clientX, y: e.clientY }, entries(one, at === 0));
                  }}
                >
                  <i className={!path && at < info.ahead ? "here" : ""} />
                  <span className="name">{one.subject}</span>
                  <small className="by">
                    <span>{one.author}</span>
                    {one.names.slice(0, 2).map((name) => (
                      <em key={name}>{name}</em>
                    ))}
                  </small>
                  <small>{when(one.at)}</small>
                </button>
                <span className="entry-tools">
                  {at === 0 && undoable && (
                    <IconButton label={t("Deshacer la última confirmación", "Undo the last commit")} disabled={busy !== null} onClick={() => void undo(one)}>
                      <Undo2 size={13} />
                    </IconButton>
                  )}
                  <IconButton label={t(`Más acciones de «${one.subject}»`, `More actions for “${one.subject}”`)} onClick={(e) => void menuBelow(e.currentTarget, entries(one, at === 0))}>
                    <Ellipsis size={14} />
                  </IconButton>
                </span>
              </div>
              {chosen === one.id && <Inside root={root} commit={one} path={path} />}
            </li>
          ))}
          {all.length === 0 && <li className="dim">{t("Todavía no hay confirmaciones.", "There are no commits yet.")}</li>}
        </ul>
      )}
      {open && more && (
        <Button kind="quiet" onClick={() => setMany(many + STEP * 2)}>
          {t("Ver más", "Show more")}
        </Button>
      )}
    </section>
  );
}

/** The rest of what it says, and its files. */
function Inside({ root, commit, path }: { root: string; commit: Commit; path: string | null }) {
  const [seen, setSeen] = useState<{ body: string; files: Changed[] } | null>(null);
  const [file, setFile] = useState<string | null>(null);
  useEffect(() => {
    let old = false;
    ipc.gitCommitFiles(root, commit.id).then(
      ([message, files]) => {
        if (old) return;
        setSeen({ body: message.split("\n").slice(1).join("\n").trim(), files });
        // With one there is nothing to choose; of a file, it is that one.
        setFile(files.length === 1 ? files[0].path : (files.find((one) => one.path === path)?.path ?? null));
      },
      (error) => old || setSeen({ body: errorText(error), files: [] }),
    );
    return () => {
      old = true;
    };
  }, [root, commit.id, path]);
  if (!seen) return null;
  return (
    <div className="commit-inside">
      {seen.body && <p>{seen.body}</p>}
      {seen.files.length > 1 && <small>{count(seen.files.length, t("archivo", "file"))}</small>}
      <ul className="changes">
        {seen.files.slice(0, 500).map((one) => {
          const at = one.path.lastIndexOf("/") + 1;
          return (
            <li key={one.path}>
              <div className="entry">
                <button type="button" aria-expanded={file === one.path} title={one.from ? `${one.from} → ${one.path}` : one.path} onClick={() => setFile(file === one.path ? null : one.path)}>
                  <span className="name">
                    {one.path.slice(at)} <small>{one.path.slice(0, Math.max(0, at - 1))}</small>
                  </span>
                  <small className={one.state}>{STATE[one.state]()}</small>
                </button>
              </div>
              {file === one.path && <Change root={root} file={one} commit={commit.id} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
