import { FileText, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "../lib/contracts";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { useGiven } from "../state/given";
import { IconButton } from "./bits";
import { show, takeBack, watchNumbers } from "./files";

const NONE: Attachment[] = [];

/** What goes with the message that is being written, under it. It leaves when the message is sent. */
export function Given({ id }: { id: string }) {
  const all = useGiven((s) => s.by[id] ?? NONE);
  const [seen, setSeen] = useState<{ file: Attachment; url: string; left: number; bottom: number } | null>(null);
  const [numbers, setNumbers] = useState<(string | null)[]>([]);
  useEffect(() => setSeen(null), [all]);
  useEffect(() => {
    setNumbers([]);
    if (all.some((one) => one.kind === "image" || one.kind === "pdf")) return watchNumbers(id, all, setNumbers);
  }, [id, all]);
  if (all.length === 0) return null;
  return (
    <ul className="given" aria-label={t("Adjuntos", "Attachments")}>
      {all.map((one, at) => (
        <Thumb
          key={one.id}
          file={one}
          number={numbers[at] ?? null}
          onLook={(url, box) => setSeen(url && box ? { file: one, url, left: box.left, bottom: window.innerHeight - box.top + 8 } : null)}
          onRemove={() => void takeBack(id, one)}
        />
      ))}
      {seen &&
        createPortal(
          <figure className="given-peek" aria-hidden="true" style={{ left: Math.min(seen.left, window.innerWidth - 500), bottom: seen.bottom }}>
            <img src={seen.url} alt="" />
            <figcaption>
              <span className="name">{seen.file.name}</span>
              <small>
                {seen.file.width}×{seen.file.height} · {bytes(seen.file.bytes)}
              </small>
            </figcaption>
          </figure>,
          document.body,
        )}
    </ul>
  );
}

function Thumb({ file, number, onLook, onRemove }: { file: Attachment; number: string | null; onLook: (url: string | null, box?: DOMRect) => void; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file.kind !== "image" || file.problem) return;
    let made = "";
    let gone = false;
    void ipc.attachThumbnail(file.id, 960).then((data) => {
      if (gone) return;
      made = URL.createObjectURL(new Blob([data], { type: "image/png" }));
      setUrl(made);
    }, () => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file]);
  return (
    <li className={file.sensitive ? "sensitive" : ""}>
      <button
        type="button"
        className={url ? "picture" : "document"}
        aria-label={t(`Ver ${file.name}`, `View ${file.name}`)}
        aria-description={number ? t(`La ${number} del mensaje`, `Number ${number} in the message`) : undefined}
        onPointerEnter={(e) => url && onLook(url, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => onLook(null)}
        onClick={() => (onLook(null), show(file))}
      >
        {url ? <img src={url} alt="" /> : <FileText size={15} />}
        {!url && (
          <span className="name">
            {file.name}
            {file.sensitive && <small> · {t("puede tener credenciales", "may hold credentials")}</small>}
          </span>
        )}
        {number && <span className="number-in">#{number}</span>}
      </button>
      <IconButton label={t("Quitar del mensaje", "Remove from the message")} onClick={onRemove}>
        <X size={11} />
      </IconButton>
    </li>
  );
}
