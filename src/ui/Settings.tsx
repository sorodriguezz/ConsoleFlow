import { Activity, Bell, Bot, ChevronRight, Keyboard, type LucideIcon, Palette, ShieldCheck, SlidersHorizontal, SquareTerminal, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Cli, Profile } from "../lib/contracts";
import { bytes } from "../lib/format";
import { platform } from "../lib/platform";
import { lang, setLanguage, t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { type Action, ACTIONS, defaultKey, isReserved, keyOf, normal, showKey } from "../lib/keys";
import { ACCENTS, accentOf, exportTheme, importTheme, type Theme } from "../lib/theme";
import { hasAgents, hasLogs, hasMeter, isPossible, LOGGED, namesOf } from "../state/installed";
import { installGit, lookForGit, removeGit, useGitTool } from "../state/git";
import { type Settings as Values, themeOf, tryTheme, useSettings } from "../state/settings";
import { canUpdate, checkVersions, newerApp, newerOf, RELEASES, updateAgent, useVersions } from "../state/versions";
import { activeProject, detectAgents, openDialog, profiles, setPrefs, toast, useWorkspace } from "../state/workspace";
import { actionName } from "./actions";
import { Button, Field, Modal, Segmented, Switch } from "./bits";
import { AgentMark } from "./Marks";
import { PromptPart } from "./Prompt";
import { Select } from "./Select";

const SECTIONS = {
  general: () => t("General", "General"),
  appearance: () => t("Apariencia", "Appearance"),
  terminal: () => t("Terminal", "Terminal"),
  prompt: () => "Prompt",
  keys: () => t("Atajos", "Shortcuts"),
  notices: () => t("Avisos", "Notices"),
  agents: () => t("Agentes", "Agents"),
  privacy: () => t("Privacidad y red", "Privacy and network"),
  diagnostics: () => t("Diagnóstico", "Diagnostics"),
};
type Section = keyof typeof SECTIONS;
const ICONS: Record<Section, LucideIcon> = { general: SlidersHorizontal, appearance: Palette, terminal: SquareTerminal, prompt: ChevronRight, keys: Keyboard, notices: Bell, agents: Bot, privacy: ShieldCheck, diagnostics: Activity };
/** The one of the agents is there when there is one; until then, adding it by hand is with the terminal. */
const shown = () => (Object.keys(SECTIONS) as Section[]).filter((id) => id !== "agents" || hasAgents());
export const sections = () => shown().map((id) => ({ id, name: SECTIONS[id]() }));

export function Settings({ section }: { section?: string }) {
  const [chosen, setAt] = useState<Section>((section as Section) ?? "general");
  // Asked for another one while it is open: a notice may do it.
  useEffect(() => void (section && setAt(section as Section)), [section]);
  useSettings(hasAgents);
  const at = shown().includes(chosen) ? chosen : "terminal";
  useEffect(() => () => tryTheme(null), []);
  const Part = { general: General, appearance: Appearance, terminal: TerminalPart, prompt: PromptPart, keys: Keys, notices: NoticesPart, agents: Agents, privacy: Privacy, diagnostics: Diagnostics }[at];
  return (
    <Modal title={t("Ajustes", "Settings")} className="settings" onClose={() => openDialog(null)} bare>
      <div className="columns">
        <nav aria-label={t("Secciones", "Sections")}>
          <h2>{t("Ajustes", "Settings")}</h2>
          {shown().map((id) => {
            const Icon = ICONS[id];
            return (
              <button key={id} type="button" data-first={id === at || undefined} aria-current={id === at ? "page" : undefined} onClick={() => setAt(id)}>
                <Icon size={15} />
                <span>{SECTIONS[id]()}</span>
              </button>
            );
          })}
        </nav>
        <div className="page">
          <header>
            <h2>{SECTIONS[at]()}</h2>
            <button type="button" className="icon" aria-label={t("Cerrar", "Close")} onClick={() => openDialog(null)}>
              <X size={16} />
            </button>
          </header>
          <div className="section">
            <Part key={at} />
          </div>
        </div>
      </div>
    </Modal>
  );
}
const useValues = () => [useSettings((s) => s.settings), useSettings((s) => s.set)] as const;
function Numeric({ label, note, name, min, max, step = 1 }: { label: string; note?: string; name: keyof Values; min: number; max: number; step?: number }) {
  const [values, set] = useValues();
  const [text, setText] = useState(String(values[name]));
  useEffect(() => setText(String(values[name])), [values[name]]);
  return (
    <Field label={label} note={note}>
      {(id) => (
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const value = Number(e.target.value);
            if (e.target.value && value >= min && value <= max) set(name, value as never);
          }}
          onBlur={() => setText(String(values[name]))}
        />
      )}
    </Field>
  );
}

