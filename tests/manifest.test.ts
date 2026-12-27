import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
// @ts-expect-error a script, without types
import { manifest } from "../scripts/manifest.mjs";

test("an installed app finds the package of its own system, signed", () => {
  const { version, platforms } = manifest("v0.2.0", "alguien/algo", (name: string) => `firma de ${name}\n`);
  expect(version).toBe("0.2.0");
  expect(Object.keys(platforms).filter((one) => !/-(app|nsis)$/.test(one)).sort()).toEqual(["darwin-aarch64", "darwin-x86_64", "windows-aarch64", "windows-x86_64"]);
  const mac = { signature: "firma de ConsoleFlow_0.2.0_macos_arm64.app.tar.gz", url: "https://github.com/alguien/algo/releases/download/v0.2.0/ConsoleFlow_0.2.0_macos_arm64.app.tar.gz" };
  expect([platforms["darwin-aarch64"], platforms["darwin-aarch64-app"]]).toEqual([mac, mac]);
  expect(platforms["windows-x86_64-nsis"].url).toMatch(/\/ConsoleFlow_0\.2\.0_windows_x64-setup\.exe$/);
});

test("without one of the signatures nothing is published", () => {
  expect(() => manifest("v0.2.0", "alguien/algo", (name: string) => (name.includes("windows_arm64") ? undefined : "firma"))).toThrow("windows_arm64");
});

test("the app looks for it where it is published", () => {
  const { plugins } = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  expect(plugins.updater.endpoints).toEqual(["https://github.com/sorodriguezz/ConsoleFlow/releases/latest/download/latest.json"]);
  expect(plugins.updater.requireSignedVersion).toBe(true);
});
