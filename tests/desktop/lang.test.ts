import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { eventually, panes, perform, set, sleep } from "./page";

/** The editor and a program that knows a language. This one is the suite's: it knows where each word is, and little else. */
const mac = process.platform === "darwin";
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-lang-")));
const tools = join(work, "tools");
const root = join(work, "mi tienda ñ");
const heard = join(work, "heard");
const file = (path: string) => join(root, path);
const read = (path: string) => readFileSync(file(path), "utf8");
let app: App;

const SERVER = `
const fs = require("node:fs"), path = require("node:path"), url = require("node:url");
const open = new Map(); let root = "", asked = 0;
const say = (m) => { const s = JSON.stringify({ jsonrpc: "2.0", ...m }); process.stdout.write("Content-Length: " + Buffer.byteLength(s) + "\\r\\n\\r\\n" + s); };
const text = (uri) => open.get(uri) ?? fs.readFileSync(url.fileURLToPath(uri), "utf8");
const all = () => [...new Set([...open.keys(), ...fs.readdirSync(path.join(root, "src")).map((n) => url.pathToFileURL(path.join(root, "src", n)).href)])];
const find = (uri, re) => text(uri).split("\\n").flatMap((l, line) => [...l.matchAll(re)].map((m) => ({ start: { line, character: m.index + (m[1] ?? "").length }, end: { line, character: m.index + m[0].length } })));
const at = (p) => { const l = text(p.textDocument.uri).split("\\n")[p.position.line]; for (const m of l.matchAll(/\\w+/g)) if (m.index <= p.position.character && p.position.character <= m.index + m[0].length) return m[0]; };
const check = (uri) => say({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [...find(uri, /()FALLO/g).map((range) => ({ range, severity: 1, message: "Esto falla" })), ...find(uri, /()OJO/g).map((range) => ({ range, severity: 2, message: "Mira esto" }))] } });
const places = (word) => all().flatMap((uri) => find(uri, new RegExp("(^|\\\\W)" + word + "\\\\b", "g")).map((range) => ({ uri, range })));
const does = {
  initialize: (p) => { root = url.fileURLToPath(p.rootUri); return { capabilities: { textDocumentSync: 2, definitionProvider: true, referencesProvider: true, renameProvider: true, hoverProvider: true, documentFormattingProvider: true, completionProvider: { triggerCharacters: ["."] } } }; },
  initialized: () => say({ id: "c1", method: "workspace/configuration", params: { items: [{ section: "a" }, { section: "b" }] } }),
  "textDocument/didOpen": ({ textDocument: d }) => { open.set(d.uri, d.text); check(d.uri); },
  "textDocument/didClose": ({ textDocument: d }) => { open.delete(d.uri); },
  "textDocument/didChange": ({ textDocument: d, contentChanges }) => {
    for (const c of contentChanges) {
      if (!c.range) { open.set(d.uri, c.text); continue; }
      const now = open.get(d.uri), lines = now.split("\\n"), off = (p) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
      open.set(d.uri, now.slice(0, off(c.range.start)) + c.text + now.slice(off(c.range.end)));
    }
    for (const uri of open.keys()) check(uri);
    if (open.get(d.uri).includes("MUERE")) { console.error("me caigo"); process.exit(3); }
  },
  "textDocument/definition": (p) => { const w = at(p); if (w === "fuera") return { uri: url.pathToFileURL(path.join(root, "..", "libreria.ts")).href, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } } }; return all().flatMap((uri) => find(uri, new RegExp("(const |function )" + w + "\\\\b", "g")).map((range) => ({ uri, range }))); },
  "textDocument/references": (p) => places(at(p)),
  "textDocument/rename": (p) => { const changes = {}; for (const { uri, range } of places(at(p))) (changes[uri] ??= []).push({ range, newText: p.newName }); return { changes }; },
  "textDocument/hover": () => ({ contents: { kind: "markdown", value: "**Un precio** [aquí](https://example.com)\\n\\n<img src=x onerror=\\"window.malo=1\\"><script>window.malo=1</script><b onclick=\\"window.malo=1\\">fin</b>" } }),
  "textDocument/completion": () => ({ isIncomplete: false, items: [{ label: "precioTotal", kind: 3, detail: "() => number" }, { label: "precioNeto", kind: 6 }] }),
  "textDocument/formatting": (p) => find(p.textDocument.uri, /( *)$/gm).length ? [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: "// con formato\\n" }] : [],
  shutdown: () => null,
  exit: () => process.exit(0),
};
let rest = Buffer.alloc(0);
process.stdin.on("data", (d) => {
  rest = Buffer.concat([rest, d]);
  for (;;) {
    const head = rest.indexOf("\\r\\n\\r\\n"); if (head < 0) return;
    const size = Number(/length: (\\d+)/i.exec(rest.subarray(0, head).toString())[1]); if (rest.length < head + 4 + size) return;
    const m = JSON.parse(rest.subarray(head + 4, head + 4 + size).toString()); rest = rest.subarray(head + 4 + size);
    fs.appendFileSync(${JSON.stringify(heard)}, JSON.stringify(m) + "\\n");
    const result = m.method && does[m.method] ? does[m.method](m.params) : undefined;
    // Long enough for a tab that was closed just before to be closed for it too.
    if (m.id !== undefined && m.method) setTimeout(say, m.method === "textDocument/rename" ? 600 : 0, does[m.method] ? { id: m.id, result: result ?? null } : { id: m.id, error: { code: -32601, message: "no" } });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

type Said = { method?: string; id?: unknown; params?: { textDocument?: { uri: string }; changes?: { uri: string }[] }; result?: unknown };
const messages = () => (existsSync(heard) ? readFileSync(heard, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Said) : []);
const starts = () => messages().filter((one) => one.method === "initialize").length;
const open = async (path: string) => {
  await app.eval(async ({ root, path }) => {
    const s = window.__cf.workspace.getState();
    await window.__cf.openFile(Object.values(s.panes as Record<string, { cwd: string }>).find((one) => one.cwd === root), `${root}/${path}`);
  }, { root, path });
  await inFront(path);
};
const inFront = (path: string) => eventually(`${path} in front`, () => app.eval((path) => document.querySelector(".editor-where .name")?.textContent === path && document.querySelector(".cm-content")?.getAttribute("aria-label") === path, path));
const text = () => app.eval(() => [...document.querySelectorAll(".cm-line")].map((one) => one.textContent).join("\n"));
const write = (what: string) => app.eval((what) => { document.querySelector<HTMLElement>(".cm-content")!.focus(); document.execCommand("insertText", false, what); }, what);
const problems = () => app.eval(() => document.querySelector(".problems")?.textContent ?? "");
const save = () => app.press("s", { code: "KeyS", metaKey: mac, ctrlKey: !mac });
const names = () => app.eval(() => [...document.querySelectorAll(".file-tab")].map((one) => `${one.querySelector(".name")?.textContent}${one.classList.contains("dirty") ? "*" : ""}`));
const line = () => app.eval(() => document.querySelector(".cm-activeLine")?.textContent ?? "");
/** Presses on a word, the first time it is written in what is shown: where the cursor is does not depend on which window has the keyboard. */
const on = async (word: string, options: { metaKey?: boolean; ctrlKey?: boolean; button?: number } = {}) => {
  const found = await app.eval(({ word, options }) => {
    const line = [...document.querySelectorAll(".cm-line")].find((one) => one.textContent?.includes(word));
    if (!line) return false;
    // Its colours cut it in pieces.
    let left = (line.textContent ?? "").indexOf(word) + 1;
    const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const size = node.textContent?.length ?? 0;
      if (left < size) {
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const box = range.getBoundingClientRect();
        const event = { bubbles: true, cancelable: true, detail: 1, clientX: box.left + 1, clientY: box.top + box.height / 2, ...options };
        for (const type of options.button === 2 ? ["contextmenu"] : ["mousedown", "mouseup", "click"]) node.parentElement!.dispatchEvent(new MouseEvent(type, event));
        return true;
      }
      left -= size;
    }
    return false;
  }, { word, options });
  expect(found, `«${word}» to be there`).toBe(true);
  await settled();
};
const settled = () => sleep(150);

beforeAll(async () => {
  mkdirSync(tools);
  mkdirSync(file("src"), { recursive: true });
  writeFileSync(join(work, "libreria.ts"), "// de otros\nexport const fuera = 1;\n");
  writeFileSync(file("package.json"), "{}\n");
  writeFileSync(file("src/precio.ts"), "export const precio = 10;\nexport const otro = precio;\n");
  writeFileSync(file("src/venta.ts"), 'import { precio } from "./uno";\nconst total = precio * 2;\nfuera();\n');
  writeFileSync(file("src/caja.ts"), "const caja = precio;\n");
  writeFileSync(file("notas.txt"), "FALLO\n");
  const program = join(tools, "typescript-language-server");
  writeFileSync(`${program}.cjs`, SERVER);
  if (process.platform === "win32") writeFileSync(`${program}.cmd`, `@"${process.execPath}" "%~dp0typescript-language-server.cjs"\r\n`);
  else {
    writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${program}.cjs"\n`);
    chmodSync(program, 0o755);
  }
  app = await launch(newProfile(), { CONSOLEFLOW_TEST_LANG: tools });
  await app.shows(/%|\$|>|\ue0b0/);
  await app.choose(root);
  await perform(app, "project.open");
  await eventually("the project", async () => (await panes(app)).some((pane) => pane.cwd === root));
});
afterAll(async () => {
  await closeAll();
  rmSync(work, { recursive: true, force: true });
});

