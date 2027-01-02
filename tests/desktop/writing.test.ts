import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, closeAll, launch } from "./driver";
import { clickAt, closePane, eventually, front, newTab, perform, run, set, sleep, split } from "./page";

/** What helps while a command is written, and what helps to read what it printed. */
let app: App;
const work = realpathSync(mkdtempSync(join(tmpdir(), "consoleflow-writing-")));
const repo = join(work, "repo");

beforeAll(async () => {
  mkdirSync(join(repo, "src"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=x", "-c", "user.email=x@x", ...args]);
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "package.json"), '{"scripts":{"build":"echo hecho","test:unit":"echo probado"}}');
  writeFileSync(join(repo, "src/a.txt"), "1");
  git("add", "-A");
  git("commit", "-q", "-m", "uno");
  git("branch", "maqueta");
  git("branch", "mantener");
  writeFileSync(join(repo, "src/a.txt"), "2");
  app = await launch();
  await run(app, `cd ${repo}`);
  // The folder is long, and in the window of a small screen what is offered beside the command would not fit.
  await run(app, "PROMPT='%# '");
});
afterAll(closeAll);

const shade = () => app.eval(() => document.querySelector<HTMLElement>(".pane.focused .shadow")?.textContent ?? "");
const shaded = (text: string) => eventually(`«${text}» in grey`, async () => (await shade()) === text);
const typed = async () => app.eval((id) => window.__cf.terms.get(id).read()?.text ?? null, await front(app));
const writes = (text: string) => eventually(`«${text}» at the prompt`, async () => (await typed()) === text);
/** Through the terminal's own field, as a keyboard does. */
const key = (key: string, init: KeyboardEventInit = {}) =>
  app.eval(
    ({ key, init, codes }) => {
      const field = document.querySelector<HTMLTextAreaElement>(".pane.focused .xterm-helper-textarea")!;
      field.focus();
      field.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, keyCode: codes[key], bubbles: true, cancelable: true, ...init }));
    },
    { key, init, codes: { Tab: 9, Enter: 13, Escape: 27, End: 35, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 } as Record<string, number> },
  );
const flat = async () => (await app.screen()).replaceAll("\n", "").trimEnd();
const clear = async () => {
  await app.type("\u0015");
  await writes("");
};
const offers = () => app.eval(() => [...document.querySelectorAll(".offered:not([inert]) li")].map((one) => one.querySelector("code")!.textContent));

