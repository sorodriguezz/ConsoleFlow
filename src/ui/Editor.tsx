import { Maximize2, Minimize2, Paperclip, Save, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { baseName, isMac } from "../lib/platform";
import { absolute, bringUp, closeFile, closeFiles, keepMine, load, look, type OpenFile, saveFile, takeTheirs, useEditor } from "../state/editor";
import { useSettings } from "../state/settings";
import { useWorkspace } from "../state/workspace";
import { keyFor } from "./actions";
import { Button, IconButton } from "./bits";
import { chosen, find, go, mount, put, speak } from "./code";
import { canTell, giveAgent, showInFolder, tellAgent } from "./files";
import { type Entry, openMenu } from "./Menu";

/** The files of a project, to be read and changed beside its terminals. */
export default function Editor({ root }: { root: string }) {
  const all = useEditor((s) => s.files);
  const active = useEditor((s) => s.active[root]);
  const { large, jump } = useEditor();
  const files = all.filter((one) => one.root === root);
  const file = files.find((one) => one.id === active);
  const { fontFamily, fontSize } = useSettings((s) => s.settings);
  const [at, setAt] = useState({ line: 1, column: 1, chosen: 0 });
  const host = useRef<HTMLDivElement>(null);
  const readable = file !== undefined;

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
    if (active && path) void load(active).then(() => speak(active));
  }, [active, path]);
  // Agents write the same files. The ones that are not in front are looked at when they come.
  useEffect(() => {
    if (!active) return;
    const see = () => document.hidden || void look(active);
    const timer = setInterval(see, 2000);
    window.addEventListener("focus", see);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", see);
    };
  }, [active]);
  // ⌘S is about the file in front wherever the keyboard is; off a Mac, Ctrl+S in a terminal is the program's.
  useEffect(() => {
    if (!active) return;
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.code !== "KeyS" || e.shiftKey || e.altKey || !(isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return;
      if (useWorkspace.getState().dialog || (!isMac() && document.activeElement?.closest(".pane"))) return;
      e.preventDefault();
      void saveFile(active);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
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
        <small>{at.chosen > 0 ? t(`${at.chosen} elegidos`, `${at.chosen} selected`) : `${at.line}:${at.column}`}</small>
        {file.readOnly && <small>{t("Solo lectura", "Read only")}</small>}
        {canTell() && (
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
      <div ref={host} className="code" />
    </section>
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
    { label: showInFolder.name(), run: () => void showInFolder.run(absolute(file)) },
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