it("it asks before starting a program that may run part of the project, and «no» is remembered", async () => {
  await open("notas.txt");
  await settled();
  expect(await app.eval(() => document.querySelector(".may-help"))).toBeNull();
  await open("src/venta.ts");
  await app.until("the question", () => document.querySelector(".may-help")?.textContent?.includes("typescript-language-server") === true);
  expect(starts()).toBe(0);
  await app.click("No en este proyecto");
  await app.until("the question to go", () => document.querySelector(".may-help") === null);
  await open("src/caja.ts");
  await settled();
  expect(await app.eval(() => document.querySelector(".may-help"))).toBeNull();
  expect(starts()).toBe(0);
  await set(app, "codeHelpIn", {});
  await app.until("it asked again", () => document.querySelector(".may-help") !== null);
  await app.click("Activar");
  await eventually("it to start", async () => starts() === 1);
  await eventually("the file to be open for it", async () => messages().some((one) => one.method === "textDocument/didOpen" && one.params?.textDocument?.uri.endsWith("caja.ts")));
  expect(await app.eval(() => document.querySelector(".may-help"))).toBeNull();
  // What it asks is answered, one for each thing.
  await eventually("its answer", async () => messages().some((one) => one.id === "c1" && JSON.stringify(one.result) === "[null,null]"));
});

