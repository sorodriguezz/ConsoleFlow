# Pruebas a mano

Lo que las suites no pueden dar por probado, porque necesita tus cuentas, otro equipo o permisos del sistema.

## Con tus agentes reales (gasta de tu suscripción)

1. `⌘⇧L` → Claude Code → en una carpeta de prueba, pide «crea un archivo hola.txt». Debe aparecer la solicitud en la
   bandeja. Responde **en la terminal**: el aviso desaparece solo. Repite y responde desde la bandeja: se ejecuta una vez.
2. Con otra aplicación delante, repite. Debe llegar la notificación del sistema; al pulsarla vuelve al panel exacto.
3. Niega las notificaciones en Ajustes del Sistema y repite: la bandeja interna sigue funcionando.
4. Pega una captura en Claude Code (`⌘V`) y arrastra otra. Debe aparecer `[Image #1]`, `[Image #2]` y sus miniaturas. Al
   enviar, las miniaturas se van y el agente las describe. Quita una con su ✕ antes de enviar: su texto también se va.
5. Lo mismo con Codex, OpenCode y Antigravity: anota cuáles leen la ruta como imagen.
6. Escribe algo a cada uno, cierra la aplicación, ábrela y pulsa «Continuar la conversación»: debe volver la misma.
7. Comenta dos líneas en «Cambios» y pásalas: deben quedar en su mensaje, en varias líneas y sin enviarse.

## Con tu servidor de Git

En un repositorio de prueba: cambia algo, `⌘⇧G`, prepáralo, confirma y sube. Después cambia otra cosa desde la web y baja.
En una rama, «Abrir un PR» debe abrir la página con las dos ramas puestas. Pruébalo con HTTPS y con SSH. Sin una sesión guardada debe explicar qué falta, no quedarse esperando.

## En la terminal

`ssh`, `tmux`, `fish`, `nvim`, `less`, y un editor con ratón. Con tildes, emoji, y al cambiar el tamaño.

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

Ajustes → General → «Lector de pantalla en la terminal». VoiceOver: recorre la barra lateral, abre una solicitud, responde.
