# Reader Mode

Al terminar un agente, su respuesta final se puede leer con letra de texto, títulos, tablas y código en color, en vez de como
texto de terminal. Está **apagado al instalar**. No cambia los mensajes que envías, no gasta tokens y no llama a ninguna IA.

## Cómo se usa

1. Ajustes → Terminal → **Reader Mode** → «Usar Reader Mode».
2. Cuando un agente termina, arriba de su terminal se enciende un solo botón: **Leer**. Mientras lees dice **Terminal**, y vuelve.
3. Al leer, arriba se cambia entre Mejorada, Guiada y Resumen. En **⋯** están copiar la respuesta original, qué hacer al terminar en esa
   sesión y las preferencias. El mismo menú sale con el botón derecho en «Leer».

| Modo | Qué hace |
|---|---|
| Original | La terminal, como siempre |
| Lectura mejorada | El texto completo, con sus palabras y en su orden. Índice, búsqueda, secciones que se pliegan y etiquetas en lo importante |
| Lectura guiada | Lo mismo, un bloque cada vez. Se avanza con las flechas o pulsando un párrafo; nunca solo |
| Resumen rápido | Frases literales, agrupadas: decisiones, fallos, riesgos, pendientes… Cada una lleva a su sitio en la respuesta |
| Automático | Lectura mejorada solo si la respuesta es larga; el límite se elige |

| | |
|---|---|
| ![Original](img/reader/original.png) | ![Lectura mejorada](img/reader/mejorada.png) |
| ![Lectura guiada](img/reader/guiada.png) | ![Resumen rápido](img/reader/resumen.png) |

![Los ajustes, con vista previa](img/reader/ajustes.png)

Teclas: `⌘⌥R` (`Alt+Shift+R` fuera del Mac) entra y sale; `/` busca; `⌥↑` y `⌥↓` van de título en título; `↑` y `↓` de bloque en
bloque en la guiada; `Esc` sale de la guiada y, otra vez, vuelve a la terminal.

**También sirve con una respuesta ya terminada.** Al encenderlo busca la última de cada agente que esté parado, aunque lo hayas escrito
en un shell. Con «Original», que es como viene, solo se enciende el botón: pulsa «Leer». Si no la encuentra, lo dice.

Lo que escribes sigue a la vista bajo la respuesta. Al enviar, o cuando el agente trabaja o pide permiso, se ve solo la terminal.

**Cuando no se sabe cuál es la respuesta**, o con otro agente, selecciona el texto en la terminal y elige «Leer la selección» en
el menú contextual. Se muestra como selección, no como respuesta final.

## De dónde sale cada respuesta

| | Claude Code | Codex CLI | Antigravity CLI | OpenCode | Gemini CLI | Otros y SSH |
|---|---|---|---|---|---|---|
| Saber que terminó | hook `Stop`; escrito en un shell, por su pantalla | por su pantalla | por su pantalla | por su pantalla | por su pantalla | — |
| Respuesta final | registro `.jsonl`, `stop_reason: end_turn` | registro `rollout`, `task_complete` | `transcript_full.jsonl`, lo último del turno | sin adaptador | sin adaptador | no |
| Formato | Markdown entero | Markdown entero | Markdown entero | — | — | — |
| Saber cuál es la suya | por identificador; en un shell, por carpeta y pantalla | por carpeta y pantalla | por carpeta y pantalla | — | — | — |
| Leer una selección | sí | sí | sí | sí | sí | sí |
| Probado con | simulado, y la lectura de registros reales | la lectura de registros reales | la lectura de registros reales | no está instalado | no está instalado | selección en un shell |

Esos registros son de cada programa y no están documentados como interfaz: una versión nueva puede cambiarlos. Entonces no
aparece la respuesta, y la terminal sigue igual.

Cuando el agente no dice su identificador, valen solo las conversaciones de esa carpeta con una respuesta posterior al comienzo del
turno, y el final de esa respuesta tiene que estar en la pantalla de esa terminal. Si queda más de una, no se elige ninguna.

## Cómo está hecho

