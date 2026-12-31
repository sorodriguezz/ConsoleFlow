export type CsvOrder = { column: number; descending: boolean };
export type CsvFilter = { query: string; column: number | null; value: string; order: CsvOrder | null };
export type CsvRow = { index: number; cells: string[] };

const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** Index each row once; search and column filters share the same normalization. */
export function csvIndex(rows: string[][]) {
  return rows.map((cells, index) => {
    const fields = cells.map(searchable);
    return { index, cells, fields };
  });
}

export function csvView(rows: ReturnType<typeof csvIndex>, filter: CsvFilter, locale: string): CsvRow[] {
  const query = searchable(filter.query.trim());
  const value = searchable(filter.value.trim());
  const column = filter.column;
  const shown = rows.filter((row) => (!query || row.fields.some((cell) => cell.includes(query))) &&
    (column === null || !value || row.fields[column]?.includes(value)));
  const order = filter.order;
  if (!order) return shown;
  const format = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const cell = (row: CsvRow) => row.cells[order.column]?.trim() ?? "";
  const asNumber = rows.every((row) => {
    const value = cell(row);
    return !value || (numeric.test(value) && Number.isFinite(Number(value)));
  });
  return shown.sort((a, b) => {
    const x = cell(a), y = cell(b);
    if (!x || !y) return Number(!x) - Number(!y) || a.index - b.index;
    const by = asNumber ? Number(x) - Number(y) : format.compare(x, y);
    return (order.descending ? -by : by) || a.index - b.index;
  });
}

type Counts = { passed: number; failed: number; skipped: number; total: number };
export type TestFailure = { name: string; line: number };
export type TestReport = {
  runner: "TAP" | "Node.js" | "Vitest" | "Jest" | "pytest" | "Rust";
  counts: Counts;
  /** Files that did not load: their tests are in no other count. */
  broken: number;
  failures: TestFailure[];
};

const tally = (line: string, total?: number): Counts => {
  const count = (...names: string[]) => [...line.matchAll(/\b(\d+)\s+([a-z]+)\b/gi)]
    .reduce((sum, [, many, name]) => sum + (names.includes(name.toLowerCase()) ? Number(many) : 0), 0);
  const passed = count("passed", "xpassed"), failed = count("failed");
  const skipped = count("skipped", "ignored", "todo", "xfailed");
  return { passed, failed, skipped, total: total ?? passed + failed + skipped };
};

function collect(lines: string[], pattern: RegExp, from = 0): TestFailure[] {
  const found: TestFailure[] = [];
  for (let line = from; line < lines.length; line++) {
    const name = pattern.exec(lines[line])?.[1]?.trim();
    if (name) found.push({ name, line });
  }
  return found;
}

