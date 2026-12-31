import { t } from "../lib/i18n";
import type { Meaning } from "./meaning";

/** What a mark says, besides its colour. */
export const says = (is: Meaning) =>
  ({
    failed: `✕ ${t("Falló", "Failed")}`,
    decision: `? ${t("Decide tú", "Your call")}`,
    risk: `▲ ${t("Riesgo", "Risk")}`,
    warn: `! ${t("Atención", "Careful")}`,
    problem: `✕ ${t("Problema", "Problem")}`,
    pending: `○ ${t("Pendiente", "Pending")}`,
    limit: `◌ ${t("Límite", "Limit")}`,
    verified: `✓ ${t("Dice que lo comprobó", "It says it checked")}`,
    done: `✓ ${t("Hecho", "Done")}`,
    changed: "",
    advice: `→ ${t("Recomienda", "Advises")}`,
    plan: `→ ${t("Propone", "Proposes")}`,
    note: `· ${t("Nota", "Note")}`,
  })[is];
