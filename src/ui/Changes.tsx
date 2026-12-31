import { ArrowDown, ArrowUp, Check, ChevronDown, GitBranch, Minus, Plus, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Changed, FileDiff, GitInfo } from "../lib/contracts";
import { clock, count } from "../lib/format";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { isMac } from "../lib/platform";
import { readFar } from "../lib/remote";
import { fileError, openInEditor } from "../state/editor";
import { gitProblem } from "../state/git";
import { clearReview, reviewText, useReview } from "../state/review";
import { activePane, askText, confirm, openDialog, refreshAllGit, refreshGit, toast, useWorkspace } from "../state/workspace";
import { Button, IconButton } from "./bits";
import { NoFar, useFar } from "./Far";
import { Diff, isThere, Lines, Said } from "./Diff";
import { canTell, tellAgent } from "./files";
import { captureDiff } from "./Handoff";
import { AgentMark } from "./Marks";
import { type Entry, menuBelow } from "./Menu";
import { Past } from "./Past";
import { Work } from "./Work";

export const STATE: Record<Changed["state"], () => string> = {
  added: () => t("nuevo", "added"),
  modified: () => t("modificado", "modified"),
  deleted: () => t("borrado", "deleted"),
  renamed: () => t("renombrado", "renamed"),
  untracked: () => t("nuevo", "new"),
  conflict: () => t("conflicto", "conflict"),
};
/** What is being written for the next commit, by repository: changing panels does not lose it. */
const messages = new Map<string, string>();

export function Changes() {
  const pane = useWorkspace(activePane);
  const far = useFar(pane);
  const git = useWorkspace((s) => (pane ? s.git[pane.remote?.via ?? pane.id] : null));
  /** Which row is open: a file changed again after it was staged is in both lists. */
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The same, as it is now and not when it was drawn: a menu may have been open since before. */
  const doing = useRef(false);
  const [problem, setProblem] = useState("");
  /** Of a commit that was taken back: its message is there to be written again. */
  const [undone, setUndone] = useState(0);
  const root = git?.info.root;
  useEffect(() => {
    // A connection is asked by `useFar`.
    if (!pane || pane.remote) return;
    void refreshGit(pane.id);
    // While it is being looked at, and not otherwise.
    const timer = setInterval(() => document.hidden || void refreshGit(pane.id), 4000);
    return () => clearInterval(timer);
  }, [pane?.id]);
  useEffect(() => setProblem(""), [root]);
  if (pane?.remote && (!far?.root || far.problem)) return <NoFar pane={pane} />;
  if (!git || !root)
    return <p className="empty">{t("Esta carpeta no está en un repositorio de Git.", "This folder is not in a Git repository.")}</p>;
  /** One thing at a time: Git does not do two in the same repository. */
  const act = async (what: string, run: () => Promise<void>): Promise<boolean> => {
    if (doing.current) return false;
    doing.current = true;
    setBusy(what);
    setProblem("");
    const done = await run().then(() => true, (error) => (setProblem(gitProblem(error)), false));
    if (pane) await refreshGit(pane.remote?.via ?? pane.id);
    refreshAllGit();
    doing.current = false;
    setBusy(null);
    return done;
  };
  const stage = (files: Changed[], on: boolean) => act("stage", () => ipc.gitStage(root, files.flatMap((one) => (one.from ? [one.path, one.from] : [one.path])), on));
  const discard = async (file: Changed) => {
    const yes = await confirm({
      title: t(`¿Descartar los cambios de ${file.path.split("/").pop()}?`, `Discard the changes in ${file.path.split("/").pop()}?`),
      body: t("Volverá a como estaba en la última confirmación. Lo escrito desde entonces se pierde.", "It goes back to how it was in the last commit. What was written since then is lost."),
      action: t("Descartar los cambios", "Discard changes"),
      danger: true,
    });
    if (yes) await act("discard", () => ipc.gitDiscard(root, file.path));
  };
  const staged = git.files.filter((one) => one.staged && one.state !== "conflict");
  const rest = git.files.filter((one) => !one.staged || one.partly || one.state === "conflict");
  const list = (name: string, files: Changed[], on: boolean) =>
    files.length > 0 && (
      <section>
        <header>
          <h3>
            {name} <small>{files.length}</small>
          </h3>
          <IconButton label={on ? t("Quitar todos de lo preparado", "Unstage all") : t("Preparar todos", "Stage all")} disabled={busy !== null} onClick={() => void stage(files, !on)}>
            {on ? <Minus size={14} /> : <Plus size={14} />}
          </IconButton>
        </header>
        <ul className="changes">
          {files.slice(0, 500).map((one) => {
            const key = `${on} ${one.path}`;
            const at = one.path.lastIndexOf("/") + 1;
            return (
              <li key={key}>
                <div className="entry">
                  <button type="button" aria-expanded={open === key} title={`${one.path} · ${STATE[one.state]()}`} onClick={() => setOpen(open === key ? null : key)}>
                    <span className="name">
                      {one.path.slice(at)} <small>{one.path.slice(0, Math.max(0, at - 1))}</small>
                    </span>
                    <small className={one.state}>{STATE[one.state]()}</small>
                  </button>
                  <span className="entry-tools">
                    {!on && (one.state === "modified" || one.state === "deleted") && (
                      <IconButton label={t(`Descartar los cambios de ${one.path}`, `Discard the changes in ${one.path}`)} disabled={busy !== null} onClick={() => void discard(one)}>
                        <Undo2 size={13} />
                      </IconButton>
                    )}
                    <IconButton label={on ? t(`Quitar ${one.path} de lo preparado`, `Unstage ${one.path}`) : one.state === "conflict" ? t(`Dar por resuelto ${one.path}`, `Mark ${one.path} as resolved`) : t(`Preparar ${one.path}`, `Stage ${one.path}`)} disabled={busy !== null} onClick={() => void stage([one], !on)}>
                      {on ? <Minus size={14} /> : one.state === "conflict" ? <Check size={13} /> : <Plus size={14} />}
                    </IconButton>
                  </span>
                </div>
                {open === key && <Change root={root} file={one} />}
              </li>
            );
          })}
        </ul>
      </section>
    );
  return (
    <div className="git">
      <Branch info={git.info} busy={busy} act={act} />
      <Review root={root} />
      {git.files.length > 0 && <Commit key={`${root} ${undone}`} root={root} staged={staged.length} conflicts={git.info.conflicts} busy={busy} act={act} />}
      {problem && <pre className="problem" role="alert">{problem}</pre>}
      {git.files.length === 0 && <p className="empty">{t("No hay cambios desde la última confirmación.", "Nothing has changed since the last commit.")}</p>}
      <Work key={`work ${root}`} info={git.info} busy={busy} act={act} />
      {list(t("Preparados", "Staged"), staged, true)}
      {list(t("Cambios", "Changes"), rest, false)}
      <Past key={`past ${root}`} info={git.info} busy={busy} act={act} onUndone={(message) => (messages.get(root)?.trim() || messages.set(root, message), setUndone(undone + 1))} />
      <Turns projectId={pane?.projectId} onOpen={(path) => setOpen(`false ${path}`)} />
    </div>
  );
}

