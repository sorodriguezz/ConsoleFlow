/**
 * The benchmark: `pnpm bench` (or `pnpm bench start keys`), on the release build with the test bridge
 * (`pnpm desktop:build:release`). It leaves the raw samples and the conditions in `docs/bench/`.
 *
 *   start    from launching the program to its first prompt on screen, three ways
 *   keys     from a key to its echo on screen: at rest, and with another pane printing
 *   request  from a structured request being received to its mark on screen
 *   stress   8 terminals, one printing 100 MiB with colours, and somebody typing
 *   idle     processor at rest, memory, and what is left after opening and closing 100 terminals
 *   ssh      a terminal shared with phones: what it costs, how long a key takes, and what travels
 *
 * The windows have to be in sight: a covered window is drawn less often by the system.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, loadavg, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.CONSOLEFLOW_PROFILE ??= "release";
const { BINARY, closeAll, launch, newProfile } = await import("../desktop/driver.ts");
type App = Awaited<ReturnType<typeof launch>>;

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SAMPLES = Number(process.env.SAMPLES ?? 30);
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-bench-")));
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const sh = (program: string, ...args: string[]) => {
  try {
    return execFileSync(program, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

function summary(samples: number[], unit = "ms") {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    unit,
    n: samples.length,
    median: round(at(0.5)),
    p95: round(at(0.95)),
    p99: round(at(0.99)),
    min: round(sorted[0]),
    max: round(sorted.at(-1)!),
    deviation: round(Math.sqrt(samples.reduce((sum, one) => sum + (one - mean) ** 2, 0) / samples.length)),
    samples: samples.map(round),
  };
}

/** The programs of the web view belong to the system: these are the ones that appeared with the app. */
const webkit = () => new Set(sh("pgrep", "-f", "com.apple.WebKit").split("\n").filter(Boolean));
const cpuSeconds = (pid: string) =>
  sh("ps", "-o", "cputime=", "-p", pid)
    .split(":")
    .reduce((sum, part) => sum * 60 + Number.parseFloat(part.replace(",", ".")), 0);
/** What the system charges to the program, in MiB: the figure of Activity Monitor. */
const memory = (pid: string) => {
  const [, amount, unit] = /phys_footprint:\s+([\d.]+)\s+(KB|MB|GB)/.exec(sh("footprint", "-p", pid)) ?? /Footprint:\s+([\d.]+)\s+(KB|MB|GB)/.exec(sh("footprint", "-p", pid)) ?? [];
  return amount ? Number(amount) * { KB: 1 / 1024, MB: 1, GB: 1024 }[unit as "KB"]! : 0;
};

