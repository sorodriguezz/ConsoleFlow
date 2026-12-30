import { t } from "./i18n";

/** A connection to another computer, as it is saved. Never a password: `ssh` asks for it in the terminal. */
export interface Remote {
  id: string;
  name: string;
  host: string;
  user: string;
  /** What is empty is what `ssh` or its own configuration say. */
  port: string;
  /** The file of the private key. */
  key: string;
  /** Another server to go through: `user@host:port`, or several with commas. */
  jump: string;
  /** One in each line: `8080:localhost:80`, `R 9000:localhost:3000` or `D 1080`. */
  tunnels: string;
  /** Run instead of the shell. */
  command: string;
  keepAlive: boolean;
  forwardAgent: boolean;
  /** What runs there stays there when the connection ends, in a session of its `tmux`. */
  persist?: boolean;
}
export const NEW: Omit<Remote, "id"> = { name: "", host: "", user: "", port: "", key: "", jump: "", tunnels: "", command: "", keepAlive: true, forwardAgent: false };

/** The same that `ssh` takes, and nothing that it could read as an option. */
const isHost = (text: string) => /^[\w.:%][\w.:%-]*$/.test(text);
// A domain of Windows goes before the user with `\`, and some users are an address.
const isUser = (text: string) => /^[^\s\-'"`$;&<>|(){}\p{Cc}][^\s'"`$;&<>|(){}\p{Cc}]*$/u.test(text) && !text.endsWith("\\");
const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) > 0 && Number(text) < 65536;
/** An address to listen on, a port, and where it goes. */
const TUNNEL = /^(?:(?:[\w.*-]+|\[[\w:%.]+\]):)?(\d{1,5}):(?:[\w.-]+|\[[\w:%.]+\]):(\d{1,5})$/;
const PROXY = /^(?:(?:[\w.*-]+|\[[\w:%.]+\]):)?(\d{1,5})$/;

/** `user@host:port`, with what there is of it. */
export function readAddress(text: string): Pick<Remote, "user" | "host" | "port"> | null {
  const plain = text.trim().replace(/^ssh:\/\//i, "").replace(/\/$/, "");
  const at = plain.lastIndexOf("@");
  const user = plain.slice(0, Math.max(0, at));
  const rest = plain.slice(at + 1);
  const boxed = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
  const usual = /^([^:]+):(\d+)$/.exec(rest);
  const [host, port] = boxed ? [boxed[1], boxed[2] ?? ""] : usual ? [usual[1], usual[2]] : [rest, ""];
  return isHost(host) && (at < 0 || isUser(user)) && (!port || isPort(port)) ? { user, host, port } : null;
}
export function addressOf({ user, host, port }: Pick<Remote, "user" | "host" | "port">) {
  const plain = port && port !== "22" && host.includes(":") ? `[${host}]` : host;
  return `${user && `${user}@`}${plain}${port && port !== "22" ? `:${port}` : ""}`;
}

/** The folders of a server are written `ssh://name/its/path`, and are given where one of here would be. The name says
 *  which server it is: the same address behind another one is another server. */
const FAR = "ssh://";
export const farName = (remote: Pick<Remote, "user" | "host" | "port" | "jump">) => addressOf(remote) + (remote.jump && `~${remote.jump.replace(/\s/g, "")}`);
export const farRoot = (name: string, dir: string) => `${FAR}${name}${dir}`;
export function readFar(root: string): { name: string; dir: string } | null {
  if (!root.startsWith(FAR)) return null;
  const cut = root.indexOf("/", FAR.length);
  return cut < 0 ? null : { name: root.slice(FAR.length, cut), dir: root.slice(cut) };
}

/** What somebody typed or brought from elsewhere: an address, or a whole `ssh -p 2222 user@host`. */
export function readSsh(text: string): Omit<Remote, "id"> | null {
  const words = [...text.trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((one) => one[1] ?? one[2] ?? one[3]);
  const whole = words[0] === "ssh";
  if (!whole) {
    const address = words.length === 1 ? readAddress(words[0]) : null;
    return address && { ...NEW, ...address };
  }
  const read = readArgs(words.slice(1));
  return read && { ...read, keepAlive: true };
}
/** The same from what `ssh` is started with, ours included. */
export function readArgs(words: string[]): Omit<Remote, "id"> | null {
  const found = { ...NEW, keepAlive: false };
  const tunnels: string[] = [];
  let address: ReturnType<typeof readAddress> = null;
  for (let at = 0; at < words.length; at++) {
    const word = words[at];
    if (word === "--") continue;
    if (word[0] !== "-") {
      address = readAddress(word);
      if (!address) return null;
      // What comes after the server is what it runs.
      const rest = words.slice(at + 1);
      if (rest.length > 0 && rest[0][0] !== "-") {
        found.command = rest.join(" ");
        break;
      }
      continue;
    }
    if (word === "-A") {
      found.forwardAgent = true;
      continue;
    }
    if (/^-[tT46CvqX]+$/.test(word)) continue;
    const letter = word[1];
    const value = word.slice(2) || words[++at];
    if (!value) return null;
    if (letter === "p") found.port = value;
    else if (letter === "l") found.user = value;
    else if (letter === "i") found.key = value;
    else if (letter === "J") found.jump = value;
    else if (letter === "L") tunnels.push(value);
    else if (letter === "R" || letter === "D") tunnels.push(`${letter} ${value}`);
    else if (letter === "o" && value.startsWith("ServerAliveInterval=")) found.keepAlive = true;
    else if (letter === "o" && /^(ServerAliveCountMax|IdentitiesOnly)=/.test(value)) continue;
    // One that is not known is not left out in silence.
    else return null;
  }
  if (!address) return null;
  const all = { ...found, host: address.host, user: address.user || found.user, port: address.port || found.port, tunnels: tunnels.join("\n") };
  return wrongWith(all) ? null : all;
}

const tunnelsOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
  const [, letter = "L", what] = /^(?:-?([LRD])\s*)?(.*)$/i.exec(line) ?? [];
  return { line, letter: letter.toUpperCase(), what };
});