function General() {
  const [values, set] = useValues();
  return (
    <>
      <Field label={t("Idioma", "Language")} note={t("Los comandos y lo que imprimen no se traducen.", "Commands and what they print are not translated.")}>
        {(id) => (
          <Select
            id={id}
            value={values.language}
            options={[
              { value: "en", label: "English" },
              { value: "es", label: "Español" },
              { value: "auto", label: t("El del sistema", "The system's") },
            ]}
            onChange={(language) => {
              void ipc.boot().then(({ locale }) => {
                void ipc.setMenuLanguage(setLanguage(language, locale));
                set("language", language);
              });
            }}
          />
        )}
      </Field>
      <Switch label={t("Solo local", "Local only")} note={t("La aplicación no se conecta a nada fuera de este equipo. No alcanza a los comandos ni a los agentes que ejecutes en una terminal.", "The app connects to nothing outside this machine. It does not reach the commands or agents you run in a terminal.")} checked={values.localOnly} onChange={(on) => set("localOnly", on)} />
      <Switch label={t("Lector de pantalla en la terminal", "Screen reader in the terminal")} note={t("Hace que la terminal diga lo que aparece. Consume algo más.", "Makes the terminal say what appears. Uses a little more.")} checked={values.screenReader} onChange={(on) => set("screenReader", on)} />
      <h3>{t("Versiones", "Versions")}</h3>
      <Versions />
    </>
  );
}

/** Of this app, and when it was last asked about it and about the agents. */
function Versions() {
  const [values, set] = useValues();
  const { asking, problem } = useVersions();
  const newer = newerApp(values);
  const { at } = values.versions;
  return (
    <>
      <ul className="list">
        <li>
          <span>
            ConsoleFlow {platform.version}
            <small>
              {asking
                ? t("Preguntando…", "Asking…")
                : problem ?? (values.localOnly
                  ? t("Con «Solo local» no se pregunta.", "With “Local only” nobody is asked.")
                  : newer
                    ? t(`Hay una versión nueva: ${newer}.`, `There is a new version: ${newer}.`)
                    : at
                      ? t(`Es la última. Se miró el ${new Date(at).toLocaleString(lang(), { dateStyle: "medium", timeStyle: "short" })}.`, `It is the latest. Checked on ${new Date(at).toLocaleString(lang(), { dateStyle: "medium", timeStyle: "short" })}.`)
                      : t("Todavía no se ha preguntado.", "Not asked yet."))}
            </small>
          </span>
          {newer && (
            <Button kind="main" onClick={() => void ipc.openExternal(RELEASES)}>
              {t("Descargar", "Download")}
            </Button>
          )}
          <Button kind="quiet" disabled={asking || values.localOnly} onClick={() => void checkVersions()}>
            {t("Buscar ahora", "Check now")}
          </Button>
        </li>
      </ul>
      <Switch
        label={t("Buscar versiones nuevas", "Check for new versions")}
        note={t("Una vez al día, de ConsoleFlow y solo de los agentes que tengas instalados. Lee un número público en GitHub, npm o el sitio de cada uno; no envía datos tuyos ni instala nada.", "Once a day, of ConsoleFlow and only of the agents you have installed. It reads a public number from GitHub, npm or each one's own site; it sends none of your data and installs nothing.")}
        checked={values.checkVersions}
        onChange={(on) => set("checkVersions", on)}
      />
    </>
  );
}

