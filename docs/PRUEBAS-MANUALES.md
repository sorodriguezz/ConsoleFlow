# Pruebas a mano

Lo que las suites no pueden dar por probado, porque necesita tus cuentas, otro equipo o permisos del sistema.

## Con tus agentes reales (gasta de tu suscripción)

1. `⌘⇧L` → Claude Code → en una carpeta de prueba, pide «crea un archivo hola.txt». Debe aparecer la solicitud en la
   bandeja. Responde **en la terminal**: el aviso desaparece solo. Repite y responde desde la bandeja: se ejecuta una vez.
2. Con otra aplicación delante, repite. Debe llegar la notificación del sistema; al pulsarla vuelve al panel exacto.
   Con el sonido activado, debe sonar una sola vez; también si el agente termina en otra terminal con ConsoleFlow delante.
3. Niega las notificaciones en Ajustes del Sistema y repite: la bandeja interna sigue funcionando.
4. Pega una captura en Claude Code (`⌘V`) y arrastra otra. Debe aparecer `[Image #1]`, `[Image #2]` y sus miniaturas. Al
   enviar, las miniaturas se van y el agente las describe. Quita una con su ✕ antes de enviar: su texto también se va. Borra
   el texto de otra: se va su miniatura. Pasa por encima de un `[Image #1]` ya enviado: debe verse.
5. Lo mismo con Codex, OpenCode y Antigravity: anota cuáles leen la ruta como imagen.
6. Escribe algo a cada uno, cierra la aplicación, ábrela y pulsa «Continuar la conversación»: debe volver la misma. Repítelo con `claude` escrito a mano en un shell, y al actualizar. También con Codex y Antigravity, matando la aplicación
   a mitad de una respuesta y reiniciando el equipo. En cada una, «Leer» debe mostrar la última respuesta.
7. Comenta dos líneas en «Cambios» y pásalas: deben quedar en su mensaje, en varias líneas y sin enviarse.

## Con tu servidor de Git

En un repositorio de prueba: cambia algo, `⌘⇧G`, prepáralo, confirma y sube. Después cambia otra cosa desde la web y baja.
En una rama, «Abrir un PR» debe abrir la página con las dos ramas puestas. Pruébalo con HTTPS y con SSH. Sin una sesión guardada debe explicar qué falta, no quedarse esperando.

## Con un servidor tuyo

1. Conecta con uno que pida contraseña y con otro que use clave. La huella de uno nuevo se pregunta en la terminal.
2. Suelta un archivo con espacios y tildes en su nombre, y baja una carpeta. El panel de la copia se cierra solo al terminar.
3. Corta la red: debe decir que se perdió la conexión y ofrecer «Reconectar».
4. En Windows, lo mismo con el `ssh` que trae el sistema.
5. Con «Mantener la sesión en el servidor» y `tmux` allí: deja algo corriendo, corta la red y reconecta. Debe seguir donde estaba, y la rueda subir por lo anterior.
6. Abre el panel derecho: debe mostrar la carpeta en que está la terminal y seguirla con `cd`. Edita un archivo, guárdalo y míralo en
   el servidor. En un repositorio, prepara y confirma desde «Cambios». En Windows hace falta entrar con clave.

## En la terminal

`ssh`, `tmux`, `fish`, `nvim`, `less`, y un editor con ratón. Con tildes, emoji, y al cambiar el tamaño.

Con un comando a medias, ⇧ + flechas, ⌥⇧ + flechas y ⌥↑/⌥↓ en zsh y Bash: selecciona o se mueve, sin parpadeo ni letras raras.

Selecciona con el ratón parte de un comando y pulsa `⌫`; repítelo en el mensaje de Claude Code, Codex y Antigravity, en una y en varias líneas y
con una imagen en medio. Debe irse justo lo seleccionado.
En los mismos sitios, un clic en medio debe llevar el cursor ahí, y dos clics seguir seleccionando la palabra.

Al escribir un comando: sugerencia en gris (`→`), opciones con `Tab` tras `git checkout `, colores, y la corrección tras `gti status`. En zsh, Bash,
fish y PowerShell, con tu configuración de siempre.

## Con los servidores de lenguaje

En un proyecto tuyo de TypeScript, Python, Rust o Go, con su servidor instalado (Ajustes → Editor): activa la ayuda, espera a que
prepare el proyecto, escribe un error, completa, `F12`, `⇧F12`, y cambia un nombre con `F2`. Deja que un agente cambie archivos: los errores se ponen al día.

## Cerrar la ventana

Con un agente trabajando, cierra la ventana.

1. En Mac: también a pantalla completa. Vuelve con el Dock y con `⌘Tab`: el agente siguió. Con ella cerrada, pide un permiso:
   llega la notificación, y al pulsarla vuelve al panel. Dock → Salir: pregunta antes.