```text
Agente ── PTY ──> terminal (sin cambios)
   └── su propio registro
            └─> answers.rs ──> reader/state.ts ──> document.ts ──> paint.ts, meaning.ts, extract.ts ──> Reader.tsx
                (solo lee)     (texto original)     (estructura)    (vista, marcas, extracto)
```

| Archivo | De qué se ocupa |
|---|---|
| `src-tauri/src/answers.rs` | Leer las respuestas finales de cada agente |
| `src/reader/state.ts` | Cuándo buscarlas, de qué terminal son y cómo se muestra cada una |
| `src/reader/document.ts` | Markdown a bloques, secciones y frases |
| `src/reader/meaning.ts` | Qué dice cada frase: niega, supone, falló, está pendiente |
| `src/reader/extract.ts` | El resumen, con frases literales |
| `src/reader/paint.ts` | El HTML, limpio |
| `src/reader/Shell.tsx`, `Reader.tsx` | Los botones; la vista, que se carga al usarla |
| `src/reader/Settings.tsx`, `Trial.tsx` | Los ajustes con vista previa; la prueba de lectura |

- **El original no se toca.** El texto recibido se guarda aparte en memoria, y es lo que se copia. Las etiquetas son atributos del HTML:
  ni se seleccionan ni se copian con el texto.
- **Manda lo más concreto**: lo elegido para una respuesta, después lo de su sesión y después lo general. El modo de la sesión se
  recuerda al reabrir; el de una respuesta suelta, no.
- **La respuesta no es de fiar.** Lo que parece HTML se ve escrito. No hay estilos, scripts ni imágenes, y un enlace se abre solo al pulsarlo.
- **Si algo falla al mostrarla**, un aviso lo dice y queda la terminal.
- **Sin colores solos.** Cada etiqueta lleva un signo y una palabra. Hay una paleta para daltonismo y otra sin color.

## Qué cuesta

En un MacBook Air M4, con la compilación de desarrollo salvo donde se dice. `BENCH=1` en `tests/desktop/reader.test.ts` lo repite.

| | |
|---|---|
| Imprimir 300.000 líneas, apagado y encendido (mediana de 6) | 410 ms y 409 ms |
| Desde que Claude (simulado) dice que terminó hasta que se enciende su botón (mediana de 10) | 3 ms; la peor, 9 ms |
| Abrir una respuesta de 128 KB: primeros bloques | 24 ms |
| — la pausa más larga mientras se pinta entera (1.680 bloques) | 24 ms |
| Leer el registro real de Claude, de 32 MB (optimizada, fuera del hilo de la ventana) | 18 ms |
| Leer los de Codex y Antigravity (optimizada) | 2 ms y menos de 1 ms |

No se han medido el procesador en reposo ni la memoria. Apagado, no se lee ningún registro.

## Comparar los modos

En los mismos ajustes, «Prueba de lectura» muestra cuatro respuestas de ejemplo, una por modo, con tres preguntas cada una. Anota el tiempo,
los aciertos, el esfuerzo percibido y lo que tardó en pintarse. Se queda en este equipo y se puede copiar o borrar.

**Todavía no hay datos de personas.** Los trabajos sobre señalización, búsqueda de información y carga cognitiva en que se apoya el diseño no
demuestran que esto ayude: habría que medirlo.

## Lo que no hace

- **No hay resúmenes con IA.** ConsoleFlow no guarda claves ni habla con modelos ([decisión 18](DECISIONES.md)), así que tampoco hay un ajuste
  para permitirlos.
- El resumen reconoce español e inglés y puede dejar frases fuera; dice cuántas. En otros idiomas la lectura funciona, pero casi no habrá
  etiquetas.
- Las etiquetas salen de reglas, no de entender el texto: alguna puede faltar o sobrar. Se apagan por separado.
- Se leen las 30 últimas respuestas de la conversación, en los últimos 8 MB de su registro.
- Dos agentes de la misma carpeta escritos a mano en un shell, con el mismo final de respuesta, no se distinguen.
- Windows y Linux: el código es común, pero no se ha probado allí.
