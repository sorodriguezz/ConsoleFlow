import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch, newProfile } from "./driver";
import { blocks, closePane, eventually, front, notices, panes, perform, run, set, sleep, split } from "./page";

let app: App;
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-work-")));

beforeAll(async () => {
  app = await launch();
});
afterAll(closeAll);

describe("the first start", () => {
  it("is a shell that works, with nothing in front and nothing asked", async () => {
    await app.shows(/%/);
    expect((await run(app, "echo hola-$((40+2))")).exit).toBe(0);
    await app.shows("hola-42");
    expect(await app.eval(() => document.querySelector('[role="dialog"]'))).toBeNull();
    expect(await app.eval(() => document.activeElement?.classList.contains("xterm-helper-textarea"))).toBe(true);
  });

  it("lets the cursor be still when nobody types, and blink again with the next key", async () => {
    const id = await front(app);
    const blinks = () => app.eval((id) => window.__cf.terms.get(id).xterm.options.cursorBlink as boolean, id);
    expect(await blinks()).toBe(true);
    await app.eval((id) => window.__cf.terms.get(id).rest(true), id);
    expect(await blinks()).toBe(false);
    await app.type(" ", id);
    expect(await blinks()).toBe(true);
    await app.type("\u0015", id);
  });

  it("draws its first prompt once, at the right width", async () => {
    const other = await split(app);
    expect((await app.screen(other)).split("\n").filter((line) => line.includes("%"))).toHaveLength(1);
    await closePane(app);
  });

  it("runs no agent until it is asked to", async () => {
    // Which ones there are is seen by their files. Their version, which takes running them, is not asked.
    await app.until("the ones there are", () => window.__cf.workspace.getState().clis !== null, undefined, 8_000);
    expect(await app.eval(() => window.__cf.workspace.getState().clis.filter((cli: { version: string | null }) => cli.version))).toEqual([]);
    // GTK and the graphics library complain by themselves where there is no accessibility service or graphics card.
    expect(app.stderr.split("\n").filter((line) => line && !/dbind-WARNING|libEGL warning/.test(line))).toEqual([]);
  });
});

describe("what a program prints", () => {
  it("keeps letters that arrive in pieces, and colours", async () => {
    // Each byte by itself: none of them is a letter.
    writeFileSync(join(work, "pieces.py"), 'import sys,time\nfor b in "ñandú → 🌱 漢字 é".encode():\n    sys.stdout.buffer.write(bytes([b])); sys.stdout.buffer.flush(); time.sleep(0.002)\nprint()\n');
    await run(app, `python3 ${work}/pieces.py`);
    await app.shows("ñandú → 🌱 漢字 é");
    await run(app, "printf '\\033[1;31mrojo\\033[0m\\n'");
    const red = await app.eval((id) => {
      const buffer = window.__cf.terms.get(id).xterm.buffer.active;
      for (let at = buffer.length - 1; at >= 0; at--) {
        const line = buffer.getLine(at);
        if (line.translateToString(true) === "rojo") return [line.getCell(0).getFgColor(), line.getCell(0).isBold() !== 0];
      }
    }, await front(app));
    expect(red).toEqual([1, true]);
  });

  it("gives the screen back after a full-screen editor", async () => {
    const before = await app.screen();
    await app.type("vi -u NONE -i NONE\r");
    await app.until("vim", () => {
      const s = window.__cf.workspace.getState();
      return window.__cf.terms.get(s.tabs.find((tab: { id: string }) => tab.id === s.active).focused).snapshot().alternate;
    });
    await app.type("iperdido\u001b");
    await app.shows("perdido");
    await app.type(":q!\r");
    await eventually("the screen as it was", async () => {
      const now = await app.screen();
      return now.startsWith(before.trimEnd()) && !now.includes("perdido");
    });
  });

  it("is told of its size through many changes", async () => {
    const id = await front(app);
    for (const width of [900, 1400, 760, 1100, 1280]) {
      await app.resize(width, 800);
      await sleep(40);
    }
    await sleep(300);
    const cols = await app.eval((id) => window.__cf.terms.get(id).xterm.cols as number, id);
    await run(app, 'echo "ancho=$(tput cols)"');
    await app.shows(`ancho=${cols}`);
  });
});

