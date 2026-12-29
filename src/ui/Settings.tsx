import { Bell, Bot, ChevronRight, Ellipsis, FileCode, History, Keyboard, type LucideIcon, Palette, SlidersHorizontal, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Cli, Listed, Profile } from "../lib/contracts";
import { bytes } from "../lib/format";
import { baseName, isMac, platform, shortPath } from "../lib/platform";
import { lang, setLanguage, t } from "../lib/i18n";
import { langName } from "../lib/langs";
import { errorText, ipc } from "../lib/ipc";
import { type Action, ACTIONS, defaultKey, isReserved, keyOf, normal, showKey } from "../lib/keys";
import { ACCENTS, accentOf, exportTheme, importTheme, type Theme } from "../lib/theme";
import { hasLogs, hasMeter, isPossible, LOGGED, namesOf } from "../state/installed";
import { installGit, lookForGit, removeGit, useGitTool } from "../state/git";
import { DEFAULTS, type Settings as Values, themeOf, tryTheme, useSettings } from "../state/settings";
import { canUpdate, checkVersions, newerApp, newerOf, RELEASES, updateAgent, updateApp, useVersions } from "../state/versions";
import { activePane, activeProject, confirm, detectAgents, openDialog, profiles, setPrefs, toast, useWorkspace } from "../state/workspace";
import { actionName } from "./actions";
import { Button, Field, Group, IconButton, Item, Mark, Modal, Segmented, Switch } from "./bits";
import { AgentMark } from "./Marks";
import { type Entry, menuBelow } from "./Menu";
import { prepare } from "./Panes";
import { PromptPart } from "./Prompt";
import { Select } from "./Select";

const SECTIONS = {
  general: () => t("General", "General"),
  appearance: () => t("Apariencia", "Appearance"),
  terminal: () => t("Terminal", "Terminal"),
  prompt: () => "Prompt",
  editor: () => t("Editor", "Editor"),
  agents: () => t("Agentes y Git", "Agents and Git"),
  notices: () => t("Avisos", "Notices"),
  history: () => t("Historial", "History"),
  keys: () => t("Atajos", "Shortcuts"),
};
type Section = keyof typeof SECTIONS;
const ALL = Object.keys(SECTIONS) as Section[];
const ICONS: Record<Section, LucideIcon> = { general: SlidersHorizontal, appearance: Palette, terminal: SquareTerminal, prompt: ChevronRight, editor: FileCode, agents: Bot, notices: Bell, history: History, keys: Keyboard };
const PARTS: Record<Section, () => React.ReactNode> = { general: General, appearance: Appearance, terminal: TerminalPart, prompt: PromptPart, editor: EditorPart, agents: Agents, notices: NoticesPart, history: HistoryPart, keys: Keys };
export const sections = () => ALL.map((id) => ({ id, name: SECTIONS[id]() }));

/** Every section is made of groups (`Group`), and every group of rows: `Field`, `Switch` and `Item`. What is done is a
 *  row too. Under them there is only the button that gives back what the section had. */
