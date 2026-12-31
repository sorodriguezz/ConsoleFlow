import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { DEFAULTS, useSettings } from "../state/settings";
import { noteReader, useWorkspace } from "../state/workspace";
import { Button, Field, Group, Item, Segmented, Stepper, Switch } from "../ui/bits";
import { Select } from "../ui/Select";
import { read } from "./document";
import { READER, type ReaderSettings, styleOf, WISHES, wishName } from "./looks";
import { marksOf, type Meaning } from "./meaning";
import { paint } from "./paint";
import { says } from "./says";

const Trial = lazy(() => import("./Trial").then((all) => ({ default: all.Trial })));

/** Ajustes → Terminal → Reader Mode. */
export function ReaderPart() {
  const s = useSettings((all) => all.settings.reader);
  const put = (some: Partial<ReaderSettings>) => useSettings.getState().set("reader", { ...useSettings.getState().settings.reader, ...some });
  const own = useWorkspace((all) => Object.values(all.panes).filter((pane) => pane.reader).length);
  const [trying, setTrying] = useState(false);
  const same = (Object.keys(READER) as (keyof ReaderSettings)[]).every((key) => key === "on" || s[key] === DEFAULTS.reader[key]);
  const units: Record<ReaderSettings["autoBy"], [string, number, number, number]> = {
    words: [t("palabras", "words"), 20, 5000, 50],
    lines: [t("líneas", "lines"), 5, 1000, 5],
    sections: [t("secciones", "sections"), 1, 40, 1],
    minutes: [t("minutos", "minutes"), 1, 60, 1],
  };
  const [unit, min, max, by] = units[s.autoBy];
  return (
    <>
      <Group
        title="Reader Mode"
        note={t("Al terminar un agente, su respuesta final se puede leer con letra de texto, títulos y tablas. La terminal no cambia, el agente no se entera y no se llama a ninguna IA.", "When an agent ends, its final answer can be read with text letters, headings and tables. The terminal does not change, the agent does not know and no AI is called.")}
      >
        <Switch label={t("Usar Reader Mode", "Use Reader Mode")} note={t("Con Claude Code, Codex y Antigravity. En las demás terminales, selecciona el texto y elige «Leer la selección».", "With Claude Code, Codex and Antigravity. In the other terminals, select the text and choose “Read the selection”.")} checked={s.on} onChange={(on) => put({ on })} />
        {s.on && (
          <>
            <Field label={t("Mostrar las respuestas en", "Show the answers in")} note={s.mode === "original" ? t("Con «Original» nada cambia solo: pulsa «Leer» arriba de la terminal. Elige otro para que se abra al terminar.", "With “Original” nothing changes by itself: press “Read” at the top of the terminal. Choose another one to open it when it ends.") : undefined}>{(id) => <Select id={id} value={s.mode} options={WISHES.map((value) => ({ value, label: wishName(value) }))} onChange={(mode) => put({ mode })} />}</Field>
            <Switch label={t("Cada sesión puede tener su modo", "Each session may have its own way")} note={t("Se elige en el menú «⋯» de la respuesta, o con el botón derecho en «Leer».", "It is chosen in the “⋯” menu of the answer, or by right-clicking “Read”.")} checked={s.own} onChange={(on) => put({ own: on })} />
            {s.own && own > 0 && (
              <Item label={t(`Sesiones con su propio modo: ${own}`, `Sessions with their own way: ${own}`)}>
                <Button onClick={() => Object.keys(useWorkspace.getState().panes).forEach((id) => noteReader(id, undefined))}>{t("Usar este en todas", "Use this one in all")}</Button>
              </Item>
            )}
            <Field label={t("Automático: qué es una respuesta larga", "Automatic: what a long answer is")} note={t("Las más cortas se quedan como en la terminal.", "Shorter ones stay as in the terminal.")}>
              {(id) => <Select id={id} value={s.autoBy} options={(Object.keys(units) as ReaderSettings["autoBy"][]).map((value) => ({ value, label: t(`Por ${units[value][0]}`, `By ${units[value][0]}`) }))} onChange={(autoBy) => put({ autoBy, autoFrom: { words: 250, lines: 30, sections: 3, minutes: 2 }[autoBy] })} />}
            </Field>
            <Stepper label={t("Desde", "From")} value={s.autoFrom} min={min} max={max} step={by} unit={unit} onChange={(autoFrom) => put({ autoFrom })} />
          </>
        )}
      </Group>
      {s.on && (
        <>
          <Preview s={s} />
          <Group title={t("Letra de lectura", "Reading letters")}>
            <Field label={t("Familia", "Family")}>
              {() => (
                <Segmented
                  label={t("Familia de la letra de lectura", "Family of the reading letters")}
                  value={s.font}
                  options={[
                    { value: "system", text: t("Sin remates", "Sans serif") },
                    { value: "serif", text: t("Con remates", "Serif") },
                    { value: "mono", text: t("De terminal", "Monospaced") },
                  ]}
                  onChange={(font) => put({ font })}
                />
              )}
            </Field>
            <Stepper label={t("Tamaño", "Size")} value={s.size} min={11} max={28} unit="px" onChange={(size) => put({ size })} />
            <Stepper label={t("Ancho máximo", "Maximum width")} value={s.width} min={40} max={160} step={4} unit={t("letras", "letters")} onChange={(width) => put({ width })} />
            <Stepper label={t("Interlineado", "Line spacing")} value={s.line} min={1.2} max={2.4} step={0.05} unit="×" onChange={(line) => put({ line })} />
            <Stepper label={t("Espacio entre párrafos", "Space between paragraphs")} value={s.gap} min={0.2} max={2.5} step={0.1} unit="×" onChange={(gap) => put({ gap })} />
          </Group>
          <Group title={t("Ayudas de lectura", "Reading aids")}>
            <Switch label={t("Señalar lo importante", "Point out what matters")} note={t("Fallos, avisos, pendientes y decisiones llevan una etiqueta al lado. Las palabras no cambian.", "Failures, warnings, pending things and decisions have a label beside them. The words do not change.")} checked={s.marks} onChange={(marks) => put({ marks })} />
            <Field label={t("Colores", "Colours")}>
              {() => (
                <Segmented
                  label={t("Colores de lo importante", "Colours of what matters")}
                  value={s.colors}
                  options={[
                    { value: "theme", text: t("Del tema", "Of the theme") },
                    { value: "safe", text: t("Daltonismo", "Colour-blind") },
                    { value: "none", text: t("Sin color", "No colour") },
                  ]}
                  onChange={(colors) => put({ colors })}
                />
              )}
            </Field>
            <Switch label={t("Índice de secciones", "Index of sections")} note={t("Solo en las respuestas largas.", "Only in long answers.")} checked={s.index} onChange={(index) => put({ index })} />
            <Switch label={t("Plegar secciones", "Fold sections")} note={t("Nada se pliega solo.", "Nothing folds by itself.")} checked={s.fold} onChange={(fold) => put({ fold })} />
            <Stepper label={t("Guiada: cuánto se ve lo demás", "Guided: how much of the rest is seen")} value={Math.round(s.dim * 100)} min={10} max={100} step={5} unit="%" onChange={(dim) => put({ dim: dim / 100 })} />
            <Switch label={t("Guiada: regla de lectura", "Guided: reading ruler")} note={t("Una franja sigue la línea donde está el puntero.", "A band follows the line where the pointer is.")} checked={s.ruler} onChange={(ruler) => put({ ruler })} />
          </Group>
          <Group title={t("Comparar los modos", "Compare the ways")}>
            <Item label={t("Prueba de lectura", "Reading test")} note={t("Unas preguntas sobre respuestas de ejemplo, con tiempo. El resultado se queda en este equipo.", "A few questions about sample answers, timed. The result stays on this computer.")}>
              <Button onClick={() => setTrying(!trying)}>{trying ? t("Cerrar", "Close") : t("Empezar…", "Start…")}</Button>
            </Item>
          </Group>
          {trying && (
            <Suspense fallback={null}>
              <Trial s={s} />
            </Suspense>
          )}
          <Button disabled={same} onClick={() => put({ ...READER, on: true })}>
            {t("Volver a los valores de Reader Mode", "Back to the Reader Mode defaults")}
          </Button>
        </>
      )}
    </>
  );
}

