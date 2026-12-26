/**
 * The page behaves like an application and not like a web page in a browser: no Reload, no Inspect, no
 * Back, no print dialog. The native half is in `src-tauri/src/web_chrome.rs`.
 */
import { isMac } from "./platform";

/** Whether a browser would take these keys for itself. */
export function isBrowserKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMac()): boolean {
  if (/^F(3|5|7|12)$/.test(e.key)) return true;
  // ⌥← moves by words on a Mac; elsewhere Alt+← is "back".
  if (!mac && e.altKey && !e.ctrlKey) return e.key === "ArrowLeft" || e.key === "ArrowRight";
  // Off a Mac, Ctrl+Alt is how AltGr arrives: those keys are typing a letter.
  if (mac ? !e.metaKey : !e.ctrlKey || e.altKey) return false;
  const letter = e.code.startsWith("Key") ? e.code.slice(3) : "";
  if (letter === "") return false;
  if ((e.altKey || e.shiftKey) && "IJCKM".includes(letter)) return true;
  return "RPFGUSOJD".includes(letter);
}

export function installBrowserManners(openMenu: (event: MouseEvent) => void): void {
  // On `window` and not capturing: whatever the app does with the click or the key has been done.
  window.addEventListener("contextmenu", (event) => {
    if (!event.defaultPrevented) openMenu(event);
    event.preventDefault();
  });
  window.addEventListener("keydown", (event) => {
    if (isBrowserKey(event)) event.preventDefault();
  });
  // A file dropped where nobody expects it would replace the page.
  for (const name of ["dragover", "drop"]) window.addEventListener(name, (event) => event.preventDefault());
}
