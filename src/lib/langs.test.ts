import { expect, it } from "vitest";
import { editsOf, langOf, pathOf, uriOf } from "./langs";

it("each file has who knows it, by its ending", () => {
  expect(langOf("src/a.TSX")).toEqual({ id: "typescript", language: "typescriptreact" });
  expect(langOf("tsconfig.build.json")).toEqual({ id: "json", language: "jsonc" });
  expect(langOf("package.json")).toEqual({ id: "json", language: "json" });
  expect(langOf("Makefile")).toBeNull();
  expect(langOf("a.d/ts")).toBeNull();
});

it("a path is an address and comes back the same", () => {
  for (const path of ["/Users/ana/mi proyecto/ñ #1 100%.ts", "C:\\Users\\ana\\a b.ts"]) expect(pathOf(uriOf(path))).toBe(path);
  expect(uriOf("/a b/c.ts")).toBe("file:///a%20b/c.ts");
  // As others write it.
  expect(pathOf("file:///c%3A/x/a.ts")).toBe("C:\\x\\a.ts");
  expect(pathOf("untitled:1")).toBeNull();
  expect(pathOf("file:///%zz")).toBeNull();
});

it("what is changed in each file is told in two ways", () => {
  const edit = (newText: string) => ({ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText });
  expect([...editsOf({ changes: { a: [edit("1")], b: [] } })]).toEqual([["a", [edit("1")]]]);
  expect([...editsOf({ changes: { a: [edit("1")] }, documentChanges: [{ textDocument: { uri: "b" }, edits: [edit("2")] }, { kind: "create", uri: "c" }, { textDocument: { uri: "b" }, edits: [edit("3")] }] })]).toEqual([["b", [edit("2"), edit("3")]]]);
  expect(editsOf(null).size).toBe(0);
});
