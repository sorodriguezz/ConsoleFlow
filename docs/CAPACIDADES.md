# Capacidades por agente

«Sí» quiere decir que está implementado. La última columna dice **con qué se probó**: una prueba con un programa
simulado demuestra que ConsoleFlow cumple su parte, no que el producto real responda igual.

## Agentes de línea de comandos

| | Claude Code | Codex CLI | OpenCode | Antigravity CLI | Gemini CLI | Uno propio |
|---|---|---|---|---|---|---|
| En una terminal | sí | sí | sí | sí | sí | sí |
| Recibe la primera tarea | sí | sí | sí | — | — | — |
| Avisos de permiso con identificador, en terminal | sí, por hooks | no | no | no | no | no |
| Qué hace y qué archivos cambió | sí | no | no | no | no | no |
| Continuar la conversación al reabrir | la misma | la última de la carpeta | la última | la última | la última | no |
| Elegir una conversación anterior | sí | sí | no | sí | no | no |
| Varias cuentas | sí | sí | no | no: guarda una por equipo | no | no |
| Avisar de una versión nueva | sí | sí | sí | sí | sí | no |
| Leer su respuesta final en [Reader Mode](READER.md) | sí | sí | solo una selección | sí | solo una selección | solo una selección |
| Límites de la suscripción | sí | sí | no los publica | sí | no los publica | no |
| Actividad (tokens y tiempo) | sí | sí | no | no | no | no |
| Probado con (hasta 0.1.1) | simulado; el real, solo límites, registros y cómo lee lo adjunto | el real, solo límites y registros | sin probar | el real, solo límites | sin instalar | — |

Continuar se probó con un Claude simulado; las opciones de los reales se leyeron en su ayuda (Claude Code 2.1.358, Codex
0.180.0, OpenCode 2.6.7 y Antigravity 1.6.4), y las de Gemini no, porque no está instalado aquí. De dónde sale cada versión
sí se comprobó con las respuestas reales.

Lo que falta por probar con los programas reales está en [PRUEBAS-MANUALES.md](PRUEBAS-MANUALES.md): requiere usar tus
cuentas.

## Archivos

Se pueden adjuntar a un agente todos: recibe la ruta y él decide qué hacer. Lo que cambia es cómo se ven aquí.

| | Ver |
|---|---|
| PNG, JPEG, WebP, GIF, BMP, ICO, TIFF | miniatura, y en grande con zoom; las del proyecto, en una pestaña del editor |
| AVIF, HEIC, JPEG XL | en grande, si el sistema sabe dibujarlos; sin miniatura |
| SVG | como dibujo, como código o ambos, sin ejecutar nada |
| PDF | páginas, búsqueda y zoom; los del proyecto, en una pestaña |
| HTML | la página, su código o ambos, con sus estilos e imágenes del proyecto; sin red. Sus scripts se ejecutan si lo pides, aislados (en Windows no). Completa, en el navegador |
| Markdown | con formato, como código o ambos; no pide nada a otros servidores |
| CSV, TSV | como tabla, como texto o ambos |
| Texto, código, JSON | sí; los del proyecto se abren en el editor |
| DOCX | texto y tablas; no su diseño |
| Otros | no; abrir fuera |
