import { sentText } from "./message";

/** Going from one message to another in an agent that has the whole screen. What went by is only in the agent: here there is
 *  its wheel, what it draws, and the row it leaves at the top with the message that led to what is seen, which takes to that
 *  message when it is pressed. */
export interface Inside {
  /** What is drawn, from top to bottom. */
  rows: () => string[];
  /** Steps of the wheel: up when negative. */
  wheel: (steps: number) => void;
  /** A click on the first row. */
  press: () => void;
  /** Somebody typed or moved it meanwhile: it is theirs. */
  stopped: () => boolean;
}

/** The message in the first row, if it has one. */
export const headOf = (row: string | undefined) => /^[›❯>]\s+(\S.*)$/.exec(row ?? "")?.[1].trim() ?? null;

/** The same one, though at the top it is cut to a line and in its place it goes on in the next. */
function alike(head: string | null, text: string): boolean {
  const [a, b] = [head ?? "", text].map((one) => one.replace(/…$/, "").trimEnd());
  return a !== "" && (a.startsWith(b) || b.startsWith(a));
}

/** Without the last rows, where agents say all the time what they are doing. */
export const seenIn = (rows: string[]) => rows.slice(0, Math.ceil((rows.length * 2) / 3)).join("\n");

/** Until what was asked for is drawn. Says `false` when it changed nothing. */
async function settled(on: Inside, act: () => void, most = 350): Promise<boolean> {
  const before = seenIn(on.rows());
  act();
  let last = before;
  for (let still = 0, end = Date.now() + most; Date.now() < end && still < 2; ) {
    await new Promise((done) => setTimeout(done, 20));
    const now = seenIn(on.rows());
    still = now !== before && now === last ? still + 1 : 0;
    last = now;
  }
  return last !== before;
}

/** The first message on screen from that row on, by its first line, without the one being written. */
function firstFrom(rows: string[], from: number): { y: number; text: string } | null {
  for (let y = from; y < rows.length; y++) {
    const text = headOf(rows[y]);
    if (text && sentText(rows.slice(y, y + 4), rows[y - 1] ?? "")) return { y, text };
  }
  return null;
}

/** Rows from the top where a message is as good as at it. */
const NEAR = 4;

/** To the message before what is seen. `landed` is what was seen when the last one was reached: from there, the first row is
 *  that same message. Says `false` when there is none before. */
export async function hopUp(on: Inside, landed: string | null): Promise<boolean> {
  const was = headOf(on.rows()[0]);
  // With a long conversation it may stop a line before it, and then the first row is already the one before.
  const there = seenIn(on.rows()) === landed && (firstFrom(on.rows(), 1)?.y ?? NEAR) >= NEAR;
  if (was && !there && (await settled(on, on.press))) return true;
  for (let tries = 0; tries < 8 && !on.stopped(); tries++) {
    if (!(await settled(on, () => on.wheel(-1), 700))) return false;
    const rows = on.rows();
    const now = headOf(rows[0]);
    const below = firstFrom(rows, 1);
    // Two in a row may say the same: then the other one is still there, under it.
    if (now && (now !== was || headOf(rows[below?.y ?? -1]) === was)) {
      await settled(on, on.press);
      return true;
    }
    // With nothing at the top there is none over it, unless it is already in sight.
    if (!now && was) return below !== null && headOf(rows[below.y]) !== was;
  }
  return false;
}

/** To the one after, or to the end. */
export async function hopDown(on: Inside): Promise<void> {
  /** Lines of each step, as last seen. Many at once may go faster. */
  let pace = 2;
  for (const end = Date.now() + 15_000; Date.now() < end && !on.stopped(); ) {
    const rows = on.rows();
    const was = headOf(rows[0]);
    // With none at the top, one that is almost there is where it already was.
    const next = firstFrom(rows, was ? 1 : NEAR);
    // Less than what is seen, so that none goes by unseen.
    const steps = Math.max(1, Math.floor(next ? next.y / (pace * 1.5) : rows.length / 4));
    if (!(await settled(on, () => on.wheel(steps)))) return;
    if (!next) continue;
    // Looked for where it was, and not at the top: there it is written in another way, cut to a single line.
    const now = on.rows();
    const after = firstFrom(now, 1);
    // One that is gone from there and is not the one at the top was moved by the agent, that had not measured all of it yet.
    const passed = (after?.text !== next.text || after.y >= next.y) && alike(headOf(now[0]), next.text);
    if (after?.text === next.text && after.y < next.y) pace = Math.max(0.5, (next.y - after.y) / steps);
    if (passed) return void (await settled(on, on.press));
  }
}
