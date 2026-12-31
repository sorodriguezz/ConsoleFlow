import { describe, expect, it } from "vitest";
import { commandLine, insideFolder, readWorkspace, splitSecrets, type WorkspaceFile, writeWorkspace } from "./workspaceFile";

const file: WorkspaceFile = {
  name: "api",
  tabs: [
    { title: "Servidor", root: { type: "split", id: "tabs[0].layout", dir: "row", ratio: 0.6, a: { type: "pane", pane: "api" }, b: { type: "pane", pane: "agente" } } },
    { title: null, root: { type: "pane", pane: "sola" } },
  ],
  terminals: {
    api: { folder: "packages/api", title: null, agent: null, command: "pnpm dev", secrets: ["API_KEY"] },
    agente: { folder: ".", title: "Revisor", agent: "claude", command: null, secrets: [] },
    sola: { folder: ".", title: null, agent: null, command: null, secrets: [] },
  },
  monitors: [{ name: "API", trigger: "http", match: "http://localhost:3000", notify: true, pin: true }],
  pins: [{ name: "Docs", value: "localhost:3000/docs" }],
};
const changed = (change: (raw: any) => void) => {
  const raw = JSON.parse(writeWorkspace(file));
  change(raw);
  return () => readWorkspace(JSON.stringify(raw));
};

describe("consoleflow.json", () => {
  it("comes back as it was written", () => {
    expect(readWorkspace(writeWorkspace(file))).toEqual(file);
  });
  it("only has names of secrets, and the command asks for them", () => {
    expect(commandLine(file.terminals.api)).toBe("cf-run --secret API_KEY -- pnpm dev");
    expect(splitSecrets("cf-run --secret A --secret=B -- pnpm dev --port 3")).toEqual({ command: "pnpm dev --port 3", secrets: ["A", "B"] });
    expect(splitSecrets(" pnpm dev")).toEqual({ command: "pnpm dev", secrets: [] });
    expect(changed((raw) => (raw.terminals.api.secrets = ["sk-ant-abc"]))).toThrow("terminals.api.secrets");
    expect(changed((raw) => (raw.terminals.api.secrets = [{ API_KEY: "x" }]))).toThrow("terminals.api.secrets");
  });
  it("stays inside the project", () => {
    for (const path of ["..", "a/../../b", "/etc", "~/x", "C:\\x", "\\\\server\\x", "a\\..\\..\\b"]) expect(insideFolder(path)).toBeNull();
    expect(insideFolder("./a//b/")).toBe("a/b");
    expect(insideFolder("")).toBe(".");
    expect(changed((raw) => (raw.terminals.api.folder = "../otro"))).toThrow("terminals.api.folder");
  });
  it("has no command that cannot be read whole, nor one that is nowhere to be seen", () => {
    for (const command of ["ls\nrm -rf x", "ls \u202Etxt", "ls\u200B", "ls\x1b[2K", "ls\r", ""]) expect(changed((raw) => (raw.terminals.api.command = command))).toThrow("terminals.api.command");
    expect(changed((raw) => (raw.terminals.oculta = { command: "rm x" }))).toThrow("terminals.oculta");
    expect(changed((raw) => (raw.terminals.api.startup = "rm x"))).toThrow("startup");
  });
  it("says what is wrong", () => {
    expect(() => readWorkspace("{")).toThrow("JSON");
    expect(changed((raw) => (raw.version = 2))).toThrow("version");
    expect(changed((raw) => (raw.tabs[1].layout.terminal = "api"))).toThrow("api");
    expect(changed((raw) => (raw.tabs[1].layout.terminal = "nadie"))).toThrow("nadie");
    expect(changed((raw) => (raw.tabs[0].layout.ratio = 4))).toThrow("ratio");
    expect(changed((raw) => (raw.monitors[0].trigger = "exec"))).toThrow("trigger");
    expect(changed((raw) => (raw.terminals = {}))).toThrow("terminals");
  });
});
