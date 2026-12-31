import { CalendarClock, Ellipsis, FolderOpen, Pencil, Play, Square, SquareTerminal } from "lucide-react";
import { useEffect, useReducer, useState } from "react";
import { brief, clock } from "../lib/format";
import { lang, t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { platform, shortPath } from "../lib/platform";
import { wrongWith } from "../lib/remote";
import { dayName, type Job, LEAST, MOST, nextAfter, sayWhen, type Unit, WEEK, type What, type When, wrongWhen } from "../lib/schedule";
import { variables } from "../lib/template";
import { hasAgents } from "../state/installed";
import { byName, editRemote } from "../state/remotes";
import { firstLine, removeJob, runJob, saveJob, stopJob, toggleJob, useJobs } from "../state/schedule";
import { settings, useSettings } from "../state/settings";
import { accountsOf } from "../state/whose";
import { activeProject, detectAgents, folderInFront, focusPane, openDialog, takesTask, toast, useWorkspace } from "../state/workspace";
import { AccountPicker } from "./Accounts";
import { Button, Field, IconButton, Item, Modal, Segmented, Stepper, Switch } from "./bits";
import { AgentMark } from "./Marks";
import { type Entry, menuBelow, openMenu } from "./Menu";
import { promptsOf } from "./Prompts";
import { Select } from "./Select";

const close = () => openDialog(null);
export const editJob = (job: Partial<Job> = {}) => openDialog({ type: "job", job });

const mark = (what: What, size: number) => (what.kind === "agent" ? <AgentMark agent={what.agent} size={size} /> : <CalendarClock size={size} aria-hidden="true" />);
const inShort = (ms: number) => brief(ms + 999);

/** How it is now, and how it went the last time. */
function useNow(job: Job) {
  const next = useJobs((s) => s.next[job.id]);
  const last = useJobs((s) => s.runs[job.id]?.[0]);
  const pane = useWorkspace((s) => (s.panes[useJobs.getState().panes[job.id]]?.job === job.id ? useJobs.getState().panes[job.id] : undefined));
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const running = last?.how === "running";
  const waits = useWorkspace((s) => running && pane !== undefined && s.statuses[pane]?.state === "waiting");
  const near = running || (next != null && next - Date.now() < 120_000);
  useEffect(() => {
    const timer = setInterval(tick, near ? 1000 : 20_000);
    return () => clearInterval(timer);
  }, [near]);
  const now = Date.now();
  const soon = running ? (waits ? t("te espera", "waiting for you") : t(`en marcha, ${brief(now - last.at)}`, `running, ${brief(now - last.at)}`)) : next != null ? t(`en ${inShort(next - now)}`, `in ${inShort(next - now)}`) : job.when.kind === "once" && last ? t("ya se hizo", "done") : t("en pausa", "paused");
  const why = last?.says ? `: ${last.says}` : "";
  const went = !last || running ? "" : last.how === "ok" ? t(`Bien a las ${clock(last.at)}${why}`, `Went well at ${clock(last.at)}${why}`) : last.how === "failed" ? t(`Falló a las ${clock(last.at)}${why}`, `Failed at ${clock(last.at)}${why}`) : last.how === "detached" ? t("Sigue en el servidor", "Still running on the server") : last.how === "missed" ? t(`No se ejecutó a las ${clock(last.at)}`, `Did not run at ${clock(last.at)}`) : t(`Se detuvo a las ${clock(last.at)}`, `Stopped at ${clock(last.at)}`);
  const skipped = last?.skipped ? t(`se saltó ${last.skipped} ${last.skipped === 1 ? "vez" : "veces"} por seguir en marcha`, `skipped ${last.skipped} ${last.skipped === 1 ? "time" : "times"}, still running`) : "";
  return { running, waits, soon, went, skipped, pane, bad: last?.how === "failed" || last?.how === "missed" };
}

const see = (pane: string) => (close(), focusPane(pane));
function turn(job: Job, on: boolean) {
  if (toggleJob(job, on)) return;
  toast(t("Ese momento ya pasó: elige otro.", "That moment has passed: choose another one."));
  editJob(job);
}

// --- All of them -----------------------------------------------------------------------------------

export function Jobs() {
  const jobs = useSettings((s) => s.settings.jobs);
  return (
    <Modal
      title={t("Programados", "Scheduled")}
      className="jobs"
      onClose={close}
      footer={
        <Button kind="main" onClick={() => editJob()}>
          {t("Programar algo…", "Schedule something…")}
        </Button>
      }
    >
      <p className="dim">
        {settings().background
          ? t("Se ejecutan en segundo plano mientras ConsoleFlow esté abierto, también con la ventana cerrada. Con el equipo dormido, no.", "They run in the background while ConsoleFlow is open, with its window closed too. Not while the computer sleeps.")
          : t("Se ejecutan en segundo plano mientras ConsoleFlow esté abierto. Ahora cerrar la ventana es salir: se cambia en Ajustes › General.", "They run in the background while ConsoleFlow is open. Closing the window quits now: that is changed in Settings › General.")}
      </p>
      {jobs.length === 0 ? <p className="empty">{t("No hay nada programado: un comando, algo en un servidor o un agente con su tarea.", "Nothing is scheduled: a command, something on a server or an agent with its task.")}</p> : <div className="items">{jobs.map((job) => <JobItem key={job.id} job={job} />)}</div>}
    </Modal>
  );
}
function JobItem({ job }: { job: Job }) {
  const { running, soon, went, skipped, pane, bad } = useNow(job);
  return (
    <Item
      icon={mark(job.what, 16)}
      label={job.name}
      note={
        <>
          {sayWhen(job.when)} · {soon}
          {(went || skipped) && <span className={`went ${bad ? "problem" : ""}`}>{[went, skipped].filter(Boolean).join(" · ")}</span>}
        </>
      }
    >
      {pane && (
        <IconButton label={t(`Ver ${job.name}`, `See ${job.name}`)} onClick={() => see(pane)}>
          <SquareTerminal size={15} />
        </IconButton>
      )}
      {running ? (
        <IconButton label={t(`Detener ${job.name}`, `Stop ${job.name}`)} onClick={() => stopJob(job.id)}>
          <Square size={13} />
        </IconButton>
      ) : (
        <IconButton label={t(`Ejecutar ahora ${job.name}`, `Run ${job.name} now`)} onClick={() => void runJob(job.id)}>
          <Play size={14} />
        </IconButton>
      )}
      <IconButton label={t(`Editar ${job.name}`, `Edit ${job.name}`)} onClick={() => editJob(job)}>
        <Pencil size={14} />
      </IconButton>
      <span className="switch">
        <input type="checkbox" role="switch" aria-label={t(`${job.name}, activado`, `${job.name}, on`)} checked={job.on} onChange={(e) => turn(job, e.target.checked)} />
      </span>
    </Item>
  );
}

/** In the sidebar, under the servers. Pressing one shows its terminal, or all of them while it has none. */
export function JobRows({ compact }: { compact: boolean }) {
  const jobs = useSettings((s) => s.settings.jobs);
  if (jobs.length === 0) return null;
  return (
    <section aria-label={t("Programados", "Scheduled")}>
      <h3>{t("Programados", "Scheduled")}</h3>
      <ul>
        {[...jobs].sort(byName).map((job) => (
          <JobRow key={job.id} job={job} compact={compact} />
        ))}
      </ul>
    </section>
  );
}
function JobRow({ job, compact }: { job: Job; compact: boolean }) {
  const { running, waits, soon, went, pane, bad } = useNow(job);
  const front = useWorkspace((s) => pane !== undefined && s.tabs.find((tab) => tab.id === s.active)?.focused === pane);
  const entries = (): Entry[] => [
    ...(pane ? [{ label: t("Ver su terminal", "See its terminal"), run: () => focusPane(pane) }] : []),
    running ? { label: t("Detener", "Stop"), run: () => stopJob(job.id) } : { label: t("Ejecutar ahora", "Run now"), run: () => void runJob(job.id) },
    { label: job.on ? t("Pausar", "Pause") : t("Reanudar", "Resume"), run: () => turn(job, !job.on) },
    "-",
    { label: t("Editar…", "Edit…"), run: () => editJob(job) },
    { label: t("Ver todos…", "See all…"), run: () => openDialog({ type: "jobs" }) },
    "-",
    { label: t("Quitar", "Remove"), danger: true, run: () => void removeJob(job) },
  ];
  return (
    <li className={`entry ${front ? "active" : ""}`}>
      <button
        type="button"
        className={`session tall job ${front ? "active" : ""} ${job.on || running ? "" : "off"}`}
        aria-label={compact ? `${job.name}, ${soon}` : undefined}
        title={[compact && job.name, sayWhen(job.when), went].filter(Boolean).join(" · ")}
        onClick={() => (pane ? focusPane(pane) : openDialog({ type: "jobs" }))}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, entries());
        }}
      >
        <span className={`who ${waits ? "asks" : running ? "working" : bad ? "failed" : ""}`}>{mark(job.what, 15)}</span>
        <span className="name">{job.name}</span>
        <small className="says">{sayWhen(job.when)}</small>
        <small className="since">{soon}</small>
      </button>
      <span className="entry-tools">
        <IconButton label={running ? t(`Detener ${job.name}`, `Stop ${job.name}`) : t(`Ejecutar ahora ${job.name}`, `Run ${job.name} now`)} onClick={() => (running ? stopJob(job.id) : void runJob(job.id))}>
          {running ? <Square size={12} /> : <Play size={13} />}
        </IconButton>
        <IconButton label={t(`Más acciones de ${job.name}`, `More actions for ${job.name}`)} onClick={(e) => void menuBelow(e.currentTarget, entries())}>
          <Ellipsis size={14} />
        </IconButton>
      </span>
    </li>
  );
}

