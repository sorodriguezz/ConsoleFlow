/** What the shell and the programs say about themselves in between their output. */

/** The folder in an OSC 7 or a 9;9, or `null` if it is of another machine or is not a folder. */
export function readCwd(data: string, windows: boolean): string | null {
  const match = /^file:\/\/([^/]*)(\/.*)$/.exec(data);
  if (!match) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if ([...path].some((c) => c < " ")) return null;
  // `/C:/Users` is how a Windows path travels in an address.
  if (windows && /^\/[a-z]:/i.test(path)) path = path.slice(1).replace(/\//g, "\\");
  return path;
}

/** The command line, sent in base64 so that no character of it can end the mark. */
export function readCommand(data: string): string | null {
  if (!data.startsWith("E;")) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(data.slice(2)), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** A notification a program prints. It is the program's word: information, never a permission. */
export function readNotification(code: 9 | 777, data: string): string | null {
  let text = data;
  if (code === 9) {
    // `9;4` is progress and `9;9` is a folder: other things with the same number.
    if (/^\d+;/.test(data) || /^\d+$/.test(data)) return null;
  } else {
    const [kind, title, ...body] = data.split(";");
    if (kind !== "notify") return null;
    text = [title, body.join(";")].filter(Boolean).join(": ");
  }
  const clean = text.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return clean || null;
}

/** What the script that goes into a session of a server says of it (`remote.ts`): it stays there, there is no `tmux`, it was
 *  left behind, or how many of ours are waiting for somebody. */
export type SessionSays = "kept" | "missing" | "left" | number;
export function readSession(data: string): SessionSays | null {
  const said = /^consoleflow;(?:(kept|missing|left)|waiting=(\d{1,4}))$/.exec(data);
  return said && ((said[1] as SessionSays | undefined) ?? Number(said[2]));
}

/** What a program leaves in the clipboard (OSC 52), as `vim`, `tmux` or something over SSH do. One that asks for what is
 *  in it gets no answer: it may be a password. */
export function readClipboard(data: string): string | null {
  const at = data.indexOf(";");
  const body = data.slice(at + 1);
  if (at < 0 || !body || body === "?" || body.length > 1_400_000) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) || null;
  } catch {
    return null;
  }
}

/** How far a program says it is. `value` is null when it does not know. */
export interface Progress {
  state: "going" | "failed" | "paused";
  value: number | null;
}
/** The progress in an OSC 9;4: `null` when it is over, `undefined` when it is something else. */
export function readProgress(data: string): Progress | null | undefined {
  const match = /^4;([0-4])(?:;(\d{1,3})?)?$/.exec(data);
  if (!match) return undefined;
  const value = match[2] ? Math.min(100, Number(match[2])) : null;
  return ([null, { state: "going", value: value ?? 0 }, { state: "failed", value }, { state: "going", value: null }, { state: "paused", value }] as const)[Number(match[1])];
}

/** A notification as kitty has them (OSC 99), which may come in pieces. `pieces` keeps them until the last one. */
export function readPieces(pieces: Map<string, string>, data: string): string | null {
  const at = data.indexOf(";");
  if (at < 0) return null;
  const about = Object.fromEntries(data.slice(0, at).split(":").map((one) => [one.slice(0, 1), one.slice(2)]));
  if (about.p && about.p !== "title" && about.p !== "body") return null;
  let text = data.slice(at + 1);
  if (about.e === "1") {
    try {
      text = new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
    } catch {
      return null;
    }
  }
  const id = about.i ?? "";
  const before = pieces.get(id) ?? "";
  const whole = (before + (before && about.p === "body" ? ": " : "") + text).slice(0, 2000);
  pieces.delete(id);
  if (about.d !== "0") return readNotification(777, `notify;${whole}`);
  if (pieces.size < 20) pieces.set(id, whole);
  return null;
}
