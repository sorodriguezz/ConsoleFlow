/** `2.1.358` out of "2.1.358 (Claude Code)", "codex-cli 0.180.0" or "v1.2". */
export const numberOf = (said: string | null | undefined): string | null => /\d+(?:\.\d+)+/.exec(said ?? "")?.[0] ?? null;

/** By their numbers, one by one: `1.10` comes after `1.9`. What cannot be read is not newer than anything. */
export function isNewer(latest: string, installed: string | null): boolean {
  const [a, b] = [numberOf(latest), numberOf(installed)].map((one) => one?.split(".").map(Number));
  if (!a || !b) return false;
  for (let at = 0; at < Math.max(a.length, b.length); at++) {
    const by = (a[at] ?? 0) - (b[at] ?? 0);
    if (by !== 0) return by > 0;
  }
  return false;
}
