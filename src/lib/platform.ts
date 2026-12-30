/** What machine this is, told once by the Rust side when the page starts. */
export const platform = { os: "macos", arch: "", home: "", version: "", updates: false, locale: null as string | null };
export const isMac = () => platform.os === "macos";
export const isWindows = () => platform.os === "windows";

/** `~/Desktop/x` for what is inside the home folder. */
export function shortPath(path: string): string {
  const { home } = platform;
  return home && (path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`)) ? `~${path.slice(home.length)}` : path;
}
export const baseName = (path: string) => path.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || path;

/** On a Mac `/tmp` is a link: the shell says one name, and the system the other. */
const bare = (path: string) => path.replace(/^\/private(?=\/(tmp|var|etc)(\/|$))/, "");
/** The same place, whichever of its names it is called by. */
export const samePath = (a: string, b: string) => bare(a) === bare(b);
/** `path` inside `root`, if it is. */
export function within(root: string, path: string): string | null {
  const parts: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && (part !== "" || parts.length === 0)) parts.push(part);
  }
  const base = `${bare(root.replaceAll("\\", "/")).replace(/\/$/, "")}/`;
  const whole = bare(parts.join("/"));
  return whole.startsWith(base) && whole.length > base.length ? whole.slice(base.length) : null;
}
