import { t } from "../lib/i18n";
import type { ACCENTS } from "../lib/theme";

export const accentNames = (): Record<(typeof ACCENTS)[number]["id"], string> => ({
  blue: t("Azul", "Blue"),
  violet: t("Violeta", "Violet"),
  turquoise: t("Turquesa", "Turquoise"),
  amber: t("Ámbar", "Amber"),
  pink: t("Rosa", "Pink"),
  red: t("Rojo", "Red"),
  orange: t("Naranja", "Orange"),
  lime: t("Lima", "Lime"),
  green: t("Verde", "Green"),
  cyan: t("Cian", "Cyan"),
  indigo: t("Índigo", "Indigo"),
  magenta: t("Magenta", "Magenta"),
  graphite: t("Grafito", "Graphite"),
  "neon-blue": t("Azul neón", "Neon blue"),
  "neon-cyan": t("Cian neón", "Neon cyan"),
  "neon-green": t("Verde neón", "Neon green"),
  "neon-yellow": t("Amarillo neón", "Neon yellow"),
  "neon-orange": t("Naranja neón", "Neon orange"),
  "neon-pink": t("Rosa neón", "Neon pink"),
  "neon-purple": t("Morado neón", "Neon purple"),
  "neon-rainbow": t("Arcoíris neón", "Neon rainbow"),
});
