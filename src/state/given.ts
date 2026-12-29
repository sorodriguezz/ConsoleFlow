import { create } from "zustand";
import type { Attachment } from "../lib/contracts";
import { ipc } from "../lib/ipc";
import { type Mark, NEW } from "../term/message";

/** One that went in a message already sent, with what the program wrote in its place. */
export interface Sent {
  file: Attachment;
  number: string;
}
/** What is seen in large while the pointer is over it. */
export interface Peek {
  file: Attachment;
  url: string;
  left: number;
  bottom: number;
}

/** What was given to the program of each pane with the message that is being written, to see it. The
 *  message is the program's: this only remembers what went in it, and what was seen of each. */
export const useGiven = create<{ by: Record<string, Attachment[]>; marks: Record<string, Mark>; sent: Record<string, Sent[]>; peek: Peek | null }>(() => ({ by: {}, marks: {}, sent: {}, peek: null }));

export const markOf = (file: Attachment) => useGiven.getState().marks[file.id] ?? NEW;
/** Those that are in the message, without the ones deleted there. */
export const present = (pane: string) => (useGiven.getState().by[pane] ?? []).filter((one) => !markOf(one).out);

const put = (pane: string, next: Attachment[]) =>
  useGiven.setState(({ by: { [pane]: _old, ...by } }) => ({ by: next.length > 0 ? { ...by, [pane]: next } : by }));
export const remember = (pane: string, some: Attachment[]) => put(pane, [...(useGiven.getState().by[pane] ?? []), ...some]);
export function forget(pane: string, id?: string) {
  const all = useGiven.getState().by[pane];
  if (!all) return;
  const gone = id ? all.filter((one) => one.id === id) : all;
  drop(pane, gone);
  for (const one of gone) void ipc.attachRemove(one.id);
}
function drop(pane: string, gone: Attachment[]) {
  put(pane, (useGiven.getState().by[pane] ?? []).filter((one) => !gone.includes(one)));
  useGiven.setState(({ marks }) => ({ marks: Object.fromEntries(Object.entries(marks).filter(([id]) => !gone.some((one) => one.id === id))) }));
}
/** The message went: those with a number stay, to be seen again from what the program leaves written. */
export function send(pane: string) {
  const went = present(pane).flatMap((file) => {
    const { number } = markOf(file);
    return number && file.kind === "image" ? [{ file, number }] : [];
  });
  if (went.length > 0) {
    drop(pane, went.map((one) => one.file));
    useGiven.setState(({ sent }) => ({ sent: { ...sent, [pane]: [...(sent[pane] ?? []), ...went] } }));
  }
  forget(pane);
}
/** The pane is closed. */
export function forgetAll(pane: string) {
  forget(pane);
  const { [pane]: went, ...sent } = useGiven.getState().sent;
  if (!went) return;
  useGiven.setState({ sent, peek: null });
  for (const one of went) void ipc.attachRemove(one.file.id);
}
