import { useState } from "react";
import { t } from "../lib/i18n";
import { ACCENTS, accentOf, sampleOf, type Theme } from "../lib/theme";
import { type Family, mixed, THEMES, themeById } from "../lib/themes";
import { accentIn, schemeOf, useSettings } from "../state/settings";
import { fontFamily } from "../term/term";
import { accentNames } from "./accents";
import { Group, Segmented } from "./bits";

/** The theme of the dark and the one of the light, looking at them. A theme is a ground and the colours that are written on it:
 *  they are chosen together, or one without the other. */

type What = "both" | "ground" | "colors";
const families = (): Record<Family | "own", string> => ({ black: "Amoled", neon: t("Neón", "Neon"), retro: "Retro", classic: t("Clásicos", "Classics"), light: "", own: t("Tuyos", "Yours") });

/** A few lines of a terminal, for all the colours of a theme to be seen at work. */
function Sample({ theme, accent }: { theme: Theme; accent: string }) {
  const [, red, green, yellow, blue, magenta, cyan] = theme.ansi;
  const own = accentOf(accent, theme);
  const say = (color: string, text: string) => <i style={{ color }}>{text}</i>;
  return (
    <div role="img" aria-label={t("Así se ve", "What it looks like")} style={{ background: theme.ui.bg, color: theme.ui.text, fontFamily: fontFamily(), fontSize: 12.5 }}>
      <span>{say(own, t("~/web/tienda ", "~/web/shop "))}{say(magenta, "main ")}{say(own, "❯ ")}{"pnpm test"}</span>
      <span>{say(green, t("✓ 12 pasaron  ", "✓ 12 passed  "))}{say(red, t("✗ 1 falló  ", "✗ 1 failed  "))}{say(yellow, t("⚠ 2 avisos", "⚠ 2 warnings"))}</span>
      <span>{say(cyan, t("src/pago.ts", "src/checkout.ts"))}{say(theme.ansi[8], ":24  ")}{say(blue, "http://localhost:5173")}</span>
      <span>{say(own, t("~/web/tienda ", "~/web/shop "))}{say(magenta, "main ")}{say(own, "❯ ")}<b style={{ background: own }} /></span>
      <span className="sixteen" aria-hidden="true">{theme.ansi.map((color, at) => <i key={`${at}${color}`} style={{ background: color }} />)}</span>
    </div>
  );
}

function Card({ theme }: { theme: Theme }) {
  const [, red, green, yellow, blue, magenta, cyan] = theme.ansi;
  return (
    <span className="mini theme" style={{ background: theme.ui.bg, color: theme.ui.text, fontFamily: fontFamily() }}>
      <span>
        <i style={{ color: accentOf("theme", theme) }}>❯ </i>
        {"git status"}
      </span>
      <span className="dots">{[red, yellow, green, cyan, blue, magenta].map((color, at) => <i key={`${at}${color}`} style={{ background: color }} />)}</span>
    </span>
  );
}