export type Act = (what: string, run: () => Promise<void>) => Promise<boolean>;

/** The branch, and what goes to and comes from the server. */
function Branch({ info, busy, act }: { info: GitInfo; busy: string | null; act: Act }) {
  const { root } = info;
  const branches = async (): Promise<Entry[]> => {
    const all = await ipc.gitBranches(root).catch(() => []);
    const create = async () => {
      const name = await askText({ title: t("Nueva rama", "New branch"), label: t("Nombre", "Name"), value: "", action: t("Crear", "Create") });
      if (name?.trim()) await act("switch", () => ipc.gitSwitch(root, name.trim(), true));
    };
    return [
      { label: t("Nueva rama…", "New branch…"), run: () => void create() },
      { label: t("Ver si hay algo nuevo en el servidor", "See whether the server has anything new"), run: () => void act("fetch", () => ipc.gitSync(root, "fetch")) },
      "-",
      ...all.slice(0, 40).map((name) => ({ label: name, checked: name === info.branch, run: () => void (name !== info.branch && act("switch", () => ipc.gitSwitch(root, name, false))) })),
    ];
  };
  const where = info.upstream ?? t("el servidor", "the server");
  const pull = t(`Trae a este equipo lo que otros subieron a ${where} (git pull)`, `Brings here what others pushed to ${where} (git pull)`);
  const push = info.upstream
    ? t(`Envía tus confirmaciones a ${where}, para que las vean los demás (git push)`, `Sends your commits to ${where}, for the others to see (git push)`)
    : t("Envía esta rama al servidor por primera vez (git push)", "Sends this branch to the server for the first time (git push)");
  const commits = (n: number) => t(n === 1 ? "1 confirmación" : `${n} confirmaciones`, count(n, "commit"));
  /** The same as the numbers of the buttons, in words. */
  const state = info.detached
    ? ""
    : !info.upstream
      ? readFar(root) ? t("Esta rama solo está en ese servidor.", "This branch is only on that server.") : t("Esta rama solo está en este equipo.", "This branch is only on this computer.")
      : [
          info.ahead > 0 && t(`${commits(info.ahead)} sin subir`, `${commits(info.ahead)} to push`),
          info.behind > 0 && t(`${commits(info.behind)} por bajar`, `${commits(info.behind)} to pull`),
        ].filter(Boolean).join(" · ") || t(`Al día con ${where}`, `Up to date with ${where}`);
  return (
    <>
      <div className="git-branch">
        <button type="button" className="branch" title={t("Cambiar de rama", "Change branch")} disabled={busy !== null} onClick={(e) => void menuBelow(e.currentTarget, branches)}>
          <GitBranch size={13} />
          <span>{info.branch}</span>
          <ChevronDown size={12} />
        </button>
        <span className="spacer" />
        <Button kind="quiet" title={pull} disabled={busy !== null || !info.upstream} onClick={() => void act("pull", () => ipc.gitSync(root, "pull"))}>
          <ArrowDown size={13} className={busy === "pull" || busy === "fetch" ? "pulse" : ""} /> {t("Bajar", "Pull")} {info.behind > 0 && <b>{info.behind}</b>}
        </Button>
        <Button kind="quiet" title={push} disabled={busy !== null || info.detached} onClick={() => void act("push", () => ipc.gitSync(root, "push")).then((done) => done && toast(t(`${info.branch} está en el servidor.`, `${info.branch} is on the server.`)))}>
          <ArrowUp size={13} className={busy === "push" ? "pulse" : ""} /> {info.upstream ? t("Subir", "Push") : t("Publicar", "Publish")} {info.ahead > 0 && <b>{info.ahead}</b>}
        </Button>
      </div>
      {state && <p className="git-state" title={info.upstream ? t("Según la última vez que se preguntó al servidor", "As of the last time the server was asked") : undefined}>{state}</p>}
    </>
  );
}

