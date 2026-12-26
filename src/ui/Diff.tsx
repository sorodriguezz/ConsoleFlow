import type { Hunk } from "../lib/contracts";
import { t } from "../lib/i18n";

/** Lines that go and lines that come, with a sign as well as a colour. */
export function Diff({ hunks }: { hunks: Hunk[] }) {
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
              const number = sign === "-" ? old++ : sign === "+" ? fresh++ : (old++, fresh++);
              return (
                // biome-ignore lint: lines have no other identity than their place
                <div className={`line ${sign === "+" ? "add" : sign === "-" ? "del" : ""}`} role="row" key={i}>
                  <span className="number" aria-hidden="true">
                    {number}
                  </span>
                  <span className="sign">{sign}</span>
                  <code>{line.slice(1) || " "}</code>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** Lines in and out, with their sign: the colour is not the only way to tell. */
export const Lines = ({ added, removed }: { added: number; removed: number }) => (
  <small className="lines">
    <ins>+{added}</ins> <del>−{removed}</del>
  </small>
);
