import { useEffect, useMemo, useRef, useState } from "react";
import { number } from "../lib/format";
import { t } from "../lib/i18n";
import { copied } from "../state/workspace";
import { useSettings } from "../state/settings";
import { Button, Segmented } from "../ui/bits";
import { read } from "./document";
import { extract, groupName } from "./extract";
import { type Mode, type ReaderSettings, styleOf, wishName } from "./looks";
import { marksOf, type Meaning } from "./meaning";
import { paint } from "./paint";
import { says } from "./says";

/**
 * A way to see, on this computer and with whoever uses it, if any of the ways of reading helps: a sample answer in each one,
 * three questions about it, how long each took and how hard it felt. Nothing is sent anywhere. With one person and four
 * answers it is an impression, not a proof.
 */
export interface Trial {
  at: number;
  mode: Mode;
  /** Until its question was answered, in milliseconds: the conclusion, what failed and what is pending. */
  took: number[];
  right: number;
  /** From 1 to 7, how hard it felt. */
  effort: number;
  /** How long it took to be painted. */
  painted: number;
}
type Sample = { text: string; asks: { ask: string; all: string[]; right: number }[] };

const filler = () =>
  t(
    "El módulo lee la configuración al empezar y la guarda en memoria. Cada petición pasa por el mismo camino: se valida, se busca en la caché y, si no está, se pide al servidor. Ese orden es el que había y se mantiene.",
    "The module reads the configuration at the start and keeps it in memory. Each request goes the same way: it is validated, looked for in the cache and, if it is not there, asked to the server. That order is the one there was and it stays.",
  );
const SAMPLES: [string, string, string, string, string, string][] = [
  ["los totales del carrito", "the cart totals", "impuestos", "taxes", "Windows", "Windows"],
  ["la búsqueda de clientes", "the customer search", "acentos", "accents", "Linux", "Linux"],
  ["el envío de correos", "the sending of mail", "adjuntos", "attachments", "Safari", "Safari"],
  ["la carga de imágenes", "the loading of pictures", "miniaturas", "thumbnails", "Android", "Android"],
];
/** The same answer four times would be known by heart: they have the same shape, and other things in them. */
function sampleOf(i: number): Sample {
  const [es, en, failsEs, failsEn, where] = SAMPLES[i];
  const subject = t(es, en);
  const fails = t(failsEs, failsEn);
  const others = (all: string[], mine: string) => [...new Set([mine, ...all])].slice(0, 4).sort();
  const subjects = others(SAMPLES.map((one) => t(one[0], one[1])), subject);
  const failing = others(SAMPLES.map((one) => t(one[2], one[3])), fails);
  const places = others(SAMPLES.map((one) => one[4]), where);
  return {
    text: t(
      `## Contexto\n\n${filler()}\n\n${filler()}\n\n## Cambios\n\n- Moví la validación a \`src/core/check.ts\`.\n- Añadí ${12 + i} pruebas.\n- Quité una función que nadie usaba.\n\n${filler()}\n\n## Validación\n\nLas pruebas de tipos pasan. Falló una prueba: la de ${fails}.\n\n${filler()}\n\n## Pendiente\n\nFalta probarlo en ${where}.\n\n## Conclusión\n\nEl problema de ${subject} está resuelto.`,
      `## Context\n\n${filler()}\n\n${filler()}\n\n## Changes\n\n- I moved the validation to \`src/core/check.ts\`.\n- I added ${12 + i} tests.\n- I removed a function nobody used.\n\n${filler()}\n\n## Validation\n\nThe type tests pass. One test failed: the one of ${fails}.\n\n${filler()}\n\n## Pending\n\nIt is still to be tried on ${where}.\n\n## Conclusion\n\nThe problem with ${subject} is solved.`,
    ),
    asks: [
      { ask: t("¿Qué quedó resuelto?", "What was solved?"), all: subjects, right: subjects.indexOf(subject) },
      { ask: t("¿Qué prueba falló?", "Which test failed?"), all: failing, right: failing.indexOf(fails) },
      { ask: t("¿Dónde falta probarlo?", "Where is it still to be tried?"), all: places, right: places.indexOf(where) },
    ],
  };
}
const MODES: Mode[] = ["original", "smart", "focus", "quick"];

export function Trial({ s }: { s: ReaderSettings }) {
  const past = useSettings((all) => all.settings.readerTrials);
  /** Who begins with which one changes each time: the first is always the slowest. */
  const order = useMemo(() => MODES.map((_, i) => MODES[(i + Math.floor(past.length / MODES.length)) % MODES.length]), []);
  const [turn, setTurn] = useState(0);
  const [question, setQuestion] = useState(-1);
  const [took, setTook] = useState<number[]>([]);
  const [right, setRight] = useState(0);
  const [painted, setPainted] = useState(0);
  const start = useRef(0);
  const mode = order[turn];
  const sample = useMemo(() => sampleOf(turn % SAMPLES.length), [turn]);
  if (!mode) return <Results past={past} />;
  const begin = () => {
    start.current = performance.now();
    setQuestion(0);
  };
  const answer = (one: number) => {
    setTook([...took, Math.round(performance.now() - start.current)]);
    if (one === sample.asks[question].right) setRight(right + 1);
    start.current = performance.now();
    setQuestion(question + 1);
  };
  const rate = (effort: string) => {
    useSettings.getState().set("readerTrials", [...past, { at: Date.now(), mode, took, right, effort: Number(effort), painted }].slice(-200));
    setTook([]);
    setRight(0);
    setQuestion(-1);
    setTurn(turn + 1);
  };
  const ask = sample.asks[question];
  return (
    <section className="reader-trial" aria-label={t("Prueba de lectura", "Reading test")}>
      <header>
        <b>{wishName(mode)}</b>
        <small>{t(`${turn + 1} de ${order.length}`, `${turn + 1} of ${order.length}`)}</small>
      </header>
      {question < 0 ? (
        <p>
          {t("Verás una respuesta y tres preguntas. El tiempo empieza al pulsar.", "You will see an answer and three questions. The time starts when you press.")} <Button onClick={begin}>{t("Mostrar", "Show")}</Button>
        </p>
      ) : (
        <>
          {ask ? (
            <div role="group" aria-label={ask.ask} className="reader-ask">
              <b>{ask.ask}</b>
              {ask.all.map((one, i) => (
                <Button key={one} onClick={() => answer(i)}>
                  {one}
                </Button>
              ))}
            </div>
          ) : (
            <div className="reader-ask">
              <b>{t("¿Cuánto esfuerzo te costó? 1 es nada", "How much effort did it take? 1 is none")}</b>
              <Segmented label={t("Esfuerzo", "Effort")} value="" options={["1", "2", "3", "4", "5", "6", "7"].map((value) => ({ value, text: value }))} onChange={rate} />
            </div>
          )}
          <Shown key={turn} text={sample.text} mode={mode} s={s} onPainted={setPainted} />
        </>
      )}
    </section>
  );
}