function Commit({ root, staged, conflicts, busy, act }: { root: string; staged: number; conflicts: number; busy: string | null; act: Act }) {
  const [message, setMessage] = useState(messages.get(root) ?? "");
  const area = useRef<HTMLTextAreaElement>(null);
  const write = (text: string) => (messages.set(root, text), setMessage(text));
  useEffect(() => {
    if (!area.current) return;
    area.current.style.height = "auto";
    area.current.style.height = `${Math.min(160, area.current.scrollHeight + 2)}px`;
  }, [message]);
  const ready = message.trim() !== "" && conflicts === 0 && busy === null;
  const commit = async () => {
    if (ready && (await act("commit", () => ipc.gitCommit(root, message, staged === 0)))) write("");
  };
  return (
    <div className="git-commit">
      <textarea
        ref={area}
        rows={1}
        value={message}
        aria-label={t("Mensaje de la confirmación", "Commit message")}
        placeholder={t("Qué cambia", "What changes")}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void commit();
        }}
      />
      <Button kind="main" disabled={!ready} title={isMac() ? "⌘↩" : "Ctrl+Enter"} onClick={() => void commit()}>
        {staged === 0 ? t("Confirmar todo", "Commit all") : t(`Confirmar ${staged}`, `Commit ${staged}`)}
      </Button>
      {conflicts > 0 && <small className="problem">{t("Resuelve los conflictos antes de confirmar.", "Resolve the conflicts before you commit.")}</small>}
    </div>
  );
}

/** What was said about the lines, on its way to the agent. */
function Review({ root }: { root: string }) {
  const all = useReview((s) => s.all);
  const mine = all.filter((one) => one.root === root);
  if (mine.length === 0) return null;
  return (
    <div className="review">
      <span>{count(mine.length, t("comentario", "comment"))}</span>
      <Button kind="quiet" onClick={() => clearReview(root)}>
        {t("Borrar", "Delete")}
      </Button>
      <Button kind="main" title={t("Los deja escritos en su mensaje, sin enviarlo", "Leaves them written in its message, without sending it")} onClick={() => tellAgent(reviewText(mine)) && clearReview(root)}>
        {t("Pasar al agente", "Give to the agent")}
      </Button>
    </div>
  );
}

