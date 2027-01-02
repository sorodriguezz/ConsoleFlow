import { Paperclip } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { t } from "../lib/i18n";
import { type ArrowLook, type DividerLook, type DropLook, type FlashLook, type FlashPlace, typingShades, type UnreadLook, useSettings } from "../state/settings";
import { showFlash, useFlash } from "../state/attention";
import { Arrows, DividerLine, Segmented } from "./bits";

/** What is over a terminal while something is held there. */
export function DropZone({ look, icon, children }: { look: DropLook; icon: ReactNode; children?: ReactNode }) {
  return (
    <span className="drop-zone" data-look={look}>
      {look === "orbit" && <Runner />}
      {look === "dashes" && (
        <svg className="drop-dashes" aria-hidden="true">
          <rect />
        </svg>
      )}
      {look === "ripple" && [0, 1, 2].map((one) => <b key={one} className="drop-ring" style={{ "--late": `${one * 0.8}s` } as React.CSSProperties} />)}
      <span className="drop-card">
        <i aria-hidden="true">{icon}</i>
        {children && <span>{children}</span>}
      </span>
    </span>
  );
}

/** A light that goes round the edge: a thin line, and what it throws inside. */
const Runner = () => (
  <>
    <b className="edge-run" />
    <b className="edge-run wide" />
  </>
);

/** Half from each corner of the bottom. Always the same ones: at random they would jump each time this is drawn. */
const PAPERS = Array.from({ length: 36 }, (_, i) => {
  const part = (seed: number) => { const far = Math.sin(i * 127.1 + seed * 311.7) * 43758.5; return far - Math.floor(far); };
  return { side: i % 2, x: 6 + part(0.618) * 40, y: 38 + part(0.381) * 48, spin: 300 + part(0.27) * 700, late: part(0.733) * 0.22, wide: 6 + part(0.45) * 5, shade: i };
});
function Papers() {
  const { accent, many } = typingShades();
  const shades = [accent, ...many];
  return PAPERS.map(({ side, x, y, spin, late, wide, shade }, i) => (
    <b key={i} className="flash-paper" style={{ [side ? "right" : "left"]: 0, background: shades[shade % shades.length], "--x": `${side ? -x : x}cqw`, "--y": `${-y}cqh`, "--spin": `${side ? -spin : spin}deg`, "--late": `${late}s`, "--wide": `${wide}px` } as React.CSSProperties} />
  ));
}

/** Where each one passes halfway, when, and how long its tail is. */
const METEORS = [[22, 26, 0, 26], [58, 14, 0.12, 17], [80, 34, 0.2, 30], [38, 58, 0.3, 20], [66, 64, 0.38, 27], [12, 70, 0.46, 16], [90, 72, 0.55, 19], [48, 36, 0.62, 23]];

/** The light, once, over what it is in. */
export function FlashLight({ look }: { look: FlashLook }) {
  return (
    <span className="flash" data-look={look} aria-hidden="true">
      {look === "comet" && <Runner />}
      {look === "meteors" && METEORS.map(([x, y, late, long], i) => <b key={i} className="flash-meteor" style={{ left: `${x}%`, top: `${y}%`, "--late": `${late}s`, "--long": `${long}cqmax` } as React.CSSProperties} />)}
      {look === "ripple" && [0, 1, 2].map((one) => <b key={one} className="flash-ring" style={{ "--late": `${one * 0.16}s` } as React.CSSProperties} />)}
      {look === "confetti" && <Papers />}
    </span>
  );
}

/** A light over one place, once, when an agent finishes. What it had before being there is not shown again. */
export function Flash({ where }: { where: string }) {
  const one = useFlash((s) => s[where]);
  const [before] = useState(one?.times ?? 0);
  return one && one.times > before && <FlashLight key={one.times} look={one.look} />;
}

const drops = (): [DropLook, string][] => [
  ["acrylic", t("Acrílico", "Acrylic")],
  ["orbit", t("Luz que recorre", "Running light")],
  ["ripple", t("Ondas", "Ripples")],
  ["scan", t("Escáner", "Scanner")],
  ["float", t("Tarjeta flotante", "Floating card")],
  ["dashes", t("Línea punteada", "Dashed line")],
  ["none", t("Sin animación", "No animation")],
];
const flashes = (): [FlashLook | "none", string][] => [
  ["edge", t("Borde", "Edge")],
  ["comet", t("Cometa", "Comet")],
  ["meteors", t("Estrellas fugaces", "Shooting stars")],
  ["tide", t("Marea", "Tide")],
  ["ripple", t("Onda", "Ripple")],
  ["confetti", t("Confeti", "Confetti")],
  ["none", t("Sin animación", "No animation")],
];

const unreads = (): [UnreadLook, string][] => [
  ["orbit", t("Luz que recorre", "Running light")],
  ["aurora", t("Aurora", "Aurora")],
  ["shine", t("Reflejo", "Shine")],
  ["breath", t("Latido", "Heartbeat")],
  ["bar", t("Barra de neón", "Neon bar")],
  ["none", t("Sin animación", "No animation")],
];
/** How what was not read is marked, for its row or its tab. Nothing when it is not. */
export function useUnread(unread: boolean) {
  const { unreadLook, unreadKeeps, unreadAccent } = useSettings((s) => s.settings);
  return unread ? { "data-unread": unreadLook, "data-keeps": unreadKeeps || undefined, "data-tint": unreadAccent ? "accent" : undefined } : {};
}
/** The light that goes on until it is read. It is a piece that the graphics card moves: painted again at each frame, it took a
 *  third of a core for as long as nobody came. */
