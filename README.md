# ConsoleFlow

Una terminal de escritorio para trabajar con varios proyectos y varios agentes a la vez. Abre directamente en tu shell,
con tu carpeta y tu rama. No pide cuenta, no envía estadísticas y no necesita ninguna IA para usarse a diario.

![Tres terminales en una ventana](docs/img/terminal-oscuro.png)

*Los proyectos, agentes y consumos de estas imágenes son inventados; la aplicación es la real.*

## Qué hace

**Es tu terminal.** Pestañas, divisiones en las dos direcciones, búsqueda, enlaces, ratón y programas de pantalla
completa. Cada comando queda marcado con su resultado y su duración: puedes saltar entre ellos, plegarlos, copiar solo la
salida, filtrar sus líneas o pasarle el último error al agente. En una salida larga, el comando que la imprimió se queda arriba. Al volver a abrir recuperas carpetas, divisiones y lo que mostraba cada terminal, y no se repite ningún comando.

**Te ayuda mientras escribes.** Sugiere en gris lo último que ejecutaste y empieza igual (`→` lo acepta), ofrece con `Tab` lo que
sigue en `git`, `docker`, `npm` y otros, colorea el comando y, si te equivocas, propone el correcto. Nunca ejecuta nada por ti.
Guarda los comandos que repites, con huecos como `{{puerto=8080}}`, y escribe en varias terminales a la vez.

**El prompt, sin instalar nada más.** Carpeta, rama, cambios, lo que tardó y lo que falló, en doce estilos y dieciséis juegos
de colores, uno de ellos el tuyo. Se elige mirando y se ordena arrastrando, en Ajustes → Prompt. Si ya tienes el tuyo (oh-my-posh, Starship o
uno propio) no lo toca, y nunca cambia tus archivos de configuración.

![Elegir el prompt](docs/img/prompt-oscuro.png)

**Tiene el proyecto al lado.** El panel de la derecha muestra los archivos, y se editan junto a la terminal, con colores
y aviso si otro programa cambió el archivo mientras tanto. La búsqueda encuentra archivos y carpetas, también los ocultos,
y con `⌥⌘F` busca dentro de ellos.

![Un archivo del proyecto junto a la terminal](docs/img/editor-oscuro.png)

**El editor sabe de tu lenguaje.** Si tienes instalado su servidor (`typescript-language-server`, `pyright`, `rust-analyzer`,
`gopls`, `clangd`…), marca los errores, completa, va a la definición, dice dónde se usa un nombre y lo cambia en todo el proyecto.
Pregunta antes de usarlo en cada proyecto. Los que faltan, con su comando para instalarlos, están en Ajustes → Editor.

**Y Git, sin salir de ahí.** En «Cambios» ves qué cambió línea por línea, eliges qué entra, confirmas, subes, bajas y
cambias de rama. También ves qué archivos tocó cada agente. En «Historial» está lo que hizo cada confirmación, de todo o de un
solo archivo, y puedes deshacer la última mientras no la hayas subido.

**Revisas a tu agente como a un compañero.** Pulsa el número de una línea del cambio, escribe qué debería ser distinto y
pásale todos los comentarios juntos. Quedan escritos en su mensaje; tú decides cuándo enviarlos.

![Los cambios del proyecto, listos para confirmar](docs/img/cambios-oscuro.png)

**Cada agente en su propia copia, de principio a fin.** Inicia un agente en una copia aparte del proyecto, revisa todo lo
que hizo frente a la rama principal, intégralo, abre un PR (GitHub, GitLab, Bitbucket o Azure DevOps) y quita la copia
cuando termines. Si dos ramas chocan, no se toca nada.

**Sigues donde ibas.** Al reabrir la aplicación, cada agente te ofrece continuar la conversación que tenía o empezar otra.

**Solo muestra lo que tienes.** Sin agentes instalados no hay botones de agentes ni de consumo; sin Git, no hay «Cambios».
Al instalar uno, aparece solo.

**Trae Git si no lo tienes.** Si el equipo no tiene Git, ofrece descargarlo de GitHub a su propia carpeta. Lo comprueba
antes de usarlo y se quita desde Ajustes → Agentes y Git.

**Tus servidores, a un clic.** Escribe `usuario@servidor` o elige uno de tu `~/.ssh/config`, y guárdalo con su puerto, su clave,
sus túneles o el equipo por el que se pasa. Quedan en la barra lateral, junto a tus proyectos. Suelta un archivo sobre la
sesión para subirlo, y bájalo desde su menú. Si se corta, vuelves con un botón. En el panel de la
derecha están los archivos y los cambios de Git del servidor, y se editan como los de tu equipo. Usa el `ssh` de tu equipo y no guarda contraseñas.
Con `tmux` en el servidor, lo que corre allí puede seguir aunque se corte la conexión, y al volver lo encuentras igual.

**Te avisa cuando un agente te necesita.** La barra lateral muestra la rama de cada proyecto y, por sesión, qué hace o qué
hizo por última vez y en qué puerto escucha tu servidor. Si un agente pide permiso, `⌘⇧J` te lleva
ahí desde cualquier parte. Ves la acción exacta, la carpeta y el cambio, y decides.

![Claude Code pide permiso para ejecutar un comando](docs/img/permiso-oscuro.png)

**Muestra cuánto queda de tus suscripciones.** Los límites de Claude, Codex y Antigravity, cuándo se renuevan, y la
actividad por día, hora y modelo. Se lo pregunta a cada programa; no lee sus credenciales.