describe("what is typed", () => {
  /** A key that the input method of the system took for itself: its code is 229, and its letter arrives apart. */
  const byMethod = (text: string, pause: number) =>
    app.eval(async ({ text, pause }) => {
      const field = document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!;
      field.focus();
      for (const key of text) {
        field.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: 229, bubbles: true, cancelable: true, composed: true } as KeyboardEventInit));
        document.execCommand("insertText", false, key);
        field.dispatchEvent(new KeyboardEvent("keyup", { key, keyCode: 229, bubbles: true, composed: true } as KeyboardEventInit));
        if (pause >= 0) await new Promise((done) => setTimeout(done, pause));
      }
    }, { text, pause });
  const line = async () => (await app.screen()).split("\n").at(-1)!.replace(/^.*?% ?/, "");
  const clear = async () => {
    await app.type("\u0015");
    await eventually("an empty line", async () => (await line()) === "");
  };

  it("arrives once, whoever hands the letters over and however fast", async () => {
    for (const pause of [5, 0, -1]) {
      await byMethod("Que mas falla, allá", pause);
      await sleep(150);
      expect(await line()).toBe("Que mas falla, allá");
      await clear();
    }
  });

  it.runIf(process.platform === "darwin")("is not written again when the system completes or corrects a word", async () => {
    await byMethod("Que mas podria", 5);
    // It believes the text is still in the field, and changes a word of it for another as long.
    await app.replace("más", 4, 3);
    await byMethod(" mejorar", 5);
    await app.replace("Qué", 0, 3);
    await sleep(150);
    expect(await line()).toBe("Que mas podria mejorar");
    await clear();
  });

  it.runIf(process.platform === "darwin")("is not mixed with what the system offers to go on with", async () => {
    await app.eval(() => {
      (window as unknown as { __own: boolean }).__own = true;
      document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!.focus();
    });
    // The rest of the word in grey after each letter, and the next letter typed over it.
    for (const [code, letter, rest] of [[12, "q", "ue"], [32, "u", "e mas"], [14, "e", " mas falla"], [49, " ", "mas"], [46, "m", "as"], [0, "a", "s"], [1, "s", ""]] as [number, string, string][]) {
      await app.keys([[code, letter]]);
      if (rest) await app.mark(rest);
    }
    await sleep(200);
    expect(await line()).toBe("que mas");
    // Offered and left there: nobody took it.
    await app.mark(" falla");
    await sleep(100);
    await app.mark("");
    await sleep(200);
    expect(await line()).toBe("que mas");
    await app.eval(() => ((window as unknown as { __own: boolean }).__own = false));
    await clear();
  });

  it.runIf(process.platform === "darwin")("leaves nothing behind for the system to complete", async () => {
    await app.eval(() => ((window as unknown as { __own: boolean }).__own = true));
    await app.keys([[12, "Q"], [32, "u"], [14, "e"], [49, " "], [46, "M"], [0, "a"], [1, "s"]]);
    await eventually("the letters", async () => (await line()) === "Que Mas");
    expect(await app.eval(() => document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!.value)).toBe("");
    await app.eval(() => ((window as unknown as { __own: boolean }).__own = false));
    await clear();
  });

  it("a letter made of two keys arrives once", async () => {
    await app.eval(async () => {
      const field = document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!;
      const say = (type: string, data: string) => field.dispatchEvent(new CompositionEvent(type, { data, bubbles: true, composed: true }));
      for (const [mark, whole] of [["´", "á"], ["´", "é"]]) {
        say("compositionstart", "");
        say("compositionupdate", mark);
        field.setRangeText(whole, field.value.length, field.value.length, "end");
        say("compositionend", whole);
        await new Promise((done) => setTimeout(done, 20));
      }
      // One that ends without having begun: WebKit does it with what it offers to complete.
      say("compositionend", "nada");
    });
    await sleep(150);
    expect(await line()).toBe("áé");
    await clear();
  });
});