/** Why it cannot be used, or nothing. */
export function wrongWith(remote: Omit<Remote, "id">): string | null {
  const { host, user, port, key, jump, tunnels, command } = remote;
  if (!host) return t("Falta el servidor.", "The server is missing.");
  if (!isHost(host)) return t("El servidor es un nombre o una dirección, sin espacios.", "The server is a name or an address, without spaces.");
  if (user && !isUser(user)) return t("Ese usuario tiene caracteres que SSH no admite.", "That user has characters that SSH does not take.");
  if (port && !isPort(port)) return t("El puerto es un número del 1 al 65535.", "The port is a number from 1 to 65535.");
  if (/\p{Cc}/u.test(key) || key.startsWith("-")) return t("Esa ruta de la clave no sirve.", "That path of the key cannot be used.");
  if (jump && !jump.split(",").every((one) => readAddress(one))) return t("El servidor intermedio se escribe usuario@servidor:puerto.", "The jump server is written user@server:port.");
  const wrong = tunnelsOf(tunnels).find(({ letter, what }) => {
    const ports = (letter === "D" ? PROXY : TUNNEL).exec(what)?.slice(1);
    return !ports?.every(isPort);
  });
  if (wrong) return t(`Ese túnel no se entiende: ${wrong.line}`, `That tunnel is not understood: ${wrong.line}`);
  if (/\p{Cc}/u.test(command) || command.trim().startsWith("-")) return t("Ese comando no se puede enviar.", "That command cannot be sent.");
  if (remote.persist && /^\s*(\S*\/)?tmux\b/.test(command)) return t("Con «Mantener la sesión en el servidor» no hace falta un comando con tmux: déjalo vacío.", "With “Keep the session on the server” no command with tmux is needed: leave it empty.");
  return null;
}

/** As any shell reads one word: `sh`, `zsh` and also `fish`, for which `\` counts between simple quotes. */
const quoted = (text: string) => `'${text.replace(/['\\]/g, (one) => (one === "'" ? `'"'"'` : `'"\\\\"'`))}'`;

