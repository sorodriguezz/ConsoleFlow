import { Check, ChevronDown, Ellipsis, Gauge, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Plan } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { amountOf, amountText, limitName, type LimitShows, mainWindows } from "../lib/usage";
import { addAccount, agentName, inUse, removeAccount, renameAccount, useAccountFrom } from "../state/accounts";
import { agentOf } from "../state/plans";
import { settings, useSettings } from "../state/settings";
import { accountOf, accountsOf, currentOf, hasMany, nameOf, PLURAL } from "../state/whose";
import { askText, confirm, openDialog, type Pane, splitPane, toast, useWorkspace } from "../state/workspace";
import { Button, Field, Modal } from "./bits";
import { AgentMark } from "./Marks";
import { type Entry, menuBelow } from "./Menu";
import { Limits } from "./Usage";

const planOf = (agent: string, account: string) => settings().plans.find((plan) => plan.id === agent && plan.account === account);
const readings = (plan: Plan | undefined, shows: LimitShows) =>
  plan ? mainWindows(plan).map((limit) => `${limitName(limit)}: ${amountText(Math.round(amountOf(limit.used, shows)), shows)}`) : [];
const leftText = (agent: string, account: string) => readings(planOf(agent, account), settings().limitShows).map((text) => ` · ${text}`).join("");

const rename = async (agent: string, id: string) => {
  const name = await askText({ title: t("Nombre de la cuenta", "Account name"), label: t("Nombre", "Name"), value: nameOf(agent, id), action: t("Guardar", "Save") });
  if (name?.trim()) renameAccount(agent, id, name.trim());
};
const remove = async (agent: string, id: string) => {
  const name = nameOf(agent, id);
  if (inUse(agent, id)) return toast(t(`«${name}» está en uso en una terminal abierta. Ciérrala antes de quitarla.`, `“${name}” is in use in an open terminal. Close it before removing it.`));
  const yes = await confirm({
    title: t(`¿Quitar «${name}»?`, `Remove “${name}”?`),
    body: t("Se cierra su sesión en este equipo, y las conversaciones que tuvo aquí van a la Papelera. La cuenta sigue existiendo.", "It is signed out on this computer, and the conversations it had here go to the trash. The account itself goes on."),
    action: t("Quitar", "Remove"),
    danger: true,
  });
  if (yes) await removeAccount(agent, id).catch((error) => toast(errorText(error)));
};
const entries = (agent: string, id: string): Entry[] => [
  { label: t("Cambiar nombre…", "Rename…"), run: () => void rename(agent, id) },
  // The main one is the user's own, from before this app.
  ...(id ? ["-" as const, { label: t("Quitar de ConsoleFlow…", "Remove from ConsoleFlow…"), danger: true, run: () => void remove(agent, id) }] : []),
];

