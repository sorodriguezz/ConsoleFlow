import { useEffect, useRef } from "react";
import { t } from "../lib/i18n";
import { moves } from "../lib/motion";
import { Bursts, TYPING, type TypingEffect } from "../lib/bursts";
import { typingShades, useSettings } from "../state/settings";
import { fontFamily } from "../term/term";
import { Field } from "./bits";
import { Select } from "./Select";

const names = (): Record<TypingEffect, string> => ({
  none: t("Sin animación", "No animation"),
  fire: t("Fuego", "Fire"),
  sparks: t("Chispas", "Sparks"),
  stars: t("Estrellas", "Stars"),
  confetti: t("Confeti", "Confetti"),
  lightning: t("Rayos", "Lightning"),
  fireworks: t("Fuegos artificiales", "Fireworks"),
  matrix: "Matrix",
});

export function TypingField() {
  const { typeEffect, motion } = useSettings((s) => s.settings);
  const set = useSettings((s) => s.set);
  // Asked again when the setting changes: with less motion there is none.
  const still = motion === "less" || !moves();
  return (
    <>
      <Field label={t("Efecto en cada letra", "Effect on each letter")} note={still ? t("Con el movimiento reducido no se ve.", "It is not seen with reduced motion.") : t("Solo se dibuja encima: no cambia lo que escribes.", "It is only drawn over it: what you type does not change.")}>
        {(id) => <Select id={id} value={typeEffect} options={TYPING.map((value) => ({ value, label: names()[value] }))} onChange={(value) => set("typeEffect", value as TypingEffect)} />}
      </Field>
      {typeEffect !== "none" && !still && <Sample key={typeEffect} />}
    </>
  );
}

/** Written again and again, as it will be seen. */
function Sample() {
  const box = useRef<HTMLDivElement>(null);
  const text = t("así se ve al escribir", "this is how typing looks");
  useEffect(() => {
    const over = box.current!;
    const line = over.querySelector<HTMLElement>("b")!;
    const effect = new Bursts(over);
    let at = 0;
    const timer = setInterval(() => {
      if (document.hidden) return;
      // It rests a while once it is written.
      if (at > text.length + 12) at = 0;
      const letter = text[at++];
      line.textContent = text.slice(0, at);
      if (!letter?.trim()) return;
      const { typeEffect, typeLevel } = useSettings.getState().settings;
      const range = document.createRange();
      range.setStart(line.firstChild!, at - 1);
      range.setEnd(line.firstChild!, at);
      const [spot, around] = [range.getBoundingClientRect(), over.getBoundingClientRect()];
      effect.burst(typeEffect, { x: spot.left - around.left, y: spot.top - around.top, width: spot.width, height: spot.height }, typeLevel / 100, typingShades());
    }, 105);
    return () => {
      clearInterval(timer);
      effect.stop();
    };
  }, [text]);
  return (
    <div ref={box} className="typing-sample" aria-hidden="true" style={{ fontFamily: fontFamily() }}>
      <span>
        <i>❯</i> <b />
      </span>
    </div>
  );
}
