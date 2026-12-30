/** What a button says when it is pointed at. The one of the system takes long to come, and does not look like the rest. The
 *  words are still in `title`, which is only emptied while the pointer is there, for the system not to say them too. */
const WAITS = 450;
/** From one that is showing to the next: whoever is reading them does not wait again. */
const NEXT = 90;
const STILL = 350;
const GAP = 7;
const EDGE = 8;

export function startTips() {
  const tip = document.createElement("div");
  tip.className = "app-tip";
  tip.hidden = true;
  tip.setAttribute("aria-hidden", "true");
  document.body.append(tip);

  let on: HTMLElement | null = null;
  let text = "";
  /** The one pointed at and those around it: without its own, the system would say theirs. */
  let kept = new Map<Element, string>();
  let waits: ReturnType<typeof setTimeout> | undefined;
  let hidAt = Number.NEGATIVE_INFINITY;

  const hide = () => {
    clearTimeout(waits);
    if (tip.hidden) return;
    tip.hidden = true;
    hidAt = performance.now();
  };
  const show = () => {
    if (!on?.isConnected || !text || on.getAttribute("aria-expanded") === "true" || document.documentElement.dataset.dragging) return hide();
    // Two spaces are before its key.
    const [says = "", key] = text.split(/ {2}(?=\S+$)/);
    tip.textContent = says;
    if (key) tip.append(Object.assign(document.createElement("kbd"), { textContent: key }));
    tip.hidden = false;
    const [at, own] = [on.getBoundingClientRect(), tip.getBoundingClientRect()];
    const under = at.bottom + GAP + own.height <= window.innerHeight - EDGE;
    tip.style.left = `${Math.round(Math.max(EDGE, Math.min(at.left + at.width / 2 - own.width / 2, window.innerWidth - own.width - EDGE)))}px`;
    tip.style.top = `${Math.round(under ? at.bottom + GAP : Math.max(EDGE, at.top - GAP - own.height))}px`;
  };
  // It may say something else while it is pointed at: "copied", or another state.
  const changes = new MutationObserver(() => {
    const now = on?.getAttribute("title");
    if (!on || now === "") return;
    text = now ?? "";
    if (!now) kept.delete(on);
    else (kept.set(on, now), on.setAttribute("title", ""));
    if (!tip.hidden) show();
  });
  const leave = () => {
    changes.disconnect();
    for (const [one, title] of kept) if (one.getAttribute("title") === "") one.setAttribute("title", title);
    kept = new Map();
    on = null;
    hide();
  };

  document.addEventListener("pointerover", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const next = target?.closest<HTMLElement>("[title]") ?? null;
    if (next === on) return;
    leave();
    if (!next || e.pointerType === "touch") return;
    on = next;
    for (let one: Element | null = next; one; one = one.parentElement) {
      const title = one.getAttribute("title");
      if (title) (kept.set(one, title), one.setAttribute("title", ""));
    }
    text = kept.get(next) ?? "";
    changes.observe(next, { attributeFilter: ["title"] });
    if (text && e.buttons === 0) waits = setTimeout(show, performance.now() - hidAt < STILL ? NEXT : WAITS);
  });
  document.documentElement.addEventListener("pointerleave", leave);
  window.addEventListener("blur", leave);
  // Pressed, it was already known what it does.
  for (const type of ["pointerdown", "keydown", "wheel"]) window.addEventListener(type, hide, { capture: true, passive: true });
  window.addEventListener("scroll", (e) => on && e.target instanceof Node && e.target.contains(on) && hide(), true);
}