function Shown({ text, mode, s, onPainted }: { text: string; mode: Mode; s: ReaderSettings; onPainted: (ms: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const doc = useMemo(() => read(text), [text]);
  const rich = mode === "smart" || mode === "focus";
  useEffect(() => {
    const start = performance.now();
    if (rich && box.current) {
      const marks = s.marks ? marksOf(doc) : [];
      let from = 0;
      box.current.replaceChildren(
        ...doc.parts.map((part, i) => {
          const piece = paint(part, from, doc.blocks, marks);
          from += doc.blocks.filter((one) => one.part === i).length;
          for (const one of piece.querySelectorAll<HTMLElement>("[data-is]")) one.dataset.says = says(one.dataset.is as Meaning);
          return piece;
        }),
      );
      box.current.getBoundingClientRect();
    }
    onPainted(Math.round((performance.now() - start) * 10) / 10);
  }, [doc, rich]);
  useEffect(() => {
    if (mode !== "focus") return;
    for (const one of box.current?.querySelectorAll(".here") ?? []) one.classList.remove("here");
    const now = box.current?.querySelector(`[data-n="${at}"]`);
    now?.classList.add("here");
    const page = box.current?.parentElement;
    if (now && page) page.scrollTop += now.getBoundingClientRect().top - page.getBoundingClientRect().top - 60;
  }, [mode, at]);
  const found = useMemo(() => (mode === "quick" ? extract(doc) : null), [doc, mode]);
  if (mode === "original") return <pre className="reader-sample">{text}</pre>;
  return (
    <div
      className="reader-preview reader-sample"
      data-mode={mode}
      data-colors={s.colors}
      style={styleOf(s)}
      tabIndex={0}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (mode !== "focus" || !by) return;
        e.preventDefault();
        setAt(Math.max(0, Math.min(doc.blocks.length - 1, at + by)));
      }}
      onClick={(e) => {
        const block = (e.target as HTMLElement).closest<HTMLElement>("[data-n]")?.dataset.n;
        if (block) setAt(Number(block));
      }}
    >
      {found ? (
        <>
          <p>{found.main?.text}</p>
          {found.groups.map((one) => (
            <div key={one.id} className={`reader-group ${one.id}`}>
              <h3>{groupName(one.id)}</h3>
              {one.all.map((taken) => (
                <p key={taken.text}>{taken.text}</p>
              ))}
            </div>
          ))}
        </>
      ) : (
        <div ref={box} className="markdown reader-text" />
      )}
    </div>
  );
}

function Results({ past }: { past: Trial[] }) {
  const mean = (all: number[]) => (all.length === 0 ? null : all.reduce((sum, one) => sum + one, 0) / all.length);
  const seconds = (ms: number | null) => (ms === null ? "–" : `${number(ms / 1000, 1)} s`);
  const rows = MODES.map((mode) => {
    const all = past.filter((one) => one.mode === mode);
    const of = (i: number) => seconds(mean(all.map((one) => one.took[i])));
    return [wishName(mode), String(all.length), of(0), of(1), of(2), all.length ? `${number((mean(all.map((one) => one.right)) ?? 0) / 0.03)} %` : "–", all.length ? number(mean(all.map((one) => one.effort)) ?? 0, 1) : "–", all.length ? `${number(mean(all.map((one) => one.painted)) ?? 0, 1)} ms` : "–"];
  });
  const heads = [t("Modo", "Way"), t("Veces", "Times"), t("Conclusión", "Conclusion"), t("Fallo", "Failure"), t("Pendiente", "Pending"), t("Aciertos", "Right"), t("Esfuerzo", "Effort"), t("Pintar", "Painting")];
  return (
    <section className="reader-trial" aria-label={t("Resultados de la prueba", "Results of the test")}>
      <table>
        <thead>
          <tr>{heads.map((one) => <th key={one}>{one}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]}>{row.map((cell, i) => <td key={heads[i]}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <p>
        <small>{t("Medias de lo hecho en este equipo. Con pocas repeticiones es solo una impresión.", "Averages of what was done on this computer. With few repetitions it is only an impression.")}</small>
      </p>
      <p>
        <Button onClick={() => void navigator.clipboard.writeText(JSON.stringify(past, null, 2)).then(() => copied())}>{t("Copiar los datos", "Copy the data")}</Button> <Button onClick={() => useSettings.getState().set("readerTrials", [])}>{t("Borrarlos", "Delete them")}</Button>
      </p>
    </section>
  );
}
