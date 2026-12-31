import { t } from "../lib/i18n";
import { type Block, terms } from "../term/term";
import { listeners } from "./workspace";

/** Commands somebody allowed, written at the prompt of a terminal where they are seen. Nothing here decides to run anything. */

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The shell reads its start-up files first, and somebody's can take long. */
const PROMPT = 20_000;
const BEGIN = 5_000;

type Waiting = { began: (block: Block) => void; ended: (block: Block | null) => void };
const waiting = new Map<string, Waiting>();

export function startRuns() {
  const { command, finished, closed, exit } = listeners;
  listeners.command = (pane, block) => {
    command(pane, block);
    waiting.get(pane.id)?.began(block);
  };
  listeners.finished = (pane, block) => {
    finished(pane, block);
    waiting.get(pane.id)?.ended(block);
  };
  listeners.exit = (pane) => {
    exit(pane);
    waiting.get(pane.id)?.ended(null);
  };
  listeners.closed = (pane) => {
    closed(pane);
    waiting.get(pane)?.ended(null);
  };
}

/** Writes it and runs it. Says when it began; `ended` comes with its block, or with `null` if its terminal went first. */
export async function runAt(pane: string, line: string, focus = true): Promise<{ ended: Promise<Block | null> }> {
  if (waiting.has(pane)) throw new Error(t("Esa terminal ya está ejecutando algo.", "That terminal is already running something."));
  const until = Date.now() + PROMPT;
  for (;;) {
    const term = terms.get(pane);
    const phase = term?.snapshot().phase;
    if (!term || phase === "exited" || phase === "failed") throw new Error(t("La terminal se cerró antes de empezar.", "The terminal closed before it began."));
    if (term.atPrompt()) break;
    if (Date.now() > until) throw new Error(t("El shell no dice cuándo está listo, así que no se ejecutó nada.", "The shell does not say when it is ready, so nothing was run."));
    await sleep(50);
  }
  // One frame more: the prompt is drawn, and the shell reads.
  await sleep(50);
  const term = terms.get(pane);
  if (!term) throw new Error(t("La terminal se cerró antes de empezar.", "The terminal closed before it began."));
  let began = false;
  let resolve = (_block: Block | null) => {};
  let start = () => {};
  const ended = new Promise<Block | null>((done) => (resolve = done));
  const started = new Promise<void>((done) => (start = done));
  waiting.set(pane, {
    began: () => ((began = true), start()),
    ended: (block) => {
      // What was on the way before is not this one.
      if (block && !began) return;
      waiting.delete(pane);
      start();
      resolve(block);
    },
  });
  if (!term.draft(line, focus)) {
    waiting.delete(pane);
    throw new Error(t("Ese shell no acepta un comando de varias líneas.", "That shell does not take a command of several lines."));
  }
  term.send("\r");
  await Promise.race([started, sleep(BEGIN)]);
  if (!began && waiting.has(pane)) {
    waiting.delete(pane);
    // A quote that was not closed leaves the shell waiting for the rest.
    term.send("\x03");
    throw new Error(t("El shell no llegó a ejecutarlo. ¿Falta cerrar una comilla?", "The shell did not get to run it. Is a quote left open?"));
  }
  return { ended };
}
