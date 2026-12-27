import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, BINARY, closeAll, launch } from "./driver";
import { blocks, eventually, set, sleep } from "./page";

/** The next version, from the button to the app that opens in the place of this one. What is published is on a server of
 *  the suite's, signed with keys made for the occasion: the real one is never asked. */
const run = promisify(execFile);
const cli = fileURLToPath(new URL("../../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));
const mac = process.platform === "darwin";
const room = realpathSync.native(mkdtempSync(join(tmpdir(), "consoleflow-updates-")));
const installed = join(room, "ConsoleFlow.app");
const opened = join(room, "abierta.txt");
const plist = () => readFileSync(join(installed, "Contents/Info.plist"), "utf8");

let server: Server;
let app: App;
let asked: string[] = [];
let release: string | null = null;
let bytes = Buffer.from("un paquete cualquiera");
/** Lets the package go, when a test wants it to be a while coming. */
let hold: Promise<void> | null = null;

/** A bundle with that executable, which is all macOS needs to call it an application. */
function bundle(at: string, version: string, executable: (to: string) => void) {
  mkdirSync(join(at, "Contents/MacOS"), { recursive: true });
  writeFileSync(
    join(at, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>consoleflow</string><key>CFBundleIdentifier</key><string>dev.sorodriguezz.consoleflow.prueba</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  );
  executable(join(at, "Contents/MacOS/consoleflow"));
}
const signer = (...args: string[]) => run(process.execPath, [cli, "signer", ...args]);
const key = async (name: string) => {
  await signer("generate", "-w", join(room, name), "-p", "", "--ci");
  return readFileSync(join(room, `${name}.pub`), "utf8").trim();
};
/** By whom, and for which version. */
const sign = async (name: string, version: string) => {
  const file = join(room, `${name}-${version}.tar.gz`);
  writeFileSync(file, bytes);
  await signer("sign", "-f", join(room, name), "-p", "", "--app-version", version, file);
  return readFileSync(`${file}.sig`, "utf8").trim();
};
const says = (text: string) => app.until(text, (text) => document.body.innerText.includes(text), text, 10_000);
const general = () => app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "general" }, toasts: [] }));

// On Linux nothing is published.
describe.skipIf(process.platform === "linux")("the next version", () => {
  const signed = { good: "", stranger: "", older: "" };

  beforeAll(async () => {
    if (mac) {
      bundle(installed, "0.0.1", (to) => copyFileSync(BINARY, to));
      bundle(join(room, "nueva/ConsoleFlow.app"), "99.0.0", (to) => {
        writeFileSync(to, `#!/bin/sh\necho 99.0.0 > '${opened}'\n`);
        chmodSync(to, 0o755);
      });
      // Without the files macOS adds beside each one for its attributes: the real package has none.
      await run("tar", ["-czf", join(room, "nueva.tar.gz"), "-C", join(room, "nueva"), "ConsoleFlow.app"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
      bytes = readFileSync(join(room, "nueva.tar.gz"));
    }
    const [ours] = await Promise.all([key("ours"), key("theirs")]);
    [signed.good, signed.stranger, signed.older] = await Promise.all([sign("ours", "99.0.0"), sign("theirs", "99.0.0"), sign("ours", "0.0.1")]);
    server = createServer(async (request, response) => {
      asked.push(request.url!);
      if (request.url === "/app") return void response.writeHead(302, { location: "https://github.com/a/b/releases/tag/v99.0.0" }).end();
      if (request.url === "/package") {
        await hold;
        return void response.writeHead(200, { "content-length": bytes.length }).end(bytes);
      }
      if (request.url !== "/latest.json" || !release) return void response.writeHead(404).end();
      const target = `${mac ? "darwin" : "windows"}-${process.arch === "arm64" ? "aarch64" : "x86_64"}`;
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "99.0.0", platforms: { [target]: { url: `${at}/package`, signature: release } } }));
    });
    await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    app = await launch(undefined, {
      ...(mac ? { CONSOLEFLOW_BINARY: join(installed, "Contents/MacOS/consoleflow") } : {}),
      CONSOLEFLOW_TEST_VERSIONS: at,
      CONSOLEFLOW_TEST_UPDATES: `${at}/latest.json ${ours}`,
    });
    await app.shows(/%|>|\$|❯|\ue0b0/, undefined, 30_000);
    // Nobody else is asked about.
    await set(app, "agentPaths", { claude: "/nada", codex: "/nada", opencode: "/nada", agy: "/nada", gemini: "/nada" });
  });
  afterAll(async () => {
    await closeAll();
    server.closeAllConnections();
    await new Promise((down) => server.close(down));
    rmSync(room, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("is offered with a button, and nothing is downloaded until it is pressed", async () => {
    await general();
    await app.click("Buscar ahora");
    await says("Hay una versión nueva: 99.0.0");
    await app.until("the button", () => [...document.querySelectorAll("button")].some((one) => one.textContent === "Actualizar a 99.0.0"));
    expect(await app.eval(() => [...document.querySelectorAll("button")].some((one) => one.textContent === "Descargar"))).toBe(false);
    expect(asked).toEqual(["/app"]);
  });

  it("is not installed when there is no package, or when it was signed by somebody else or as another version", async () => {
    await general();
    await app.click("Actualizar a 99.0.0");
    await says("Todavía no hay un paquete para este equipo.");
    for (const signature of [signed.stranger, signed.older]) {
      release = signature;
      asked = [];
      await app.click("Actualizar a 99.0.0");
      await eventually("the download", async () => asked.includes("/package"));
      await says("no lleva la firma de ConsoleFlow");
    }
    // By hand is always left.
    await app.click("Descargar");
    await eventually("its page", async () => app.browser.at(-1) === "https://github.com/sorodriguezz/ConsoleFlow/releases/latest");
    if (mac) expect(plist()).toContain("0.0.1");
  });

  it.runIf(mac)("asks before stopping what runs, once it is here, and keeps it for later", async () => {
    release = signed.good;
    let go = () => {};
    hold = new Promise((done) => (go = done));
    await app.eval(() => window.__cf.workspace.setState({ dialog: null }));
    await app.type("sleep 300\r");
    await eventually("it runs", async () => (await blocks(app)).some((one) => one.command.startsWith("sleep") && !one.done));
    await general();
    await app.click("Actualizar a 99.0.0");
    await says("Descargando la versión nueva…");
    go();
    await says("¿Actualizar y reiniciar ConsoleFlow?");
    await says("Se detendrá: sleep.");
    await app.click("Cancelar", { within: '[role="dialog"]' });
    await sleep(300);
    expect(existsSync(opened)).toBe(false);
    expect(plist()).toContain("0.0.1");
    await general();
    await app.until("it is ready", () => [...document.querySelectorAll("button")].some((one) => one.textContent === "Reiniciar y actualizar"));
  });

  it.runIf(mac)("takes the place of this one and opens, without bringing it again", async () => {
    asked = [];
    await app.click("Reiniciar y actualizar");
    await app.click("Detener y actualizar");
    await eventually("the new one opens", async () => existsSync(opened), 20_000);
    expect(plist()).toContain("99.0.0");
    expect(asked).toEqual([]);
  });
});
