# Desarrollo

Cómo se compila, se prueba y se publica ConsoleFlow. Qué ofrece está en el [README](../README.es.md).

## Preparar y probar

Hace falta Node 22.12 o posterior, pnpm 12 y Rust estable. En Linux, además, los paquetes que instala
[`scripts/linux.Dockerfile`](../scripts/linux.Dockerfile).

```sh
pnpm install --frozen-lockfile
pnpm tauri dev            # abre la aplicación y recarga la interfaz

pnpm typecheck
pnpm test                 # interfaz
pnpm test:rust            # terminales y procesos reales, permisos, archivos, Git
pnpm clippy && pnpm fmt:check && pnpm notices:check

pnpm desktop:build        # la aplicación con el puente de pruebas
pnpm test:desktop         # la aplicación de verdad, manejada desde fuera
pnpm pictures             # las imágenes de los README, en inglés y en español (macOS, con una pantalla Retina)
```

`pnpm tauri dev` guarda sus datos en su propia carpeta, `dev.sorodriguezz.consoleflow.dev`, al lado de la de la aplicación instalada,
y las dos pueden estar abiertas a la vez. Empieza vacía. Si compartieran los datos, la de desarrollo podría pasarlos a un formato
que la instalada aún no entiende. Con `CONSOLEFLOW_DATA_DIR` se elige otra carpeta.

Las pruebas usan un perfil aparte, sin tus datos ni tu historial. Las de los servidores no llaman a ninguno: con
`CONSOLEFLOW_TEST_SSH`, que solo existe con el puente de pruebas, usan el `ssh`, el `scp` y el `config` de una carpeta.
Con `CONSOLEFLOW_TEST_LANG` se hace lo mismo con los servidores de lenguaje: solo se ven los de esa carpeta.

### Empaquetar

```sh
scripts/build-mac.sh aarch64-apple-darwin --bundles app,dmg       # Mac con Apple Silicon; x86_64-apple-darwin, con Intel
pnpm tauri build --bundles nsis                                   # en Windows, para ese equipo
pnpm artifacts aarch64-apple-darwin                               # los reúne en artifacts/ con su suma
pnpm smoke <ejecutable>                                           # abre, guarda, cierra y vuelve a abrir
pnpm linux arm64                                                  # paquetes de Linux, con Docker
```

Para publicar, sube a `main` con una versión nueva en `package.json` y la misma en `src-tauri/Cargo.toml` (una prueba lo comprueba): GitHub compila los cuatro instaladores,
abre cada uno una vez y los publica. **No pasa las pruebas**: pásalas antes de subir, o lanza «Verificación» a mano. Los de Linux salen al lanzar `build.yml` a mano. Para que el sistema no pregunte hacen falta una cuenta de Apple Developer (firma y notarización) y un certificado de firma en Windows.

### La clave de las actualizaciones

Una aplicación instalada solo acepta una versión firmada con esta clave. La mitad pública está en `src-tauri/tauri.conf.json`;
la privada, en `~/.tauri/consoleflow.key`, fuera del proyecto y sin contraseña.

- **Guarda una copia en un lugar seguro.** Si se pierde, las que ya están instaladas no aceptarán ninguna versión más y habrá que
  instalarla a mano.
- **No la subas al repositorio.** Quien la tenga puede publicar versiones que la aplicación aceptaría.

GitHub la necesita como el secreto `TAURI_SIGNING_PRIVATE_KEY`. Sin él, «Publicar» se detiene antes de compilar y lo dice.

### Medir

```sh
pnpm desktop:build:release
pnpm bench                # o una parte: start, keys, request, stress, idle
```

El método, los resultados y cómo compararla con Warp están en [RENDIMIENTO.md](RENDIMIENTO.md).

## Plataformas

ConsoleFlow es para macOS y Windows, en ARM y en Intel/AMD.

| | Se instala y abre | Terminal | Se ve bien | Notificaciones |
|---|---|---|---|---|
| macOS ARM64 | sí, en un M4 con macOS 27.3 | probada | sí, en la pantalla real | pendiente |
| macOS x86_64 | sí, en un Mac con Intel de GitHub | pendiente | pendiente | pendiente |
| Windows x86_64 | sí, en un Windows Server 2025 de GitHub | probada ahí, sin nadie delante | pendiente | pendiente |
| Windows ARM64 | sí, en un Windows 11 de GitHub | probada ahí, sin nadie delante | pendiente | pendiente |

Los instaladores se hacen en GitHub Actions, cada uno en su propia arquitectura, y antes de publicarse se instalan y se abren.
En Windows se prueban PowerShell 7 y 5.1, cmd, Git Bash, el editor, Git y los permisos de un agente simulado; falta usarla en
un equipo de verdad. También hay paquetes de Linux, que se prueban pero no se publican.

Las notificaciones nativas están hechas, pero hay que pulsar una en un equipo real para darlas por probadas.

Qué puede hacer cada agente, y con qué se probó, está en [CAPACIDADES.md](CAPACIDADES.md).

## Límites conocidos

- Que un agente está trabajando se sabe por el indicador que gira en su pantalla o en su título; si un programa no lo
  tiene o lo cambia, no se ve. De sus permisos y de lo que cambian solo avisa Claude Code, y solo si lo abres con «Nuevo
  agente».
- Subir y bajar usan la sesión de Git que ya tengas en el equipo. Si el servidor pide una contraseña, hazlo una vez en la
  terminal. «Bajar» solo avanza: si las dos partes cambiaron, se resuelve en la terminal.
- Quitar una miniatura borra su `[Image #1]` o su ruta si se ve en pantalla; si el mensaje es más alto que el panel, se borra a mano.
- El prompt se acorta para caber, pero uno ya dibujado no se rehace al estrechar la ventana.
- En reposo y con el teclado en la terminal gasta entre 1,4 % y 3,2 % de un núcleo; la meta era menos de 1 %. Sin el teclado, casi
  cero ([RENDIMIENTO.md](RENDIMIENTO.md)).
- Al salir de la aplicación terminan sus procesos; al cerrar la ventana, no. No hay reconexión: lo que se retoma es la conversación del agente.
- Las imágenes de un servidor no se ven en el editor, ni las que nombra un Markdown suyo. HEIC y JPEG XL dependen de lo que sepa dibujar el sistema.
- Una imagen ya enviada se puede volver a ver desde su `[Image #1]` hasta que se cierra el panel.
- El editor abre texto de hasta 5 MB.
- De un DOCX se ven el texto y las tablas, no el diseño.
- En SSH y en contenedores no hay marcas por comando ni sugerencias, salvo que ese shell emita las marcas.
- Los archivos de un servidor están probados con un `sshd` en el mismo Mac y con guiones de Bash y Dash. Falta un servidor Linux real y Windows.
- De los servidores de lenguaje solo se ha probado `clangd`; los demás hablan el mismo protocolo, pero falta usarlos.
- Los permisos de los agentes se probaron con un programa simulado. Falta probarlos con los reales:
  [guía](PRUEBAS-MANUALES.md).

## Más

- [Decisiones de arquitectura](DECISIONES.md)
- [Reader Mode](READER.md)
- [Dependencias](DEPENDENCIAS.md) y [sus licencias](../THIRD-PARTY-NOTICES.md)
