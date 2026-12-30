import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";

/* How things get to their place. The place itself changes at once: a terminal that changed its size step by step would
   tell its program about each one. What moves is only the picture, with `transform`, `opacity` and `clip-path`. */

const EASE = "cubic-bezier(.22, 1, .36, 1)";
const LONG = 220;
const SHORT = 130;

// Without a page, in a test, there is nothing to ask.
const calm = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
export function moves() {
  const how = document.documentElement.dataset.motion;
  return how === "full" || (how !== "less" && !calm?.matches);
}

type Way = "fade" | "menu" | "dialog" | "toast" | "left" | "right";
const OUT: Record<Way, Keyframe> = {
  fade: { opacity: 0 },
  menu: { opacity: 0, transform: "scale(.985)" },
  dialog: { opacity: 0 },
  toast: { opacity: 0, transform: "translateX(24px)" },
  left: { transform: "translateX(-100%)" },
  right: { transform: "translateX(100%)" },
};

/** Nothing slides in when the app opens: it is already there. */
let started = false;
export const startMoving = () => void (started = true);

/** For the `ref` of what comes and goes. React takes it out at once; its own element, that nobody uses any more, stays a
 *  moment over the page to go away. It cannot be pressed, focused or read meanwhile. */
const refs = {} as Record<Way, (node: HTMLElement | null) => (() => void) | undefined>;
for (const way of Object.keys(OUT) as Way[]) {
  const drawer = way === "left" || way === "right";
  refs[way] = (node) => {
    if (!node) return;
    if (drawer && started && moves()) node.animate([OUT[way], {}], { duration: LONG, easing: EASE });
    return () => {
      if (!started || !moves()) return;
      const box = node.getBoundingClientRect();
      const scrolled = [...node.querySelectorAll("*")].filter((one) => one.scrollTop > 0).map((one) => [one, one.scrollTop] as const);
      // After React is done with it. In development it only pretends to take it out.
      queueMicrotask(() => {
        if (node.isConnected || box.width === 0) return;
        node.inert = true;
        node.classList.add("leaving");
        Object.assign(node.style, { position: "fixed", margin: "0", inset: "auto", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, maxWidth: "none" });
        document.body.append(node);
        for (const [one, top] of scrolled) one.scrollTop = top;
        const duration = drawer ? LONG : SHORT;
        const timing: KeyframeAnimationOptions = { duration, easing: drawer ? EASE : "ease-out", fill: "forwards" };
        node.animate([{}, OUT[way]], timing);
        if (way === "dialog") node.firstElementChild?.animate([{}, { transform: "scale(.98)" }], timing);
        // By the clock: in a window that is not seen an animation may never end.
        setTimeout(() => node.remove(), duration);
      });
    };
  };
}
export const leaving = (way: Way) => refs[way];
/** The same for one that is also needed by its own piece. */
export const useLeaving = <T extends HTMLElement>(box: RefObject<T | null>, way: Way) =>
  useCallback(
    (node: T) => {
      box.current = node;
      const gone = refs[way](node);
      return () => {
        box.current = null;
        gone?.();
      };
    },
    [box, way],
  );

const GLIDE = "glide";
const placeOf = (one: Element) => one.getBoundingClientRect();
/** Where it will stay, without what was still moving it. */
function settledPlace(one: Element) {
  for (const running of one.getAnimations()) if (running.id === GLIDE) running.cancel();
  return placeOf(one);
}

/** What changes place goes there instead of jumping, and what is new comes in. It looks only when `order` changes: the
 *  rest of the time these pieces get wider or narrower for their own reasons. */
