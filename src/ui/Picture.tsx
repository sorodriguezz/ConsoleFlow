import { Minus, Plus } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import type { Attachment } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { IconButton } from "./bits";

export function useBytes(a: Attachment, count?: number): ArrayBuffer | string | null {
  const [data, setData] = useState<ArrayBuffer | string | null>(null);
  useEffect(() => {
    let old = false;
    ipc.attachRead(a.id, 0, count).then((found) => !old && setData(found), (error) => !old && setData(errorText(error)));
    return () => {
      old = true;
    };
  }, [a.id, count]);
  return data;
}
export function Zoom({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <span className="zoom">
      <IconButton label={t("Reducir", "Zoom out")} onClick={() => onChange(Math.max(0.1, value / 1.25))}>
        <Minus size={13} />
      </IconButton>
      <button type="button" title={t("Ajustar", "Fit")} onClick={() => onChange(1)}>
        {Math.round(value * 100)} %
      </button>
      <IconButton label={t("Ampliar", "Zoom in")} onClick={() => onChange(Math.min(8, value * 1.25))}>
        <Plus size={13} />
      </IconButton>
    </span>
  );
}

/** An SVG is drawn as a picture: that way its scripts do not run and it asks for nothing outside. */
export function Picture({ a }: { a: Attachment }) {
  const data = useBytes(a);
  // What the window does not know how to draw is tried once more as a PNG.
  const [again, setAgain] = useState<ArrayBuffer | "no" | null>(null);
  useEffect(() => setAgain(null), [a]);
  if (typeof data === "string") return <p className="problem">{data}</p>;
  if (again === "no") return <p className="problem">{t("Este sistema no sabe mostrar este formato de imagen.", "This system cannot show this image format.")}</p>;
  const type = again ? "image/png" : a.kind === "svg" ? "image/svg+xml" : (a.mime ?? "image/png");
  return <Canvas data={again ?? data} type={type} name={a.name} size={a.width && a.height ? [a.width, a.height] : null} onFail={() => (again ? setAgain("no") : void ipc.attachThumbnail(a.id, 1600).then(setAgain, () => setAgain("no")))} />;
}
/** Without a size of its own, a drawing is at least this wide. */
const DRAWING = 640;
/** Whole, and as large as it is. Its place is worked out from its size and not from what it takes up: with a bar that comes
 *  and goes, one would follow the other, and the window would not stay still. */
export function Canvas({ data, type, name, size, onFail }: { data: ArrayBuffer | string | null; type: string; name: string; size: [number, number] | null; onFail?: () => void }) {
  const [url, setUrl] = useState("");
  const [zoom, setZoom] = useState(1);
  const [real, setReal] = useState(size);
  const [wide, high] = real ?? size ?? [DRAWING, DRAWING * 0.75];
  useEffect(() => {
    if (data === null) return;
    const made = URL.createObjectURL(new Blob([data], { type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, type]);
  return (
    <>
      <div className="row">
        <Zoom value={zoom} onChange={setZoom} />
      </div>
      <div className="sized" style={{ "--wide": wide, "--high": high, "--zoom": zoom } as CSSProperties}>
        <div className="canvas" data-fit={zoom === 1 || undefined}>
          {url && (
            <img
              src={url}
              alt={name}
              onError={onFail}
              onLoad={({ currentTarget: { naturalWidth: w, naturalHeight: h } }) => {
                if (!w || !h) return;
                // A photo may be lying on its side, and a preview is smaller than what it is of.
                const width = Math.max(w, size ? (w > h === size[0] > size[1] ? size[0] : size[1]) : DRAWING);
                setReal([width, (width * h) / w]);
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
