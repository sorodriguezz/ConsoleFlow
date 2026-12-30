/** What is said out loud, before it is written anywhere. */

const base = (language: string) => language.toLowerCase().split(/[-_]/)[0];

/** The language that is listened to: the one that was chosen, or the one of the system, which is the one of who speaks
 *  even with the app in another. `null` when this computer understands none of theirs: another would write nonsense. */
export function pickLanguage(wanted: string, all: string[], system: string | null, app: string): string | null {
  if (all.includes(wanted)) return wanted;
  const own = (system ?? "").replace("_", "-");
  if (all.includes(own)) return own;
  for (const language of [own, app]) {
    // Of several, the most widely spoken: `en-US` before `en-ID`.
    const same = all.filter((one) => base(one) === base(language));
    if (language && same.length > 0) return same.find((one) => ["en-US", "es-MX", "es-ES", "pt-BR", "fr-FR", "de-DE"].includes(one)) ?? same[0];
  }
  return null;
}

/** `es-CL` as it is said in the language of the app. */
export function voiceLanguageName(id: string, app: string): string {
  try {
    const name = new Intl.DisplayNames([app], { type: "language", languageDisplay: "standard" }).of(id) ?? id;
    return name[0].toUpperCase() + name.slice(1);
  } catch {
    return id;
  }
}

/** A command is not a sentence: without its capital letter or the full stop. A word all in capitals stays as it is. */
export function asCommand(text: string): string {
  const bare = text.trim().replace(/(?<!\.)[.。]$/, "").replace(/^¿(.*)\?$/, "$1");
  return /^\p{Lu}(\p{Ll}|\s|$)/u.test(bare) ? bare[0].toLowerCase() + bare.slice(1) : bare;
}

/** What goes after what is already written. */
export const joined = (before: string, text: string) => (before === "" || /[\s([{¿¡«“"'/]$/u.test(before) || /^[,.;:!?)\]}…]/u.test(text) ? text : ` ${text}`);
