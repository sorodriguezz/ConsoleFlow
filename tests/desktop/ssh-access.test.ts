import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, front, newTab, set, sleep } from "./page";

// The real thing from end to end: the settings, the server of the app, and the `ssh` of this computer as the phone.
let app: App;
let port = 0;
let [shell, looked] = ["", ""];
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-access-")));
const phones: ChildProcess[] = [];
const free = () => new Promise<number>((done) => { const one = createServer().listen(0, "127.0.0.1", () => { const { port } = one.address() as AddressInfo; one.close(() => done(port)); }); });
const answers = () => new Promise<boolean>((done) => { const one = connect(port, "127.0.0.1", () => { one.destroy(); done(true); }).on("error", () => done(false)); });

const options = (key: string) => ["-F", "none", "-o", "UserKnownHostsFile=" + join(work, "known"), "-o", "StrictHostKeyChecking=accept-new", "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "BatchMode=yes", "-i", join(work, key), "-p", String(port), "consoleflow@127.0.0.1"];
function phone(key = "phone") {
  const ssh = spawn("ssh", ["-tt", ...options(key)], { env: { ...process.env, TERM: "xterm-256color" } });
  phones.push(ssh);
  let said = "";
  ssh.stdout.setEncoding("utf8").on("data", (data) => (said += data));
  return {
    type: (text: string) => ssh.stdin.write(text),
    shows: (text: string | RegExp, ms = 12_000) => eventually(`the phone to show ${text}, and it shows ${JSON.stringify(said.slice(-400))}`, async () => (typeof text === "string" ? said.includes(text) : text.test(said)), ms),
    forget: () => (said = ""),
    said: () => said,
    gone: () => eventually("the phone to be out", async () => ssh.exitCode !== null || ssh.signalCode !== null),
    close: () => ssh.kill(),
  };
}
const choose = async (nth: number, what: string) => {
  await app.eval((nth) => [...document.querySelectorAll<HTMLElement>('.settings [aria-haspopup="listbox"]')][nth].click(), nth);
  await app.until("the list", () => !!document.querySelector('[role="option"]'));
  await app.eval((what) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((one) => one.textContent?.includes(what))!.click(), what);
  await app.until("it chosen", () => !document.querySelector('[role="option"]'));
};
const field = (name: string) => app.eval((name) => [...document.querySelectorAll<HTMLLabelElement>(".settings .field label")].find((one) => one.textContent === name)!.htmlFor, name);
const looks = async (name: string) => {
  if (!process.env.SHOTS) return;
  for (const theme of ["light", "dark"]) {
    await set(app, "theme", theme);
    await sleep(450);
    await app.snapshot(join(process.env.SHOTS, `acceso-${name}-${theme}.png`));
  }
};

const windows = process.platform === "win32";
const ready = /[%>$❯\ue0b0]/;
/** A variable of that shell: if it is still there, it is the same one. */
const keep = windows ? "$guardada='años'" : "guardada=años";
const settingsOpen = () => app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "remote" } }));
const marked = (name: string) => app.eval((name) => [...document.querySelectorAll(".topbar .icon")].some((one) => one.getAttribute("aria-label")?.startsWith(name)), name);
const add = async (name: string, key: string) => {
  await app.click("Añadir un dispositivo…");
  await app.fill(`#${CSS(await field("Nombre"))}`, name);
  await app.fill(`#${CSS(await field("Clave pública Ed25519"))}`, key);
  await app.click("Añadir");
};
const publicKey = (name: string) => readFileSync(join(work, `${name}.pub`), "utf8").trim();

beforeAll(async () => {
  for (const name of ["phone", "tablet", "other"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(work, name)]);
  port = await free();
  app = await launch();
  await app.shows(ready, undefined, 30_000);
  await app.resize(1280, 860);
  looked = await front(app);
  shell = await newTab(app);
  await app.shows(ready, shell, 30_000);
});
afterAll(async () => {
  for (const one of phones) one.kill();
  await closeAll();
  rmSync(work, { recursive: true, force: true });
});

it("is off, and what is missing is said", async () => {
  expect(await marked("Servidor SSH")).toBe(false);
  await settingsOpen();
  await app.until("its settings", () => document.querySelector(".start-access")?.textContent?.includes("Añade antes un dispositivo."));
  await add("iPhone", publicKey("phone").replace("ssh-ed25519", "ssh-rsa"));
  await app.until("why not", () => document.querySelector('.settings [role="alert"]')?.textContent?.startsWith("Esa no es una clave"));
  await app.fill(`#${CSS(await field("Clave pública Ed25519"))}`, publicKey("phone"));
  await app.click("Añadir");
  await app.until("it there", () => !!document.querySelector('[aria-label="Quitar iPhone"]'));
  await add("iPad", publicKey("phone"));
  await app.until("that it is the same", () => document.querySelector('.settings [role="alert"]')?.textContent?.startsWith("Esa clave ya es"));
  await app.fill(`#${CSS(await field("Clave pública Ed25519"))}`, publicKey("tablet"));
  await app.click("Añadir");
  await app.until("both", () => document.querySelectorAll('.settings [aria-label^="Quitar "]').length === 2);
  // Kept out of the database, where whoever writes could add another.
  expect(JSON.stringify(await app.eval(() => window.__cf.settings.getState().settings))).not.toContain("iPhone");
  expect(await app.eval(() => document.querySelector(".start-access")?.textContent)).toContain("Elige al menos una terminal.");
  await app.fill(`#${CSS(await field("Puerto TCP"))}`, String(port));
  // Behind a shell there is no agent that is only answered.
  expect(await app.eval(() => [...document.querySelectorAll('.settings [aria-haspopup="listbox"]')].length)).toBe(4);
  await choose(0, "127.0.0.1");
  await choose(2, "Solo lectura");
  await choose(3, "Control");
  await looks("apagado");
  expect(await answers()).toBe(false);
});

