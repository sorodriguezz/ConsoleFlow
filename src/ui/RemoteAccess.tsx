import { Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { t } from "../lib/i18n";
import { type Access, errorText, ipc, type RemoteAddress } from "../lib/ipc";
import { baseName } from "../lib/platform";
import { addDevice, kick, readDevices, removeDevice, renewRemote, startRemote, stopRemote, useRemote } from "../state/remote";
import { useSettings } from "../state/settings";
import { paneTitle, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Button, Field, Group, IconButton, Item } from "./bits";
import type { Entry } from "./Menu";
import { Select } from "./Select";

/** Why it could not be, as a person would say it. */
function why(said: string) {
  if (/address already in use|os error (48|98|10048)\b/i.test(said)) return t("Otro programa usa ese puerto. Elige otro.", "Another program is using that port. Choose another one.");
  if (/assign requested address|not valid in its context|os error (49|99|10049)\b/i.test(said)) return t("Esa dirección ya no es de este equipo. Elige otra.", "That address is no longer of this computer. Choose another one.");
  if (/^Invalid IPv4|^Use a local IPv4/.test(said)) return t("Elige una dirección de la lista y un puerto entre 1024 y 65535.", "Choose an address from the list and a port from 1024 to 65535.");
  if (/^Invalid SSH public key|^Use Ed25519/.test(said)) return t("Esa no es una clave pública Ed25519. Empieza por «ssh-ed25519».", "That is not an Ed25519 public key. It starts with “ssh-ed25519”.");
  if (/^There is one with that name/.test(said)) return t("Ya hay un dispositivo con ese nombre.", "There is already a device with that name.");
  if (/^That key is already/.test(said)) return t("Esa clave ya es de otro dispositivo de la lista.", "That key is already of another device of the list.");
  if (/^Too many devices/.test(said)) return t("Caben 10 dispositivos. Quita uno antes.", "There is room for 10 devices. Remove one first.");
  if (/^Select 1–32/.test(said)) return t("Elige entre 1 y 32 terminales.", "Choose from 1 to 32 terminals.");
  return said;
}
const KINDS = {
  tailscale: () => "Tailscale",
  vpn: () => "VPN",
  local: () => t("red local", "local network"),
  virtual: () => t("red virtual", "virtual network"),
  self: () => t("solo este equipo", "this computer only"),
};
const ORDER = Object.keys(KINDS);
const accesses = (): Record<Access, string> => ({ read: t("Solo lectura", "Read only"), answer: t("Responder", "Answer"), control: t("Control", "Control") });
const clockOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** Its folder and what it is: an untitled one is called as its folder, and two of them would be the same. */
const nameOf = (id: string) => {
  const pane = useWorkspace.getState().panes[id];
  if (!pane) return "";
  const folder = baseName(pane.cwd);
  const title = paneTitle(pane, terms.get(id)?.snapshot().title ?? "");
  return `${folder} / ${title === folder ? pane.profile.name : title}`;
};

/** What is done from the mark above, without opening the settings. */
export function accessMenu(settings: () => void): Entry[] {
  const { guests, until, expired } = useRemote.getState();
  return [
    ...[...new Set(guests.map((one) => one.device))].map((device) => ({ label: t(`Expulsar a ${device}`, `Send ${device} away`), danger: true, run: () => void kick(device) })),
    ...(guests.length ? (["-"] as const) : []),
    ...(until ? [{ label: expired ? t("Permitir escribir otra vez", "Allow typing again") : t(`Renovar el tiempo (hasta las ${clockOf(until)})`, `Renew the time (until ${clockOf(until)})`), run: () => void renewRemote() }] : []),
    { label: t("Ver el acceso SSH…", "See SSH access…"), run: settings },
    { label: t("Detener SSH", "Stop SSH"), danger: true, run: () => void stopRemote() },
  ];
}

export function RemotePart() {
  const { server, busy } = useRemote();
  const [error, setError] = useState("");
  useEffect(() => void readDevices().catch((e) => setError(errorText(e))), []);
  const attempt = async (what: () => Promise<unknown>) => {
    setError("");
    try {
      await what();
      return true;
    } catch (e) {
      setError(why(errorText(e)));
      return false;
    }
  };
  const problem = error && <p className="problem" role="alert">{error}</p>;
  return (
    <>
      {server && <Running attempt={attempt} />}
      <Devices attempt={attempt} disabled={busy} />
      {!server && <Starting attempt={attempt} />}
      {problem}
    </>
  );
}
type Attempt = (what: () => Promise<unknown>) => Promise<boolean>;

function Running({ attempt }: { attempt: Attempt }) {
  const { server, guests, choices, until, expired, busy } = useRemote();
  const panes = useWorkspace((s) => s.panes);
  const names = accesses();
  if (!server) return null;
  return (
    <>
      <Group title={t("Servidor activo", "Server running")} note={t("Comprueba la huella en el teléfono antes de aceptar. Ctrl+] vuelve al menú. Salir de la aplicación corta el acceso.", "Check this fingerprint on the phone before accepting. Ctrl+] returns to the menu. Quitting the app ends access.")}>
        <Item label={`consoleflow@${server.address}`} note={<span className="fingerprint">{server.fingerprint}</span>}>
          <Button kind="danger" disabled={busy} onClick={() => void attempt(stopRemote)}>{t("Detener SSH", "Stop SSH")}</Button>
        </Item>
        {until > 0 && (
          <Item label={expired ? t("Ya no se puede escribir desde fuera", "Typing from outside is over") : t(`Se puede escribir hasta las ${clockOf(until)}`, `Typing is allowed until ${clockOf(until)}`)} note={t("Después solo se mira. Renovarlo no interrumpe nada.", "After that it is only watching. Renewing it interrupts nothing.")}>
            <Button onClick={() => void attempt(renewRemote)}>{t("Renovar", "Renew")}</Button>
          </Item>
        )}
      </Group>
      <Group title={t("Conectados", "Connected")}>
        {guests.length === 0 && <Item label={t("Nadie todavía.", "Nobody yet.")} />}
        {guests.map((one) => (
          <Item key={one.session} icon={<Smartphone size={15} />} label={one.device} note={[one.ip, one.looking && t(`mira ${nameOf(one.looking)}`, `looking at ${nameOf(one.looking)}`)].filter(Boolean).join(" · ")}>
            <Button onClick={() => void attempt(() => kick(one.device))}>{t("Expulsar", "Send away")}</Button>
          </Item>
        ))}
      </Group>
      <Group title={t("Compartidas", "Shared")}>
        {choices.map((p, i) => (
          <Item key={p.id} label={`${i + 1} · ${p.label}`} note={names[p.access]}>
            {!panes[p.id] && t("Cerrada", "Closed")}
          </Item>
        ))}
      </Group>
    </>
  );
}

function Starting({ attempt }: { attempt: Attempt }) {
  const { busy, devices } = useRemote();
  const { sshIp, sshPort, sshMinutes } = useSettings((s) => s.settings);
  const set = useSettings((s) => s.set);
  const panes = useWorkspace((s) => s.panes);
  const [access, setAccess] = useState<Record<string, Access | "off">>({});
  const [found, setFound] = useState<RemoteAddress[]>([]);
  // A VPN that is turned on while this is open is seen on coming back to the window.
  useEffect(() => {
    const look = () => void ipc.remoteAddresses().then(setFound).catch(() => {});
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  // A terminal that ends while this is open is no longer one to share.
  const ids = Object.keys(panes).join();
  const running = useSyncExternalStore(
    useCallback((heard: () => void) => {
      const stop = ids.split(",").flatMap((id) => terms.get(id)?.subscribe(heard) ?? []);
      return () => stop.forEach((one) => one());
    }, [ids]),
    () => ids.split(",").filter((id) => terms.get(id)?.snapshot().phase === "running").join(),
  );

  const addresses = [...found].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const ip = addresses.some((one) => one.ip === sshIp) ? sshIp : (addresses[0]?.ip ?? "");
  const names = accesses();
  const live = Object.values(panes).filter((p) => !p.job && running.split(",").includes(p.id));
  const choices = live.flatMap((p) => {
    const chosen = access[p.id] ?? "off";
    return chosen === "off" ? [] : [{ id: p.id, label: nameOf(p.id), access: chosen }];
  });
  const missing = !devices.length ? t("Añade antes un dispositivo.", "Add a device first.") : !choices.length ? t("Elige al menos una terminal.", "Choose at least one terminal.") : !ip ? t("Este equipo no tiene ninguna red privada.", "This computer has no private network.") : "";
  return (
    <>
      <Group title={t("Conexión", "Connection")} note={t("Para usarlo fuera de casa, activa una VPN como Tailscale en los dos equipos y elige su dirección. No abras este puerto a Internet.", "To use it away from home, turn on a VPN such as Tailscale on both and choose its address. Do not open this port to the Internet.")}>
        <Field label={t("Dirección", "Address")}>
          {(id) => <Select id={id} value={ip} options={addresses.map((one) => ({ value: one.ip, label: `${one.ip} · ${KINDS[one.kind]()}` }))} onChange={(value) => set("sshIp", value)} />}
        </Field>
        <Field label={t("Puerto TCP", "TCP port")}>{(id) => <input id={id} type="number" min={1024} max={65535} value={sshPort || ""} onChange={(e) => set("sshPort", Math.min(65535, Math.max(0, Math.trunc(Number(e.target.value)) || 0)))} />}</Field>
        <Field label={t("Se puede escribir durante", "Typing is allowed for")} note={t("Después solo se mira, hasta que lo renueves aquí.", "After that it is only watching, until you renew it here.")}>
          {(id) => (
            <Select
              id={id}
              value={String(sshMinutes)}
              options={[
                { value: "30", label: t("30 minutos", "30 minutes") },
                { value: "120", label: t("2 horas", "2 hours") },
                { value: "480", label: t("8 horas", "8 hours") },
                { value: "0", label: t("Hasta detenerlo", "Until it is stopped") },
              ]}
              onChange={(value) => set("sshMinutes", Number(value))}
            />
          )}
        </Field>
      </Group>
      <Group title={t("Terminales", "Terminals")} note={t("Se comparte lo que hay en la pantalla y su historial, incluidos posibles secretos. «Responder» escribe a un agente sin poder cerrarlo, pero un agente puede ejecutar lo que le pidas. «Control» es tu teclado, con tus permisos.", "What is on the screen and its history is shared, including possible secrets. “Answer” types to an agent without being able to end it, but an agent can run what you ask for. “Control” is your keyboard, with your privileges.")}>
        {live.length === 0 && <Item label={t("Abre una terminal para compartirla.", "Open a terminal to share it.")} />}
        {live.map((p) => (
          <Field key={p.id} label={nameOf(p.id)}>
            {(id) => (
              <Select<Access | "off">
                id={id}
                value={access[p.id] ?? "off"}
                // Only when the process is the agent itself: behind one that was typed in a shell there is the shell.
                options={[{ value: "off", label: t("Privada", "Private") }, { value: "read", label: names.read }, ...(p.agent ? [{ value: "answer" as const, label: names.answer }] : []), { value: "control", label: names.control }]}
                onChange={(value) => setAccess({ ...access, [p.id]: value })}
              />
            )}
          </Field>
        ))}
      </Group>
      <div className="start-access">
        <Button kind="main" disabled={busy || missing !== "" || sshPort < 1024} onClick={() => void attempt(() => startRemote(ip, sshPort, choices))}>{t("Iniciar SSH", "Start SSH")}</Button>
        {missing && <small>{missing}</small>}
      </div>
    </>
  );
}

function Devices({ attempt, disabled }: { attempt: Attempt; disabled: boolean }) {
  const { devices } = useRemote();
  const [adding, setAdding] = useState<{ name: string; key: string } | null>(null);
  const add = async () => {
    if (adding && (await attempt(() => addDevice(adding.name.trim(), adding.key.trim())))) setAdding(null);
  };
  return (
    <Group title={t("Dispositivos", "Devices")} note={t("Los que pueden entrar mientras SSH está activo, con el usuario consoleflow. En Termius crea una clave Ed25519 y pega aquí la parte pública.", "The ones that can come in while SSH is running, with the user consoleflow. In Termius create an Ed25519 key and paste its public part here.")}>
      {devices.map((one) => (
        <Item key={one.name} icon={<Smartphone size={15} />} label={one.name} note={<span className="fingerprint">{one.fingerprint}</span>}>
          <IconButton label={t(`Quitar ${one.name}`, `Remove ${one.name}`)} disabled={disabled} onClick={() => void attempt(() => removeDevice(one.name))}><X size={14} /></IconButton>
        </Item>
      ))}
      {adding ? (
        <>
          <Field label={t("Nombre", "Name")}>{(id) => <input id={id} autoFocus maxLength={40} value={adding.name} placeholder="iPhone" onChange={(e) => setAdding({ ...adding, name: e.target.value })} />}</Field>
          <Field label={t("Clave pública Ed25519", "Ed25519 public key")}>{(id) => <input id={id} autoComplete="off" spellCheck={false} value={adding.key} placeholder="ssh-ed25519 AAAA…" onChange={(e) => setAdding({ ...adding, key: e.target.value })} />}</Field>
          <div className="item add-device">
            <Button kind="quiet" onClick={() => setAdding(null)}>{t("Cancelar", "Cancel")}</Button>
            <Button kind="main" disabled={!adding.name.trim() || !adding.key.trim()} onClick={() => void add()}>{t("Añadir", "Add")}</Button>
          </div>
        </>
      ) : (
        <Item label={devices.length ? "" : t("Ninguno todavía.", "None yet.")}>
          <Button onClick={() => setAdding({ name: "", key: "" })}>{t("Añadir un dispositivo…", "Add a device…")}</Button>
        </Item>
      )}
    </Group>
  );
}
