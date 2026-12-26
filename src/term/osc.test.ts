import { expect, test } from "vitest";
import { readCommand, readCwd, readNotification } from "./osc";

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const line = (text: string) => `E;${base64(new TextEncoder().encode(text))}`;

test("the folder, with whatever is in its name", () => {
  expect(readCwd("file://mac/Users/ana/Mis%20cosas/%F0%9F%8C%B1", false)).toBe("/Users/ana/Mis cosas/🌱");
  expect(readCwd("file:///C:/Users/ana", true)).toBe("C:\\Users\\ana");
  for (const wrong of ["/tmp", "http://x/tmp", "file:///tmp/%0Arm", "file:///%E0%A4%A"]) expect(readCwd(wrong, false), wrong).toBeNull();
});
test("the command arrives whole", () => {
  const command = "echo \"a;b\" '\u001b]133;D\u0007'\n# ñ 🌱";
  expect(readCommand(line(command))).toBe(command);
  for (const wrong of ["P;Cwd=/", "E;***", `E;${base64(Uint8Array.of(0xff, 0xfe))}`]) expect(readCommand(wrong)).toBeNull();
});
test("a program's notice is text, short and without tricks", () => {
  expect(readNotification(9, "Listo\u001b[31m\n ya")).toBe("Listo [31m ya");
  expect(readNotification(9, "4;1;50")).toBeNull();
  expect(readNotification(777, "notify;Build;ok; 3 s")).toBe("Build: ok; 3 s");
  expect(readNotification(777, "other;x")).toBeNull();
  expect(readNotification(9, "x".repeat(999))).toHaveLength(160);
});
