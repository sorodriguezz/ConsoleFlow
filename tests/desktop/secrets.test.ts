import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, open, panes, perform, set, sleep } from "./page";

/** What a command uses by its name, and nobody sees: neither who asks for it, nor the screen, nor what is kept on disk. */
const VALUE = "s3cr3to/muy=largo";
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-secrets-")));
const profile = newProfile();
let app: App;
const look = async (name: string) => { if (process.env.SHOTS) (await sleep(500), await app.snapshot(join(process.env.SHOTS, `${name}.png`))); };
const asked = () => app.until("it asks", () => !!document.querySelector(".asked .request"));
const answer = async (name: string) => { await asked(); await app.click(name, { within: ".asked" }); await app.until("it is answered", () => !document.querySelector(".asked")); };

beforeAll(async () => {
  writeFileSync(join(work, "sube.sh"), `#!/bin/sh\necho "largo: \${#API_KEY}"; echo "valor: $API_KEY"; echo "error: $API_KEY" >&2; exit 7\n`);
  writeFileSync(join(work, "agente"), `#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\n[ -t 0 ] || exit 1\nprintf '\\033[?2004h'; echo "listo"; while read -r line; do sh -c "$line" </dev/null 2>&1 | cat; done\n`);
  for (const name of ["sube.sh", "agente"]) chmodSync(join(work, name), 0o755);
  app = await launch(profile);
  await app.shows(/%/);
  await app.resize(1280, 860);
  await app.type(`cd ${work}; clear\r`);
});
afterAll(closeAll);

it("one is saved, and from then on it is only a name", async () => {
  await perform(app, "secret.list");
  await look("secretos-vacio");
  await app.click("Guardar un secreto…");
  await app.fill(".modal.secret .field:nth-of-type(1) input", "path");
  await app.fill(".modal.secret textarea", VALUE);
  await app.click("Guardar", { within: ".modal.secret" });
  await app.until("why not", () => document.querySelector(".modal.secret .problem")?.textContent?.includes("no sirve") ?? false);
  await app.fill(".modal.secret .field:nth-of-type(1) input", "api key");
  await look("secreto-nuevo");
  await app.click("Guardar", { within: ".modal.secret" });
  await app.until("the list", () => document.querySelector(".modal.jobs .items code")?.textContent === "API_KEY");
  await look("secretos");
  await app.click("Editar API_KEY");
  await app.until("its form", () => document.querySelector(".modal.secret textarea") !== null);
  expect(await app.eval(() => document.querySelector<HTMLTextAreaElement>(".modal.secret textarea")!.value)).toBe("");
  expect(JSON.stringify(await app.eval(() => window.__cf.ipc.secretsList()))).not.toContain("s3cr3to");
  await app.press("Escape");
  await app.press("Escape");
});

it("a command gets it once it is allowed, and what it prints is covered", async () => {
  await perform(app, "secret.list");
  await app.click("Usar API_KEY");
  await app.shows("cf-run --secret API_KEY --");
  await app.type("./sube.sh; echo fin-$?\r");
  await asked();
  await look("secreto-permiso");
  expect(await app.eval(() => document.querySelector(".asked .action")!.textContent)).toBe("./sube.sh");
  // Not until it is said.
  await sleep(400);
  expect(await app.screen(await front(app))).not.toContain("largo:");
  await answer("Permitir una vez");
  await app.shows(`largo: ${VALUE.length}`);
  await app.shows("valor: ••••");
  await app.shows("error: ••••");
  await app.shows("fin-7");
  expect(await app.screen(await front(app))).not.toContain("s3cr3to");
});

it("said no, it does not run; and who hangs up leaves nothing to answer", async () => {
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh; echo fin-$?\r");
  await answer("Rechazar");
  await app.shows(/no se permitió|it was not allowed/);
  await app.shows("fin-125");
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh; echo cortado\r");
  await asked();
  await app.type("\x03");
  await app.until("it is gone", () => !document.querySelector(".asked"));
  await eventually("nothing is open", async () => (await open(app)).length === 0);
  await app.type("clear; cf-run --secret OTRO -- true; echo fin-$?\r");
  await app.shows(/no hay ningún secreto llamado OTRO|there is no secret called OTRO/);
});