const fillPrompt = (app: App) => app.shows(/[%$#>]/, undefined, 15_000);

// --- start -----------------------------------------------------------------------------------------

async function start() {
  const once = async (profile: string, env: Record<string, string>) => {
    const before = Date.now();
    const app = await launch(profile, env);
    let at = 0;
    while (!at) {
      at = await app.eval(() => [...(window as any).__cf.terms.values()][0]?.promptAt ?? 0);
      if (Date.now() - before > 20_000) throw new Error("no prompt");
    }
    await app.quit();
    return at - before;
  };
  const measure = async (count: number, how: (index: number) => Promise<number>) => {
    const all: number[] = [];
    for (let index = 0; index < count; index++) all.push(await how(index));
    return summary(all);
  };
  const used = newProfile();
  await once(used, {});
  const warm = await measure(SAMPLES, () => once(used, {}));
  // Another file each time, that the system has neither read nor checked, and an empty profile.
  const cold = await measure(SAMPLES, async (index) => {
    const copy = join(work, `consoleflow-${index}`);
    copyFileSync(BINARY, copy);
    const took = await once(newProfile(), { CONSOLEFLOW_BINARY: copy });
    rmSync(copy);
    return took;
  });
  const own = await measure(Math.min(SAMPLES, 15), () => once(used, { ZDOTDIR: homedir() }));
  return { warm, cold, own };
}

// --- keys ------------------------------------------------------------------------------------------

/** In the page: a letter goes the way of the keyboard, and three moments are taken down. */
const typeOne = (app: App) =>
  app.eval(
    () =>
      new Promise<{ parsed: number; drawn: number; shown: number }>((done, fail) => {
        const { terms, workspace } = (window as any).__cf;
        const s = workspace.getState();
        const { xterm } = terms.get(s.tabs.find((tab: any) => tab.id === s.active).focused);
        const buffer = xterm.buffer.active;
        const column = buffer.cursorX;
        const row = buffer.cursorY;
        // WebKit gives whole milliseconds: an echo can take 0.
        const took = { parsed: -1, drawn: 0, shown: 0 };
        const timer = setTimeout(() => fail(new Error("no echo")), 5000);
        const from = performance.now();
        const parsed = xterm.onWriteParsed(() => {
          if (buffer.cursorX === column) return;
          parsed.dispose();
          took.parsed = performance.now() - from;
        });
        const drawn = xterm.onRender(({ start, end }: { start: number; end: number }) => {
          if (took.parsed < 0 || row < start || row > end) return;
          drawn.dispose();
          took.drawn = performance.now() - from;
          // The frame that has it is handed over at the end of this one; the next begins when it was.
          requestAnimationFrame(() => {
            took.shown = performance.now() - from;
            clearTimeout(timer);
            done(took);
          });
        });
        xterm.input("x", true);
      }),
  );

async function keys() {
  const app = await launch();
  await fillPrompt(app);
  const measure = async () => {
    const all: { parsed: number; drawn: number; shown: number }[] = [];
    for (let index = 0; index < SAMPLES * 2; index++) {
      if (index % 40 === 39) await app.type("\u0015");
      // Out of step with the screen.
      await sleep(60 + Math.random() * 90);
      all.push(await typeOne(app));
    }
    await app.type("\u0015");
    return { parsed: summary(all.map((one) => one.parsed)), drawn: summary(all.map((one) => one.drawn)), shown: summary(all.map((one) => one.shown)) };
  };
  const rest = await measure();
  const left = await app.eval(() => { const s = (window as any).__cf.workspace.getState(); return s.tabs[0].focused as string; });
  await app.eval(() => (window as any).__cf.perform("pane.splitRight"));
  await sleep(1500);
  await fillPrompt(app);
  await app.type(`i=0; while :; do i=$((i+1)); printf '\\033[3%dm%08d una línea con color y algo de texto\\033[0m\\n' $((i%8)) $i; done\r`, left);
  await sleep(1000);
  const parsedOf = () => app.eval((id) => (window as any).__cf.terms.get(id).parsed as number, left);
  const [before, at] = [await parsedOf(), Date.now()];
  const printing = await measure();
  const speed = (((await parsedOf()) - before) / (Date.now() - at) / 1024) * 1000;
  await app.type("\u0003", left);
  await app.quit();
  return { rest, printing: { ...printing, otherPaneKiBps: Math.round(speed) } };
}

// --- request ---------------------------------------------------------------------------------------

async function request() {
  const folder = join(work, "proyecto");
  mkdirSync(folder);
  execFileSync("git", ["init", "-q", folder]);
  const app = await launch();
  await fillPrompt(app);
  await app.eval((claude) => (window as any).__cf.settings.getState().set("agentPaths", { claude }), fileURLToPath(new URL("../services/claude.mjs", import.meta.url)));
  await app.eval((root) => (window as any).__cf.workspace.setState({ dialog: { type: "agent", root } }), folder);
  await app.click(/^Claude Code/, { within: '[role="dialog"]' });
  await app.click("Iniciar", { within: '[role="dialog"]' });
  await sleep(500);
  await app.shows("claude de prueba");
  const all: number[] = [];
  for (let index = 0; index < SAMPLES; index++) {
    const wait = app.eval(
      (command) =>
        new Promise<number>((done, fail) => {
          const timer = setTimeout(() => fail(new Error("no mark")), 5000);
          const look = () => {
            // The mark in the sidebar and the request in the tray come apart: it counts when both are there.
            const notice = (window as any).__cf.notices.getState().all.find((one: any) => one.request?.action === command);
            if (!notice || ![...document.querySelectorAll(".sidebar .says")].some((one) => one.textContent?.includes(command))) return;
            watch.disconnect();
            requestAnimationFrame(() => {
              clearTimeout(timer);
              done(performance.timeOrigin + performance.now() - notice.createdAt);
            });
          };
          const watch = new MutationObserver(look);
          watch.observe(document.body, { subtree: true, childList: true, characterData: true });
        }),
      `orden-${index}-fin`,
    );
    await app.type(`permiso orden-${index}-fin\r`);
    all.push(await wait);
    await app.type("2\r");
    await sleep(120 + Math.random() * 60);
  }
  await app.quit();
  return summary(all);
}

// --- stress ----------------------------------------------------------------------------------------

async function stress() {
  const LINES = 1_420_000; // of 75 bytes: a little over 100 MiB
  const producer = join(work, "productor.mjs");
  // Each line has its number; each thousand, a mark the page counts. Nothing can be missing or moved.
  writeFileSync(producer, `import { writeSync } from "node:fs";
const out = (text) => { const all = Buffer.from(text); let at = 0; while (at < all.length) { try { at += writeSync(1, all, at); } catch (e) { if (e.code !== "EAGAIN") throw e; } } };
let total = 0, chunk = "";
for (let i = 1; i <= ${LINES}; i++) {
  chunk += "\\x1b[" + (30 + i % 8) + ";1m" + String(i).padStart(8, "0") + "\\x1b[0m \\x1b[48;5;" + (16 + i % 200 + "").padStart(3, "0") + "mñandú 漢字 " + "abcdefghijklmnopqrst".slice(0, 20) + "\\x1b[0m    \\n";
  if (i % 1000 === 0) { chunk += "\\x1b]7001;" + i / 1000 + "\\x07"; total += Buffer.byteLength(chunk); out(chunk); chunk = ""; }
}
console.log("TOTAL " + total);
`);
  const app = await launch();
  await fillPrompt(app);
  const front = () => app.eval(() => { const s = (window as any).__cf.workspace.getState(); return s.tabs.find((tab: any) => tab.id === s.active).focused as string; });
  // Four columns of two, as somebody would have them.
  const panes = [await front()];
  const focus = (id: string) => app.eval((id) => (window as any).__cf.workspace.setState((s: any) => ({ tabs: s.tabs.map((tab: any) => (tab.id === s.active ? { ...tab, focused: id } : tab)) })), id);
  for (const [way, from] of [["Right", 0], ["Right", 1], ["Right", 2], ["Down", 0], ["Down", 1], ["Down", 2], ["Down", 3]] as const) {
    await focus(panes[from]);
    await app.eval((way) => (window as any).__cf.perform(`pane.split${way}`), way);
    for (let tries = 0; panes.includes(await front()) && tries < 100; tries++) await sleep(50);
    panes.push(await front());
    await app.shows(/%/, panes.at(-1));
  }
  const [flood, ...typed] = panes;
  for (const [index, pane] of typed.entries()) await app.type(`cat > '${join(work, `escrito-${index}`)}'\r`, pane);
  await sleep(500);
  await app.eval((id) => {
    const page = window as any;
    page.__marks = { next: 1, wrong: 0 };
    page.__cf.terms.get(id).xterm.parser.registerOscHandler(7001, (data: string) => {
      if (Number(data) !== page.__marks.next) page.__marks.wrong++;
      page.__marks.next = Number(data) + 1;
      return true;
    });
  }, flood);
  const from = Date.now();
  await app.type(`node '${producer}'\r`, flood);
  const wrote = typed.map(() => "");
  const latency: number[] = [];
  let most = 0;
  for (let round = 0; ; round++) {
    for (const [index, pane] of typed.entries()) {
      const line = `${index}:${round}:ñ漢 ${"z".repeat(round % 40)}\n`;
      wrote[index] += line;
      await app.type(line.replace("\n", "\r"), pane);
    }
    const asked = performance.now();
    const state = await app.eval((id) => ({ parsed: (window as any).__cf.terms.get(id).parsed as number, marks: (window as any).__marks }), flood);
    latency.push(performance.now() - asked);
    const [flooding] = (await app.eval(() => (window as any).__cf.ipc.termStats())).filter((one: any) => one.id === flood);
    most = Math.max(most, flooding?.unacked ?? 0, flooding?.pending ?? 0);
    if (state.marks.next > LINES / 1000) break;
    if (Date.now() - from > 170_000) throw new Error(`only ${state.marks.next} of ${LINES / 1000}`);
    await sleep(40);
  }
  const seconds = (Date.now() - from) / 1000;
  await app.shows(/TOTAL \d+/, flood);
  const tail = (await app.screen(flood)).split("\n");
  const total = Number(/TOTAL (\d+)/.exec(tail.join("\n"))![1]);
  // What is still in the history: every line, whole and in order.
  const kept = tail.filter((line) => /^\d{8} /.test(line));
  const broken = kept.filter((line, index) => line.trimEnd() !== `${String(LINES - kept.length + 1 + index).padStart(8, "0")} ñandú 漢字 abcdefghijklmnopqrst`).length;
  for (const pane of typed) await app.type("\u0004", pane);
  await sleep(800);
  const lost = typed.filter((_, index) => readFileSync(join(work, `escrito-${index}`), "utf8") !== wrote[index]).length;
  const { wrong } = await app.eval(() => (window as any).__marks);
  await app.quit();
  return { terminals: panes.length, bytes: total, seconds, MiBps: Math.round((total / 1048576 / seconds) * 10) / 10, marksOutOfPlace: wrong, linesChecked: kept.length, linesBroken: broken, terminalsWithLostInput: lost, linesTyped: wrote.reduce((sum, one) => sum + one.split("\n").length - 1, 0), mostBytesWaiting: most, pageAnswers: summary(latency) };
}

// --- idle ------------------------------------------------------------------------------------------

async function idle() {
  const before = webkit();
  const app = await launch();
  await fillPrompt(app);
  // At rest, the cursor is still too (after 15 s without keys).
  await sleep(18_000);
  const web = [...webkit()].filter((pid) => !before.has(pid));
  const all = [String(app.pid), ...web];
  const named = (pid: string) => (pid === String(app.pid) ? "app" : (/com\.apple\.WebKit\.(\w+)/.exec(sh("ps", "-o", "command=", "-p", pid))?.[1] ?? pid));
  const taken = () => Object.fromEntries(all.map((pid) => [named(pid), Math.round(memory(pid) * 10) / 10]));
  const sum = (of: Record<string, number>) => Math.round(Object.values(of).reduce((a, b) => a + b, 0) * 10) / 10;

  // WebKit blinks a caret of its own in the hidden field that gets the keys, and it costs more than all
  // the rest: with the keyboard and without it are two different figures.
  const SECONDS = 20;
  const using = async () => {
    const from = all.map(cpuSeconds);
    await sleep(SECONDS * 1000);
    const of = Object.fromEntries(all.map((pid, index) => [named(pid), Math.round(((cpuSeconds(pid) - from[index]) / SECONDS) * 10_000) / 100]));
    return { ...of, total: sum(of) };
  };
  const focused = () => app.eval(() => document.hasFocus() && !!document.activeElement?.matches("textarea"));
  const had = await focused();
  const cpu = { ...(await using()), focus: had && (await focused()) };
  await app.eval(() => (document.activeElement as HTMLElement).blur());
  await sleep(500);
  const cpuAway = await using();
  await app.eval(() => document.querySelector<HTMLElement>(".xterm-helper-textarea")!.focus());
  const base = taken();

  const pids = () => app.eval(() => (window as any).__cf.ipc.termStats()).then((stats: any[]) => stats.map((one) => String(one.pid)));
  const count = () => app.eval(() => Object.keys((window as any).__cf.workspace.getState().panes).length);
  const perform = (action: string) => app.eval((action) => (window as any).__cf.perform(action), action);
  for (let index = 0; index < 5; index++) {
    await perform("tab.new");
    while ((await count()) < index + 2) await sleep(20);
    await app.shows(/%/);
  }
  await sleep(1500);
  const six = taken();
  const seen = new Set(await pids());
  for (let index = 0; index < 5; index++) {
    await perform("pane.close");
    while ((await count()) > 5 - index) await sleep(20);
  }
  await sleep(1500);
  const rounds: { cycles: number; memory: Record<string, number> }[] = [{ cycles: 5, memory: taken() }];
  for (let index = 1; index <= 100; index++) {
    await perform("tab.new");
    while ((await count()) < 2) await sleep(10);
    await app.shows(/%/);
    for (const pid of await pids()) seen.add(pid);
    await app.eval(() => { ((window as any).__closed ??= []).push(new WeakRef([...document.querySelectorAll(".xterm")].at(-1)!)); });
    await perform("pane.close");
    while ((await count()) > 1) await sleep(10);
    if (index % 25 === 0) {
      await sleep(1500);
      rounds.push({ cycles: index + 5, memory: taken() });
    }
  }
  // How much there is depends on when the web view cleans. What tells a leak is what is left once it has.
  const kept = await app.eval(async () => {
    for (let round = 0; round < 12; round++) {
      for (let i = 0, junk: unknown[] = []; i < 40; i++) junk.push(new Array(200_000).fill(i));
      await new Promise((done) => setTimeout(done, 120));
    }
    return ((window as any).__closed as WeakRef<Element>[]).filter((one) => one.deref()).length;
  });
  const alive = new Set(await pids());
  await sleep(1000);
  const orphans = [...seen].filter((pid) => !alive.has(pid) && sh("ps", "-o", "pid=", "-p", pid)).length;
  await app.quit();
  await sleep(500);
  const after = [...alive].filter((pid) => sh("ps", "-o", "pid=", "-p", pid)).length;
  return { cpuPercentOfOneCore: cpu, cpuWithoutKeyboard: cpuAway, memoryMiB: { one: { ...base, total: sum(base) }, six: { ...six, total: sum(six) }, perTerminal: Math.round(((sum(six) - sum(base)) / 5) * 10) / 10 }, cycles: rounds.map((one) => ({ cycles: one.cycles, total: sum(one.memory), ...one.memory })), closedStillInMemory: kept, shellsLeftAfterClosing: orphans, shellsLeftAfterQuitting: after };
}

// --- ssh -------------------------------------------------------------------------------------------

/** The `ssh` of this computer as the phones. It is the time of the program: the one of the network goes apart. */
async function ssh() {
  const before = webkit();
  const app = await launch();
  const phones: ChildProcess[] = [];
  try {
    await fillPrompt(app);
    const keyOf = (name: string) => {
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(work, name)]);
      return readFileSync(join(work, `${name}.pub`), "utf8").trim();
    };
    await app.eval((key) => (window as any).__cf.ipc.remoteDeviceAdd("bench", key), keyOf("phone"));
    const first = await app.eval(() => { const s = (window as any).__cf.workspace.getState(); return s.tabs[0].focused as string; });
    // A letter each 125 ms, and a line of an agent that works: what somebody has in front.
    const working = `i=0; while :; do i=$((i+1)); printf '\\r\\033[3%dm trabajando %06d\\033[0m' $((i%8)) $i; [ $((i%8)) = 0 ] && printf '\\n línea %d de lo que va diciendo\\n' $i; sleep 0.125; done`;
    const pids = async () => [String(app.pid), ...[...webkit()].filter((pid) => !before.has(pid))];
    const all = await pids();
    const SECONDS = Number(process.env.SECONDS ?? 15);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const round = (n: number) => Math.round(n * 100) / 100;
    const cost = async () => {
      const mib: number[] = [];
      const from = sum(all.map(cpuSeconds));
      const at = Date.now();
      for (let i = 0; i < 5; i++) {
        await sleep((SECONDS * 1000) / 5);
        mib.push(sum(all.map(memory)));
      }
      const cpu = ((sum(all.map(cpuSeconds)) - from) / ((Date.now() - at) / 1000)) * 100;
      // The lowest: the web view keeps what it has not cleaned yet.
      return { cpuPercent: round(cpu), totalMiB: round(Math.min(...mib)), appMiB: round(memory(all[0])) };
    };
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const begin = () => app.eval(({ port, id }) => (window as any).__cf.startRemote("127.0.0.1", port, [{ id, label: "bench", access: "control" }]), { port, id: first });
    const phone = async () => {
      const one = spawn("ssh", ["-tt", "-F", "none", "-o", `UserKnownHostsFile=${join(work, "known")}`, "-o", "StrictHostKeyChecking=accept-new", "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "BatchMode=yes", "-i", join(work, "phone"), "-p", String(port), "consoleflow@127.0.0.1"]);
      phones.push(one);
      const seen = { bytes: 0, text: "", type: (text: string) => one.stdin!.write(text) };
      one.stdout!.on("data", (data: Buffer) => { seen.bytes += data.length; seen.text = (seen.text + data.toString("latin1")).slice(-20_000); });
      const until = async (what: RegExp) => { for (let i = 0; !what.test(seen.text); i++) { if (i > 2000) throw new Error(`no ${what}`); await sleep(5); } };
      await until(/> $/);
      seen.text = "";
      const from = seen.bytes;
      seen.type("1\r");
      await until(/\x1b\[\d+;\d+H/);
      await sleep(300);
      return Object.assign(seen, { first: seen.bytes - from });
    };
    const away = async () => { for (const one of phones.splice(0)) one.kill(); await sleep(1500); };

    await sleep(8000);
    const off = await cost();
    await begin();
    const on = await cost();
    const one = await phone();
    const looking = await cost();
    // A key from the phone, to the shell, to the screen here, and back on the phone.
    const echo: number[] = [];
    for (let i = 0; i < SAMPLES * 7; i++) {
      if (i % 40 === 39) { one.type("\x15"); await sleep(250); }
      await sleep(90 + Math.random() * 60);
      const was = one.bytes;
      const from = performance.now();
      one.type("x");
      while (one.bytes === was) await new Promise((done) => setImmediate(done));
      echo.push(performance.now() - from);
    }
    one.type("\x15");
    await away();

    await app.type(`${working}\r`, first);
    await sleep(2000);
    const earlier = await cost();
    const rate = async (list: { bytes: number }[], what: () => Promise<Awaited<ReturnType<typeof cost>>>) => {
      const [from, at] = [sum(list.map((one) => one.bytes)), Date.now()];
      const took = await what();
      return { ...took, KiBpsPerPhone: round((sum(list.map((one) => one.bytes)) - from) / list.length / 1024 / ((Date.now() - at) / 1000)) };
    };
    const single = await phone();
    const withOne = await rate([single], cost);
    const four = [single, await phone(), await phone(), await phone()];
    const withFour = await rate(four, cost);
    await away();
    // Before and after: how much the same thing changes by itself is how much the difference can be trusted.
    const later = await cost();
    const alone = { cpuPercent: round((earlier.cpuPercent + later.cpuPercent) / 2), totalMiB: round((earlier.totalMiB + later.totalMiB) / 2), appMiB: later.appMiB, twice: [earlier.cpuPercent, later.cpuPercent] };
    await app.type("\x03", first);

    // As much as it can print, and how often the window is drawn meanwhile.
    const frames = () => app.eval(() => new Promise<number>((done) => { let n = 0; const from = performance.now(); const next = () => { n++; if (performance.now() - from < 5000) requestAnimationFrame(next); else done(Math.round((n / (performance.now() - from)) * 10_000) / 10); }; requestAnimationFrame(next); }));
    const parsed = () => app.eval((id) => (window as any).__cf.terms.get(id).parsed as number, first);
    const flooded = async (list: { bytes: number }[]) => {
      const [from, at, sent] = [await parsed(), Date.now(), sum(list.map((one) => one.bytes))];
      const fps = await frames();
      const seconds = (Date.now() - at) / 1000;
      return { fps, printedMiBps: round(((await parsed()) - from) / 1048576 / seconds), KiBpsPerPhone: list.length ? round((sum(list.map((one) => one.bytes)) - sent) / list.length / 1024 / seconds) : 0 };
    };
    await app.type("seq -f 'línea %.0f de un registro largo que no para' 1 99999999\r", first);
    await sleep(1000);
    const floodAlone = await flooded([]);
    const many = [await phone(), await phone(), await phone(), await phone()];
    const floodFour = await flooded(many);
    await away();
    await app.type("\x03", first);

    // Coming and going: what is left of each one.
    await sleep(1500);
    const start = memory(all[0]);
    const ROUNDS = Number(process.env.VISITS ?? 1000);
    const visit = () => new Promise<boolean>((done) => {
      const go = spawn("ssh", ["-tt", "-F", "none", "-o", `UserKnownHostsFile=${join(work, "known")}`, "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "BatchMode=yes", "-i", join(work, "phone"), "-p", String(port), "consoleflow@127.0.0.1"], { stdio: ["pipe", "pipe", "ignore"] });
      let [said, step] = ["", 0];
      go.stdout.on("data", (data: Buffer) => {
        said += data.toString("latin1");
        if (step === 0 && said.endsWith("> ")) { step = 1; said = ""; go.stdin.write("1\r"); }
        else if (step === 1 && /\[\d+;\d+H$/.test(said)) { step = 2; go.kill(); }
      });
      go.on("close", () => done(step === 2));
    });
    const visits: { after: number; appMiB: number }[] = [];
    let [went, failed] = [0, 0];
    while (went < ROUNDS) {
      for (const ok of await Promise.all([visit(), visit(), visit()])) { went++; if (!ok) failed++; }
      if (Math.floor(went / (ROUNDS / 4)) > visits.length) visits.push({ after: went, appMiB: round(memory(all[0])) });
    }
    await sleep(1500);
    const end = memory(all[0]);
    const more = (now: { cpuPercent: number; totalMiB: number; appMiB: number }, than: typeof now) => ({ ...now, moreCpuPercent: round(now.cpuPercent - than.cpuPercent), moreMiB: round(now.totalMiB - than.totalMiB), moreAppMiB: round(now.appMiB - than.appMiB) });
    return {
      phone: "ssh of this computer, over loopback, 80×24",
      off, onWithNobody: more(on, off), oneLooking: more(looking, off),
      working: alone, oneWorking: more(withOne, alone), fourWorking: more(withFour, alone),
      firstScreenBytes: one.first, echo: summary(echo),
      flood: { nobody: floodAlone, four: floodFour },
      visits: { count: went, failed, fromMiB: round(start), toMiB: round(end), along: visits },
    };
  } finally {
    for (const one of phones) one.kill();
    await app.quit();
  }
}

// --- all of it -------------------------------------------------------------------------------------

const PARTS = { start, keys, request, stress, idle, ssh };
const chosen = process.argv.slice(2).filter((one): one is keyof typeof PARTS => one in PARTS);
if (!existsSync(BINARY)) throw new Error("build it first: pnpm desktop:build:release");
const machine = {
  version: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version,
  build: process.env.CONSOLEFLOW_PROFILE,
  computer: sh("sysctl", "-n", "hw.model"),
  processor: cpus()[0].model,
  cores: cpus().length,
  memoryGiB: Math.round(totalmem() / 2 ** 30),
  system: `${sh("sw_vers", "-productName")} ${sh("sw_vers", "-productVersion")} (${release()})`,
  webview: `WebKit ${sh("defaults", "read", "/System/Library/Frameworks/WebKit.framework/Resources/Info", "CFBundleVersion")}`,
  power: sh("pmset", "-g", "batt").split("\n")[0],
  window: "1280×800",
  font: "JetBrains Mono, 12",
  shell: sh("/bin/zsh", "--version"),
  history: "10 000 lines for each terminal",
};
const file = join(ROOT, "docs", "bench", `${process.env.LABEL ?? new Date().toISOString().slice(0, 10)}.json`);
mkdirSync(join(ROOT, "docs", "bench"), { recursive: true });
const results = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
try {
  for (const part of chosen.length > 0 ? chosen : (Object.keys(PARTS) as (keyof typeof PARTS)[])) {
    const load = loadavg()[0];
    const found = await PARTS[part]();
    results[part] = { at: new Date().toISOString(), loadBefore: Math.round(load * 10) / 10, loadAfter: Math.round(loadavg()[0] * 10) / 10, machine, ...found };
    writeFileSync(file, `${JSON.stringify(results, null, 1)}\n`);
    console.log(part, JSON.stringify(results[part], (key, value) => (key === "samples" || key === "machine" ? undefined : value), 1));
  }
} finally {
  await closeAll();
  rmSync(work, { recursive: true, force: true });
}