2. En Mac, reinicia el equipo con algo en marcha: no debe quedarse esperando por ConsoleFlow.
3. En Windows: aparece el icono junto al reloj. Un clic abre la ventana y el icono se va; con el botón derecho, «Salir» pregunta.

## Actualizar

Con la versión anterior instalada y otra publicada: Ajustes → General → «Actualizar». Hazlo con un agente trabajando (pregunta)
y sin nada (no pregunta). Debe cerrarse, volver a abrirse sola con la versión nueva y traer tus pestañas. En Mac no debe
preguntar si quieres abrirla; en Windows se ve la barra del instalador y nada más.

## En Windows y en un Mac con Intel

Instala el paquete, abre, escribe un comando, divide, cierra, vuelve a abrir. En Windows con PowerShell 7, Windows
PowerShell 5.1, cmd, Git Bash y WSL.

1. Ajustes → Prompt: recorre los doce estilos. Cambia el acento: los prompts de arriba y el que espera cambian también. En PowerShell y Git Bash cambia en la línea siguiente; en cmd no hay prompt propio.
2. En un equipo sin Git, acepta la descarga y comprueba que la rama aparece en el prompt y en la cabecera.
3. «Archivos» → abre un archivo con fines de línea de Windows, cámbialo y guárdalo: `git diff` muestra solo tu cambio.

## Pantalla completa en macOS

Entra con el botón verde: los controles de arriba deben correrse a la izquierda, donde estaban los tres botones, y volver
a su lugar al salir.

## Con lector de pantalla

Ajustes → Terminal → «Lector de pantalla». VoiceOver: recorre la barra lateral, abre una solicitud, responde.

## Conversaciones anteriores

Retoma una de Claude Code, una de Codex y una de Antigravity desde la paleta: cada una debe abrir la conversación elegida, no la última.

## Prompts guardados

Guarda uno con un hueco y úsalo en Claude Code, en Codex y en Antigravity. Debe quedar escrito en su mensaje, entero y sin enviarse,
también si tiene varias líneas.

## Programados

1. Programa Claude Code, Codex y Antigravity con una tarea corta para dentro de dos minutos, y cierra la ventana. Deben terminar y avisar; una que
   pida permiso debe esperarte.
2. Programa un comando cada minuto en un servidor tuyo, con y sin tmux. Sin clave debe fallar enseguida.
3. Pon uno para dentro de cinco minutos y duerme el equipo diez. Al volver debe decir que no se ejecutó, o ejecutarlo si lo elegiste.
4. En Windows, un comando que falle con PowerShell y con `cmd`: debe decir su código.

## Tu mensaje a la vista

1. Con Claude Code, Codex y Antigravity, pide algo de respuesta larga: tu mensaje debe quedar arriba, una sola vez, y un clic lleva a él.
   Con varios mensajes, al subir debe cambiar por el que corresponde.

## Efectos al escribir

Con «Fuego», escribe deprisa en Claude Code, en Codex y en Antigravity: debe salir de la letra recién escrita y no retrasarla.

## Secretos

1. Guarda uno inventado y búscalo en Acceso a Llaveros: debe estar ahí, y otro programa debe necesitar tu contraseña para leerlo.
2. En Claude Code, Codex y Antigravity, pulsa «Usar» y pídeles un comando que lo necesite. Debe salir la solicitud sobre su terminal, y en
   la conversación nunca el valor. Codex, si trabaja sin red, tiene que pedir permiso para salir de su aislamiento.
3. Actualiza la aplicación y usa uno: macOS puede pedir la contraseña del llavero una vez, y con «Permitir siempre» no más.
4. En Windows instalado y en Linux, `cf-run --list` en PowerShell, `cmd` y Git Bash, y un comando con su valor.

## Dictado (macOS)

Las pruebas automáticas ponen un programa en lugar del que escucha: el reconocimiento real solo se comprueba hablando.

- La primera vez, macOS pide dos permisos: reconocimiento de voz y micrófono. Niega uno: debe decir cuál falta y abrir su página.
- Con el Dictado de macOS apagado (Ajustes del Sistema → Teclado), debe mostrar «Antes de dictar», llevarte ahí y marcarlo al
  activarlo, sin volver a abrir nada.
- Dicta tres frases con pausas en una terminal, en un agente y en el editor. No debe faltar ni repetirse ninguna, ni ejecutarse nada.
- Mantén `⌘⇧U` mientras hablas y suéltalo: lo último dicho también queda escrito.
- Cambia de micrófono mientras escucha. Desconecta el elegido y vuelve a dictar: debe usar el del sistema y avisar.
- Hazlo también con la aplicación instalada, que lleva otra firma: si solo llega silencio, falta su permiso (`entitlements.plist`).

