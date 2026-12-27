import { Bot, Server, SquareTerminal } from "lucide-react";
import { useId } from "react";
import { MARKS } from "../lib/marks";
import { agentOf } from "../state/plans";
import type { Pane } from "../state/workspace";

/** `agy` speaks with Google's models and has no mark of its own here. */
const SAME: Record<string, string> = { agy: "gemini" };

/** What there is in a pane: its agent, another computer or a shell. */
export const PaneMark = ({ pane, size = 14 }: { pane: Pane | undefined; size?: number }) =>
  pane?.remote ? <Server size={size} aria-hidden="true" /> : <AgentMark agent={agentOf(pane)} size={size} />;

/** Of an agent, by its id. */
export function AgentMark({ agent, size = 14 }: { agent: string | null; size?: number }) {
  const id = useId().replace(/\W/g, "");
  if (!agent) return <SquareTerminal size={size} aria-hidden="true" />;
  const mark = MARKS[SAME[agent] ?? agent];
  if (!mark) return <Bot size={size} aria-hidden="true" />;
  // Two on screen would share the names of their gradients, and lose them when one goes.
  const body = mark.body.replace(/\bid="([^"]+)"/g, `id="${id}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}$1)`).replace(/href="#([^"]+)"/g, `href="#${id}$1"`);
  // biome-ignore lint/security/noDangerouslySetInnerHtml: it comes from `marks.ts`, never from outside.
  return <svg className="mark" width={size} height={size} viewBox={`0 0 ${mark.width} ${mark.height}`} fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: body }} />;
}