// --- One to write down or to change -------------------------------------------------------------------

const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const timeOf = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

export function JobForm({ job }: { job: Partial<Job> }) {
  const { what, when } = job;
  const project = activeProject();
  const remotes = [...useSettings((s) => s.settings.remotes)].sort(byName);
  const clis = useWorkspace((s) => s.clis);
  useEffect(() => void (useWorkspace.getState().clis || detectAgents(false)), []);
  const agents = (clis ?? []).filter((one) => one.path && takesTask(one.id));
  const [kind, setKind] = useState<What["kind"]>(what?.kind ?? "command");
  const [name, setName] = useState(job.name && what && job.name !== firstLine({ what }) ? job.name : "");
  const [command, setCommand] = useState(what && what.kind !== "agent" ? what.command : "");
  const [remote, setRemote] = useState(what?.kind === "remote" ? what.remote : (remotes[0]?.id ?? ""));
  const [keep, setKeep] = useState(what?.kind === "remote" ? what.keep : false);
  const [agent, setAgent] = useState(what?.kind === "agent" ? what.agent : "");
  const [task, setTask] = useState(what?.kind === "agent" ? what.task : "");
  const [account, setAccount] = useState(what?.kind === "agent" ? what.account : "");
  const [cwd, setCwd] = useState(job.cwd ?? folderInFront());
  const [how, setHow] = useState<When["kind"]>(when?.kind ?? "daily");
  const [soon] = useState(() => (when?.kind === "once" ? when.at : Date.now() + 3_600_000));
  const [day, setDay] = useState(dayOf(soon));
  const [hour, setHour] = useState(timeOf(soon));
  const [time, setTime] = useState(when?.kind === "daily" ? when.time : "09:00");
  const [days, setDays] = useState(when?.kind === "daily" ? when.days : WEEK);
  const [count, setCount] = useState(when?.kind === "every" ? when.count : 10);
  const [unit, setUnit] = useState<Unit>(when?.kind === "every" ? when.unit : "m");
  const [late, setLate] = useState(job.late ?? false);
  const [tell, setTell] = useState(job.tell ?? false);

  const chosen = agents.find((one) => one.id === agent)?.id ?? agents[0]?.id ?? agent;
  const saved = remotes.find((one) => one.id === remote);
  // The holes of a saved one are asked for, and here nobody will be there to answer.
  const prompts = promptsOf(settings().prompts, project?.id).filter((one) => variables(one.command).length === 0);
  const whatNow: What = kind === "command" ? { kind, command: command.trim() } : kind === "remote" ? { kind, remote, command: command.trim(), keep } : { kind, agent: chosen, task: task.trim(), account: accountsOf(chosen).some((one) => one.id === account) ? account : "" };
  // With what it had, it keeps its turn.
  const same = (one: When): When => (when && JSON.stringify(one) === JSON.stringify(when) ? when : one);
  const whenNow = same(how === "once" ? { kind: how, at: new Date(`${day}T${hour}`).getTime() } : how === "daily" ? { kind: how, time, days: WEEK.filter((one) => days.includes(one)) } : { kind: how, count, unit });
  const wrong = wrongWhen(whenNow, Date.now());
  const refused = kind === "remote" && saved && command.trim() ? wrongWith({ ...saved, command: command.trim(), persist: keep }) : null;
  const ready = !wrong && !refused && (kind === "agent" ? !!task.trim() && !!chosen : !!command.trim() && (kind !== "remote" || !!saved));
  const next = wrong ? null : nextAfter(whenNow, Date.now());
  const first = firstLine({ what: whatNow });

  const save = () => {
    if (!ready) return;
    const one: Job = { id: job.id ?? crypto.randomUUID(), name: name.trim() || first, on: true, what: whatNow, cwd, when: whenNow, late, tell };
    saveJob(one);
    openDialog({ type: "jobs" });
  };
  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && (e.preventDefault(), save());
  const back = () => openDialog({ type: "jobs" });
  return (
    <Modal
      title={job.id ? t("Editar lo programado", "Edit what is scheduled") : t("Programar algo", "Schedule something")}
      className="remote command job"
      onClose={close}
      footer={
        <>
          {job.id && (
            <Button kind="quiet" className="apart" onClick={() => (close(), void removeJob(settings().jobs.find((one) => one.id === job.id) as Job))}>
              {t("Quitar", "Remove")}
            </Button>
          )}
          <Button onClick={back}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={!ready} onClick={save}>
            {t("Guardar", "Save")}
          </Button>
        </>
      }
    >
      <Segmented
        label={t("Qué se ejecuta", "What runs")}
        value={kind}
        options={[
          { value: "command", text: t("Un comando", "A command") },
          { value: "remote", text: t("En un servidor", "On a server") },
          ...(hasAgents() || kind === "agent" ? [{ value: "agent" as const, text: t("Un agente", "An agent") }] : []),
        ]}
        onChange={setKind}
      />
      <div className="parts">
        {kind === "command" && <Field label={t("Comando", "Command")}>{(id) => <textarea id={id} autoFocus className="mono" rows={2} spellCheck={false} value={command} placeholder="pnpm test" onChange={(e) => setCommand(e.target.value)} onKeyDown={enter} />}</Field>}
        {kind === "remote" &&
          (remotes.length === 0 ? (
            <p className="empty">
              {t("Primero guarda un servidor.", "Save a server first.")} <Button onClick={() => editRemote()}>{t("Añadir…", "Add…")}</Button>
            </p>
          ) : (
            <>
              <Field label={t("Servidor", "Server")} note={t("Tiene que entrar con clave: nadie estará para escribir la contraseña.", "It has to get in with a key: nobody will be there to write the password.")}>{(id) => <Select id={id} value={saved?.id ?? ""} options={[...(saved ? [] : [{ value: "", label: t("Elige uno", "Choose one") }]), ...remotes.map((one) => ({ value: one.id, label: one.name }))]} onChange={setRemote} />}</Field>
              <Field label={t("Comando", "Command")}>{(id) => <input id={id} className="mono" spellCheck={false} value={command} placeholder="df -h" onChange={(e) => setCommand(e.target.value)} onKeyDown={enter} />}</Field>
              <Switch checked={keep} onChange={setKeep} label={t("Dentro de tmux", "Inside tmux")} note={t("Si se corta la conexión, sigue en el servidor. La próxima vez entra en la misma sesión si aún no acabó.", "If the connection drops, it goes on, on the server. The next time it gets into the same session if it has not ended yet.")} />
            </>
          ))}
        {kind === "agent" && (
          <>
            <Field label={t("Agente", "Agent")}>{(id) => <Select id={id} value={chosen} options={agents.length > 0 ? agents.map((one) => ({ value: one.id, label: one.name })) : [{ value: chosen, label: clis ? t("Ninguno recibe tareas", "None takes tasks") : t("Buscando…", "Looking…") }]} onChange={setAgent} />}</Field>
            <AccountPicker agent={chosen} chosen={account} onChoose={setAccount} />
            {prompts.length > 0 && <Field label={t("Prompt guardado", "Saved prompt")}>{(id) => <Select id={id} value={prompts.find((one) => one.command === task)?.id ?? ""} options={[{ value: "", label: t("Ninguno", "None") }, ...prompts.map((one) => ({ value: one.id, label: one.name }))]} onChange={(id) => setTask(prompts.find((one) => one.id === id)?.command ?? "")} />}</Field>}
            <Field label={t("Tarea", "Task")} note={t("Si pide permiso, te avisa y espera.", "If it asks for permission, it tells you and waits.")}>{(id) => <textarea id={id} rows={4} value={task} placeholder={t("Revisa los cambios de hoy y resume lo que falta.", "Review today's changes and sum up what is missing.")} onChange={(e) => setTask(e.target.value)} onKeyDown={enter} />}</Field>
          </>
        )}
        {kind !== "remote" && (
          <Field label={t("Carpeta", "Folder")}>
            {(id) => (
              <Button id={id} className="folder" title={cwd} onClick={() => void ipc.pickFolder().then((path) => path && setCwd(path))}>
                <FolderOpen size={14} aria-hidden="true" />
                <span>{shortPath(cwd || platform.home)}</span>
              </Button>
            )}
          </Field>
        )}
      </div>
      <h3>{t("Cuándo", "When")}</h3>
      <Segmented
        label={t("Cuándo", "When")}
        value={how}
        options={[
          { value: "once", text: t("Una vez", "Once") },
          { value: "daily", text: t("A una hora", "At a time") },
          { value: "every", text: t("Cada cierto tiempo", "Every so often") },
        ]}
        onChange={setHow}
      />
      <div className="parts">
        {how === "once" && (
          <Field label={t("Día y hora", "Day and time")}>
            {(id) => (
              <span className="beside">
                <input id={id} type="date" min={dayOf(Date.now())} value={day} onChange={(e) => setDay(e.target.value)} />
                <input type="time" aria-label={t("Hora", "Time")} value={hour} onChange={(e) => setHour(e.target.value)} />
              </span>
            )}
          </Field>
        )}
        {how === "daily" && (
          <>
            <Field label={t("Hora", "Time")}>{(id) => <input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
            <div className="field">
              <span>{t("Días", "Days")}</span>
              <span className="days" role="group" aria-label={t("Días", "Days")}>
                {WEEK.map((one) => (
                  <button key={one} type="button" aria-pressed={days.includes(one)} aria-label={dayName(one, "long")} title={dayName(one, "long")} onClick={() => setDays(days.includes(one) ? days.filter((other) => other !== one) : [...days, one])}>
                    {dayName(one)}
                  </button>
                ))}
              </span>
            </div>
          </>
        )}
        {how === "every" && (
          <Stepper label={t("Cada", "Every")} value={count} min={LEAST[unit]} max={MOST} onChange={setCount}>
            <Select
              label={t("Unidad", "Unit")}
              value={unit}
              options={[
                { value: "s", label: t("segundos", "seconds") },
                { value: "m", label: t("minutos", "minutes") },
                { value: "h", label: t("horas", "hours") },
              ]}
              onChange={(to) => (setUnit(to), setCount(Math.max(LEAST[to], count)))}
            />
          </Stepper>
        )}
        {how !== "every" && <Switch checked={late} onChange={setLate} label={t("Si no se pudo a su hora, ejecutarlo al volver", "If it could not run at its time, run it on coming back")} note={t("Porque ConsoleFlow estaba cerrado o el equipo dormía.", "Because ConsoleFlow was closed or the computer was asleep.")} />}
        {kind !== "agent" && <Switch checked={tell} onChange={setTell} label={t("Avisar también cuando termina bien", "Tell me also when it goes well")} note={t("Si falla se avisa siempre.", "If it fails you are always told.")} />}
        <Field label={t("Nombre", "Name")}>{(id) => <input id={id} value={name} placeholder={first || t("cómo quieres llamarlo", "what you want to call it")} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && save()} />}</Field>
      </div>
      <p className={wrong || refused ? "problem" : "dim"} role="status">
        {wrong ?? refused ?? (next !== null && t(`La próxima vez: ${new Date(next).toLocaleString(lang(), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}, en ${inShort(next - Date.now())}.`, `The next time: ${new Date(next).toLocaleString(lang(), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}, in ${inShort(next - Date.now())}.`))}
      </p>
    </Modal>
  );
}
