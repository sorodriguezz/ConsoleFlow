import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { pdf, png } from "../services/files";
import { eventually, front, panes, perform, sleep } from "./page";

/** The files of a project beside its terminals: to be seen, changed and saved without stepping on anybody. */
const mac = process.platform === "darwin";
const root = join(realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-editor-"))), "tienda");
const file = (path: string) => join(root, path);
const read = (path: string) => readFileSync(file(path), "utf8");
let app: App;

beforeAll(async () => {
  mkdirSync(file("src/ui"), { recursive: true });
  mkdirSync(file("node_modules/x"), { recursive: true });
  writeFileSync(file(".gitignore"), "node_modules\n");
  writeFileSync(file("src/a.ts"), "const uno = 1;\nconst dos = 2;\nconst tres = 3;\n");
  writeFileSync(file("src/ui/a.ts"), "export {};\n");
  writeFileSync(file("windows.txt"), "uno\r\ndos\r\n");
  writeFileSync(file("mixed.txt"), "uno\r\ndos\ntres");
  writeFileSync(file("mark.txt"), "\uFEFFuno\n");
  writeFileSync(file("dato.bin"), Buffer.from([1, 0, 2, 0]));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args]);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "uno");
  app = await launch();
  await app.shows(/%|\$|>|\ue0b0/);
  await app.choose(root);
  await perform(app, "project.open");
  await eventually("the project", async () => (await panes(app)).some((pane) => pane.cwd === root));
  await app.shows(/tienda/);
});
afterAll(closeAll);

const tree = () => app.eval(() => [...document.querySelectorAll('.tree [role="treeitem"]')].map((one) => (one as HTMLElement).title));
const names = () => app.eval(() => [...document.querySelectorAll(".file-tab .name:first-child")].map((one) => one.textContent));
const shown = () => app.eval(() => [...document.querySelectorAll(".cm-line")].map((one) => one.textContent).join("\n"));
const open = async (path: string) => {
  await app.click(new RegExp(`^${path.split("/").pop()!.replace(".", "\\.")}`), { within: `.tree .entry:has([title="${path}"])` });
  await eventually(`${path} in front`, () => app.eval((path) => document.querySelector(".editor-where .name")?.textContent === path && document.querySelector(".cm-content")?.getAttribute("aria-label") === path, path));
};
const write = (text: string) => app.eval((text) => { document.querySelector<HTMLElement>(".cm-content")!.focus(); document.execCommand("insertText", false, text); }, text);
const save = () => app.press("s", { code: "KeyS", metaKey: mac, ctrlKey: !mac });
const dirty = () => app.eval(() => document.querySelector(".file-tab.active")?.classList.contains("dirty") ?? null);
const trouble = () => app.eval(() => document.querySelector(".editor-trouble")?.textContent ?? "");
const dialog = () => app.eval(() => document.querySelector('[role="dialog"]')?.getAttribute("aria-label") ?? null);

