import { MessageSquarePlus, X } from "lucide-react";
import { Fragment, useState } from "react";
import type { Hunk } from "../lib/contracts";
import { t } from "../lib/i18n";
import { type Remark, remark, unremark } from "../state/review";
import { Button, IconButton } from "./bits";

/** Lines that go and lines that come, with a sign as well as a colour. With `about`, something can be said
 *  about each one, for the agent. */
export function Diff({ hunks, about, remarks = [] }: { hunks: Hunk[]; about?: { root: string; path: string }; remarks?: Remark[] }) {
  const [on, setOn] = useState<string | null>(null);
  return (
    <div className="diff" role="table" aria-label={t("Cambios", "Changes")}>
      {hunks.map((hunk) => {
        let [old, fresh] = [hunk.oldStart, hunk.newStart];
        return (
          <div className="hunk" role="rowgroup" key={`${hunk.oldStart}-${hunk.newStart}`}>
            <div className="hunk-head">
              <span>
                {t("Línea", "Line")} {hunk.newStart}
              </span>
            </div>
            {hunk.lines.slice(0, 4000).map((line, i) => {
              const sign = line[0];
              const gone = sign === "-";
              const number = gone ? old++ : sign === "+" ? fresh++ : (old++, fresh++);
              const code = line.slice(1);
              const key = `${gone ? "-" : ""}${number}`;
              return (
                // biome-ignore lint: lines have no other identity than their place
                <Fragment key={i}>
                  <div className={`line ${sign === "+" ? "add" : gone ? "del" : ""}`} role="row">
                    {about ? (
                      <button type="button" className="number" aria-label={t(`Comentar la línea ${number}`, `Comment on line ${number}`)} title={t("Comentar esta línea", "Comment on this line")} onClick={() => setOn(on === key ? null : key)}>
                        <span>{number}</span>
                        <MessageSquarePlus size={13} />
                      </button>
                    ) : (
                      <span className="number" aria-hidden="true">
                        {number}
                      </span>
                    )}
                    <span className="sign">{sign}</span>
                    <code>{code || " "}</code>
                  </div>
                  {remarks.filter((one) => fits(one, number, gone, code)).map((one) => <Said key={one.id} one={one} />)}
                  {about && on === key && (
                    <Say
                      onDone={(text) => {
                        if (text) remark({ ...about, line: number, gone, code, text });
                        setOn(null);
                      }}
                    />
                  )}
                </Fragment>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

const fits = (one: Remark, line: number, gone: boolean, code: string) => one.line === line && one.gone === gone && one.code === code;
/** Whether the line somebody spoke about is still there. */
export function isThere(one: Remark, hunks: Hunk[]): boolean {
  return hunks.some((hunk) => {
    let [old, fresh] = [hunk.oldStart, hunk.newStart];
    return hunk.lines.some((line) => {
      const gone = line[0] === "-";
      return fits(one, gone ? old++ : line[0] === "+" ? fresh++ : (old++, fresh++), gone, line.slice(1));
    });
  });
}

export const Said = ({ one, where }: { one: Remark; where?: string }) => (
  <div className="said">
    <p>
      {where && <small>{where}</small>}
      {one.text}
    </p>
    <IconButton label={t("Quitar el comentario", "Remove comment")} onClick={() => unremark(one.id)}>
      <X size={12} />
    </IconButton>
  </div>
);

function Say({ onDone }: { onDone: (text: string | null) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="say"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(text.trim() || null);
      }}
    >
      <textarea
        // biome-ignore lint: it was just asked for
        autoFocus
        rows={2}
        value={text}
        aria-label={t("Comentario", "Comment")}
        placeholder={t("Qué debería cambiar aquí", "What should change here")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") (e.stopPropagation(), onDone(null));
          else if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), onDone(text.trim() || null));
        }}
      />
      <span className="row">
        <Button kind="quiet" onClick={() => onDone(null)}>
          {t("Cancelar", "Cancel")}
        </Button>
        <Button type="submit" kind="main" disabled={!text.trim()}>
          {t("Comentar", "Comment")}
        </Button>
      </span>
    </form>
  );
}

/** Lines in and out, with their sign: the colour is not the only way to tell. */
export const Lines = ({ added, removed }: { added: number; removed: number }) => (
  <small className="lines">
    <ins>+{added}</ins> <del>−{removed}</del>
  </small>
);
