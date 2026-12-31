import { ChevronRight, Ellipsis, FilePlus2, FolderPlus, SquareTerminal, TextSearch, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import type { Changed, Entry as Item, Found, Hit } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { baseName, isMac, isWindows, platform, shortPath, within } from "../lib/platform";
import { readFar } from "../lib/remote";
import { absolute, beside, drop, fileError, openIn, openInEditor, renamed, useEditor } from "../state/editor";
import { activePane, activeProject, askText, confirm, openTab, placeInFront, refreshGit, rootInFront, toast, useWorkspace } from "../state/workspace";
import { download, upload } from "../state/remotes";
import { IconButton } from "./bits";
import { FileMark } from "./FileMark";
import { FarFolder, NoFar, useFar } from "./Far";
import { grab, wasDragged } from "./drag";
import { agentPane, canTell, giveAgent, insertPaths, showFile, showInFolder } from "./files";
import { hasGit } from "../state/installed";
import { type Entry, menuBelow, openMenu } from "./Menu";
import { showPast } from "./Past";
import { goFar } from "../state/far";

/** What is unfolded in each project, and what was in each folder the last time. */
const useTree = create<{ open: Record<string, string[]>; seen: Record<string, Item[]>; failed: Record<string, string> }>(() => ({ open: {}, seen: {}, failed: {} }));
const at = (root: string, dir: string) => `${root}\0${dir}`;
const above = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

async function read(root: string, dir: string) {
  const key = at(root, dir);
  try {
    const items = await ipc.listFolder(root, dir);
    // The same list again would draw everything again.
    if (JSON.stringify(useTree.getState().seen[key]) !== JSON.stringify(items)) useTree.setState((s) => ({ seen: { ...s.seen, [key]: items } }));
    if (useTree.getState().failed[key]) useTree.setState((s) => ({ failed: { ...s.failed, [key]: "" } }));
  } catch (error) {
    const why = fileError(error, dir || root);
    if (useTree.getState().failed[key] !== why) useTree.setState((s) => ({ failed: { ...s.failed, [key]: why }, seen: { ...s.seen, [key]: [] } }));
  }
}
/** The folder that is shown, and what is unfolded in it. */
const refresh = (root: string, top = placeInFront().dir) => Promise.all([top, ...(useTree.getState().open[root] ?? []).filter((dir) => !top || dir.startsWith(`${top}/`))].map((dir) => read(root, dir)));
/** While it is being looked at: agents and commands make files too. Each folder of a server is a question to it. */
const EVERY = (root: string) => (!readFar(root) ? 3000 : isWindows() ? 60_000 : 9000);
function unfold(root: string, dir: string, on: boolean) {
  useTree.setState((s) => ({ open: { ...s.open, [root]: on ? [...new Set([...(s.open[root] ?? []), dir])] : (s.open[root] ?? []).filter((one) => one !== dir) } }));
  if (on) void read(root, dir);
}
/** Unfolds every folder on the way to it. */
function reveal(root: string, path: string) {
  for (let dir = above(path); dir; dir = above(dir)) unfold(root, dir, true);
}

const open = (root: string, path: string) => openInEditor(root, path).catch((error) => void (readFar(root) ? toast(fileError(error, path)) : showFile(absolute({ root, path }), fileError(error, path))));

/** More than these are not read one by one: another letter does more. */
const MOST = 200;
const MARK: Record<Changed["state"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R", untracked: "U", conflict: "!" };
interface Row {
  path: string;
  name: string;
  isDir: boolean;
  level: number;
  dim: boolean;
}

export function Files() {
  const project = useWorkspace(activeProject);
  const pane = useWorkspace(activePane);
  const root = useWorkspace(rootInFront);
  const far = useFar(pane);
  const there = readFar(root);
  const { open: unfolded, seen, failed } = useTree();
  const git = useWorkspace((s) => s.git[activePane(s)?.remote?.via ?? activePane(s)?.id ?? ""]);
  const dir = useWorkspace((s) => placeInFront(s).dir);
  const stands = useWorkspace((s) => placeInFront(s).at);
  const front = useEditor((s) => {
    const { file } = beside(root, pane?.id, s);
    return !file ? undefined : file.root === root ? file.path : there || readFar(file.root) ? undefined : (within(root, absolute(file)) ?? undefined);
  });
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const inside = useWorkspace((s) => s.looksFor === "text");
  const [here, setHere] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const isHome = there ? there.dir === far?.home || there.dir === "/" : [platform.home, "/"].includes(absolute({ root, path: dir }).replace(/(.)\/$/, "$1"));

  useEffect(() => {
    if (!root) return;
    setQuery("");
    void refresh(root, dir);
    const timer = setInterval(() => {
      if (document.hidden) return;
      void refresh(root, dir);
      const pane = activePane();
      if (pane && !pane.remote) void refreshGit(pane.id);
    }, EVERY(root));
    return () => clearInterval(timer);
  }, [root, dir]);
  // In a repository the terminal is followed inside its tree.
  useEffect(() => {
    if (!stands) return;
    reveal(root, join(stands, "x"));
    setHere(stands);
  }, [root, stands]);
  useEffect(() => {
    if (!front) return;
    reveal(root, front);
    setHere(front);
  }, [root, front]);
  useEffect(() => {
    if (!query.trim() || !root || inside) return setFound(null);
    let old = false;
    const timer = setTimeout(() => void ipc.findFiles(dir ? absolute({ root, path: dir }) : root, query, MOST).then((all) => !old && setFound(all.map((one) => ({ ...one, path: join(dir, one.path) }))), () => !old && setFound([])), 80);
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [root, dir, query, inside]);
  useEffect(() => {
    if (here) list.current?.querySelector('[data-here="true"]')?.scrollIntoView({ block: "nearest" });
  }, [here]);

  const rows = useMemo(() => {
    const all: Row[] = [];
    const add = (dir: string, level: number, dim: boolean) => {
      for (const one of seen[at(root, dir)] ?? []) {
        const path = join(dir, one.name);
        all.push({ path, name: one.name, isDir: one.isDir, level, dim: dim || one.ignored });
        if (one.isDir && unfolded[root]?.includes(path)) add(path, level + 1, dim || one.ignored);
      }
    };
    add(dir, 1, false);
    return all;
  }, [root, dir, seen, unfolded]);
  const { states, touched } = useMemo(() => {
    const states = new Map(git?.info.root === root ? git.files.map((one) => [one.path, one.state]) : []);
    const touched = new Set<string>();
    for (const path of states.keys()) for (let dir = above(path); dir; dir = above(dir)) touched.add(dir);
    return { states, touched };
  }, [git, root]);

  if (pane?.remote && (!root || far?.problem)) return <NoFar pane={pane} />;
  if (!project || !pane) return <p className="empty">{t("Abre una carpeta para ver sus archivos.", "Open a folder to see its files.")}</p>;

  const make = async (dir: string, folder: boolean) => {
    const name = await askText({
      title: folder ? t("Nueva carpeta", "New folder") : t("Nuevo archivo", "New file"),
      label: dir ? t(`Nombre, dentro de ${dir}`, `Name, inside ${dir}`) : t("Nombre", "Name"),
      value: "",
      action: t("Crear", "Create"),
    });
    const path = name?.trim() && join(dir, name.trim().replace(/^\/+|\/+$/g, ""));
    if (!path) return;
    try {
      await ipc.fileCreate(root, path, folder);
      reveal(root, folder ? join(path, "x") : path);
      await refresh(root);
      setHere(path);
      if (folder) return;
      await open(root, path);
      // There is nothing to see in it yet.
      useEditor.setState((s) => ({ asCode: s.active[root] ?? null }));
    } catch (error) {
      toast(fileError(error, path));
    }
  };
  const rename = async (row: Row) => {
    const name = await askText({ title: t("Cambiar nombre", "Rename"), label: t("Nombre", "Name"), value: row.name, action: t("Guardar", "Save") });
    const to = name?.trim() && join(above(row.path), name.trim());
    if (!to || to === row.path) return;
    try {
      await ipc.fileRename(root, row.path, to);
      renamed(root, row.path, to);
      if (row.isDir && unfolded[root]?.includes(row.path)) (unfold(root, row.path, false), unfold(root, to, true));
      await refresh(root);
      setHere(to);
    } catch (error) {
      toast(fileError(error, to));
    }
  };
  const remove = async (row: Row) => {
    const unsaved = openIn(root, row.path).some((one) => one.dirty) ? t(" Tiene cambios sin guardar, que se pierden.", " It has unsaved changes, which are lost.") : "";
    const what = row.isDir ? t("Se borra con todo lo que tiene dentro.", "It is deleted with everything inside.") : "";
    const where = there ? t("En el servidor no hay Papelera: no se puede deshacer.", "There is no trash on the server: it cannot be undone.") : t("Va a la Papelera, y de ahí se puede recuperar.", "It goes to the trash, and can be recovered from there.");
    const yes = await confirm({
      title: row.isDir ? t(`¿Borrar la carpeta «${row.name}»?`, `Delete the folder “${row.name}”?`) : t(`¿Borrar «${row.name}»?`, `Delete “${row.name}”?`),
      body: `${what} ${where}${unsaved}`.trim(),
      action: t("Borrar", "Delete"),
      detail: row.path,
      danger: true,
    });
    if (!yes) return;
    try {
      await ipc.fileRemove(root, row.path);
      for (const one of openIn(root, row.path)) drop(one.id);
      for (const dir of unfolded[root] ?? []) if (dir === row.path || dir.startsWith(`${row.path}/`)) unfold(root, dir, false);
      setFound((all) => all && all.filter((one) => one.path !== row.path && !one.path.startsWith(`${row.path}/`)));
      setHere(above(row.path));
    } catch (error) {
      toast(fileError(error, row.path));
    }
    await refresh(root);
  };
  const removing = (row: Row): Entry => ({ label: t("Borrar…", "Delete…"), key: isMac() ? "⌘⌫" : t("Supr", "Del"), danger: true, run: () => void remove(row) });
  const entries = (row: Row): Entry[] => {
    const whole = absolute({ root, path: row.path });
    const dir = row.isDir ? row.path : above(row.path);
    const pane = activePane();
    const history = !row.isDir && (there || hasGit()) && git?.info.root === root ? [{ label: t("Ver su historial", "See its history"), run: () => showPast({ root, path: row.path }) }] : [];
    if (there && pane?.remote) {
      const connection = useWorkspace.getState().panes[pane.remote.via ?? pane.id] ?? pane;
      return [
        ...(row.isDir ? [] : [{ label: t("Abrir", "Open"), run: () => void open(root, row.path) }, "-" as const]),
        { label: t("Nuevo archivo…", "New file…"), run: () => void make(dir, false) },
        { label: t("Nueva carpeta…", "New folder…"), run: () => void make(dir, true) },
        { label: t("Cambiar nombre…", "Rename…"), run: () => void rename(row) },
        "-",
        { label: t("Bajar a este equipo…", "Download to this computer…"), run: () => void download(connection, whole) },
        { label: t("Subir un archivo aquí…", "Upload a file here…"), run: () => void ipc.pickFile().then((path) => void (path && upload(connection, [path], absolute({ root, path: dir })))) },
        "-",
        ...(row.isDir ? [{ label: t("Ver solo esta carpeta", "See only this folder"), run: () => void goFar(connection.id, whole) }] : []),
        { label: t("Escribir la ruta en la terminal", "Type the path in the terminal"), run: () => void insertPaths(connection, [whole]) },
        ...history,
        { label: t("Copiar la ruta", "Copy path"), run: () => void navigator.clipboard.writeText(whole) },
        "-",
        removing(row),
      ];
    }
    return [
      ...(row.isDir ? [] : [{ label: t("Abrir", "Open"), run: () => void open(root, row.path) }, "-" as const]),
      { label: t("Nuevo archivo…", "New file…"), run: () => void make(dir, false) },
      { label: t("Nueva carpeta…", "New folder…"), run: () => void make(dir, true) },
      { label: t("Cambiar nombre…", "Rename…"), run: () => void rename(row) },
      "-",
      ...(row.isDir ? [{ label: t("Abrir una terminal aquí", "Open a terminal here"), run: () => void openTab({ cwd: whole }) }] : canTell() ? [{ label: t("Adjuntar al agente", "Attach to the agent"), disabled: !agentPane(), run: () => giveAgent([whole]) }] : []),
      { label: t("Escribir la ruta en la terminal", "Type the path in the terminal"), disabled: !pane, run: () => void (pane && insertPaths(pane, [whole])) },
      ...history,
      { label: t("Copiar la ruta", "Copy path"), run: () => void navigator.clipboard.writeText(whole) },
      { label: showInFolder.name(), run: () => void showInFolder.run(whole) },
      "-",
      removing(row),
    ];
  };
  /** As whoever reads it there knows it. */
  const whole = (row: Row) => absolute({ root, path: row.path });
  const press = (row: Row) => {
    setHere(row.path);
    // A folder that was looked for is shown in its place, open.
    if (row.isDir && found) {
      reveal(root, join(row.path, "x"));
      setQuery("");
    } else if (row.isDir) unfold(root, row.path, !unfolded[root]?.includes(row.path));
    else void open(root, row.path);
  };
  const shown: Row[] = found?.map(({ path, isDir, ignored }) => ({ path, name: baseName(path), isDir, level: 1, dim: ignored })) ?? rows;
  const first = shown.some((one) => one.path === here) ? here : shown[0]?.path;
  const step = (to: Row | undefined) => {
    if (!to) return;
    setHere(to.path);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[data-here="true"]')?.focus());
  };
  const problem = failed[at(root, dir)];
  return (
    <>
      <div className="files-head">
        <span className="name" title={there ? there.dir : shortPath(dir ? absolute({ root, path: dir }) : root)}>
          {there ? baseName(there.dir) || "/" : dir ? baseName(dir) : project.name}
          {there && <small> {pane.title ?? pane.profile.name}</small>}
        </span>
        {there && <FarFolder pane={pane} />}
        <IconButton label={t("Nuevo archivo", "New file")} onClick={() => void make(dir, false)}>
          <FilePlus2 size={14} />
        </IconButton>
        <IconButton label={t("Nueva carpeta", "New folder")} onClick={() => void make(dir, true)}>
          <FolderPlus size={14} />
        </IconButton>
      </div>
      {/* The whole home folder is too much to go through, and most of it is not anybody's project. */}
      {!isHome && (
        <div className="files-find">
          <input
            type="text"
            className="find-file"
            placeholder={inside ? t("Buscar dentro de los archivos", "Search inside the files") : t("Buscar archivos y carpetas", "Find files and folders")}
            aria-label={inside ? t("Buscar dentro de los archivos", "Search inside the files") : t("Buscar archivos y carpetas", "Find files and folders")}
            value={query}
            spellCheck={false}
            onChange={(e) => (setQuery(e.target.value), setHere(""))}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) setQuery("");
              else if (inside && e.key === "ArrowDown") document.querySelector<HTMLElement>(".hits button")?.focus();
              else if (inside && e.key === "Enter") document.querySelector<HTMLElement>(".hits button")?.click();
              else if (inside) return;
              else if (e.key === "ArrowDown") step(shown[0]);
              else if (e.key === "Enter" && shown[0] && query) press(shown[0]);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          {query && (
            <IconButton label={t("Borrar la búsqueda", "Clear the search")} className="clear" onClick={() => setQuery("")}>
              <X size={12} />
            </IconButton>
          )}
          <IconButton
            label={t("Buscar dentro de los archivos", "Search inside the files")}
            active={inside}
            onClick={() => {
              useWorkspace.setState({ looksFor: inside ? "names" : "text" });
              document.querySelector<HTMLInputElement>(".find-file")?.focus();
            }}
          >
            <TextSearch size={14} />
          </IconButton>
        </div>
      )}
      {inside && query.trim() && !isHome && <Inside root={root} dir={dir} query={query} />}
      <div ref={list} hidden={inside && query.trim() !== "" && !isHome} className="file-list tree" role="tree" aria-label={t(`Archivos de ${there ? pane.profile.name : project.name}`, `Files of ${there ? pane.profile.name : project.name}`)}>
        {problem && <p className="empty">{problem}</p>}
        {!problem && shown.length === 0 && seen[at(root, dir)] && <p className="empty">{found ? t("Nada se llama así en este proyecto.", "Nothing is called that in this project.") : t("Esta carpeta está vacía.", "This folder is empty.")}</p>}
        {shown.map((row, i) => {
          const isOpen = row.isDir && unfolded[root]?.includes(row.path);
          const state = row.isDir ? undefined : states.get(row.path);
          const color = state ?? (row.isDir && touched.has(row.path) ? "touched" : "");
          return (
            <div key={row.path} className={`entry ${row.path === front ? "active" : ""}`} role="none">
              <button
                type="button"
                role="treeitem"
                className={`file ${color} ${row.dim ? "ignored" : ""}`}
                aria-level={row.level}
                aria-expanded={row.isDir ? isOpen : undefined}
                aria-selected={row.path === front}
                data-here={row.path === first}
                tabIndex={row.path === first ? 0 : -1}
                title={row.path}
                style={{ paddingLeft: 8 + (row.level - 1) * 12 }}
                onPointerDown={(e) => grab(e, row.name, whole(row), there && pane?.remote ? (pane.remote.via ?? pane.id) : null)}
                onClick={() => wasDragged() || press(row)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setHere(row.path);
                  openMenu({ x: e.clientX, y: e.clientY }, entries(row));
                }}
                onKeyDown={(e) => {
                  if (isMac() ? e.key === "Backspace" && e.metaKey : e.key === "Delete" && !e.ctrlKey && !e.altKey) return (e.preventDefault(), void remove(row));
                  if (e.metaKey || e.ctrlKey || e.altKey) return;
                  if (e.key === "ArrowDown") step(shown[i + 1]);
                  else if (e.key === "ArrowUp") step(shown[i - 1]);
                  else if (e.key === "ArrowRight" && row.isDir && !found) isOpen ? step(shown[i + 1]) : unfold(root, row.path, true);
                  else if (e.key === "ArrowLeft" && !found) isOpen ? unfold(root, row.path, false) : step(shown.find((one) => one.path === above(row.path)));
                  else if (e.key === "F2") void rename(row);
                  else return;
                  e.preventDefault();
                }}
              >
                {/* What was found is a list: nothing in it unfolds. */}
                {!found && (row.isDir ? <ChevronRight size={14} className={isOpen ? "open" : ""} /> : <span className="no-fold" />)}
                <FileMark path={row.path} folder={row.isDir} open={isOpen && !found} />
                <span className="name">{row.name}</span>
                {found && <small className="name">{above(row.path).slice(dir ? dir.length + 1 : 0)}</small>}
                {!found && row.path === stands && <SquareTerminal size={12} className="stands" aria-label={t("Aquí está la terminal", "The terminal is here")} />}
                {state && <small className="mark">{MARK[state]}</small>}
              </button>
              <span className="entry-tools">
                <IconButton label={t(`Más acciones de ${row.name}`, `More actions for ${row.name}`)} tabIndex={-1} onClick={(e) => void menuBelow(e.currentTarget, entries(row))}>
                  <Ellipsis size={14} />
                </IconButton>
              </span>
            </div>
          );
        })}
        {found && found.length >= MOST && <p className="empty">{t(`Se muestran los ${MOST} más parecidos. Escribe algo más para afinar.`, `These are the ${MOST} closest. Type more to narrow it down.`)}</p>}
      </div>
    </>
  );
}

/** The lines that have what is looked for, under their file. */
function Inside({ root, dir, query }: { root: string; dir: string; query: string }) {
  const [found, setFound] = useState<{ all: Hit[]; cut: boolean } | null>(null);
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => {
    let old = false;
    const timer = setTimeout(() => void ipc.searchText(root, dir, query).then((hits) => !old && setFound({ ...hits, all: hits.all.map((one) => ({ ...one, path: join(dir, one.path) })) }), () => !old && setFound({ all: [], cut: false })), 200);
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [root, dir, query]);
  const files = useMemo(() => {
    const by = new Map<string, Hit[]>();
    for (const hit of found?.all ?? []) by.set(hit.path, [...(by.get(hit.path) ?? []), hit]);
    return [...by];
  }, [found]);
  const go = (hit: Hit) => openInEditor(root, hit.path, hit.line).catch((error) => toast(fileError(error, hit.path)));
  const lines = found?.all.length ?? 0;
  return (
    <div
      className="file-list hits"
      role="group"
      aria-label={t("Dónde está escrito", "Where it is written")}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
        const next = all[all.indexOf(e.target as HTMLElement) + by];
        (next ?? (by < 0 ? document.querySelector<HTMLElement>(".find-file") : null))?.focus();
      }}
    >
      {found && (
        <p className="empty" aria-live="polite">
          {lines === 0
            ? t("Ningún archivo del proyecto lo tiene. No se mira en lo que Git ignora.", "No file of the project has it. What Git ignores is not looked at.")
            : `${found.cut ? t("Más de ", "More than ") : ""}${t(lines === 1 ? "1 línea" : `${lines} líneas`, lines === 1 ? "1 line" : `${lines} lines`)} · ${t(files.length === 1 ? "1 archivo" : `${files.length} archivos`, files.length === 1 ? "1 file" : `${files.length} files`)}`}
        </p>
      )}
      {files.map(([path, hits]) => {
        const open = !folded.includes(path);
        return (
          <section key={path}>
            <button type="button" className="file" title={path} aria-expanded={open} onClick={() => setFolded(open ? [...folded, path] : folded.filter((one) => one !== path))}>
              <ChevronRight size={14} className={open ? "open" : ""} />
              <FileMark path={path} />
              <span className="name">{baseName(path)}</span>
              <small className="name">{above(path).slice(dir ? dir.length + 1 : 0)}</small>
              <small className="mark">{hits.length}</small>
            </button>
            {open &&
              hits.map((hit) => (
                <button key={hit.line} type="button" className="hit" title={`${path}:${hit.line}`} onClick={() => void go(hit)}>
                  <small>{hit.line}</small>
                  <code>
                    {hit.text.slice(0, hit.from)}
                    <mark>{hit.text.slice(hit.from, hit.to)}</mark>
                    {hit.text.slice(hit.to)}
                  </code>
                </button>
              ))}
          </section>
        );
      })}
    </div>
  );
}
