// Writes the table of docs/RENDIMIENTO.md from the raw results: node scripts/bench-table.mjs <before> <after>
import { readFileSync, writeFileSync } from "node:fs";

const [before, after] = process.argv.slice(2).map((name) => JSON.parse(readFileSync(new URL(`../docs/bench/${name}.json`, import.meta.url), "utf8")));
const file = new URL("../docs/RENDIMIENTO.md", import.meta.url);
const n = (value) => String(value).replace(".", ",");
const times = (one) => `${n(one.median)} · **${n(one.p95)}** · ±${n(one.deviation)}`;
const grew = (one) => { const [first, last] = [one.cycles[0], one.cycles.at(-1)]; return `${n(Math.round(first.total))} → ${n(Math.round(last.total))} MiB`; };
const ok = (yes) => (yes ? "cumple" : "**no cumple**");
const rows = [
  ["Arranque en caliente, ms", "p95 ≤ 750", (r) => times(r.start.warm), (r) => ok(r.start.warm.p95 <= 750)],
  ["Arranque en frío, ms", "p95 ≤ 1500", (r) => times(r.start.cold), (r) => ok(r.start.cold.p95 <= 1500)],
  ["Arranque con tu perfil, ms", "se registra", (r) => times(r.start.own), () => "—"],
  ["Tecla a eco en reposo, ms", "p95 ≤ 30", (r) => times(r.keys.rest.shown), (r) => ok(r.keys.rest.shown.p95 <= 30)],
  ["— ya procesada por el emulador, ms", "", (r) => times(r.keys.rest.parsed), () => "—"],
  ["Tecla a eco con otro panel imprimiendo, ms", "p95 ≤ 60", (r) => times(r.keys.printing.shown), (r) => ok(r.keys.printing.shown.p95 <= 60)],
  ["Solicitud de permiso a indicador, ms", "p95 ≤ 250", (r) => times(r.request), (r) => ok(r.request.p95 <= 250)],
  ["Estrés: líneas rotas, marcas fuera de lugar, terminales con teclas perdidas", "0 · 0 · 0", (r) => `${r.stress.linesBroken} · ${r.stress.marksOutOfPlace} · ${r.stress.terminalsWithLostInput}`, (r) => ok(r.stress.linesBroken + r.stress.marksOutOfPlace + r.stress.terminalsWithLostInput === 0)],
  ["Estrés: velocidad con las 8 a la vista", "se registra", (r) => `${n(r.stress.MiBps)} MiB/s`, () => "—"],
  ["Procesador en reposo, con el teclado en la terminal, % de un núcleo", "< 1", (r) => `${n(r.idle.cpuPercentOfOneCore.total)}${r.idle.cpuPercentOfOneCore.focus === undefined ? " (sin anotar si tenía el teclado)" : ""}`, (r) => ok(r.idle.cpuPercentOfOneCore.total < 1)],
  ["Procesador en reposo, sin el teclado en ella, % de un núcleo", "< 1", (r) => (r.idle.cpuWithoutKeyboard ? n(r.idle.cpuWithoutKeyboard.total) : "—"), (r) => ok(r.idle.cpuWithoutKeyboard.total < 1)],
  ["Memoria con una terminal (WebKit incluido)", "se registra", (r) => `${n(Math.round(r.idle.memoryMiB.one.total))} MiB`, () => "—"],
  ["Memoria por terminal más", "se registra", (r) => `${n(r.idle.memoryMiB.perTerminal)} MiB`, () => "—"],
  ["Memoria tras abrir y cerrar 100 terminales", "se registra", (r) => grew(r.idle), () => "—"],
  ["Terminales cerradas que siguen en memoria, de 100", "≤ 1", (r) => r.idle.closedStillInMemory ?? "—", (r) => ok(r.idle.closedStillInMemory <= 1)],
  ["Shells que quedan al cerrar y al salir", "0 · 0", (r) => `${r.idle.shellsLeftAfterClosing} · ${r.idle.shellsLeftAfterQuitting}`, (r) => ok(r.idle.shellsLeftAfterClosing + r.idle.shellsLeftAfterQuitting === 0)],
];
const table = ["Los tiempos son mediana · **p95** · desviación. Hay 30 muestras de cada arranque (15 con tu perfil) y de la solicitud, y 60 de cada eco.", "", "| | Meta | Antes | Después | |", "|---|---|---|---|---|", ...rows.map(([name, goal, show, says]) => `| ${name} | ${goal} | ${show(before)} | ${show(after)} | ${says(after)} |`)].join("\n");
const load = (r) => { const all = Object.values(r).flatMap((one) => [one.loadBefore, one.loadAfter]); return `${Math.round(Math.min(...all))} y ${Math.round(Math.max(...all))}`; };
const busy = `**El equipo no estuvo igual de libre las dos veces.** La carga, con 10 núcleos, fue de entre ${load(before)} en la primera medición\ny de entre ${load(after)} en la segunda. Los tiempos y la velocidad de las dos columnas no se pueden comparar entre sí: la mejora\nes sobre todo del equipo. Los cambios que sí son del programa están explicados más abajo.`;
const put = (text, name, value) => text.replace(new RegExp(`@@${name}@@|<!-- ${name} -->[\\s\\S]*?<!-- /${name} -->`), () => `<!-- ${name} -->\n${value}\n<!-- /${name} -->`);
writeFileSync(file, put(put(readFileSync(file, "utf8"), "TABLA", table), "CARGA", busy));