export function UnreadLight({ unread }: { unread: boolean }) {
  const { unreadLook, unreadKeeps } = useSettings((s) => s.settings);
  if (!unread || !unreadKeeps || !["orbit", "aurora", "shine"].includes(unreadLook)) return null;
  return (
    <i className="unread-light" aria-hidden="true">
      <b />
    </i>
  );
}

/** A small window or terminal, still until it is pointed at: all of them moving at once could not be looked at. */
const tried = (text: string, what: ReactNode, kind: string) => (
  <Fragment>
    <span className={`look-try ${kind}`} aria-hidden="true">
      <span className="look-lines">
        <s />
        <s />
        <s />
        <s />
      </span>
      {what}
    </span>
    {text}
  </Fragment>
);

/** The one that is alone under the rest: it has nothing to show. */
const nothing = (text: string) => <span className="look-none">{text}</span>;

export function DropLooks() {
  const look = useSettings((s) => s.settings.dropLook);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Animación al adjuntar", "Animation when attaching")}
      value={look}
      options={drops().map(([value, text]) => ({ value, text, body: value === "none" ? nothing(text) : tried(text, <DropZone look={value} icon={<Paperclip size={15} />} />, "of-drop") }))}
      onChange={(value) => set("dropLook", value)}
    />
  );
}

const lines = (): [DividerLook, string][] => [
  ["light", t("Luz", "Light")],
  ["laser", t("Láser", "Laser")],
  ["flow", t("Corriente", "Current")],
  ["rainbow", t("Arcoíris", "Rainbow")],
  ["dots", t("Puntos", "Dots")],
  ["plain", t("Sin animación", "No animation")],
];
const arrows = (): [ArrowLook, string][] => [
  ["arrow", t("Flechas", "Arrows")],
  ["double", t("En fila", "In a row")],
  ["solid", t("Triángulos", "Triangles")],
  ["pill", t("Tirador", "Handle")],
  ["circles", t("Botones", "Buttons")],
  ["none", t("Sin flechas", "No arrows")],
];
/** Each one without the other, to see what it is that changes. */
const held = (line: DividerLook, arrow: ArrowLook) => (
  <span className="look-divider">
    <span className="divider to-row held" data-look={line}>
      <DividerLine press={{ at: "50%", n: 0, on: true }} />
    </span>
    <Arrows dir="row" way={0} look={arrow} />
  </span>
);
export function LineLooks() {
  const look = useSettings((s) => s.settings.dividerLook);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("La línea al cambiar el tamaño", "The line when resizing")}
      value={look}
      options={lines().map(([value, text]) => ({ value, text, body: tried(text, held(value, "none"), "of-divider") }))}
      onChange={(value) => set("dividerLook", value)}
    />
  );
}
export function ArrowLooks() {
  const look = useSettings((s) => s.settings.arrowLook);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Las flechas al cambiar el tamaño", "The arrows when resizing")}
      value={look}
      options={arrows().map(([value, text]) => ({ value, text, body: tried(text, held("plain", value), "of-divider of-arrows") }))}
      onChange={(value) => set("arrowLook", value)}
    />
  );
}

/** Three rows of the sidebar, and the one in the middle has not been read. */
const row = (
  <span className="look-row">
    <span className="who" />
    <s />
  </span>
);
export function UnreadLooks() {
  const look = useSettings((s) => s.settings.unreadLook);
  const accent = useSettings((s) => s.settings.unreadAccent);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Marca de lo que no has leído", "Mark of what you have not read")}
      value={look}
      options={unreads().map(([value, text]) => ({
        value,
        text,
        body: tried(
          text,
          <span className="look-rows">
            {row}
            <span className="look-row entry unread" data-unread={value} data-tint={accent ? "accent" : undefined}>
              <span className="who" />
              <s />
            </span>
            {row}
          </span>,
          "of-unread",
        ),
      }))}
      onChange={(value) => set("unreadLook", value)}
    />
  );
}

/** The one that is chosen is seen in the window itself. */
export function FlashLooks() {
  const look = useSettings(({ settings: { flash, flashLook } }) => (flash ? flashLook : "none"));
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Animación al terminar", "Animation on finishing")}
      value={look}
      options={flashes().map(([value, text]) => ({ value, text, body: value === "none" ? nothing(text) : tried(text, <FlashLight look={value} />, "of-flash") }))}
      onChange={(value) => {
        set("flash", value !== "none");
        if (value === "none") return;
        set("flashLook", value);
        showFlash();
      }}
    />
  );
}

export function FlashPlaces() {
  const place = useSettings((s) => s.settings.flashPlace);
  const set = useSettings((s) => s.set);
  return (
    <Segmented<FlashPlace>
      label={t("Dónde se ve el destello", "Where the flash is seen")}
      value={place}
      options={[
        { value: "window", text: t("Toda la ventana", "Whole window") },
        { value: "pane", text: t("Solo su panel", "Only its pane") },
      ]}
      onChange={(value) => {
        set("flashPlace", value);
        showFlash();
      }}
    />
  );
}
