import { FileText, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "../lib/contracts";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { forget, useGiven } from "../state/given";
import { termOf } from "../term/term";
import { IconButton } from "./bits";
import { show } from "./files";

const NONE: Attachment[] = [];

/** What goes with the message that is being written, under it. It leaves when the message is sent. */
export function Given({ id }: { id: string }) {
  const all = useGiven((s) => s.by[id] ?? NONE);
  const [seen, setSeen] = useState<{ file: Attachment; url: string; left: number; bottom: number } | null>(null);
  useEffect(() => setSeen(null), [all]);
  if (all.length === 0) return null;
  return (
    <ul className="given" aria-label={t("Adjuntos", "Attachments")}>
      {all.map((one) => (
        <Thumb
          key={one.id}
          file={one}
          onLook={(url, box) => setSeen(url && box ? { file: one, url, left: box.left, bottom: window.innerHeight - box.top + 8 } : null)}
          onHide={() => (forget(id, one.id), termOf(id).focus())}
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

function Thumb({ file, onLook, onHide }: { file: Attachment; onLook: (url: string | null, box?: DOMRect) => void; onHide: () => void }) {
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
      </button>
      <IconButton label={t("Quitar la vista previa. Lo escrito se borra en la terminal", "Remove the preview. What was typed is deleted in the terminal")} onClick={onHide}>
        <X size={11} />
      </IconButton>
    </li>
  );
}
