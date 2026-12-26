/** Tabs and splits, as data. Nothing here knows about terminals or about React. */

export type Node = { type: "pane"; pane: string } | { type: "split"; id: string; dir: "row" | "column"; ratio: number; a: Node; b: Node };
export interface Tab {
  id: string;
  title: string | null;
  root: Node;
  focused: string;
  maximized: boolean;
}
export type Side = "left" | "right" | "up" | "down";

export const panesOf = (node: Node): string[] => (node.type === "pane" ? [node.pane] : [...panesOf(node.a), ...panesOf(node.b)]);

export function split(node: Node, pane: string, added: string, dir: "row" | "column", id: string, before = false): Node {
  if (node.type === "pane") {
    if (node.pane !== pane) return node;
    const fresh: Node = { type: "pane", pane: added };
    return { type: "split", id, dir, ratio: 0.5, a: before ? fresh : node, b: before ? node : fresh };
  }
  return { ...node, a: split(node.a, pane, added, dir, id, before), b: split(node.b, pane, added, dir, id, before) };
}

/** Without the pane; its neighbour takes the room. `null` when it was the last one. */
export function remove(node: Node, pane: string): Node | null {
  if (node.type === "pane") return node.pane === pane ? null : node;
  const [a, b] = [remove(node.a, pane), remove(node.b, pane)];
  if (!a) return b;
  if (!b) return a;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export function resize(node: Node, id: string, ratio: number): Node {
  if (node.type === "pane") return node;
  if (node.id === id) return { ...node, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return { ...node, a: resize(node.a, id, ratio), b: resize(node.b, id, ratio) };
}

/** Every pane of a row, or of a column, the same size: three in a row are thirds and not a half and two quarters. */
export function equalize(node: Node): Node {
  if (node.type === "pane") return node;
  const count = (n: Node): number => (n.type === "split" && n.dir === node.dir ? count(n.a) + count(n.b) : 1);
  const [a, b] = [count(node.a), count(node.b)];
  return { ...node, ratio: a / (a + b), a: equalize(node.a), b: equalize(node.b) };
}

/** After adding or taking a pane: what nobody had resized stays even, and what somebody did is respected. */
export function keepEven(before: Node, after: Node): Node {
  const near = (a: Node, b: Node): boolean => a.type === "pane" || b.type === "pane" || (Math.abs(a.ratio - b.ratio) < 0.01 && near(a.a, b.a) && near(a.b, b.b));
  return near(before, equalize(before)) ? equalize(after) : after;
}

/** After closing one: the one before it, or the first. */
export function focusAfter(root: Node, closed: string, before: string[]): string {
  const left = panesOf(root);
  const at = before.indexOf(closed);
  return left[Math.min(Math.max(at - 1, 0), left.length - 1)];
}

/** A layout that was saved, read with suspicion: a file from another version must not stop the app. */
export function parseNode(value: unknown, known: Set<string>): Node | null {
  const node = value as { type?: string; pane?: string; id?: string; dir?: string; ratio?: number; a?: unknown; b?: unknown } | null;
  if (node?.type === "pane") return typeof node.pane === "string" && known.has(node.pane) ? { type: "pane", pane: node.pane } : null;
  if (node?.type !== "split") return null;
  const [a, b] = [parseNode(node.a, known), parseNode(node.b, known)];
  if (!a || !b) return a ?? b;
  const ratio = typeof node.ratio === "number" && Number.isFinite(node.ratio) ? Math.min(0.9, Math.max(0.1, node.ratio)) : 0.5;
  return { type: "split", id: String(node.id), dir: node.dir === "column" ? "column" : "row", ratio, a, b };
}