it("lets in the phones it knows and nobody else, to see one terminal and to type in another", async () => {
  await app.click("Iniciar SSH");
  await app.until("it on", () => document.querySelector(".settings")?.textContent?.includes("Detener SSH"));
  expect(() => execFileSync("ssh", options("other"), { stdio: "pipe" })).toThrow(/Permission denied/);
  const shown = await app.eval(() => /SHA256:[A-Za-z0-9+/]{43}/.exec(document.querySelector(".settings")!.textContent!)![0]);
  expect(execFileSync("ssh-keygen", ["-lf", join(work, "known")]).toString()).toContain(shown);
  await app.press("Escape");
  await eventually("the mark above", () => marked("Servidor SSH activo"));

  const one = phone();
  await one.shows("Número e Intro");
  expect(one.said()).toMatch(/1 {2}.*\[solo lectura\][\s\S]*2 {2}.*\[control\]/);
  await eventually("that somebody is in", () => marked("SSH activo: 1"));
  expect(await app.text()).toContain("iPhone se conectó por SSH");
  const before = await app.screen(looked);
  one.type("1\r");
  await one.shows(ready);
  one.type("echo no-debe\r");
  await one.shows("solo lectura");
  await sleep(300);
  expect(await app.screen(looked)).toBe(before);
  one.type("\x1d");
  await sleep(300);
  one.forget();
  one.type("2\r");
  await one.shows(ready);
  one.type(`${keep}\r`);
  one.type('echo "hola-$guardada"\r');
  await one.shows(/hola-años/);
  await app.shows("hola-años", shell);
  // What is done here is seen there, and only what changes travels.
  one.forget();
  await app.type("echo desde-aqui\r", shell);
  await one.shows("desde-aqui");
  expect(one.said()).not.toContain("\x1b[2J");
});

it("with its colours, and with its history", async () => {
  const one = phone("tablet");
  await one.shows("Número e Intro");
  one.type("2\r");
  await one.shows("desde-aqui");
  one.type("echo no\r");
  await one.shows("Escribe iPhone");
  await app.eval((id) => new Promise<void>((done) => window.__cf.terms.get(id).xterm.write(`\x1b[1;38;2;1;200;3mverde\x1b[0m\r\n${Array.from({ length: 90 }, (_, i) => `linea-${i}\r\n`).join("")}`, done)), shell);
  await one.shows("linea-89");
  expect(one.said()).not.toContain("linea-20");
  one.forget();
  for (let i = 0; i < 9; i++) one.type("\x1b[5~");
  await one.shows("\x1b[0;1;38;2;1;200;3mverde");
  await one.shows("líneas arriba");
  one.forget();
  one.type("\x1b[<65;5;5M".repeat(60));
  await one.shows("linea-89");
  one.close();
  await eventually("it out", () => marked("SSH activo: 1"));
});

it("goes on with the window hidden, and what was there is still there", async () => {
  phones[0].kill();
  await eventually("nobody there", () => marked("Servidor SSH activo"));
  const again = phone();
  await again.shows("Número e Intro");
  again.type("2\r");
  await again.shows("linea-89");
  await app.eval(() => window.__cf.ipc.windowHide());
  await sleep(2_500);
  for (let i = 0; i < 4; i++) {
    const since = Date.now();
    again.type(`echo "oculta-$guardada-${i}"\r`);
    await again.shows(`oculta-años-${i}`, 15_000);
    expect(Date.now() - since).toBeLessThan(process.env.CI ? 15_000 : 3_000);
  }
  await app.bringUp();
});

it("says who is in, and sends one away", async () => {
  await settingsOpen();
  await app.until("who", () => /iPhone[\s\S]*mira /.test(document.querySelector(".settings")?.textContent ?? ""));
  await looks("activo");
  const inside = phones.at(-1)!;
  await app.click("Expulsar", { within: ".settings" });
  await eventually("it out", async () => inside.exitCode !== null);
  expect(() => execFileSync("ssh", options("phone"), { stdio: "pipe" })).toThrow(/Permission denied/);
  await app.until("nobody", () => document.querySelector(".settings")?.textContent?.includes("Nadie todavía."));
});

it("is cut when it is stopped, and the terminals go on", async () => {
  const one = phone("tablet");
  await one.shows("Número e Intro");
  await app.click("Detener SSH", { within: ".settings" });
  await app.until("it off", () => document.querySelector(".settings")?.textContent?.includes("Iniciar SSH"));
  await one.gone();
  expect(await answers()).toBe(false);
  await app.press("Escape");
  await app.type('echo "sigue-$guardada"\r', shell);
  await app.shows("sigue-años", shell);
});

function CSS(id: string) {
  return id.replace(/[^\w-]/g, (c) => `\\${c}`);
}