describe("two at once", () => {
  it("Ctrl+C reaches only the one it is typed in", async () => {
    const left = await front(app);
    const right = await split(app);
    await app.type("sleep 30; echo derecha-$?\r", right);
    await app.type("sleep 30; echo izquierda-$?\r", left);
    await eventually("both to be running", async () => (await blocks(app, left)).at(-1)?.done === false && (await blocks(app, right)).at(-1)?.done === false);
    await app.type("\u0003", right);
    expect((await eventually("the right one to stop", async () => { const last = (await blocks(app, right)).at(-1); return last?.done && last; })).exit).toBe(130);
    expect((await blocks(app, left)).at(-1)?.done).toBe(false);
    await app.type("\u0003", left);
    await eventually("the left one to stop", async () => (await blocks(app, left)).at(-1)?.done);
  });

  it("one that prints without end does not hold back the other", async () => {
    const [left, right] = (await panes(app)).map((pane) => pane.id);
    await app.type("yes 'linea de salida' \r", left);
    await sleep(300);
    const from = Date.now();
    await run(app, "echo sigo-aqui", right);
    expect(Date.now() - from).toBeLessThan(2_000);
    await app.type("\u0003", left);
    // It printed far more than is remembered, and it is still known what it was and how it ended.
    const ended = await eventually("it to stop", async () => { const last = (await blocks(app, left)).at(-1); return last?.done && last; }, 5_000);
    expect(ended).toMatchObject({ command: "yes 'linea de salida'", exit: 130 });
    // What is waiting to be drawn has a limit, whatever is printed.
    const stats = await app.invoke<{ pending: number; unacked: number }[]>("term_stats");
    for (const one of stats) expect(one.pending + one.unacked).toBeLessThan(8 * 1024 * 1024);
    await closePane(app);
  });
});

describe("blocks", () => {
  it("have the command, how it ended and where", async () => {
    mkdirSync(join(work, "una carpeta"), { recursive: true });
    await run(app, `cd '${work}/una carpeta'`);
    const failed = await run(app, "ls no-existe; false");
    expect(failed).toMatchObject({ command: "ls no-existe; false", exit: 1 });
    expect(failed.cwd).toBe(`${work}/una carpeta`);
    await app.until("the path over the terminal", () => document.querySelector(".pane-head .path")?.textContent?.endsWith("una carpeta"));
  });

  it("can be read folded, searched, and leave their command at the prompt without running it", async () => {
    await run(app, "echo aguja-en-la-salida > /dev/null; echo aguja");
    await perform(app, "view.folded");
    await app.fill(".folded input[type=search]", "aguja");
    await app.until("only what matches", () => document.querySelectorAll(".folded article").length === 1);
    const before = (await blocks(app)).length;
    await app.click("Preparar para repetir");
    await app.shows(/% echo aguja-en-la-salida > \/dev\/null; echo aguja$/);
    await sleep(300);
    expect((await blocks(app)).length).toBe(before);
    await app.type("\u0003");
  });
});

