import type { Profile } from "./contracts";
import { lang, t } from "./i18n";

/** What runs by itself, and when. */
export type Unit = "s" | "m" | "h";
export type When =
  | { kind: "once"; at: number }
  /** `days` as `Date` counts them: Sunday is 0. */
  | { kind: "daily"; time: string; days: number[] }
  | { kind: "every"; count: number; unit: Unit };
export type What =
  | { kind: "command"; command: string }
  /** On a saved connection. With `keep` it goes into a session of the `tmux` that is there. */
  | { kind: "remote"; remote: string; command: string; keep: boolean }
  | { kind: "agent"; agent: string; task: string; account: string };
export interface Job {
  id: string;
  name: string;
  on: boolean;
  what: What;
  cwd: string;
  when: When;
  /** What could not run at its time, because the app was closed or the computer asleep, runs on coming back. */
  late: boolean;
  /** It is also said when it goes well. What fails is always said. */
  tell: boolean;
}
export interface Run {
  at: number;
  end?: number;
  how: "running" | "ok" | "failed" | "stopped" | "detached" | "missed";
  /** Why, or how it was left. */
  says?: string;
  /** The times it was its turn again and this one was still at it. */
  skipped?: number;
}

const STEP: Record<Unit, number> = { s: 1000, m: 60_000, h: 3_600_000 };
/** Less than that and one would not have ended before the next one. */
export const LEAST: Record<Unit, number> = { s: 5, m: 1, h: 1 };
export const MOST = 999;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The next time after `now`. What goes every so often keeps its pace: it counts from the one that was due. */
export function nextAfter(when: When, now: number, due?: number): number | null {
  switch (when.kind) {
    case "once":
      return when.at > now ? when.at : null;
    case "every": {
      const step = when.count * STEP[when.unit];
      const from = due ?? now;
      return from + (Math.floor(Math.max(0, now - from) / step) + 1) * step;
    }
    case "daily": {
      const [hours, minutes] = when.time.split(":").map(Number);
      const today = new Date(now);
      // Day by day and not by adding hours: some days have 23 or 25.
      for (let more = 0; more <= 7; more++) {
        const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + more, hours, minutes);
        if (at.getTime() > now && when.days.includes(at.getDay())) return at.getTime();
      }
      return null;
    }
  }
}

/** Why it cannot be saved, or nothing. */
export function wrongWhen(when: When, now: number): string | null {
  if (when.kind === "once") return Number.isNaN(when.at) ? t("Falta el día o la hora.", "The day or the time is missing.") : when.at <= now ? t("Ese momento ya pasó.", "That moment has passed.") : null;
  if (when.kind === "daily") return !TIME.test(when.time) ? t("Falta la hora.", "The time is missing.") : when.days.length === 0 ? t("Elige al menos un día.", "Choose at least one day.") : null;
  return when.count >= LEAST[when.unit] && when.count <= MOST ? null : t(`Entre ${LEAST[when.unit]} y ${MOST}.`, `Between ${LEAST[when.unit]} and ${MOST}.`);
}

/** From Monday, each with its name in the language of the app. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
// The first of January of 2023 was a Sunday.
export const dayName = (day: number, how: "short" | "long" = "short") => new Date(2023, 0, 1 + day).toLocaleDateString(lang(), { weekday: how });

export function sayWhen(when: When): string {
  if (when.kind === "once") return new Date(when.at).toLocaleString(lang(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (when.kind === "every") {
    const { count, unit } = when;
    if (count === 1) return unit === "h" ? t("cada hora", "every hour") : unit === "m" ? t("cada minuto", "every minute") : t("cada segundo", "every second");
    return `${t("cada", "every")} ${count} ${{ s: "s", m: "min", h: "h" }[unit]}`;
  }
  const { days, time } = when;
  const is = (some: number[]) => days.length === some.length && some.every((one) => days.includes(one));
  const which = is(WEEK) ? t("todos los días", "every day") : is([1, 2, 3, 4, 5]) ? t("de lunes a viernes", "Monday to Friday") : is([6, 0]) ? t("sábados y domingos", "weekends") : WEEK.filter((one) => days.includes(one)).map((one) => dayName(one)).join(", ");
  return t(`${which} a las ${time}`, `${which} at ${time}`);
}

/** How a shell is asked for one command and nothing else, reading what the person has set up: without it, half of what is
 *  installed is not found. */
export function shellFor({ program, args }: Pick<Profile, "program" | "args">, command: string): string[] {
  const stem = (program.split(/[/\\]/).pop() ?? "").toLowerCase().replace(/\.exe$/, "");
  switch (stem) {
    case "zsh":
    case "bash":
    case "fish":
      return ["-l", "-i", "-c", command];
    case "pwsh":
    case "powershell":
      // By itself it says 1 whatever the program said.
      return ["-NoLogo", "-Command", `${command}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`];
    case "cmd":
      return ["/d", "/c", command];
    case "wsl":
      return [...args, "--", "sh", "-lc", command];
    default:
      return ["-c", command];
  }
}
