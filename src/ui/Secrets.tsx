import { KeyRound, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Secret } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { isMac, isWindows, shortPath } from "../lib/platform";
import { useNotices } from "../state/attention";
import { agentOf } from "../state/plans";
import { activePane, confirm, openDialog, toast } from "../state/workspace";
import { Button, Field, IconButton, Item, Modal } from "./bits";
import { tellAgent } from "./files";
import { prepare } from "./Panes";
import { answerableHere, Request } from "./Request";

/** What is used by its name and seen by nobody. The value goes from here to the keychain of the system, and there is no call
 *  that brings it back. */

const close = () => openDialog(null);
const all = () => openDialog({ type: "secrets" });
export const editSecret = (secret: Partial<Secret> = {}) => openDialog({ type: "secret", secret });
const keychain = () => (isMac() ? t("el llavero de macOS", "the macOS keychain") : isWindows() ? t("el Administrador de credenciales de Windows", "the Windows Credential Manager") : t("el llavero del sistema", "the keychain of the system"));

/** How it is used, left where the person is writing: they, or the agent, put the command. */
function take({ name }: Secret) {
  close();
  const pane = activePane();
  if (!pane || pane.remote) return toast(t("Los secretos se usan en una terminal o un agente de este equipo.", "Secrets are used in a terminal or an agent of this computer."));
  if (!agentOf(pane)) return prepare(pane.id, `cf-run --secret ${name} -- `);
  tellAgent(
    t(
      `Para usar el secreto ${name}, ejecuta: cf-run --secret ${name} -- <comando>. El comando lo recibe en la variable de entorno ${name}. No puedes ver su valor, y yo apruebo cada uso.`,
      `To use the secret ${name}, run: cf-run --secret ${name} -- <command>. The command gets it in the environment variable ${name}. You cannot see its value, and I approve each use.`,
    ),
  );
}

export function Secrets() {
  const [secrets, setSecrets] = useState<Secret[] | null>(null);
  useEffect(() => void ipc.secretsList().then(setSecrets, (error) => toast(errorText(error))), []);
  return (
    <Modal
      title={t("Secretos", "Secrets")}
      className="jobs"
      onClose={close}
      footer={
        <Button kind="main" onClick={() => editSecret()}>
          {t("Guardar un secreto…", "Save a secret…")}
        </Button>
      }
    >
      <p className="dim">{t(`Claves que un comando usa por su nombre, sin que el agente ni la terminal vean el valor. Se guardan en ${keychain()}, y cada uso te pide permiso.`, `Keys that a command uses by name, without the agent or the terminal seeing the value. They are kept in ${keychain()}, and each use asks you first.`)}</p>
      {secrets?.length === 0 && <p className="empty">{t("No hay ninguno: una clave de API, una contraseña o un token.", "There are none: an API key, a password or a token.")}</p>}
      {!!secrets?.length && (
        <div className="items">
          {secrets.map((one) => (
            <Item
              key={one.name}
              icon={<KeyRound size={16} aria-hidden="true" />}
              label={<code>{one.name}</code>}
              note={[one.note, one.always.length > 0 && (one.always.length === 1 ? t("1 comando permitido siempre", "1 command always allowed") : t(`${one.always.length} comandos permitidos siempre`, `${one.always.length} commands always allowed`))].filter(Boolean).join(" · ") || undefined}
            >
              <Button aria-label={t(`Usar ${one.name}`, `Use ${one.name}`)} onClick={() => take(one)}>
                {t("Usar", "Use")}
              </Button>
              <IconButton label={t(`Editar ${one.name}`, `Edit ${one.name}`)} onClick={() => editSecret(one)}>
                <Pencil size={14} />
              </IconButton>
            </Item>
          ))}
        </div>
      )}
    </Modal>
  );
}

const PROBLEMS: Record<string, () => string> = {
  BAD_NAME: () => t("Ese nombre no sirve: usa letras, números y «_», sin empezar por un número. Los del sistema, como PATH, tampoco.", "That name will not do: use letters, numbers and “_”, not starting with a number. Nor the ones of the system, such as PATH."),
  TAKEN: () => t("Ya hay uno con ese nombre.", "There is one with that name already."),
  SHORT: () => t("El valor necesita al menos 4 caracteres: uno más corto no se podría tapar.", "The value needs at least 4 characters: a shorter one could not be covered."),
  TOO_LONG: () => t("El sistema no admite un valor tan largo.", "The system does not take such a long value."),
};

