import { type Block, type Doc, sectionOf, sentences } from "./document";

/**
 * What a sentence of an answer is about, as whoever wrote it says it: nothing here knows whether it is true.
 *
 * A word is not enough. «No se encontraron errores» is good news, «si falla, reintenta» is no news at all, and «no pasan las
 * pruebas» is bad although every word of it is in the good ones. So what is denied or only supposed is looked at first,
 * and what is not clear is left without a mark: a wrong one costs more than none.
 */
export type Meaning = "failed" | "decision" | "risk" | "warn" | "problem" | "pending" | "limit" | "verified" | "done" | "changed" | "advice" | "plan" | "note";
/** What matters most first: of a block with several, it is the first one. */
const ORDER: Meaning[] = ["failed", "decision", "risk", "warn", "problem", "pending", "limit", "verified", "done", "changed", "advice", "plan", "note"];

export interface Said {
  is: Meaning;
  /** The words that say it, in the sentence. */
  from: number;
  to: number;
}

/** Without accents nor capitals, letter by letter: the places are still the same. */
const flat = (text: string) =>
  Array.from(text, (one) => {
    const bare = one.normalize("NFD")[0].toLowerCase();
    return one.length === 1 && bare.length === 1 ? bare : one;
  }).join("");

const FAULT = "(?:error(?:es|s)?|fall[oa]s?|failures?|bugs?|problemas?|problems?|issues?|regresi(?:on|ones)|regressions?|advertencias?|warnings?|crash(?:es)?|exception(?:e?s)?|excepcion(?:es)?|vulnerabilidad(?:es)?|vulnerabilit(?:y|ies)|conflictos?|conflicts?)";
const TESTS = "(?:tests?|pruebas?|suites?|specs?|tipos|types?|typecheck|lint(?:er)?|clippy|build|compilacion|checks?|ci)";
const word = (inside: string) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${inside})(?![\\p{L}\\p{N}_])`, "u");

const SUPPOSED = word("si|if|when|whenever|unless|cuando|en caso de|in case|salvo que|a menos que|por si");
const MAY = word("podrian?|puede[ns]?|may|might|could|would");
const FIX = "(?:corregi\\w*|corrig\\w+|arregl\\w+|solucion\\w+|resuelt\\w+|resolvi\\w*|resolver|fix(?:ed|es|ing)?|solved?|resolved?)";

/** In the order in which they are asked; the first one that says something is the one. `null`: it is known to be nothing. */
const RULES: [RegExp, Meaning | null][] = [
  // Somebody has to say something.
  [word("(?:quieres|prefieres|queres|preferis|quieren) (?:que|usar|dejar|mantener|seguir|el|la|una?|esto)|(?:do|would) you (?:want|prefer|like)|want me to|should (?:i|we)|(?:necesito|falta|hace falta|espero) (?:tu|que (?:decidas|elijas|confirmes|me digas))|tu (?:decision|confirmacion|autorizacion|visto bueno)|por decidir|tienes que (?:decidir|elegir|confirmar)|your (?:call|decision|approval|confirmation)|you (?:need|have) to (?:decide|choose|confirm)|(?:dime|avisame|confirma(?:me)?) (?:si|cual|que)|let me know (?:if|which|whether|what)"), "decision"],
  // Counted ones: one that failed is worth more than all that passed.
  [word(`(?!0)\\d+ (?:${TESTS} )?(?:failed|failing|failures?|fallan|fallaron|fallidas?|fallidos?|fallos?|errors?|errores?|con errores?)`), "failed"],
  // Not yet put right, or not looked at.
  [word(`(?:sin|aun no|todavia no|falta|faltan|pendientes? de|not yet|still (?:needs? to|to)|yet to|(?:has|have|is|are|was|were)(?:n't| not) (?:been )?)\\s?(?:se )?(?:esta |han? |be )?${FIX}`), "pending"],
  [word(`(?:sin|no (?:se |lo |la |los |las )?(?:pude |pudo |pudieron |he |ha |han |esta |estan |fue |fueron )?)\\s?(?:probar(?:lo|la|los|las)?|probad\\w+|probe|verific\\w+|comprob\\w+|validad\\w+|valide|ejecutad\\w+|ejecute|ejecutar)|untested|unverified|(?:not|n't|without) (?:been |yet )*(?:tested|testing|verified|verifying|checked|validated|run|test|verify|check)`), "limit"],
  // Put right.
  [word(`(?<!para |to |por |de )${FIX}`), "done"],
  // What is denied. Between the denial and the fault there is only what is of the same phrase.
  [word(`(?:sin|ningun[ao]?|cero|0|no longer|without|zero|free of|ya no (?:hay|da|aparecen?|quedan?))(?: \\p{L}+){0,3} ${FAULT}|(?:no|not|never|nunca|didn't|doesn't|don't|did not|does not)(?: \\p{L}+){0,3} (?:se )?(?:encontr\\w+|hay|hubo|detect\\w+|aparec\\w+|quedan?|dieron|da|dio|found|find|see|any|show\\w*|introduc\\w+)(?: \\p{L}+){0,3} ${FAULT}|no(?: \\p{L}+)? ${FAULT}(?: (?:were|was) found| found| detected)?|(?:ya )?no (?:fallan?|se rompe)|no longer (?:fails?|breaks?|crash\\w*)|(?:doesn't|does not|don't|do not) (?:fail|break|crash)(?: anymore)?`), "verified"],
  [word("(?:sin|no hay|ningun|no|without|zero)(?: \\p{L}+)? (?:riesgos?|peligro|risks?|danger|limitaci(?:on|ones)|limitations?|pendientes?|cambios|changes)|nada pendiente|nothing (?:left|pending)"), null],
  [word(`(?:no|not|n't|tampoco)(?: se| lo| la| me)?(?: han?| he| have| has| did| do| does)? (?:pas(?:a|an|o|aron|ado|e)|pass(?:es|ed|ing)?|funcion\\w+|works?|working|compil\\w+|build|arranc\\w+|start(?:s|ed)?|respond\\w+|pud(?:e|o|ieron|imos)|podido|logr\\w+|consegu\\w+|succeed\\w*)|could(?:n't| not)|cannot|can't|unable to|imposible|sin exito|unsuccessful\\w*`), "failed"],
];
const LATER: [RegExp, Meaning | null][] = [
  [word("riesgos?|riesgos[oa]s?|peligr\\w+|risks?|risky|dangerous|irreversibles?|irreversible|perdida de datos|data loss|(?:podrian?|puede[ns]?|may|might|could) (?:romper\\w*|fallar|perder\\w*|corromper\\w*|break|fail|lose|corrupt|crash|cause)"), "risk"],
  [word("ojo|cuidado|atencion|advertencia|ten(?:ga)? (?:en cuenta|cuidado|presente)|importante|warning|caution|careful|beware|keep in mind|be aware|important|heads[- ]up|breaking changes?"), "warn"],
  [word("pendientes?|pending|quedan? (?:por|pendientes?|sin)|(?<!hace )falta(?:n|ria)?|por hacer|to-do|todo(?=:)|still (?:needs?|to do|missing)|remaining|left to do|not yet|(?:aun|todavia) no|no (?:esta|quedo) (?:hecho|listo|terminad\\w+|implementad\\w+)|(?:is|are)(?:n't| not) (?:done|ready|finished|implemented)|proximos? pasos?|next steps?"), "pending"],
  [word("limitaci(?:on|ones)|limitations?|no (?:cubre|soporta|incluye|contempla|admite)n?|(?:doesn't|does not|don't|do not) (?:cover|support|include|handle)|unsupported|not supported|solo (?:funciona|sirve)|only works"), "limit"],
];
const FACTS: [RegExp, Meaning | null][] = [
  [word(`(?:hay|habia|encontre|encontramos|detecte|existe|found|there (?:is|are|was|were)|se encontr(?:o|aron)|da|daba|lanza|throws?)(?: \\p{L}+){0,2} ${FAULT}|(?:el|la|the) (?:problema|causa|error|bug|fallo|problem|cause|issue|root cause)(?: \\p{L}+){0,3} (?:es|era|esta(?:ba)?|fue|is|was|comes|viene|venia)|causa raiz|root cause|fallaban?|se debia|was (?:failing|broken|caused)`), "problem"],
  [word("fallaron|fallan?|fallo|failed|fails|failing|se rompe|se rompio|crashe[ds]|crashes|broken|rot[oa]s?|rechaz(?:o|a|ado|ada)|rejected|timed out"), "failed"],
  [word(`${TESTS}(?: \\p{L}+| \\d+){0,4} (?:pas(?:an?|aron|o)|pass(?:es|ed|ing)?|verdes?|green|ok|correct[oa]s?|limpi[oa]s?|clean|bien|succe\\w+)|(?:pas(?:an?|aron|o)|pass(?:es|ed|ing)?)(?: \\p{L}+| \\d+){0,3} ${TESTS}|\\d+ (?:passed|passing|pasan|pasaron|aprobad[oa]s)|(?:todo|all|everything)(?: \\p{L}+)? (?:pasa|passes|pass|green|en verde)|verifique|verificad[oa]s?|comprobe|comprobad[oa]s?|validad[oa]s?|valide|verified|confirmed|validated`), "verified"],
  [word("(?:se )?(?:anadi(?:o|eron)?|agreg(?:ue|o|aron)|cambi(?:e|o|aron)|modifi(?:que|co|caron)|elimin(?:e|o|aron)|quite|quito|cre(?:e|o|aron)|movi(?:o|eron)?|renombr(?:e|o)|actualic(?:e|o)|actualizo|reemplac(?:e|o)|refactoric(?:e|o)|extraje|extrajo)|added|changed|updated|removed|created|moved|renamed|replaced|refactored|rewrote|extracted|introduced"), "changed"],
  [word("listos?|listas?|hecho|completad[oa]s?|terminad[oa]s?|implementad[oa]s?|implemente|done|completed?|finished|implemented|(?:ahora|ya) (?:si )?funcionan?|now works?|con exito|exitosamente|successfully"), "done"],
  [word("recomiendo|recomendacion(?:es)?|recomendad[oa]|sugiero|sugerencias?|conviene|convendria|deberias|i(?:'d)? (?:recommend|suggest)|recommend(?:ed|ation|ations)?|suggestions?|consider \\p{L}+ing|you should"), "advice"],
  [word("propongo|propuestas?|mi plan|el plan|proposal|i propose|my plan|the plan|voy a|vamos a|planeo|i(?:'ll| will)|planned"), "plan"],
  [/^(?:nota|note|por cierto|fyi|aparte|btw|by the way)(?![\p{L}])/u, "note"],
];

/** Of one sentence, with its code hidden. */
export function meaningOf(said: string): Said | null {
  // Between quotes there is a name, or what somebody else says.
  const text = flat(said).replace(/«[^»\n]{1,80}»|“[^”\n]{1,80}”|"[^"\n]{1,80}"/g, (one) => "\u00a7".repeat(one.length));
  const first = (rules: [RegExp, Meaning | null][]): Said | null | undefined => {
    for (const [rule, is] of rules) {
      const found = rule.exec(text);
      if (found) return is && { is, from: found.index, to: found.index + found[0].length };
    }
  };
  const early = first(RULES);
  // What is only supposed did not happen, but it can be a risk, or something to be careful with.
  const supposed = SUPPOSED.exec(text);
  const doubt = (at: number) => supposed !== null && supposed.index <= at;
  if (early && early.is !== "decision" && (doubt(early.from) || (MAY.test(text.slice(0, early.from)) && early.is !== "limit"))) return first(LATER) ?? null;
  if (early !== undefined) return early;
  const later = first(LATER);
  if (later !== undefined) return later;
  const fact = first(FACTS);
  if (!fact) return null;
  const open = /\?\s*$/.test(text) || doubt(fact.from) || MAY.test(text.slice(0, fact.from));
  return open && !["advice", "plan", "note"].includes(fact.is) ? null : fact;
}

/** What the title of a section says that its content is. */
const TITLES: [RegExp, Meaning | "end"][] = [
  [/decisi|pregunta|question|confirm|necesito de ti|need from you/, "decision"],
  [/pendient|falta|por hacer|siguiente|proximo|next|to-do|^todo$|remaining|pending/, "pending"],
  [/limitaci|limitation|sin (probar|comprobar)|not tested|untested|alcance/, "limit"],
  [/riesgo|risk|advertenc|warning|cuidado|ojo/, "risk"],
  [/(corregi|resuelt|solucionad|fixed|solved)/, "done"],
  [/fall(o|aron|an|idas)|fail|error/, "failed"],
  [/problema|problem|causa|cause|diagnostic|diagnosis|hallazgo|finding/, "problem"],
  [/valid|verific|prueba|test|comproba|check/, "verified"],
  [/cambi|modific|change|archivos|files|que hice|what i did/, "changed"],
  [/complet|hecho|done|listo/, "done"],
  [/recomend|sugeren|recommend|suggest/, "advice"],
  [/plan|propuesta|proposal/, "plan"],
  [/conclusi|resumen|summary|resultado|result|en breve|tl;?dr/, "end"],
];
export const titleOf = (title: string): Meaning | "end" | null => TITLES.find(([rule]) => rule.test(flat(title)))?.[1] ?? null;

export interface Mark extends Said {
  /** The block it is in, and there the words that say it. */
  block: number;
}

/** What each sentence of a block says. Code says nothing. */
export const saidIn = (block: Block) =>
  block.kind === "code" || block.kind === "heading" ? [] : sentences(block).map((one) => ({ ...one, meaning: meaningOf(one.said) }));

/** One mark for each block that has something to tell, and none in what only tells how things are. When there would be so many
 *  that none stands out, the ones of what asks for something, or went wrong, are the ones that stay. */
export function marksOf(doc: Doc): Mark[] {
  const all = doc.blocks.flatMap((block, at): Mark[] => {
    // A table has its own order, and a quote is of somebody else.
    if (block.kind === "table" || block.kind === "quote") return [];
    const found = saidIn(block).flatMap(({ from, meaning }) => (meaning && meaning.is !== "changed" ? [{ ...meaning, block: at, from: from + meaning.from, to: from + meaning.to }] : []));
    return found.sort((a, b) => ORDER.indexOf(a.is) - ORDER.indexOf(b.is)).slice(0, 1);
  });
  const many = all.length > 6 && all.length > doc.blocks.length / 2;
  return many ? all.filter((one) => ORDER.indexOf(one.is) <= ORDER.indexOf("limit")) : all;
}

/** Where to go: the first block of each thing somebody may be looking for. */
export function placesOf(doc: Doc, marks: Mark[]): Record<"warnings" | "pending" | "decisions" | "end", number[]> {
  const under = (...what: (Meaning | "end")[]) => doc.sections.filter((one) => what.includes(titleOf(one.title) as Meaning)).map((one) => one.at);
  const marked = (...what: Meaning[]) => marks.filter((one) => what.includes(one.is)).map((one) => one.block);
  const sorted = (...all: number[][]) => [...new Set(all.flat())].sort((a, b) => a - b);
  return {
    warnings: sorted(marked("risk", "warn", "failed"), under("risk", "failed")),
    pending: sorted(marked("pending"), under("pending")),
    decisions: sorted(marked("decision"), under("decision")),
    end: under("end"),
  };
}

/** What a sentence is taken for when it does not say it: what the title over it does. */
export function inherited(doc: Doc, at: number): Meaning | null {
  const section = sectionOf(doc, at);
  const is = section && titleOf(section.title);
  return is === "end" ? null : is;
}
