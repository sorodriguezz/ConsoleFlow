import { File, FileCode, FileCog, FileKey, FileLock, FileText } from "lucide-react";
import { expect, test } from "vitest";
import { iconOf } from "./FileMark";

test("each file has the icon of what it is called", () => {
  for (const [name, icon] of [["src/a.TSX", FileCode], ["README.md", FileText], ["LICENSE", FileText], ["Dockerfile", FileCog], [".gitignore", FileCog], ["pnpm-lock.yaml", FileLock], [".env.local", FileKey], [".env", FileKey], ["sin-nada", File], ["raro.xyz", File], ["go", File]] as const) expect(iconOf(name), name).toBe(icon);
});