describe("while a command is written", () => {
  it("the line at the prompt is known, also when it takes several rows", async () => {
    await app.type("echo hola");
    await writes("echo hola");
    await clear();
    const long = `echo ${"larga ".repeat(60)}fin`;
    await app.type(long);
    await writes(long);
    await clear();
  });

  it("the arrows with something held choose and move, and write nothing strange", async () => {
    const chosen = async () => app.eval((id) => window.__cf.terms.get(id).xterm.getSelection() as string, await front(app));
    const rung = async () => app.eval((id) => { const w = window as unknown as { __rung: number }; w.__rung = 0; window.__cf.terms.get(id).xterm.onBell(() => w.__rung++); }, await front(app));
    await rung();
    await app.type("echo uno dos");
    await writes("echo uno dos");
    for (const _ of [1, 2, 3]) await key("ArrowLeft", { shiftKey: true });
    await eventually("the last word", async () => (await chosen()) === "dos");
    await key("ArrowRight", { shiftKey: true });
    await eventually("less", async () => (await chosen()) === "os");
    await key("Backspace");
    await eventually("without them", async () => (await flat()).endsWith("% echo uno d"));
    await key("ArrowLeft", { shiftKey: true, altKey: true });
    await eventually("a word", async () => (await chosen()) === "d");
    await key("ArrowUp", { shiftKey: true });
    await eventually("all of it", async () => (await chosen()) === "echo uno d");
    // What is typed takes its place, and the other end is taken away as well.
    await key("Escape");
    expect(await chosen()).toBe("");
    await key("ArrowDown", { altKey: true });
    await writes("echo uno d");
    await key("ArrowUp", { altKey: true });
    await writes("");
    await key("ArrowRight", { shiftKey: true });
    await eventually("the first letter", async () => (await chosen()) === "e");
    await key("Delete");
    await eventually("without it", async () => (await flat()).endsWith("% cho uno d"));
    for (const held of [{ shiftKey: true }, { altKey: true }, { shiftKey: true, altKey: true }]) for (const one of ["ArrowUp", "ArrowDown", "ArrowDown"]) await key(one, held);
    await key("Escape");
    await sleep(300);
    expect(await flat()).toMatch(/% cho uno d$/);
    expect(await app.eval(() => (window as unknown as { __rung: number }).__rung)).toBe(0);
    await clear();
    // Several spaces together are not the end of it.
    await app.type("a     b");
    await key("ArrowUp", { altKey: true });
    await writes("");
    for (const many of [1, 2, 3, 4, 5, 6, 7, 8]) {
      await key("ArrowRight", { shiftKey: true });
      await eventually("one more", async () => (await typed())?.length === Math.min(7, many));
    }
    await key("Escape");
    await clear();
    // The ones somebody has for something of theirs are theirs.
    await run(app, "bindkey -s '^[[1;2A' mia; bindkey -s '^[[1;2D' mia; unset __consoleflow_keys");
    await key("ArrowUp", { shiftKey: true });
    await writes("mia");
    await clear();
    await run(app, "bindkey -r '^[[1;2A'; bindkey -r '^[[1;2D'; unset __consoleflow_keys");
  });

  it("what is chosen with the mouse is deleted at once, wherever the cursor is, and what was printed is not", async () => {
    /** From one text to the end of another, the last time they are on screen. */
    const choose = async (from: string, to = from) =>
      app.eval(({ id, from, to }) => {
        const { xterm } = window.__cf.terms.get(id);
        const { cols, buffer: { active } } = xterm;
        let all = "";
        for (let y = 0; y < active.length; y++) all += active.getLine(y).translateToString(false).padEnd(cols);
        const start = all.lastIndexOf(from);
        xterm.select(start % cols, Math.floor(start / cols), all.lastIndexOf(to) + to.length - start);
      }, { id: await front(app), from, to });
    await run(app, "echo impreso");
    await app.type("echo uno dos tres");
    await writes("echo uno dos tres");
    await choose("dos ");
    await key("Backspace");
    await eventually("without it", async () => (await flat()).endsWith("% echo uno tres"));
    // The cursor is where it was taken from: what is written goes there.
    await app.type("y ");
    await eventually("it there", async () => (await flat()).endsWith("% echo uno y tres"));
    await key("ArrowUp", { altKey: true });
    await writes("");
    await choose("uno y ");
    await key("Delete");
    await eventually("what was after the cursor", async () => (await flat()).endsWith("% echo tres"));
    // What was printed is only read: the key does what it always did.
    await choose("impreso");
    await key("End");
    await clear();
    await app.type("echo ñandú 你好 fin");
    await writes("echo ñandú 你好 fin");
    await choose("impreso");
    expect(await app.eval((id) => window.__cf.terms.get(id).canWipe, await front(app))).toBe(false);
    await choose("ñandú", "你");
    await key("Backspace");
    await eventually("wide letters", async () => (await flat()).endsWith("% echo 好 fin"));
    await clear();
    const long = `echo ${"larga ".repeat(60)}fin`;
    await app.type(long);
    await writes(long);
    await app.eval((id) => window.__cf.terms.get(id).xterm.selectAll(), await front(app));
    expect(await app.eval((id) => window.__cf.terms.get(id).canWipe, await front(app))).toBe(false);
    await choose("echo larga", "fin");
    await key("Backspace");
    await writes("");
  });

  it("a click takes the cursor there, and only on what is being written", async () => {
    await run(app, "echo impreso");
    const id = await front(app);
    await app.type("echo uno dos");
    await writes("echo uno dos");
    await clickAt(app, id, "dos");
    await writes("echo uno ");
    await app.type("y ");
    await eventually("it there", async () => (await flat()).endsWith("% echo uno y dos"));
    await clickAt(app, id, "dos", "after");
    await writes("echo uno y dos");
    await clickAt(app, id, "% echo uno y");
    await writes("");
    await clickAt(app, id, "dos", "after");
    await writes("echo uno y dos");
    // On what was printed, with something held, or when it was told not to.
    await clickAt(app, id, "impreso");
    await clickAt(app, id, "uno", "before", { shiftKey: true });
    await app.eval((id) => window.__cf.terms.get(id).xterm.clearSelection(), id);
    await set(app, "clickMoves", false);
    await clickAt(app, id, "uno");
    await sleep(200);
    expect(await typed()).toBe("echo uno y dos");
    await set(app, "clickMoves", true);
    await clear();
    const long = `echo 你好 ${"larga ".repeat(60)}fin`;
    await app.type(long);
    await writes(long);
    await clickAt(app, id, "echo", "after");
    await writes("echo");
    await clickAt(app, id, "fin", "after");
    await writes(long);
    await clear();
  });

  it("what was run and starts like it is in grey, and → takes it", async () => {
    await run(app, "echo uno dos/tres cuatro");
    await app.type("echo u");
    await shaded("no dos/tres cuatro");
    // It is not in the terminal: whoever reads it sees only what was typed.
    // In a narrow window the row may end in the middle of it.
    expect((await app.screen()).replaceAll("\n", "").slice(-8)).toBe("% echo u");
    await key("ArrowRight", { altKey: true });
    await writes("echo uno");
    await key("ArrowRight", { altKey: true });
    await writes("echo uno dos/");
    await shaded("tres cuatro");
    await key("ArrowRight");
    await writes("echo uno dos/tres cuatro");
    await shaded("");
    await clear();
    // With nothing offered, the arrow is the shell's.
    await app.type("zz");
    await key("ArrowLeft");
    await eventually("the cursor before the last letter", async () => (await typed()) === "z");
    expect(await shade()).toBe("");
    await clear();
  });

  it("goes away with what is run, and the history that was not allowed is not looked at", async () => {
    await app.type("echo un");
    await shaded("o dos/tres cuatro");
    await app.type("o\r");
    await app.shows(/\nuno\n/);
    await shaded("");
    await app.type(" echo u");
    await writes(" echo u");
    expect(await shade()).toBe("");
    await clear();
  });

  it("each part has its colour, and a program that does not exist has none", async () => {
    /** How much there is of each colour, in order: what does not fit in a row is painted in two. */
    const colors = async () =>
      app.eval((id) => {
        const sizes = new Map<string, number>();
        for (const { decoration: { options } } of window.__cf.terms.get(id).paint.decorations as { decoration: { options: { width: number; foregroundColor: string } } }[]) sizes.set(options.foregroundColor, (sizes.get(options.foregroundColor) ?? 0) + options.width);
        return [...sizes.values()];
      }, await front(app));
    await app.type('ls -la "a b"');
    // The shell writes it little by little, and each piece is painted as it comes.
    const painted = (...sizes: number[]) => eventually(`the colours ${sizes}`, async () => (await colors()).join() === sizes.join());
    await painted(2, 3, 5);
    await clear();
    await app.type("noexiste -a");
    await writes("noexiste -a");
    await painted(2);
    await clear();
  });

  it("Tab offers what a program takes, and what there is in the project", async () => {
    await app.type("git che");
    await key("Tab");
    await app.until("the options", () => document.querySelectorAll(".offered li").length > 1);
    expect(await offers()).toEqual(["checkout", "cherry-pick"]);
    await key("ArrowDown");
    await key("Enter");
    await writes("git cherry-pick ");
    await clear();
    await app.type("git switch ma");
    await key("Tab");
    await app.until("the branches", () => document.querySelectorAll(".offered li").length === 3);
    // It follows what is typed.
    await app.type("q");
    await app.until("only one", () => document.querySelectorAll(".offered li").length === 1);
    await key("Tab");
    await writes("git switch maqueta ");
    await clear();
    // With only one there is nothing to choose.
    await app.type("npm run b");
    await key("Tab");
    await writes("npm run build ");
    await clear();
    await app.type("git add ");
    await key("Tab");
    await writes("git add src/a.txt ");
    await clear();
  });

  it("where it does not know what comes, Tab is the shell's", async () => {
    await app.type("ls sr");
    await key("Tab");
    await writes("ls src/");
    await clear();
    await app.type("git ");
    await key("Tab");
    await app.until("the options", () => document.querySelector(".offered") !== null);
    await key("Escape");
    await app.until("no options", () => document.querySelector(".offered:not([inert])") === null);
    await writes("git ");
    await clear();
  });

  it("offers what was meant after a mistake, and runs nothing by itself", async () => {
    expect((await run(app, "gti status --short")).exit).toBe(127);
    await shaded("git status --short  →");
    await app.type("g");
    await shaded("it status --short  →");
    await key("End");
    await writes("git status --short");
    await clear();
    await run(app, "git comit");
    await shaded("git commit  →");
    await run(app, "true");
    await shaded("");
  });

  it("all of it can be turned off", async () => {
    for (const name of ["suggest", "complete", "colorize", "correct"]) await set(app, name, false);
    await app.type("echo u");
    await writes("echo u");
    expect(await shade()).toBe("");
    expect(await app.eval((id) => window.__cf.terms.get(id).paint.decorations.length, await front(app))).toBe(0);
    await clear();
    for (const name of ["suggest", "complete", "colorize", "correct"]) await set(app, name, true);
  });
});

