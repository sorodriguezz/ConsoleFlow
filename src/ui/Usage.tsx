import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Plan, UsageRow } from "../lib/contracts";
import { clock, compact, number, until } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { amountOf, amountText, levelOf, limitName, modelName, type Period, type Sum, summarize, type Usage as Summary } from "../lib/usage";
import { hasLogs, LOGGED, namesOf } from "../state/installed";
import { readPlans, usePlans } from "../state/plans";
import { useSettings } from "../state/settings";
import { currentOf, hasMany, nameOf, PLURAL } from "../state/whose";
import { confirm, openDialog } from "../state/workspace";
import { Button, IconButton, Modal, Segmented } from "./bits";
import { AgentMark } from "./Marks";

const close = () => openDialog(null);
const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex CLI", consoleflow: "ConsoleFlow" };
const day = (at: number, long = false) => new Date(at).toLocaleDateString(lang(), long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
const time = (ms: number) => (ms >= 3_600_000 ? `${number(ms / 3_600_000, ms < 36_000_000 ? 1 : 0)} h` : `${Math.round(ms / 60_000)} min`);

export function Usage() {
  const plans = useSettings((s) => s.settings.plans);
  const logs = useSettings((s) => s.settings.usageLogs);
  const logged = useSettings(hasLogs);
  const here = useSettings((s) => s.settings.agentsHere);
  const plural = PLURAL.filter((agent) => here.includes(agent));
  // They have limits too, and no way to ask for them.
  const silent = namesOf(["opencode", "gemini"]);
  const { reading, problem } = usePlans();
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [failed, setFailed] = useState("");
  const [period, setPeriod] = useState<Period>(30);
  const [agent, setAgent] = useState<string | null>(null);
  useEffect(() => {
    // Opening this is asking for it.
    if (Date.now() - Math.min(...plans.map((plan) => plan.readAt), plans.length ? Number.POSITIVE_INFINITY : 0) > 60_000) void readPlans();
  }, []);
  useEffect(() => {
    let old = false;
    const show = (read: boolean) => ipc.usageRows(read, (now) => !old && setProgress(now)).then((all) => !old && setRows(all));
    // First what is known, at once; then what is new.
    show(false)
      .then(() => (logs ? show(true) : undefined))
      .catch((error) => !old && setFailed(errorText(error)))
      .finally(() => !old && setProgress(null));
    return () => {
      old = true;
    };
  }, [logs]);
  const usage = useMemo(() => summarize(rows ?? [], period, agent), [rows, period, agent]);
  return (
    <Modal title={t("Consumo", "Usage")} className="usage" onClose={close}>
      <div className="usage-body">
        <section>
          <header>
            <h3>{t("Suscripciones", "Subscriptions")}</h3>
            <span className="dim">{reading ? t("Preguntando…", "Asking…") : plans.length > 0 && t(`Leído a las ${clock(Math.min(...plans.map((p) => p.readAt)))}`, `Read at ${clock(Math.min(...plans.map((p) => p.readAt)))}`)}</span>
            <IconButton label={t("Actualizar", "Refresh")} disabled={reading} onClick={() => void readPlans()}>
              <RefreshCw size={14} />
            </IconButton>
          </header>
          {problem && <p className="problem">{errorText(problem)}</p>}
          <div className="plans">
            {plans.map((plan) => (
              <PlanCard key={`${plan.id} ${plan.account}`} plan={plan} />
            ))}
          </div>
          <div className="row wrap add-accounts">
            {plural.map((agent) => (
              <Button key={agent} kind="quiet" onClick={() => openDialog({ type: "account", agent })}>
                {t(`Agregar otra cuenta de ${NAMES[agent]}…`, `Add another account of ${NAMES[agent]}…`)}
              </Button>
            ))}
          </div>
          <p className="note">{t("Lo dice cada programa con su propia sesión: ConsoleFlow no lee sus credenciales ni envía mensajes.", "Each program says so with its own sign-in: ConsoleFlow does not read its credentials or send messages.")}
            {silent && t(` ${silent} no ${silent.includes(" y ") ? "informan sus" : "informa sus"} límites.`, ` ${silent} ${silent.includes(" and ") ? "do" : "does"} not report limits.`)}
          </p>
        </section>

        {logged && (
          <section>
            <header>
              <h3>{t("Actividad", "Activity")}</h3>
              <span className="dim">{progress ? t(`Leyendo registros: ${progress[0]} de ${progress[1]}`, `Reading records: ${progress[0]} of ${progress[1]}`) : usage.days.length > 0 && rows?.length ? `${day(usage.days[0].at)} – ${t("hoy", "today")}` : ""}</span>
              <Segmented
                label={t("Periodo", "Period")}
                value={String(period)}
                options={[
                  { value: "7", text: t("7 días", "7 days") },
                  { value: "30", text: t("30 días", "30 days") },
                  { value: "90", text: t("90 días", "90 days") },
                  { value: "0", text: t("Todo", "All") },
                ]}
                onChange={(value) => setPeriod(Number(value) as Period)}
              />
            </header>
            {failed && <p className="problem">{failed}</p>}
            {!logs && (
              <div className="offer">
                <p>
                  {t(`En este equipo queda anotado cuántos tokens se usan con ${namesOf(LOGGED)}. ConsoleFlow puede sumarlos.`, `How many tokens are used with ${namesOf(LOGGED)} is written down on this computer. ConsoleFlow can add them up.`)}
                  <small>{t("Solo se toman fechas, modelos y cantidades; no se guarda el texto de las conversaciones y nada sale del equipo.", "Only dates, models and amounts are taken; the text of the conversations is not kept and nothing leaves the computer.")}</small>
                </p>
                <Button kind="main" onClick={() => useSettings.getState().set("usageLogs", true)}>
                  {t("Leer los registros", "Read the records")}
                </Button>
              </div>
            )}
            {rows && rows.length > 0 && <Activity usage={usage} agent={agent} onAgent={setAgent} />}
            {rows?.length === 0 && logs && !progress && <p className="empty">{t("Todavía no hay actividad anotada.", "No activity has been written down yet.")}</p>}
            {rows && rows.length > 0 && (
              <p className="note">
                {t("El tiempo es aproximado: suma lo que tardan entre un paso y el siguiente, sin las pausas de más de cinco minutos. ", "Time is approximate: it adds what they take between steps, without the pauses over five minutes. ")}
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    void confirm({ title: t("¿Borrar la actividad sumada?", "Delete the activity added up?"), body: t("Se borra lo que ConsoleFlow sumó y deja de leer los registros. Los registros de los agentes no se tocan.", "What ConsoleFlow added up is deleted and it stops reading the records. The agents' own records are not touched."), action: t("Borrar actividad", "Delete activity"), danger: true }).then(async (yes) => {
                      if (yes) {
                        useSettings.getState().set("usageLogs", false);
                        await ipc.usageForget();
                      }
                      openDialog({ type: "usage" });
                    })
                  }
                >
                  {t("Borrar actividad…", "Delete activity…")}
                </button>
              </p>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}

/** Each window of a plan: how much is left of it, or used, and when it starts again; or why it is not known. */
export function Limits({ plan }: { plan: Plan }) {
  const now = Date.now();
  const shows = useSettings((s) => s.settings.limitShows);
  const why = {
    signedOut: t("No hay una sesión abierta en este programa. Ábrelo una vez e inicia sesión.", "This program is not signed in. Open it once and sign in."),
    none: t("Esta cuenta no informa límites.", "This account reports no limits."),
    failed: plan.limits.length > 0 ? t("No respondió esta vez; se muestra lo último que dijo.", "It did not answer this time; this is the last it said.") : t("No respondió.", "It did not answer."),
  };
  return (
    <>
      {plan.problem && <p className="dim" title={plan.detail ?? undefined}>{why[plan.problem]}</p>}
      {plan.limits.map((limit) => {
        const over = limit.resetsAt !== null && limit.resetsAt <= now;
        const used = over ? 0 : limit.used;
        const amount = amountOf(used, shows);
        const said = number(amount, amount > 0 && amount < 1 ? 1 : 0);
        return (
          <div key={`${limit.kind} ${limit.scope}`} className={`limit ${levelOf(used)}`}>
            <span>{limitName(limit)}</span>
            <b>{amountText(said, shows)}</b>
            <div className="bar" role="meter" aria-label={limitName(limit)} aria-valuenow={Math.round(amount)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${amount}%` }} />
            </div>
            <small>
              {over
                ? t("ya se renovó", "already renewed")
                : limit.resetsAt
                  ? t(`Se renueva en ${until(limit.resetsAt - now)}`, `Renews in ${until(limit.resetsAt - now)}`)
                  : t("sin fecha de renovación", "no renewal date")}
              {!over && limit.resetsAt && ` · ${limit.resetsAt - now > 20 * 3_600_000 ? `${day(limit.resetsAt, true)} ` : ""}${clock(limit.resetsAt)}`}
            </small>
          </div>
        );
      })}
    </>
  );
}

export function PlanCard({ plan }: { plan: Plan }) {
  useSettings((s) => s.settings.accounts);
  return (
    <article className="plan">
      <h4>
        <AgentMark agent={plan.id} size={16} />
        {plan.name}
        {hasMany(plan.id) && <span className="name">· {nameOf(plan.id, plan.account)}</span>}
        {plan.plan && <small>{plan.plan[0].toUpperCase() + plan.plan.slice(1)}</small>}
        {hasMany(plan.id) && currentOf(plan.id) === plan.account && <small>· {t("en uso", "in use")}</small>}
      </h4>
      <Limits plan={plan} />
    </article>
  );
}

function Activity({ usage, agent, onAgent }: { usage: Summary; agent: string | null; onAgent: (agent: string | null) => void }) {
  const { total, before, days, models, agents } = usage;
  const active = days.filter((one) => one.input + one.output > 0).length;
  const tiles: { name: string; value: string; note: string; of: (sum: Sum) => number }[] = [
    { name: t("Tokens de entrada", "Input tokens"), value: compact(total.input), note: total.input ? t(`${number((100 * total.cached) / total.input)} % desde la caché`, `${number((100 * total.cached) / total.input)}% from cache`) : "", of: (sum) => sum.input },
    { name: t("Tokens de salida", "Output tokens"), value: compact(total.output), note: total.prompts ? t(`${compact(total.output / total.prompts)} por mensaje`, `${compact(total.output / total.prompts)} per message`) : "", of: (sum) => sum.output },
    { name: t("Mensajes tuyos", "Your messages"), value: number(total.prompts), note: active ? t(`${number(total.prompts / active, 1)} por día activo`, `${number(total.prompts / active, 1)} per active day`) : "", of: (sum) => sum.prompts },
    { name: t("Tiempo de trabajo", "Working time"), value: time(total.ms), note: active ? t(`${time(total.ms / active)} por día activo`, `${time(total.ms / active)} per active day`) : "", of: (sum) => sum.ms },
  ];
  return (
    <>
      <div className="tiles">
        {tiles.map((tile) => (
          <div key={tile.name} className="tile">
            <span>{tile.name}</span>
            <strong>{tile.value}</strong>
            <small>{tile.note}</small>
            <Change now={tile.of(total)} before={before && tile.of(before)} />
            <Bars values={days.map(tile.of)} height={28} />
          </div>
        ))}
      </div>
      <div className="two">
        <ByDay usage={usage} active={active} />
        <Hours hours={usage.hours} />
      </div>
      <div className="two even">
        <Table
          title={t("Modelos", "Models")}
          note={t(`${models.length} en total`, `${models.length} in all`)}
          rows={models.map((one) => ({ ...one, id: one.name, label: modelName(one.name), mark: one.agent }))}
          last={{ name: t("mensajes", "messages"), of: (sum) => number(sum.prompts) }}
        />
        <Table
          title={t("Agentes", "Agents")}
          note={agents.length > 1 ? t("Elige uno para ver solo el suyo", "Choose one to see only its own") : ""}
          rows={agents.map((one) => ({ ...one, id: one.name, label: NAMES[one.name] ?? one.name, mark: one.name }))}
          last={{ name: t("tiempo", "time"), of: (sum) => time(sum.ms) }}
          chosen={agent}
          onChoose={agents.length > 1 ? (id) => onAgent(agent === id ? null : id) : undefined}
        />
      </div>
    </>
  );
}

/** More is not better nor worse here, so it has no colour. */
function Change({ now, before }: { now: number; before: number | null }) {
  if (!before) return null;
  const change = Math.round((100 * (now - before)) / before);
  const text = `${change > 0 ? "+" : ""}${change > 999 ? "> 999" : number(change)} %`;
  return <em title={t("Frente al periodo anterior", "Against the period before")}>{text.replace("+> ", "> +")}</em>;
}

function Bars({ values, height, chosen, onHover, label }: { values: number[]; height: number; chosen?: number | null; onHover?: (at: number | null) => void; label?: string }) {
  const most = Math.max(...values, 1);
  const wide = 100 / values.length;
  // Two pixels between bars, unless there are so many that they would be all gap.
  const gap = values.length > 120 ? 0 : wide * 0.22;
  return (
    <svg className="bars" height={height} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} onPointerLeave={() => onHover?.(null)}>
      <line x1="0" x2="100" y1={height - 0.5} y2={height - 0.5} />
      {values.map((value, at) => {
        const tall = value > 0 ? Math.max(1.5, ((height - 2) * value) / most) : 0;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: each place is a day.
          <g key={at} className={chosen === at ? "chosen" : ""} onPointerEnter={() => onHover?.(at)}>
            {onHover && <rect className="touch" x={at * wide} width={wide} y={0} height={height} />}
            <rect x={at * wide + gap / 2} width={wide - gap} y={height - 1 - tall} height={tall} />
          </g>
        );
      })}
    </svg>
  );
}

/** Reading and writing are a hundred times apart, so each has its own height: two charts, and one calendar. */
function ByDay({ usage: { days, total }, active }: { usage: Summary; active: number }) {
  const [over, setOver] = useState<number | null>(null);
  const one = over === null ? null : days[over];
  const most = (of: (sum: Sum) => number) => compact(Math.max(...days.map(of)));
  return (
    <figure>
      <figcaption>
        <b>{t("Tokens por día", "Tokens by day")}</b>
        <span>
          {one
            ? `${day(one.at, true)} · ${compact(one.input)} ${t("de entrada", "in")} · ${compact(one.output)} ${t("de salida", "out")}`
            : t(`${active} de ${days.length} días con actividad · ${compact((total.input + total.output) / Math.max(1, active))} por día`, `${active} of ${days.length} days with activity · ${compact((total.input + total.output) / Math.max(1, active))} a day`)}
        </span>
      </figcaption>
      <div className="by-day">
        <div>
          <span>{most((sum) => sum.input)}</span>
          <small>{t("entrada", "input")}</small>
        </div>
        <Bars values={days.map((sum) => sum.input)} height={92} chosen={over} onHover={setOver} label={t("Tokens de entrada por día", "Input tokens by day")} />
        <div>
          <span>{most((sum) => sum.output)}</span>
          <small>{t("salida", "output")}</small>
        </div>
        <Bars values={days.map((sum) => sum.output)} height={56} chosen={over} onHover={setOver} label={t("Tokens de salida por día", "Output tokens by day")} />
        <span />
        <p>
          <small>{day(days[0].at)}</small>
          {days.length > 14 && <small>{day(days[Math.floor(days.length / 2)].at)}</small>}
          <small>{t("hoy", "today")}</small>
        </p>
      </div>
      <details>
        <summary>{t("Ver como tabla", "See as a table")}</summary>
        <table>
          <thead>
            <tr>
              <th>{t("Día", "Day")}</th>
              <th>{t("entrada", "input")}</th>
              <th>{t("salida", "output")}</th>
              <th>{t("mensajes", "messages")}</th>
              <th>{t("tiempo", "time")}</th>
            </tr>
          </thead>
          <tbody>
            {days.filter((sum) => sum.input + sum.output + sum.prompts > 0).reverse().map((sum) => (
              <tr key={sum.at}>
                <th>{day(sum.at, true)}</th>
                <td>{compact(sum.input)}</td>
                <td>{compact(sum.output)}</td>
                <td>{number(sum.prompts)}</td>
                <td>{time(sum.ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function Hours({ hours }: { hours: number[][] }) {
  const [over, setOver] = useState<[number, number] | null>(null);
  const all = hours.flat();
  const most = Math.max(...all);
  const top = all.indexOf(most);
  // Any week that starts on Monday has the names in order.
  const name = (at: number, style: "narrow" | "long") => new Date(2024, 0, 1 + at).toLocaleDateString(lang(), { weekday: style });
  const [row, hour] = over ?? [Math.floor(top / 24), top % 24];
  return (
    <figure>
      <figcaption>
        <b>{t("Cuándo trabajan", "When they work")}</b>
        <span>{most > 0 && `${over ? "" : t("más: ", "most: ")}${name(row, "long")}, ${hour}–${hour + 1} h · ${time(hours[row][hour])}`}</span>
      </figcaption>
      <div className="hours" role="img" aria-label={most > 0 ? t(`La hora con más trabajo es el ${name(Math.floor(top / 24), "long")} a las ${top % 24}`, `The busiest hour is ${name(Math.floor(top / 24), "long")} at ${top % 24}`) : undefined} onPointerLeave={() => setOver(null)}>
        {hours.map((line, at) => [
          // biome-ignore lint/suspicious/noArrayIndexKey: each place is a day.
          <small key={at}>{name(at, "narrow").toUpperCase()}</small>,
          ...line.map((value, hour) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: each place is an hour.
            <i key={`${at} ${hour}`} className={over?.[0] === at && over[1] === hour ? "chosen" : ""} style={value > 0 ? { background: `color-mix(in srgb, var(--accent) ${[24, 46, 70, 100][Math.min(3, Math.floor((4 * value) / most))]}%, var(--raised))` } : undefined} onPointerEnter={() => setOver([at, hour])} />
          )),
        ])}
        <small />
        {[0, 6, 12, 18].map((hour) => (
          <small key={hour} style={{ gridColumn: `${hour + 2} / span 6` }}>
            {hour}
          </small>
        ))}
      </div>
      <p className="scale">
        <small>{t("menos", "less")}</small>
        {[24, 46, 70, 100].map((part) => (
          <i key={part} style={{ background: `color-mix(in srgb, var(--accent) ${part}%, var(--raised))` }} />
        ))}
        <small>{t("más", "more")}</small>
      </p>
    </figure>
  );
}

function Table({ title, note, rows, last, chosen, onChoose }: { title: string; note: string; rows: (Sum & { id: string; label: string; mark: string | null })[]; last: { name: string; of: (sum: Sum) => string }; chosen?: string | null; onChoose?: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const most = Math.max(...rows.map((row) => row.input + row.output), 1);
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <figure>
      <figcaption>
        <b>{title}</b>
        <span>{note}</span>
      </figcaption>
      <table className="ranking">
        <thead>
          <tr>
            <th />
            <th />
            <th>{t("entrada", "input")}</th>
            <th>{t("salida", "output")}</th>
            <th>{last.name}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.id} className={chosen && chosen !== row.id ? "off" : ""}>
              <th>
                <button type="button" disabled={!onChoose} aria-pressed={onChoose ? chosen === row.id : undefined} onClick={() => onChoose?.(row.id)}>
                  <AgentMark agent={row.mark} size={14} />
                  <span className="name" title={row.id}>{row.label}</span>
                </button>
              </th>
              <td>
                <i style={{ width: `${Math.max(1, (100 * (row.input + row.output)) / most)}%` }} />
              </td>
              <td>{row.input ? compact(row.input) : "–"}</td>
              <td>{row.output ? compact(row.output) : "–"}</td>
              <td>{last.of(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 6 && (
        <button type="button" className="link" onClick={() => setAll(!all)}>
          {all ? t("Ver menos", "See fewer") : t(`Ver ${rows.length - 6} más`, `See ${rows.length - 6} more`)}
        </button>
      )}
    </figure>
  );
}
