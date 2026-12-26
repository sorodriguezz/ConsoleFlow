const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How well the letters of `query` appear in order in `text`; `null` when they do not. More is better. */
export function score(query: string, text: string): number | null {
  const [wanted, inside] = [plain(query).replace(/\s+/g, ""), plain(text)];
  if (!wanted) return 0;
  const whole = inside.indexOf(plain(query).trim());
  if (whole >= 0) return 1000 - whole - inside.length / 100;
  let total = 0;
  let from = 0;
  let last = -2;
  for (const letter of wanted) {
    const at = inside.indexOf(letter, from);
    if (at < 0) return null;
    total += at === last + 1 ? 8 : /[\s/._-]/.test(inside[at - 1] ?? " ") ? 6 : 1;
    last = at;
    from = at + 1;
  }
  return total - inside.length / 100;
}

export function filter<T>(items: T[], query: string, text: (item: T) => string): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => ({ item, points: score(query, text(item)) }))
    .filter((one): one is { item: T; points: number } => one.points !== null)
    .sort((a, b) => b.points - a.points)
    .map((one) => one.item);
}
