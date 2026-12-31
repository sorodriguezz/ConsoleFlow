export type Trigger = "text" | "regex" | "exit" | "http";

export type Watch = {
  id: string;
  name: string;
  trigger: Trigger;
  match: string;
  notify: boolean;
  pin: boolean;
};

export type Pin = { id: string; name: string; value: string };
export type FlowRules = { watches: Watch[]; pins: Pin[] };
export const EMPTY_FLOW: FlowRules = { watches: [], pins: [] };

export type HandoffSource = {
  id: string;
  kind: "selection" | "output" | "diff" | "note";
  title: string;
  origin: string;
  text: string;
  /** Of a command that is not to be kept: it is handed over, and not written down. */
  unkept?: boolean;
};

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? value as Record<string, unknown> : {};

export function readProjectFlows(value: unknown): Record<string, FlowRules> {
  return Object.fromEntries(Object.entries(fields(value)).flatMap(([id, entry]) => {
    const { watches, pins } = fields(entry);
    const rules = Array.isArray(watches) ? watches.filter((one): one is Watch => {
      const { id, name, trigger, match, notify, pin } = fields(one);
      return typeof id === "string" && typeof name === "string" && typeof match === "string" &&
        ["text", "regex", "exit", "http"].includes(String(trigger)) && typeof notify === "boolean" && typeof pin === "boolean";
    }).slice(0, 32) : [];
    const fixed = Array.isArray(pins) ? pins.filter((one): one is Pin => {
      const { id, name, value } = fields(one);
      return typeof id === "string" && typeof name === "string" && typeof value === "string";
    }) : [];
    return rules.length || fixed.length ? [[id, { watches: rules, pins: fixed }]] : [];
  }));
}
