import type { Profile } from "../lib/contracts";
import { t } from "../lib/i18n";
import { hasAgents } from "../state/installed";
import { openDialog, profiles } from "../state/workspace";
import type { Entry } from "./Menu";

/** The shells to choose from, as a menu. */
export const profileEntries = (open: (profile: Profile) => void): Entry[] => [
  ...profiles().map((profile) => ({ label: profile.name, run: () => open(profile) })),
  ...(hasAgents() ? ["-" as const, { label: t("Iniciar un agente…", "Start an agent…"), run: () => openDialog({ type: "agent" }) }] : []),
];
