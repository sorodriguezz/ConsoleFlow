import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { lazy, Suspense, useEffect, useRef } from "react";
import type { Answer as Said } from "../lib/contracts";
import { clock } from "../lib/format";
import { t } from "../lib/i18n";
import { agentOf } from "../state/plans";
import { closeReader, isResting, READABLE, stepAnswer, toggleReader, useReader } from "../state/reader";
import { useSettings } from "../state/settings";
import { copied, type Pane, useWorkspace } from "../state/workspace";
import { keyFor } from "./actions";
import { IconButton } from "./bits";
import { useTerm } from "./TopBar";

const Page = lazy(() => import("./AnswerPage"));

/** To read what its agent answered as a page. It is brighter when that is better than the terminal. */
export function ReaderButton({ pane }: { pane: Pane }) {
  const { id } = pane;
  const off = useSettings((s) => s.settings.reader === "off");
  // What runs in a shell comes and goes.
  useTerm(id);
  const resting = useWorkspace((s) => isResting(s, id));
  const open = useReader((s) => s.shown[id]?.open ?? false);
  const worth = useReader((s) => s.shown[id]?.worth ?? false);
  const agent = agentOf(pane);
  if (off || pane.remote || !agent || !READABLE.includes(agent) || (!resting && !open)) return null;
  const label = open ? t("Volver a la terminal", "Back to the terminal") : t("Leer la respuesta", "Read the answer");
  return (
    <button type="button" className="answer-button" data-worth={worth || undefined} aria-pressed={open} aria-label={label} title={[label, keyFor("reader.toggle")].filter(Boolean).join("  ")} onClick={() => void toggleReader(id)}>
      <BookOpen size={14} />
      <span>{t("Leer", "Read")}</span>
    </button>
  );
}

export function Answer({ id }: { id: string }) {
  const shown = useReader((s) => s.shown[id]);
  if (!shown?.open) return null;
  return <Reading id={id} said={shown.all[shown.at]} at={shown.at} of={shown.all.length} />;
}

function Reading({ id, said, at, of }: { id: string; said: Said; at: number; of: number }) {
  const page = useRef<HTMLDivElement>(null);
  // The keys go to it only from its own terminal: whoever writes somewhere else goes on there.
  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement?.closest(`[data-pane="${id}"]`)) page.current?.focus({ preventScroll: true });
  }, [id]);
  useEffect(() => void page.current?.scrollTo(0, 0), [said.id]);
  return (
    <section className="answer" aria-label={t("Respuesta del agente", "Answer of the agent")} onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeReader(id);
    }}>
      <header>
        <button type="button" className="answer-back" onClick={() => closeReader(id)}><ArrowLeft size={14} />{t("Terminal", "Terminal")}</button>
        <span className="spacer" />
        {of > 1 && <>
          <IconButton label={t("Respuesta anterior", "Previous answer")} disabled={at === 0} onClick={() => stepAnswer(id, -1)}><ChevronLeft size={15} /></IconButton>
          <small>{at + 1} / {of}</small>
          <IconButton label={t("Respuesta siguiente", "Next answer")} disabled={at === of - 1} onClick={() => stepAnswer(id, 1)}><ChevronRight size={15} /></IconButton>
        </>}
        {said.at > 0 && <small>{clock(said.at)}</small>}
        <IconButton label={t("Copiar la respuesta", "Copy the answer")} onClick={() => void navigator.clipboard.writeText(said.text).then(() => copied(said.text))}><Copy size={14} /></IconButton>
      </header>
      <div ref={page} className="answer-page" tabIndex={0} role="document">
        <Suspense fallback={null}><Page text={said.text} /></Suspense>
      </div>
    </section>
  );
}
