import { expect, test } from "vitest";
import { readProjectFlows, type FlowRules } from "./flow";

test("project monitors and fixed pins survive loading in their own projects", () => {
  const api: FlowRules = {
    watches: [{ id: "a", name: "API", trigger: "http", match: "http://localhost:3000", notify: true, pin: true }],
    pins: [{ id: "b", name: "Docs", value: "localhost:3000/docs" }],
  };
  const client: FlowRules = { watches: [], pins: [{ id: "c", name: "Preview", value: "localhost:5173" }] };
  expect(readProjectFlows(JSON.parse(JSON.stringify({ api, client })))).toEqual({ api, client });
  expect(readProjectFlows({ api, invalid: null, old: { watches: [{}] } })).toEqual({ api });
});
