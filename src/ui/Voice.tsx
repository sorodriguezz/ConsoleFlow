import { AudioLines, Check, ChevronDown, Keyboard, Languages, type LucideIcon, Mic, Square } from "lucide-react";
import { type CSSProperties, useEffect } from "react";
import { lang, t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { leaving } from "../lib/motion";
import { platform } from "../lib/platform";
import { pickLanguage, voiceLanguageName } from "../lib/voice";
import { DEFAULTS, settings, useSettings } from "../state/settings";
import { heardLanguage, isReady, lookVoice, startVoice, stopVoice, toggleVoice, useVoice } from "../state/voice";
import { openDialog, useWorkspace } from "../state/workspace";
import { keyFor } from "./actions";
import { Button, Field, Group, IconButton, Item, Modal, Stepper } from "./bits";
import { type Entry, menuBelow, openMenu } from "./Menu";
import { Select } from "./Select";

/** What is pressed about the voice leaves the keyboard where it was: that is where it writes. */
const keepsKeys = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

/** Which microphone and which language, and the rest in the settings. */
async function voiceEntries(): Promise<Entry[]> {
  const look = await lookVoice();
  const { voiceMic, voiceLanguage } = settings();
  const { set } = useSettings.getState();
  const mics = look?.mics ?? [];
  const usual = mics.find((one) => one.id === look?.usual)?.name;
  const here = mics.some((one) => one.id === voiceMic);
  const heard = pickLanguage(voiceLanguage, look?.languages ?? [], platform.locale, lang());
  return [
    { label: usual ? t(`Predeterminado (${usual})`, `Default (${usual})`) : t("Predeterminado", "Default"), checked: !here, run: () => set("voiceMic", "") },
    ...mics.map((one) => ({ label: one.name, checked: one.id === voiceMic, run: () => set("voiceMic", one.id) })),
    "-",
    ...(look && look.languages.length > 1
      ? [{ label: t("Idioma", "Language"), inside: look.languages.map((id) => ({ label: voiceLanguageName(id, lang()), checked: id === heard, run: () => set("voiceLanguage", id) })) } satisfies Entry]
      : []),
    { label: t("Ajustes de dictado…", "Dictation settings…"), run: () => openDialog({ type: "settings", section: "dictation" }) },
  ];
}

export function VoiceButton() {
  const on = useVoice((s) => s.state !== "off" && !s.trying);
  return (
    <IconButton
      label={on ? t("Detener el dictado", "Stop dictating") : t("Dictar", "Dictate")}
      shortcut={keyFor("voice.toggle")}
      active={on}
      className={`voice-button ${on ? "hearing" : ""}`}
      {...keepsKeys}
      onClick={toggleVoice}
      onContextMenu={(e) => {
        e.preventDefault();
        void menuBelow(e.currentTarget, voiceEntries);
      }}
    >
      <Mic size={16} />
    </IconButton>
  );
}

/** How loud it is, in a few bars. */
function VoiceLevel() {
  const level = useVoice((s) => s.level);
  return (
    <span className="voice-level" aria-hidden="true" style={{ "--loud": level } as CSSProperties}>
      <i /><i /><i /><i /><i />
    </span>
  );
}

const saying = (state: string) =>
  state === "asking" ? t("macOS te está pidiendo permiso…", "macOS is asking for your permission…") : state === "starting" ? t("Encendiendo…", "Turning on…") : state === "ending" ? t("Terminando…", "Finishing…") : t("Te escucho…", "Listening…");

/** What is being heard, over everything, for as long as somebody is heard. */
export function VoicePill() {
  const { state, trying, words, mic } = useVoice();
  if (state === "off" || trying) return null;
  return (
    <div ref={leaving("toast")} className={`voice-pill ${state}`} role="region" aria-label={t("Dictado", "Dictation")}>
      <VoiceLevel />
      <span className={`voice-words ${words ? "" : "dim"}`}><bdi>{words || saying(state)}</bdi></span>
      {mic && (
        <button type="button" className="voice-mic" title={t("Elegir micrófono", "Choose microphone")} {...keepsKeys} onClick={(e) => {
          const button = e.currentTarget;
          // It is at the bottom: there is only room above, and there it opens.
          void voiceEntries().then((all) => {
            const box = button.getBoundingClientRect();
            openMenu({ x: box.left, y: box.top - 6 }, all, button);
          });
        }}>
          <span>{mic}</span>
          <ChevronDown size={12} />
        </button>
      )}
      <IconButton label={t("Detener el dictado", "Stop dictating")} shortcut={keyFor("voice.toggle")} className="voice-stop" {...keepsKeys} onClick={stopVoice}>
        <Square size={11} fill="currentColor" />
      </IconButton>
    </div>
  );
}

/** What dictation needs, before it listens for the first time or when something of it is off. What is done in the settings
 *  of macOS is seen here by itself. */
export function VoiceSetup({ trying }: { trying: boolean }) {
  const look = useVoice((s) => s.look);
  useEffect(() => {
    void lookVoice();
    const again = setInterval(() => void lookVoice(), 1500);
    return () => clearInterval(again);
  }, []);
  const back = () => openDialog(trying ? { type: "settings", section: "dictation" } : null);
  const start = () => {
    back();
    if (!trying) return void startVoice(false, true);
    // Once the settings are there, which is where it is seen.
    setTimeout(() => useWorkspace.getState().dialog?.type === "settings" && void startVoice(true, true), 250);
  };
  const language = heardLanguage(look);
  const open = (of: "microphone" | "speech" | "language") => <Button onClick={() => void ipc.voiceSettings(of)}>{t("Abrir", "Open")}</Button>;
  const done = <span className="voice-ready"><Check size={14} />{t("Listo", "Ready")}</span>;
  const soon = <span className="voice-soon">{t("Te preguntará", "It will ask")}</span>;
  const answer = (of: "yes" | "no" | "ask", page: "microphone" | "speech") => (of === "yes" ? done : of === "ask" ? soon : open(page));
  const rows: { icon: LucideIcon; name: string; note: string; state: React.ReactNode }[] = look
    ? [
        { icon: Keyboard, name: t("Dictado de macOS", "macOS Dictation"), note: look.dictation ? t("Es quien convierte tu voz en texto.", "It is what turns your voice into text.") : t("Está apagado. Actívalo en Teclado › Dictado.", "It is off. Turn it on in Keyboard › Dictation."), state: look.dictation ? done : open("language") },
        ...(look.dictation && !language ? [{ icon: Languages, name: t("Tu idioma", "Your language"), note: t("Este Mac todavía no lo reconoce sin conexión. Agrégalo en Teclado › Dictado.", "This Mac does not recognize it offline yet. Add it in Keyboard › Dictation."), state: open("language") }] : []),
        { icon: AudioLines, name: t("Permiso para reconocer tu voz", "Permission to recognize your voice"), note: look.speech === "no" ? t("Está negado. Activa ConsoleFlow en la lista.", "It is denied. Turn on ConsoleFlow in the list.") : t("Se hace en este Mac: tu voz no sale de él.", "It is done on this Mac: your voice does not leave it."), state: answer(look.speech, "speech") },
        { icon: Mic, name: t("Permiso para usar el micrófono", "Permission to use the microphone"), note: look.mic === "no" ? t("Está negado. Activa ConsoleFlow en la lista.", "It is denied. Turn on ConsoleFlow in the list.") : t("Solo escucha mientras lo enciendes.", "It only listens while you have it on."), state: answer(look.mic, "microphone") },
      ]
    : [];
  // What macOS asks for by itself is not in the way.
  const can = !!look && look.dictation && look.speech !== "no" && look.mic !== "no" && !!language;
  return (
    <Modal
      title={t("Antes de dictar", "Before you dictate")}
      className="voice-setup"
      onClose={back}
      footer={
        <>
          {look && !look.dictation && language && <Button kind="quiet" onClick={start}>{t("Intentar igualmente", "Try anyway")}</Button>}
          <Button onClick={back}>{t("Ahora no", "Not now")}</Button>
          <Button kind="main" disabled={!can} onClick={start}>{trying ? t("Probar", "Try it") : t("Empezar a dictar", "Start dictating")}</Button>
        </>
      }
    >
      <p>{can && !isReady(look) ? t("Al empezar, macOS te pedirá permiso. Acéptalo y habla.", "When you start, macOS will ask for your permission. Accept it and speak.") : can ? t("Todo listo para escribir con la voz.", "Everything is ready to write with your voice.") : t("Para escribir con la voz, tu Mac necesita esto. Actívalo y vuelve: aquí se marca solo.", "To write with your voice, your Mac needs this. Turn it on and come back: it is marked here by itself.")}</p>
      <div className="items">
        {rows.map(({ icon: Icon, name, note, state }) => <Item key={name} icon={<Icon size={16} />} label={name} note={note}>{state}</Item>)}
      </div>
    </Modal>
  );
}

const OWN = ["voiceMic", "voiceLanguage", "voiceSilence"] as const;
export function DictationPart() {
  const { voiceMic, voiceLanguage, voiceSilence } = useSettings((s) => s.settings);
  const { set, reset } = useSettings.getState();
  const { look, state, trying, words, heard } = useVoice();
  const testing = trying && state !== "off";
  useEffect(() => {
    void lookVoice();
    // One that is plugged in while this is open.
    const again = setInterval(() => document.hasFocus() && void lookVoice(), 4000);
    return () => {
      clearInterval(again);
      if (useVoice.getState().trying) stopVoice();
      useVoice.setState({ heard: "" });
    };
  }, []);
  const usual = look?.mics.find((one) => one.id === look.usual)?.name;
  const auto = look && pickLanguage("", look.languages, platform.locale, lang());
  const said = [heard, words].filter(Boolean).join(" ");
  const key = keyFor("voice.toggle");
  return (
    <>
      {look && !isReady(look) && (
        <Group>
          <Item icon={<Mic size={16} />} label={t("Falta un paso para poder dictar", "One step left before you can dictate")} note={look.dictation ? t("macOS tiene que darte permiso.", "macOS has to give its permission.") : t("El Dictado de macOS está apagado.", "macOS Dictation is off.")}>
            <Button kind="main" onClick={() => openDialog({ type: "voice", trying: true })}>{t("Ver qué falta", "See what is missing")}</Button>
          </Item>
        </Group>
      )}
      <Group note={t(
        `Escribe lo que dices donde esté el cursor: una terminal, un agente o un campo. Nunca pulsa Enter.${key ? ` Con ${key} se enciende y se apaga; si lo mantienes, escucha hasta que lo sueltas.` : ""}`,
        `Writes what you say where the cursor is: a terminal, an agent or a field. It never presses Enter.${key ? ` ${key} turns it on and off; held down, it listens until you let go.` : ""}`,
      )}>
        <Field label={t("Micrófono", "Microphone")} note={!voiceMic && usual ? t(`Ahora: ${usual}`, `Now: ${usual}`) : undefined}>
          {(id) => (
            <Select
              id={id}
              value={voiceMic}
              options={[
                { value: "", label: t("El del sistema", "The system's") },
                ...(look?.mics ?? []).map((one) => ({ value: one.id, label: one.name })),
                // Unplugged: it stays chosen for when it is back.
                ...(voiceMic && look && !look.mics.some((one) => one.id === voiceMic) ? [{ value: voiceMic, label: t("El que elegiste (no conectado)", "The one you chose (not connected)") }] : []),
              ]}
              onChange={(mic) => set("voiceMic", mic)}
            />
          )}
        </Field>
        <Field label={t("Idioma que hablas", "Language you speak")} note={t("Los que este Mac reconoce sin conexión. Puedes agregar otros en Ajustes del Sistema › Teclado › Dictado.", "The ones this Mac recognizes offline. You can add others in System Settings › Keyboard › Dictation.")}>
          {(id) => (
            <Select
              id={id}
              value={look?.languages.includes(voiceLanguage) ? voiceLanguage : ""}
              options={[
                { value: "", label: auto ? t(`El del sistema: ${voiceLanguageName(auto, lang())}`, `The system's: ${voiceLanguageName(auto, lang())}`) : t("El del sistema", "The system's") },
                ...(look?.languages ?? []).map((one) => ({ value: one, label: voiceLanguageName(one, lang()) })),
              ]}
              onChange={(language) => set("voiceLanguage", language)}
            />
          )}
        </Field>
        <Stepper label={t("Apagarse tras un silencio de", "Turn off after a silence of")} min={5} max={120} step={5} unit="s" value={voiceSilence} onChange={(value) => set("voiceSilence", value)} />
      </Group>
      <Group title={t("Probar el micrófono", "Try the microphone")}>
        <div className="item voice-try">
          {testing && <VoiceLevel />}
          <span aria-live="polite">
            {said || (testing ? saying(state) : t("Habla y mira cómo te entiende", "Speak and see how it understands you"))}
            {!testing && !said && <small>{t("No se escribe en ninguna parte.", "It is not written anywhere.")}</small>}
          </span>
          <Button onClick={() => (testing ? stopVoice() : void startVoice(true))}>{testing ? t("Detener", "Stop") : t("Probar", "Try it")}</Button>
        </div>
      </Group>
      <p className="dim voice-privacy">{t("El reconocimiento es el de macOS y se hace en este Mac: tu voz no sale de él ni se guarda.", "The recognition is macOS' own and is done on this Mac: your voice does not leave it and is not kept.")}</p>
      <Button disabled={OWN.every((one) => (one === "voiceMic" ? voiceMic : one === "voiceLanguage" ? voiceLanguage : voiceSilence) === DEFAULTS[one])} onClick={() => reset([...OWN])}>
        {t("Volver al original", "Back to the original")}
      </Button>
    </>
  );
}