function Appearance() {
  const [values, set] = useValues();
  const systemDark = useSettings((s) => s.systemDark);
  const reset = useSettings((s) => s.reset);
  const [trying, setTrying] = useState<Theme | null>(null);
  const theme = themeOf({ settings: values, systemDark });
  const names: Record<string, string> = { blue: t("Azul", "Blue"), violet: t("Violeta", "Violet"), turquoise: t("Turquesa", "Turquoise"), amber: t("Ámbar", "Amber"), pink: t("Rosa", "Pink") };
  const bring = async () => {
    try {
      const text = await ipc.openText();
      if (!text) return;
      const read = importTheme(text, `own-${crypto.randomUUID().slice(0, 8)}`);
      // The ones of other terminals do not always say their name.
      if (read.name === "—") read.name = t(`Importado ${values.themes.length + 1}`, `Imported ${values.themes.length + 1}`);
      setTrying(read);
      tryTheme(read);
    } catch (error) {
      const code = (error as Error).message;
      toast(code === "CONTRAST" ? t("Ese tema no se podría leer: el texto y el fondo se parecen demasiado.", "That theme could not be read: text and background are too alike.") : t("Ese archivo no es un tema de ConsoleFlow, Ghostty, Alacritty ni iTerm2.", "That file is not a theme for ConsoleFlow, Ghostty, Alacritty or iTerm2."));
    }
  };
  const decide = (keep: boolean) => {
    tryTheme(null);
    if (keep && trying) {
      set("themes", [...values.themes, trying]);
      set("theme", trying.id);
    }
    setTrying(null);
  };
  const own = values.themes.find((one) => one.id === values.theme);
  return (
    <>
      <Field label={t("Tema", "Theme")} note={t("También se importan los de Ghostty, Alacritty e iTerm2. Un tema solo trae colores.", "Those of Ghostty, Alacritty and iTerm2 can be imported too. A theme only brings colours.")}>
        {(id) => (
          <Select
            id={id}
            value={values.theme}
            options={[{ value: "system", label: t("Como el sistema", "Like the system") }, { value: "dark", label: t("Oscuro", "Dark") }, { value: "light", label: t("Claro", "Light") }, ...values.themes.map((one) => ({ value: one.id, label: one.name }))]}
            onChange={(theme) => set("theme", theme)}
          />
        )}
      </Field>
      {trying && (
        <div className="trying" role="status">
          <span>{t(`Así se ve «${trying.name}».`, `This is how “${trying.name}” looks.`)}</span>
          <Button onClick={() => decide(false)}>{t("Descartar", "Discard")}</Button>
          <Button kind="main" onClick={() => decide(true)}>
            {t("Usar este tema", "Use this theme")}
          </Button>
        </div>
      )}
      <div className="row wrap">
        <Button onClick={() => void bring()}>{t("Importar tema…", "Import theme…")}</Button>
        <Button onClick={() => void ipc.saveText(`${theme.id}.consoleflow-theme.json`, exportTheme(theme))}>{t("Exportar este tema…", "Export this theme…")}</Button>
        {own && (
          <Button
            onClick={() => {
              set("theme", "system");
              set("themes", values.themes.filter((one) => one.id !== own.id));
            }}
          >
            {t("Quitar este tema", "Remove this theme")}
          </Button>
        )}
      </div>
      <Field label={t("Color de acento", "Accent colour")}>
        {() => (
          <div className="accents" role="radiogroup" aria-label={t("Color de acento", "Accent colour")}>
            {ACCENTS.map((one) => (
              <button key={one.id} type="button" role="radio" aria-checked={values.accent === one.id} aria-label={names[one.id]} title={names[one.id]} style={{ background: theme.dark ? one.dark : one.light }} onClick={() => set("accent", one.id)} />
            ))}
            <label title={t("Otro color", "Another colour")} className={values.accent.startsWith("#") ? "on" : ""}>
              <input type="color" aria-label={t("Otro color", "Another colour")} value={accentOf(values.accent, theme.dark)} onChange={(e) => set("accent", e.target.value)} />
            </label>
          </div>
        )}
      </Field>
      <Switch label={t("Alto contraste", "High contrast")} checked={values.highContrast} onChange={(on) => set("highContrast", on)} />
      <Field label={t("Movimiento", "Motion")}>
        {(id) => (
          <Select
            id={id}
            value={values.motion}
            options={[
              { value: "system", label: t("Como el sistema", "Like the system") },
              { value: "less", label: t("Reducido", "Reduced") },
              { value: "full", label: t("Normal", "Normal") },
            ]}
            onChange={(motion) => set("motion", motion)}
          />
        )}
      </Field>
      <Numeric label={t("Tamaño de la interfaz", "Interface size")} name="zoom" min={0.7} max={2} step={0.1} />
      <Field label={t("Fuente de la terminal", "Terminal font")} note={t("Vacío para JetBrains Mono, que viene incluida.", "Empty for JetBrains Mono, which is included.")}>
        {(id) => <input id={id} value={values.fontFamily} placeholder="JetBrains Mono" onChange={(e) => set("fontFamily", e.target.value)} />}
      </Field>
      <Numeric label={t("Tamaño de letra", "Font size")} name="fontSize" min={8} max={32} />
      <Numeric label={t("Alto de línea", "Line height")} name="lineHeight" min={1} max={2} step={0.05} />
      <Button onClick={() => reset(["theme", "accent", "highContrast", "motion", "zoom", "fontFamily", "fontSize", "lineHeight"])}>{t("Restablecer la apariencia", "Reset appearance")}</Button>
    </>
  );
}

