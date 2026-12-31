import { readFileSync } from "node:fs";
import { describe, expect, it, test } from "vitest";
import { type CsvFilter, csvIndex, csvView, locate, testReport } from "../src/lib/lens.ts";
import { readCsv } from "../src/lib/csv.ts";

// What each runner really printed, with only its folders changed.
const printed = (name: string) => readFileSync(new URL(`./fixtures/lens/${name}.txt`, import.meta.url), "utf8").trimEnd();
const read = (name: string) => {
  const output = printed(name);
  const report = testReport(output);
  const lines = output.split("\n");
  return report && { ...report, failures: report.failures.map(({ name, line }) => [name, lines[line].trim()]) };
};
const counts = (passed: number, failed: number, skipped: number) => ({ passed, failed, skipped, total: passed + failed + skipped });

describe("the tests of an output", () => {
  test("Node.js, where a group is not one more failure", () => {
    expect(read("node-spec")).toEqual({ runner: "Node.js", counts: counts(2, 2, 2), broken: 0, failures: [
      ["breaks", "✖ breaks (0.400708ms)"], ["nested breaks", "✖ nested breaks (0.175125ms)"],
    ] });
    expect(read("node-cancel")).toEqual({ runner: "Node.js", counts: counts(1, 1, 0), broken: 0, failures: [["cancel", "✖ cancel (20.955125ms)"]] });
  });
  test("TAP", () => {
    expect(read("node-tap")).toEqual({ runner: "TAP", counts: counts(2, 2, 2), broken: 0, failures: [
      ["breaks", "not ok 2 - breaks"], ["nested breaks", "not ok 2 - nested breaks"],
    ] });
    const short = "TAP version 13\n    not ok 1 - inner\n      ---\n      failureType: 'testCodeFailure'\n      ...\nnot ok 1 - outer\n  ---\n  failureType: 'subtestsFailed'\n  ...\n# tests 1\n# pass 0\n# fail 1";
    expect(testReport(short)?.failures).toEqual([{ name: "inner", line: 1 }]);
    expect(testReport("TAP version 13\nok 1 fine\n\n1..1\n# tests 1\n# pass  1\n\n# ok")?.counts).toEqual(counts(1, 0, 0));
  });
  test("Vitest, with a file that does not load", () => {
    expect(read("vitest")).toEqual({ runner: "Vitest", counts: counts(1, 2, 2), broken: 1, failures: [
      ["b.test.js", "FAIL  b.test.js [ b.test.js ]"], ["a.test.js > breaks", "FAIL  a.test.js > breaks"],
      ["a.test.js > group > nested breaks", "FAIL  a.test.js > group > nested breaks"],
    ] });
    expect(read("vitest-broken")).toMatchObject({ counts: counts(0, 0, 0), broken: 1, failures: [["only/b.test.js", expect.any(String)]] });
    expect(read("vitest-pass")).toEqual({ runner: "Vitest", counts: counts(1, 0, 0), broken: 0, failures: [] });
  });
  test("Jest, without what a test printed", () => {
    expect(read("jest")).toEqual({ runner: "Jest", counts: counts(1, 2, 2), broken: 1, failures: [
      ["./b.test.js", "● Test suite failed to run"], ["breaks", "● breaks"], ["group › nested breaks", "● group › nested breaks"],
    ] });
    expect(read("jest-broken")).toMatchObject({ counts: counts(0, 0, 0), broken: 1, failures: [["only/b.test.js", expect.any(String)]] });
    expect(read("jest-pass")).toEqual({ runner: "Jest", counts: counts(1, 0, 0), broken: 0, failures: [] });
  });
  test("pytest, each with its detail, and also when it is quiet", () => {
    const failures = [
      ["test_a.py::test_error - RuntimeError: fixture", "_________________________ ERROR at setup of test_error _________________________"],
      ["test_a.py::test_breaks - assert 1 == 2", "_________________________________ test_breaks __________________________________"],
      ["test_a.py::TestGroup::test_nested - AssertionError: assert 'a' == 'b'", "____________________________ TestGroup.test_nested _____________________________"],
      ["test_a.py::test_param[2] - assert 2 == 1", "________________________________ test_param[2] _________________________________"],
    ];
    expect(read("pytest")).toEqual({ runner: "pytest", counts: counts(2, 4, 2), broken: 0, failures });
    expect(read("pytest-q")).toEqual({ runner: "pytest", counts: counts(2, 4, 2), broken: 0, failures });
    expect(read("pytest-collect")).toMatchObject({ counts: counts(0, 1, 0), failures: [["c/test_c.py", expect.stringContaining("ERROR collecting")]] });
    expect(read("pytest-rN")?.failures.map(([name]) => name)).toEqual(["test_same", "test_same"]);
    expect(testReport("===== 3 passed, 1 warning in 65.32s (0:01:05) =====")?.counts).toEqual(counts(3, 0, 0));
  });
  test("pytest, two of the same name in two files", () => {
    const [one, two] = testReport(printed("pytest-same"))?.failures ?? [];
    expect(one.name).toContain("test_one.py");
    expect(two.name).toContain("test_two.py");
    expect(printed("pytest-same").split("\n").slice(two.line, two.line + 8).join("\n")).toContain("test_two.py:1");
  });
  test("Rust, quiet, printing as it goes and in several binaries", () => {
    const failures = [["tests::no_panic", "---- tests::no_panic stdout ----"], ["tests::breaks", "---- tests::breaks stdout ----"]];
    expect(read("rust")).toEqual({ runner: "Rust", counts: counts(1, 2, 1), broken: 0, failures });
    expect(read("rust-quiet")).toEqual({ runner: "Rust", counts: counts(1, 2, 1), broken: 0, failures });
    expect(read("rust-nocapture")).toMatchObject({ failures: [["tests::breaks", "test tests::breaks ... hello"], failures[0]] });
    const twice = testReport(`${printed("rust")}\n${printed("rust")}`);
    expect(twice?.counts).toEqual(counts(2, 4, 2));
    expect(twice?.failures).toHaveLength(4);
  });
  test("what only looks like tests is not told as tests", () => {
    for (const text of ["", "3 passed", "Tests: all good", "FAIL something", "error: 2 failed", "name,passed\na,1", "test result: pending"]) expect(testReport(text)).toBeNull();
  });
});

