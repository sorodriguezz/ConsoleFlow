import { useState } from "react";
import type { Notice, ToolRequest } from "../lib/contracts";
import { t } from "../lib/i18n";
import { errorText, ipc } from "../lib/ipc";
import { shortPath } from "../lib/platform";
import { toast } from "../state/workspace";
import { Button } from "./bits";
import { Diff } from "./Diff";

const TOOLS: Record<string, () => string> = {
  edit: () => t("Modificar archivos", "Change files"),
  Edit: () => t("Modificar un archivo", "Change a file"),
  Write: () => t("Escribir un archivo", "Write a file"),
  command: () => t("Ejecutar un comando", "Run a command"),
  execute: () => t("Ejecutar un comando", "Run a command"),
  Bash: () => t("Ejecutar un comando", "Run a command"),
  WebFetch: () => t("Abrir una dirección", "Open an address"),
  secret: () => t("Usar un secreto", "Use a secret"),
  permissions: () => t("Ampliar sus permisos", "Widen its permissions"),
};
export const toolName = (tool: string) => TOOLS[tool]?.() ?? tool;

/**
 * Exactly what an agent wants to do, and the answer. The fingerprint of what is on screen travels with
 * it: if the action is another by then, the answer does nothing.
 */
export function Request({ id, fingerprint, request, who, answerable }: { id: string; fingerprint: string; request: ToolRequest; who?: string; answerable: boolean }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const answer = (approval: Parameters<typeof ipc.noticeAnswer>[2]) => {
    setBusy(true);
    ipc.noticeAnswer(id, fingerprint, approval).catch((error) => {
      setBusy(false);
      toast(errorText(error));
    });
  };
  const long = request.action.length > 600;
  const secret = request.tool === "secret" ? (request.arguments as { secrets: string[]; program: string; changed: boolean }) : null;
  return (
    <section className="request" aria-label={t("Solicitud de permiso", "Permission request")}>
      <header>
        <strong>{toolName(request.tool)}</strong>
        {who && <span className="dim">{who}</span>}
      </header>
      <pre className="action">{long && !all ? `${request.action.slice(0, 600)}…` : request.action}</pre>
      {long && (
        <button type="button" className="link" onClick={() => setAll(!all)}>
          {all ? t("Ver menos", "Show less") : t(`Ver completo (${request.action.length} caracteres)`, `Show all (${request.action.length} characters)`)}
        </button>
      )}
      {request.reason && <p>{request.reason}</p>}
      {secret && (
        <p>
          {t("Recibirá el valor de ", "It will get the value of ")}
          <code>{secret.secrets.join(", ")}</code>. {t("Permítelo solo si sabes qué hace.", "Allow it only if you know what it does.")}
        </p>
      )}
      {secret?.changed && <p className="problem">{t("Lo permitiste siempre, pero desde entonces cambió algo de lo que ejecuta.", "You always allowed it, but something of what it runs has changed since.")}</p>}
      <p className="dim">
        {t("En", "In")} {shortPath(request.cwd)}
        {secret && !secret.program.startsWith(request.cwd) && ` · ${shortPath(secret.program)}`}
      </p>
      {request.diff && request.diff.length > 0 && <Diff hunks={request.diff} />}
      {answerable ? (
        <footer>
          <Button disabled={busy} onClick={() => answer({ decision: "deny" })}>
            {t("Rechazar", "Reject")}
          </Button>
          {request.canRemember && (
            <Button disabled={busy} onClick={() => answer({ decision: "allowSession" })}>
              {secret ? t("Siempre este comando", "Always this command") : t("Permitir en esta sesión", "Allow in this session")}
            </Button>
          )}
          <Button kind="main" disabled={busy} onClick={() => answer({ decision: "allow" })}>
            {t("Permitir una vez", "Allow once")}
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
/** Asked by a program in its own terminal, which is where it is answered. */
export const answerableHere = (n: Notice) => n.state === "open" && n.request !== null && n.fingerprint !== null;