![Consumo de las suscripciones](docs/img/consumo-claro.png)

**Adjunta y mira lo que adjuntas.** Pega una captura o arrastra un archivo sobre un agente: entra en el mensaje que estás
escribiendo, igual que en su propia terminal, y debajo queda una miniatura. Pasa por encima para verla grande; con
su ✕ la quitas también del mensaje, y si borras su `[Image #1]` se va sola. Una vez enviada, pasa por encima de ese texto o
púlsalo para volver a verla. No se envía nada hasta que tú pulsas Intro.

![Una captura adjunta al mensaje para un agente](docs/img/adjuntar-claro.png)

**Te dice cuándo hay algo nuevo.** Una vez al día mira si salió otra versión de ConsoleFlow o de los agentes que tengas
instalados, y solo de esos. Con «Actualizar», ConsoleFlow se descarga, se instala y vuelve a abrirse; si hay algo en marcha,
pregunta antes. Sin que lo pulses no instala nada. Se apaga en Ajustes → General.

**Cierra la ventana y todo sigue.** Las terminales y los agentes continúan en segundo plano, y te avisa si uno te necesita.
En Mac vuelves desde el Dock; en Windows, desde el icono junto al reloj. En Linux la ventana se minimiza. Si prefieres
que cerrar sea salir, se cambia en Ajustes → General.

**Reabre lo que cerraste.** `⌘⇧T` trae la última terminal, y «Terminales cerradas», junto a Ajustes, las demás, también otro día: en su carpeta y con lo
que mostraba, sin ejecutar nada otra vez.

**Guarda tus prompts.** Con huecos para lo que cambia, como `{{archivo}}`. Se quedan escritos en el mensaje del agente y los envías tú.

**Programa lo que se repite.** Un comando, algo en un servidor (con `tmux` o sin él) o un agente con su tarea: una vez, a una hora o cada tantos
segundos, minutos u horas. Corre en segundo plano, con su terminal para verlo cuando quieras, y te avisa si falla. ConsoleFlow tiene que estar
abierto, aunque sea con la ventana cerrada.

**Usa claves sin enseñarlas.** Guarda una clave o una contraseña en el llavero del sistema y dale al agente solo su nombre. Cada comando
que la pide te muestra qué va a ejecutar, y si el valor aparece en la salida se ve como `••••`.

**Dicta en vez de escribir, en Mac.** El micrófono junto a los avisos, o `⌘⇧U`, escribe lo que dices en la terminal, en el agente o en el campo donde
estés. Lo reconoce macOS en tu equipo, tu voz no sale de él, y eliges con qué micrófono. Nunca pulsa Intro.

**A tu gusto.** Temas oscuros, claros, Amoled y neón, y puedes poner el fondo de uno con los colores de otro. Seis fuentes incluidas, además de
las de tu equipo. También alto contraste, y colores por aplicación o por proyecto.

En inglés y en español: se abre en
inglés, y se cambia en Settings → General → Language.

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
| Buscar dentro de los archivos | `⌥⌘F` | `Alt+Shift+F` |
| Mis comandos | `⌘⇧S` | `Alt+Shift+S` |
| Mis prompts | `⌥⌘P` | `Alt+Shift+P` |
| Reabrir la última terminal cerrada | `⌘⇧T` | `Ctrl+Shift+Z` |
| Escribir en todas las terminales | `⌥⌘I` | `Alt+Shift+I` |
| Ir a la definición, dónde se usa, cambiar el nombre | `F12`, `⇧F12`, `F2` | `F12`, `Shift+F12`, `F2` |
| Seleccionar en el comando (con `⌥`, por palabras) | `⇧` + flechas | `Shift` + flechas |
| Llevar el cursor a otra parte de lo que escribes | clic | clic |
| Borrar lo que seleccionaste, también con el ratón | `⌫` | `Retroceso` |
| Adjuntar un archivo | `⌘⇧A` | `Ctrl+Shift+A` |
| Dictar: un toque, o mantenerlo mientras hablas | `⌘⇧U` | — |

Se cambian en Ajustes → Atajos, menos los del editor (`F12`, `F2`).

Para abrir una terminal con otro shell (Bash, PowerShell…), pulsa la flecha junto al `+` de las pestañas o de un proyecto. Desde
ahí también se cambia el que se abre siempre, y se conecta con un servidor.

## Bueno saberlo

- De los permisos que pide un agente y de lo que cambia solo avisa Claude Code, y solo si lo abres con «Nuevo agente». De
  los demás se ve cuándo trabajan y cuándo terminan.
- Subir y bajar usan la sesión de Git que ya tengas en el equipo. Si el servidor pide una contraseña, hazlo una vez en la
  terminal.
- Cerrar la ventana no detiene nada; **salir** (`⌘Q`) sí, y también apagar o reiniciar el equipo. Antes de salir pregunta si
  hay algo en marcha.
- Con un servidor se habla por SSH. No hay Telnet ni puerto serie. En su sesión no se marcan los comandos ni hay sugerencias, y sus
  archivos no tienen la ayuda del lenguaje. Desde Windows, ver sus archivos necesita que entres con una clave SSH, no con contraseña.
- Lo que borras en Archivos va a la Papelera. En un servidor no hay: ahí se borra del todo, y se avisa antes.

Qué ofrece cada agente está en [CAPACIDADES.md](docs/CAPACIDADES.md). Si quieres compilarla o colaborar, empieza por
[DESARROLLO.md](docs/DESARROLLO.md).

Licencia [MIT](LICENSE).
