import { FolderOpen, KeyRound, Plus, Server } from "lucide-react";
import { useEffect, useState } from "react";
import { filter } from "../lib/fuzzy";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { addressOf, NEW, readSsh, type Remote, wrongWith } from "../lib/remote";
import { byName, connect, editRemote, forgetRemote, lookForSsh, saveRemote, useSsh, withoutSsh } from "../state/remotes";
import { settings } from "../state/settings";
import { openDialog, toast, useWorkspace } from "../state/workspace";
import { Button, Field, IconButton, Modal, Switch } from "./bits";
import { Chooser } from "./Chooser";
import type { Row } from "./palette";

const icon = (One: typeof Server) => <One size={15} aria-hidden="true" />;

/** The saved ones, the ones `ssh` already knows, and any other by typing its address. */
export function Remotes() {
  const [query, setQuery] = useState("");
  const found = useSsh((s) => s.found);
  useEffect(() => void lookForSsh(), []);
  const saved = [...settings().remotes].sort(byName);
  const known = (found?.hosts ?? []).filter((one) => !saved.some((mine) => mine.host === one.alias));
  const typed = readSsh(query);
  const rows: Row[] = [
    ...filter(
      [
        ...saved.map((one) => ({ id: one.id, name: one.name, detail: addressOf(one), group: t("Guardados", "Saved"), icon: icon(Server), remote: one as Omit<Remote, "id"> })),
        ...known.map((one) => ({ id: `known ${one.alias}`, name: one.alias, detail: one.address, group: t("De ~/.ssh/config", "From ~/.ssh/config"), icon: icon(KeyRound), remote: { ...NEW, name: one.alias, host: one.alias } })),
      ],
      query,
      (row) => `${row.name} ${row.detail}`,
    ).map(({ remote, ...row }) => ({ ...row, run: ({ meta }: { meta: boolean }) => (meta ? editRemote(remote) : void connect(remote)) })),
  ];
  const fresh: Row = { id: "new", name: t("Conexión nueva…", "New connection…"), icon: icon(Plus), run: () => editRemote(typed ?? {}) };
  if (query.trim()) {
    const direct: Row | null = typed && {
      id: "typed",
      name: t(`Conectar con ${addressOf(typed)}`, `Connect to ${addressOf(typed)}`),
      icon: icon(Server),
      run: ({ meta }) => {
        if (meta) return editRemote(typed);
        void connect(typed);
        toast(t("Esta conexión no está guardada.", "This connection is not saved."), { label: t("Guardar…", "Save…"), run: () => editRemote(typed, useWorkspace.getState().tabs.find((tab) => tab.id === useWorkspace.getState().active)?.focused) });
      },
    };
    // A single word is more likely the name of one there is than a server to call.
    if (direct) rows.splice(/[@.:]|^ssh\s/.test(query.trim()) ? 0 : rows.length, 0, direct);
    rows.push(fresh);
  } else rows.unshift(fresh);
  const missing = found !== null && !found.program;
  return (
    <Chooser
      title={t("Conectar a un servidor por SSH", "Connect to a server over SSH")}
      placeholder={t("Elige uno, o escribe usuario@servidor", "Choose one, or type user@server")}
      rows={missing ? [] : rows}
      onQuery={setQuery}
      empty={missing ? withoutSsh() : t("Nada coincide.", "Nothing matches.")}
      footer={<p className="hint">{t("↩ se conecta · ⌘/Ctrl ↩ edita antes · la contraseña se pide en la terminal y no se guarda", "↩ connects · ⌘/Ctrl ↩ edits first · the password is asked for in the terminal and is not kept")}</p>}
    />
  );
}

