import "@fontsource-variable/cascadia-code";
import "@fontsource-variable/fira-code";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/roboto-mono";
import "@fontsource-variable/source-code-pro";

/** The letters to choose from: the ones that come with the app, which nobody has to install, and the ones this computer has. */

/** The first, `JetBrains Mono`, is what there is when nothing was chosen. */
export const OURS = ["Cascadia Code", "Fira Code", "Geist Mono", "Roboto Mono", "Source Code Pro"];
/** Of one width, and known. A page cannot ask which ones there are, only whether one is. */
const KNOWN = [
  "SF Mono", "Menlo", "Monaco", "Andale Mono", "PT Mono", "Courier New", "Consolas", "Cascadia Mono", "Lucida Console", "Ubuntu Mono", "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono",
  "Hack", "Iosevka", "Inconsolata", "IBM Plex Mono", "Space Mono", "Anonymous Pro", "Monaspace Neon", "Monaspace Argon", "Maple Mono", "Victor Mono", "Commit Mono", "Comic Mono", "Fantasque Sans Mono",
  "Operator Mono", "Berkeley Mono", "MonoLisa", "MesloLGS NF", "MesloLGS Nerd Font", "JetBrainsMono Nerd Font", "FiraCode Nerd Font", "Hack Nerd Font", "CaskaydiaCove Nerd Font",
];

let pen: CanvasRenderingContext2D | null = null;
/** One that is there is as wide whatever would be used without it. */
export function hasFont(name: string): boolean {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return false;
  const [one, other] = ["monospace", "serif"].map((without) => {
    if (!pen) return 0;
    pen.font = `72px "${name.replace(/["\\]/g, "")}", ${without}`;
    return pen.measureText("mmmiiiWWW.il0").width;
  });
  return Math.abs(one - other) < 0.1;
}
let found: string[] | null = null;
export const fontsHere = () => (found ??= KNOWN.filter(hasFont));

const ready = new Set<string>();
/** Its file is read before it is used: a terminal measures its letter once. */
export async function readyFont(name: string): Promise<boolean> {
  if (!OURS.includes(name) || ready.has(name)) return false;
  await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 14px "${name} Variable"`, "añ─→"))).catch(() => {});
  ready.add(name);
  return true;
}
/** How it is asked for, or nothing while it cannot be drawn yet. */
export function faceOf(name: string): string {
  if (!name) return "";
  const plain = name.replace(/["\\]/g, "");
  if (!OURS.includes(plain)) return `"${plain}", `;
  return ready.has(plain) ? `"${plain} Variable", ` : "";
}
