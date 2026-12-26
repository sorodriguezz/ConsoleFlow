# ConsoleFlow

Una terminal de escritorio para trabajar con varios proyectos y varios agentes a la vez. Abre directamente en tu shell,
con tu carpeta y tu rama. No pide cuenta, no envía estadísticas y no necesita ninguna IA para usarse a diario.

![Tres terminales en una ventana](docs/img/terminal-oscuro.png)

*Los proyectos, agentes y consumos de estas imágenes son inventados; la aplicación es la real.*

## Qué hace

**Es tu terminal.** Pestañas, divisiones en las dos direcciones, búsqueda, enlaces, ratón y programas de pantalla
completa. Cada comando queda marcado con su resultado y su duración: puedes saltar entre ellos, plegarlos, copiar solo la
salida o pasarle el último error al agente. Al volver a abrir recuperas carpetas y divisiones, y no se repite ningún comando.

**El prompt, sin instalar nada más.** Carpeta, rama, cambios, lo que tardó y lo que falló, en nueve estilos y cuatro juegos
de colores. Se elige mirando y se ordena arrastrando, en Ajustes → Prompt. Si ya tienes el tuyo (oh-my-posh, Starship o
uno propio) no lo toca, y nunca cambia tus archivos de configuración.

![Elegir el prompt](docs/img/prompt-oscuro.png)

**Tiene el proyecto al lado.** El panel de la derecha muestra los archivos, y se editan junto a la terminal, con colores,
búsqueda y aviso si otro programa cambió el archivo mientras tanto.

![Un archivo del proyecto junto a la terminal](docs/img/editor-oscuro.png)

**Y Git, sin salir de ahí.** En «Cambios» ves qué cambió línea por línea, eliges qué entra, confirmas, subes, bajas y
cambias de rama. También ves qué archivos tocó cada agente.

![Los cambios del proyecto, listos para confirmar](docs/img/cambios-oscuro.png)

**Solo muestra lo que tienes.** Sin agentes instalados no hay botones de agentes ni de consumo; sin Git, no hay «Cambios».
Al instalar uno, aparece solo.

**Trae Git si no lo tienes.** Si el equipo no tiene Git, ofrece descargarlo de GitHub a su propia carpeta. Lo comprueba
antes de usarlo y se quita desde Ajustes → Terminal.

**Te avisa cuando un agente te necesita.** La barra lateral muestra qué hace cada uno. Si pide permiso, `⌘⇧J` te lleva
ahí desde cualquier parte. Ves la acción exacta, la carpeta y el cambio, y decides.

![Claude Code pide permiso para ejecutar un comando](docs/img/permiso-oscuro.png)

**Muestra cuánto queda de tus suscripciones.** Los límites de Claude, Codex y Antigravity, cuándo se renuevan, y la
actividad por día, hora y modelo. Se lo pregunta a cada programa; no lee sus credenciales.

![Consumo de las suscripciones](docs/img/consumo-claro.png)

**Adjunta y mira lo que adjuntas.** Pega una captura o arrastra un archivo sobre un agente: entra en el mensaje que estás
escribiendo, igual que en su propia terminal, y debajo queda una miniatura. Pasa por encima para verla grande. No se envía
nada hasta que tú pulsas Intro.

![Una captura adjunta al mensaje para un agente](docs/img/adjuntar-claro.png)

**«Solo local».** Un interruptor que impide que la aplicación salga de tu equipo. Tampoco sube ni baja con Git desde
el panel. No alcanza a los comandos ni a los agentes que ejecutes en una terminal: esos usan la red por su cuenta.

Tema claro, oscuro, alto contraste y colores propios, por aplicación o por proyecto. En español e inglés.

## Instalar

