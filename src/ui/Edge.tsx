import { ArrowDown, ArrowUp, List } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { useNews } from "../state/attention";
import { UnreadLight, useUnread } from "./Looks";

/** News in the list that are not in sight, because it is scrolled or only shows some: how many, and the way there. */
export function Edge({ list, ids, order, onAll }: { list: RefObject<HTMLElement | null>; ids: string[]; order: string; onAll?: () => void }) {
  const news = useNews(ids);
  const said = news.map((one) => one.id + one.state).join();
  const [out, setOut] = useState<Element[]>([]);
  useEffect(() => {
    const root = list.current;
    setOut([]);
    if (!root || !said) return;
    const hidden = new Set<Element>();
    const watch = new IntersectionObserver((all) => {
      for (const one of all) one.intersectionRatio < 0.5 ? hidden.add(one.target) : hidden.delete(one.target);
      setOut([...hidden]);
    }, { root, threshold: 0.5 });
    for (const row of root.querySelectorAll("[data-news]")) watch.observe(row);
    return () => watch.disconnect();
  }, [list, said, order]);
  // Only some are listed: what is not among them has no row to go to.
  const unlisted = onAll ? news.filter((one) => !list.current?.querySelector(`[data-session="${one.id}"]`)) : [];
  const many = out.length + unlisted.length;
  const asks = news.some((one) => one.state === "asks" && (unlisted.includes(one) || out.some((row) => row.getAttribute("data-session") === one.id))) || out.some((row) => row.querySelector(".who.asks"));
  const marked = useUnread(!asks);
  if (many === 0) return null;
  const first = out[0];
  const up = first && list.current && first.getBoundingClientRect().top < list.current.getBoundingClientRect().top;
  const Icon = !first ? List : up ? ArrowUp : ArrowDown;
  return (
    <div className="edge">
      <button
        type="button"
        className={asks ? "needs" : "unread"}
        {...(asks ? {} : marked)}
        onClick={() => (first ? first.scrollIntoView({ block: "center", behavior: "smooth" }) : onAll?.())}
      >
        <UnreadLight unread={!asks} />
        <span className="name">{asks ? t(`${many} por ver`, `${many} to see`) : t(`${many} sin leer`, `${many} unread`)}</span>
        <Icon size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
