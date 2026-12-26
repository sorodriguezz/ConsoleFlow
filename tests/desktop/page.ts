import { type App, PATIENCE } from "./driver.ts";

/** What the page leaves for the suites, and only in the builds they drive. */
// biome-ignore lint: the stores as they are, without their types on this side
export type Cf = { terms: Map<string, any>; perform: (action: string) => void; setLanguage: (language: string, locale: string) => string; workspace: any; settings: any; notices: any; given: any; ipc: any; cameBack: (focused: boolean) => void; openFile: (pane: any, text: string) => Promise<void>; attachPaths: (pane: any, paths: string[]) => Promise<void> };
declare global {
  interface Window {
    __cf: Cf;
  }
}
export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const perform = (app: App, action: string) => app.eval((action) => window.__cf.perform(action), action);
export const set = (app: App, key: string, value: unknown) => app.eval(({ key, value }) => window.__cf.settings.getState().set(key, value), { key, value });
export const panes = (app: App) => app.eval(() => Object.values(window.__cf.workspace.getState().panes) as { id: string; cwd: string; projectId: string; agent: string | null; profile: { name: string } }[]);
export const front = (app: App) =>
  app.eval(() => {
    const s = window.__cf.workspace.getState();
    return s.tabs.find((tab: { id: string }) => tab.id === s.active)?.focused as string;
  });
export const notices = (app: App) =>
  app.eval(() => window.__cf.notices.getState().all as { id: string; kind: string; state: string; title: string; sessionId: string; projectId: string; certainty: string; how: string | null; fingerprint: string; request: { action: string; tool: string } | null }[]);
export const open = async (app: App) => (await notices(app)).filter((n) => n.state === "open");
export const blocks = (app: App, pane?: string) =>
  app.eval((pane) => {
    const s = window.__cf.workspace.getState();
    const term = window.__cf.terms.get(pane ?? s.tabs.find((tab: { id: string }) => tab.id === s.active).focused);
    return term.snapshot().blocks.map((b: Record<string, unknown>) => ({ id: b.id, command: b.command, exit: b.exit, done: b.endedAt !== null, cwd: b.cwd })) as { id: string; command: string; exit: number | null; done: boolean; cwd: string }[];
  }, pane);
/** Runs a command where the keyboard is and waits for its block to close. */
export async function run(app: App, command: string, pane?: string) {
  const before = (await blocks(app, pane)).filter((b) => b.done).length;
  await app.type(`${command}\r`, pane);
  const end = Date.now() + 10_000 * PATIENCE;
  for (;;) {
    const now = (await blocks(app, pane)).filter((b) => b.done);
    if (now.length > before) return now.at(-1)!;
    if (Date.now() > end) throw new Error(`${command} did not end\n${await app.screen(pane)}`);
    await sleep(30);
  }
}
export async function eventually<T>(what: string, look: () => Promise<T | false | undefined | null>, ms = 8_000): Promise<T> {
  const end = Date.now() + ms * PATIENCE;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`);
    await sleep(40);
  }
}
/** Another tab, once it is the one in front: until then what is typed goes to the one that was. */
export async function newTab(app: App) {
  const before = (await panes(app)).map((pane) => pane.id);
  await perform(app, "tab.new");
  return eventually("the new tab", async () => { const id = await front(app); return !before.includes(id) && id; });
}
/** Another pane beside this one, ready to be typed into. */
export async function split(app: App, dir: "Right" | "Down" = "Right") {
  const before = (await panes(app)).length;
  await perform(app, `pane.split${dir}`);
  await eventually("another pane", async () => (await panes(app)).length > before);
  const id = await front(app);
  await app.shows(/%/, id);
  return id;
}
export async function closePane(app: App) {
  const id = await front(app);
  await perform(app, "pane.close");
  await eventually("the pane to close", async () => !(await panes(app)).some((pane) => pane.id === id));
}
