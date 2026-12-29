import { getCurrentWindow, ProgressBarStatus } from "@tauri-apps/api/window";
import { terms } from "../term/term";
import type { Progress } from "../term/osc";
import { useWorkspace } from "./workspace";

const STATUS = { going: ProgressBarStatus.Normal, paused: ProgressBarStatus.Paused, failed: ProgressBarStatus.Error };

/** The progress of a terminal that is not over, also over the icon in the Dock or the task bar. With several, the one
 *  that has the least done. */
export function startProgress() {
  const all = new Map<string, Progress>();
  let shown = "";
  const show = () => {
    const known = [...all.values()].filter((one) => one.value !== null).sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
    const one = known[0];
    const next = one ? { status: STATUS[one.state], progress: one.value ?? 0 } : { status: ProgressBarStatus.None };
    if (JSON.stringify(next) === shown) return;
    shown = JSON.stringify(next);
    void getCurrentWindow().setProgressBar(next).catch(() => {});
  };
  const watched = new Map<string, () => void>();
  const follow = () => {
    for (const [id, term] of terms) {
      if (watched.has(id)) continue;
      watched.set(
        id,
        term.subscribe(() => {
          const { progress } = term.snapshot();
          if (all.get(id) === (progress ?? undefined)) return;
          if (progress) all.set(id, progress);
          else all.delete(id);
          show();
        }),
      );
    }
    for (const [id, stop] of watched) {
      if (terms.has(id)) continue;
      stop();
      watched.delete(id);
      if (all.delete(id)) show();
    }
  };
  useWorkspace.subscribe((now, before) => {
    if (now.panes !== before.panes) queueMicrotask(follow);
  });
}
