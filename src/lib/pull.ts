/** The page where a pull request of this branch is written, on the servers whose address is known. Nothing of
 *  the sign-in that may be in the remote's address goes in it. */
export function pullUrl(remote: string | null, branch: string, base: string | null): string | null {
  if (!remote) return null;
  const short = /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.+)$/.exec(remote);
  let host: string;
  let path: string;
  try {
    const url = short ? null : new URL(remote);
    if (url && !/^(https?|ssh|git):$/.test(url.protocol)) return null;
    // The port of ssh is not the one of its pages.
    host = (short ? short[1] : /^http/.test((url as URL).protocol) ? (url as URL).host : (url as URL).hostname).toLowerCase();
    path = decodeURIComponent(short ? short[2] : (url as URL).pathname);
  } catch {
    return null;
  }
  path = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  const each = (text: string) => text.split("/").map(encodeURIComponent).join("/");
  const at = (rest: string, query: Record<string, string | null> = {}) => {
    const asked = Object.entries(query).flatMap(([key, value]) => (value === null ? [] : [`${encodeURIComponent(key)}=${encodeURIComponent(value)}`]));
    return `https://${host}/${each(path)}/${rest}${asked.length > 0 ? `?${asked.join("&")}` : ""}`;
  };
  if (host.includes("github")) return at(`compare/${base ? `${each(base)}...` : ""}${each(branch)}`, { expand: "1" });
  if (host.includes("gitlab")) return at("-/merge_requests/new", { "merge_request[source_branch]": branch, "merge_request[target_branch]": base });
  if (host.includes("bitbucket")) return at("pull-requests/new", { source: branch, dest: base });
  if (host === "ssh.dev.azure.com") {
    // v3/organization/project/repository
    const [, organization, project, name] = path.split("/");
    if (!name) return null;
    [host, path] = ["dev.azure.com", `${organization}/${project}/_git/${name}`];
  }
  if (host === "dev.azure.com" || host.endsWith(".visualstudio.com")) return path.includes("_git/") ? at("pullrequestcreate", { sourceRef: branch, targetRef: base }) : null;
  return null;
}
