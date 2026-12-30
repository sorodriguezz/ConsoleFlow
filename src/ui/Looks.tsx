import { Paperclip } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { type ArrowLook, type DividerLook, type DropLook, type FlashLook, typingShades, useSettings } from "../state/settings";
import { showFlash } from "../state/attention";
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

/** The light of the window, once. */
export function FlashLight({ look }: { look: FlashLook }) {
  return (
    <span className="flash" data-look={look} aria-hidden="true">
      {look === "comet" && <Runner />}
      {look === "corners" && [0, 1, 2, 3].map((one) => <b key={one} className="flash-corner" />)}
      {look === "ripple" && [0, 1, 2].map((one) => <b key={one} className="flash-ring" style={{ "--late": `${one * 0.16}s` } as React.CSSProperties} />)}
      {look === "confetti" && <Papers />}
    </span>
  );
}

const drops = (): [DropLook, string][] => [
  ["acrylic", t("Acrílico", "Acrylic")],
  ["orbit", t("Luz que recorre", "Running light")],
  ["ripple", t("Ondas", "Ripples")],
  ["scan", t("Escáner", "Scanner")],
  ["float", t("Tarjeta flotante", "Floating card")],
  ["dashes", t("Línea punteada", "Dashed line")],
];
const flashes = (): [FlashLook, string][] => [
  ["edge", t("Borde", "Edge")],
  ["comet", t("Cometa", "Comet")],
  ["corners", t("Esquinas", "Corners")],
  ["tide", t("Marea", "Tide")],
  ["ripple", t("Onda", "Ripple")],
  ["confetti", t("Confeti", "Confetti")],
];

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

export function DropLooks() {
  const look = useSettings((s) => s.settings.dropLook);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Animación al adjuntar", "Animation when attaching")}
      value={look}
      options={drops().map(([value, text]) => ({ value, text, body: tried(text, <DropZone look={value} icon={<Paperclip size={15} />} />, "of-drop") }))}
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
  ["plain", t("Fina", "Thin")],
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

/** The one that is chosen is seen in the window itself. */
export function FlashLooks() {
  const look = useSettings((s) => s.settings.flashLook);
  const set = useSettings((s) => s.set);
  return (
    <Segmented
      className="gallery"
      columns={3}
      label={t("Animación al terminar", "Animation on finishing")}
      value={look}
      options={flashes().map(([value, text]) => ({ value, text, body: tried(text, <FlashLight look={value} />, "of-flash") }))}
      onChange={(value) => {
        set("flashLook", value);
        showFlash();
      }}
    />
  );
}
