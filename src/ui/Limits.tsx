import type { CSSProperties, ReactNode } from "react";
import type { Plan } from "../lib/contracts";
import { brief } from "../lib/format";
import { t } from "../lib/i18n";
import { amountOf, leftOf, levelOf, tightest } from "../lib/usage";
import { type LimitLook, useSettings } from "../state/settings";
import { Segmented } from "./bits";
import { AgentMark } from "./Marks";

const PARTS = 8;
const AROUND = 2 * Math.PI * 11;

/** Whose it is and how much is left, or used, of what will run out first, drawn in one way or another. With nothing left what matters is
 *  when there will be more. */
export function Left({ plan, whose = null, look }: { plan: Plan; whose?: string | null; look: LimitLook }) {
  const limit = tightest(plan);
  const shows = useSettings((s) => s.settings.limitShows);
  const left = limit && Math.round(leftOf(limit.used));
  const amount = limit && Math.round(amountOf(limit.used, shows));
  // What is nearly nothing is still seen.
  const part = !amount ? 0 : Math.max(4, amount);
  const gauge: Record<LimitLook, ReactNode> = {
    bars: <span className="bar">{part > 0 && <i style={{ width: `${part}%` }} />}</span>,
    list: <span className="bar">{part > 0 && <i style={{ width: `${part}%` }} />}</span>,
    fill: <span className="left-fill" style={{ "--part": `${part}%` } as CSSProperties} />,
    parts: (
      <span className="left-parts">
        {Array.from({ length: PARTS }, (_, at) => (
          // biome-ignore lint: they have no other name than their place
          <i key={at} data-on={at < Math.ceil((part / 100) * PARTS) || undefined} />
        ))}
      </span>
    ),
    rings: null,
    numbers: null,
  };
  return (
    <span className={`left as-${look} ${limit ? levelOf(limit.used) : ""}`}>
      <span className="who-left">
        {look === "rings" && (
          <svg className="ring" viewBox="0 0 26 26" aria-hidden="true">
            <circle cx={13} cy={13} r={11} />
            {part > 0 && <circle cx={13} cy={13} r={11} className="on" strokeDasharray={`${(part / 100) * AROUND} ${AROUND}`} transform="rotate(-90 13 13)" />}
          </svg>
        )}
        <AgentMark agent={plan.id} size={look === "rings" ? 11 : 13} />
        {whose && <span className="whose" aria-hidden="true">{whose}</span>}
      </span>
      {look === "list" && <span className="name">{plan.name}</span>}
      <b>{left === null ? "–" : left === 0 && limit?.resetsAt ? brief(limit.resetsAt - Date.now()).replace(" min", "m").replace(" ", "") : <>{amount}<i>%</i></>}</b>
      {gauge[look]}
    </span>
  );
}

const names = (): [LimitLook, string][] => [
  ["bars", t("Barras", "Bars")],
  ["parts", t("Segmentos", "Segments")],
  ["fill", t("Relleno", "Filled")],
  ["rings", t("Anillos", "Rings")],
  ["numbers", t("Solo números", "Only numbers")],
  ["list", t("Lista", "List")],
];
const sample = (id: string, name: string, used: number): Plan => ({ id, name, account: "", plan: null, problem: null, detail: null, readAt: 0, limits: [{ kind: "weekly", scope: null, minutes: null, used, resetsAt: null }] });

/** Each one as it is seen in the sidebar: one with plenty and one that is running out. */
export function LimitLooks() {
  const look = useSettings((s) => s.settings.limitLook);
  const set = useSettings((s) => s.set);
  const some = [sample("claude", "Claude Code", 28), sample("codex", "Codex", 82)];
  return (
    <>
      <h3>{t("Límites en la barra lateral", "Limits in the sidebar")}</h3>
      <Segmented
        className="gallery"
        columns={3}
        label={t("Diseño de los límites", "Design of the limits")}
        value={look}
        options={names().map(([value, text]) => ({
          value,
          text,
          body: (
            <>
              <span className="limit-look" aria-hidden="true">
                <span className="plan-box" data-look={value}>
                  {some.map((plan) => (
                    <span key={plan.id} className="plan-left">
                      <Left plan={plan} look={value} />
                    </span>
                  ))}
                </span>
              </span>
              {text}
            </>
          ),
        }))}
        onChange={(value) => set("limitLook", value)}
      />
    </>
  );
}