it("what is wrong is marked as it is written, is counted, and is gone to", async () => {
  await open("src/venta.ts");
  await write("const uno = FALLO;\nconst dos = OJO;\n");
  await eventually("what it found", async () => (await problems()) === "11");
  expect(await app.eval(() => document.querySelector(".cm-lintRange-error")?.textContent)).toBe("FALLO");
  expect(await app.eval(() => document.querySelector(".problems")?.getAttribute("aria-label"))).toBe("1 error, 1 aviso. Ir al siguiente");
  await on("total");
  await app.click(/^1 error/);
  await eventually("the first one", async () => (await line()).includes("FALLO"));
  // The same program for all of them, that knows what is not saved.
  await open("src/precio.ts");
  await eventually("nothing wrong here", async () => (await problems()) === "");
  await open("src/venta.ts");
  await eventually("still there", async () => (await problems()) === "11");
  // And what it was told of each one is what each one says.
  const told = messages().filter((one) => one.method === "textDocument/didChange" && one.params?.textDocument?.uri.endsWith("venta.ts"));
  expect(JSON.stringify(told)).not.toContain("export const otro");
  expect(starts()).toBe(1);
  await app.press("z", { code: "KeyZ", metaKey: mac, ctrlKey: !mac });
  await eventually("nothing wrong", async () => (await problems()) === "" && !(await text()).includes("FALLO"));
});

it("F12 goes to where a name is defined, and there is a way back; one of outside is only looked at", async () => {
  await on("precio }");
  await app.press("F12");
  await inFront("src/precio.ts");
  await eventually("its line", async () => (await line()).startsWith("export const precio"));
  await app.press(mac ? "-" : "ArrowLeft", mac ? { code: "Minus", ctrlKey: true } : { altKey: true });
  await inFront("src/venta.ts");
  await eventually("where it was", async () => (await line()).startsWith("import"));
  // The mouse does the same, with ⌘ or Ctrl.
  await on("fuera", { metaKey: mac, ctrlKey: !mac });
  await app.until("the viewer", () => document.querySelector('[role="dialog"]')?.textContent?.includes("libreria.ts") === true);
  await app.press("Escape");
  await app.until("it closed", () => document.querySelector('[role="dialog"]') === null);
});

