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