describe("the table", () => {
  const rows = csvIndex([["Ñandú", "10", ""], ["árbol", "9", "x"], ["zorro", "-2.5", "x"], ["Árbol", "9", "y"]]);
  const none: CsvFilter = { query: "", column: null, value: "", order: null };
  const seen = (filter: Partial<CsvFilter>) => csvView(rows, { ...none, ...filter }, "es").map((row) => row.index);
  it("is searched whole and by column, whatever the accents", () => {
    expect(seen({ query: "ARBOL" })).toEqual([1, 3]);
    expect(seen({ query: "9", column: 2, value: "Y" })).toEqual([3]);
    expect(seen({ column: 0, value: "x" })).toEqual([]);
    expect(seen({ query: "nandu" })).toEqual([0]);
  });
  it("goes up and down, by number where all are, with the empty ones last and ties as they were", () => {
    expect(seen({ order: { column: 1, descending: false } })).toEqual([2, 1, 3, 0]);
    expect(seen({ order: { column: 1, descending: true } })).toEqual([0, 1, 3, 2]);
    expect(seen({ order: { column: 2, descending: true } })).toEqual([3, 1, 2, 0]);
    expect(seen({})).toEqual([0, 1, 2, 3]);
  });
  it("has the separator of its first row, also with quotes", () => {
    expect(readCsv('"a,b,c";d\n1;2')).toEqual([["a,b,c", "d"], ["1", "2"]]);
  });
});

describe("a captured line in the terminal", () => {
  const captured = ["one", "two two", "three", "four"];
  const now = (texts: string[], from = 0) => texts.map((text, index) => ({ line: from + index * 3, text }));
  it("is found wrapped otherwise and with more after it", () => {
    expect(locate(captured, now(["one", "two  two", "three", "four", "five"]), 1)).toBe(3);
  });
  it("is found when the beginning is gone, even half a line of it", () => {
    expect(locate(captured, now(["three", "four"]), 2)).toBe(0);
    expect(locate(captured, now(["wo", "three", "four"]), 3)).toBe(6);
    expect(locate(captured, now(["zero", "one", "two two", "three", "four"]), 1)).toBe(6);
  });
  it("is not guessed", () => {
    expect(locate(captured, now(["three", "four"]), 0)).toBeNull();
    expect(locate(captured, now(["wo", "three", "four"]), 1)).toBeNull();
    expect(locate(captured, now(["one", "other", "three", "four"]), 2)).toBeNull();
    expect(locate(captured, [], 2)).toBeNull();
  });
});
