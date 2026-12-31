import type { Terminal } from "@xterm/xterm";

/**
 * An agent that takes the whole screen takes the mouse too, and draws by itself what is being selected. Claude Code does it
 * in a blue of its own, whatever the colours here. These are the ones of its themes, as version 2.1.358 asks for them;
 * the themes that only use the sixteen of the terminal follow them already.
 */
const ITS = [0x194c7f, 0x1a4c7f, 0xbfdcff];

/** What `CSI … m` carries, with its ground changed where it is one of those. It is changed in place, and nothing is made: this
 *  is read for every colour that is printed. */
export function retint(params: ArrayLike<number> & { [at: number]: number }, length: number, to: number): boolean {
  let changed = false;
  for (let i = 0; i + 4 < length; i++) {
    if (params[i] !== 48 && params[i] !== 38) continue;
    if (params[i + 1] !== 2) {
      // `38;5;n`: what follows is a number of a list, and not another order.
      if (params[i + 1] === 5) i += 2;
      continue;
    }
    if (params[i] === 48 && ITS.includes((params[i + 2] << 16) | (params[i + 3] << 8) | params[i + 4])) {
      [params[i + 2], params[i + 3], params[i + 4]] = [to >> 16, (to >> 8) & 255, to & 255];
      changed = true;
    }
    i += 4;
  }
  return changed;
}

/** The same with every colour that is asked for by its red, green and blue, whether it is of the letter or of its ground. */
export function translate(params: ArrayLike<number> & { [at: number]: number }, length: number, to: (color: number) => number) {
  for (let i = 0; i + 4 < length; i++) {
    if (params[i] !== 48 && params[i] !== 38) continue;
    if (params[i + 1] !== 2) {
      if (params[i + 1] === 5) i += 2;
      continue;
    }
    const color = (params[i + 2] << 16) | (params[i + 3] << 8) | params[i + 4];
    const next = to(color);
    if (next !== color) [params[i + 2], params[i + 3], params[i + 4]] = [next >> 16, (next >> 8) & 255, next & 255];
    i += 4;
  }
}

type Params = { params: Int32Array; length: number };
/** `to` says the colour of the moment, or nothing when what is printed is not of an agent with the mouse. `today`, the one that
 *  a colour of the prompt has now: a shell that draws again the line it is in does it with the ones it read before. */
export function retintPrinted(xterm: Terminal, to: () => string | null, today: (color: number) => number) {
  const input = (xterm as unknown as { _core?: { _inputHandler?: { charAttributes?: (params: Params) => boolean } } })._core?._inputHandler;
  // Another version of xterm.js may do it in another way: then it is seen as it is asked for.
  if (typeof input?.charAttributes !== "function") return;
  const before = input.charAttributes;
  input.charAttributes = function (params) {
    if (params.length > 4 && params.params?.length >= params.length) {
      const color = to();
      if (color) retint(params.params, params.length, Number.parseInt(color.slice(1), 16));
      translate(params.params, params.length, today);
    }
    return before.call(this, params);
  };
}