/** The sessions of `tmux` that are ours: what is not may be somebody's work, with its own ways. */
export const OURS = "cf-";
/** Goes into that session, or makes it. It says to the terminal what there is (`readSession`): whether the server has
 *  `tmux`, how many of ours nobody is in, and, on the way out, that it stays. Without `tmux` it is the usual shell.
 *  Neither `'` nor `\` in it, but for the ones of `printf`: it goes through the shell of the user, whichever it is. */
const KEEP = [
  'n=$1; c=$2; e=$(printf "%b" "\\033]7373;consoleflow;"); b=$(printf "%b" "\\007")',
  'say() { printf %s "$e$1$b"; }',
  "t=$(PATH=$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin; command -v tmux)",
  'if [ -z "$t" ]; then say missing; if [ -n "$c" ]; then exec "${SHELL:-/bin/sh}" -c "$c"; fi; exec "${SHELL:-/bin/sh}" -l; fi',
  "say kept",
  `if ! "$t" has-session -t "=$n" 2>/dev/null; then w=$("$t" list-sessions -F "#{session_attached} #{session_name}" 2>/dev/null | grep -c "^0 ${OURS}"); if [ "$w" -gt 0 ]; then say "waiting=$w"; fi; fi`,
  // Ours looks like a terminal: no bar of its own, and the wheel goes over what there was.
  `case $n in ${OURS}*) set -- ";" set-option mouse on ";" set-option status off ;; *) set -- ;; esac`,
  'if [ -n "$c" ]; then "$t" -u new-session -A -s "$n" "$c" "$@"; else "$t" -u new-session -A -s "$n" "$@"; fi; s=$?',
  'if "$t" has-session -t "=$n" 2>/dev/null; then say left; fi',
  "exit $s",
].join("; ");
const keeping = (session: string, command: string) => `exec sh -c '${KEEP}' sh ${quoted(session)} ${quoted(command.trim())}`;

/** What `ssh` is started with. The server goes after `--`: it is never read as an option. With a `session`, what runs
 *  there stays in it. */
export function sshArgs(remote: Omit<Remote, "id">, session?: string): string[] {
  const wrong = wrongWith(remote);
  if (wrong) throw new Error(wrong);
  const { host, user, port, key, jump, tunnels, command, keepAlive, forwardAgent } = remote;
  return [
    ...(port ? ["-p", port] : []),
    ...(user ? ["-l", user] : []),
    // Only that one: with many keys in the agent, a server closes before its turn comes.
    ...(key ? ["-i", key, "-o", "IdentitiesOnly=yes"] : []),
    ...(jump ? ["-J", jump.replace(/\s/g, "")] : []),
    ...tunnelsOf(tunnels).flatMap(({ letter, what }) => [`-${letter}`, what]),
    ...(keepAlive ? ["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3"] : []),
    ...(forwardAgent ? ["-A"] : []),
    // A command has no terminal unless it is asked for.
    ...(session || command.trim() ? ["-t"] : []),
    "--",
    host,
    ...(session ? [keeping(session, command)] : command.trim() ? [command.trim()] : []),
  ];
}

/** What `scp` is started with, to take files to a folder of the server or to bring one from it. An empty folder is the
 *  one of the user. */
export function scpArgs(remote: Omit<Remote, "id">, copy: { up: string[]; to: string } | { down: string; to: string }): string[] {
  const wrong = wrongWith(remote);
  if (wrong) throw new Error(wrong);
  const { host, user, port, key, jump, keepAlive } = remote;
  const there = `${host.includes(":") ? `[${host}]` : host}:`;
  // With the bar at the end, one that is not a folder is an error and not a file with that name.
  const into = "up" in copy && copy.to.trim() ? copy.to.trim().replace(/\/*$/, "/") : "";
  return [
    "-r",
    ...(port ? ["-P", port] : []),
    ...(user ? ["-o", `User=${user}`] : []),
    ...(key ? ["-i", key, "-o", "IdentitiesOnly=yes"] : []),
    ...(jump ? ["-J", jump.replace(/\s/g, "")] : []),
    ...(keepAlive ? ["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3"] : []),
    "--",
    ...("up" in copy ? [...copy.up, `${there}${into}`] : [`${there}${copy.down.trim()}`, copy.to]),
  ];
}