export function SecretForm({ secret }: { secret: Partial<Secret> }) {
  const [name, setName] = useState(secret.name ?? "");
  const [note, setNote] = useState(secret.note ?? "");
  const [value, setValue] = useState("");
  const [always, setAlways] = useState(secret.always ?? []);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = !!name.trim() && (!!secret.name || !!value) && !busy;
  const save = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await ipc.secretSave(secret.name ?? null, name.trim(), note, value || null);
      all();
    } catch (error) {
      setProblem(PROBLEMS[errorText(error)]?.() ?? t(`No se pudo guardar: ${errorText(error)}`, `It could not be saved: ${errorText(error)}`));
      setBusy(false);
    }
  };
  const remove = async () => {
    const own = secret.name as string;
    if (await confirm({ title: t(`¿Borrar ${own}?`, `Delete ${own}?`), body: t("Su valor se borra del llavero y no se puede recuperar.", "Its value is deleted from the keychain and cannot be brought back."), action: t("Borrar", "Delete"), danger: true })) await ipc.secretRemove(own).catch((error) => toast(errorText(error)));
    all();
  };
  const forget = (key: string) => void ipc.secretForget(key).then(() => setAlways((now) => now.filter((one) => one.key !== key)), (error) => toast(errorText(error)));
  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), void save());
  return (
    <Modal
      title={secret.name ? t(`Editar ${secret.name}`, `Edit ${secret.name}`) : t("Secreto nuevo", "New secret")}
      className="remote command secret"
      onClose={all}
      footer={
        <>
          {secret.name && (
            <Button kind="quiet" className="apart" onClick={() => void remove()}>
              {t("Borrar", "Delete")}
            </Button>
          )}
          <Button onClick={all}>{t("Cancelar", "Cancel")}</Button>
          <Button kind="main" disabled={!ready} onClick={() => void save()}>
            {t("Guardar", "Save")}
          </Button>
        </>
      }
    >
      <Field label={t("Nombre", "Name")} note={t("La variable con la que lo recibe el comando.", "The variable the command gets it in.")}>
        {(id) => <input id={id} autoFocus={!secret.name} className="mono" value={name} placeholder="API_KEY" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" onChange={(e) => (setName(e.target.value.replace(/[\s-]/g, "_").toUpperCase()), setProblem(""))} onKeyDown={enter} />}
      </Field>
      <Field label={t("Valor", "Value")} note={secret.name ? t("No se puede ver. Escribe otro para reemplazarlo, o déjalo vacío para conservarlo.", "It cannot be seen. Write another one to replace it, or leave it empty to keep it.") : t("Después no se podrá ver, solo reemplazar.", "Afterwards it cannot be seen, only replaced.")}>
        {(id) => <textarea id={id} className="mono hidden-value" rows={value.includes("\n") ? 4 : 1} value={value} placeholder={secret.name ? "••••••••" : ""} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" onChange={(e) => (setValue(e.target.value), setProblem(""))} onKeyDown={(e) => !e.shiftKey && enter(e)} />}
      </Field>
      <Field label={t("Nota (opcional)", "Note (optional)")}>{(id) => <input id={id} value={note} placeholder={t("para qué es", "what it is for")} onChange={(e) => setNote(e.target.value)} onKeyDown={enter} />}</Field>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {always.length > 0 && (
        <div className="always">
          <h3>{t("Permitidos siempre", "Always allowed")}</h3>
          <div className="items">
            {always.map((one) => (
              <Item key={one.key} label={<code>{one.line}</code>} note={shortPath(one.cwd)}>
                <IconButton label={t(`Volver a preguntar por ${one.line}`, `Ask again for ${one.line}`)} onClick={() => forget(one.key)}>
                  <X size={14} />
                </IconButton>
              </Item>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Asked for by something in that terminal, and answered over it: the bell is far from who is looking here. */
export function AskedHere({ id }: { id: string }) {
  const notices = useNotices((s) => s.all);
  return notices.filter((n) => n.sessionId === id && n.origin === "secret" && answerableHere(n)).map((n) => (
    <div key={n.id} className="asked">
      <Request id={n.id} fingerprint={n.fingerprint as string} request={n.request as NonNullable<typeof n.request>} answerable />
    </div>
  ));
}