describe("copying what is selected", () => {
  it("says so, only when somebody selects and only when it is asked for", async () => {
    const id = await front(app);
    await run(app, "echo palabra-copiada");
    // The clipboard is that of whoever is at the machine: here it is only listened to.
    await app.eval(() => {
      const heard = ((window as unknown as { __copied: string[] }).__copied = []) as string[];
      Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (text: string) => (text.includes("falla") ? Promise.reject(new Error("no")) : void heard.push(text)) });
    });
    const copied = () => app.eval(() => (window as unknown as { __copied: string[] }).__copied);
    const said = () => app.eval(() => [...document.querySelectorAll(".toasts > div > span")].map((one) => one.textContent));
    /** Twice on a word of the terminal, as with the mouse. */
    const pick = (word: string) =>
      app.eval(
        ({ id, word }) => {
          const { xterm } = window.__cf.terms.get(id);
          const buffer = xterm.buffer.active;
          let row = -1;
          for (let at = 0; at < xterm.rows; at++) if (buffer.getLine(buffer.viewportY + at)?.translateToString(true).startsWith(word)) row = at;
          const screen = xterm.element.querySelector(".xterm-screen") as HTMLElement;
          const box = screen.getBoundingClientRect();
          const at = { bubbles: true, cancelable: true, view: window, button: 0, clientX: box.x + (box.width / xterm.cols) * 2.5, clientY: box.y + (box.height / xterm.rows) * (row + 0.5) };
          for (const detail of [1, 2]) {
            screen.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1, detail }));
            screen.dispatchEvent(new MouseEvent("mouseup", { ...at, detail }));
          }
          return xterm.getSelection() as string;
        },
        { id, word },
      );
    const drop = () => app.eval((id) => window.__cf.terms.get(id).xterm.clearSelection(), id);

    expect(await pick("palabra-copiada")).toContain("palabra");
    await sleep(200);
    expect(await copied()).toEqual([]);
    await drop();

    await set(app, "copyOnSelect", true);
    // Listened to from before: on a slow machine it has gone by the time it is asked for.
    await app.eval(() => {
      const w = window as unknown as { __gone?: unknown[] };
      new MutationObserver((all, watch) => {
        const gone = all.flatMap((one) => [...one.addedNodes] as HTMLElement[]).find((one) => one.classList?.contains("copied"));
        if (!gone) return;
        watch.disconnect();
        const [mark, style] = [gone.querySelector("svg")!.getBoundingClientRect(), getComputedStyle(gone)];
        w.__gone = [mark.width, mark.height, style.display, style.borderRadius];
      }).observe(document.body, { childList: true });
    });
    const chosen = await pick("palabra-copiada");
    await app.until("it is said", () => document.querySelector(".toasts")?.textContent?.includes("Copiado"));
    expect(await copied()).toEqual([chosen]);
    expect(await app.eval(() => [document.querySelector(".toasts .copied small")?.textContent, document.querySelectorAll(".toasts .copied button").length])).toEqual([`${chosen.length} caracteres`, 0]);
    if (process.env.SHOTS) (await sleep(350), await app.snapshot(join(process.env.SHOTS, "copiado.png")));
    // It goes as it was: out of its place nothing of it gets bigger.
    await app.until("it goes", () => !!(window as unknown as { __gone?: unknown[] }).__gone);
    expect(await app.eval(() => (window as unknown as { __gone: unknown[] }).__gone)).toEqual([20, 20, "flex", "99px"]);
    await app.until("it goes away soon", () => !document.querySelector(".toasts")?.textContent?.includes("Copiado"), undefined, 3_000);
    await drop();

    // Finding selects what it finds: the clipboard is left as it was.
    await perform(app, "terminal.find");
    await app.fill(".find input", "copiada");
    await app.until("it is found", (id) => window.__cf.terms.get(id).xterm.getSelection() === "copiada", id);
    await sleep(200);
    expect(await copied()).toEqual([chosen]);
    expect(await said()).not.toContain("Copiado");
    await app.press("Escape");
    await drop();

    await run(app, "echo falla");
    await pick("falla");
    await app.until("it is said when it could not", () => document.querySelector(".toasts")?.textContent?.includes("No se pudo copiar."));
    await drop();
    await set(app, "copyOnSelect", false);
  });
});

