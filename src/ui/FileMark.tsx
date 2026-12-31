import { Database, File, FileArchive, FileCode, FileCog, FileImage, FileJson, FileKey, FileLock, FileMusic, FileSpreadsheet, FileTerminal, FileText, FileType, FileVideo, Folder, FolderOpen, type LucideIcon } from "lucide-react";
import { baseName } from "../lib/platform";

const BY_ENDING: [LucideIcon, string][] = [
  [FileCode, "ts tsx mts cts js jsx mjs cjs py rs go java kt kts swift c h cc cpp hpp cs php rb lua dart scala ex exs clj hs r jl vue svelte astro html htm css scss sass less xml graphql proto tf ipynb m mm zig"],
  [FileJson, "json jsonc json5 jsonl ndjson"],
  [FileCog, "toml yaml yml ini conf cfg config properties plist editorconfig gitignore gitattributes gitconfig gitmodules dockerignore npmrc nvmrc prettierrc eslintrc"],
  [FileTerminal, "sh bash zsh fish ps1 psm1 bat cmd zshrc zprofile zshenv zlogin bashrc bash_profile profile zsh_history bash_history"],
  [FileText, "md mdx markdown txt rst adoc log pdf doc docx odt rtf tex"],
  [FileImage, "png jpg jpeg gif webp avif svg ico icns bmp tif tiff heic psd"],
  [FileVideo, "mp4 mov webm mkv avi m4v"],
  [FileMusic, "mp3 wav ogg flac m4a aac aiff"],
  [FileSpreadsheet, "csv tsv xls xlsx ods numbers"],
  [Database, "sql db sqlite sqlite3 parquet"],
  [FileArchive, "zip tar gz tgz bz2 xz zst 7z rar dmg pkg iso jar whl"],
  [FileKey, "pem key pub crt cer p12 pfx env"],
  [FileLock, "lock"],
  [FileType, "ttf otf woff woff2"],
];
const ENDING = new Map(BY_ENDING.flatMap(([icon, all]) => all.split(" ").map((one) => [one, icon] as const)));
const NAMED = new Map<string, LucideIcon>([
  ["dockerfile", FileCog],
  ["makefile", FileCog],
  ["license", FileText],
  ["readme", FileText],
  ["pnpm-lock.yaml", FileLock],
  ["package-lock.json", FileLock],
]);

/** By how it is called, without looking inside. */
export function iconOf(path: string): LucideIcon {
  const name = baseName(path).toLowerCase();
  // `.env.local` is one of those too.
  return NAMED.get(name) ?? (name.startsWith(".env.") ? FileKey : name.includes(".") ? ENDING.get(name.slice(name.lastIndexOf(".") + 1)) : undefined) ?? File;
}

/** What each file or folder is, in the colour of the text: white in the dark and black in the light. */
export function FileMark({ path, folder, open }: { path: string; folder?: boolean; open?: boolean }) {
  const Icon = folder ? (open ? FolderOpen : Folder) : iconOf(path);
  return <Icon size={14} className="kind" aria-hidden />;
}
