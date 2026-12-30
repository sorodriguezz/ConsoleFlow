import { useEffect, useRef, useState } from "react";
import type { Suggestion } from "../lib/contracts";
import { t } from "../lib/i18n";
import { ipc } from "../lib/ipc";
import { isMac } from "../lib/platform";
import { expand, usual, variables } from "../lib/template";
import { agentOf } from "../state/plans";
import { useSettings } from "../state/settings";
import { activePane, activeProject, focusPane, useWorkspace } from "../state/workspace";
import { terms } from "../term/term";
import { Button } from "./bits";
import { editPrompt } from "./Prompts";

/** Something of several lines, written with an editor's keys and sent on purpose to the program in front.
 *  It is there when it is asked for, and leaves afterwards. */
export function Writer() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      setText((was) => (event as CustomEvent<string | null>).detail ?? was ?? "");
      requestAnimationFrame(() => document.querySelector<HTMLElement>(".writer textarea")?.focus());
    };
    window.addEventListener("cf:draft", open);
    return () => window.removeEventListener("cf:draft", open);
  }, []);
  return text === null ? null : <Writing text={text} onText={setText} onClose={() => setText(null)} />;
}

const grow = (area: HTMLTextAreaElement | null) => {
  if (!area) return;
  area.style.height = "auto";
  area.style.height = `${Math.min(area.scrollHeight + area.offsetHeight - area.clientHeight, window.innerHeight * 0.35)}px`;
};

function Writing({ text, onText, onClose }: { text: string; onText: (text: string) => void; onClose: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const pane = useWorkspace(activePane);
  const project = useWorkspace(activeProject);
  const toAgent = agentOf(pane) !== null;
  const remembers = useSettings((s) => project?.prefs.history ?? s.settings.historyDefault) && !toAgent;
  const [offers, setOffers] = useState<Suggestion[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    grow(area.current);
    let old = false;
    if (!remembers || !project || !text.trim() || text.includes("\n")) setOffers([]);
    else void ipc.historySuggest(project.id, text).then((found) => !old && setOffers(found.filter((one) => one.command !== text)), () => {});
    return () => {
      old = true;
    };
  }, [text, project, remembers]);
  useEffect(() => {
    area.current?.focus();
    area.current?.setSelectionRange(area.current.value.length, area.current.value.length);
  }, []);
  const holes = toAgent ? [] : variables(text);
  const own = toAgent ? {} : usual(text);
  const whole = toAgent ? text : expand(text, values);
  const missing = holes.filter((name) => !(values[name] ?? own[name]));
  const close = () => {
    onClose();
    if (pane) focusPane(pane.id);
  };
  const run = () => {
    if (!pane || !whole.trim() || missing.length > 0) return;
    terms.get(pane.id)?.run(whole);
    close();
  };
  return (
    <section className="writer" aria-label={toAgent ? t("Redactar un mensaje", "Write a message") : t("Redactar un comando", "Write a command")}>
      <div className="writing">
        <textarea
          ref={area}
          rows={1}
          className={toAgent ? "" : "mono"}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={text}
          aria-label={toAgent ? t("Mensaje", "Message") : t("Comando", "Command")}
          placeholder={toAgent ? t("Escribe un mensaje; admite varias líneas", "Write a message; several lines are fine") : t("Escribe un comando; admite varias líneas", "Write a command; several lines are fine")}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run();
            } else if (e.key === "Escape") close();
            else if (e.key === "Tab" && !e.shiftKey && offers.length > 0) {
              e.preventDefault();
              onText(offers[0].command);
            }
          }}
        />
        {offers.length > 0 && (
          <ul className="offers" aria-label={t("Del historial de este proyecto", "From this project's history")}>
            {offers.map((one, at) => (
              <li key={one.command}>
                <button type="button" onClick={() => (onText(one.command), area.current?.focus())}>
                  <code>{one.command}</code>
                  <small>
                    {one.uses === 1 ? t("1 vez", "once") : t(`${one.uses} veces`, `${one.uses} times`)}
                    {at === 0 && " · Tab"}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {holes.length > 0 && (
          <div className="holes">
            {holes.map((name) => (
              <label key={name}>
                {name}
                <input value={values[name] ?? own[name] ?? ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
              </label>
            ))}
            <pre aria-label={t("Así se ejecutará", "This is what will run")}>{whole}</pre>
          </div>
        )}
      </div>
      <div className="row">
        {toAgent && text.trim() && (
          <Button kind="quiet" onClick={() => editPrompt({ command: text })}>
            {t("Guardar como prompt…", "Save as a prompt…")}
          </Button>
        )}
        <span className="spacer" />
        <Button kind="quiet" onClick={close}>
          {t("Cancelar", "Cancel")}
        </Button>
        <Button kind="main" disabled={!whole.trim() || missing.length > 0} onClick={run}>
          {toAgent ? t("Enviar", "Send") : t("Ejecutar", "Run")} <kbd>{isMac() ? "⌘↩" : "Ctrl+Enter"}</kbd>
        </Button>
      </div>
    </section>
  );
}