function TerminalPart() {
  const [values, set] = useValues();
  const [editing, setEditing] = useState<Profile | null>(null);
  const agents = useSettings(hasAgents);
  return (
    <>
      <Field label={t("Shell al abrir", "Shell to open")}>
        {(id) => (
          <Select id={id} value={values.shell || profiles()[0]?.id || ""} options={profiles().map((one) => ({ value: one.id, label: one.name, note: one.program }))} onChange={(shell) => set("shell", shell)} />
        )}
      </Field>
      <GitPart />
      {!agents && (
        <>
          <h3>{t("Agentes", "Agents")}</h3>
          <p className="dim">{t("No hay ninguno en este equipo. Al instalar uno aparece solo; si está en otra carpeta, di dónde.", "There is none on this computer. When one is installed it shows up by itself; if it is in another folder, say where.")}</p>
          <AddAgent onDone={() => openDialog({ type: "settings", section: "agents" })} />
        </>
      )}
      <h3>{t("Perfiles propios", "Own profiles")}</h3>
      <ul className="list">
        {values.profiles.map((one) => (
          <li key={one.id}>
            <span>
              {one.name} <small>{[one.program, ...one.args].join(" ")}</small>
            </span>
            <Button kind="quiet" onClick={() => setEditing(one)}>
              {t("Editar", "Edit")}
            </Button>
            <Button kind="quiet" onClick={() => set("profiles", values.profiles.filter((other) => other.id !== one.id))}>
              {t("Quitar", "Remove")}
            </Button>
          </li>
        ))}
      </ul>
      {editing ? (
        <ProfileForm
          key={editing.id}
          profile={editing}
          onDone={(profile) => {
            if (profile) set("profiles", [...values.profiles.filter((one) => one.id !== profile.id), profile]);
            setEditing(null);
          }}
        />
      ) : (
        <Button onClick={() => setEditing({ id: crypto.randomUUID(), name: "", program: "", args: [], cwd: "", env: [], custom: true })}>{t("Añadir un perfil", "Add a profile")}</Button>
      )}
      <h3>{t("Comportamiento", "Behaviour")}</h3>
      <Field label={t("Cursor", "Cursor")}>
        {() => (
          <Segmented
            label={t("Cursor", "Cursor")}
            value={values.cursorStyle}
            options={[
              { value: "bar", text: t("Barra", "Bar") },
              { value: "block", text: t("Bloque", "Block") },
              { value: "underline", text: t("Subrayado", "Underline") },
            ]}
            onChange={(value) => set("cursorStyle", value)}
          />
        )}
      </Field>
      <Switch label={t("Cursor parpadeante", "Blinking cursor")} checked={values.cursorBlink} onChange={(on) => set("cursorBlink", on)} />
      <Switch label={t("Copiar al seleccionar", "Copy on select")} checked={values.copyOnSelect} onChange={(on) => set("copyOnSelect", on)} />
      <Switch label={t("Índice de bloques", "Block index")} note={t("Una marca por comando al borde de la terminal.", "A mark per command at the edge of the terminal.")} checked={values.blocks} onChange={(on) => set("blocks", on)} />
      <Switch label={t("⌥ como tecla Meta", "⌥ as Meta")} note={t("Con un teclado en español, ⌥ escribe @, # y |: déjalo apagado si los necesitas.", "On many keyboards ⌥ types @, # and |: leave it off if you need them.")} checked={values.optionIsMeta} onChange={(on) => set("optionIsMeta", on)} />
      <Numeric label={t("Líneas que se recuerdan", "Lines remembered")} note={t("Por terminal.", "Per terminal.")} name="scrollback" min={100} max={200_000} step={1000} />
    </>
  );
}
function GitPart() {
  const { tool, progress } = useGitTool();
  const localOnly = useSettings((s) => s.settings.localOnly);
  useEffect(() => void lookForGit(), []);
  if (!tool) return null;
  const size = tool.downloadBytes ? bytes(tool.downloadBytes) : "";
  const install = (label: string) => (
    <Button kind={tool.found ? "plain" : "main"} disabled={localOnly} onClick={() => void installGit()}>
      {label}
    </Button>
  );
  return (
    <>
      <h3>Git</h3>
      <ul className="list">
        <li>
          <span>
            {tool.found ? `Git ${tool.version}` : t("No hay Git en este equipo", "There is no Git on this machine")}
            <small>
              {tool.found
                ? tool.own
                  ? t("El que trajo ConsoleFlow, en su carpeta.", "The one ConsoleFlow brought, in its folder.")
                  : tool.path
                : !tool.downloadBytes
                  ? t("No hay uno preparado para este equipo: instálalo desde git-scm.com.", "There is none ready for this machine: install it from git-scm.com.")
                  : localOnly
                    ? t("Con «Solo local» no se descarga nada.", "With “Local only” nothing is downloaded.")
                    : t(`Se descargan ${size} de GitHub y queda en la carpeta de la aplicación.`, `${size} are downloaded from GitHub and kept in the app's folder.`)}
            </small>
          </span>
          {progress ? (
            <>
              <progress max={progress[1] || 1} value={progress[0]} aria-label={t("Descarga", "Download")} />
              <small className="count">{`${bytes(progress[0])} / ${bytes(progress[1])}`}</small>
              <Button kind="quiet" onClick={() => void ipc.gitToolCancel()}>
                {t("Cancelar", "Cancel")}
              </Button>
            </>
          ) : (
            <>
              {!tool.found && tool.downloadBytes && install(t("Instalar Git", "Install Git"))}
              {tool.own && tool.version !== tool.offered && install(t(`Actualizar a ${tool.offered}`, `Update to ${tool.offered}`))}
              {tool.own && (
                <Button kind="quiet" onClick={() => void removeGit().then(() => openDialog({ type: "settings", section: "terminal" }))}>
                  {t("Quitar", "Remove")}
                </Button>
              )}
            </>
          )}
        </li>
      </ul>
    </>
  );
}