export function useGlide(box: RefObject<HTMLElement | null>, selector: string | null, order: string, fresh?: Keyframe) {
  const seen = useRef(order);
  const before = useRef<Map<Element, DOMRect> | null>(null);
  const all = () => (!box.current ? [] : selector === null ? [box.current] : [...box.current.querySelectorAll(selector)]);
  // While it is being drawn again the page is still as it was.
  if (seen.current !== order) {
    seen.current = order;
    before.current = moves() ? new Map(all().map((one) => [one, placeOf(one)])) : null;
  }
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!was || !order) return;
    // First all is measured and then all is moved, for the page to be laid out once.
    for (const [one, now] of all().map((one) => [one, settledPlace(one)] as const)) {
      const from = was.get(one);
      const [x, y] = from ? [from.left - now.left, from.top - now.top] : [0, 0];
      if (from ? Math.abs(x) + Math.abs(y) < 1 : !fresh) continue;
      const start = from ? { transform: `translate(${x}px, ${y}px)` } : (fresh as Keyframe);
      one.animate([start, {}], { id: GLIDE, duration: LONG, easing: EASE });
    }
  }, [order]);
}

/** Where the mark of each group was, only while the page changes from one to the other. */
const marks = new Map<string, DOMRect>();
/** For the `ref` of the ground under the chosen one of a few: it goes from the one that was chosen to the one that is. */
export function useMark(group: string) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const from = marks.get(group);
      if (from && from.width > 0 && moves()) {
        const now = placeOf(node);
        const [x, y] = [from.left - now.left, from.top - now.top];
        if (Math.abs(x) + Math.abs(y) >= 1) {
          node.animate(
            [
              { transform: `translate(${x}px, ${y}px)`, width: `${from.width}px`, height: `${from.height}px` },
              { transform: "none", width: `${now.width}px`, height: `${now.height}px` },
            ],
            { duration: LONG, easing: EASE },
          );
        }
      }
      return () => {
        marks.set(group, placeOf(node));
        queueMicrotask(() => marks.delete(group));
      };
    },
    [group],
  );
}

/** The panes: another tab comes from its side, a new pane from its edge, and one that grows opens from where it was.
 *  They are told apart by their name, since dividing one makes its piece of the page again. */
export function usePaneMotion(box: RefObject<HTMLElement | null>, tab: string, at: number, shape: string) {
  const panes = () => new Map([...(box.current?.querySelectorAll<HTMLElement>("[data-pane]") ?? [])].map((one) => [one.dataset.pane, one]));
  const last = useRef({ tab, at, shape });
  last.current.at = last.current.tab === tab ? at : last.current.at;
  const before = useRef<{ tab: string; at: number; places: Map<string | undefined, DOMRect> } | null>(null);
  if (last.current.tab !== tab || last.current.shape !== shape) {
    before.current = box.current && moves() ? { ...last.current, places: new Map([...panes()].map(([id, one]) => [id, placeOf(one)])) } : null;
    last.current = { tab, at, shape };
  }
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    const whole = box.current;
    if (!was || !whole || was.places.size === 0) return;
    if (was.tab !== tab) {
      // Little and short: what is behind a tab has to be there when it is asked for.
      whole.animate([{ opacity: 0.35, transform: `translateX(${at < was.at ? -16 : 16}px)` }, {}], { duration: 160, easing: EASE });
      return;
    }
    const edge = placeOf(whole);
    for (const [one, now, from] of [...panes()].map(([id, one]) => [one, settledPlace(one), was.places.get(id)] as const)) {
      const start = !from
        ? { opacity: 0, transform: now.left > edge.left + 1 ? "translateX(40px)" : now.top > edge.top + 1 ? "translateY(40px)" : "none" }
        : {
            transform: `translate(${from.left - now.left}px, ${from.top - now.top}px)`,
            clipPath: `inset(0 ${Math.max(0, now.width - from.width)}px ${Math.max(0, now.height - from.height)}px 0)`,
          };
      if (from && Math.abs(from.left - now.left) + Math.abs(from.top - now.top) < 1 && now.width <= from.width + 1 && now.height <= from.height + 1) continue;
      one.animate([start, from ? { transform: "none", clipPath: "inset(0 0 0 0)" } : {}], { id: GLIDE, duration: LONG, easing: EASE });
    }
  }, [tab, shape]);
}