/** One to write down. What nearly nobody needs is folded, unless it is in use. */
export function RemoteForm({ remote, pane }: { remote: Partial<Remote>; pane?: string }) {
  const [one, setOne] = useState<Omit<Remote, "id">>({ ...NEW, ...remote });
  const [problem, setProblem] = useState<string | null>(null);
  const [more] = useState(Boolean(one.jump || one.tunnels || one.command || one.forwardAgent || !one.keepAlive));
  const saved = settings().remotes.find((other) => other.id === remote.id);
  const change = (next: Partial<Remote>) => (setProblem(null), setOne((was) => ({ ...was, ...next })));
  const close = () => openDialog(null);
  const text = (key: "name" | "host" | "user" | "port" | "key" | "jump" | "command", rest: React.InputHTMLAttributes<HTMLInputElement> = {}) => (id: string) => (
    <input id={id} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={one[key]} onChange={(e) => change({ [key]: e.target.value })} {...rest} />
  );
  const keep = (then: "save" | "connect") => {
    const trimmed = Object.fromEntries(Object.entries(one).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value])) as Omit<Remote, "id">;
    const wrong = wrongWith(trimmed);
    if (wrong) return setProblem(wrong);
    const done: Remote = { ...trimmed, id: saved?.id ?? crypto.randomUUID(), name: trimmed.name || addressOf(trimmed) };
    // The session it was written down for is one of its own from now on.
    if (pane) useWorkspace.setState((s) => (s.panes[pane]?.remote ? { panes: { ...s.panes, [pane]: { ...s.panes[pane], remote: { ...s.panes[pane].remote, id: done.id, at: addressOf(done), persist: done.persist || undefined } } } } : {}));
    saveRemote(done);
    close();
    if (then === "connect") void connect(done);
    else toast(t(`Se guardó «${done.name}».`, `“${done.name}” was saved.`));
  };
  return (
    <Modal
      title={saved ? t("Editar la conexión", "Edit the connection") : t("Conexión nueva", "New connection")}
      className="remote"
      onClose={close}
      footer={
        <>
          {saved && (
            <Button kind="quiet" className="apart" onClick={() => (close(), forgetRemote(saved))}>
              {t("Quitar", "Remove")}
            </Button>
          )}
          {/* With its session already open there is nothing to connect. */}
          {!pane && <Button onClick={() => keep("save")}>{t("Guardar", "Save")}</Button>}
          <Button kind="main" onClick={() => keep(pane ? "save" : "connect")}>
            {pane ? t("Guardar", "Save") : t("Guardar y conectar", "Save and connect")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => (e.preventDefault(), keep(pane ? "save" : "connect"))}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement) || e.target.type === "checkbox") return;
          e.preventDefault();
          keep(pane ? "save" : "connect");
        }}
      >
        <Field label={t("Servidor", "Server")}>
          {(id) => (
            <div className="host">
              {text("host", {
                autoFocus: true,
                placeholder: "servidor.example.com",
                // A whole address, or the command that somebody sent, falls into its fields.
                onBlur: () => {
                  const whole = /[@\s]|^ssh:|:\d+$/.test(one.host.trim()) && readSsh(one.host);
                  if (whole) change({ host: whole.host, user: whole.user || one.user, port: whole.port || one.port, key: whole.key || one.key, jump: whole.jump || one.jump, tunnels: whole.tunnels || one.tunnels });
                },
              })(id)}
              {text("port", { "aria-label": t("Puerto", "Port"), placeholder: "22", inputMode: "numeric", className: "port" })("")}
            </div>
          )}
        </Field>
        <Field label={t("Usuario", "User")}>{text("user", { placeholder: t("el mismo de este equipo", "the same as on this computer") })}</Field>
        <Field label={t("Nombre", "Name")}>{text("name", { placeholder: one.host || t("cómo quieres llamarlo", "what you want to call it") })}</Field>
        <Field label={t("Clave privada", "Private key")} note={t("Vacía para usar las tuyas de siempre o la contraseña.", "Empty to use your usual ones or the password.")}>
          {(id) => (
            <div className="host">
              {text("key", { placeholder: "~/.ssh/id_ed25519", className: "mono" })(id)}
              <IconButton label={t("Elegir la clave", "Choose the key")} onClick={() => void ipc.pickFile().then((path) => path && change({ key: path }))}>
                <FolderOpen size={15} />
              </IconButton>
            </div>
          )}
        </Field>
        <Switch checked={one.persist ?? false} onChange={(persist) => change({ persist })} label={t("Mantener la sesión en el servidor", "Keep the session on the server")} note={t("Si se corta la conexión, lo que corre sigue ahí y al reconectar lo encuentras igual. Necesita tmux en el servidor.", "If the connection is cut, what runs goes on there, and on reconnecting you find it as it was. It needs tmux on the server.")} />
        <details open={more}>
          <summary>{t("Más opciones", "More options")}</summary>
          <Field label={t("Pasar por", "Go through")} note={t("Un servidor intermedio.", "A jump server.")}>{text("jump", { placeholder: "usuario@puente.example.com" })}</Field>
          <Field label={t("Túneles", "Tunnels")} note={t("Uno por línea. Con R delante, desde el servidor; D 1080 es un proxy.", "One per line. With R before it, from the server; D 1080 is a proxy.")}>
            {(id) => <textarea id={id} className="mono" rows={2} spellCheck={false} placeholder="8080:localhost:80" value={one.tunnels} onChange={(e) => change({ tunnels: e.target.value })} />}
          </Field>
          <Field label={t("Comando", "Command")} note={t("En lugar del shell. La sesión acaba con él.", "Instead of the shell. The session ends with it.")}>{text("command", { placeholder: "tmux new -A -s main", className: "mono" })}</Field>
          <Switch checked={one.keepAlive} onChange={(keepAlive) => change({ keepAlive })} label={t("Mantener viva la conexión", "Keep the connection alive")} note={t("Avisa cada 30 segundos, para que no la corten por estar quieta.", "Says so every 30 seconds, so that it is not cut for being idle.")} />
          <Switch checked={one.forwardAgent} onChange={(forwardAgent) => change({ forwardAgent })} label={t("Prestar mis claves al servidor", "Lend my keys to the server")} note={t("Para saltar a otros desde él. Solo en servidores de confianza.", "To go on to others from it. Only on servers you trust.")} />
        </details>
      </form>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Modal>
  );
}
