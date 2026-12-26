/** `{{name}}` in a template or a favourite. Filled in where the user sees it, and never run by itself. */
export const variables = (text: string) => [...new Set([...text.matchAll(/\{\{\s*([\p{L}\p{N}_-]+)\s*\}\}/gu)].map((m) => m[1]))];

export const expand = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{\s*([\p{L}\p{N}_-]+)\s*\}\}/gu, (whole, name: string) => values[name] ?? whole);