describe("a pane that covers the others", () => {
  it("says how many there are, in sight, and gives them back", async () => {
    expect(await app.eval(() => document.querySelector(".covered"))).toBeNull();
    await split(app);
    await perform(app, "pane.maximize");
    await app.until("one alone", () => document.querySelectorAll(".pane").length === 1);
    await app.click("Ver los 2 paneles");
    await app.until("the two", () => document.querySelectorAll(".pane").length === 2 && !document.querySelector(".covered"));
    await closePane(app);
  });
});

describe("text that comes from elsewhere", () => {
  it("is never run by being put at the prompt", async () => {
    const marker = join(work, "no-debe-existir");
    for (const [command, name] of [["touch " + marker, "one line"], [`touch ${marker}\ntouch ${marker}\n`, "several"]] as const) {
      await app.eval(({ command, id }) => void window.__cf.terms.get(id).draft(command), { command, id: await front(app) });
      await sleep(300);
      expect(existsSync(marker), name).toBe(false);
      await app.type("\u0003");
    }
  });

  it("paths are written for the shell, whatever is in their name", async () => {
    const odd = join(work, "it's $(touch x); `y` \"z\" & ñ.txt");
    writeFileSync(odd, "contenido raro");
    const quoted = await app.invoke<string>("quote_paths", { program: "/bin/zsh", paths: [odd] });
    await run(app, `cat ${quoted}`);
    await app.shows("contenido raro");
    expect(existsSync(join(work, "una carpeta", "x"))).toBe(false);
  });

  it("a page address opens outside, and nothing else does", async () => {
    await app.invoke("open_external", { url: "https://example.com/a" });
    expect(app.browser).toEqual(["https://example.com/a"]);
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x"]) await expect(app.invoke("open_external", { url }), url).rejects.toThrow();
  });
});

describe("writing with an editor", () => {
  it("fills in a template in sight and runs it on purpose", async () => {
    await perform(app, "draft.edit");
    await app.fill(".writer textarea", "echo {{saludo}} \\\n  mundo");
    await app.until("it cannot be run yet", () => [...document.querySelectorAll<HTMLButtonElement>(".writer button")].some((b) => b.textContent?.startsWith("Ejecutar") && b.disabled));
    await app.fill(".holes input", "adiós");
    await app.until("what will run", () => document.querySelector(".holes pre")?.textContent === "echo adiós \\\n  mundo");
    await app.click(/^Ejecutar/);
    await app.shows("adiós mundo");
  });
});

describe("long commands", () => {
  it("waits for a background command after the prompt comes back", async () => {
    await set(app, "longCommandSeconds", 1);
    const id = await front(app);
    await perform(app, "tab.new");
    await eventually("another tab", async () => (await front(app)) !== id);
    const command = "sleep 4 &";
    await app.type(`${command}\r`, id);
    await app.shows(/\[1\] \d+/, id);
    const notice = async () => (await notices(app)).find((n) => n.sessionId === id && n.title === command);
    await sleep(1300);
    expect(await notice()).toBeUndefined();
    expect(await eventually("completion after the job exits", notice)).toMatchObject({ kind: "longCommand" });
    // It was read: what comes after looks for its own.
    await app.eval((id) => window.__cf.ipc.noticesSeen(id), id);
  });

  it("one that takes long is told of only when nobody is looking", async () => {
    await set(app, "longCommandSeconds", 1);
    const left = await front(app);
    // On a screen without a window manager no window has the keys.
    await app.eval(() => window.__cf.workspace.setState({ windowFocused: true }));
    await run(app, "sleep 1.1", left);
    await sleep(200);
    expect((await notices(app)).filter((n) => n.sessionId === left && n.kind === "longCommand" && n.state === "open")).toHaveLength(0);
    await perform(app, "tab.new");
    await eventually("another tab", async () => (await front(app)) !== left);
    await app.type("sleep 1.2\r", left);
    const notice = await eventually("the notice", async () => (await notices(app)).find((n) => n.sessionId === left && n.kind === "longCommand" && n.state === "open"));
    expect(notice).toMatchObject({ sessionId: left, certainty: "observed" });
    await perform(app, "attention.next");
    await eventually("to be back in it", async () => (await front(app)) === left);
    await eventually("the notice to be over", async () => (await notices(app)).find((n) => n.id === notice.id)?.state === "resolved");
  });
});

