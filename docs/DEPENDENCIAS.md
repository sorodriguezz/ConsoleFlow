# Dependencias

Lo escribe `node scripts/third-party.mjs` a partir de `pnpm-lock.yaml` y `src-tauri/Cargo.lock`. Cuenta lo que
termina dentro de la aplicación, no las herramientas con que se compila.

| | Paquetes |
|---|---|
| Interfaz (npm) | 79 |
| Aplicación (crates, uniendo los seis destinos) | 532 |

## Licencias de la interfaz

| Licencia | Paquetes |
|---|---|
| MIT | 68 |
| OFL-1.1 | 7 |
| (MPL-2.0 OR Apache-2.0) | 1 |
| Apache-2.0 | 1 |
| Apache-2.0 OR MIT | 1 |
| ISC | 1 |

## Licencias de la aplicación

| Licencia | Paquetes |
|---|---|
| MIT OR Apache-2.0 | 225 |
| MIT | 122 |
| Apache-2.0 OR MIT | 72 |
| Zlib OR Apache-2.0 OR MIT | 20 |
| Unicode-3.0 | 18 |
| MIT/Apache-2.0 | 14 |
| Unlicense OR MIT | 9 |
| Apache-2.0 | 7 |
| BSD-3-Clause | 5 |
| MPL-2.0 | 5 |
| Apache-2.0 OR ISC OR MIT | 3 |
| Apache-2.0/MIT | 3 |
| ISC | 3 |
| MIT OR Apache-2.0 OR Zlib | 3 |
| Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | 2 |
| BSD-2-Clause OR Apache-2.0 OR MIT | 2 |
| BSD-3-Clause OR Apache-2.0 | 2 |
| CC0-1.0 OR MIT-0 OR Apache-2.0 | 2 |
| MIT OR Zlib OR Apache-2.0 | 2 |
| Unlicense/MIT | 2 |
| Zlib | 2 |
| (MIT OR Apache-2.0) AND Unicode-3.0 | 1 |
| 0BSD OR MIT OR Apache-2.0 | 1 |
| Apache-2.0 / MIT | 1 |
| Apache-2.0 AND ISC | 1 |
| Apache-2.0 AND MIT | 1 |
| BSD-2-Clause OR Apache-2.0 | 1 |
| BSD-3-Clause AND MIT | 1 |
| BSD-3-Clause/MIT | 1 |
| MIT OR BSD-3-Clause | 1 |

Ninguna queda fuera de la lista aceptada en `scripts/third-party.mjs`.

## Directas

Interfaz: @codemirror/autocomplete, @codemirror/commands, @codemirror/language, @codemirror/language-data, @codemirror/lint, @codemirror/lsp-client, @codemirror/search, @codemirror/state, @codemirror/view, @fontsource-variable/cascadia-code, @fontsource-variable/fira-code, @fontsource-variable/geist-mono, @fontsource-variable/jetbrains-mono, @fontsource-variable/roboto-mono, @fontsource-variable/source-code-pro, @fontsource/vt323, @lezer/highlight, @tauri-apps/api, @xterm/addon-fit, @xterm/addon-search, @xterm/addon-unicode11, @xterm/addon-webgl, @xterm/xterm, dompurify, lucide-react, marked, pdfjs-dist, react, react-dom, zustand.

Solo macOS: 39 crates. Solo Windows: 47. Solo Linux: 94.

## Dibujos

Las marcas (`src/lib/marks.ts`) de Claude, OpenAI y Gemini vienen de gilbarbara/logos, publicado como CC0; la de OpenCode está redibujada. Los nombres y las marcas son de sus dueños y solo dicen qué programa es cada uno.
