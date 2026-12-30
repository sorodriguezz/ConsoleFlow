import { execFileSync } from "node:child_process";
import { expect, test as every } from "vitest";
import { NEW, sshArgs } from "../src/lib/remote";

/** What goes into a session of a server, read by a real shell: a Windows may have none. */
const test = every.skipIf(process.platform === "win32");
test("into a session of the server, with a command that any shell reads the same", () => {
  const args = sshArgs({ ...NEW, host: "web", command: `echo 'a\\b'` }, "cf-1a2b");
  expect(args.slice(0, -1)).toEqual(["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3", "-t", "--", "web"]);
  const line = args.at(-1) as string;
  // What the script gets is what was written, by way of a real shell.
  const got = execFileSync("sh", ["-c", `${line.replace(/^exec sh -c '[^']*'/, "printf '%s|'")}`], { encoding: "utf8" });
  expect(got).toBe("sh|cf-1a2b|echo 'a\\b'|");
  const script = /^exec sh -c '([^']*)'/.exec(line)?.[1] ?? "";
  execFileSync("sh", ["-n", "-c", script]);
  expect(script).not.toMatch(/\n/);
});
test("without tmux on the server, it says so and goes on as always", () => {
  const line = sshArgs({ ...NEW, host: "web", command: "echo hola" }, "cf-1a2b").at(-1) as string;
  const nowhere = line.replaceAll("command -v tmux", "command -v no-hay-tmux");
  expect(execFileSync("sh", ["-c", nowhere], { encoding: "utf8", env: { ...process.env, SHELL: "/bin/sh" } })).toBe("\u001b]7373;consoleflow;missing\u0007hola\n");
});