function ProfileForm({ profile, onDone }: { profile: Profile; onDone: (profile: Profile | null) => void }) {
  const [one, setOne] = useState(profile);
  const [args, setArgs] = useState(profile.args.join("\n"));
  const [env, setEnv] = useState(profile.env.map((pair) => pair.join("=")).join("\n"));
  const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");
  return (
    <fieldset>
      <legend>{t("Perfil", "Profile")}</legend>
      <Field label={t("Nombre", "Name")}>{(id) => <input id={id} value={one.name} onChange={(e) => setOne({ ...one, name: e.target.value })} />}</Field>
      <Field label={t("Programa", "Program")}>{(id) => <input id={id} className="mono" spellCheck={false} value={one.program} placeholder="/bin/zsh" onChange={(e) => setOne({ ...one, program: e.target.value })} />}</Field>
      <Field label={t("Argumentos", "Arguments")} note={t("Uno por línea.", "One per line.")}>{(id) => <textarea id={id} className="mono" rows={2} spellCheck={false} value={args} onChange={(e) => setArgs(e.target.value)} />}</Field>
      <Field label={t("Carpeta", "Folder")} note={t("Vacía para abrir donde estés.", "Empty to open where you are.")}>{(id) => <input id={id} className="mono" spellCheck={false} value={one.cwd} onChange={(e) => setOne({ ...one, cwd: e.target.value })} />}</Field>
      <Field label={t("Variables", "Variables")} note={t("NOMBRE=valor, una por línea. No guardes claves aquí.", "NAME=value, one per line. Do not keep keys here.")}>{(id) => <textarea id={id} className="mono" rows={2} spellCheck={false} value={env} onChange={(e) => setEnv(e.target.value)} />}</Field>
      <div className="row">
        <span className="spacer" />
        <Button onClick={() => onDone(null)}>{t("Cancelar", "Cancel")}</Button>
        <Button
          kind="main"
          disabled={!one.name.trim() || !one.program.trim()}
          onClick={() => onDone({ ...one, name: one.name.trim(), program: one.program.trim(), args: lines(args), env: lines(env).filter((line) => line.indexOf("=") > 0).map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1)]) })}
        >
          {t("Guardar", "Save")}
        </Button>
      </div>
    </fieldset>
  );
}