describe("the commands somebody keeps", () => {
  it("one with holes asks for them and is left at the prompt", async () => {
    await perform(app, "command.saved");
    await app.click("Comando nuevo…");
    await app.fill(".command textarea", "echo {{quien}} {{puerto=8080}}");
    await app.fill(".command .field input:not([type=checkbox])", "Saludar");
    await app.click("Guardar");
    await app.until("it is saved", () => document.body.innerText.includes("Se guardó «Saludar»."));
    await perform(app, "command.saved");
    await app.click(/^Saludar/);
    await app.until("its holes", () => document.querySelectorAll(".command:not([inert]) .field input").length === 2);
    await app.fill(".command .field input", "ana");
    await app.click("Dejarlo en la terminal");
    await writes("echo ana 8080");
    expect(await app.screen()).not.toContain("\nana 8080");
    await clear();
  });
});

describe("several terminals at once", () => {
  it("what is typed in one goes to the other, until it is told to stop", async () => {
    const first = await front(app);
    const second = await split(app);
    await perform(app, "pane.together");
    await app.until("both say it", () => document.querySelectorAll(".pane.shared .together").length === 2);
    await app.type("echo a-$((20+3))\r", second);
    await app.shows("a-23", first);
    await app.shows("a-23", second);
    // What a terminal answers to its program is its own.
    await app.type("\u001b[1;1R", second);
    await app.click("Dejar", { within: ".pane.focused" });
    await app.until("none", () => document.querySelector(".pane.shared") === null);
    await app.type("\u0015echo b-$((20+4))\r", second);
    await app.shows("b-24", second);
    expect(await app.screen(first)).not.toContain("b-24");
    expect(await app.screen(first)).not.toContain("1;1R");
    await closePane(app);
  });
});

