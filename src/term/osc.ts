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