function Keys() {
  const [values, set] = useValues();
  const [recording, setRecording] = useState<Action | null>(null);
  const keyOfAction = (action: Action) => values.keys[action] ?? defaultKey(action);
  const press = (action: Action, event: React.KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return setRecording(null);
    const key = event.key === "Backspace" ? "" : keyOf(event.nativeEvent);
    if (!key && event.key !== "Backspace") return;
    if (key && isReserved(key)) return toast(t(`${showKey(key)} es del programa que corre en la terminal. Añade otra tecla.`, `${showKey(key)} belongs to the program in the terminal. Add another key.`));
    const taken = key && (Object.keys(ACTIONS) as Action[]).find((other) => other !== action && keyOfAction(other) && normal(keyOfAction(other)) === normal(key));
    if (taken) return toast(t(`${showKey(key)} ya es «${actionName(taken)}».`, `${showKey(key)} is already “${actionName(taken)}”.`));
    set("keys", { ...values.keys, [action]: key });
    setRecording(null);
  };
  return (
    <>
      <p className="dim">{t("Pulsa un atajo para cambiarlo y Retroceso para quitarlo. Ctrl+C, Ctrl+D, Ctrl+R y Tab son siempre de la terminal.", "Click a shortcut to change it, and Backspace to remove it. Ctrl+C, Ctrl+D, Ctrl+R and Tab always belong to the terminal.")}</p>
      <ul className="list keys">
        {(Object.keys(ACTIONS) as Action[]).filter(isPossible).map((action) => (
          <li key={action}>
            <span>{actionName(action)}</span>
            <button type="button" className={`key ${recording === action ? "recording" : ""}`} aria-label={t(`Atajo de ${actionName(action)}`, `Shortcut for ${actionName(action)}`)} onClick={() => setRecording(action)} onBlur={() => setRecording(null)} onKeyDown={(e) => recording === action && press(action, e)}>
              {recording === action ? t("Pulsa las teclas", "Press the keys") : showKey(keyOfAction(action)) || "—"}
            </button>
          </li>
        ))}
      </ul>
      <Button onClick={() => set("keys", {})}>{t("Restablecer los atajos", "Reset shortcuts")}</Button>
    </>
  );
}

function NoticesPart() {
  const [values, set] = useValues();
  return (
    <>
      <Switch label={t("Avisar cuando no estoy mirando", "Notify me when I am not looking")} note={t("Permisos, tareas que terminan y comandos largos. Un aviso nunca aprueba nada: lleva al panel.", "Permissions, tasks that finish and long commands. A notification never approves anything: it leads to the pane.")} checked={values.notify} onChange={(on) => set("notify", on)} />
      <Switch label={t("Mostrar el detalle", "Show the detail")} note={t("Apagado, solo dice quién y en qué proyecto. Encendido, también el comando.", "Off, it only says who and in which project. On, the command too.")} checked={values.notifyDetail} onChange={(on) => set("notifyDetail", on)} />
      <Switch label={t("Con sonido", "With sound")} checked={values.sound} onChange={(on) => set("sound", on)} />
      <Numeric label={t("Un comando es largo a partir de (segundos)", "A command is long from (seconds)")} name="longCommandSeconds" min={1} max={3600} />
      <Switch label={t("Horario de silencio", "Quiet hours")} checked={values.quiet.on} onChange={(on) => set("quiet", { ...values.quiet, on })} />
      {values.quiet.on && (
        <div className="row">
          <Field label={t("Desde", "From")}>{(id) => <input id={id} type="time" value={values.quiet.from} onChange={(e) => e.target.value && set("quiet", { ...values.quiet, from: e.target.value })} />}</Field>
          <Field label={t("Hasta", "To")}>{(id) => <input id={id} type="time" value={values.quiet.to} onChange={(e) => e.target.value && set("quiet", { ...values.quiet, to: e.target.value })} />}</Field>
        </div>
      )}
    </>
  );
}