describe("a long output", () => {
  it("keeps its command in sight while somebody goes through it", async () => {
    await run(app, "seq 1 400");
    await app.eval((id) => window.__cf.terms.get(id).xterm.scrollLines(-120), await front(app));
    await app.until("its command", () => document.querySelector(".above:not([inert]) code")?.textContent === "seq 1 400");
    await app.click(/seq 1 400/, { within: ".above" });
    await app.until("its beginning", () => document.querySelector(".above:not([inert])") === null);
    await app.eval((id) => window.__cf.terms.get(id).xterm.scrollToBottom(), await front(app));
  });

  it("is filtered by lines, and a line is shown in its place", async () => {
    await run(app, "seq 1 400");
    await perform(app, "block.filter");
    await app.fill(".filtered input[type=search]", "39");
    const lines = () => app.eval(() => [...document.querySelectorAll(".filtered .line")].map((one) => one.textContent));
    await eventually("the ones that have it", async () => (await lines()).length === 14);
    await app.click("Expresión regular");
    await app.fill(".filtered input[type=search]", "^39$");
    await eventually("only one", async () => (await lines()).join() === "3939");
    await app.fill(".filtered input[type=search]", "(");
    await app.until("why not", () => document.querySelector(".filtered .empty")?.textContent?.includes("no está bien escrita"));
    await app.fill(".filtered input[type=search]", "^39$");
    await app.click(/^39/, { within: ".filtered .lines" });
    await app.until("the terminal", () => document.querySelector(".filtered:not([inert])") === null);
    const seen = await app.eval((id) => {
      const { active } = window.__cf.terms.get(id).xterm.buffer;
      return Array.from({ length: 30 }, (_, at) => active.getLine(active.viewportY + at)?.translateToString(true));
    }, await front(app));
    expect(seen).toContain("39");
  });
});

