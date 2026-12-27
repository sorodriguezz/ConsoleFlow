import { describe, expect, test } from "vitest";
import { correct, distance, nearest } from "./fix";
import { read, writing } from "./line";
import { askedBy, sift } from "./specs";

const painted = (line: string) => read(line).spans.map(({ from, to, kind }) => `${kind}:${line.slice(from, to)}`);
describe("a command line", () => {
  test("each part is what it is", () => {
    expect(painted("git commit -m 'a b' && ls # x")).toEqual(["command:git", "option:-m", "string:'a b'", "operator:&&", "command:ls", "comment:# x"]);
    expect(painted('A=1 sudo -E make "x$HOME" > f')).toEqual(["variable:A", "command:sudo", "option:-E", "command:make", 'string:"x', "variable:$HOME", 'string:"', "operator:>"]);
    expect(painted("for i in $(ls); do echo $i; done")).toContain("command:ls");
    expect(painted("for i in $(ls); do echo $i; done")).toContain("command:echo");
    expect(painted("echo a#b {a,b}")).toEqual(["command:echo"]);
    // What is not finished is read all the same.
    for (const line of ['echo "a', "echo 'a", "a \\", "echo $", "echo ${a", "$(", ">", "((", "a |", "  ", ""]) expect(() => read(line)).not.toThrow();
  });
  test("the word being written, and the command it belongs to", () => {
    const at = (line: string) => writing(line) && [writing(line)!.before.join(" "), writing(line)!.now.text];
    expect(at("git ch")).toEqual(["git", "ch"]);
    expect(at("git checkout ")).toEqual(["git checkout", ""]);
    expect(at("ls && sudo git -C x log --on")).toEqual(["git -C x log", "--on"]);
    expect(at("gi")).toEqual(["", "gi"]);
    expect(at("cat > ")).toBeNull();
    expect(at("ls # git ")).toBeNull();
    expect(writing("git commit -m 'fix ")?.plain).toBe(false);
  });
});

describe("what comes next", () => {
  const names = (line: string) => askedBy(line)?.offered.map((one) => one.name) ?? [];
  test("by where the line is", () => {
    expect(names("git ")).toContain("checkout");
    expect(names("git stash ")).toContain("pop");
    expect(names("git commit --am")).toContain("--amend");
    expect(names("docker compose up -")).toContain("--build");
    expect(askedBy("git checkout ma")).toMatchObject({ from: 13, typed: "ma", sources: ["branches", "changed", "tags"] });
    expect(askedBy("npm run ")?.sources).toEqual(["scripts"]);
    expect(askedBy("pnpm ")?.sources).toEqual(["scripts"]);
  });
  test("nothing where nobody knows: that key is the shell's", () => {
    for (const line of ["ls ", "git", "git commit -m ", "git commit -m 'a", "git foo ", "git checkout -- ", "", "cat | "]) expect(askedBy(line), line).toBeNull();
  });
  test("what starts like it goes first", () => {
    const all = ["recommit", "commit", "Comma", "x"].map((name) => ({ name, about: "" }));
    expect(sift(all, "comm").map((one) => one.name)).toEqual(["commit", "Comma", "recommit"]);
    expect(sift([...all, ...all], "")).toHaveLength(4);
  });
});

describe("what was meant", () => {
  const known = { programs: ["git", "gtr", "gtime", "ls", "docker", "node", "code"], used: new Set<string>(), scripts: ["build", "test:unit"] };
  const fix = (command: string, exit: number, output = "") => correct(command, exit, output, known);
  test("a name with its letters changed", () => {
    expect(distance("gti", "git")).toBe(1);
    expect(nearest("dokcer", known.programs)).toBe("docker");
    expect(fix("gti status", 127, "zsh: command not found: gti")).toBe("git status");
    expect(fix("ls | gti log", 127, "zsh: command not found: gti")).toBe("ls | git log");
    expect(fix("sudo dokcer ps", 127)).toBeNull();
    expect(fix("qwerty", 127)).toBeNull();
    expect(fix("gti status", 0)).toBeNull();
    expect(fix("gti status", 1, "gti : The term 'gti' is not recognized as a name of a cmdlet")).toBe("git status");
  });
  test("what the program itself says", () => {
    expect(fix("git comit -m 'a'", 1, "git: 'comit' is not a git command. See 'git --help'.\n\nThe most similar command is\n\tcommit")).toBe("git commit -m 'a'");
    expect(fix("git push", 128, "fatal: The current branch x has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin x\n\n")).toBe("git push --set-upstream origin x");
    expect(fix("cargo biuld", 101, "error: no such command: `biuld`\n\nhelp: a command with a similar name exists: `build`")).toBe("cargo build");
    expect(fix("npm run biuld", 1, 'npm error Missing script: "biuld"')).toBe("npm run build");
    expect(fix("docker sp", 1, "docker: 'sp' is not a docker command.")).toBe("docker ps");
    expect(fix("./a.sh x", 126, "zsh: permission denied: ./a.sh")).toBe("chmod +x ./a.sh && ./a.sh x");
  });
});
