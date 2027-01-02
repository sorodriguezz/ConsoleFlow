import { useState } from "react";
import { faceOf, fontsHere, hasFont, OURS, oursFace, readyFont, scaleOf } from "../lib/fonts";
import { t } from "../lib/i18n";
import { useSettings } from "../state/settings";
import { Field } from "./bits";
import { Select } from "./Select";

const OTHER = "\0";
/** The letter of the terminals and of the editor, chosen by looking at it. */
export function FontField() {
  const { fontFamily, fontSize, lineHeight } = useSettings((s) => s.settings);
  const set = useSettings((s) => s.set);
  const [writing, setWriting] = useState(false);
  const [name, setName] = useState("");
  const here = fontsHere();
  const unknown = fontFamily && !OURS.includes(fontFamily) && !here.includes(fontFamily);
  const ours = t("incluida", "included");
  const yours = t("en este equipo", "on this computer");
  const face = (one: string) => (OURS.includes(one) ? oursFace(one) : faceOf(one).replace(/, $/, "")) || "var(--mono)";
  const missing = name.trim() !== "" && !hasFont(name.trim());
  const take = () => {
    if (!name.trim() || missing) return;
    set("fontFamily", name.trim());
    setWriting(false);
  };
  return (
    <>
      <Field label={t("Fuente", "Font")}>
        {(id) => (
          <Select
            id={id}
            value={writing ? OTHER : fontFamily}
            options={[
              { value: "", label: "JetBrains Mono", note: ours, face: "var(--mono)" },
              ...OURS.map((one) => ({ value: one, label: one, note: ours, face: face(one) })),
              ...here.map((one) => ({ value: one, label: one, note: yours, face: face(one) })),
              ...(unknown ? [{ value: fontFamily, label: fontFamily, note: hasFont(fontFamily) ? yours : t("no está", "missing"), face: face(fontFamily) }] : []),
              { value: OTHER, label: t("Otra…", "Another…") },
            ]}
            onChange={(one) => {
              setWriting(one === OTHER);
              if (one === OTHER) return setName("");
              // Before it is asked for: the terminals draw it from the first moment.
              void readyFont(one).then(() => set("fontFamily", one));
            }}
          />
        )}
      </Field>
      {writing && (
        <Field label={t("Nombre de la fuente", "Name of the font")} note={missing ? <em className="problem">{t("No está en este equipo.", "It is not on this computer.")}</em> : t("Una de ancho fijo que tengas instalada.", "One of fixed width that you have installed.")}>
          {(id) => <input id={id} autoFocus spellCheck={false} aria-invalid={missing} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && take()} onBlur={take} />}
        </Field>
      )}
      <pre className="font-shown" aria-hidden="true" style={{ fontFamily: `${face(fontFamily)}, var(--mono)`, fontSize: fontSize * scaleOf(fontFamily), lineHeight }}>{"const total = (a, b) => a !== b;\n0O 1lI {} [] () -> ñ á ─┐"}</pre>
    </>
  );
}
