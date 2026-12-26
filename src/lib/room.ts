import { useSyncExternalStore } from "react";

const watch = (tell: () => void) => {
  window.addEventListener("resize", tell);
  return () => window.removeEventListener("resize", tell);
};
/** Whether the list of sessions has to be made of marks alone, for what is worked on to have its room. */
export const useCompact = (inspector: boolean) => useSyncExternalStore(watch, () => window.innerWidth < (inspector ? 960 : 760));
