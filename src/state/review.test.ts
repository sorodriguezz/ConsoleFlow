import { expect, test } from "vitest";
import { lang, setLanguage } from "../lib/i18n";
import { pullUrl } from "../lib/pull";
import { isNewer, numberOf } from "../lib/version";
import { clearReview, remark, reviewText, unremark, useReview } from "./review";

test("English unless another one is chosen", () => {
  expect(lang()).toBe("en");
  expect(setLanguage("auto", "es-CL")).toBe("es");
  expect(setLanguage("auto", "fr-FR")).toBe("en");
  expect(setLanguage("en", "es-CL")).toBe("en");
});

test("a version is newer by its numbers, and what is not one never is", () => {
  expect(["2.1.358 (Claude Code)", "codex-cli 0.180.0", "opencode v2.6.7", "?", null].map(numberOf)).toEqual(["2.1.358", "0.180.0", "2.6.7", null, null]);
  for (const [latest, installed] of [["1.10.0", "1.9.9"], ["2.0", "1.9.9"], ["0.1.2", "0.1.1"], ["1.0.1", "1.0"]]) {
    expect(isNewer(latest, installed), `${latest} ${installed}`).toBe(true);
    expect(isNewer(installed, latest)).toBe(false);
  }
  // npm still has the first version of OpenCode: an older one is not told as new.
  for (const [latest, installed] of [["1.19.6", "2.6.7"], ["1.0", "1.0.0"], ["1.2.3", null], ["soon", "1.0"]]) expect(isNewer(latest as string, installed)).toBe(false);
});

test("a pull request is written where the server is, without the sign-in of its address", () => {
  const github = "https://github.com/ana/tienda/compare/main...agente/uno?expand=1";
  for (const remote of ["git@github.com:ana/tienda.git", "https://github.com/ana/tienda", "https://ana:clave@github.com/ana/tienda.git", "ssh://git@github.com:22/ana/tienda.git"]) expect(pullUrl(remote, "agente/uno", "main")).toBe(github);
  expect(pullUrl("git@github.com:ana/tienda.git", "a#b", null)).toBe("https://github.com/ana/tienda/compare/a%23b?expand=1");
  expect(pullUrl("https://gitlab.com/g/s/tienda.git", "uno", "main")).toBe("https://gitlab.com/g/s/tienda/-/merge_requests/new?merge_request%5Bsource_branch%5D=uno&merge_request%5Btarget_branch%5D=main");
  expect(pullUrl("git@bitbucket.org:a/b.git", "uno", "main")).toBe("https://bitbucket.org/a/b/pull-requests/new?source=uno&dest=main");
  const azure = "https://dev.azure.com/org/Mi%20proyecto/_git/tienda/pullrequestcreate?sourceRef=uno&targetRef=main";
  expect(pullUrl("https://org@dev.azure.com/org/Mi%20proyecto/_git/tienda", "uno", "main")).toBe(azure);
  expect(pullUrl("git@ssh.dev.azure.com:v3/org/Mi%20proyecto/tienda", "uno", "main")).toBe(azure);
  for (const remote of [null, "/srv/tienda.git", "file:///srv/tienda.git", "C:\\repos\\tienda", "https://git.ejemplo.cl/a/b.git"]) expect(pullUrl(remote, "uno", "main")).toBeNull();
});

test("what is said about the lines goes together, in order, and by repository", () => {
  const one = { root: "/a", gone: false, code: "  dos", text: "Sobra" };
  remark({ ...one, path: "z.ts", line: 3 });
  remark({ ...one, path: "a.ts", line: 9, gone: true, text: "¿Por qué? " });
  remark({ ...one, root: "/b", path: "b.ts", line: 1 });
  const mine = useReview.getState().all.filter((said) => said.root === "/a");
  expect(reviewText(mine)).toBe("I reviewed the changes. Please address this:\n\na.ts:9 (removed line)\n> dos\n¿Por qué?\n\nz.ts:3\n> dos\nSobra\n");
  unremark(mine[0].id);
  clearReview("/a");
  expect(useReview.getState().all.map((said) => said.root)).toEqual(["/b"]);
});