export function Settings({ section }: { section?: string }) {
  const [at, setAt] = useState<Section>("general");
  // Asked for another one while it is open: a notice may do it.
  useEffect(() => {
    if (section && section in SECTIONS) setAt(section as Section);
  }, [section]);
  useEffect(() => () => tryTheme(null), []);
  const Part = PARTS[at];
  return (
    <Modal title={t("Ajustes", "Settings")} className="settings" onClose={() => openDialog(null)} bare>
      <div className="columns">
        <nav aria-label={t("Secciones", "Sections")}>
          <h2>{t("Ajustes", "Settings")}</h2>
          {ALL.map((id) => {
            const Icon = ICONS[id];
            // WebKit leaves the keyboard where it was on a click, and two would look chosen.
            return (
              <button key={id} type="button" data-first={id === at || undefined} aria-current={id === at ? "page" : undefined} onClick={(e) => (e.currentTarget.focus(), setAt(id))}>
                {id === at && <Mark group="settings" />}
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
          <div className="section" key={at}>
            <Part />
          </div>
        </div>
      </div>
    </Modal>
  );
}
const useValues = () => [useSettings((s) => s.settings), useSettings((s) => s.set)] as const;

/** The question takes the place of this window, which comes back with the answer. */
async function sure(section: Section, ask: Parameters<typeof confirm>[0]) {
  const yes = await confirm(ask);
  openDialog({ type: "settings", section });
  return yes;
}

function Numeric({ label, note, name, min, max, step = 1, unit, times = 1 }: { label: string; note?: string; name: keyof Values; min: number; max: number; step?: number; unit?: string; /** What is written, for each one that is kept. */ times?: number }) {
  const [values, set] = useValues();
  const said = String(Math.round((values[name] as number) * times * 100) / 100);
  const [text, setText] = useState(said);
  useEffect(() => setText(said), [said]);
  // Half a number is another number: with "20000" on its way, "200" would already cut what the terminals remember.
  const waiting = useRef<string | null>(null);
  const take = (text: string) => {
    waiting.current = null;
    const value = Number(text);
    if (text && value >= min && value <= max) set(name, (value / times) as never);
  };
  useEffect(() => () => void (waiting.current !== null && take(waiting.current)), []);
  return (
    <Field label={label} note={note}>
      {(id) => (
        <span className="measure">
          <input
            id={id}
            type="number"
            min={min}
            max={max}
            step={step}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              // The arrows go from one whole value to the next: those are seen at once.
              if ((e.nativeEvent as InputEvent).inputType) waiting.current = e.target.value;
              else take(e.target.value);
            }}
            onKeyDown={(e) => e.key === "Enter" && take(text)}
            onBlur={() => {
              if (waiting.current !== null) take(waiting.current);
              const now = useSettings.getState().settings[name] as number;
              setText(String(Math.round(now * times * 100) / 100));
            }}
          />
          {unit && <small>{unit}</small>}
        </span>
      )}
    </Field>
  );
}

/** What this section had at the beginning. */
function Reset({ keys }: { keys: (keyof Values)[] }) {
  const same = useSettings((s) => keys.every((key) => s.settings[key] === DEFAULTS[key]));
  const reset = useSettings((s) => s.reset);
  return (
    <Button disabled={same} onClick={() => reset(keys)}>
      {t("Volver al original", "Back to the original")}
    </Button>
  );
}

function General() {
  const [values, set] = useValues();
  return (
    <>
      <Group>
        <Field label={t("Idioma", "Language")}>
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
        <Switch label={t("Seguir en segundo plano al cerrar la ventana", "Keep running when the window is closed")} note={t("Las terminales y los agentes continúan. Para detenerlos, usa «Salir».", "Terminals and agents go on. To stop them, use “Quit”.")} checked={values.background} onChange={(on) => set("background", on)} />
        <Switch label={t("Recuperar lo que mostraba cada terminal al abrir", "Bring back what each terminal showed on opening")} note={t("Vuelve el texto; los comandos no se repiten. Lo que parece una clave se oculta antes de guardarse.", "The text comes back; no command runs again. What looks like a key is hidden before it is saved.")} checked={values.recall} onChange={(on) => set("recall", on)} />
      </Group>
      <Versions />
      <Help />
    </>
  );
}

/** Of this app, and when it was last asked about it and about the agents. */
function Versions() {
  const [values, set] = useValues();
  const { asking, problem, coming, ready, installing } = useVersions();
  const newer = newerApp(values);
  const { at } = values.versions;
  const when = new Date(at).toLocaleString(lang(), { dateStyle: "medium", timeStyle: "short" });
  const said = installing
    ? t("Instalando. ConsoleFlow se cerrará y volverá a abrirse.", "Installing. ConsoleFlow will close and open again.")
    : coming
      ? t("Descargando la versión nueva…", "Downloading the new version…")
      : asking
        ? t("Preguntando…", "Asking…")
        : (problem ??
      (newer ? t(`Hay una versión nueva: ${newer}.`, `There is a new version: ${newer}.`) : at ? t(`Es la última. Se miró el ${when}.`, `It is the latest. Checked on ${when}.`) : t("Todavía no se ha preguntado.", "Not asked yet.")));
  return (
    <Group title={t("Versiones", "Versions")}>
      <Item label={`ConsoleFlow ${platform.version}`} note={said}>
        {coming ? (
          <>
            <progress max={coming[1] || 1} value={coming[0]} aria-label={t("Descarga", "Download")} />
            <small className="count">{`${bytes(coming[0])} / ${bytes(coming[1])}`}</small>
          </>
        ) : (
          !installing && (
            <>
              <Button disabled={asking} onClick={() => void checkVersions()}>
                {t("Buscar ahora", "Check now")}
              </Button>
              {/* By hand, where it does not replace itself and for when it could not. */}
              {newer && (!platform.updates || problem) && (
                <Button kind={platform.updates ? "plain" : "main"} onClick={() => void ipc.openExternal(RELEASES)}>
                  {t("Descargar", "Download")}
                </Button>
              )}
              {newer && platform.updates && (
                <Button kind="main" onClick={() => void updateApp()}>
                  {ready ? t("Reiniciar y actualizar", "Restart and update") : t(`Actualizar a ${newer}`, `Update to ${newer}`)}
                </Button>
              )}
            </>
          )
        )}
      </Item>
      <Switch
        label={t("Buscar versiones nuevas", "Check for new versions")}
        note={t("Una vez al día, de ConsoleFlow y de los agentes que tengas. No envía datos ni instala nada por su cuenta.", "Once a day, of ConsoleFlow and of the agents you have. It sends no data and installs nothing by itself.")}
        checked={values.checkVersions}
        onChange={(on) => set("checkVersions", on)}
      />
    </Group>
  );
}

function Help() {
  const [data, setData] = useState<string | null>(null);
  const read = () => ipc.diagnostics().then((found) => JSON.stringify(found, null, 2), errorText);
  return (
    <Group title={t("Ayuda", "Help")}>
      <Item label={t("Diagnóstico", "Diagnostics")} note={t("Para contar un problema. Sin rutas, comandos ni claves, y no se envía a ningún sitio.", "To report a problem. Without paths, commands or keys, and it is not sent anywhere.")}>
        <Button onClick={() => (data === null ? void read().then(setData) : setData(null))}>{data === null ? t("Ver", "See") : t("Ocultar", "Hide")}</Button>
        <Button onClick={() => void read().then((text) => navigator.clipboard.writeText(text)).then(() => toast(t("Copiado.", "Copied.")))}>{t("Copiar", "Copy")}</Button>
      </Item>
      {data !== null && <pre className="report">{data}</pre>}
    </Group>
  );
}

function Appearance() {
  const [values, set] = useValues();
  const systemDark = useSettings((s) => s.systemDark);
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
  const project = useWorkspace(activeProject);
  return (
    <>
      <Group title={t("Colores", "Colours")}>
        <Field label={t("Tema", "Theme")}>
          {(id) => (
            <Select
              id={id}
              value={values.theme}
              options={[{ value: "system", label: t("Como el sistema", "Like the system") }, { value: "dark", label: t("Oscuro", "Dark") }, { value: "light", label: t("Claro", "Light") }, ...values.themes.map((one) => ({ value: one.id, label: one.name }))]}
              onChange={(theme) => set("theme", theme)}
            />
          )}
        </Field>
        {trying ? (
          <Item label={t(`Así se ve «${trying.name}».`, `This is how “${trying.name}” looks.`)}>
            <Button onClick={() => decide(false)}>{t("Descartar", "Discard")}</Button>
            <Button kind="main" onClick={() => decide(true)}>
              {t("Usar este tema", "Use this theme")}
            </Button>
          </Item>
        ) : (
          <Item label={t("Temas de otras terminales", "Themes of other terminals")} note={t("De Ghostty, Alacritty e iTerm2.", "Of Ghostty, Alacritty and iTerm2.")}>
            {own && (
              <Button
                kind="quiet"
                onClick={() => {
                  set("theme", "system");
                  set("themes", values.themes.filter((one) => one.id !== own.id));
                }}
              >
                {t("Quitar este tema", "Remove this theme")}
              </Button>
            )}
            <Button onClick={() => void ipc.saveText(`${theme.id}.consoleflow-theme.json`, exportTheme(theme))}>{t("Exportar…", "Export…")}</Button>
            <Button onClick={() => void bring()}>{t("Importar…", "Import…")}</Button>
          </Item>
        )}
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
        {project?.prefs.accent && (
          <Item label={t(`${project.name} usa otro acento`, `${project.name} uses another accent`)} note={t("Mientras estés en ese proyecto se ve el suyo.", "While you are in that project, its own is shown.")}>
            <Button onClick={() => setPrefs(project.id, { accent: undefined })}>{t("Usar el general", "Use the general one")}</Button>
          </Item>
        )}
        <Switch label={t("Alto contraste", "High contrast")} checked={values.highContrast} onChange={(on) => set("highContrast", on)} />
      </Group>
      <Group title={t("Interfaz", "Interface")}>
        <Numeric label={t("Tamaño", "Size")} name="zoom" min={70} max={200} step={10} times={100} unit="%" />
        <Field label={t("Movimiento", "Motion")}>
          {() => (
            <Segmented
              label={t("Movimiento", "Motion")}
              value={values.motion}
              options={[
                { value: "system", text: t("Como el sistema", "Like the system") },
                { value: "less", text: t("Reducido", "Reduced") },
                { value: "full", text: t("Normal", "Normal") },
              ]}
              onChange={(motion) => set("motion", motion)}
            />
          )}
        </Field>
      </Group>
      <Reset keys={["theme", "accent", "highContrast", "zoom", "motion"]} />
    </>
  );
}

function TerminalPart() {
  const [values, set] = useValues();
  const [editing, setEditing] = useState<Profile | null>(null);
  const remove = async (one: Profile) => {
    const yes = await sure("terminal", { title: t(`¿Quitar el perfil ${one.name}?`, `Remove the profile ${one.name}?`), body: t("El programa sigue en tu equipo; se olvida cómo abrirlo desde aquí.", "The program stays on your computer; how to open it from here is forgotten."), action: t("Quitar", "Remove"), danger: true });
    if (yes) set("profiles", values.profiles.filter((other) => other.id !== one.id));
  };
  return (
    <>
      <Group title="Shell">
        <Field label={t("Al abrir una terminal", "When a terminal opens")}>
          {(id) => (
            <Select id={id} value={values.shell || profiles()[0]?.id || ""} options={profiles().map((one) => ({ value: one.id, label: one.name, note: one.program }))} onChange={(shell) => set("shell", shell)} />
          )}
        </Field>
        {values.profiles.map((one) => (
          <Item key={one.id} label={one.name} note={[one.program, ...one.args].join(" ")}>
            <Button kind="quiet" onClick={() => void remove(one)}>
              {t("Quitar", "Remove")}
            </Button>
            <Button onClick={() => setEditing(one)}>{t("Editar", "Edit")}</Button>
          </Item>
        ))}
        {!editing && (
          <Item label={t("Perfiles propios", "Own profiles")} note={t("Otro shell, o un programa con sus argumentos y variables.", "Another shell, or a program with its arguments and variables.")}>
            <Button onClick={() => setEditing({ id: crypto.randomUUID(), name: "", program: "", args: [], cwd: "", env: [], custom: true })}>{t("Añadir…", "Add…")}</Button>
          </Item>
        )}
      </Group>
      {editing && (
        <ProfileForm
          key={editing.id}
          profile={editing}
          onDone={(profile) => {
            if (profile) set("profiles", [...values.profiles.filter((one) => one.id !== profile.id), profile]);
            setEditing(null);
          }}
        />
      )}
      <Group title={t("Texto", "Text")}>
        <Field label={t("Fuente", "Font")} note={t("Vacío para JetBrains Mono, que viene incluida.", "Empty for JetBrains Mono, which is included.")}>
          {(id) => <input id={id} value={values.fontFamily} placeholder="JetBrains Mono" onChange={(e) => set("fontFamily", e.target.value)} />}
        </Field>
        <Numeric label={t("Tamaño de letra", "Font size")} name="fontSize" min={8} max={32} unit="px" />
        <Numeric label={t("Alto de línea", "Line height")} name="lineHeight" min={1} max={2} step={0.05} unit="×" />
      </Group>
      <Group title={t("Cursor", "Cursor")}>
        <Field label={t("Forma", "Shape")}>
          {() => (
            <Segmented
              label={t("Forma del cursor", "Shape of the cursor")}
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
        <Switch label={t("Parpadea", "Blinks")} checked={values.cursorBlink} onChange={(on) => set("cursorBlink", on)} />
      </Group>
      <Group title={t("Al escribir un comando", "While writing a command")}>
        <Switch label={t("Sugerencia en gris", "Suggestion in grey")} note={t("Lo último que ejecutaste y empieza igual. → la acepta; con ⌥ o Ctrl, solo una palabra.", "The last thing you ran that starts the same. → takes it; with ⌥ or Ctrl, only a word.")} checked={values.suggest} onChange={(on) => set("suggest", on)} />
        <Switch label={t("Opciones con Tab", "Options with Tab")} note={t("De git, docker, npm, cargo, kubectl y otros. Donde no sabe qué sigue, Tab es del shell.", "Of git, docker, npm, cargo, kubectl and others. Where it does not know what comes next, Tab is the shell's.")} checked={values.complete} onChange={(on) => set("complete", on)} />
        <Switch label={t("Colores", "Colours")} note={t("Si tu shell ya los pone, se dejan los suyos.", "If your shell already has them, its own are left.")} checked={values.colorize} onChange={(on) => set("colorize", on)} />
        <Switch label={t("Corregir lo mal escrito", "Correct mistakes")} note={t("Tras un error como «gti status», ofrece «git status» en gris. No ejecuta nada.", "After a mistake like “gti status”, it offers “git status” in grey. It runs nothing.")} checked={values.correct} onChange={(on) => set("correct", on)} />
      </Group>
      <Group title={t("Uso", "Use")}>
        <Switch label={t("Copiar al seleccionar", "Copy on select")} checked={values.copyOnSelect} onChange={(on) => set("copyOnSelect", on)} />
        <Switch label={t("Los programas pueden copiar", "Programs can copy")} note={t("vim, tmux o un servidor dejan texto en tu portapapeles. Nunca lo leen.", "vim, tmux or a server leave text in your clipboard. They never read it.")} checked={values.programsCopy} onChange={(on) => set("programsCopy", on)} />
        <Field label={t("Velocidad al desplazar", "Scrolling speed")}>
          {() => (
            <Segmented
              label={t("Velocidad al desplazar", "Scrolling speed")}
              value={String(values.scrollSpeed)}
              options={[
                { value: "1", text: t("Tranquila", "Calm") },
                { value: "1.5", text: t("Normal", "Normal") },
                { value: "2.5", text: t("Rápida", "Fast") },
              ]}
              onChange={(speed) => set("scrollSpeed", Number(speed))}
            />
          )}
        </Field>
        <Switch label={t("Índice de bloques", "Block index")} note={t("Una marca por comando al borde de la terminal.", "A mark per command at the edge of the terminal.")} checked={values.blocks} onChange={(on) => set("blocks", on)} />
        <Switch label={t("Comando a la vista", "Command in sight")} note={t("Al subir por una salida larga, el comando que la imprimió se queda arriba.", "When going up a long output, the command that printed it stays at the top.")} checked={values.sticky} onChange={(on) => set("sticky", on)} />
        <Numeric label={t("Líneas que se recuerdan", "Lines remembered")} note={t("En cada terminal.", "In each terminal.")} name="scrollback" min={100} max={200_000} step={1000} />
        {isMac() && <Switch label={t("⌥ como tecla Meta", "⌥ as Meta")} note={t("Con un teclado en español, ⌥ escribe @, # y |: déjalo apagado si los necesitas.", "On many keyboards ⌥ types @, # and |: leave it off if you need them.")} checked={values.optionIsMeta} onChange={(on) => set("optionIsMeta", on)} />}
        <Switch label={t("Lector de pantalla", "Screen reader")} note={t("La terminal dice lo que aparece. Consume algo más.", "The terminal says what appears. Uses a little more.")} checked={values.screenReader} onChange={(on) => set("screenReader", on)} />
      </Group>
      <Reset keys={["fontFamily", "fontSize", "lineHeight", "cursorStyle", "cursorBlink", "copyOnSelect", "programsCopy", "scrollSpeed", "blocks", "suggest", "complete", "colorize", "correct", "sticky", "scrollback", "optionIsMeta", "screenReader"]} />
    </>
  );
}

function EditorPart() {
  const [values, set] = useValues();
  const [all, setAll] = useState<Listed[] | null>(null);
  useEffect(() => void ipc.langList().then(setAll, () => setAll([])), []);
  const here = all?.filter((one) => one.program) ?? [];
  const rest = all?.filter((one) => !one.program && one.install) ?? [];
  const pane = activePane();
  const answered = Object.entries(values.codeHelpIn);
  return (
    <>
      <Group title={t("Ayuda del lenguaje", "Language help")} note={t("Marca los errores, completa y va a las definiciones con el servidor de cada lenguaje. Son programas tuyos, y pueden ejecutar partes del proyecto.", "Marks errors, completes and goes to definitions with the server of each language. They are programs of yours, and may run parts of the project.")}>
        <Field label={t("Usarla", "Use it")}>
          {() => (
            <Segmented
              label={t("Usar la ayuda del lenguaje", "Use language help")}
              value={values.codeHelp}
              options={[
                { value: "ask", text: t("Preguntar", "Ask") },
                { value: "on", text: t("Siempre", "Always") },
                { value: "off", text: t("Nunca", "Never") },
              ]}
              onChange={(value) => set("codeHelp", value)}
            />
          )}
        </Field>
        {values.codeHelp === "ask" && answered.map(([root, on]) => <Switch key={root} label={baseName(root)} note={shortPath(root)} checked={on} onChange={(next) => set("codeHelpIn", { ...values.codeHelpIn, [root]: next })} />)}
      </Group>
      {here.length > 0 && (
        <Group title={t("Instalados", "Installed")}>
          {here.map((one) => (
            <Item key={one.id} label={langName(one.id)}>
              <small className="mono">{one.program}</small>
            </Item>
          ))}
        </Group>
      )}
      {rest.length > 0 && (
        <Group title={t("Se pueden añadir", "Can be added")} note={t("El comando queda escrito en tu terminal, sin ejecutarse.", "The command is left written in your terminal, without running.")}>
          {rest.map((one) => (
            <Item key={one.id} label={langName(one.id)} note={<span className="mono">{one.install}</span>}>
              <Button
                disabled={!pane || pane.remote !== undefined}
                aria-label={t(`Escribir el comando de ${langName(one.id)}`, `Write the command for ${langName(one.id)}`)}
                onClick={() => {
                  openDialog(null);
                  if (pane) prepare(pane.id, one.install);
                }}
              >
                {t("Escribirlo", "Write it")}
              </Button>
            </Item>
          ))}
        </Group>
      )}
      <Reset keys={["codeHelp", "codeHelpIn"]} />
    </>
  );
}

function ProfileForm({ profile, onDone }: { profile: Profile; onDone: (profile: Profile | null) => void }) {
  const [one, setOne] = useState(profile);
  const [args, setArgs] = useState(profile.args.join("\n"));
  const [env, setEnv] = useState(profile.env.map((pair) => pair.join("=")).join("\n"));
  const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");
  return (
    <Group title={profile.name ? t(`Perfil ${profile.name}`, `Profile ${profile.name}`) : t("Perfil nuevo", "New profile")}>
      <Field label={t("Nombre", "Name")}>{(id) => <input id={id} autoFocus value={one.name} onChange={(e) => setOne({ ...one, name: e.target.value })} />}</Field>
      <Field label={t("Programa", "Program")}>{(id) => <input id={id} className="mono" spellCheck={false} value={one.program} placeholder="/bin/zsh" onChange={(e) => setOne({ ...one, program: e.target.value })} />}</Field>
      <Field label={t("Argumentos", "Arguments")} note={t("Uno por línea.", "One per line.")}>{(id) => <textarea id={id} className="mono" rows={2} spellCheck={false} value={args} onChange={(e) => setArgs(e.target.value)} />}</Field>
      <Field label={t("Carpeta", "Folder")} note={t("Vacía para abrir donde estés.", "Empty to open where you are.")}>{(id) => <input id={id} className="mono" spellCheck={false} value={one.cwd} onChange={(e) => setOne({ ...one, cwd: e.target.value })} />}</Field>
      <Field label={t("Variables", "Variables")} note={t("NOMBRE=valor, una por línea. No guardes claves aquí.", "NAME=value, one per line. Do not keep keys here.")}>{(id) => <textarea id={id} className="mono" rows={2} spellCheck={false} value={env} onChange={(e) => setEnv(e.target.value)} />}</Field>
      <Item label="">
        <Button onClick={() => onDone(null)}>{t("Cancelar", "Cancel")}</Button>
        <Button
          kind="main"
          disabled={!one.name.trim() || !one.program.trim()}
          onClick={() => onDone({ ...one, name: one.name.trim(), program: one.program.trim(), args: lines(args), env: lines(env).filter((line) => line.indexOf("=") > 0).map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1)]) })}
        >
          {t("Guardar", "Save")}
        </Button>
      </Item>
    </Group>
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
  const entries = (cli: Cli): Entry[] => {
    if (cli.custom)
      return [
        {
          label: t("Quitar", "Remove"),
          run: () => {
            set("customAgents", values.customAgents.filter(([other]) => `custom:${other}` !== cli.id));
            look();
          },
        },
      ];
    const { [cli.id]: chosen, ...rest } = values.agentPaths;
    const back = {
      label: t("Volver a buscarlo solo", "Find it by itself again"),
      run: () => {
        set("agentPaths", rest);
        look();
      },
    };
    return [{ label: t("Elegir la ruta…", "Choose the path…"), run: () => void choosePath(cli.id) }, ...(chosen ? [back] : [])];
  };
  return (
    <>
      <Group title={t("Agentes", "Agents")} note={t("Cada uno usa su propia sesión y configuración: ConsoleFlow no lee sus credenciales ni cambia sus archivos.", "Each one uses its own sign-in and settings: ConsoleFlow does not read its credentials or change its files.")}>
        {!listed && <Item label={<span className="dim">{t("Buscando los que tienes instalados…", "Looking for the ones you have installed…")}</span>} />}
        {listed?.length === 0 && <Item label={t("No hay ninguno en este equipo", "There is none on this computer")} note={t("Al instalar uno aparece solo.", "When one is installed it shows up by itself.")} />}
        {listed?.map((cli) => {
          const newer = cli.path && canUpdate(cli.id) ? newerOf(cli.id, cli.version, values) : null;
          const version = cli.version && (/\d+(\.\d+)+\S*/.exec(cli.version)?.[0] ?? cli.version);
          return (
            <Item
              key={cli.id}
              icon={<AgentMark agent={cli.id} size={18} />}
              label={
                <>
                  {cli.name} {cli.path && <em>{version ?? t("versión desconocida", "unknown version")}</em>}
                </>
              }
              note={
                cli.path ? (
                  <>
                    {cli.terminal === "hooks" ? t("Avisa cuando te necesita", "Tells when it needs you") : t("Se avisa cuando termina", "You are told when it ends")} · <span title={cli.path}>{shortPath(cli.path)}</span>
                  </>
                ) : (
                  t(`No está en ${cli.custom ? "su ruta" : shortPath(values.agentPaths[cli.id])}`, `Not at ${cli.custom ? "its path" : shortPath(values.agentPaths[cli.id])}`)
                )
              }
            >
              {newer && (
                <Button kind="main" title={t("Abre una terminal y ejecuta ahí su propia actualización", "Opens a terminal and runs its own update there")} onClick={() => void updateAgent(cli.id)}>
                  {t(`Actualizar a ${newer}`, `Update to ${newer}`)}
                </Button>
              )}
              <IconButton label={t(`Más acciones de ${cli.name}`, `More actions for ${cli.name}`)} aria-haspopup="menu" onClick={(e) => void menuBelow(e.currentTarget, entries(cli))}>
                <Ellipsis size={16} />
              </IconButton>
            </Item>
          );
        })}
        <AddAgent onDone={look} />
      </Group>
      <GitPart />
      {meter && (
        <Group title={t("Consumo", "Usage")}>
          <Switch
            label={t("Mostrarlo mientras uso un agente", "Show it while I use an agent")}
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
          <Item label={t("Consumo de las suscripciones", "Subscription usage")}>
            <Button onClick={() => openDialog({ type: "usage" })}>{t("Ver", "See")}</Button>
          </Item>
        </Group>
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
    onDone();
  };
  return (
    <Item label={t("Añadir otro", "Add another")} note={t("Si no sale solo, di dónde está.", "If it does not show up, say where it is.")}>
      <input aria-label={t("Nombre de otro agente", "Name of another agent")} placeholder={t("Nombre (opcional)", "Name (optional)")} value={name} onChange={(e) => setName(e.target.value)} />
      <Button onClick={() => void add()}>{t("Elegir…", "Choose…")}</Button>
    </Item>
  );
}

function GitPart() {
  const { tool, progress } = useGitTool();
  useEffect(() => void lookForGit(), []);
  if (!tool) return null;
  const size = tool.downloadBytes ? bytes(tool.downloadBytes) : "";
  const install = (label: string) => (
    <Button kind={tool.found ? "plain" : "main"} onClick={() => void installGit()}>
      {label}
    </Button>
  );
  const note = tool.found
    ? tool.own
      ? t("El que trajo ConsoleFlow, en su carpeta.", "The one ConsoleFlow brought, in its folder.")
      : tool.path && shortPath(tool.path)
    : tool.downloadBytes
      ? t(`Se descargan ${size} de GitHub y queda en la carpeta de la aplicación.`, `${size} are downloaded from GitHub and kept in the app's folder.`)
      : t("No hay uno preparado para este equipo: instálalo desde git-scm.com.", "There is none ready for this machine: install it from git-scm.com.");
  return (
    <Group title="Git">
      <Item label={tool.found ? `Git ${tool.version}` : t("No hay Git en este equipo", "There is no Git on this machine")} note={note}>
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
            {tool.own && (
              <Button kind="quiet" onClick={() => void removeGit().then(() => openDialog({ type: "settings", section: "agents" }))}>
                {t("Quitar", "Remove")}
              </Button>
            )}
            {!tool.found && tool.downloadBytes && install(t("Instalar Git", "Install Git"))}
            {tool.own && tool.version !== tool.offered && install(t(`Actualizar a ${tool.offered}`, `Update to ${tool.offered}`))}
          </>
        )}
      </Item>
    </Group>
  );
}

function NoticesPart() {
  const [values, set] = useValues();
  const { notify, quiet } = values;
  return (
    <>
      <Group title={t("Fuera de la aplicación", "Outside the app")}>
        <Switch label={t("Avisar cuando no estoy mirando", "Notify me when I am not looking")} note={t("Permisos, tareas que terminan y comandos largos. Un aviso nunca aprueba nada: lleva al panel.", "Permissions, tasks that finish and long commands. A notification never approves anything: it leads to the pane.")} checked={notify} onChange={(on) => set("notify", on)} />
        <Switch disabled={!notify} label={t("Mostrar el detalle", "Show the detail")} note={t("También el comando, y no solo quién y en qué proyecto.", "The command too, and not only who and in which project.")} checked={values.notifyDetail} onChange={(on) => set("notifyDetail", on)} />
        <Switch disabled={!notify} label={t("Con sonido", "With sound")} checked={values.sound} onChange={(on) => set("sound", on)} />
        <Switch disabled={!notify} label={t("Horario de silencio", "Quiet hours")} checked={quiet.on} onChange={(on) => set("quiet", { ...quiet, on })} />
        {notify && quiet.on && (
          <>
            <Field label={t("Desde", "From")}>{(id) => <input id={id} type="time" value={quiet.from} onChange={(e) => e.target.value && set("quiet", { ...quiet, from: e.target.value })} />}</Field>
            <Field label={t("Hasta", "To")}>{(id) => <input id={id} type="time" value={quiet.to} onChange={(e) => e.target.value && set("quiet", { ...quiet, to: e.target.value })} />}</Field>
          </>
        )}
      </Group>
      <Group title={t("Dentro de la aplicación", "Inside the app")}>
        <Switch label={t("Destello cuando un agente termina", "Flash when an agent finishes")} note={t("Una luz breve en el borde de la ventana.", "A brief light around the edge of the window.")} checked={values.flash} onChange={(on) => set("flash", on)} />
        <Switch label={t("Campana visible", "Visible bell")} note={t("La terminal se ilumina cuando su programa toca la campana, y su pestaña queda marcada si no la ves.", "The terminal lights up when its program rings, and its tab stays marked if you do not see it.")} checked={values.bell} onChange={(on) => set("bell", on)} />
        <Switch label={isMac() ? t("Saltar en el Dock", "Bounce in the Dock") : t("Llamar desde la barra de tareas", "Call from the task bar")} note={t("Si estás en otra aplicación y algo te espera, termina o suena.", "If you are in another app and something waits, finishes or rings.")} checked={values.bounce} onChange={(on) => set("bounce", on)} />
      </Group>
      <Group title={t("Comandos largos", "Long commands")}>
        <Numeric label={t("Avisar si tardan más de", "Tell me if they take over")} name="longCommandSeconds" min={1} max={3600} unit="s" />
      </Group>
    </>
  );
}

function HistoryPart() {
  const [values, set] = useValues();
  const project = useWorkspace(activeProject);
  const clear = async () => {
    if (!project) return;
    const yes = await sure("history", { title: t(`¿Borrar los comandos de ${project.name}?`, `Delete the commands of ${project.name}?`), body: t("Los que se guardaron en este proyecto. No se pueden recuperar.", "The ones kept in this project. They cannot be brought back."), action: t("Borrar", "Delete"), danger: true });
    if (yes) toast(await ipc.historyClear(project.id).then((count) => t(`${count} comandos borrados.`, `${count} commands deleted.`), errorText));
  };
  return (
    <>
      <Group title={t("En todos los proyectos", "In all projects")}>
        <Switch label={t("Recordar los comandos", "Remember commands")} note={t("Para sugerirlos y buscarlos. Lo que parece una clave se oculta antes de guardarse.", "To suggest and search them. What looks like a key is hidden before it is saved.")} checked={values.historyDefault} onChange={(on) => set("historyDefault", on)} />
        <Numeric label={t("Se guardan durante", "They are kept for")} name="historyDays" min={1} max={3650} unit={t("días", "days")} />
        <Field label={t("Nunca se guardan", "Never saved")} note={t("Uno por línea; basta con el principio. Tampoco los que empiezan por un espacio.", "One per line; the beginning is enough. Nor the ones that start with a space.")}>
          {(id) => <textarea id={id} className="mono" rows={3} spellCheck={false} defaultValue={values.historyExclude.join("\n")} onChange={(e) => set("historyExclude", e.target.value.split("\n").map((line) => line.trim()).filter(Boolean))} />}
        </Field>
      </Group>
      {project && (
        <Group title={t(`En ${project.name}`, `In ${project.name}`)}>
          <Switch label={t("Recordar los de este proyecto", "Remember the ones of this project")} note={t("Lo que elijas aquí manda sobre lo de arriba.", "What you choose here goes over the one above.")} checked={project.prefs.history ?? values.historyDefault} onChange={(history) => setPrefs(project.id, { history })} />
          <Item label={t("Comandos guardados", "Saved commands")}>
            <Button kind="danger" onClick={() => void clear()}>
              {t("Borrar…", "Delete…")}
            </Button>
          </Item>
        </Group>
      )}
    </>
  );
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** By what each one is about. The first that knows it has it. */
const KINDS: [() => string, RegExp][] = [
  [() => t("Aplicación", "Application"), /^(app|window|project|zoom)\./],
  [() => t("Pestañas y paneles", "Tabs and panes"), /^(tab|pane|layout)\./],
  [() => t("Vista", "View"), /^view\./],
  [() => t("Terminal", "Terminal"), /^(terminal|block|history|command|draft)\./],
  [() => t("Archivos", "Files"), /^file\./],
  [() => t("Agentes y Git", "Agents and Git"), /./],
];

function Keys() {
  const [values, set] = useValues();
  const [recording, setRecording] = useState<Action | null>(null);
  const [wanted, setWanted] = useState("");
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
  const found = (Object.keys(ACTIONS) as Action[]).filter((action) => isPossible(action) && plain(`${actionName(action)} ${showKey(keyOfAction(action))}`).includes(plain(wanted.trim())));
  const kindOf = (action: Action) => KINDS.findIndex(([, is]) => is.test(action));
  const reset = async () => {
    if (await sure("keys", { title: t("¿Volver a los atajos originales?", "Back to the original shortcuts?"), body: t("Se pierden los que cambiaste.", "The ones you changed are lost."), action: t("Volver al original", "Back to the original") })) set("keys", {});
  };
  return (
    <>
      <input type="search" className="filter" aria-label={t("Buscar un atajo", "Search a shortcut")} placeholder={t("Buscar un atajo", "Search a shortcut")} value={wanted} onChange={(e) => setWanted(e.target.value)} />
      <p className="dim">{t("Pulsa uno para cambiarlo y Retroceso para quitarlo. Ctrl+C, Ctrl+D, Ctrl+R y Tab son siempre de la terminal.", "Click one to change it, and Backspace to remove it. Ctrl+C, Ctrl+D, Ctrl+R and Tab always belong to the terminal.")}</p>
      {found.length === 0 && <p className="empty">{t("No hay ninguno así.", "There is none like that.")}</p>}
      {KINDS.map(([name], kind) => {
        const these = found.filter((action) => kindOf(action) === kind);
        return these.length === 0 ? null : (
          <Group key={name()} title={name()}>
            {these.map((action) => (
              <Item key={action} label={actionName(action)}>
                <button type="button" className={`key ${recording === action ? "recording" : ""}`} aria-label={t(`Atajo de ${actionName(action)}`, `Shortcut for ${actionName(action)}`)} onClick={() => setRecording(action)} onBlur={() => setRecording(null)} onKeyDown={(e) => recording === action && press(action, e)}>
                  {recording === action ? t("Pulsa las teclas", "Press the keys") : showKey(keyOfAction(action)) || "—"}
                </button>
              </Item>
            ))}
          </Group>
        );
      })}
      <Button disabled={Object.keys(values.keys).length === 0} onClick={() => void reset()}>
        {t("Volver al original", "Back to the original")}
      </Button>
    </>
  );
}
