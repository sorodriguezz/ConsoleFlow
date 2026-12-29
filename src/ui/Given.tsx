import { FileText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "../lib/contracts";
import { bytes } from "../lib/format";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { type Peek, useGiven } from "../state/given";
import { IconButton } from "./bits";
import { grab, wasDragged } from "./drag";
import { show, takeBack, watchGiven } from "./files";

const NONE: Attachment[] = [];

/** What goes with the message that is being written, under it. It leaves when the message is sent. */
export function Given({ id }: { id: string }) {
  const every = useGiven((s) => s.by[id] ?? NONE);
  const marks = useGiven((s) => s.marks);
  const all = every.filter((one) => !marks[one.id]?.out);
  const here = all.map((one) => one.id).join();
  const [seen, setSeen] = useState<Peek | null>(null);
  useEffect(() => setSeen(null), [here]);
  // Also those that are not seen: undoing brings them back.
  useEffect(() => (every.length > 0 ? watchGiven(id, every) : undefined), [id, every]);
  if (all.length === 0) return null;
  return (
    <ul className="given" aria-label={t("Adjuntos", "Attachments")}>
      {all.map((one) => (
        <Thumb
          key={one.id}
          file={one}
          number={marks[one.id]?.number ?? null}
          onLook={(url, box) => setSeen(url && box ? { file: one, url, left: box.left, bottom: window.innerHeight - box.top + 8 } : null)}
          onRemove={() => void takeBack(id, one)}
        />
      ))}
      {seen && <Large {...seen} />}
    </ul>
  );
}

/** The one of a message already sent, over its `[Image #2]`. */
export function SentPeek() {
  const peek = useGiven((s) => s.peek);
  return peek && <Large {...peek} />;
}

function Large({ file, url, left, bottom }: Peek) {
  const box = useRef<HTMLElement>(null);
  // Without room above, under it.
  const fit = () => {
    const it = box.current;
    if (it && it.getBoundingClientRect().top < 8) Object.assign(it.style, { bottom: "auto", top: `${Math.max(8, Math.min(window.innerHeight - bottom + 36, window.innerHeight - it.offsetHeight - 8))}px` });
  };
  return createPortal(
    <figure ref={box} className="given-peek" aria-hidden="true" style={{ left: Math.max(8, Math.min(left, window.innerWidth - 500)), bottom }}>
      <img src={url} alt="" onLoad={fit} />
      <figcaption>
        <span className="name">{file.name}</span>
        <small>
          {file.width}×{file.height} · {bytes(file.bytes)}
        </small>
      </figcaption>
    </figure>,
    document.body,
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
        onPointerDown={(e) => file.path && (e.preventDefault(), grab(e, file.name, file.path, null))}
        onClick={() => wasDragged() || (onLook(null), show(file))}
      >
        {url ? <img src={url} alt="" draggable={false} /> : <FileText size={15} />}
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
