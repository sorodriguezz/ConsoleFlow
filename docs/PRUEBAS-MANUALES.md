# Pruebas a mano

Lo que las suites no pueden dar por probado, porque necesita tus cuentas, otro equipo o permisos del sistema.

## Con tus agentes reales (gasta de tu suscripción)

1. `⌘⇧L` → Claude Code → en una carpeta de prueba, pide «crea un archivo hola.txt». Debe aparecer la solicitud en la
   bandeja. Responde **en la terminal**: el aviso desaparece solo. Repite y responde desde la bandeja: se ejecuta una vez.
2. Con otra aplicación delante, repite. Debe llegar la notificación del sistema; al pulsarla vuelve al panel exacto.
3. Niega las notificaciones en Ajustes del Sistema y repite: la bandeja interna sigue funcionando.
4. Pega una captura en Claude Code (`⌘V`) y arrastra otra. Debe aparecer `[Image #1]`, `[Image #2]` y sus miniaturas. Al
   enviar, las miniaturas se van y el agente las describe. Quita una con su ✕ antes de enviar: su texto también se va. Borra
   el texto de otra: se va su miniatura. Pasa por encima de un `[Image #1]` ya enviado: debe verse.
5. Lo mismo con Codex, OpenCode y Antigravity: anota cuáles leen la ruta como imagen.
6. Escribe algo a cada uno, cierra la aplicación, ábrela y pulsa «Continuar la conversación»: debe volver la misma.
7. Comenta dos líneas en «Cambios» y pásalas: deben quedar en su mensaje, en varias líneas y sin enviarse.

## Con tu servidor de Git

En un repositorio de prueba: cambia algo, `⌘⇧G`, prepáralo, confirma y sube. Después cambia otra cosa desde la web y baja.
En una rama, «Abrir un PR» debe abrir la página con las dos ramas puestas. Pruébalo con HTTPS y con SSH. Sin una sesión guardada debe explicar qué falta, no quedarse esperando.

## Con un servidor tuyo

1. Conecta con uno que pida contraseña y con otro que use clave. La huella de uno nuevo se pregunta en la terminal.
2. Suelta un archivo con espacios y tildes en su nombre, y baja una carpeta. El panel de la copia se cierra solo al terminar.
3. Corta la red: debe decir que se perdió la conexión y ofrecer «Reconectar».
4. En Windows, lo mismo con el `ssh` que trae el sistema.
5. Abre el panel derecho: debe mostrar la carpeta en que está la terminal y seguirla con `cd`. Edita un archivo, guárdalo y míralo en
   el servidor. En un repositorio, prepara y confirma desde «Cambios». En Windows hace falta entrar con clave.

## En la terminal

`ssh`, `tmux`, `fish`, `nvim`, `less`, y un editor con ratón. Con tildes, emoji, y al cambiar el tamaño.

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

1. Ajustes → Prompt: recorre los nueve estilos. En PowerShell y Git Bash cambia en la línea siguiente; en cmd no hay prompt propio.
2. En un equipo sin Git, acepta la descarga y comprueba que la rama aparece en el prompt y en la cabecera.
3. «Archivos» → abre un archivo con fines de línea de Windows, cámbialo y guárdalo: `git diff` muestra solo tu cambio.

## Pantalla completa en macOS

Entra con el botón verde: los controles de arriba deben correrse a la izquierda, donde estaban los tres botones, y volver
a su lugar al salir.

## Con lector de pantalla

Ajustes → Terminal → «Lector de pantalla». VoiceOver: recorre la barra lateral, abre una solicitud, responde.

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