## Colores y fuentes

En Ajustes → Animaciones elige otro diseño de cada uno: arrastra una imagen real, cambia el tamaño de un panel y deja terminar un agente.
Con «Solo su panel», el destello debe salir en la terminal que terminó, y no en las demás.

En Ajustes → Apariencia prueba un tema Amoled en una pantalla OLED y el brillo neón con varias terminales. En Windows y en Linux abre la
lista de fuentes: deben salir las incluidas y las del equipo, cada una con su letra.

## Cuentas

Con Claude Code y con Codex: pulsa su anillo → «Agregar otra cuenta…». Debe abrirse el navegador y cerrarse solo al terminar. Abre un agente
con ella: `/status` dice la otra cuenta, y tus skills están. Cancela otra a medias: no debe quedar nada. Quita la primera.

## Soltar archivos

Desde Finder o el Explorador, suelta un archivo y una carpeta sobre una terminal, sobre un agente y sobre la barra lateral. La ruta queda
escrita. Repítelo con el zoom al 125 % y con dos pantallas.

## Volver a abrir en Windows

Con texto en la terminal, sal y vuelve a abrir. Lo anterior debe estar arriba, al subir, y el prompt nuevo limpio.

## Dock y Finder

Con la aplicación instalada: suelta una carpeta en su icono del Dock, usa «Abrir con» y ejecuta `open -a ConsoleFlow .`, con ella abierta y
cerrada. Desde otra aplicación, `sleep 5; printf '\a'` debe hacer saltar el icono. Arrastra texto desde el navegador a una terminal.


## Herramientas Flow

- Ejecuta `printf '%s\n' '{"servicio":{"puerto":3000}}'` y abre «Ver salida como…». Expande «servicio», cambia a texto y vuelve a la terminal.
- Ejecuta `printf '%s\n' 'nombre,estado' 'api,listo'`. Flow Lens debe mostrar el encabezado y una fila CSV.
- Abre Flow Handoff desde un bloque o un diff. Añade otra salida, un diff y una nota. Revisa o quita cada fuente, elige otro agente abierto y pulsa «Preparar mensaje». El contenido queda en su borrador hasta que lo envíes.
- En Flow Watch añade una regla con `p95: (.+)` y marca «Fijar valor». Emite `p95: 0.66 ms` y después otro valor. El pin cambia con la última coincidencia. Comprueba también una salida con código distinto de cero. Añade un pin fijo, abre otra terminal del proyecto y reinicia ConsoleFlow. Las reglas y el pin fijo deben reaparecer en el mismo proyecto.
- Añade un monitor HTTP para un servidor local. Comprueba que el pin cambia al detener el servidor y que Avisos refleja el cambio cuando activaste esa acción.
- Ejecuta unas pruebas con un fallo y ábrelas en Flow Lens. «Ir al primer fallo» debe llevar a su línea, también después de cambiar el ancho de la ventana.
- Con el historial activado, abre Flow Time Machine: están los comandos y los traspasos del proyecto, y ninguno de otro. Exporta a Markdown.
- Guarda un `consoleflow.json` y ábrelo en otro proyecto. Antes de aceptar no debe abrirse ni ejecutarse nada. Un comando con un secreto que no está en ese equipo no se puede elegir.
- Crea una receta con `git push` en un repositorio de prueba. Debe pedir permiso al llegar a ese paso, y otra vez en la siguiente ejecución. Marca dos ejecuciones y compáralas.
- Haz sonar una terminal con `printf '\a'`, ve a otra y vuelve: el borde no debe encenderse otra vez.
- Pide a un agente real una respuesta con una tabla. Al terminar, «Leer» debe resaltar y mostrarla entera. Vuelve con Escape y escribe: la terminal sigue como estaba.
- Con el clip de la cabecera adjunta una imagen, varios archivos a la vez y una carpeta. Quedan en el mensaje sin enviarse.
- Con la barra lateral cerrada y dos agentes reales en proyectos distintos, pide algo a uno y pasa al otro. Al terminar debe destellar toda la ventana y salir arriba con su nombre, hasta abrirlo. Repite en modo enfoque.
- Con un agente real escribiendo, arrastra el borde de la barra lateral, ciérrala y ábrela: debe ir fluido, y la terminal cambiar de tamaño al soltar.
- Con Termius en un teléfono, en la misma red: genera una clave Ed25519, comparte una terminal con control en Ajustes → Acceso SSH y comprueba la huella. Escribe con acentos, gira la pantalla, corta los datos y vuelve a entrar. Detén SSH: el teléfono debe quedar fuera.