export function Themes({ trying }: { trying: Theme | null }) {
  const store = useSettings();
  const { settings, set, systemDark } = store;
  const seen = settings.theme === "system" ? systemDark : settings.theme === "dark";
  const [dark, setDark] = useState(seen);
  const [what, setWhat] = useState<What>("both");
  const [groundKey, colorsKey] = dark ? (["darkTheme", "darkColors"] as const) : (["lightTheme", "lightColors"] as const);
  const now = schemeOf(settings, dark);
  const known = (id: string) => [themeById(id, settings.themes)].find((one) => one?.dark === dark)?.id;
  const ground = known(settings[groundKey]) ?? (dark ? "dark" : "light");
  const colors = known(settings[colorsKey]) ?? ground;
  const of = (id: string) => themeById(id, settings.themes) as Theme;

  const choose = (id: string) => {
    if (what !== "colors") set(groundKey, id);
    // The ground changes alone: the colours that were there stay.
    set(colorsKey, what === "both" ? "" : what === "ground" ? (colors === id ? "" : colors) : id === ground ? "" : id);
    // One of the light is chosen to see it; whoever follows the system will, at its time.
    if (settings.theme !== "system") set("theme", dark ? "dark" : "light");
  };
  const all = [...THEMES.map((one) => ({ one, family: one.family as Family | "own" })), ...settings.themes.map((one) => ({ one, family: "own" as const }))].filter(({ one }) => one.dark === dark);
  const names = families();
  return (
    <>
      <div className="prompt-shown of-theme">
        <Sample theme={trying ?? now} accent={accentIn(store)} />
      </div>
      <Group>
        <div className="field">
          <span>{t("Modo", "Mode")}</span>
          <Segmented
            label={t("Modo", "Mode")}
            value={settings.theme === "dark" || settings.theme === "light" ? settings.theme : "system"}
            options={[
              { value: "system", text: t("Como el sistema", "Like the system") },
              { value: "dark", text: t("Oscuro", "Dark") },
              { value: "light", text: t("Claro", "Light") },
            ]}
            onChange={(mode) => {
              set("theme", mode);
              setDark(mode === "system" ? systemDark : mode === "dark");
            }}
          />
        </div>
      </Group>
      <h3>{t("Tema", "Theme")}</h3>
      <div className="theme-bar">
        <Segmented
          label={t("Temas", "Themes")}
          value={dark ? "dark" : "light"}
          options={[
            { value: "dark", text: t("Oscuros", "Dark") },
            { value: "light", text: t("Claros", "Light") },
          ]}
          onChange={(one) => setDark(one === "dark")}
        />
        <Segmented
          label={t("Qué se cambia", "What is changed")}
          value={what}
          options={[
            { value: "both", text: t("Todo", "All of it") },
            { value: "ground", text: t("Solo el fondo", "Only the background") },
            { value: "colors", text: t("Solo los colores", "Only the colours") },
          ]}
          onChange={setWhat}
        />
      </div>
      <p className="dim theme-now" aria-live="polite">
        {colors === ground
          ? what === "both" ? of(ground).name : t(`${of(ground).name}. Elige otro ${what === "ground" ? "fondo" : "juego de colores"} para mezclarlos.`, `${of(ground).name}. Choose another ${what === "ground" ? "background" : "set of colours"} to mix them.`)
          : t(`Fondo de ${of(ground).name} con los colores de ${of(colors).name}`, `Background of ${of(ground).name} with the colours of ${of(colors).name}`)}
      </p>
      {(["own", "black", "neon", "retro", "classic", "light"] as const).map((family) => {
        const some = all.filter((one) => one.family === family);
        if (some.length === 0) return null;
        return (
          <div key={family} className="family">
            {names[family] && <h4>{names[family]}</h4>}
            <Segmented
              className="gallery"
              columns={3}
              label={names[family] || t("Claros", "Light")}
              value={what === "colors" ? colors : ground}
              options={some.map(({ one }) => ({
                value: one.id,
                text: one.name,
                body: (
                  <>
                    <Card theme={what === "both" ? one : what === "ground" ? mixed(one, of(colors)) : mixed(of(ground), one)} />
                    {one.name}
                  </>
                ),
              }))}
              onChange={choose}
            />
          </div>
        );
      })}
    </>
  );
}

/** The accent: the one of the theme, one of ours or any other. */
export function Accents({ theme }: { theme: Theme }) {
  const accent = useSettings((s) => s.settings.accent);
  const set = useSettings((s) => s.set);
  const names = accentNames();
  const one = (id: string, name: string) => <button key={id} type="button" role="radio" aria-checked={accent === id} aria-label={name} title={name} style={{ background: sampleOf(id, theme) }} onClick={() => set("accent", id)} />;
  const plain = ACCENTS.filter(({ id }) => !id.startsWith("neon"));
  const neon = ACCENTS.filter(({ id }) => id.startsWith("neon"));
  return (
    <div className="accent-rows" role="radiogroup" aria-label={t("Color de acento", "Accent colour")}>
      <button type="button" role="radio" className="by-theme" aria-checked={accent === "theme"} onClick={() => set("accent", "theme")}>
        <i style={{ background: accentOf("theme", theme) }} />
        {t("El del tema", "The theme's")}
      </button>
      <div className="accents">
        {plain.map(({ id }) => one(id, names[id]))}
        <label title={t("Otro color", "Another colour")} className={accent.startsWith("#") ? "on" : ""}>
          <input type="color" aria-label={t("Otro color", "Another colour")} value={accentOf(accent, theme)} onChange={(e) => set("accent", e.target.value)} />
        </label>
      </div>
      <div className="accents">
        <small>{t("Neón", "Neon")}</small>
        {neon.map(({ id }) => one(id, names[id]))}
      </div>
    </div>
  );
}
