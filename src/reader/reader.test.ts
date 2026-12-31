import { describe, expect, it } from "vitest";
import { plain, read, sentences } from "./document";
import { extract, GROUPS } from "./extract";
import { marksOf, meaningOf, placesOf, titleOf } from "./meaning";

const LONG = `# Resumen

Corregí el error de los totales. Los tests pasan.

## Cambios realizados

- Añadí \`src/errors/failed.ts\` con los casos.
- Moví la validación a \`check()\`:
  1. primero el total
  2. después la fecha

## Validación

| Suite | Resultado |
| --- | --- |
| unit | 192 pasaron |
| e2e | 2 fallaron |

\`\`\`ts
throw new Error("failed");
\`\`\`

## Pendientes

- Migrar los datos viejos.
- ¿Quieres que borre la tabla antigua?

> Cita: no perder datos

Ojo: la migración es irreversible.
`;

describe("the document", () => {
  it("has every word of the answer, in its order", () => {
    const doc = read(LONG);
    // Whatever is not a letter may be how it is written: the letters are what it says.
    const letters = (text: string) => text.replace(/^[ \t]*(?:```.*|\d+\.)/gm, "").replace(/[^\p{L}\p{N}]/gu, "");
    expect(letters(doc.blocks.map((block) => block.text).join(""))).toBe(letters(LONG));
    expect(doc.blocks.map((block) => block.kind)).toEqual(["heading", "text", "heading", "item", "item", "item", "item", "heading", "table", "code", "heading", "item", "item", "quote", "text"]);
    expect(doc.sections.map(({ title, at, end }) => [title, at, end])).toEqual([["Resumen", 0, 15], ["Cambios realizados", 2, 7], ["Validación", 7, 10], ["Pendientes", 10, 15]]);
  });
  it("takes for titles the ones that only are so for whoever wrote them", () => {
    const titled = read("Primero esto.\n\n**Cambios**\n\nuno\n\n**Pendiente:**\n\ndos **no** es\n\ntres");
    expect(titled.sections.map((one) => one.title)).toEqual(["Cambios", "Pendiente"]);
    expect(read("uno\n\ndos\n\ntres").sections).toEqual([]);
  });
  it.each(["", "   \n\n", "```ts\nsin cerrar", "| a | b\n| --", "**sin cerrar", "[x](", "<script>alert(1)</script>", "- \n-", "\x1b[31mrojo\x1b[0m"])("goes through what is not finished: %j", (text) => {
    expect(() => extract(read(text))).not.toThrow();
  });
  it("shows as it is written what looks like HTML", () => {
    expect(read("Usa <Suspense> y <b>esto</b> aquí").blocks[0].text).toBe("Usa <Suspense> y <b>esto</b> aquí");
    expect(plain("\x1b[1;31mrojo\x1b[0m\x07 y \x1b]8;;x\x07nada\r\nmás")).toBe("rojo y nada\nmás");
  });
  it("cuts by sentences and not by any point", () => {
    const cut = (text: string) => sentences({ text, said: text }).map((one) => one.text);
    expect(cut("Va en v1.2. Usa el paso 1. Luego sigue. ¿Vale? Sí")).toEqual(["Va en v1.2.", "Usa el paso 1. Luego sigue.", "¿Vale?", "Sí"]);
  });
});

describe("what a sentence says", () => {
  it.each([
    // Said, denied, supposed and put right.
    ["2 tests fallaron", "failed"],
    ["Hay 299 passed y 2 failed", "failed"],
    ["No pasan las pruebas de pago", "failed"],
    ["No pude compilar el módulo", "failed"],
    ["The build failed on Windows", "failed"],
    ["The tests did not pass", "failed"],
    ["I couldn't reproduce it", "failed"],
    ["No se encontraron errores", "verified"],
    ["Sin errores de tipos", "verified"],
    ["0 errores", "verified"],
    ["There were no errors", "verified"],
    ["No failures were found", "verified"],
    ["It no longer crashes", "verified"],
    ["Corregí el error de los totales", "done"],
    ["Fixed the bug in the parser", "done"],
    ["El error está sin corregir", "pending"],
    ["The bug is not fixed", "pending"],
    ["Si falla, vuelve a intentarlo", null],
    ["If the build fails, run it again", null],
    ["En caso de error, reinicia", null],
    ["Podría fallar con archivos grandes", "risk"],
    ["This may break older clients", "risk"],
    ["No hay riesgos", null],
    ["Todas las pruebas pasan", "verified"],
    ["All 192 tests pass", "verified"],
    ["192 pasaron", "verified"],
    ["No lo probé en Windows", "limit"],
    ["Sin probar en Linux", "limit"],
    ["This has not been tested on Windows", "limit"],
    ["No soporta archivos binarios", "limit"],
    ["Queda pendiente la migración", "pending"],
    ["Documentation is still missing; remaining: two pages", "pending"],
    ["¿Quieres que lo publique?", "decision"],
    ["Should I publish it?", "decision"],
    ["Necesito que confirmes el nombre", "decision"],
    ["Ojo con las rutas relativas", "warn"],
    ["La causa del fallo era el caché", "problem"],
    ["Encontré un error en el caché", "problem"],
    ["Añadí una prueba", "changed"],
    ["Renamed the module", "changed"],
    ["La función ya funciona", "done"],
    ["Te recomiendo subir la versión", "advice"],
    ["Propongo separar el módulo", "plan"],
    ["Nota: usa Node 22", "note"],
    // Only words of the subject, that say nothing.
    ["El manejo de errores está en otro módulo", null],
    ["The error handler lives in the core", null],
    ["El archivo tiene 40 líneas", null],
    ["El botón «falló» está a la derecha", null],
    ["No hace falta reiniciar", null],
    ["Abre §§§§§§§§ para verlo", null],
  ])("%s → %s", (text, is) => expect(meaningOf(text)?.is ?? null).toBe(is));

  it("points at the words that say it", () => {
    const text = "Al final, dos tests fallaron ayer";
    const said = meaningOf(text);
    expect(said && text.slice(said.from, said.to)).toBe("fallaron");
    expect(meaningOf("Ésa ya está ✅ 😀 y todo está listo")).toMatchObject({ is: "done" });
  });
  it("does not take code for what it says, nor marks everything", () => {
    const doc = read(LONG);
    const marks = marksOf(doc).map((one) => [doc.blocks[one.block].text.slice(0, 12), one.is]);
    expect(marks).toEqual([["Corregí el e", "verified"], ["¿Quieres que", "decision"], ["Ojo: la migr", "risk"]]);
    const all = read(Array.from({ length: 12 }, (_, i) => `- El ${i} está listo`).concat("- Uno falló").join("\n"));
    expect(marksOf(all)).toMatchObject([{ is: "failed" }]);
  });
  it("knows where to go", () => {
    const doc = read(LONG);
    expect(placesOf(doc, marksOf(doc))).toEqual({ warnings: [14], pending: [10], decisions: [12], end: [0] });
    expect([titleOf("Próximos pasos"), titleOf("What failed"), titleOf("Errores corregidos"), titleOf("Diseño")]).toEqual(["pending", "failed", "done", null]);
  });
});

describe("the extract", () => {
  it("is made of its own sentences, each with its block", () => {
    const doc = read(LONG);
    const found = extract(doc);
    expect(found.main).toEqual({ text: "Corregí el error de los totales.", block: 1 });
    for (const { all } of found.groups) for (const one of all) expect(doc.blocks[one.block].text).toContain(one.text);
    expect(Object.fromEntries(found.groups.map(({ id, all }) => [id, all.map((one) => one.text)]))).toEqual({
      decisions: ["¿Quieres que borre la tabla antigua?"],
      failed: ["e2e · 2 fallaron"],
      risks: ["Ojo: la migración es irreversible."],
      pending: ["Migrar los datos viejos.", "Cita: no perder datos"],
      done: ["Corregí el error de los totales."],
      changed: ["Añadí src/errors/failed.ts con los casos.", "Moví la validación a check():", "primero el total", "después la fecha"],
      verified: ["Los tests pasan."],
    });
    expect(found.groups.map((one) => one.id)).toEqual(GROUPS.filter((id) => found.groups.some((one) => one.id === id)));
    expect(found.apart).toBe(2);
  });
  it("does not hide what is wrong under a good title", () => {
    const found = extract(read("## Hecho\n\n- Listo el pago\n- Falló el envío\n- Sin probar en Windows"));
    expect(found.groups.map((one) => [one.id, one.all.length])).toEqual([["failed", 1], ["limits", 1], ["done", 1]]);
  });
  it("is quick with a very long one", () => {
    const text = LONG.repeat(400);
    const start = performance.now();
    const doc = read(text);
    marksOf(doc);
    extract(doc);
    const took = performance.now() - start;
    console.log(`${Math.round(text.length / 1024)} KB in ${Math.round(took)} ms`);
    expect(took).toBeLessThan(4000);
  });
});
