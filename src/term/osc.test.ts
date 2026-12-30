import { expect, test } from "vitest";
import { readClipboard, readCommand, readCwd, readNotification, readPieces, readProgress, readSession } from "./osc";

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

test("what a program leaves in the clipboard, and never what it asks for", () => {
  const said = base64(new TextEncoder().encode("año 🌱"));
  expect(readClipboard(`c;${said}`)).toBe("año 🌱");
  expect(readClipboard(`;${said}`)).toBe("año 🌱");
  for (const wrong of ["c;?", "c;", said, "c;%%%", `c;${base64(new Uint8Array([0xff, 0xfe]))}`]) expect(readClipboard(wrong), wrong).toBeNull();
});
test("how far a program is", () => {
  expect(["4;1;40", "4;1;400", "4;2;80", "4;3", "4;4;10", "4;0", "4;0;"].map(readProgress)).toEqual([
    { state: "going", value: 40 }, { state: "going", value: 100 }, { state: "failed", value: 80 }, { state: "going", value: null }, { state: "paused", value: 10 }, null, null,
  ]);
  for (const other of ["9;/tmp", "4;9", "hola"]) expect(readProgress(other)).toBeUndefined();
});
test("what a server says of its session, and nothing else", () => {
  expect(["kept", "missing", "left", "waiting=3"].map((one) => readSession(`consoleflow;${one}`))).toEqual(["kept", "missing", "left", 3]);
  for (const other of ["kept", "otro;kept", "consoleflow;", "consoleflow;waiting=", "consoleflow;waiting=99999", "consoleflow;kept;x"]) expect(readSession(other)).toBeNull();
});
test("a notification of kitty, whole or in pieces", () => {
  const pieces = new Map<string, string>();
  expect(readPieces(pieces, ";Listo")).toBe("Listo");
  expect(readPieces(pieces, "i=1:d=0:p=title;Pruebas")).toBeNull();
  expect(readPieces(pieces, "i=1:p=body;todo bien")).toBe("Pruebas: todo bien");
  expect(readPieces(pieces, "i=1:p=close;")).toBeNull();
  expect(pieces.size).toBe(0);
});
