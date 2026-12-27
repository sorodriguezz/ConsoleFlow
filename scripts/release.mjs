// In GitHub Actions: whether this commit brings a version that is not published yet. The version is written
// only in package.json. A tag is made only by a finished release, so a run that failed can be run again.
//   node scripts/release.mjs
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const parts = (text) => /^(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1).map(Number);
if (!parts(version)) throw new Error(`«${version}» no es una versión X.Y.Z`);
const newer = (a, b) => {
  const at = parts(a).findIndex((n, i) => n !== parts(b)[i]);
  return at >= 0 && parts(a)[at] > parts(b)[at];
};

const refs = execFileSync("git", ["ls-remote", "--tags", "--refs", "origin"], { cwd: root, encoding: "utf8" });
const published = [...refs.matchAll(/refs\/tags\/v(\d+\.\d+\.\d+)$/gm)].map((match) => match[1]);
const later = published.find((one) => newer(one, version));
if (later) throw new Error(`Ya se publicó la ${later}: la ${version} no puede ser la siguiente`);
const publish = !published.includes(version);
if (publish && process.env.GITHUB_OUTPUT && process.env.HAS_KEY !== "true") {
  throw new Error("Falta el secreto TAURI_SIGNING_PRIVATE_KEY: sin él, quien ya la tiene no podría actualizarse (docs/DESARROLLO.md)");
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=v${version}\npublish=${publish}\n`);
console.log(publish ? `v${version}: se compila y se publica` : `v${version}: ya está publicada`);
