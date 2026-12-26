import { Box, Clock, Cog, Folder, GitBranch, Hourglass, type LucideIcon, Plus, User, X } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { drawPrompt, PIECES, PROMPT, type PromptChoice, type PromptPiece, type PromptScheme, type PromptStyle, promptColors, type Sample, SCHEMES, SIGNS, type Stretch, STYLES } from "../lib/prompt";
import { accentIn, themeOf, useSettings } from "../state/settings";
import { fontFamily } from "../term/term";
import { Button, Field, Group, Segmented, Switch } from "./bits";
import { Select } from "./Select";

const styleNames = (): Record<PromptStyle, string> => ({
  ribbon: t("Cinta", "Ribbon"),
  round: t("Redondo", "Round"),
  slant: t("Diagonal", "Slanted"),
  fade: t("Difuminado", "Faded"),
  pills: t("Cápsulas", "Pills"),
  plain: t("Sencillo", "Plain"),
  dots: t("Con puntos", "Dotted"),
  brackets: t("Corchetes", "Brackets"),
  words: t("Con palabras", "In words"),
});
const schemeNames = (): Record<PromptScheme, string> => ({ accent: t("Acento", "Accent"), vivid: t("Vivo", "Vivid"), soft: t("Suave", "Soft"), gray: t("Gris", "Grey") });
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

const DIRS = { name: "tienda", short: "…/web/tienda", full: "~/Proyectos/web/tienda" };
const fine = (path: PromptChoice["path"]): Sample => ({ values: { who: "ana@portatil", dir: DIRS[path], git: "main", env: "venv", clock: "10:24" } });
const after = (path: PromptChoice["path"]): Sample => ({ values: { ...fine(path).values, jobs: "1", took: "12 s", code: "1" }, changed: 3, far: " ↑1" });
const width = (line: Stretch[]) => line.reduce((sum, one) => sum + (one.shape ? (one.shape.startsWith("fade") ? 3 : one.shape.startsWith("guide") ? 2 : 1) : one.text.length), 0);

function Line({ of, children }: { of: Stretch[]; children?: React.ReactNode }) {
  return (
    <span>
      {of.map((one, at) => (
        // biome-ignore lint: they have no other name than their place
        <i key={at} className={one.shape} style={{ color: one.color, background: one.ground, fontWeight: one.bold ? 700 : 400 }}>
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
  const small = (style: PromptStyle): PromptChoice => ({ ...prompt, style, twoLines: false, pieces: ["dir", "git"], count: false });
  const same = (Object.keys(PROMPT) as (keyof PromptChoice)[]).every((key) => key === "when" || String(prompt[key]) === String(PROMPT[key]));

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
                <Line of={drawPrompt(small(style), colors(small(style)), { values: { dir: "tienda", git: "main" }, changed: 1 })[0]} />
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
          const { pieces } = promptColors(theme, accentIn(store), highContrast, { style: "ribbon", scheme });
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
        onChange={(scheme) => change({ scheme })}
      />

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
      <Field label={t("Símbolo", "Symbol")} note={!prompt.twoLines && ["ribbon", "round", "slant", "fade"].includes(prompt.style) ? t("En este estilo se ve al escribir debajo.", "In this style it shows when you type below.") : undefined}>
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
function Pieces({ shown, onChange }: { shown: PromptPiece[]; onChange: (pieces: PromptPiece[]) => void }) {
  const names = pieceNames();
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ piece: PromptPiece; order: PromptPiece[] } | null>(null);
  const keep = useRef<PromptPiece | null>(null);
  const dragged = useRef(false);
  // On changing places the button loses the keyboard.
  useEffect(() => {
    if (keep.current) box.current?.querySelector<HTMLElement>(`[data-piece="${keep.current}"]`)?.focus();
    keep.current = null;
  });
  const order = held?.order ?? shown;
  const move = (list: PromptPiece[], piece: PromptPiece, to: number) => {
    const rest = list.filter((one) => one !== piece);
    return [...rest.slice(0, to), piece, ...rest.slice(to)];
  };

  const grab = (piece: PromptPiece) => (e: PointerEvent<HTMLButtonElement>) => {
    dragged.current = false;
    if (e.button !== 0 || !e.isPrimary) return;
    const from = { x: e.clientX, y: e.clientY };
    let now = shown;
    const go = (e: globalThis.PointerEvent) => {
      if (!dragged.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
      dragged.current = true;
      const at = now.indexOf(piece);
      for (const [to, other] of now.entries()) {
        const place = box.current?.querySelector(`[data-piece="${other}"]`)?.getBoundingClientRect();
        if (!place || other === piece || e.clientX < place.left || e.clientX > place.right || e.clientY < place.top || e.clientY > place.bottom) continue;
        // Past its middle: with one wider than the other they would change places again and again.
        const middle = place.left + place.width / 2;
        if (to > at ? e.clientX > middle : e.clientX < middle) now = move(now, piece, to);
        break;
      }
      setHeld({ piece, order: now });
    };
    const drop = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", go);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
      setHeld(null);
      if (e.type === "pointerup" && now !== shown) onChange(now);
    };
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
  };
  const toggle = (piece: PromptPiece) => {
    if (dragged.current) return void (dragged.current = false);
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
        onPointerDown={on ? grab(piece) : undefined}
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
      {order.length < PIECES.length && <div>{PIECES.filter((piece) => !order.includes(piece)).map((piece) => chip(piece, false))}</div>}
      <small>{t("Arrástralos para ordenarlos; un clic los quita o los pone.", "Drag them to sort them; a click removes them or adds them.")}</small>
    </div>
  );
}
