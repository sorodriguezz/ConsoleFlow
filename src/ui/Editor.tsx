import { CircleX, Maximize2, Minimize2, Paperclip, Save, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { baseName, isMac, isWindows } from "../lib/platform";
import { readFar } from "../lib/remote";
import { absolute, bringUp, closeFile, closeFiles, keepMine, load, look, type OpenFile, saveFile, takeTheirs, useEditor } from "../state/editor";
import { useSettings } from "../state/settings";
import { useWorkspace } from "../state/workspace";
import { keyFor } from "./actions";
import { Button, IconButton } from "./bits";
import { type At, chosen, find, go, mount, put, speak } from "./code";
import { canTell, giveAgent, showInFolder, tellAgent } from "./files";
import { again, help, nextProblem, useHelp } from "./help";
import { type Entry, openMenu } from "./Menu";

/** The files of a project, to be read and changed beside its terminals. */
export default function Editor({ root }: { root: string }) {
  const all = useEditor((s) => s.files);
  const active = useEditor((s) => s.active[root]);
  const { large, jump } = useEditor();
  const files = all.filter((one) => one.root === root);
  const file = files.find((one) => one.id === active);
  const { fontFamily, fontSize } = useSettings((s) => s.settings);
  const [at, setAt] = useState<At>({ line: 1, column: 1, chosen: 0, errors: 0, warnings: 0 });
  const host = useRef<HTMLDivElement>(null);
  const readable = file !== undefined;
  const far = readFar(root) !== null;

  useEffect(() => (host.current && readable ? mount(host.current, setAt) : undefined), [readable]);
  useEffect(() => {
    if (!active) return;
    let gone = false;
    void load(active).then(() => {
      if (gone) return;
      put(active);
      const wanted = useEditor.getState().jump;
      if (wanted?.id === active) go(wanted.line);
      void look(active);
    });
    return () => {
      gone = true;
    };
  }, [active, jump, readable]);
  const path = file?.path;
  useEffect(() => {
    if (active && path) void load(active).then(() => (void speak(active), help(active)));
  }, [active, path]);
  // Agents write the same files. The ones that are not in front are looked at when they come.
  useEffect(() => {
    if (!active) return;
    const see = () => document.hidden || (void look(active), void help(active));
    // One of a server is a question to it each time.
    const timer = setInterval(see, !far ? 2000 : isWindows() ? 60_000 : 6000);
    window.addEventListener("focus", see);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", see);
    };
  }, [active, far]);
  // ⌘S is about the file in front wherever the keyboard is; off a Mac, Ctrl+S in a terminal is the program's. Before
  // anybody else: what keeps the page from being saved as a page takes the same key. In the text it is the editor's.
  useEffect(() => {
    if (!active) return;
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.code !== "KeyS" || e.shiftKey || e.altKey || !(isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return;
      if (useWorkspace.getState().dialog || document.activeElement?.closest(".cm-editor") || (!isMac() && document.activeElement?.closest(".pane"))) return;
      e.preventDefault();
      void saveFile(active);
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [active]);
  useEffect(() => {
    const seek = () => void find();
    window.addEventListener("cf:find-in-file", seek);
    return () => window.removeEventListener("cf:find-in-file", seek);
  }, []);

  if (!file) return null;
  const attach = () => {
    const part = chosen();
    if (part) tellAgent(`${file.path}:${part.from}-${part.to}\n${part.text}\n`);
    else giveAgent([absolute(file)]);
  };
  return (
    <section className="editor" aria-label={t("Editor", "Editor")} style={{ "--code-font": fontFamily ? `"${fontFamily}", var(--mono)` : "var(--mono)", "--code-size": `${fontSize}px` } as React.CSSProperties}>
      <header>
        <div role="tablist" aria-label={t("Archivos abiertos", "Open files")}>
          {files.map((one, i) => (
            <FileTab key={one.id} file={one} front={one === file} files={files} at={i} />
          ))}
        </div>
        <IconButton label={large ? t("Devolver a su tamaño", "Restore size") : t("Ampliar el editor", "Enlarge the editor")} shortcut={keyFor("pane.maximize")} onClick={() => useEditor.setState({ large: !large })}>
          {large ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </IconButton>
      </header>
      <div className="editor-where">
        <span className="name" title={absolute(file)}>
          {file.path}
        </span>
        <Problems id={file.id} at={at} />
        <small>{at.chosen > 0 ? t(`${at.chosen} elegidos`, `${at.chosen} selected`) : `${at.line}:${at.column}`}</small>
        {file.readOnly && <small>{t("Solo lectura", "Read only")}</small>}
        {canTell() && !far && (
          <IconButton label={at.chosen > 0 ? t("Pasar lo elegido al agente", "Give the selection to the agent") : t("Adjuntar el archivo al agente", "Attach the file to the agent")} onClick={attach}>
            <Paperclip size={14} />
          </IconButton>
        )}
        <IconButton label={t("Guardar", "Save")} shortcut={isMac() ? "⌘S" : "Ctrl+S"} disabled={!file.dirty} active={file.dirty} onClick={() => (void saveFile(file.id), go(null))}>
          <Save size={14} />
        </IconButton>
      </div>
      {file.trouble && (
        <div className="editor-trouble" role="alert">
          <span>
            {file.trouble === "gone"
              ? t("Este archivo ya no está en el disco.", "This file is no longer on the disk.")
              : t("Alguien más escribió este archivo mientras tenías cambios sin guardar.", "Somebody else wrote this file while you had unsaved changes.")}
          </span>
          <div className="row">
          {file.trouble === "gone" ? (
            <>
              <Button kind="quiet" onClick={() => void closeFile(file.id)}>{t("Cerrar", "Close")}</Button>
              <Button onClick={() => void saveFile(file.id)}>{t("Crearlo de nuevo", "Create it again")}</Button>
            </>
          ) : (
            <>
              <Button kind="quiet" onClick={() => takeTheirs(file.id)}>{t("Descartar los míos", "Discard mine")}</Button>
              <Button onClick={() => keepMine(file.id)}>{t("Conservar los míos", "Keep mine")}</Button>
            </>
          )}
          </div>
        </div>
      )}
      <MayHelp file={file} />
      <div ref={host} className="code" />
    </section>
  );
}

/** What the program that knows its language says of it, or how that program is. */
function Problems({ id, at }: { id: string; at: At }) {
  const of = useHelp((s) => s.of[id]);
  const key = of && "key" in of ? of.key : "";
  const server = useHelp((s) => s.servers[key]);
  if (!server) return null;
  if (server.phase === "failed")
    return (
      <button type="button" className="problems" title={server.says || undefined} onClick={() => again(key, id)}>
        {t(`${server.program} se detuvo · Reintentar`, `${server.program} stopped · Try again`)}
      </button>
    );
  const { errors, warnings } = at;
  if (errors + warnings === 0) return server.phase === "starting" || server.says ? <small title={server.says || undefined}>{t("Preparando…", "Getting ready…")}</small> : null;
  const said = [errors > 0 && t(`${errors} ${errors === 1 ? "error" : "errores"}`, `${errors} ${errors === 1 ? "error" : "errors"}`), warnings > 0 && t(`${warnings} ${warnings === 1 ? "aviso" : "avisos"}`, `${warnings} ${warnings === 1 ? "warning" : "warnings"}`)].filter(Boolean).join(", ");
  const label = t(`${said}. Ir al siguiente`, `${said}. Go to the next one`);
  return (
    <button type="button" className="problems" aria-label={label} title={`${label} (F8)`} onClick={nextProblem}>
      {errors > 0 && <span className="bad"><CircleX size={12} />{errors}</span>}
      {warnings > 0 && <span className="warn"><TriangleAlert size={12} />{warnings}</span>}
    </button>
  );
}

/** Asked once in each project: these programs may run part of what they look at. */
function MayHelp({ file }: { file: OpenFile }) {
  const of = useHelp((s) => s.of[file.id]);
  if (!of || !("ask" in of)) return null;
  const say = (yes: boolean) => {
    const { settings, set } = useSettings.getState();
    set("codeHelpIn", { ...settings.codeHelpIn, [file.root]: yes });
    go(null);
  };
  return (
    <div className="editor-trouble may-help" role="region" aria-label={t("Ayuda del lenguaje", "Language help")}>
      <span>
        {t(`¿Usar ${of.ask} para ver errores, completar e ir a las definiciones?`, `Use ${of.ask} to see errors, complete and go to definitions?`)}
        <small>{t("Ya lo tienes instalado. Puede ejecutar partes de este proyecto: actívalo solo si confías en él.", "You already have it. It may run parts of this project: turn it on only if you trust it.")}</small>
      </span>
      <div className="row">
        <Button kind="quiet" onClick={() => say(false)}>{t("No en este proyecto", "Not in this project")}</Button>
        <Button onClick={() => say(true)}>{t("Activar", "Turn on")}</Button>
      </div>
    </div>
  );
}

function FileTab({ file, front, files, at }: { file: OpenFile; front: boolean; files: OpenFile[]; at: number }) {
  const name = baseName(file.path);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (front) button.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [front]);
  // Two with the same name are told apart by their folder.
  const twin = files.some((one) => one !== file && baseName(one.path) === name);
  const entries = (): Entry[] => [
    { label: t("Guardar", "Save"), disabled: !file.dirty, run: () => void (bringUp(file.id), saveFile(file.id)) },
    "-",
    { label: t("Copiar la ruta", "Copy path"), run: () => void navigator.clipboard.writeText(absolute(file)) },
    ...(readFar(file.root) ? [] : [{ label: showInFolder.name(), run: () => void showInFolder.run(absolute(file)) }]),
    "-",
    { label: t("Cerrar", "Close"), run: () => void closeFile(file.id) },
    { label: t("Cerrar los demás", "Close the others"), disabled: files.length < 2, run: () => void closeFiles(files.filter((one) => one !== file)) },
    { label: t("Cerrar todos", "Close all"), run: () => void closeFiles(files) },
  ];
  return (
    <div className={`file-tab ${front ? "active" : ""} ${file.dirty ? "dirty" : ""}`}>
      <button
        ref={button}
        type="button"
        role="tab"
        aria-selected={front}
        tabIndex={front ? 0 : -1}
        title={file.path}
        onClick={() => bringUp(file.id)}
        onAuxClick={(e) => e.button === 1 && void closeFile(file.id)}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          const next = by && files[at + by];
          if (!next) return;
          e.preventDefault();
          (e.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]')[at + by])?.focus();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, entries());
        }}
      >
        <span className="name">{name}</span>
        {twin && <small className="name">{file.path.split("/").at(-2) ?? ""}</small>}
        {file.dirty && <span className="sr">{t("sin guardar", "unsaved")}</span>}
      </button>
      <button type="button" className="close" aria-label={t(`Cerrar ${name}`, `Close ${name}`)} onClick={() => void closeFile(file.id)}>
        <i />
        <X size={12} />
      </button>
    </div>
  );
}
