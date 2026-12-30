import { describe, expect, test } from "vitest";
import { addressOf, farName, farRoot, NEW, readAddress, readFar, readArgs, readSsh, scpArgs, sshArgs, wrongWith } from "./remote";

const alive = ["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3"];

describe("an address", () => {
  test.each([
    ["web", { user: "", host: "web", port: "" }],
    ["ana@10.0.0.4:2222", { user: "ana", host: "10.0.0.4", port: "2222" }],
    ["ssh://ana@web.example.com:22/", { user: "ana", host: "web.example.com", port: "22" }],
    ["ana@corp.example.com@web", { user: "ana@corp.example.com", host: "web", port: "" }],
    ["CORP\\ana@web", { user: "CORP\\ana", host: "web", port: "" }],
    ["ana@[fe80::1%en0]:2222", { user: "ana", host: "fe80::1%en0", port: "2222" }],
    ["::1", { user: "", host: "::1", port: "" }],
  ])("%s", (text, parts) => expect(readAddress(text)).toEqual(parts));
  test.each(["", "@web", "ana@", "-oProxyCommand=x", "ana@-web", "-x@web", "we b", "web:0", "web:99999", "web;ls", "$(x)@web"])("«%s» is none", (text) => expect(readAddress(text)).toBeNull());
  test("is written as it is read", () => {
    for (const text of ["web", "ana@web:2222", "ana@[::1]:2222"]) expect(addressOf(readAddress(text)!)).toBe(text);
    expect(addressOf({ user: "", host: "web", port: "22" })).toBe("web");
  });
});

describe("a folder of a server", () => {
  test("says which server, by where one goes in and through whom", () => {
    expect(farName({ user: "ana", host: "web", port: "2222", jump: "" })).toBe("ana@web:2222");
    expect(farName({ user: "", host: "web", port: "", jump: "eva@puente, otro" })).toBe("web~eva@puente,otro");
  });
  test("is written as it is read, and one of this computer is none", () => {
    expect(readFar(farRoot("ana@web:2222", "/srv/mi tienda"))).toEqual({ name: "ana@web:2222", dir: "/srv/mi tienda" });
    expect(readFar(farRoot("web", "/"))).toEqual({ name: "web", dir: "/" });
    for (const path of ["/srv/tienda", "C:\\tienda", ""]) expect(readFar(path)).toBeNull();
  });
});

describe("what ssh is started with", () => {
  test("only what was said, and the server after everything", () => {
    expect(sshArgs({ ...NEW, host: "web" })).toEqual([...alive, "--", "web"]);
    expect(sshArgs({ ...NEW, host: "web", keepAlive: false })).toEqual(["--", "web"]);
    const all = { ...NEW, host: "web", user: "ana", port: "2222", key: "~/mis claves/web", jump: "eva@puente:22, otro", tunnels: "8080:localhost:80\n R 9000:[::1]:3000\nd 1080", command: "tmux new -A", forwardAgent: true };
    expect(sshArgs(all)).toEqual(["-p", "2222", "-l", "ana", "-i", "~/mis claves/web", "-o", "IdentitiesOnly=yes", "-J", "eva@puente:22,otro", "-L", "8080:localhost:80", "-R", "9000:[::1]:3000", "-D", "1080", ...alive, "-A", "-t", "--", "web", "tmux new -A"]);
  });
  test("goes back to the same connection", () => {
    const all = { ...NEW, host: "web", user: "ana", port: "2222", key: "~/mis claves/web", tunnels: "8080:localhost:80\nD 1080", command: 'echo "a b"', forwardAgent: true };
    expect(readArgs(sshArgs(all))).toEqual(all);
    expect(readArgs(sshArgs({ ...NEW, host: "web", keepAlive: false }))).toEqual({ ...NEW, host: "web", keepAlive: false });
  });
  test("a command with tmux of its own is not put inside another", () => {
    expect(wrongWith({ ...NEW, host: "web", persist: true, command: "tmux attach" })).not.toBeNull();
    expect(wrongWith({ ...NEW, host: "web", persist: true, command: "node tmux.js" })).toBeNull();
  });
  test.each([
    { host: "" }, { host: "-oProxyCommand=x" }, { host: "a b" }, { user: "-x" }, { user: "a;b" }, { port: "0" }, { port: "2 2" }, { key: "-x" }, { jump: "-x" }, { jump: "a,,b" },
    { tunnels: "8080" }, { tunnels: "8080:web" }, { tunnels: "99999:web:80" }, { tunnels: "D web" }, { command: "-x" }, { command: "a\nb" },
  ])("%j is not used", (wrong) => {
    const remote = { ...NEW, host: "web", ...wrong };
    expect(wrongWith(remote)).not.toBeNull();
    expect(() => sshArgs(remote)).toThrow();
  });
});

test("a whole command is understood, or nothing of it", () => {
  expect(readSsh('ssh -p 2222 -i "~/a b" -L8080:localhost:80 -tt ana@web uptime -p')).toEqual({ ...NEW, user: "ana", host: "web", port: "2222", key: "~/a b", tunnels: "8080:localhost:80", command: "uptime -p" });
  expect(readSsh("ssh web -l ana")).toEqual({ ...NEW, user: "ana", host: "web" });
  for (const text of ["ssh", "ssh -p", "ssh -o ProxyCommand=x web", "ssh -Z web", "dos palabras", ""]) expect(readSsh(text), text).toBeNull();
});

test("files go to a folder and come from a path, with the same options", () => {
  const remote = { ...NEW, host: "web", user: "ana", port: "2222", key: "~/k", keepAlive: false };
  const start = ["-r", "-P", "2222", "-o", "User=ana", "-i", "~/k", "-o", "IdentitiesOnly=yes", "--"];
  expect(scpArgs(remote, { up: ["/a b", "/c"], to: "/srv/datos" })).toEqual([...start, "/a b", "/c", "web:/srv/datos/"]);
  expect(scpArgs(remote, { up: ["/c"], to: " " })).toEqual([...start, "/c", "web:"]);
  expect(scpArgs(remote, { down: "logs/hoy.txt", to: "/tmp" })).toEqual([...start, "web:logs/hoy.txt", "/tmp"]);
  expect(scpArgs({ ...NEW, host: "::1", keepAlive: false }, { up: ["/c"], to: "/" })).toEqual(["-r", "--", "/c", "[::1]:/"]);
});
