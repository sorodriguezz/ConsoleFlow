import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { eventually, perform, run } from "./page";

/** The files at the right are the ones of where the terminal is, and what is open is not lost on the way. */
let app: App;
let id = "";
const base = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-follow-")));
const at = (...parts: string[]) => join(base, ...parts);
const names = () => app.eval(() => [...document.querySelectorAll('.tree [role="treeitem"] span.name')].map((one) => one.textContent));
const head = () => app.eval(() => document.querySelector(".files-head .name")?.textContent);
const tabs = () => app.eval(() => [...document.querySelectorAll(".editor .file-tab")].map((one) => `${one.querySelector(".name")!.textContent}${one.matches(".active") ? "*" : ""}${one.matches(".dirty") ? "!" : ""}`));
const where = () => app.eval(() => document.querySelector(".editor-where .name")?.textContent);
const shown = (list: string[]) => eventually(`${list}`, async () => JSON.stringify(await names()) === JSON.stringify(list)).catch(async (error) => {
  throw new Error(`${error} · ${JSON.stringify({ names: await names(), head: await head(), state: await app.eval((id) => { const s = window.__cf.workspace.getState(); return { pane: s.panes[id], git: s.git[id], projects: s.projects.map((one: { path: string }) => one.path), tree: document.querySelector(".tree")?.textContent }; }, id) })}`);
});
const open = (name: string) => app.click(new RegExp(`^${name}`), { within: `.tree .entry:has([title$="${name}"])` });
const go = (path: string) => run(app, `cd '${path}'`, id);
const write = async (text: string) => { await app.until("its text", () => !!document.querySelector(".editor .cm-content .cm-line")?.textContent); await app.eval((text) => { const one = document.querySelector<HTMLElement>(".editor .cm-content")!; one.focus(); document.execCommand("insertText", false, text); }, text); await eventually("unsaved", async () => (await tabs()).some((one) => one.endsWith("!"))); };

beforeAll(async () => {
  for (const dir of ["casa/uno/dentro", "casa/dos", "repo/src/ui", "aparte"]) mkdirSync(at(dir), { recursive: true });
  for (const file of ["casa/raiz.txt", "casa/uno/a.txt", "casa/uno/dentro/hondo.txt", "casa/dos/b.txt", "repo/leeme.txt", "repo/src/ui/c.txt", "aparte/d.txt"]) writeFileSync(at(file), `${file}\n`);
  execFileSync("git", ["init", "-q", "-b", "main", at("repo")]);
  app = await launch();
  await app.shows(/%/);
  await app.resize(1280, 800);
  id = await app.eval((cwd) => window.__cf.openTab({ cwd }), at("casa"));
  await app.shows(/%/, id);
  await perform(app, "view.files");
});
afterAll(closeAll);

it("a folder that is no repository is shown as the terminal goes into it, and out", async () => {
  await shown(["dos", "uno", "raiz.txt"]);
  await go(at("casa/uno"));
  await shown(["dentro", "a.txt"]);
  expect(await head()).toBe("uno");
  await run(app, "cd ..", id);
  await eventually("back", async () => (await head()) === "casa");
  expect(await names()).toContain("raiz.txt");
});

it("what is open stays, with its changes, and is saved where it was", async () => {
  await go(at("casa/uno"));
  await shown(["dentro", "a.txt"]);
  await open("a.txt");
  await eventually("it", async () => (await tabs()).join() === "a.txt*");
  await write("mío ");
  // To another folder, to a repository, and to one that has nothing to do with them.
  for (const [dir, list] of [["casa/dos", ["b.txt"]], ["repo", ["src", "leeme.txt"]], ["aparte", ["d.txt"]]] as [string, string[]][]) {
    await go(at(dir));
    await shown(list);
    await eventually(`still there in ${dir}`, async () => (await tabs()).join() === "a.txt*!");
  }
  expect(await where()).toMatch(/casa\/uno\/a\.txt$/);
  await open("d.txt");
  await eventually("both", async () => (await tabs()).join() === "a.txt!,d.txt*");
  await app.click(/^a\.txt/, { within: ".editor [role=tablist]" });
  await eventually("the first", async () => (await tabs()).join() === "a.txt*!,d.txt");
  await app.click("Guardar", { within: ".editor-where" });
  await eventually("saved", async () => readFileSync(at("casa/uno/a.txt"), "utf8").startsWith("mío "));
  expect(existsSync(at("aparte/a.txt"))).toBe(false);
  if (process.env.SHOTS) await app.snapshot(join(process.env.SHOTS, "seguir.png"));
});

it("another terminal has its own, and coming back finds what was there", async () => {
  const other = await app.eval((cwd) => window.__cf.openTab({ cwd }), at("casa/dos"));
  await app.shows(/%/, other);
  await eventually("the other folder", async () => (await names()).join() === "b.txt");
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), id);
  await shown(["d.txt"]);
  await eventually("its files", async () => (await tabs()).join() === "a.txt*,d.txt");
});

it("in a repository all of it is shown, open where the terminal is", async () => {
  await go(at("repo/src/ui"));
  await shown(["src", "ui", "c.txt", "leeme.txt"]);
  expect(await head()).toBe("repo");
  expect(await app.eval(() => document.querySelector(".tree .stands")?.closest("button")?.title)).toBe("src/ui");
});

it("the same file from two places is one", async () => {
  await go(at("casa"));
  await shown(["dos", "uno", "raiz.txt"]).catch(async () => expect(await names()).toContain("raiz.txt"));
  await app.eval(({ id, path }) => window.__cf.openFile(window.__cf.workspace.getState().panes[id], path), { id, path: at("casa/uno/dentro/hondo.txt") });
  await eventually("open", async () => (await tabs()).includes("hondo.txt*"));
  const many = (await tabs()).length;
  // The folder becomes a project of its own.
  const project = await app.eval((cwd) => window.__cf.openTab({ cwd }), at("casa/uno/dentro"));
  await app.shows(/%/, project);
  await shown(["hondo.txt"]);
  await open("hondo.txt");
  await eventually("in front", async () => (await tabs()).includes("hondo.txt*"));
  expect(await app.eval(() => window.__cf.editor.getState().files.filter((one: { path: string }) => one.path.endsWith("hondo.txt")).length)).toBe(1);
  await app.eval((id) => document.querySelector<HTMLElement>(`[data-session="${id}"] .session`)!.click(), id);
  await eventually("the same ones", async () => (await tabs()).length === many);
});

it("a name is looked for in the folder that is shown, and what is found is opened", async () => {
  await go(at("casa/uno"));
  await eventually("there", async () => (await names()).includes("a.txt"));
  await app.fill(".find-file", "hondo");
  await shown(["hondo.txt"]);
  await app.fill(".find-file", "raiz");
  await eventually("nothing above", async () => (await names()).length === 0);
  await app.fill(".find-file", "");
  await app.click("Buscar dentro de los archivos", { within: ".files-find" });
  await app.fill(".find-file", "casa/");
  await eventually("only from here", async () => JSON.stringify(await app.eval(() => [...document.querySelectorAll<HTMLElement>(".hits section > .file")].map((one) => one.title).sort())) === JSON.stringify(["uno/a.txt", "uno/dentro/hondo.txt"]));
  await app.click("Buscar dentro de los archivos", { within: ".files-find" });
});
