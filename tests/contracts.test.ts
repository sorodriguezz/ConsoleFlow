import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const handler = /generate_handler!\[([\s\S]*?)\]/.exec(read("../src-tauri/src/lib.rs"))![1];
const commands = handler.split(",").map((path) => path.trim().split("::").pop()!).filter(Boolean).sort();

test("the window may call every command there is, and no other", () => {
  const allowed = (JSON.parse(read("../src-tauri/capabilities/main.json")).permissions as string[]).filter((one) => !one.startsWith("core:"));
  expect(allowed.map((one) => one.replace(/^allow-/, "").replaceAll("-", "_")).sort()).toEqual(commands);
});

test("the page knows every command, and calls none that is not there", () => {
  const called = [...new Set([...read("../src/lib/ipc.ts").matchAll(/invoke(?:<[^(]*>)?\(\s*"(\w+)"/g)].map((one) => one[1]))].sort();
  expect(called).toEqual(commands);
});

test("the app says of itself the version that is published", () => {
  const { version } = JSON.parse(read("../package.json"));
  expect(/^version = "(.+)"$/m.exec(read("../src-tauri/Cargo.toml"))![1]).toBe(version);
  expect(new RegExp(`name = "consoleflow"\\nversion = "${version}"`).test(read("../src-tauri/Cargo.lock"))).toBe(true);
});
