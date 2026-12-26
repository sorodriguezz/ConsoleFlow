import { create } from "zustand";
import type { Attachment } from "../lib/contracts";
import { ipc } from "../lib/ipc";

/** What was given to the program of each pane with the message that is being written, to see it. The
 *  message is the program's: this only remembers what went in it. */
export const useGiven = create<{ by: Record<string, Attachment[]> }>(() => ({ by: {} }));

const put = (pane: string, next: Attachment[]) =>
  useGiven.setState(({ by: { [pane]: _old, ...by } }) => ({ by: next.length > 0 ? { ...by, [pane]: next } : by }));
export const remember = (pane: string, some: Attachment[]) => put(pane, [...(useGiven.getState().by[pane] ?? []), ...some]);
export function forget(pane: string, id?: string) {
  const all = useGiven.getState().by[pane];
  if (!all) return;
  const gone = id ? all.filter((one) => one.id === id) : all;
  put(pane, all.filter((one) => !gone.includes(one)));
  for (const one of gone) void ipc.attachRemove(one.id);
}