describe("closing and opening again", () => {
  it("brings the layout back with new shells, and runs nothing", async () => {
    const profile = newProfile();
    const first = await launch(profile);
    await first.shows(/%/);
    const count = join(work, "veces");
    await run(first, `cd '${work}'; echo x >> ${count}`);
    await split(first, "Down");
    await run(first, "cd /");
    await sleep(1_200);
    await first.quit();
    const second = await launch(profile);
    await eventually("both panes", async () => (await panes(second)).length === 2);
    const cwds = (await panes(second)).map((pane) => pane.cwd).sort();
    expect(cwds).toEqual(["/", work].sort());
    for (const pane of await panes(second)) {
      await second.shows(/%/, pane.id);
      expect(await blocks(second, pane.id)).toEqual([]);
    }
    expect(readFileSync(count, "utf8")).toBe("x\n");
  });

  it("knows the folders even when it did not get to say goodbye", async () => {
    const profile = newProfile();
    // Git may take long to answer, and the folder has to be saved all the same.
    const slow = mkdtempSync(join(tmpdir(), "consoleflow-git-"));
    writeFileSync(join(slow, "git"), `#!/bin/sh\necho x >> '${slow}/asked'\nsleep 6\nexit 1\n`);
    chmodSync(join(slow, "git"), 0o755);
    const first = await launch(profile, { PATH: `${slow}:${process.env.PATH}` });
    await first.shows(/%/);
    const repository = join(work, "repo");
    mkdirSync(join(repository, ".git"), { recursive: true });
    // What is saved at the start is out of the way first.
    await sleep(1_000);
    await run(first, `cd '${repository}'`);
    await sleep(1_200);
    expect(existsSync(join(slow, "asked"))).toBe(true);
    await first.kill();
    const second = await launch(profile);
    await second.shows(/%/);
    expect((await panes(second)).map((pane) => pane.cwd)).toEqual([repository]);
  });

  it("lets go of the terminals that are closed", async () => {
    const other = await launch();
    await other.shows(/%/);
    // A timer that keeps going holds the whole terminal it belongs to.
    await other.eval(() => {
      const w = window as any;
      const [set, clear] = [w.setInterval.bind(w), w.clearInterval.bind(w)];
      w.__timers = new Set();
      w.setInterval = (...all: unknown[]) => { const id = set(...all); w.__timers.add(id); return id; };
      w.clearInterval = (id: number) => { w.__timers.delete(id); clear(id); };
    });
    const timers = () => other.eval(() => (window as any).__timers.size as number);
    const cycle = async () => {
      await perform(other, "tab.new");
      await eventually("the new tab", async () => (await panes(other)).length === 2);
      await other.shows(/%/);
      await perform(other, "pane.close");
      await eventually("it to be closed", async () => (await panes(other)).length === 1);
    };
    await cycle();
    await sleep(500);
    const before = await timers();
    for (let i = 0; i < 5; i++) await cycle();
    await eventually("no more timers than before", async () => (await timers()) <= before);
    await other.quit();
  });

  it("leaves no program behind", async () => {
    const other = await launch();
    await other.shows(/%/);
    writeFileSync(join(work, "largo.sh"), "#!/bin/sh\necho $$ > pid-largo\nexec sleep 300\n");
    chmodSync(join(work, "largo.sh"), 0o755);
    await run(other, `cd '${work}'`);
    await other.type("./largo.sh\r");
    const pid = await eventually("its pid", async () => existsSync(join(work, "pid-largo")) && Number(readFileSync(join(work, "pid-largo"), "utf8")));
    expect(() => process.kill(pid, 0)).not.toThrow();
    await other.quit();
    await eventually("it to be gone", async () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  });
});
