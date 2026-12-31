import { BookOpen, SquareTerminal } from "lucide-react";
import { Component, lazy, type ReactNode, Suspense } from "react";
import { t } from "../lib/i18n";
import { agentOf } from "../state/plans";
import { useSettings } from "../state/settings";
import { copied, openDialog, type Pane, toast, useWorkspace } from "../state/workspace";
import { termOf } from "../term/term";
import { keyFor } from "../ui/actions";
import { type Entry, openMenu } from "../ui/Menu";
import { useTerm } from "../ui/TopBar";
import { type Mode, type Wish, WISHES, wishName } from "./looks";
import { answerIn, failed, isResting, look, modeOf, setMode, setWish, useReader, wishOf } from "./state";

const Reader = lazy(() => import("./Reader").then((all) => ({ default: all.Reader })));

/** Whatever happens to an answer that is being shown, its terminal is under it and goes on. */
class Safe extends Component<{ id: string; children: ReactNode }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  componentDidCatch() {
    failed(this.props.id);
  }
  render = () => (this.state.broken ? null : this.props.children);
}

export const copyAnswer = (text: string) => void navigator.clipboard.writeText(text).then(() => copied(text));
export const toSettings = () => openDialog({ type: "settings", section: "terminal" });

/** The answer there is to read in a terminal, and how it is shown. While its agent works there is none. */
function useAnswer(id: string) {
  const s = useSettings((all) => all.settings.reader);
  const shown = useReader((all) => all.shown[id]);
  const pane = useWorkspace((all) => all.panes[id]);
  const resting = useWorkspace((all) => isResting(all, id));
  const answer = answerIn(shown);
  const broken = useReader((all) => answer !== undefined && all.broken[answer.id] === true);
  if (!s.on || !shown || !answer || (!shown.picked && (!shown.live || !resting))) return null;
  return { s, shown, answer, broken, mode: modeOf(shown, answer, wishOf(pane, s), s, broken) };
}

/** Over the terminal: the last answer, read in another way. */
export function ReaderOver({ id }: { id: string }) {
  const now = useAnswer(id);
  if (!now || now.mode === "original") return null;
  return (
    <Safe key={now.answer.id} id={id}>
      <Suspense fallback={null}>
        <Reader id={id} shown={now.shown} answer={now.answer} mode={now.mode} s={now.s} />
      </Suspense>
    </Safe>
  );
}

/** What is done with an answer now and then. `keeps` is how it is being read: choosing for the next ones does not take it away. */
export function answerEntries(id: string, keeps?: Mode): Entry[] {
  const s = useSettings.getState().settings.reader;
  const pane = useWorkspace.getState().panes[id];
  const shown = useReader.getState().shown[id];
  const answer = answerIn(shown);
  const wish = wishOf(pane, s);
  const choose = (next: Wish) => {
    setWish(id, next === s.mode ? undefined : next);
    if (keeps) setMode(id, keeps);
  };
  return [
    ...(answer ? [{ label: t("Copiar la respuesta original", "Copy the original answer"), run: () => copyAnswer(answer.text) }] : []),
    // Of a piece that was selected there are no more to come.
    ...(s.own && pane && agentOf(pane) !== null
      ? [{ label: t("Al terminar, en esta sesión", "On finishing, in this session"), inside: WISHES.map((one): Entry => ({ label: one === "original" ? t("Seguir en la terminal", "Stay in the terminal") : wishName(one), checked: one === wish, run: () => choose(one) })) }]
      : []),
    { label: t("Preferencias de lectura…", "Reading preferences…"), run: toSettings },
  ];
}

/** The only thing of it in the header: to read what its agent answered, and to go back. While it works there is nothing. */
export function ReaderChip({ pane }: { pane: Pane }) {
  const { id } = pane;
  const on = useSettings((all) => all.settings.reader.on);
  // What runs in a shell comes and goes.
  useTerm(id);
  const resting = useWorkspace((all) => isResting(all, id));
  const now = useAnswer(id);
  const reading = now !== null && now.mode !== "original";
  if (!on || (!reading && (agentOf(pane) === null || !resting))) return null;
  const label = reading ? t("Volver a la terminal", "Back to the terminal") : t("Leer la respuesta final", "Read the final answer");
  const key = keyFor("reader.toggle");
  return (
    <button
      type="button"
      className="reader-chip"
      data-ready={now && !reading ? "" : undefined}
      aria-label={label}
      title={key ? `${label} (${key})` : label}
      onClick={() => toggleReader(id, false)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY }, answerEntries(id, reading ? now.mode : undefined));
      }}
    >
      {reading ? <SquareTerminal size={13} /> : <BookOpen size={13} />}
      <span>{reading ? t("Terminal", "Terminal") : t("Leer", "Read")}</span>
    </button>
  );
}

export async function readLast(id: string, keys = true) {
  if (!answerIn(useReader.getState().shown[id]) && !(await look(id, null))) {
    // In silence it would look as if the button did nothing.
    if (useSettings.getState().settings.reader.on) toast(t("No se encontró su última respuesta. Selecciónala en la terminal y elige «Leer la selección».", "Its last answer was not found. Select it in the terminal and choose “Read the selection”."));
    return;
  }
  // As it was going to be read, if that was chosen.
  const wish = wishOf(useWorkspace.getState().panes[id]);
  setMode(id, wish === "focus" || wish === "quick" ? wish : "smart");
  // Whoever asks for it with the keys goes on with them; with the mouse, they stay where the message is written.
  if (keys) setTimeout(() => document.querySelector<HTMLElement>(`[data-pane="${id}"] .reader-page`)?.focus(), 60);
}
export function toggleReader(id: string, keys = true) {
  const pane = useWorkspace.getState().panes[id];
  const { shown, broken } = useReader.getState();
  const s = useSettings.getState().settings.reader;
  const answer = answerIn(shown[id]);
  const reading = answer && (shown[id].live || shown[id].picked) && modeOf(shown[id], answer, wishOf(pane, s), s, broken[answer.id] === true) !== "original";
  if (!reading) return void readLast(id, keys);
  setMode(id, "original");
  termOf(id).focus();
}
