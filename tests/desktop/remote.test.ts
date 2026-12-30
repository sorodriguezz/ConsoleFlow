import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, panes, perform, set, sleep } from "./page";

/** The connections, with an `ssh` that is only a program that says what it was asked: nothing leaves the machine. */
const work = mkdtempSync(join(tmpdir(), "consoleflow-remote-"));
const asked = join(work, "asked");
const profile = newProfile();
const env = { CONSOLEFLOW_TEST_SSH: work };
let app: App;

type Far = { id: string; cwd: string; projectId: string; title: string | null; remote?: { id: string | null; at: string }; profile: { name: string; args: string[] } };
const far = async () => ((await panes(app)) as unknown as Far[]).filter((one) => one.remote);
const calls = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : []);
const rows = (name: string) => app.eval((name) => [...document.querySelectorAll<HTMLElement>(`section[aria-label="${name}"] .session`)].map((one) => one.innerText.replace(/\s+/g, " ").trim()), name);
const options = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((one) => one.innerText.replace(/\s+/g, " ").trim()));
const saved = () => app.eval(() => window.__cf.settings.getState().settings.remotes as { id: string; name: string; host: string; user: string; port: string; tunnels: string }[]);
const shut = () => app.eval(() => window.__cf.workspace.setState({ dialog: null }));
const field = (label: string) => app.eval((label) => { const one = [...document.querySelectorAll("label")].find((l) => l.firstChild?.textContent === label); return one ? `#${CSS.escape(one.htmlFor)}` : ""; }, label);
const write = async (label: string, text: string) => app.fill(await field(label), text);
const connected = async (count: number) => eventually(`${count} connections`, async () => (await far()).length === count && far());

beforeAll(async () => {
  mkdirSync(join(work, "home"));
  writeFileSync(
    join(work, "ssh"),
    `#!/bin/sh
echo "$*" | sed "s/-o Control[^ ]* //g" >> "${asked}"
case "$*" in *"-- cae"*) echo "ssh: connect to host cae: Connection refused" >&2; exit 255;; esac
printf 'contraseña: '; stty -echo; read -r p; stty echo; echo
printf '\\033]7;file://otro/srv/datos\\007'
echo "dentro de $*"
while printf 'remoto$ ' && read -r line; do case "$line" in exit) exit 0;; corta) exit 255;; *) echo "dijo $line";; esac; done
`,
  );
  writeFileSync(join(work, "scp"), `#!/bin/sh\necho "scp $*" >> "${asked}"\ncase "$*" in */prohibida/*) echo "Permission denied"; exit 1;; esac\necho "100%"\nsleep 0.3\n`);
  for (const name of ["ssh", "scp"]) chmodSync(join(work, name), 0o755);
  writeFileSync(join(work, "config"), "Host puente\n  HostName 10.0.0.9\n  User eva\nHost *\n  Compression yes\n");
  app = await launch(profile, env);
  await app.shows(/%/);
});
afterAll(closeAll);

it("an address that is typed is called, and what it asks is answered in the terminal", async () => {
  await perform(app, "remote.connect");
  await eventually("the ones of the configuration", async () => (await options()).some((one) => one.startsWith("puente eva@10.0.0.9")));
  await app.fill(".chooser input", "ana@web.example.com:2222");
  expect((await options())[0]).toBe("Conectar con ana@web.example.com:2222");
  await app.press("Enter");
  const [pane] = await connected(1);
  await app.shows("contraseña:", pane.id);
  await app.type("secreta\r", pane.id);
  await app.shows("remoto$", pane.id);
  expect(calls().at(-1)).toBe("-p 2222 -l ana -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -- web.example.com");
  expect(await app.screen(pane.id)).not.toContain("secreta");
});

it("is under Servers and not in a project, and its folders are not taken for the ones here", async () => {
  const [pane] = await far();
  await eventually("its row", async () => (await rows("Servidores")).join() === "ana@web.example.com:2222");
  expect(pane.cwd).not.toBe("/srv/datos");
  expect(await app.eval((id) => window.__cf.terms.get(id).snapshot().cwd, pane.id)).toBe("");
  // Another terminal opens where one was, here.
  await perform(app, "tab.new");
  const local = await eventually("a shell", async () => (await panes(app)).find((one) => one.id !== pane.id && one.cwd === pane.cwd));
  expect((local as unknown as Far).remote).toBeUndefined();
  await app.eval((id) => window.__cf.openFile(window.__cf.workspace.getState().panes[id], "/etc/hosts"), pane.id);
  await app.until("why not", () => document.body.innerText.includes("Los archivos de esta conexión están en el servidor"));
});

it("is saved from its session, and is that one from then on", async () => {
  await app.click("Más acciones de ana@web.example.com:2222");
  await app.click("Guardar la conexión…");
  await app.until("the form", () => document.querySelector(".modal.remote") !== null);
  await write("Nombre", "Tienda");
  await app.click("Guardar", { within: ".modal.remote" });
  await eventually("its new name", async () => (await rows("Servidores")).join() === "Tienda");
  expect(await saved()).toMatchObject([{ name: "Tienda", host: "web.example.com", user: "ana", port: "2222" }]);
  expect((await far())[0].remote?.id).toBe((await saved())[0].id);
});