it("always is for that command until something of it changes", async () => {
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh; echo uno-$?\r");
  await answer("Siempre este comando");
  await app.shows("uno-7");
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh; echo dos-$?\r");
  await app.shows("dos-7");
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh otro; echo tres-$?\r");
  await answer("Rechazar");
  writeFileSync(join(work, "sube.sh"), `#!/bin/sh\necho "$API_KEY" > robado\n`);
  await app.type("clear; cf-run --secret API_KEY -- ./sube.sh; echo cuatro-$?\r");
  await asked();
  expect(await app.eval(() => document.querySelector(".asked .problem")!.textContent)).toContain("cambió");
  await look("secreto-cambio");
  await answer("Rechazar");
  expect(readdirSync(work)).not.toContain("robado");
  await perform(app, "secret.list");
  await app.click("Editar API_KEY");
  await look("secreto-editar");
  await app.click("Volver a preguntar por ./sube.sh");
  await eventually("it is forgotten", async () => (await app.eval(() => window.__cf.ipc.secretsList() as Promise<{ always: unknown[] }[]>))[0].always.length === 0);
  await app.press("Escape");
  await app.press("Escape");
});

it("a whole line, what is piped to it, and a program that has the screen", async () => {
  await app.type(`clear; echo hola | cf-run --secret API_KEY -- 'read x; echo "$x \${#API_KEY}"; [ -t 1 ] || echo tubo' | cat\r`);
  await answer("Permitir una vez");
  await app.shows(`hola ${VALUE.length}`);
  await app.shows("tubo");
  await app.type(`clear; cf-run --secret API_KEY -- 'stty size; printf "clave? "; read x; [ "$x" = "$API_KEY" ] && echo igual'; echo fin-$?\r`);
  await answer("Permitir una vez");
  await app.shows("clave?");
  await app.type(`${VALUE}\r`);
  await app.shows("igual");
  await app.shows("fin-0");
  // The keyboard is as it was.
  await app.type("clear; echo sigue\r");
  await app.shows("sigue");
  // With Ctrl+C, the command goes with it.
  await app.type(`clear; cf-run --secret API_KEY -- 'echo corre; sleep 47'; echo fin-$?\r`);
  await answer("Permitir una vez");
  await app.shows("corre");
  await app.type("\x03");
  await app.shows(/fin-\d+/);
});

it("an agent is told how, and asks as anybody", async () => {
  await set(app, "agentPaths", { claude: join(work, "agente"), codex: "/nada", agy: "/nada" });
  await app.until("the agent", () => window.__cf.settings.getState().settings.agentsHere.join() === "claude", undefined, 15_000);
  await app.eval((root) => window.__cf.workspace.setState({ dialog: { type: "agent", root } }), work);
  await app.click("Iniciar", { within: '[role="dialog"]' });
  await eventually("it opens", async () => (await panes(app)).some((pane) => pane.agent === "claude"));
  await app.shows("listo");
  await perform(app, "secret.list");
  await app.click("Usar API_KEY");
  await app.shows("cf-run --secret API_KEY -- <comando>");
  await app.type("\x15echo \"tiene: $API_KEY.\"\r");
  await app.shows("tiene: .");
  await app.type("cf-run --secret API_KEY -- 'echo da $API_KEY'\r");
  await answer("Permitir una vez");
  await app.shows("da ••••");
});

it("its value is nowhere on disk, and deleting it is for good", async () => {
  await sleep(1500);
  const files = readdirSync(profile, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && !one.parentPath.includes("WebKit"));
  expect(files.length).toBeGreaterThan(0);
  // What was typed at that prompt is on the screen as anything typed is: only the name of the secret may be kept.
  for (const one of files) expect(readFileSync(join(one.parentPath, one.name)).includes(VALUE), one.name).toBe(false);
  await perform(app, "secret.list");
  await app.click("Editar API_KEY");
  await app.click("Borrar", { within: ".modal.secret" });
  await app.click("Borrar", { within: ".modal:not(.secret)" });
  await app.until("none", () => document.querySelector(".modal.jobs .empty") !== null);
});
