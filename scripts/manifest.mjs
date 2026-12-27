// `latest.json`, what an installed ConsoleFlow reads when it is asked to update: for each system, its package and the
// signature over it.
//   node scripts/manifest.mjs v0.1.4 owner/repository <folder with the packages and their .sig>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SYSTEMS = {
  "macos_arm64.app.tar.gz": ["darwin-aarch64", "app"],
  "macos_x64.app.tar.gz": ["darwin-x86_64", "app"],
  "windows_arm64-setup.exe": ["windows-aarch64", "nsis"],
  "windows_x64-setup.exe": ["windows-x86_64", "nsis"],
};

/** `signature` says the one of a package by its name, or nothing. */
export function manifest(tag, repository, signature, date = new Date()) {
  const version = tag.replace(/^v/, "");
  const platforms = {};
  for (const [end, [target, kind]] of Object.entries(SYSTEMS)) {
    const name = `ConsoleFlow_${version}_${end}`;
    const signed = signature(name)?.trim();
    if (!signed) throw new Error(`Falta la firma de ${name}`);
    const entry = { signature: signed, url: `https://github.com/${repository}/releases/download/${tag}/${name}` };
    // With how it was installed, and for who does not know.
    platforms[`${target}-${kind}`] = platforms[target] = entry;
  }
  return { version, pub_date: date.toISOString(), platforms };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tag, repository, folder] = process.argv.slice(2);
  const there = readdirSync(folder);
  const made = manifest(tag, repository, (name) => (there.includes(name) && there.includes(`${name}.sig`) ? readFileSync(join(folder, `${name}.sig`), "utf8") : undefined));
  writeFileSync(join(folder, "latest.json"), `${JSON.stringify(made, null, 2)}\n`);
}