describe("a new one", () => {
  it("takes a whole address in its first field, and says what is wrong before calling", async () => {
    const before = calls().length;
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "remote", remote: {} } }));
    await write("Servidor", "luis@base.example.com:2200");
    await write("Nombre", "Base");
    await eventually("each part in its place", async () => app.eval(async (id) => document.querySelector<HTMLInputElement>(id)?.value === "luis", await field("Usuario")));
    await app.click("Más opciones");
    await write("Túneles", "ocho");
    await app.click("Guardar y conectar");
    await app.until("what is wrong", () => document.querySelector('.modal [role="alert"]')?.textContent === "Ese túnel no se entiende: ocho");
    expect(calls()).toHaveLength(before);
    await write("Túneles", "8080:localhost:80");
    await app.click("Guardar y conectar");
    await connected(2);
    await eventually("the call", async () => calls().at(-1) === "-p 2200 -l luis -L 8080:localhost:80 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -- base.example.com");
    expect(await rows("Servidores")).toEqual(["Base", "Tienda"]);
  });
  it("closing it asks, and then it stays there to be called again", async () => {
    const id = await front(app);
    await app.shows("contraseña:", id);
    await perform(app, "pane.close");
    await app.click("Cerrar la conexión");
    await connected(1);
    await eventually("its row", async () => (await rows("Servidores")).join() === "Base,Tienda");
    await app.click("Base");
    await connected(2);
  });
});

it("one that drops says so and is called again; one that is left goes away", async () => {
  const id = await front(app);
  await app.type("x\r", id);
  await app.shows("remoto$", id);
  await app.type("corta\r", id);
  await app.until("that it dropped", () => document.querySelector(".pane.focused .ended")?.textContent?.includes("Se perdió la conexión") ?? false);
  const before = calls().length;
  await app.click("Reconectar", { within: ".pane.focused .ended" });
  await eventually("the call", async () => calls().length === before + 1);
  await app.shows("contraseña:", id);
  await app.type("x\r", id);
  await app.shows("remoto$", id);
  await app.type("exit\r", id);
  await connected(1);
});

it("one that cannot be reached leaves what it said to be read", async () => {
  await perform(app, "remote.connect");
  await app.fill(".chooser input", "ssh ana@cae");
  await app.press("Enter");
  await app.until("why", () => document.querySelector(".pane.focused .ended")?.textContent?.includes("no se pudo abrir") ?? false);
  await app.shows("Connection refused");
  await app.click("Cerrar", { within: ".pane.focused .ended" });
  await connected(1);
});

it("a change reaches the sessions that are open, and removing it closes none", async () => {
  await app.click("Más acciones de Tienda");
  await app.click("Editar la conexión…");
  await write("Usuario", "eva");
  await app.click("Guardar", { within: ".modal.remote" });
  await eventually("the change", async () => (await far())[0].remote?.at === "eva@web.example.com:2222" && (await far())[0].profile.args.includes("eva"));
  await app.click("Más acciones de Base");
  await app.click("Quitar");
  await eventually("it gone", async () => (await saved()).length === 1);
  await app.click("Deshacer");
  await eventually("it back", async () => (await saved()).length === 2);
  expect(await far()).toHaveLength(1);
});

it("what is dropped on it is uploaded where it is told, and says so when it fails", async () => {
  const [pane] = await far();
  const upload = async (folder: string) => {
    await app.eval((id) => void window.__cf.attachPaths(window.__cf.workspace.getState().panes[id], ["/tmp/uno dos.txt"]), pane.id);
    await app.fill(".modal.ask input", folder);
    await app.click("Subir", { within: ".modal.ask" });
  };
  await upload("/srv/datos");
  await app.until("that it is done", () => document.body.innerText.includes("Listo: Subir uno dos.txt a Tienda."));
  expect(calls().at(-1)).toBe("scp -r -P 2222 -o User=eva -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -- /tmp/uno dos.txt web.example.com:/srv/datos/");
  await connected(1);
  await upload("/prohibida");
  await app.until("that it failed", () => document.querySelector(".pane.focused .ended")?.textContent?.startsWith("No se pudo copiar") ?? false);
  await app.click("Cerrar", { within: ".pane.focused .ended" });
  await connected(1);
  // And back, to a folder of this computer.
  await app.choose("/tmp");
  await app.click("Más acciones de Tienda");
  await app.click("Bajar un archivo…");
  await app.fill(".modal.ask input", "logs/hoy.txt");
  await app.click("Elegir dónde…");
  await eventually("the call", async () => calls().at(-1)?.endsWith("-- web.example.com:logs/hoy.txt /tmp") ?? false);
  await connected(1);
});

it("the palette finds the servers, and the menu of the shells leads to them", async () => {
  await perform(app, "app.palette");
  await eventually("them", async () => (await options()).some((one) => one.startsWith("Conectar con Base")));
  await shut();
  await app.click(/^Elegir el shell para/, { within: ".sidebar" });
  await app.click("Conectar por SSH…");
  await app.until("the list", () => document.querySelector('.modal[aria-label="Conectar a un servidor por SSH"]') !== null);
  await shut();
});

it("opening the app again calls nobody until it is asked to", async () => {
  await sleep(700);
  await app.quit();
  const before = calls().length;
  app = await launch(profile, env);
  const [pane] = await connected(1);
  await eventually("it held", async () => app.eval((id) => window.__cf.terms.get(id)?.snapshot().phase === "restored", pane.id));
  await sleep(300);
  expect(calls()).toHaveLength(before);
  await app.click(/^Tienda/, { within: 'section[aria-label="Servidores"]' });
  await app.click("Conectar", { within: ".pane.focused .ended" });
  await eventually("the call", async () => calls().length === before + 1);
  await app.shows("contraseña:", pane.id);
});

it("without ssh it says how to have it", async () => {
  const other = await launch(newProfile(), { CONSOLEFLOW_TEST_SSH: join(work, "home") });
  await perform(other, "remote.connect");
  await other.until("how", () => /ssh/.test(document.querySelector(".chooser .empty")?.textContent ?? "") && document.querySelectorAll('[role="option"]').length === 0);
  await set(other, "remotes", []);
});