/** The accounts of an agent over its ring: how much each has left, and which one is used from now on. */
export function AccountList({ agent, at, onClose }: { agent: string; at: { left: number; bottom: number }; onClose: () => void }) {
  useSettings((s) => s.settings);
  const box = useRef<HTMLDivElement>(null);
  const now = currentOf(agent);
  const all = accountsOf(agent);
  const many = all.length > 1;
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"], button')?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    const away = (e: Event) => {
      const on = e.target instanceof Element ? e.target : null;
      // Its ring puts it away by itself, and what its menus do is part of it.
      if (!on?.closest(".accounts, .menu, .plan-left")) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  });
  const leave = (run: () => void) => () => {
    onClose();
    run();
  };
  return createPortal(
    <div
      ref={box}
      className="accounts"
      role="dialog"
      aria-label={t(`Cuentas de ${agentName(agent)}`, `Accounts of ${agentName(agent)}`)}
      style={{ left: at.left, bottom: at.bottom, maxHeight: `calc(100vh - ${at.bottom + 8}px)` }}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (e.key === "Escape") onClose();
        else if (by) {
          const every = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
          every[(every.indexOf(document.activeElement as HTMLElement) + by + every.length) % every.length]?.focus();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <h4>
        <AgentMark agent={agent} size={16} />
        {agentName(agent)}
      </h4>
      <div role={many ? "radiogroup" : undefined} aria-label={many ? t("Cuenta", "Account") : undefined}>
        {all.map(({ id, name }) => {
          const plan = planOf(agent, id);
          const kind = plan?.plan && plan.plan[0].toUpperCase() + plan.plan.slice(1);
          const inside = (
            <>
              <span className="row">
                <b className="name">{many ? name : (kind ?? name)}</b>
                {many && kind && <small>{kind}</small>}
                {many && id === now && <Check size={14} />}
              </span>
              {plan ? <Limits plan={plan} /> : <small>{t("Aún no se sabe cuánto le queda.", "How much it has left is not known yet.")}</small>}
            </>
          );
          return (
            <div key={id} className={`account ${many && id === now ? "on" : ""}`}>
              {many ? (
                <button type="button" role="radio" aria-checked={id === now} aria-label={`${name}${leftText(agent, id)}`} onClick={leave(() => useAccountFrom(agent, id))}>
                  {inside}
                </button>
              ) : (
                <div>{inside}</div>
              )}
              {many && (
                <button type="button" className="icon" aria-label={t(`Más acciones de ${name}`, `More actions for ${name}`)} onClick={(e) => void menuBelow(e.currentTarget, entries(agent, id))}>
                  <Ellipsis size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {many && <p className="dim">{t("La elegida se usa en lo que abras desde ahora.", "The chosen one is used in what you open from now on.")}</p>}
      <hr />
      {PLURAL.includes(agent) && (
        <button type="button" className="item" onClick={leave(() => openDialog({ type: "account", agent }))}>
          <Plus size={15} />
          {t("Agregar otra cuenta…", "Add another account…")}
        </button>
      )}
      <button type="button" className="item" onClick={leave(() => openDialog({ type: "usage" }))}>
        <Gauge size={15} />
        {t("Ver todo el consumo", "See all the usage")}
      </button>
    </div>,
    document.body,
  );
}

/** The account of the agent in a terminal. It cannot change while it is open: another one is opened. */
export function AccountChip({ pane }: { pane: Pane }) {
  useSettings((s) => s.settings.accounts);
  const agent = agentOf(pane);
  if (!agent || !hasMany(agent)) return null;
  const mine = accountOf(pane, agent);
  const others = accountsOf(agent).filter((one) => one.id !== mine);
  const open = (id: string) => {
    const accounts = { ...pane.accounts, [agent]: id };
    const cli = useWorkspace.getState().clis?.find((one) => one.id === agent);
    // Typed in a shell, there is no agent of the app to repeat: it is started from where it is.
    const profile = pane.agent || !cli?.path ? pane.profile : { name: cli.name, program: cli.path, args: [], env: [] };
    void splitPane("row", { cwd: pane.cwd, profile, agent: pane.agent ?? (cli?.path ? agent : null), accounts }, pane.id);
  };
  return (
    <button
      type="button"
      className="account-chip"
      title={t("Cuenta de esta sesión. Una sesión abierta no cambia de cuenta.", "Account of this session. An open session does not change its account.")}
      onClick={(e) => void menuBelow(e.currentTarget, others.map(({ id, name }) => ({ label: t(`Abrir otra con ${name}`, `Open another with ${name}`) + leftText(agent, id), run: () => open(id) })))}
    >
      <span className="name">{nameOf(agent, mine)}</span>
      <ChevronDown size={12} />
    </button>
  );
}

/** Which one a new agent uses, only for it. */
export function AccountPicker({ agent, chosen, onChoose }: { agent: string; chosen: string; onChoose: (id: string) => void }) {
  const { plans, limitShows } = useSettings((s) => s.settings);
  if (!hasMany(agent)) return null;
  return (
    <Field label={t("Cuenta", "Account")} note={t("Solo para esta sesión: no cambia la que usas siempre.", "Only for this session: the one you always use stays.")}>
      {(field) => (
        <div id={field} className="account-picker" role="radiogroup" aria-label={t("Cuenta", "Account")}>
          {accountsOf(agent).map(({ id, name }) => {
            const plan = plans.find((plan) => plan.id === agent && plan.account === id);
            const kind = plan?.plan;
            const limits = readings(plan, limitShows);
            return (
              <button key={id} type="button" role="radio" aria-checked={id === chosen} onClick={() => onChoose(id)}>
                <span className="name">{name}</span>
                {kind && <small>{kind[0].toUpperCase() + kind.slice(1)}</small>}
                {limits.length > 0 && <small className="used">{limits.map((text, index) => <span key={index}>{text}</span>)}</small>}
              </button>
            );
          })}
        </div>
      )}
    </Field>
  );
}

/** A name, and its agent does the rest in the browser. */
export function AddAccount({ agent }: { agent: string }) {
  const [name, setName] = useState("");
  const [share, setShare] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState("");
  const id = useRef(crypto.randomUUID());
  const gone = useRef(false);
  const close = () => {
    gone.current = true;
    void ipc.accountGiveUp(id.current);
    openDialog(null);
  };
  // Another dialog may take its place without anybody closing this one.
  useEffect(() => {
    gone.current = false;
    return () => void ((gone.current = true), ipc.accountGiveUp(id.current));
  }, []);
  const taken = accountsOf(agent).some((one) => one.name.toLowerCase() === name.trim().toLowerCase());
  const start = async () => {
    setProblem("");
    setWaiting(true);
    try {
      const done = await addAccount(id.current, agent, name.trim(), share);
      if (!gone.current && done) openDialog(null);
      else setWaiting(false);
    } catch (error) {
      if (gone.current) return;
      const why = String(error);
      setProblem(why.includes("TIMED_OUT") ? t("Pasaron diez minutos sin que terminara. Inténtalo de nuevo.", "Ten minutes went by without an end. Try again.") : why.includes("NO_AGENT") ? t("Ese agente ya no está en este equipo.", "That agent is no longer on this computer.") : t(`No se pudo iniciar sesión: ${errorText(error)}`, `It could not sign in: ${errorText(error)}`));
      setWaiting(false);
    }
  };
  return (
    <Modal
      title={t(`Agregar una cuenta de ${agentName(agent)}`, `Add an account of ${agentName(agent)}`)}
      className="small"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("Cancelar", "Cancel")}</Button>
          {!waiting && (
            <Button kind="main" disabled={!name.trim() || taken} onClick={() => void start()}>
              {t("Iniciar sesión", "Sign in")}
            </Button>
          )}
        </>
      }
    >
      {waiting ? (
        <div className="signing-in" role="status">
          <i />
          <b>{t("Termina en tu navegador", "Finish in your browser")}</b>
          <small>{t(`${agentName(agent)} abre la página para iniciar sesión. Esto se cierra solo cuando acabes.`, `${agentName(agent)} opens the page to sign in. This closes by itself when you are done.`)}</small>
        </div>
      ) : (
        <>
          <Field label={t("Nombre", "Name")} note={taken ? t("Ya hay una con ese nombre.", "There is already one with that name.") : undefined}>
            {(field) => <input id={field} value={name} maxLength={40} placeholder={t("Personal, Trabajo, Cliente…", "Personal, Work, Client…")} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && !taken && void start()} />}
          </Field>
          <label className="check">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            <span>
              {t("Usar mis instrucciones, skills y ajustes de siempre", "Use my usual instructions, skills and settings")}
              <small>{t("Si no, esta cuenta empieza desde cero.", "Otherwise this account starts from nothing.")}</small>
            </span>
          </label>
          <p className="dim">{t(`Inicias sesión en el propio ${agentName(agent)}. ConsoleFlow no ve ni guarda tu contraseña.`, `You sign in with ${agentName(agent)} itself. ConsoleFlow does not see or keep your password.`)}</p>
          {problem && <p className="problem">{problem}</p>}
        </>
      )}
    </Modal>
  );
}
