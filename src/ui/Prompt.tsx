import { Box, Clock, Cog, Folder, GitBranch, Hourglass, type LucideIcon, Plus, User, X } from "lucide-react";
import { type PointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { t } from "../lib/i18n";
import { moves, useGlide } from "../lib/motion";
import { COLORED, drawPrompt, PIECES, PROMPT, type PromptChoice, type PromptPiece, type PromptScheme, type PromptStyle, promptColors, type Sample, SCHEMES, SIGNS, type Stretch, STRIPS, STYLES } from "../lib/prompt";
import { accentIn, themeOf, useSettings } from "../state/settings";
import { fontFamily } from "../term/term";
import { Button, Field, Group, Segmented, Switch } from "./bits";
import { Select } from "./Select";

const styleNames = (): Record<PromptStyle, string> => ({
  ribbon: t("Cinta", "Ribbon"),
  round: t("De una pieza", "One piece"),
  fade: t("Difuminado", "Faded"),
  pills: t("Cápsulas", "Pills"),
  slant: t("Diagonal", "Slanted"),
  pixel: t("Píxel", "Pixel"),
  badge: t("Etiquetas", "Badges"),
  underline: t("Subrayado", "Underlined"),
  plain: t("Sencillo", "Plain"),
  dots: t("Circuito", "Circuit"),
  brackets: t("Corchetes", "Brackets"),
  words: t("Con palabras", "In words"),
});
const schemeNames = (): Record<PromptScheme, string> => ({
  accent: t("Acento", "Accent"),
  tones: t("Tonos", "Tones"),
  vivid: t("Vivo", "Vivid"),
  soft: t("Suave", "Soft"),
  gray: t("Gris", "Grey"),
  neon: t("Neón", "Neon"),
  sunset: t("Atardecer", "Sunset"),
  ocean: t("Océano", "Ocean"),
  forest: t("Bosque", "Forest"),
  candy: t("Caramelo", "Candy"),
  ember: t("Brasa", "Ember"),
  ice: t("Hielo", "Ice"),
  berry: t("Moras", "Berries"),
  retro: "Retro",
  pastel: "Pastel",
  own: t("Los tuyos", "Yours"),
});
const pieceNames = (): Record<PromptPiece, string> => ({
  who: t("Usuario y equipo", "User and machine"),
  dir: t("Carpeta", "Folder"),
  git: t("Rama y cambios", "Branch and changes"),
  env: t("Entorno de Python", "Python environment"),
  jobs: t("En segundo plano", "In the background"),
  took: t("Lo que tardó", "How long it took"),
  code: t("Código de error", "Error code"),
  clock: t("Hora", "Time"),
});
const ICONS: Record<PromptPiece, LucideIcon> = { who: User, dir: Folder, git: GitBranch, env: Box, jobs: Cog, took: Hourglass, code: X, clock: Clock };

const dirs = () => ({ name: t("tienda", "shop"), short: t("…/web/tienda", "…/web/shop"), full: t("~/Proyectos/web/tienda", "~/Projects/web/shop") });
const fine = (path: PromptChoice["path"]): Sample => ({ values: { who: "ana@portatil", dir: dirs()[path], git: "main", env: "venv", clock: "10:24" } });
const after = (path: PromptChoice["path"]): Sample => ({ values: { ...fine(path).values, jobs: "1", took: "12 s", code: "1" }, changed: 3, far: " ↑1" });
const width = (line: Stretch[]) => line.reduce((sum, one) => sum + (one.shape ? (one.shape.startsWith("fade") ? 3 : one.shape.startsWith("guide") ? 2 : 1) : one.text.length), 0);

function Line({ of, children }: { of: Stretch[]; children?: React.ReactNode }) {
  return (
    <span>
      {of.map((one, at) => (
        // biome-ignore lint: they have no other name than their place
        <i key={at} className={one.shape} style={{ color: one.color, background: one.ground, fontWeight: one.bold ? 700 : 400, textDecoration: one.under ? "underline" : undefined }}>
          {one.text}
        </i>
      ))}
      {children}
    </span>
  );
}

export function PromptPart() {
  const store = useSettings();
  const { prompt, highContrast } = store.settings;
  const change = (part: Partial<PromptChoice>) => store.set("prompt", { ...prompt, ...part });
  const theme = themeOf(store);
  const colors = (choice: PromptChoice) => promptColors(theme, accentIn(store), highContrast, choice);
  const face = { background: theme.ui.bg, color: theme.ui.text, fontFamily: fontFamily() };

  const [first, second] = [fine, after].map((sample) => drawPrompt(prompt, colors(prompt), sample(prompt.path)));
  const columns = Math.max(48, width(first[0]) + (first.length > 1 ? 0 : 10), width(second[0]) + 2);
  const off = prompt.when === "never";
  const names = styleNames();
  const untouched = String(prompt.own) === String(PROMPT.own);
  const small = (style: PromptStyle): PromptChoice => ({ ...prompt, style, twoLines: false, pieces: ["dir", "git"], count: false });
  const same = (Object.keys(PROMPT) as (keyof PromptChoice)[]).every((key) => key === "when" || (key === "own" && prompt.scheme !== "own") || String(prompt[key]) === String(PROMPT[key]));

  return (
    <>
      <div className="prompt-shown" data-off={off || undefined}>
        <div role="img" aria-label={t("Así se ve", "What it looks like")} style={{ ...face, fontSize: `min(13px, calc((100cqw - 36px) / ${(columns * 0.602).toFixed(1)}))` }}>
          {first.map((line, at) => (
            // biome-ignore lint: the same
            <Line key={at} of={line}>
              {at === first.length - 1 && "pnpm test"}
            </Line>
          ))}
          <span style={{ color: colors(prompt).dim }}>{t("1 prueba falló", "1 test failed")}</span>
          {prompt.gap && <span> </span>}
          {second.map((line, at) => (
            // biome-ignore lint: the same
            <Line key={at} of={line}>
              {at === second.length - 1 && <b />}
            </Line>
          ))}
        </div>
      </div>

      <Group>
      <Field label={t("Usar el de ConsoleFlow", "Use ConsoleFlow's")} note={t("No cambia ningún archivo tuyo. Las terminales abiertas lo toman en su próxima línea.", "It changes none of your files. The terminals that are open take it on their next line.")}>
        {(id) => (
          <Select
            id={id}
            value={prompt.when}
            options={[
              { value: "stock", label: t("Si no tienes uno propio", "If you have none of your own") },
              { value: "always", label: t("Siempre", "Always") },
              { value: "never", label: t("Nunca", "Never") },
            ]}
            onChange={(when) => change({ when })}
          />
        )}
      </Field>
      </Group>

      <h3>{t("Estilo", "Style")}</h3>
      <Segmented
        className="gallery"
        columns={3}
        label={t("Estilo", "Style")}
        value={prompt.style}
        options={STYLES.map((style) => ({
          value: style,
          text: names[style],
          body: (
            <>
              <span className="mini" style={face}>
                <Line of={drawPrompt(small(style), colors(small(style)), { values: { dir: dirs().name, git: "main" }, changed: 1 })[0]} />
              </span>
              {names[style]}
            </>
          ),
        }))}
        onChange={(style) => change({ style })}
      />

      <h3>{t("Colores", "Colours")}</h3>
      <Segmented
        className="gallery schemes"
        columns={4}
        label={t("Colores", "Colours")}
        value={prompt.scheme}
        options={SCHEMES.map((scheme) => {
          const { pieces } = promptColors(theme, accentIn(store), highContrast, { style: "ribbon", scheme, own: prompt.own });
          return {
            value: scheme,
            text: schemeNames()[scheme],
            body: (
              <>
                <span className="swatch">
                  {(["dir", "git", "env", "jobs", "code"] as const).map((piece) => (
                    <i key={piece} style={{ background: pieces[piece].ground }} />
                  ))}
                </span>
                {schemeNames()[scheme]}
              </>
            ),
          };
        })}
        // Yours begin as the ones that were on: a set is changed, and not made from nothing.
        onChange={(scheme) => change(scheme === "own" && untouched ? { scheme, own: COLORED.map((piece) => colors(prompt).pieces[piece].ground) } : { scheme })}
      />
      {prompt.scheme === "own" && (
        <div className="own-colors" role="group" aria-label={t("Tus colores", "Your colours")}>
          {COLORED.map((piece, at) => (
            <label key={piece}>
              <span style={{ background: prompt.own[at] }}>
                <input type="color" value={prompt.own[at]} aria-label={pieceNames()[piece]} onChange={(e) => change({ own: prompt.own.map((one, i) => (i === at ? e.target.value : one)) })} />
              </span>
              {pieceNames()[piece]}
            </label>
          ))}
        </div>
      )}

      <h3>{t("Qué muestra", "What it shows")}</h3>
      <Pieces shown={prompt.pieces} onChange={(pieces) => change({ pieces })} />

      <Group title={t("Detalles", "Details")}>
      <Field label={t("Carpeta", "Folder")}>
        {() => (
          <Segmented
            label={t("Carpeta", "Folder")}
            value={prompt.path}
            options={[
              { value: "name", text: t("Nombre", "Name") },
              { value: "short", text: t("Corta", "Short") },
              { value: "full", text: t("Completa", "Full") },
            ]}
            onChange={(path) => change({ path })}
          />
        )}
      </Field>
      <Field label={t("Dónde escribes", "Where you type")}>
        {() => (
          <Segmented
            label={t("Dónde escribes", "Where you type")}
            value={!prompt.twoLines ? "beside" : prompt.frame ? "frame" : "below"}
            options={[
              { value: "beside", text: t("Al lado", "Beside it") },
              { value: "below", text: t("Debajo", "Below") },
              { value: "frame", text: t("Debajo, con guía", "Below, with a guide") },
            ]}
            onChange={(where) => change({ twoLines: where !== "beside", frame: where === "frame" })}
          />
        )}
      </Field>
      <Field label={t("Símbolo", "Symbol")} note={!prompt.twoLines && STRIPS.includes(prompt.style) ? t("En este estilo se ve al escribir debajo.", "In this style it shows when you type below.") : undefined}>
        {() => <Segmented className="segmented signs" label={t("Símbolo", "Symbol")} value={prompt.sign} options={(Object.keys(SIGNS) as (keyof typeof SIGNS)[]).map((sign) => ({ value: sign, text: SIGNS[sign] }))} onChange={(sign) => change({ sign })} />}
      </Field>
      <Switch label={t("Iconos", "Icons")} checked={prompt.icons} onChange={(icons) => change({ icons })} />
      <Switch label={t("Contar los cambios de Git", "Count the changes in Git")} note={t("Cuántos archivos cambiaron y cuántos commits faltan por subir ↑ o por traer ↓.", "How many files changed, and how many commits are left to push ↑ or to pull ↓.")} checked={prompt.count} onChange={(count) => change({ count })} />
      <Switch label={t("Una línea en blanco entre comandos", "An empty line between commands")} checked={prompt.gap} onChange={(gap) => change({ gap })} />
      </Group>
      <Button disabled={same} onClick={() => change({ ...PROMPT, when: prompt.when })}>
        {t("Volver al original", "Back to the original")}
      </Button>
    </>
  );
}

/** What is shown, in its order, and then the rest. Dragged, or moved with the arrows; a click takes it out or puts it in. */
type Taken = { piece: PromptPiece; order: PromptPiece[]; left: number; top: number; width: number; landing?: boolean };
/** Farther than this from the box, it goes back to where it was. */
const REACH = 56;
const LANDS = 170;

function Pieces({ shown, onChange }: { shown: PromptPiece[]; onChange: (pieces: PromptPiece[]) => void }) {
  const names = pieceNames();
  const box = useRef<HTMLDivElement>(null);
  const flying = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Taken | null>(null);
  const keep = useRef<PromptPiece | null>(null);
  const dragged = useRef(false);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const order = held?.order ?? shown;
  useGlide(box, "[data-piece]", `${order.join()}|`, { opacity: 0, transform: "scale(.9)" });
  // On changing places the button loses the keyboard.
  useEffect(() => {
    if (keep.current) box.current?.querySelector<HTMLElement>(`[data-piece="${keep.current}"]`)?.focus();
    keep.current = null;
  });
  // Once it is let go, it travels to the gap that was waiting for it.
  useLayoutEffect(() => {
    if (!held?.landing) return;
    const [one, whole] = [flying.current, box.current];
    const gap = whole?.querySelector<HTMLElement>("[data-held]");
    if (one && whole && gap && moves()) {
      const around = whole.getBoundingClientRect();
      const there = `translate(${around.left + gap.offsetLeft - held.left}px, ${around.top + gap.offsetTop - held.top}px)`;
      one.animate([{}, { transform: there, scale: "1", boxShadow: "none" }], { duration: LANDS, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "forwards" });
    }
    const done = setTimeout(() => setHeld(null), moves() ? LANDS : 0);
    return () => clearTimeout(done);
  }, [held]);

  const move = (list: PromptPiece[], piece: PromptPiece, to: number) => {
    const rest = list.filter((one) => one !== piece);
    return [...rest.slice(0, to), piece, ...rest.slice(to)];
  };
  /** The order it would leave if it were let go with its middle there. */
  const orderAt = (piece: PromptPiece, now: PromptPiece[], x: number, y: number) => {
    const [whole, zone] = [box.current, box.current?.firstElementChild as HTMLElement | null];
    if (!whole || !zone) return now;
    const around = whole.getBoundingClientRect();
    if (x < around.left - REACH || x > around.right + REACH || y < around.top - REACH || y > around.bottom + REACH) return shown;
    // By their place in the page and not by where they are seen: they may still be on their way.
    const [left, top] = [x - around.left, y - around.top];
    if (top > zone.offsetTop + zone.offsetHeight + 5) return now.filter((one) => one !== piece);
    const rest = now.filter((one) => one !== piece);
    const row = Math.min(Math.max(top, zone.offsetTop + 1), zone.offsetTop + zone.offsetHeight - 1);
    const before = rest.filter((other) => {
      const one = whole.querySelector<HTMLElement>(`[data-piece="${other}"]`);
      if (!one || one.offsetTop - 3 > row) return false;
      return one.offsetTop + one.offsetHeight + 3 <= row || left > one.offsetLeft + one.offsetWidth / 2;
    });
    return move(now, piece, before.length);
  };

  const grab = (piece: PromptPiece) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    letGo.current?.();
    dragged.current = false;
    const from = { x: e.clientX, y: e.clientY };
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    const start = shown;
    let now = start;
    let over = false;
    const go = (e: globalThis.PointerEvent) => {
      const [x, y] = [e.clientX - from.x, e.clientY - from.y];
      if (over || (!dragged.current && Math.hypot(x, y) < 5)) return;
      const next = orderAt(piece, now, left + width / 2 + x, top + height / 2 + y);
      if (!dragged.current || String(next) !== String(now)) {
        // Drawn before it is moved: the first time there is nothing to move yet.
        flushSync(() => setHeld({ piece, order: next, left, top, width }));
        now = next;
      }
      dragged.current = true;
      document.documentElement.dataset.dragging = "piece";
      // Not as a `transform`: what makes it a little bigger would make the way longer too, and it would leave the pointer.
      if (flying.current) flying.current.style.translate = `${x}px ${y}px`;
    };
    const land = (order: PromptPiece[]) => {
      over = true;
      delete document.documentElement.dataset.dragging;
      if (dragged.current) setHeld({ piece, order, left, top, width, landing: true });
    };
    const stop = () => {
      window.removeEventListener("pointermove", go);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      delete document.documentElement.dataset.dragging;
      letGo.current = null;
      // Its click, if there is one, comes with the release.
      setTimeout(() => (dragged.current = false));
    };
    const drop = () => {
      if (!over) {
        land(now);
        if (dragged.current && String(now) !== String(start)) onChange(now);
      }
      stop();
    };
    const cancel = () => {
      if (!over) land(start);
      stop();
    };
    // The button is still down: what is under it when it goes up is not pressed.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !dragged.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (!over) land(start);
    };
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    letGo.current = stop;
  };
  const toggle = (piece: PromptPiece) => {
    if (dragged.current) return;
    keep.current = piece;
    onChange(shown.includes(piece) ? shown.filter((one) => one !== piece) : [...shown, piece]);
  };

  const chip = (piece: PromptPiece, on: boolean) => {
    const Icon = ICONS[piece];
    return (
      <button
        key={piece}
        type="button"
        data-piece={piece}
        data-held={held?.piece === piece || undefined}
        aria-pressed={on}
        onPointerDown={grab(piece)}
        onClick={() => toggle(piece)}
        onKeyDown={(e) => {
          const to = shown.indexOf(piece) + ({ ArrowRight: 1, ArrowLeft: -1 }[e.key] ?? 0);
          if (!on || !e.key.startsWith("Arrow")) return;
          e.preventDefault();
          if (to === shown.indexOf(piece) || to < 0 || to >= shown.length) return;
          keep.current = piece;
          onChange(move(shown, piece, to));
        }}
      >
        <Icon size={13} />
        {names[piece]}
        {on ? <X size={12} className="out" /> : <Plus size={12} className="out" />}
      </button>
    );
  };
  return (
    <div className="pieces" ref={box} role="group" aria-label={t("Qué muestra", "What it shows")}>
      <div>
        {order.map((piece) => chip(piece, true))}
        {!order.length && <small>{t("Nada más que el símbolo.", "Nothing but the symbol.")}</small>}
      </div>
      {(held || order.length < PIECES.length) && (
        <div>
          {PIECES.filter((piece) => !order.includes(piece)).map((piece) => chip(piece, false))}
          {order.length === PIECES.length && <small>{t("Suéltalo aquí para quitarlo.", "Drop it here to remove it.")}</small>}
        </div>
      )}
      <small>{t("Arrástralos para ordenarlos, ponerlos o quitarlos. Un clic también los pone o los quita.", "Drag them to sort, add or remove them. A click adds or removes them too.")}</small>
      {held && createPortal(<Flying of={held} on={order.includes(held.piece)} name={names[held.piece]} box={flying} />, document.body)}
    </div>
  );
}

/** The one in the hand. It is over the page, for the box not to cut it. */
function Flying({ of, on, name, box }: { of: Taken; on: boolean; name: string; box: RefObject<HTMLDivElement | null> }) {
  const Icon = ICONS[of.piece];
  return (
    <div ref={box} className="piece-held" data-on={on || undefined} aria-hidden="true" style={{ left: of.left, top: of.top, width: of.width }}>
      <Icon size={13} />
      {name}
      {on ? <X size={12} className="out" /> : <Plus size={12} className="out" />}
    </div>
  );
}