const sample = () =>
  t(
    "## Resumen\n\nCorregí el cálculo de los totales en `src/cart/total.ts`. Las 48 pruebas pasan.\n\n## Pendiente\n\n- Queda pendiente migrar los pedidos antiguos.\n- ¿Quieres que borre la tabla `orders_old`?\n\nOjo: el borrado es irreversible.",
    "## Summary\n\nI fixed the calculation of the totals in `src/cart/total.ts`. All 48 tests pass.\n\n## Pending\n\n- Migrating the old orders is still pending.\n- Do you want me to delete the `orders_old` table?\n\nCareful: deleting is irreversible.",
  );
/** A short answer with what is chosen. Going over a block shows it as the guided one does. */
function Preview({ s }: { s: ReaderSettings }) {
  const box = useRef<HTMLDivElement>(null);
  const text = sample();
  useEffect(() => {
    const doc = read(text);
    const marks = s.marks ? marksOf(doc) : [];
    let from = 0;
    box.current?.replaceChildren(
      ...doc.parts.map((part, at) => {
        const piece = paint(part, from, doc.blocks, marks);
        from += doc.blocks.filter((one) => one.part === at).length;
        for (const one of piece.querySelectorAll<HTMLElement>("[data-is]")) one.dataset.says = says(one.dataset.is as Meaning);
        return piece;
      }),
    );
  }, [text, s.marks]);
  return (
    <div className="reader-preview" data-colors={s.colors} style={styleOf(s)} role="img" aria-label={t("Vista previa de la lectura", "Preview of the reading")}>
      <div ref={box} className="markdown reader-text" onClick={(e) => e.preventDefault()} />
    </div>
  );
}
