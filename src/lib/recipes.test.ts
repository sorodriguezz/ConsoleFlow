import { describe, expect, it } from "vitest";
import { type Check, compare, filled, holes, publishes, type Ran, readRan, readRecipes, usualOf, verdict, wentWell, wrongCheck } from "./recipes";

const steps = [{ id: "s1", command: "build {{target=web}}", asks: false }, { id: "s2", command: "test {{target}}", asks: false }];
const checks: Check[] = [{ id: "c1", step: "s2", kind: "has", value: "ok" }, { id: "c2", step: "s2", kind: "faster", value: "2" }];
const ran = (more: Partial<Ran> = {}): Ran => ({
  id: "a", at: 1, steps, checks, values: { target: "web" }, head: null, changed: null, stop: null,
  results: [{ command: "build web", exit: 0, ms: 5 }, { command: "test web", exit: 0, ms: 900 }],
  verdicts: { c1: true, c2: true }, outputs: ["", "ok"], ...more,
});

describe("a recipe", () => {
  it("is filled the same in all its steps", () => {
    expect(holes(steps)).toEqual(["target"]);
    expect(filled(steps, usualOf(steps))).toEqual(["build web", "test web"]);
  });
  it("is read with suspicion", () => {
    const one = { id: "r", projectId: "p", name: "n", steps, checks: [...checks, { id: "x", step: "gone", kind: "has", value: "" }, { id: "y", step: "s1", kind: "eval", value: "" }] };
    expect(readRecipes([one, null, { id: "r" }, { ...one, steps: [] }])).toEqual([{ ...one, checks }]);
    expect(readRecipes("x")).toEqual([]);
    expect(readRan("a", 1, JSON.parse(JSON.stringify(ran())), ["", "ok"])).toEqual(ran());
    expect(readRan("a", 1, null, null)).toBeNull();
  });
  it("knows what leaves this computer", () => {
    for (const command of ["git push", "git -C x push origin main", "pnpm publish", "npm run deploy", "cargo publish", "docker compose push", "twine upload dist/*", "gh release create v1", "kubectl apply -f x", "terraform apply", "vercel --prod", "aws s3 cp a s3://b", "rsync -a . host:", "curl -X POST http://x", "make && git push"]) expect(publishes(command), command).toBe(true);
    for (const command of ["git status", "git stash", "pnpm test", "cargo build", "docker build .", "ls", "curl http://localhost:3000", "kubectl get pods", "gh pr view"]) expect(publishes(command), command).toBe(false);
  });
  it("goes on only when the step ended as it had to", () => {
    expect(wentWell(steps[0], [], 0)).toBe(true);
    expect(wentWell(steps[0], [], 1)).toBe(false);
    expect(wentWell(steps[0], [], null)).toBe(false);
    expect(wentWell(steps[0], [{ id: "c", step: "s1", kind: "exit", value: "1" }], 1)).toBe(true);
  });
  it("says of each check whether it is true, and nothing of what did not run", () => {
    const result = { command: "", exit: 0, ms: 2500 };
    expect(verdict(checks[0], result, "all ok")).toBe(true);
    expect(verdict({ ...checks[0], kind: "lacks" }, result, "all ok")).toBe(false);
    expect(verdict(checks[1], result, "")).toBe(false);
    expect(verdict(checks[0], undefined, "ok")).toBeNull();
    expect(wrongCheck({ kind: "exit", value: "x" }) && wrongCheck({ kind: "faster", value: "0" }) && wrongCheck({ kind: "has", value: "" })).toBe(true);
    expect(wrongCheck({ kind: "exit", value: "0" })).toBe(false);
  });
});

describe("two runs", () => {
  it("are told apart by what was asked of both", () => {
    const b = ran({ id: "b", values: { target: "app" }, results: [{ command: "build app", exit: 0, ms: 5 }, { command: "test app", exit: 0, ms: 3000 }], verdicts: { c1: true, c2: false }, outputs: ["", "ok 2"] });
    const seen = compare(ran(), b);
    expect(seen).toMatchObject({ same: true, met: [2, 1], values: [{ name: "target", a: "web", b: "app" }] });
    expect(seen.steps.map((one) => one.output)).toEqual(["same", "different"]);
  });
  it("of a recipe that changed are not compared, and what was not kept is not known", () => {
    const seen = compare(ran(), ran({ checks: [checks[0]], outputs: null }));
    expect(seen).toMatchObject({ same: false, checks: [], met: [0, 0] });
    expect(seen.steps[0].output).toBe("unknown");
  });
});