/** By its file. The ones that are known are known by their name; any other is called like its file, or as it is said. */
function AddAgent({ onDone }: { onDone: () => void }) {
  const [values, set] = useValues();
  const [name, setName] = useState("");
  const add = async () => {
    const path = await ipc.pickFile();
    if (!path) return;
    const file = (path.split(/[\\/]/).pop() ?? path).replace(/\.(exe|cmd|bat)$/i, "");
    const known = useWorkspace.getState().clis?.find((cli) => !cli.custom && cli.id === file);
    const called = name.trim() || file;
    if (known && !name.trim()) set("agentPaths", { ...values.agentPaths, [known.id]: path });
    else set("customAgents", [...values.customAgents.filter(([other]) => other !== called), [called, path]]);
    setName("");
    await detectAgents(false);
    onDone();
  };
  return (
    <div className="row">
      <input aria-label={t("Nombre de otro agente", "Name of another agent")} placeholder={t("Nombre (opcional)", "Name (optional)")} value={name} onChange={(e) => setName(e.target.value)} />
      <Button onClick={() => void add()}>{t("Elegir su programa…", "Choose its program…")}</Button>
    </div>
  );
}

function Agents() {
  const [values, set] = useValues();
  const [clis, setClis] = useState<Cli[] | null>(null);
  const look = () => void detectAgents().then(setClis);
  useEffect(look, []);
  const meter = useSettings(hasMeter);
  const logged = useSettings(hasLogs);
  // One the user said where it is stays in sight when it is not there, to be able to correct it.
  const listed = clis?.filter((cli) => cli.path || cli.custom || values.agentPaths[cli.id]);
  const choosePath = async (id: string) => {
    const path = await ipc.pickFile();
    if (!path) return;
    set("agentPaths", { ...values.agentPaths, [id]: path });
    look();
  };
  return (
    <>
      <p className="dim">{t("Cada agente usa su propia sesión y su propia configuración: ConsoleFlow no lee sus credenciales ni cambia sus archivos.", "Each agent uses its own sign-in and settings: ConsoleFlow does not read its credentials or change its files.")}</p>
      <ul className="list agents">
        {listed?.map((cli) => (
          <li key={cli.id}>
            <AgentMark agent={cli.id} size={18} />
            <span>
              {cli.name} <small>{cli.path ? `${cli.version ?? t("versión desconocida", "unknown version")} · ${cli.path}` : t(`no está en ${cli.custom ? "su ruta" : values.agentPaths[cli.id]}`, `not at ${cli.custom ? "its path" : values.agentPaths[cli.id]}`)}</small>
              {cli.path && (
                <small>
                  {cli.terminal === "hooks" ? t("Avisos y permisos por sus hooks, solo en las sesiones abiertas aquí.", "Notices and permissions through its hooks, only in sessions opened here.") : t("En la terminal solo se sabe cuándo empieza y cuándo termina.", "In the terminal only its start and its end are known.")}
                </small>
              )}
            </span>
            {cli.path && newerOf(cli.id, cli.version, values) && canUpdate(cli.id) && (
              <Button kind="main" title={t("Abre una terminal y ejecuta ahí su propia actualización", "Opens a terminal and runs its own update there")} onClick={() => void updateAgent(cli.id)}>
                {t(`Actualizar a ${newerOf(cli.id, cli.version, values)}`, `Update to ${newerOf(cli.id, cli.version, values)}`)}
              </Button>
            )}
            {cli.custom ? (
              <Button
                kind="quiet"
                onClick={() => {
                  set("customAgents", values.customAgents.filter(([other]) => `custom:${other}` !== cli.id));
                  look();
                }}
              >
                {t("Quitar", "Remove")}
              </Button>
            ) : (
              <>
                {values.agentPaths[cli.id] && (
                  <Button
                    kind="quiet"
                    onClick={() => {
                      const { [cli.id]: _, ...rest } = values.agentPaths;
                      set("agentPaths", rest);
                      look();
                    }}
                  >
                    {t("Quitar la ruta", "Remove the path")}
                  </Button>
                )}
                <Button kind="quiet" onClick={() => void choosePath(cli.id)}>
                  {t("Elegir la ruta…", "Choose the path…")}
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <h3>{t("Añadir otro", "Add another")}</h3>
      <AddAgent onDone={look} />
      {meter && (
        <>
          <h3>{t("Consumo", "Usage")}</h3>
          <Switch
            label={t("Mostrar el consumo mientras uso un agente", "Show usage while I use an agent")}
            note={t("Le pregunta a su propio programa, cada cinco minutos como mucho. No gasta tokens.", "Asks its own program, every five minutes at most. It spends no tokens.")}
            checked={values.planMeter}
            onChange={(on) => set("planMeter", on)}
          />
          {logged && (
            <Switch
              label={t("Sumar la actividad de los registros", "Add up the activity in the records")}
              note={t(`Lee fechas, modelos y cantidades de los registros de ${namesOf(LOGGED)} en este equipo.`, `Reads dates, models and amounts from the records of ${namesOf(LOGGED)} on this computer.`)}
              checked={values.usageLogs}
              onChange={(on) => set("usageLogs", on)}
            />
          )}
          <Button onClick={() => openDialog({ type: "usage" })}>{t("Ver el consumo", "See usage")}</Button>
        </>
      )}
      <h3>{t("Límites", "Limits")}</h3>
      <Numeric label={t("Agentes a la vez en terminales", "Agents at once in terminals")} note={t("Los demás esperan en cola.", "The rest wait in line.")} name="terminalAgentsAtOnce" min={1} max={32} />
    </>
  );
}

function Privacy() {
  const [values, set] = useValues();
  const project = useWorkspace(activeProject);
  const keeps = project?.prefs.history ?? values.historyDefault;
  return (
    <>
      <Switch label={t("Solo local", "Local only")} note={t("La aplicación no se conecta a nada: ni sube o baja con Git, ni lo descarga, ni consulta el consumo, ni busca versiones nuevas. No aísla a los comandos ni a los agentes de una terminal.", "The app connects to nothing: it does not push or pull with Git, download it, ask about usage or check for new versions. It does not isolate the commands or agents in a terminal.")} checked={values.localOnly} onChange={(on) => set("localOnly", on)} />
      {project && (
        <>
          <h3>{t(`En el proyecto ${project.name}`, `In the project ${project.name}`)}</h3>
          <Switch label={t("Recordar los comandos", "Remember commands")} note={t("Para sugerirlos y buscarlos. Lo que parece una clave se oculta antes de guardarse.", "To suggest and search them. What looks like a key is hidden before it is saved.")} checked={keeps} onChange={(history) => setPrefs(project.id, { history })} />
          <div className="row wrap">
            <Button onClick={() => void ipc.historyClear(project.id).then((count) => toast(t(`${count} comandos borrados.`, `${count} commands deleted.`)))}>{t("Borrar los comandos guardados", "Delete saved commands")}</Button>
          </div>
        </>
      )}
      <h3>{t("En todos", "In all of them")}</h3>
      <Switch label={t("Recordar los comandos en los proyectos nuevos", "Remember commands in new projects")} checked={values.historyDefault} onChange={(on) => set("historyDefault", on)} />
      <Numeric label={t("Días que se guardan los comandos", "Days commands are kept")} name="historyDays" min={1} max={3650} />
      <Field label={t("Comandos que nunca se guardan", "Commands never saved")} note={t("Uno por línea; basta con el principio. Tampoco se guarda lo que empieza por un espacio.", "One per line; the beginning is enough. What starts with a space is not saved either.")}>
        {(id) => <textarea id={id} className="mono" rows={3} spellCheck={false} defaultValue={values.historyExclude.join("\n")} onChange={(e) => set("historyExclude", e.target.value.split("\n").map((line) => line.trim()).filter(Boolean))} />}
      </Field>
    </>
  );
}

function Diagnostics() {
  const [data, setData] = useState("");
  const load = () => void ipc.diagnostics().then((found) => setData(JSON.stringify(found, null, 2)), (error) => setData(errorText(error)));
  useEffect(load, []);
  return (
    <>
      <p className="dim">{t("Para contar un problema. No incluye rutas, comandos ni claves, y no se envía a ningún sitio.", "To report a problem. It has no paths, commands or keys, and it is not sent anywhere.")}</p>
      <pre className="detail">{data}</pre>
      <div className="row">
        <Button onClick={load}>{t("Actualizar", "Refresh")}</Button>
        <Button onClick={() => void navigator.clipboard.writeText(data).then(() => toast(t("Copiado.", "Copied.")))}>{t("Copiar", "Copy")}</Button>
      </div>
    </>
  );
}
