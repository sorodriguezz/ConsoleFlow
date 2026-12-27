// Gathers what `pnpm tauri build` left for one target, with names that say version, system and
// architecture, after reading the architecture out of the executable itself.
//   node scripts/artifacts.mjs aarch64-apple-darwin
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2];
const TARGETS = {
  "aarch64-apple-darwin": ["macos", "arm64"],
  "x86_64-apple-darwin": ["macos", "x64"],
  "aarch64-pc-windows-msvc": ["windows", "arm64"],
  "x86_64-pc-windows-msvc": ["windows", "x64"],
  "aarch64-unknown-linux-gnu": ["linux", "arm64"],
  "x86_64-unknown-linux-gnu": ["linux", "x64"],
};
if (!TARGETS[target]) {
  console.error(`Uso: node scripts/artifacts.mjs <${Object.keys(TARGETS).join(" | ")}>`);
  process.exit(2);
}
const [os, arch] = TARGETS[target];
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// `--target` puts the build in a folder of its own; a plain build does not.
const release = [join(root, "src-tauri/target", target, "release"), join(root, "src-tauri/target/release")].find((dir) => existsSync(join(dir, "bundle")));
if (!release) throw new Error("No hay ningún paquete: ejecuta antes `pnpm tauri build`");

/** The architecture an executable declares in its header, whatever system this runs on. */
function architecture(file) {
  const head = readFileSync(file).subarray(0, 4096);
  if (head.readUInt32LE(0) === 0xfeedfacf) return { 0x0100000c: "arm64", 0x01000007: "x64" }[head.readUInt32LE(4)] ?? "otra (Mach-O)";
  if (head.toString("latin1", 0, 2) === "MZ") return { 0xaa64: "arm64", 0x8664: "x64", 0x14c: "x86" }[head.readUInt16LE(head.readUInt32LE(0x3c) + 4)] ?? "otra (PE)";
  if (head.readUInt32BE(0) === 0x7f454c46) return { 183: "arm64", 62: "x64" }[head.readUInt16LE(18)] ?? "otra (ELF)";
  return "desconocida";
}

const bundle = join(release, "bundle");
const executable = os === "macos" ? join(bundle, "macos/ConsoleFlow.app/Contents/MacOS/consoleflow") : join(release, os === "windows" ? "consoleflow.exe" : "consoleflow");
const found = architecture(executable);
if (found !== arch) throw new Error(`El ejecutable es ${found}, no ${arch}: ${executable}`);
console.log(`ejecutable: ${found}`);

const out = join(root, "artifacts", `${os}-${arch}`);
mkdirSync(out, { recursive: true });
const name = `ConsoleFlow_${version}_${os}_${arch}`;
const made = [];
const keep = (from, to) => {
  copyFileSync(from, join(out, to));
  made.push(to);
};
const take = (folder, extension) => {
  const dir = join(bundle, folder);
  const file = existsSync(dir) && readdirSync(dir).find((one) => one.endsWith(extension) && one.includes(version));
  if (!file) throw new Error(`Falta el paquete ${extension} en ${dir}`);
  const to = `${name}${folder === "nsis" ? "-setup" : ""}${extension}`;
  keep(join(dir, file), to);
  // What an installed one updates itself with is signed, when that was asked for (`tauri.release.json`).
  if (existsSync(join(dir, `${file}.sig`))) copyFileSync(join(dir, `${file}.sig`), join(out, `${to}.sig`));
  if (folder === "nsis") console.log(`instalador NSIS: ${architecture(join(out, to))} (el instalador siempre es x86; lo que instala es ${arch})`);
};
if (os === "macos") {
  take("dmg", ".dmg");
  const signed = join(bundle, "macos/ConsoleFlow.app.tar.gz");
  if (existsSync(`${signed}.sig`)) {
    keep(signed, `${name}.app.tar.gz`);
    copyFileSync(`${signed}.sig`, join(out, `${name}.app.tar.gz.sig`));
  } else {
    execFileSync("tar", ["-czf", join(out, `${name}.app.tar.gz`), "-C", join(bundle, "macos"), "ConsoleFlow.app"]);
    made.push(`${name}.app.tar.gz`);
  }
}
if (os === "windows") take("nsis", ".exe");
if (os === "linux") {
  take("deb", ".deb");
  take("appimage", ".AppImage");
}
const sums = made.map((file) => `${createHash("sha256").update(readFileSync(join(out, file))).digest("hex")}  ${file}`);
writeFileSync(join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
for (const [i, file] of made.entries()) console.log(`${(statSync(join(out, file)).size / 1048576).toFixed(1)} MiB  ${sums[i]}`);
