import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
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
  return <Canvas data={again ?? data} type={type} name={a.name} width={a.width} onFail={() => (again ? setAgain("no") : void ipc.attachThumbnail(a.id, 1600).then(setAgain, () => setAgain("no")))} />;
}
export function Canvas({ data, type, name, width, onFail }: { data: ArrayBuffer | string | null; type: string; name: string; width: number | null; onFail?: () => void }) {
  const [url, setUrl] = useState("");
  const [zoom, setZoom] = useState(1);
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
      <div className="canvas">{url && <img src={url} alt={name} onError={onFail} style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? (width ?? undefined) : "none" }} />}</div>
    </>
  );
}
