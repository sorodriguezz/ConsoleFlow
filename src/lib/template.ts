const HOLE = /\{\{\s*([\p{L}\p{N}_-]+)\s*(?:=([^{}]*))?\}\}/gu;
/** `{{name}}` in a template or a command that is kept. Filled in where the user sees it, and never run by itself. */
export const variables = (text: string) => [...new Set([...text.matchAll(HOLE)].map((m) => m[1]))];
/** What each one says it is until somebody says otherwise: `{{port=8080}}`. */
export const usual = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(HOLE)].filter((m) => m[2] !== undefined).map((m) => [m[1], m[2].trim()]).reverse());

export const expand = (text: string, values: Record<string, string>) =>
  text.replace(HOLE, (whole, name: string, own?: string) => values[name] ?? own?.trim() ?? whole);