/** What changed in a file: since the last commit, since the one `since` says, or in the one that `commit` says. */
export function Change({ root, file, since = null, commit }: { root: string; file: Changed; since?: string | null; commit?: string }) {
  const said = useReview((s) => s.all);
  const [diff, setDiff] = useState<FileDiff | string | null>(null);
  useEffect(() => {
    let old = false;
    (commit ? ipc.gitCommitDiff(root, file.path, file.from, commit) : ipc.gitDiff(root, file.path, file.from, since)).then((found) => !old && setDiff(found), (error) => !old && setDiff(errorText(error)));
    return () => {
      old = true;
    };
  }, [root, file, since, commit]);
  if (diff === null) return null;
  const why = typeof diff === "string" ? diff : diff.binary ? t("Es un archivo binario.", "It is a binary file.") : diff.tooBig ? t("Es demasiado grande para compararlo aquí.", "It is too big to compare here.") : null;
  if (why !== null || typeof diff === "string")
    return (
      <div className="change">
        <p className="dim">{why}</p>
      </div>
    );
  // What is said is about the lines there are now.
  const mine = commit ? [] : said.filter((one) => one.root === root && one.path === file.path);
  const patch = `--- ${file.from ?? file.path}\n+++ ${file.path}\n${diff.hunks.map((h) => `@@ -${h.oldStart} +${h.newStart} @@\n${h.lines.join("\n")}`).join("\n")}\n`;
  const tell = () => tellAgent(patch);
  return (
    <div className="change">
      <Diff hunks={diff.hunks} about={canTell() && !commit ? { root, path: file.path } : undefined} remarks={mine} />
      {mine.filter((one) => !isThere(one, diff.hunks)).map((one) => <Said key={one.id} one={one} where={t(`Línea ${one.line}, que ya cambió. `, `Line ${one.line}, which has changed. `)} />)}
      {file.state !== "deleted" && (
        <Button kind="quiet" onClick={() => void openInEditor(root, file.path, diff.hunks[0]?.newStart ?? null).catch((error) => toast(fileError(error, file.path)))}>
          {t("Abrir en el editor", "Open in the editor")}
        </Button>
      )}
      {canTell() && <Button kind="quiet" onClick={() => openDialog({ type: "handoff", pane: activePane()?.id ?? null, source: captureDiff(root, file, diff, commit ?? since ?? "") })}>Flow Handoff…</Button>}
      {canTell() && (
        <Button kind="quiet" onClick={tell}>
          {t("Pasar al agente", "Give to the agent")}
        </Button>
      )}
    </div>
  );
}

/** What each message to an agent ended up writing. Only the agents that say so (Claude Code) are here. */
function Turns({ projectId, onOpen }: { projectId: string | undefined; onOpen: (path: string) => void }) {
  const turns = useWorkspace((s) => s.turns);
  const panes = useWorkspace((s) => s.panes);
  const [open, setOpen] = useState<string | null>(null);
  const mine = Object.values(turns)
    .flat()
    .filter((turn) => panes[turn.sessionId]?.projectId === projectId)
    .sort((a, b) => b.since - a.since);
  if (mine.length === 0) return null;
  return (
    <section className="turns">
      <header>
        <h3>{t("Por agente", "By agent")}</h3>
      </header>
      <ul>
        {mine.slice(0, 20).map((turn) => {
          const [added, removed] = turn.edits.reduce((sum, one) => [sum[0] + one.added, sum[1] + one.removed], [0, 0]);
          return (
            <li key={turn.runId}>
              <button type="button" aria-expanded={open === turn.runId} onClick={() => setOpen(open === turn.runId ? null : turn.runId)}>
                <AgentMark agent={panes[turn.sessionId]?.agent ?? null} />
                <span className="name" title={turn.task}>{turn.task || panes[turn.sessionId]?.profile.name}</span>
                <small>{count(turn.edits.length, t("archivo", "file"))}</small>
                <Lines added={added} removed={removed} />
                <small>{clock(turn.since)}</small>
              </button>
              {open === turn.runId && (
                <ul>
                  {turn.edits.map((one) => (
                    <li key={one.path}>
                      <button type="button" title={one.path} onClick={() => onOpen(one.path)}>
                        <span className="name">{one.path}</span>
                        <Lines added={one.added} removed={one.removed} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