Descarga el instalador de tu equipo desde [la última versión](https://github.com/sorodriguezz/ConsoleFlow/releases/latest):

| Equipo | Archivo |
|---|---|
| Mac con chip de Apple | `macos_arm64.dmg` |
| Mac con Intel | `macos_x64.dmg` |
| Windows | `windows_x64-setup.exe` |
| Windows en ARM | `windows_arm64-setup.exe` |

Todavía no está firmada con una cuenta de Apple ni de Microsoft, así que el sistema pregunta la primera vez. En Mac: Ajustes
del Sistema → Privacidad y seguridad → «Abrir igualmente». En Windows: «Más información» → «Ejecutar de todas formas».

La aplicación no busca ni instala actualizaciones.

## Primeros pasos

| Para | macOS | Windows y Linux |
|---|---|---|
| Buscar cualquier acción | `⌘K` | `Ctrl+Shift+K` |
| Dividir a la derecha | `⌘D` | `Ctrl+Shift+D` |
| Dividir hacia abajo | `⌘⇧D` | `Ctrl+Shift+S` |
| Iniciar un agente | `⌘⇧L` | `Ctrl+Shift+L` |
| Ir a la siguiente solicitud | `⌘⇧J` | `Ctrl+Shift+X` |
| Ver los archivos | `⌘⇧M` | `Ctrl+Shift+M` |
| Ver los cambios y Git | `⌘⇧G` | `Ctrl+Shift+G` |
| Adjuntar un archivo | `⌘⇧A` | `Ctrl+Shift+A` |

Todos se cambian en Ajustes → Atajos.

## Plataformas

«Compila» no quiere decir que se haya probado.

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

Qué puede hacer cada agente, y con qué se probó, está en [CAPACIDADES.md](docs/CAPACIDADES.md).

## Límites conocidos

- Que un agente está trabajando se sabe por el indicador que gira en su pantalla o en su título; si un programa no lo
  tiene o lo cambia, no se ve. De sus permisos y de lo que cambian solo avisa Claude Code, y solo si lo abres con «Nuevo
  agente».
- Subir y bajar usan la sesión de Git que ya tengas en el equipo. Si el servidor pide una contraseña, hazlo una vez en la
  terminal. «Bajar» solo avanza: si las dos partes cambiaron, se resuelve en la terminal.
- Quitar una miniatura no borra lo escrito: la ruta se borra en la terminal, como cualquier texto.
- El prompt se acorta para caber, pero uno ya dibujado no se rehace al estrechar la ventana.
- En reposo y con el teclado en la terminal gasta entre 1,4 % y 3,2 % de un núcleo; la meta era menos de 1 %. Sin el teclado, casi
  cero ([RENDIMIENTO.md](docs/RENDIMIENTO.md)).
- Al cerrar la aplicación terminan sus procesos. No hay reconexión.
- El editor crea, cambia y renombra archivos, pero no los borra. Abre texto de hasta 5 MB.
- De un DOCX se ven el texto y las tablas, no el diseño.
- En SSH y en contenedores no hay marcas por comando, salvo que ese shell las emita.
- Los permisos de los agentes se probaron con un programa simulado. Falta probarlos con los reales:
  [guía](docs/PRUEBAS-MANUALES.md).

## Desarrollo

Hace falta Node 22.12 o posterior, pnpm 12 y Rust estable. En Linux, además, los paquetes que instala
[`scripts/linux.Dockerfile`](scripts/linux.Dockerfile).

```sh
pnpm install --frozen-lockfile
pnpm tauri dev            # abre la aplicación y recarga la interfaz

pnpm typecheck
pnpm test                 # interfaz
pnpm test:rust            # terminales y procesos reales, permisos, archivos, Git
pnpm clippy && pnpm fmt:check && pnpm notices:check

pnpm desktop:build        # la aplicación con el puente de pruebas
pnpm test:desktop         # la aplicación de verdad, manejada desde fuera
pnpm pictures             # las imágenes de este documento
```

Las pruebas usan un perfil aparte, sin tus datos ni tu historial.

### Empaquetar

```sh
scripts/build-mac.sh aarch64-apple-darwin --bundles app,dmg       # Mac con Apple Silicon; x86_64-apple-darwin, con Intel
pnpm tauri build --bundles nsis                                   # en Windows, para ese equipo
pnpm artifacts aarch64-apple-darwin                               # los reúne en artifacts/ con su suma
pnpm smoke <ejecutable>                                           # abre, guarda, cierra y vuelve a abrir
pnpm linux arm64                                                  # paquetes de Linux, con Docker
```

Para publicar, sube a `main` con una versión nueva en `package.json`: GitHub verifica, compila los cuatro instaladores y los
publica, solo si todo pasa. Los de Linux salen al lanzar `build.yml` a mano. Para que el sistema no pregunte hacen falta una cuenta de Apple Developer (firma y notarización) y un certificado de firma en Windows.

### Medir

```sh
pnpm desktop:build:release
pnpm bench                # o una parte: start, keys, request, stress, idle
```

El método, los resultados y cómo compararla con Warp están en [RENDIMIENTO.md](docs/RENDIMIENTO.md).

## Más

- [Decisiones de arquitectura](docs/DECISIONES.md)
- [Dependencias](docs/DEPENDENCIAS.md) y [sus licencias](THIRD-PARTY-NOTICES.md)

Licencia [MIT](LICENSE).
