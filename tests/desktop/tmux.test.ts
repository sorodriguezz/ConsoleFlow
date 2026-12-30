import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, front, panes, perform, set, sleep } from "./page";

/** What stays on a server: an `ssh` that runs here what it would run there, and a `tmux` that only knows which sessions
 *  there are, each one a file. */
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-tmux-")));
const there = join(work, "sessions");
const asked = join(work, "asked");
const profile = newProfile();
const env = { CONSOLEFLOW_TEST_SSH: work };
let app: App;

type Far = { id: string; remote?: { session?: string; persist?: boolean } };
const far = async () => ((await panes(app)) as unknown as Far[]).filter((one) => one.remote);
const sessions = () => readdirSync(there).sort();
const calls = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : []);
const said = (text: string) => app.until(`it says ${text}`, (text) => document.body.innerText.includes(text), text);
const options = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((one) => one.innerText.replace(/\s+/g, " ").trim()));
const connected = async (count: number) => eventually(`${count} connections`, async () => (await far()).length === count && far());
const type = async (text: string, id?: string) => app.type(`${text}\r`, id ?? (await front(app)));

beforeAll(async () => {
  mkdirSync(there);
  mkdirSync(join(work, "bin"));
  writeFileSync(
    join(work, "bin/tmux"),
    `#!/bin/sh
[ "$1" = -u ] && shift
echo "$*" >> "${asked}"
do=$1; shift
case $do in
  has-session) [ -e "${there}/\${2#=}" ];;
  kill-session) rm "${there}/\${2#=}";;
  list-clients) ;;
  list-sessions) for one in "${there}"/*; do [ -e "$one" ] || continue; n=\${one##*/}
    case "$2" in *pane_current*) echo "$(cat "$one") $(date +%s) $n=|=node=|=/srv/tienda";; *) echo "$(cat "$one") $n";; esac; done;;
  new-session) n=$3; [ -e "${there}/$n" ] && echo "de vuelta en $n" || echo "nueva $n"; echo 1 > "${there}/$n"
    while printf 'dentro$ ' && read -r line; do case "$line" in
      suelta) echo 0 > "${there}/$n"; exit 0;; corta) echo 0 > "${there}/$n"; exit 99;; exit) rm "${there}/$n"; exit 0;; esac; done;;
esac
`,
  );
  writeFileSync(
    join(work, "ssh"),
    `#!/bin/sh
sock=; master=
for one in "$@"; do case "$one" in ControlPath=*) sock=\${one#ControlPath=};; ControlMaster=yes) master=1;; esac; done
while [ "$1" != -- ]; do shift; done
server=$2; shift 2
[ "$server" = pelado ] || PATH="${join(work, "bin")}:$PATH"
[ "$server" = pelado ] && set -- "$(echo "$*" | sed 's/command -v tmux/command -v no-hay-tmux/')"
export SHELL=/bin/sh
[ -z "$master" ] && exec sh -c "$*"
: > "$sock"
sh -c "$*"; s=$?
rm -f "$sock"
[ $s = 99 ] && exit 255
exit $s
`,
  );
  for (const name of ["ssh", "bin/tmux"]) chmodSync(join(work, name), 0o755);
  writeFileSync(join(work, "config"), "");
  app = await launch(profile, env);
  await app.shows(/%/);
});
afterAll(closeAll);

it("with the switch on, it goes into a session of its own there", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "remote", remote: { name: "Tienda", host: "tienda", user: "ana" } } }));
  await app.click(/^Mantener la sesión en el servidor/);
  await app.click("Guardar y conectar");
  const [pane] = await connected(1);
  await app.shows("dentro$", pane.id);
  const session = await eventually("its session", async () => (await far())[0].remote?.session);
  expect(session).toBe(`cf-${pane.id.slice(0, 8)}`);
  expect(sessions()).toEqual([session]);
  expect(calls().at(-1)).toBe(`new-session -A -s ${session} ; set-option mouse on ; set-option status off`);
});

it("one that drops goes back to what it had", async () => {
  await type("corta");
  await app.click("Reconectar", { within: ".pane.focused .ended" });
  await app.shows("de vuelta en cf-");
  expect(sessions()).toHaveLength(1);
});

it("closing it leaves it there, and says it; the next one tells that it waits, and goes back to it", async () => {
  const [first] = await far();
  await perform(app, "pane.close");
  await said("Lo que esté corriendo sigue en el servidor");
  await app.click("Cerrar la conexión");
  await connected(0);
  expect(sessions()).toEqual([first.remote?.session]);
  writeFileSync(join(there, first.remote?.session as string), "0\n");
  await app.click("Tienda");
  await connected(1);
  await said("Hay otra sesión esperando en Tienda.");
  await app.click("Ver");
  await eventually("both", async () => (await options()).length === 2);
  expect((await options()).filter((one) => one.includes("abierta aquí"))).toHaveLength(1);
  await app.fill(".chooser input", "sin nadie");
  await app.press("Enter");
  const all = await connected(2);
  expect(all.map((one) => one.remote?.session)).toContain(first.remote?.session);
  await app.shows("de vuelta en cf-");
});

it("a tab that is closed and opened again is in the same session", async () => {
  const id = await front(app);
  const session = (await far()).find((one) => one.id === id)?.remote?.session;
  // By its tab, which is there when the sidebar is not.
  await set(app, "sidebar", false);
  await app.click("Cerrar Tienda");
  await set(app, "sidebar", true);
  await said("Sigue en su servidor: Tienda.");
  await connected(1);
  await perform(app, "layout.restore");
  await connected(2);
  expect((await far()).map((one) => one.remote?.session)).toContain(session);
});

it("one can be ended from here, with what runs in it", async () => {
  const before = sessions();
  const id = await front(app);
  const mine = (await far()).find((one) => one.id === id)?.remote?.session;
  if (await app.eval((id) => window.__cf.terms.get(id)?.snapshot().phase === "restored", id)) await app.click("Conectar", { within: ".pane.focused .ended" });
  // What it showed before says the same: only this tells that it is in.
  await app.until("it is in", (id) => { const view = window.__cf.terms.get(id)?.snapshot(); return view?.phase === "running" && view.kept; }, id);
  await perform(app, "pane.close");
  await app.click("Detenerlo todo");
  await connected(1);
  expect(sessions()).toEqual(before.filter((one) => one !== mine));
});

it("starting the app again, it goes back to its session when it is asked to", async () => {
  const [{ remote }] = await far();
  await sleep(700);
  await app.quit();
  app = await launch(profile, env);
  await connected(1);
  await app.click(/^Tienda/, { within: 'section[aria-label="Servidores"]' });
  await app.click("Conectar", { within: ".pane.focused .ended" });
  await app.shows(`de vuelta en ${remote?.session}`);
});

it("where there is no tmux it says how to have it, and connects all the same", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "remote", remote: { name: "Pelado", host: "pelado", persist: true } } }));
  await app.click("Guardar y conectar");
  await connected(2);
  await said("Pelado no tiene tmux.");
  await type("echo sigo-$((40+2))");
  await app.shows("sigo-42");
  expect(sessions()).toHaveLength(1);
});
