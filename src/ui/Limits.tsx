import type { CSSProperties, ReactNode } from "react";
import type { Plan, PlanLimit } from "../lib/contracts";
import { brief } from "../lib/format";
import { t } from "../lib/i18n";
import { amountOf, leftOf, levelOf, mainWindows, tightest } from "../lib/usage";
import { type LimitLook, useSettings } from "../state/settings";
import { Segmented } from "./bits";
import { AgentMark } from "./Marks";

const PARTS = 8;
const AROUND = 2 * Math.PI * 11;

const part = (amount: number) => (amount <= 0 ? 0 : Math.max(4, amount)); // What is nearly nothing is still seen.

function Ring({ amount }: { amount: number }) {
  return (
    <svg className="ring" viewBox="0 0 26 26" aria-hidden="true">
      <circle cx={13} cy={13} r={11} />
      {amount > 0 && <circle cx={13} cy={13} r={11} className="on" strokeDasharray={`${(part(amount) / 100) * AROUND} ${AROUND}`} transform="rotate(-90 13 13)" />}
    </svg>
  );
}

/** One of its limits: what it is called and how much is left, or used, drawn in one way or another. With nothing left what matters is
 *  when there will be more. */
function Left({ limit, look, column }: { limit: PlanLimit | null; look: LimitLook; column: string }) {
  const shows = useSettings((s) => s.settings.limitShows);
  const left = limit && Math.round(leftOf(limit.used));
  const amount = limit ? Math.round(amountOf(limit.used, shows)) : 0;
  const bar = <span className="bar">{amount > 0 && <i style={{ width: `${part(amount)}%` }} />}</span>;
  const gauge: Record<LimitLook, ReactNode> = {
    bars: bar,
    list: bar,
    fill: <span className="left-fill" style={{ "--part": `${part(amount)}%` } as CSSProperties} />,
    parts: (
      <span className="left-parts">
        {Array.from({ length: PARTS }, (_, at) => (
          // biome-ignore lint: they have no other name than their place
          <i key={at} data-on={at < Math.ceil((part(amount) / 100) * PARTS) || undefined} />
        ))}
      </span>
    ),
    rings: null,
    numbers: null,
  };
  const name = limit?.kind === "session" ? t("Sesión", "Session") : limit?.kind === "weekly" ? t("Semana", "Week") : limit?.kind === "monthly" ? t("Mes", "Month") : "";
  return (
    <span className={`left as-${look} ${limit ? levelOf(limit.used) : ""}`} style={{ gridColumn: column }}>
      <span className="says">
        {look === "rings" && <Ring amount={amount} />}
        <small>{name}</small>
        <b>{left === null ? "–" : left === 0 && limit?.resetsAt ? brief(limit.resetsAt - Date.now()).replace(" min", "m").replace(" ", "") : <>{amount}<i>%</i></>}</b>
      </span>
      {gauge[look]}
    </span>
  );
}

/** A line for each agent: its mark once, and each limit under the same one of the others. */
export const hasSession = (plans: Plan[]) => plans.some((plan) => mainWindows(plan).some((limit) => limit.kind === "session"));
export function PlanLine({ plan, whose = null, look, both, compact = false }: { plan: Plan; whose?: string | null; look: LimitLook; both: boolean; compact?: boolean }) {
  const shows = useSettings((s) => s.settings.limitShows);
  const windows = mainWindows(plan);
  const first = tightest(plan);
  const around = compact && look === "rings";
  return (
    <>
      <span className={`who-left ${first ? levelOf(first.used) : ""}`}>
        {around && <Ring amount={first ? Math.round(amountOf(first.used, shows)) : 0} />}
        <AgentMark agent={plan.id} size={around ? 11 : 14} />
        {whose && <span className="whose" aria-hidden="true">{whose}</span>}
      </span>
      {look === "list" && <span className="name">{plan.name}</span>}
      {!around && (windows.length ? windows : [null]).map((limit) => (
        <Left key={limit?.kind ?? ""} limit={limit} look={look} column={both && limit?.kind === "session" ? "2" : both && limit?.kind === "weekly" ? "3" : "2 / -1"} />
      ))}
    </>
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
const sample = (id: string, name: string, session: number, weekly: number): Plan => ({ id, name, account: "", plan: null, problem: null, detail: null, readAt: 0, limits: [{ kind: "session", scope: null, minutes: null, used: session, resetsAt: null }, { kind: "weekly", scope: null, minutes: null, used: weekly, resetsAt: null }] });

/** Each one as it is seen in the sidebar: one with plenty and one that is running out. */
export function LimitLooks() {
  const look = useSettings((s) => s.settings.limitLook);
  const set = useSettings((s) => s.set);
  const some = [sample("claude", "Claude Code", 28, 46), sample("codex", "Codex", 12, 82)];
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
                <span className="plan-box" data-look={value} data-both="true">
                  {some.map((plan) => (
                    <span key={plan.id} className="plan-left">
                      <PlanLine plan={plan} look={value} both />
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