it("the tree shows the project, tells what Git says of each file, and follows the disk", async () => {
  await perform(app, "view.files");
  await eventually("the files", async () => (await tree()).includes("src"));
  expect((await tree()).filter((one) => !one.includes("."))).toEqual(["node_modules", "src"]);
  expect(await app.eval(() => document.querySelector('.tree [title="node_modules"]')!.classList.contains("ignored"))).toBe(true);
  await app.click("src", { within: ".tree" });
  await eventually("what is inside", async () => (await tree()).includes("src/a.ts"));
  writeFileSync(file("src/nuevo.ts"), "1\n");
  await eventually("the new one, marked", () => app.eval(() => document.querySelector('.tree [title="src/nuevo.ts"]')?.classList.contains("untracked") === true));
  expect(await app.eval(() => document.querySelector('.tree [title="src"]')!.classList.contains("touched"))).toBe(true);
});
it("each one has its icon, white in the dark and black in the light, whatever Git says of it", async () => {
  const icon = (title: string) => app.eval((title) => { const one = document.querySelector(`.tree [title="${title}"] .kind`)!; return { kind: one.getAttribute("class")!.match(/lucide-(folder-open|folder|file-[a-z-]+|file)/)?.[1], color: getComputedStyle(one).color, x: Math.round(one.getBoundingClientRect().x) }; }, title);
  const theme = (to: string) => app.eval((to) => window.__cf.settings.getState().set("theme", to), to);
  const was = await app.eval(() => window.__cf.settings.getState().settings.theme as string);
  const light = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).reduce((a, b) => a + b) / 3;
  expect((await icon("node_modules")).kind).toBe("folder");
  expect((await icon("src")).kind).toBe("folder-open");
  expect((await icon("src/nuevo.ts")).kind).toMatch(/^file-code/);
  // A file is under its folder, and not where the arrow of the folder is.
  expect((await icon("src/nuevo.ts")).x).toBe((await icon("src")).x + 12);
  for (const [name, dark] of [["light", false], ["dark", true]] as const) {
    await theme(name);
    await eventually(name, async () => light((await icon("src/nuevo.ts")).color) > 200 === dark);
    if (!dark) expect(light((await icon("src/nuevo.ts")).color)).toBeLessThan(60);
    expect((await icon("src")).color).toBe((await icon("src/nuevo.ts")).color);
    if (process.env.SHOTS) { await sleep(400); await app.snapshot(join(process.env.SHOTS, `iconos-${name}.png`)); }
  }
  await theme(was);
});
it("with the arrows it is gone through, folded and opened", async () => {
  const at = () => app.eval(() => (document.activeElement as HTMLElement).title);
  await app.eval(() => document.querySelector<HTMLElement>('.tree [title="src"]')!.focus());
  await app.press("ArrowRight");
  await eventually("the first one inside", async () => (await at()) === "src/ui");
  await app.press("ArrowLeft");
  await eventually("back to its folder", async () => (await at()) === "src");
  await app.press("ArrowLeft");
  await eventually("it folded", async () => !(await tree()).includes("src/a.ts"));
  await app.press("ArrowRight");
  await eventually("it unfolded", async () => (await tree()).includes("src/a.ts"));
});
it("a file is changed and saved, and the terminal beside it stays as it was", async () => {
  const before = await app.screen();
  await open("src/a.ts");
  expect(await app.eval(() => document.activeElement?.classList.contains("cm-content"))).toBe(true);
  expect(await shown()).toContain("const dos = 2;");
  await app.until("its colours", () => document.querySelector(".cm-line span") !== null);
  await write("// nota\n");
  await eventually("the dot", async () => (await dirty()) === true);
  expect(read("src/a.ts")).not.toContain("nota");
  await save();
  await eventually("it saved", async () => (await dirty()) === false);
  expect(read("src/a.ts")).toBe("// nota\nconst uno = 1;\nconst dos = 2;\nconst tres = 3;\n");
  expect(await app.screen()).toBe(before);
});
it("undoing down to what is on the disk leaves nothing to save", async () => {
  await write("x");
  await eventually("the dot", async () => (await dirty()) === true);
  await app.press("z", { code: "KeyZ", metaKey: mac, ctrlKey: !mac });
  await eventually("no dot", async () => (await dirty()) === false);
});
it("what an agent writes shows up by itself, and never over what is not saved", async () => {
  writeFileSync(file("src/a.ts"), read("src/a.ts").replace("tres = 3", "tres = 33"));
  await eventually("what the agent wrote", async () => (await shown()).includes("tres = 33"), 8_000);
  expect(await dirty()).toBe(false);

  await write("// mío\n");
  writeFileSync(file("src/a.ts"), "// del agente\n");
  await eventually("the warning", async () => (await trouble()).includes("Alguien más"), 8_000);
  await save();
  await sleep(200);
  expect(read("src/a.ts")).toBe("// del agente\n");
  await app.click("Conservar los míos");
  await save();
  await eventually("mine on the disk", async () => read("src/a.ts").includes("// mío"));

  await write("// otra\n");
  writeFileSync(file("src/a.ts"), "// del agente otra vez\n");
  await eventually("the warning again", async () => (await trouble()).includes("Alguien más"), 8_000);
  await app.click("Descartar los míos");
  await eventually("theirs", async () => (await shown()).startsWith("// del agente otra vez"));
  expect(await dirty()).toBe(false);
});
it("a file that is taken away says so, and can be made again", async () => {
  renameSync(file("src/a.ts"), file("fuera.txt"));
  await eventually("the warning", async () => (await trouble()).includes("ya no está"), 8_000);
  await app.click("Crearlo de nuevo");
  // It is there an instant before its text is.
  await eventually("it is back", async () => existsSync(file("src/a.ts")) && read("src/a.ts") === "// del agente otra vez\n");
  rmSync(file("fuera.txt"));
});
it("saving changes what was changed and nothing else: how lines end, and the mark at the start", async () => {
  for (const [path, text] of [["windows.txt", "0\r\nuno\r\ndos\r\n"], ["mixed.txt", "0\nuno\r\ndos\ntres"], ["mark.txt", "\uFEFF0\nuno\n"]]) {
    await eventually("the tree", async () => (await tree()).includes(path));
    await open(path);
    await write("0\n");
    await eventually("the dot", async () => (await dirty()) === true);
    await save();
    await eventually("it saved", async () => (await dirty()) === false);
    expect(read(path)).toBe(text);
  }
});
it("closing with changes asks, and going back loses nothing", async () => {
  await open("src/a.ts");
  await write("// sin guardar\n");
  await eventually("the dot", async () => (await dirty()) === true);
  const terminals = (await panes(app)).length;
  // The key that closes a pane is about the file while the keyboard is on it.
  await perform(app, "pane.close");
  await eventually("the question", async () => (await dialog()) === "¿Guardar los cambios de a.ts?");
  await app.click("Cancelar", { within: '[role="dialog"]' });
  expect(await dirty()).toBe(true);
  await perform(app, "app.quit");
  await eventually("the question on leaving", async () => (await dialog()) === "¿Guardar los cambios de a.ts?");
  await app.click("Cancelar", { within: '[role="dialog"]' });
  await app.eval(() => document.querySelector<HTMLElement>(".cm-content")!.focus());
  await perform(app, "pane.close");
  await app.click("No guardar", { within: '[role="dialog"]' });
  await eventually("it closed", async () => !(await names()).includes("a.ts"));
  expect(read("src/a.ts")).not.toContain("sin guardar");
  expect((await panes(app)).length).toBe(terminals);
});
it("going to a terminal brings it back when the editor takes all the room", async () => {
  await open("src/a.ts");
  await app.eval(() => document.querySelector<HTMLElement>('.editor button[aria-label="Ampliar el editor"]')!.click());
  await app.until("the editor alone", () => document.querySelector(".desk-panes") === null);
  await app.eval(() => document.querySelector<HTMLElement>(".sidebar .session.active")!.click());
  await app.until("the terminals", () => document.querySelector(".desk-panes") !== null);
});
it("what a command prints opens at its line, and what is not text is only looked at", async () => {
  writeFileSync(file("src/a.ts"), Array.from({ length: 200 }, (_, at) => `linea ${at + 1}`).join("\n"));
  const go = (text: string) => app.eval(({ text }) => { const s = window.__cf.workspace.getState(); window.__cf.openFile(s.panes[s.tabs.find((tab: { id: string }) => tab.id === s.active).focused], text); }, { text });
  await go("src/a.ts:150:3");
  await eventually("the line", async () => (await shown()).includes("linea 150"));
  expect(await app.eval(() => document.querySelector(".cm-activeLine")?.textContent)).toBe("linea 150");
  const before = await names();
  await go("dato.bin");
  await eventually("the viewer", async () => (await dialog()) === "dato.bin");
  expect(await names()).toEqual(before);
  await app.press("Escape");
  await eventually("it closed", async () => (await dialog()) === null);
});
it("a new file, a new name, and never over one that is there", async () => {
  await app.click("Nuevo archivo");
  await app.fill('[role="dialog"] input', "docs/guia.md");
  await app.click("Crear", { within: '[role="dialog"]' });
  await eventually("it is open", async () => (await names()).includes("guia.md"));
  expect(read("docs/guia.md")).toBe("");
  const rename = async (to: string) => {
    await app.eval(() => { const one = document.querySelector<HTMLElement>('.tree [title^="docs/"]')!; const box = one.getBoundingClientRect(); one.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + 9, clientY: box.y + 9 })); });
    await app.click("Cambiar nombre…", { within: '[role="menu"]' });
    await app.fill('[role="dialog"] input', to);
    await app.click("Guardar", { within: '[role="dialog"]' });
  };
  await rename("manual.md");
  await eventually("its tab follows", async () => (await names()).includes("manual.md"));
  // The tree is read again after that.
  await app.until("its row too", () => document.querySelector('.tree [title^="docs/manual.md"]') !== null);
  writeFileSync(file("docs/otro.md"), "no me pises");
  await rename("otro.md");
  await eventually("why not", async () => (await app.text()).includes("Ya existe «otro.md»."));
  expect(read("docs/otro.md")).toBe("no me pises");
});
it("a Markdown is seen as it looks, as it is written, or both, with what is not saved yet", async () => {
  mkdirSync(file("docs/img"), { recursive: true });
  writeFileSync(file("docs/img/uno.png"), png(40, 20, () => [200, 40, 40]));
  writeFileSync(file("docs/vista.md"), "---\nautor: ana\n---\n# Título\n\nVer [la otra](otro.md) y [abajo](#al-final).\n\n![Un dibujo](img/uno.png) ![Fuera](https://example.com/x.png)\n\n```ts\nconst uno = 1;\n```\n\n<script>window.malo = 1</script>\n\n## Al final\n");
  await app.until("its row", () => document.querySelector('.tree [title="docs/vista.md"]') !== null);
  await open("docs/vista.md");
  await app.until("its title", () => document.querySelector(".reading h1")?.textContent === "Título");
  await app.until("its picture", () => (document.querySelector<HTMLImageElement>(".reading img")?.naturalWidth ?? 0) === 40);
  await app.until("the colours of its code", () => document.querySelector(".reading pre code[data-lang=ts] span") !== null);
  expect(await app.eval(() => ({ pictures: document.querySelectorAll(".reading img").length, says: document.querySelector(".reading")!.textContent!.includes("Fuera"), bad: "malo" in window, text: getComputedStyle(document.querySelector(".code")!).visibility }))).toEqual({ pictures: 1, says: true, bad: false, text: "hidden" });
  await app.click("Ambas");
  await app.until("the two", () => document.querySelector(".reading") !== null && getComputedStyle(document.querySelector(".code")!).visibility === "visible");
  await write("Nuevo ");
  await app.until("what is written", () => document.querySelector(".reading")?.textContent?.includes("Nuevo") === true);
  await save();
  await eventually("saved", async () => (await dirty()) === false);
  await app.click("Código");
  await app.until("only the text", () => document.querySelector(".reading") === null);
  expect(await app.eval(() => { document.querySelector<HTMLElement>(".cm-content")!.focus(); return getComputedStyle(document.querySelector(".cm-editor")!).outlineStyle; })).toBe("none");
  // Nor anything else, with high contrast either.
  await app.eval(() => window.__cf.settings.getState().set("highContrast", true));
  await perform(app, "app.palette");
  await app.until("its field", () => document.activeElement?.matches('[role="dialog"] input') === true);
  // The window of the suites may not have the keyboard: what would be drawn with it is read from the styles.
  expect(await app.eval(() => {
    const own = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && /:focus(?!-within)/.test(rule.selectorText));
    return [getComputedStyle(document.activeElement!).outlineStyle, own.length > 0, own.filter(({ style }) => (style.outlineStyle && style.outlineStyle !== "none") || style.borderColor || style.boxShadow).map((rule) => rule.selectorText)];
  })).toEqual(["none", true, []]);
  if (process.env.SHOTS) { await sleep(500); await app.snapshot(join(process.env.SHOTS, "focus.png")); }
  await app.press("Escape");
  await app.eval(() => window.__cf.settings.getState().set("highContrast", false));
  await app.click("Vista");
  await app.until("its links", () => document.querySelector('.reading a[data-local="otro.md"]') !== null);
  await app.eval(() => document.querySelector<HTMLElement>('.reading a[data-local="otro.md"]')!.click());
  await eventually("the other one", () => app.eval(() => document.querySelector(".editor-where .name")?.textContent === "docs/otro.md"));
});
it("a picture opens like any other file, at the right of the terminals, and follows the disk", async () => {
  await app.click("img", { within: ".tree" });
  await app.until("its row", () => document.querySelector('.tree [title="docs/img/uno.png"]') !== null);
  await app.click(/^uno\.png/, { within: '.tree .entry:has([title="docs/img/uno.png"])' });
  await app.until("the picture", () => (document.querySelector<HTMLImageElement>(".editor .canvas img")?.naturalWidth ?? 0) === 40);
  // The palette of the one before may still be going away.
  await eventually("no window", async () => (await dialog()) === null);
  expect(await names()).toContain("uno.png");
  expect(await app.eval(() => document.querySelector(".editor-where")!.textContent)).toContain("40×20");
  // Under them where there is no room for both.
  expect(await app.eval(() => {
    const [panes, editor] = [".desk-panes", ".desk-editor"].map((one) => document.querySelector(one)!.getBoundingClientRect());
    return document.querySelector(".desk.to-row") ? editor.left >= panes.right : editor.top >= panes.bottom;
  })).toBe(true);
  await app.click("Ampliar", { within: ".editor .zoom" });
  expect(await app.eval(() => document.querySelector(".editor .zoom")!.textContent)).toContain("125");
  writeFileSync(file("docs/img/uno.png"), png(60, 30, () => [40, 40, 200]));
  await app.until("the new one", () => (document.querySelector<HTMLImageElement>(".editor .canvas img")?.naturalWidth ?? 0) === 60);
});
it("a PDF, a page and a table are seen in their tab, and a page runs nothing", async () => {
  writeFileSync(file("manual.pdf"), pdf(3));
  writeFileSync(file("datos.csv"), "nombre,precio\nBase,10\n");
  writeFileSync(file("estilo.css"), "h1 { color: rgb(200, 0, 0); }");
  writeFileSync(file("pagina.html"), '<link rel="stylesheet" href="estilo.css"><h1>Hola</h1><img src="docs/img/uno.png"><img src="https://example.com/x.png"><script>parent.malo = 1</script>');
  const press = async (name: string) => {
    await app.until(name, (name) => document.querySelector(`.tree [title="${name}"]`) !== null, name);
    await app.click(new RegExp(`^${name}`), { within: `.tree .entry:has([title="${name}"])` });
  };
  await press("manual.pdf");
  await app.until("its pages", () => document.querySelector(".editor .pages")?.textContent === "1/3", undefined, 15_000);
  expect(await dialog()).toBeNull();
  await press("datos.csv");
  await app.until("the table", () => document.querySelector(".editor .csv.head")?.textContent === "nombreprecio");
  await press("pagina.html");
  const page = () => app.eval(() => document.querySelector<HTMLIFrameElement>(".editor iframe")?.srcdoc ?? "");
  await eventually("the page", async () => (await page()).includes("Hola"));
  expect(await page()).toContain("rgb(200, 0, 0)");
  expect(await page()).toContain('src="data:image/png');
  expect(await page()).not.toMatch(/<script|example\.com/);
  expect(await app.eval(() => ({ sandbox: document.querySelector(".editor iframe")!.getAttribute("sandbox"), bad: "malo" in window }))).toEqual({ sandbox: "", bad: false });
  if (process.platform !== "win32") {
    // Asked to, it runs, with what is beside it, and reaches neither the window, nor the app, nor the network.
    writeFileSync(file("suma.js"), "window.suma = 2 + 3;");
    writeFileSync(file("viva.html"), `<h1>Viva</h1><script src="suma.js"></script><script src="https://example.com/x.js"></script><script>
      (async () => {
        const can = async (what) => { try { return (await what()) ?? "yes"; } catch { return "no"; } };
        localStorage.setItem("a", "1");
        document.body.append("dibujado");
        parent.postMessage({ live: {
          suma: window.suma, kept: localStorage.getItem("a"), drawn: document.body.textContent.includes("dibujado"),
          app: typeof window.__TAURI_INTERNALS__, window: await can(() => parent.document.title),
          net: await can(async () => void (await fetch("http://127.0.0.1:1440/"))), orders: await can(async () => void (await fetch("ipc://localhost/boot", { method: "POST" }))),
        } }, "*");
      })();
    </script>`);
    await app.eval(() => addEventListener("message", ({ data }) => data?.live && ((window as unknown as { live: unknown }).live = data.live)));
    await press("viva.html");
    await app.until("the offer", () => document.querySelector(".editor .page iframe[srcdoc]") !== null && document.querySelector(".editor .note button") !== null);
    await sleep(300);
    expect(await app.eval(() => "live" in window)).toBe(false);
    await app.click("Ejecutar", { within: ".editor .note" });
    await app.until("it runs", () => "live" in window);
    expect(await app.eval(() => [(window as unknown as { live: unknown }).live, document.querySelector(".editor iframe")!.getAttribute("sandbox")])).toEqual([{ suma: 5, kept: "1", drawn: true, app: "undefined", window: "no", net: "no", orders: "no" }, "allow-scripts"]);
    expect(await app.eval(() => document.querySelector(".editor .note"))).toBeNull();
    if (process.env.MINE) {
      writeFileSync(file("barra.html"), readFileSync(process.env.MINE));
      await press("barra.html");
      await app.click("Ejecutar", { within: ".editor .note" });
      await sleep(1000);
      await app.snapshot(join(process.env.SHOTS!, "barra.png"));
    }
    await press("pagina.html");
  }
  if (process.env.SHOTS) { await sleep(500); await app.snapshot(join(process.env.SHOTS, "page.png")); await press("manual.pdf"); await sleep(1200); await app.snapshot(join(process.env.SHOTS, "pdf.png")); }
});
it("a file and a folder are deleted, after asking, and what was open of them closes", async () => {
  const remove = async (path: string, answer: string) => {
    await app.eval((path) => { const one = document.querySelector<HTMLElement>(`.tree [title="${path}"]`)!; const box = one.getBoundingClientRect(); one.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + 9, clientY: box.y + 9 })); }, path);
    await app.click(/^Borrar…/, { within: '[role="menu"]' });
    await app.click(answer, { within: '[role="dialog"]' });
    await eventually("answered", async () => (await dialog()) === null);
  };
  await remove("docs/vista.md", "Cancelar");
  expect(existsSync(file("docs/vista.md"))).toBe(true);
  await remove("docs/vista.md", "Borrar");
  await eventually("it went", async () => !existsSync(file("docs/vista.md")) && !(await names()).includes("vista.md"));
  await remove("docs", "Borrar");
  await eventually("all of it", async () => !existsSync(file("docs")) && !(await tree()).some((one) => one.startsWith("docs")));
  expect((await names()).filter((one) => /uno\.png|otro\.md|manual\.md/.test(one ?? ""))).toEqual([]);
});
it("a file is found by part of its name", async () => {
  await perform(app, "file.find");
  await eventually("the field", () => app.eval(() => document.activeElement?.classList.contains("find-file") === true));
  await app.fill(".find-file", "uia");
  await eventually("the one", async () => (await tree()).join() === "src/ui/a.ts");
  await app.press("Enter");
  await eventually("it opened", () => app.eval(() => document.querySelector(".editor-where .name")?.textContent === "src/ui/a.ts"));
  await app.click("Borrar la búsqueda");
});
it("the page cannot name what is outside a project, nor inside its .git", async () => {
  const outside = (command: string, args: object) => app.invoke(command, args).then(() => "done", (error: Error) => error.message);
  expect(await outside("file_read", { root: "/etc", path: "hosts", unless: null })).toContain("OUTSIDE");
  expect(await outside("file_read", { root, path: "../../x", unless: null })).toContain("OUTSIDE");
  expect(await outside("file_save", { root, path: ".git/hooks/pre-commit", text: "x", stamp: null })).toContain("OUTSIDE");
  expect(await outside("list_folder", { root, path: ".git" })).toContain("OUTSIDE");
});
it("opening files does not start the terminals again, large or small", async () => {
  const id = await front(app);
  const pid = () => app.eval(async (id) => (await window.__cf.ipc.termStats()).find((one: { id: string }) => one.id === id)?.pid, id);
  const before = await pid();
  await app.click("Ampliar el editor");
  await app.until("only the editor", () => document.querySelector(".panes") === null);
  await app.click("Devolver a su tamaño");
  await app.until("both", () => document.querySelector(".panes") !== null && document.querySelector(".editor") !== null);
  expect(await pid()).toBe(before);
  await app.resize(760, 620);
  await app.until("one over the other", () => document.querySelector(".desk")!.classList.contains("to-column"));
  await app.resize(1180, 760);
});
it("the next time the same files are open", async () => {
  const before = await names();
  expect(before.length).toBeGreaterThan(2);
  await sleep(400);
  const { profile } = app;
  await app.quit();
  app = await launch(profile);
  await eventually("the same ones", async () => JSON.stringify(await names()) === JSON.stringify(before), 12_000);
  await app.until("their text", () => document.querySelector(".cm-line") !== null);
});
