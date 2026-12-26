import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac } from "./platform";

/**
 * Says on the page (`<html data-full>`) whether the window is in full screen, where macOS takes its
 * three buttons away and the room kept for them is wasted.
 */
export async function watchFullScreen() {
  if (!isMac()) return;
  const look = async () => void document.documentElement.toggleAttribute("data-full", await getCurrentWindow().isFullscreen());
  let later: number[] = [];
  await getCurrentWindow().onResized(() => {
    void look();
    // On the way out the window only says so once the animation ends, after its last change of size.
    for (const one of later) clearTimeout(one);
    later = [300, 900, 1800].map((ms) => window.setTimeout(() => void look(), ms));
  });
  await look();
}
