import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, panes, perform } from "./page";

/** The files and the Git of a server, with an `ssh` that runs here what it would run there. As the real one, it leaves
 *  the connection of the terminal to be shared, and the questions go through it. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-far-")));
const home = join(work, "home");
const shop = join(home, "tienda");
const calls = join(work, "calls");
const git = (...args: string[]) => execFileSync("git", ["-C", shop, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
let app: App;
let pane = "";

const tree = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('.tree [role="treeitem"] > span.name')].map((one) => one.textContent ?? ""));
const header = () => app.eval(() => document.querySelector(".files-head .name")?.getAttribute("title") ?? "");
const far = () => app.eval((id) => window.__cf.workspace.getState().far[id], pane);
const editor = () => app.eval(() => document.querySelector(".cm-content")?.textContent ?? "");
const said = (text: string) => app.until(`it says ${text}`, (text) => document.body.innerText.includes(text), text);
const enter = async (address: string) => {
  await perform(app, "remote.connect");
  await app.fill(".chooser input", address);
  await app.press("Enter");
  return eventually("the connection", async () => (await panes(app) as unknown as { id: string; remote?: { at: string } }[]).find((one) => one.remote?.at === address)?.id);
};
const mac = process.platform === "darwin";
const saveKey = () => app.press("s", { code: "KeyS", metaKey: mac, ctrlKey: !mac });

beforeAll(async () => {
  mkdirSync(join(shop, "src"), { recursive: true });
  writeFileSync(join(shop, "src/app.ts"), "export const precio = 1;\n");
  writeFileSync(join(shop, "LEEME.md"), "# Tienda\n");
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("add", "-A");
  git("commit", "-qm", "Primera");
  writeFileSync(
    join(work, "ssh"),
    `#!/bin/sh
sock=; master=
for one in "$@"; do
  case "$one" in ControlPath=*) sock=\${one#ControlPath=};; ControlMaster=yes) master=1;; esac
done
while [ "$1" != -- ]; do shift; done
server=$2; shift 2
export HOME="${home}"
cd "$HOME"
if [ -z "$master" ]; then
  echo x >> "${calls}"
  case $server in cerrado) echo "Permission denied (publickey,password)." >&2; exit 255;; esac
  exec sh -c "$*"
fi
printf 'clave: '; read -r p; : > "$sock"
while printf 'remoto$ ' && read -r line; do case "$line" in exit) rm -f "$sock"; exit 0;; corta) rm -f "$sock"; exit 255;; "cd "*) cd "\${line#cd }";; *) echo "dijo $line";; esac; done
`,
  );
  chmodSync(join(work, "ssh"), 0o755);
  writeFileSync(join(work, "config"), "");
  app = await launch(newProfile(), { CONSOLEFLOW_TEST_SSH: work });
  await app.shows(/%/);
  // Only the connection is left: where a terminal is, is told by what hangs from the same connection, and here that is the app.
  const local = await front(app);
  pane = await enter("ana@tienda.example.com");
  await app.eval((id) => window.__cf.terms.get(id).exec?.("exit"), local);
  await app.type("exit\r", local);
  await eventually("only it", async () => (await panes(app)).length === 1);
  await app.eval(() => window.__cf.settings.getState().set("inspector", true));
});
afterAll(async () => {
  await closeAll();
  rmSync(work, { recursive: true, force: true });
});

it("nothing is asked to a server until somebody is in it", async () => {
  await said("Cuando entres en ana@tienda.example.com, aquí verás sus archivos.");
  expect(existsSync(calls)).toBe(false);
  await app.type("x\r", pane);
  await app.shows("remoto$", pane);
  await eventually("its files", async () => (await tree()).includes("tienda"));
  expect(await header()).toBe(home);
});

it("the files are the ones of where its terminal goes", async () => {
  await app.type(`cd ${shop}/src\r`, pane);
  // The whole repository, as with a folder of here.
  await eventually("the project", async () => (await tree()).join() === "src,LEEME.md");
  expect(await header()).toBe(shop);
  expect(await far()).toMatchObject({ root: `ssh://ana@tienda.example.com${shop}`, at: `${shop}/src`, followed: true });
});

describe("a file of the server", () => {
  it("is opened, changed and saved there", async () => {
    await app.click(/^LEEME\.md/);
    await eventually("its text", async () => (await editor()).includes("# Tienda"));
    await app.click("Código");
    await app.eval(() => { const one = document.querySelector<HTMLElement>(".cm-content")!; one.focus(); document.execCommand("insertText", false, "Hola. "); });
    await app.until("it is not saved", () => document.querySelector(".file-tab.dirty") !== null);
    await saveKey();
    await eventually("it there", async () => readFileSync(join(shop, "LEEME.md"), "utf8").includes("Hola. "));
    await app.until("it is saved", () => document.querySelector(".file-tab.dirty") === null);
  });
  it("is reached from what the terminal says", async () => {
    await app.eval((id) => window.__cf.openFile(window.__cf.workspace.getState().panes[id], "app.ts:1"), pane);
    await eventually("its text", async () => (await editor()).includes("precio"));
    await app.eval((id) => window.__cf.openFile(window.__cf.workspace.getState().panes[id], "/etc/hosts"), pane);
    await said("no está en la carpeta que se ve de ese servidor");
  });
  it("is made, found and searched there", async () => {
    await app.click("Nuevo archivo");
    await app.fill(".modal input", "docs/plan nuevo.md");
    await app.press("Enter");
    await eventually("it there", async () => existsSync(join(shop, "docs/plan nuevo.md")));
    await app.fill(".find-file", "appts");
    await eventually("what is found", async () => (await tree()).join() === "app.ts");
    await app.click("Buscar dentro de los archivos");
    await app.fill(".find-file", "precio");
    await app.until("the line", () => document.querySelector(".hit code")?.textContent?.includes("export const precio") ?? false);
    await app.click("Buscar dentro de los archivos");
    await app.fill(".find-file", "");
  });
});

it("its changes are seen and committed there", async () => {
  await app.click(/^Cambios/);
  await app.until("the changes", () => document.querySelectorAll(".changes .entry").length === 2);
  await app.click(/^LEEME\.md/, { within: ".changes" });
  await app.until("what changed", () => document.querySelector(".change")?.textContent?.includes("Hola.") ?? false);
  await app.fill(".git-commit textarea", "Desde lejos");
  await app.click("Confirmar todo");
  await eventually("the commit", async () => git("log", "-1", "--format=%s").trim() === "Desde lejos");
  await said("No hay cambios desde la última confirmación.");
  await app.click(/^Archivos/);
});

it("another folder is chosen, and then the terminal is followed again", async () => {
  await app.click("Elegir la carpeta del servidor");
  await app.click("Subir una carpeta");
  await eventually("the one above", async () => (await header()) === home);
  await app.click("Elegir la carpeta del servidor");
  await app.click("Ir donde esté la terminal");
  await eventually("where it is", async () => (await header()) === shop);
});

it("without the connection nothing is lost, and it is saved when it is back", async () => {
  await app.click(/^LEEME\.md/);
  await eventually("its text", async () => (await editor()).includes("Tienda"));
  await app.eval(() => { const one = document.querySelector<HTMLElement>(".cm-content")!; one.focus(); document.execCommand("insertText", false, "Tarde. "); });
  await app.type("corta\r", pane);
  await app.until("it dropped", () => document.querySelector(".pane .ended")?.textContent?.includes("Se perdió la conexión") ?? false);
  await saveKey();
  await said("No se pudo llegar al servidor. No se perdió nada");
  await app.click("Reconectar", { within: ".pane .ended" });
  // What the one before said is on the screen until the new one begins, and is what this waits for too.
  await eventually("the question of the new one", async () => /^clave: *$/.test((await app.screen(pane)).trim()));
  await app.type("x\r", pane);
  await app.shows("remoto$", pane);
  // The keyboard went to the terminal, where Ctrl+S is of its program: only ⌘S saves from there.
  await app.eval(() => document.querySelector<HTMLElement>(".cm-content")!.focus());
  await eventually("it there", async () => (await saveKey(), readFileSync(join(shop, "LEEME.md"), "utf8").includes("Tarde. ")));
});

it("a server that does not let in without asking says so once, and is not asked again", async () => {
  const other = await enter("cerrado");
  await app.type("x\r", other);
  await said("Permission denied (publickey,password).");
  const before = readFileSync(calls, "utf8").length;
  await app.eval(() => new Promise((done) => setTimeout(done, 3500)));
  expect(readFileSync(calls, "utf8").length).toBe(before);
  await app.click("Reintentar");
  await eventually("another question", async () => readFileSync(calls, "utf8").length > before);
});
