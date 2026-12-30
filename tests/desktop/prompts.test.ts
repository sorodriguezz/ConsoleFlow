import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, panes, perform, set, sleep } from "./page";

/** The prompts somebody keeps, left in the message of an agent and never sent. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-prompts-")));
let app: App;
const saved = () => app.eval(() => window.__cf.settings.getState().settings.prompts as { name: string; command: string }[]);

beforeAll(async () => {
  const agent = join(work, "agente");
  writeFileSync(agent, `#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\n[ -t 0 ] || exit 1\nprintf '\\033[?2004h'; echo "con: $*"; while read -r line; do echo "dijo $line"; done\n`);
  chmodSync(agent, 0o755);
  app = await launch();
  await app.shows(/%/);
  await set(app, "agentPaths", { claude: agent, codex: "/nada", agy: "/nada" });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.join() === "claude", undefined, 15_000);
});
afterAll(closeAll);

it("one is written down, and with no agent open it is what a new one starts with", async () => {
  await perform(app, "agent.prompts");
  await app.click("Prompt nuevo…");
  await app.fill(".command textarea", "Revisa {{archivo}} en {{idioma=español}}");
  await app.fill(".command .field input:not([type=checkbox])", "Revisar");
  await app.click("Guardar");
  await eventually("it is saved", async () => (await saved()).length === 1);
  await perform(app, "agent.prompts");
  if (process.env.SHOTS) (await sleep(500), await app.snapshot(join(process.env.SHOTS, "prompts.png")));
  await app.click(/^Revisar/);
  await app.until("its holes", () => document.querySelectorAll(".command:not([inert]) .field input").length === 2);
  await app.fill(".command .field input", "pago.ts");
  await app.click("Dejarlo en el mensaje");
  await app.until("the new agent", () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value === "Revisa pago.ts en español");
  await app.click("Iniciar", { within: '[role="dialog"]' });
  await eventually("it opens", async () => (await panes(app)).some((pane) => pane.agent === "claude"));
  await app.shows(/con: [\s\S]*-- Revisa pago\.ts en español/);
});

it("with one open it is left in its message, without sending it", async () => {
  await set(app, "prompts", [{ id: "a", projectId: null, name: "Pruebas", command: "Añade pruebas" }, { id: "b", projectId: "otro", name: "De otro", command: "x" }]);
  await perform(app, "agent.prompts");
  await eventually("only the ones of here", async () => (await app.eval(() => document.querySelectorAll('[role="option"]').length)) === 2);
  await app.click(/^Pruebas/);
  await app.shows("Añade pruebas");
  expect(await app.screen(await front(app))).not.toContain("dijo");
});

it("removing one can be undone", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "prompt", snippet: window.__cf.settings.getState().settings.prompts[0] } }));
  await app.click("Quitar", { within: '[role="dialog"]' });
  await eventually("it goes", async () => (await saved()).length === 1);
  await app.click("Deshacer");
  await eventually("it is back", async () => (await saved()).some((one) => one.name === "Pruebas"));
});