it("where it is used is a list to choose from", async () => {
  await on("precio }");
  await app.press("F12", { shiftKey: true });
  await app.until("the list", () => document.querySelectorAll('.chooser [role="option"]').length === 5);
  expect(await app.eval(() => [...document.querySelectorAll(".chooser .group")].map((one) => one.textContent))).toEqual(["src/caja.ts", "src/precio.ts", "src/venta.ts"]);
  await app.click(/^const caja/, { within: ".chooser" });
  await inFront("src/caja.ts");
  await eventually("its line", async () => (await line()).startsWith("const caja"));
});

it("a name changes everywhere at once, also in what was not open, and nothing is saved until it is asked", async () => {
  await app.click("Cerrar precio.ts");
  await on("precio;");
  await on("precio;", { button: 2 });
  expect(await app.eval(() => [...document.querySelectorAll(".menu button")].map((one) => (one.querySelector("span") ?? one).textContent))).toEqual(expect.arrayContaining(["Ir a la definición", "Ver dónde se usa", "Cambiar el nombre…", "Dar formato al archivo", "Pegar"]));
  await app.click(/^Cambiar el nombre/);
  await app.until("the question", () => document.querySelector('[role="dialog"] input') !== null);
  await app.fill('[role="dialog"] input', "importe");
  await app.press("Enter");
  await eventually("all of them", async () => (await names()).filter((one) => one.endsWith("*")).length === 3);
  expect(await text()).toBe("const caja = importe;\n");
  expect(read("src/precio.ts")).toContain("precio");
  await app.click("Guardarlos");
  await eventually("them saved", async () => read("src/precio.ts") === "export const importe = 10;\nexport const otro = importe;\n" && read("src/venta.ts").startsWith('import { importe } from "./uno";\nconst total = importe * 2;') && read("src/caja.ts") === "const caja = importe;\n");
  await eventually("it to know", async () => messages().filter((one) => one.method === "textDocument/didSave").length === 3);
  await eventually("nothing pending", async () => !(await names()).some((one) => one.endsWith("*")));
});

it("it completes with Tab, gives format, and what it says of a name cannot do anything", async () => {
  await open("src/caja.ts");
  await on("caja");
  await app.press(mac ? "ArrowDown" : "End", { metaKey: mac, ctrlKey: !mac });
  await settled();
  await write("p");
  await app.until("the options", () => document.querySelectorAll(".cm-tooltip-autocomplete li").length === 2);
  await sleep(120);
  await app.press("Tab");
  await eventually("the first one", async () => /precio(Neto|Total)/.test(await text()));
  await app.press("f", { code: "KeyF", shiftKey: true, altKey: true });
  await eventually("its format", async () => (await text()).startsWith("// con formato"));
  await app.eval(() => {
    const one = [...document.querySelectorAll(".cm-line")].at(1)!;
    const range = document.createRange();
    range.selectNodeContents(one);
    const box = range.getBoundingClientRect();
    one.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: box.left + 12, clientY: box.top + box.height / 2 }));
  });
  await app.until("what it is", () => document.querySelector(".cm-lsp-hover-tooltip")?.textContent?.includes("Un precio") === true);
  const shape = await app.eval(() => document.querySelector(".cm-lsp-hover-tooltip")!.innerHTML);
  expect(shape).not.toMatch(/<img|<script|onclick|href|<a /);
  expect(shape).toContain("<b>fin</b>");
  expect(await app.eval(() => (window as unknown as { malo?: number }).malo)).toBeNull();
  await save();
});

it("one that ends says so and is not started again until it is asked; «Nunca» stops it", async () => {
  await write("MUERE");
  await app.until("it to say so", () => document.querySelector(".problems")?.textContent?.includes("se detuvo") === true);
  expect(await app.eval(() => document.querySelector(".problems")?.getAttribute("title"))).toBe("me caigo");
  await open("src/venta.ts");
  await settled();
  expect(starts()).toBe(1);
  await app.click(/se detuvo/);
  await eventually("it to start again", async () => starts() === 2);
  await app.until("it ready", () => document.querySelector(".problems") === null);
  await set(app, "codeHelp", "off");
  await eventually("it to be asked to end", async () => messages().some((one) => one.method === "exit"));
  await write("FALLO");
  await sleep(800);
  expect(await problems()).toBe("");
});

it("the settings tell which ones there are, and leave the command of the others in the terminal", async () => {
  await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "editor" } }));
  await app.until("the list", () => document.querySelector(".settings .section")?.textContent?.includes("typescript-language-server") === true);
  expect(await app.eval(() => document.querySelector(".settings .section")?.textContent)).toContain("rustup component add rust-analyzer");
  await app.click("Escribir el comando de Go");
  await app.shows(/go install golang\.org/);
});