function nodeTests(lines: string[], tap: boolean): TestReport | null {
  const counters = tap ? /^#\s+(tests|pass|fail|cancelled|skipped|skip|todo)\s+(\d+)\s*$/ : /^ℹ\s+(tests|pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$/;
  const counts = new Map<string, number>();
  for (const line of lines) {
    const match = counters.exec(line);
    if (match) counts.set(match[1], Number(match[2]));
  }
  const of = (name: string) => counts.get(name) ?? 0;
  if (!counts.has("tests") || !(counts.has("pass") || counts.has("fail"))) return null;
  let failures: TestFailure[];
  if (tap) {
    failures = collect(lines, /^\s*not ok\b\s*(?:\d+\s*)?(?:-\s*)?(.+)$/).filter(({ name, line }) => {
      if (/\s#\s*(?:TODO|SKIP)\b/i.test(name)) return false;
      // The group of a failed test is not one more. Its reason is in the YAML right under it.
      for (let at = line + 1; at < lines.length && !/^\s*(?:\.\.\.|ok\b.*|not ok\b.*)$/.test(lines[at]); at++) {
        if (/^\s*failureType: 'subtestsFailed'/.test(lines[at])) return false;
      }
      return true;
    });
  } else {
    // The list at the end has each one once, with its reason; what is above also marks the groups.
    const details = lines.findLastIndex((line) => /^✖ failing tests:\s*$/.test(line));
    failures = collect(lines, details < 0 ? /^\s*✖\s+(.+)$/ : /^✖\s+(.+)$/, details + 1)
      .map((one) => ({ ...one, name: one.name.replace(/\s+\([\d.]+ms\).*$/, "") }));
  }
  return {
    runner: tap ? "TAP" : "Node.js",
    counts: { total: of("tests"), passed: of("pass"), failed: of("fail") + of("cancelled"), skipped: of("skipped") + of("skip") + of("todo") },
    broken: 0, failures,
  };
}

function jestFailures(lines: string[]): TestFailure[] {
  // With many files Jest repeats every failure at the end.
  const again = lines.findIndex((line) => /^Summary of all failing tests\s*$/.test(line));
  const found: TestFailure[] = [];
  let file: string | null = null;
  for (const [line, text] of (again < 0 ? lines : lines.slice(0, again)).entries()) {
    const heading = /^\s*(FAIL|PASS)\s+(.+?)(?:\s+\([\d.]+ m?s\))?\s*$/.exec(text);
    if (heading) file = heading[1] === "FAIL" ? heading[2] : null;
    const name = /^ {2}●\s+(.+?)\s*$/.exec(text)?.[1];
    if (file && name && name !== "Console") found.push({ name: name === "Test suite failed to run" ? file : name, line });
  }
  return found;
}

function pytest(lines: string[], summary: string): TestReport {
  const counts = tally(summary);
  const errors = Number(/\b(\d+) errors?\b/.exec(summary)?.[1] ?? 0);
  counts.failed += errors;
  counts.total += errors;
  const details: (TestFailure & { kind: string })[] = [];
  let section = "";
  for (const [line, text] of lines.entries()) {
    const title = /^=+ (.+?) =+\s*$/.exec(text)?.[1];
    if (title) section = title;
    const name = /^_+ (.+?) _+\s*$/.exec(text)?.[1];
    if (name && section === "ERRORS") details.push({ name: name.replace(/^ERROR (?:at (?:setup|teardown) of|collecting) /, ""), line, kind: "ERROR" });
    if (name && section === "FAILURES") details.push({ name, line, kind: "FAILED" });
  }
  // The list at the end names the file. Both go in the same order, so the first of that name is its own.
  const left = [...details];
  const listed = lines.flatMap((text, line) => {
    const [, kind, name] = /^(FAILED|ERROR)\s+(\S.*?)\s*$/.exec(text) ?? [];
    if (!name) return [];
    const at = name.indexOf("::");
    const test = at < 0 ? name : name.slice(at + 2).replaceAll("::", ".");
    const own = left.findIndex((one) => one.kind === kind && (test === one.name || test.startsWith(one.name + " - ")));
    return [{ name, line: own < 0 ? line : left.splice(own, 1)[0].line }];
  });
  return { runner: "pytest", counts, broken: 0, failures: listed.length ? listed : details.map(({ name, line }) => ({ name, line })) };
}

function rustTests(lines: string[], summaries: string[]): TestReport {
  const counts = summaries.map((line) => tally(line)).reduce((a, b) => ({
    passed: a.passed + b.passed, failed: a.failed + b.failed, skipped: a.skipped + b.skipped, total: a.total + b.total,
  }));
  // Each binary has its own tests, and two of them can share a name.
  const failures: TestFailure[] = [];
  let details = new Map<string, number>(), marks = new Map<string, number>(), listing = false;
  for (const [line, text] of lines.entries()) {
    const detail = /^---- (.+?) stdout ----\s*$/.exec(text)?.[1];
    const mark = /^(?:test )?(.+?) (?:\.\.\.|---) FAILED\s*$/.exec(text)?.[1] ?? /^test (.+?) \.\.\. (?!ok\b|ignored\b|FAILED\b)/.exec(text)?.[1];
    if (detail) details.set(detail, line);
    else if (mark) marks.set(mark.replace(/ - (?:should panic|compile fail|compile)$/, ""), line);
    if (/^failures:\s*$/.test(text)) listing = true;
    else if (/^test result: /.test(text)) {
      details = new Map(); marks = new Map(); listing = false;
    } else if (listing) {
      const name = /^ {4}(\S.*?)\s*$/.exec(text)?.[1];
      // What a test printed can be indented too: only names that failed are in the list.
      const known = name === undefined ? undefined : details.get(name) ?? marks.get(name);
      if (name !== undefined && known !== undefined && !failures.some((one) => one.line === known)) failures.push({ name, line: known });
    }
  }
  return { runner: "Rust", counts, broken: 0, failures };
}

/** The tests of an output, from the summary each runner ends with. Without one, it is not told as tests. */
export function testReport(output: string): TestReport | null {
  const lines = output.split("\n");
  const report = readReport(lines);
  report?.failures.sort((a, b) => a.line - b.line);
  return report;
}

function readReport(lines: string[]): TestReport | null {
  if (lines.some((line) => /^TAP version \d+\s*$/.test(line))) return nodeTests(lines, true);
  if (lines.some((line) => /^ℹ tests \d+\s*$/.test(line))) return nodeTests(lines, false);

  const last = (pattern: RegExp) => lines.findLast((line) => pattern.test(line));
  const broken = (line?: string) => Number(/\b(\d+) failed\b/.exec(line ?? "")?.[1] ?? 0);
  const vitest = last(/^\s*Tests {2}(?:no tests|\d+ (?:passed|failed|skipped|todo)\b.*\(\d+\))\s*$/);
  const files = last(/^\s*Test Files {2}.*\(\d+\)\s*$/);
  if (vitest && files) {
    const counts = tally(vitest, Number(/\((\d+)\)\s*$/.exec(vitest)?.[1] ?? 0));
    const failures = collect(lines, /^\s*FAIL {2}(.+)$/);
    // A file that did not load is named twice, and has no test after it.
    const loads = failures.filter(({ name }) => / \[ .+ \]$/.test(name));
    for (const one of loads) one.name = one.name.replace(/ \[ .+ \]$/, "");
    return { runner: "Vitest", counts, broken: loads.length, failures };
  }
  const jest = last(/^Tests: {2,}.*\b\d+ total\s*$/);
  const suites = last(/^Test Suites: .*\b\d+ total\s*$/);
  if (jest && suites) {
    const failures = jestFailures(lines);
    const loads = failures.filter(({ line }) => /● Test suite failed to run/.test(lines[line])).length;
    return { runner: "Jest", counts: tally(jest, Number(/(\d+) total/.exec(jest)?.[1])), broken: Math.min(loads, broken(suites)), failures };
  }

  // Quiet, it goes without its frame; over a minute, with the time in hours too.
  const py = last(/^(?:=+ )?\d+ (?:passed|failed|skipped|xfailed|xpassed|deselected|warnings?|errors?)\b.* in \d+(?:\.\d+)?s(?: \([\d:, a-z]+\))?(?: =+)?\s*$/);
  if (py) return pytest(lines, py);

  const rust = lines.filter((line) => /^test result: (?:ok|FAILED)\. \d+ passed; \d+ failed;/.test(line));
  return rust.length ? rustTests(lines, rust) : null;
}

const plain = (text: string) => text.replace(/\s+/g, "");

/**
 * Where a captured line is in the terminal now, or null if it cannot be told for sure. Both go by whole lines, whatever
 * the width: the output may have grown since, or have lost its beginning. Spaces do not count, since a wide letter
 * that does not fit at the end of a row leaves one.
 */
export function locate(captured: string[], now: { line: number; text: string }[], at: number): number | null {
  if (at < 0 || at >= captured.length) return null;
  if (now.length > at && captured.slice(0, at + 1).every((text, index) => plain(now[index].text) === plain(text))) return now[at].line;
  // Counted from the end, which is the same one when only the beginning is gone.
  const shift = now.length - captured.length;
  const first = Math.max(0, -shift);
  if (at < first || at + shift >= now.length) return null;
  for (let index = first; index < captured.length; index++) {
    const before = plain(captured[index]), after = plain(now[index + shift].text);
    // The oldest line there is may have lost its first rows.
    const same = before === after || (index === first && index !== at && (before.endsWith(after) || after.endsWith(before)));
    if (!same) return null;
  }
  return now[at + shift].line;
}