describe("something comes out of each letter", () => {
  /** How much is drawn over it, and in how many colours. */
  const over = (id: string) =>
    app.eval((id) => {
      const canvas = window.__cf.terms.get(id).host.querySelector("canvas.typed-over") as HTMLCanvasElement | null;
      if (!canvas) return 0;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      let seen = 0;
      for (let at = 3; at < data.length; at += 4) if (data[at] > 8) seen++;
      return seen;
    }, id);
  /** The most there was in a while. */
  const most = async (id: string, ms = 350) => {
    let top = 0;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) top = Math.max(top, await over(id));
    return top;
  };
  it("only when it was asked for, only where it is seen, and nothing is left", async () => {
    const id = await newTab(app);
    await app.shows(/%/, id);
    await set(app, "motion", "full");
    await app.type("a", id);
    expect(await most(id, 200)).toBe(0);
    for (const effect of ["fire", "sparks", "stars", "confetti", "lightning", "fireworks", "matrix"]) {
      await set(app, "typeEffect", effect);
      await app.type("b", id);
      expect(await most(id), effect).toBeGreaterThan(0);
      if (process.env.SHOTS) {
        for (const letter of "cho hola") (await app.type(letter, id), await sleep(70));
        await app.snapshot(join(process.env.SHOTS, `letra-${effect}.png`));
      }
      await eventually("nothing left", async () => app.eval((id) => window.__cf.terms.get(id).host.querySelector(".typed-over") === null, id));
    }
    await app.type("\u0003", id);
    // A password is not drawn, and it is not said how many letters it has.
    await set(app, "typeEffect", "fire");
    await app.type("read -s clave\r", id);
    await sleep(700);
    await app.type("x", id);
    expect(await most(id)).toBe(0);
    await app.type("\u0003", id);
    await sleep(700);
    await set(app, "motion", "less");
    await app.type("z", id);
    expect(await most(id)).toBe(0);
    await app.type("\u0003", id);
  });
  it("at the cursor an agent draws, wherever the real one is", async () => {
    await set(app, "motion", "full");
    const id = await newTab(app);
    await app.shows(/%/, id);
    await app.eval((id) => { Object.defineProperty(window.__cf.terms.get(id), "agent", { value: "claude", configurable: true }); }, id);
    // Its line above, with a cursor of its own, and the real one at the bottom.
    await app.type(`node -e "process.stdin.setRawMode(true);let s='';process.stdin.on('data',d=>{if(d[0]===3)process.exit();s+=d;process.stdout.write('\\x1b[2J\\x1b[3;1H> '+s+'\\x1b[7m \\x1b[0m\\x1b[12;1Hpie')});console.log('listo')"\r`, id);
    await app.shows(/^listo/m, id);
    await sleep(700);
    await app.type("q", id);
    expect(await most(id)).toBeGreaterThan(0);
    await app.type("\u0003", id);
    await set(app, "typeEffect", "none");
  });
  it("is chosen in the settings, where it is seen", async () => {
    await app.eval(() => window.__cf.workspace.setState({ dialog: { type: "settings", section: "effects" } }));
    expect(await app.eval(() => document.querySelector(".typing-sample"))).toBeNull();
    await set(app, "typeEffect", "fire");
    await app.until("it, drawn", () => document.querySelector(".typing-sample canvas") !== null);
    if (process.env.SHOTS) {
      await app.eval(() => document.querySelector(".typing-sample")!.scrollIntoView({ block: "center" }));
      await sleep(1600);
      await app.snapshot(join(process.env.SHOTS, "letra-ajustes.png"));
      for (const effect of ["lightning", "fireworks", "matrix"]) {
        await set(app, "typeEffect", effect);
        for (const theme of ["light", "dark"]) {
          await set(app, "theme", theme);
          await sleep(1100);
          for (let i = 0; i < 2; i++) (await app.snapshot(join(process.env.SHOTS, `muestra-${effect}-${theme}-${i}.png`)), await sleep(60));
        }
      }
    }
    await set(app, "typeEffect", "none");
    await app.until("none", () => document.querySelector(".typing-sample") === null);
    await app.press("Escape");
    await set(app, "motion", "system");
  });
});
