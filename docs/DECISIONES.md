# Decisiones de arquitectura

Qué se eligió, por qué, y qué se deja a cambio. Lo que cambia con el tiempo (versiones, medidas) está en
[CAPACIDADES.md](CAPACIDADES.md) y [RENDIMIENTO.md](RENDIMIENTO.md).

## 1. Un proceso Rust, una página y acceso SSH opcional

Rust tiene las terminales, los procesos, la red, los permisos, los archivos y la base de datos. La página
(React y TypeScript estricto) solo muestra y pregunta. La ventana puede llamar únicamente a los comandos de la
aplicación, uno por uno (`src-tauri/capabilities/main.json`); no hay complemento de archivos ni de shell. Una prueba
comprueba que esa lista, los comandos de Rust y los que usa la página sean los mismos.

El servidor que recibe los avisos de Claude Code escucha en `127.0.0.1`, vive mientras haya
una sesión suya y exige un código distinto para cada una. El acceso SSH se activa aparte y solo a petición de la persona (sección 58).

## 2. xterm.js con WebGL, fuera de React

Cada terminal es un objeto (`src/term/term.ts`) con un solo dueño de su estado. React dibuja el marco. Mover, ocultar
o cambiar de pestaña no toca el proceso. Si WebGL falla o se pierde, sigue el dibujo normal. Tras 15 segundos sin teclas
el cursor deja de parpadear: dibujarlo era entre un cuarto y un tercio de lo que gasta la aplicación en reposo con el teclado en ella.

## 3. Bytes crudos con freno

La salida viaja por un canal de Tauri en bytes, sin pasar por texto ni JSON. La página confirma lo que el emulador ya
procesó. Con más de 1 MiB sin confirmar, se deja de leer, y el programa que imprime espera, como en cualquier
terminal. No se descarta nada. Las teclas, el tamaño y el cierre van por otro camino.

## 4. Los bloques se saben, no se adivinan

La integración con el shell emite OSC 133 y 633 desde un archivo de arranque propio que primero carga el de la persona.
No se modifica ningún perfil. Sin integración (SSH, un shell desconocido) la terminal es la de siempre, sin bloques. Una
línea que termina en `$` no significa nada.

## 5. Un permiso solo nace de una solicitud real

Rust es el dueño de los avisos. Un aviso se identifica por sesión, ejecución, solicitud y tipo, nunca por su texto. Solo
un adaptador que recibió una solicitud con identificador puede crear una de permiso; la página no puede. La respuesta va
a esa solicitud y sirve una vez. Nunca se escribe «y» en una terminal.

## 6. Los agentes, en su terminal

Cada uno conserva su interfaz y su sesión. Claude Code recibe además avisos por `--settings`, solo para las sesiones
abiertas aquí. Hubo también un asistente propio, con proveedores y modelos locales; se quitó (véase 18).

En Windows, lo que npm instala es un `.cmd`, y ese lo ejecuta `cmd.exe`, que corta las rutas con espacios y tomaría un `&` del
encargo como otro comando. La línea va entera entre comillas y dentro de una variable (`batch_line`): nada de lo escrito se
expande ni se ejecuta. Los saltos de línea del encargo pasan a ser espacios.

## 7. Adjuntar es escribir una ruta

Lo que se pega o se suelta entra en el mensaje del agente como la ruta de un archivo, que es lo que su propia terminal le
daría: Claude Code la convierte en `[Image #1]`. Una captura pegada no tiene ruta, así que se guarda en la carpeta temporal
de la aplicación, que se vacía al abrir y al salir. Lo que venía de una carpeta temporal del sistema se copia ahí, porque
puede desaparecer.

- La miniatura es un recordatorio, no un envío. Se va al pulsar Intro o `Ctrl+C`, y también si se borra en el mensaje lo que
  la representa. En ese caso solo se oculta: deshacer el borrado la trae de vuelta.
- Lo enviado se vuelve a ver desde su `[Image #1]`, al pasar por encima o al pulsarlo.
- Lo que se suelta va al panel donde cae, tenga o no el teclado. macOS y Linux dan esa posición en puntos y Windows en píxeles,
  aunque Tauri la llame física en todos.
- Quitarla con la ✕ también quita del mensaje lo que la representa: `[Image #1]` o la ruta. No hay una orden para eso, así
  que se hace como lo haría una persona (`message.ts`): se busca en pantalla dentro del mensaje que se está escribiendo, se
  llega con las flechas, se borra y se vuelve, mirando después de cada paso. Si no se encuentra o hay duda de cuál es, no se
  borra nada y se dice. Probado con Claude Code, Codex y OpenCode; Antigravity no.
- Cada miniatura lleva el número que tiene en el mensaje, leído de la pantalla. Lo pone el agente: Claude Code cuenta las de
  toda la sesión y no repite ninguno, así que sin la primera las otras siguen siendo la 2 y la 3. Codex sí las renumera.
- La ruta se escribe entre comillas como la leen los agentes, no como la leería el shell: con `'\''` Claude Code no la reconoce.
- Nunca se pulsa Intro por la persona.

## 8. Una sola puerta a la red

Todo lo que pide la aplicación pasa por `net.rs`, menos su propia actualización (sección 23). Por su cuenta solo hace dos preguntas, y cada una tiene su interruptor:
si hay otra versión (Ajustes › General) y cuánto queda de una suscripción (Ajustes › Consumo).

Hubo un interruptor, «Solo local», que apagaba las dos y además subir y bajar con Git. Se quitó: no alcanzaba a los comandos
ni a los agentes, que son casi todo lo que sale del equipo, y su nombre prometía lo contrario. A quien lo tenía puesto se le
dejan apagadas las dos preguntas.

## 9. Las claves van al llavero

La identidad del servidor SSH opcional se guarda en el llavero del sistema. Los agentes, Git y `ssh` usan su propia sesión. Las demás que guarda la aplicación son las que
la persona guarda para usarlas por su nombre, y están en el llavero del sistema (sección 49).

## 10. Consumo de las suscripciones sin leer credenciales

Hay maneras más cómodas que leen la clave que guardó el otro programa. Aquí no se hace: se le pregunta al propio
programa (`claude`, `codex app-server`, `agy usage`), que responde con su sesión y sin gastar tokens. Se pregunta solo
al abrir «Consumo» o mientras hay un agente suyo en uso. La primera vez se pregunta también a los otros instalados: si no, no se
sabría que pueden decirlo.

La actividad se suma de los registros que esos programas dejan en el equipo, solo si se activa. Se guardan fecha, modelo
y cantidades por hora. No se guarda texto. El tiempo es aproximado.

## 11. Git, con los comandos de Git

El panel llama al `git` del equipo: preparar, confirmar, descartar, cambiar de rama, subir y bajar. Los nombres de archivo
se tratan como texto y no como patrones. Bajar solo avanza (`--ff-only`) y nunca se fuerza una subida. No se piden
contraseñas: si hace falta una, falla y lo dice. Los hooks del repositorio se ejecutan, como en la terminal. Descartar
pregunta antes, y no se ofrece para archivos nuevos, porque Git no podría devolverlos.

## 12. Reabrir no repite

Se restauran carpetas, perfiles, pestañas y divisiones con shells nuevos, debajo de lo que mostraba cada terminal (sección 39).
Los comandos y los agentes no vuelven a ejecutarse. Reconectar con procesos vivos después de salir necesitaría un supervisor aparte; no está hecho. Para no perderlos
basta con cerrar la ventana en vez de salir (sección 26).

Lo que sí vuelve, si se pide, es la conversación de un agente (sección 22).

## 13. Lo que se dejó fuera

- Navegador incorporado, micrófono y monitor de CPU o GPU: vistos en otras terminales, no pedidos.

## 14. Un fondo y una hoja, y nada repetido

La primera versión separaba todo con franjas: barra superior, barra lateral, barra de escritura y barra de estado. La segunda
puso cada terminal en una tarjeta sobre un fondo, y entre huecos, bordes y márgenes se perdían unos 60 píxeles por panel.
Ahora hay un solo fondo con la lista y las pestañas, y sobre él una sola hoja con todo lo que se trabaja, redondeada en sus
cuatro esquinas y a 6 píxeles del borde de la ventana. Dentro, una línea recta separa cada parte; es también lo que se arrastra, y se agarra desde un poco más allá.

- **Una sola lista.** Con la barra lateral abierta no hay pestañas arriba: decían lo mismo, y con doce no cabía ni el nombre. Vuelven si
  la barra se oculta o queda en iconos, que no dicen nombres. Lo que se hacía en ellas se hace en la fila: cerrar (también con el botón
  central), cambiar el nombre y arrastrar para ordenar. `⌃Tab` y `⌘1`…`⌘9` siguen el orden que se ve. Tampoco queda
  arriba el botón de una nueva: cada proyecto tiene el suyo, y está `⌘T`.
- **Arriba, solo la pestaña abierta.** Con la lista cerrada se ve la que está delante, con una pestaña por cada terminal de su división, unidas
  por una línea debajo. Con varios proyectos abiertos, todas a la vez no dejaban sitio ni para un nombre. Las demás quedan en un botón que dice
  cuántas son y las lista por proyecto, siempre en el mismo orden. `⌃Tab` y `⌘1`…`⌘9` siguen pasando por todas, en ese orden.
- **Nada termina a escondidas.** Lo que termina, falla o espera donde no se ve aparece arriba con su nombre y su proyecto, con la misma luz que
  tendría su fila, hasta que se abre. Primero quien espera, luego lo que falló y luego lo que terminó. Con nombre caben dos; el resto lo cuenta
  el botón, que también se enciende. En el modo enfoque sale arriba y solo si hay algo. En la lista, un botón al pie lleva a la fila que quedó
  fuera de la vista o del filtro. Sin la lista al lado, el destello es de toda la ventana aunque se haya elegido el del panel.
- **Un proyecto se pliega** al pulsar su nombre, y así sigue otro día. Plegado dice cuántas sesiones tiene y qué pasa dentro: si algo
  espera, trabaja o quedó sin leer. Abrir algo en él desde su fila lo despliega.
- Las terminales de una misma pestaña dividida van unidas por una línea a su izquierda.
- La terminal que tiene el teclado se distingue por una línea de color en su borde de arriba.
- En una ventana estrecha (menos de 760 píxeles, o de 960 con el panel derecho) la barra lateral queda en iconos con su estado,
  y el nombre sale al pasar por encima. Antes ocupaba más de un tercio de la ventana, o desaparecía.
- Un panel bajo tiene una cabecera más baja.

- No hay barra de estado. La carpeta y la rama están en la cabecera de su terminal, que es donde sirven cuando hay
  varias. El consumo es una fila propia sobre «Ajustes»: por suscripción, lo que queda del límite que se acabará antes, con su número y una
  barra que se vacía. Solo tiene color cuando falta poco (amarillo desde el 25 %, rojo desde el 10 %), y agotado dice cuánto falta para que
  se renueve. Al pasar por encima salen todos. Antes eran anillos: brillaban igual con todo que con nada y quitaban su sitio a «Ajustes».
  Hay seis diseños para elegir (Ajustes › Consumo, `Limits.tsx`), todos con las mismas reglas de color; con la barra en iconos, solo barra o anillo.
- Leer, adjuntar, la cuenta, dividir, maximizar y cerrar aparecen al pasar por cada terminal, y en la paleta y los atajos.
- Un panel maximizado tapa a los demás y parecería el único: «Ver los 2 paneles» queda siempre a la vista en su cabecera.
- «Copiar al seleccionar» lo dice cada vez, porque nada más en la pantalla cambia. Buscar en la terminal también selecciona,
  y eso no se copia.
- Una línea fina separa un comando del siguiente. A la derecha queda su duración, si pasó de un segundo, o su error.
- Los grises son neutros. El color de acento marca lo elegido, lo que está al frente, los interruptores y los medidores.
- Las listas para elegir son de la aplicación, no del sistema. Quedan del sistema el selector de «Otro color» y las horas.

## 15. El prompt lo dibuja el shell, con lo que la aplicación le deja escrito

ConsoleFlow no instala oh-my-posh ni nada parecido. Los guiones de integración, que ya marcaban los comandos, dibujan
también el prompt en zsh, bash, fish y PowerShell. Leen un archivo que la aplicación escribe en su propia carpeta con los
colores y las formas ya resueltos; por eso un cambio en Ajustes se ve en la línea siguiente, sin reabrir nada.

Los prompts que ya estaban dibujados también toman los colores nuevos, sin que el shell haga nada. Cada color lleva en sus dos últimos
bits de rojo, verde y azul el número de su pieza (`marked.ts`): no se nota, y así se sabe qué era cada celda. Las formas sí se quedan
como se dibujaron.

- Por defecto solo aparece donde el shell conserva el prompt con el que vino. No se toca ningún archivo del usuario.
- El nombre de una rama o de una carpeta es texto y nunca se evalúa: hay una prueba con ramas llamadas `$(…)`.
- Si no cabe en el ancho, se acorta: primero salen la hora y el usuario, luego se recortan la rama y la carpeta. Una línea
  partida rompía el dibujo.
- Git se consulta sin tomar su bloqueo. Donde tarda dos veces seguidas, no se vuelve a preguntar; una sola puede ser que arrancó en frío.
- Los símbolos vienen en una fuente propia de menos de 2 KB (`scripts/symbols.py`): no hace falta una Nerd Font.

## 16. Git, el del equipo; y si no hay, uno propio

Si hay un Git, se usa ese. Si no, se ofrece una vez descargar el paquete portátil del proyecto dugite, que mantiene
GitHub Desktop, para el sistema y procesador exactos. Se compara su suma con la que trae la aplicación y se guarda en
la carpeta de esta, sin permisos de administrador ni cambios en el sistema. Git es GPLv2: no va dentro de ConsoleFlow, se
descarga a petición.

## 17. Un editor para el proyecto, no un IDE

CodeMirror 6, que carga cada lenguaje solo cuando hace falta. La aplicación solo lee y escribe dentro de un proyecto
abierto, sin salir por enlaces simbólicos y sin entrar en `.git`. Guardar reemplaza el archivo entero de una vez y
conserva sus fines de línea; si otro programa lo cambió mientras tanto, se pregunta antes de pisarlo.

- Se abre a la derecha de las terminales, o debajo si no caben las dos cosas.
- Borrar pregunta y manda a la Papelera del sistema. En un servidor no hay, así que es definitivo y se dice. De un enlace se
  borra solo el enlace.
- Una imagen se reconoce por su contenido, no por su nombre, y ocupa una pestaña como cualquier archivo.
- Una página HTML se ve en un marco aislado: no ejecuta scripts ni pide nada a la red. Para eso está «Abrir en el navegador».
- Si tiene scripts, «Ejecutar» los pone en marcha ahí mismo, hasta cerrar la aplicación. El marco no tiene origen, no llega a la ventana
  y sigue sin red: los scripts del proyecto se ponen dentro, y los de otro servidor se quitan (`page.rs`). Se pregunta porque una
  página que no termina detiene la ventana. En Windows no se ofrece: Tauri da a cada marco la llave de las órdenes de la aplicación.
- Markdown, HTML, CSV y SVG se ven con formato, como código o ambos; se recuerda lo último elegido. Quien va a una línea ve el código.
  Las imágenes de fuera del proyecto no se cargan: queda su texto.
- El panel sigue a la terminal que está delante. En un repositorio se ve entero, con la carpeta de la terminal desplegada y señalada; fuera de uno, solo la carpeta en la que está. Buscar, crear y lanzar un agente parten de lo que se ve.
- Cambiar de carpeta no cierra nada: lo abierto junto a una terminal se va con ella, con sus cambios sin guardar, y se guarda donde estaba. Si es de otro proyecto, se lee su ruta completa.
- Un archivo se abre una sola vez, aunque se llegue a él desde dos carpetas: dos copias se pisarían al guardar.

## 18. Una terminal, no un chat

La aplicación tenía un asistente con chat, proveedores con clave, Ollama y llama.cpp, y una barra para escribirle bajo las
terminales. Se quitó entero: los agentes ya tienen su interfaz, y la barra ocupaba sitio para algo que se usaba poco. A
la derecha quedan los archivos y Git, y los avisos se abren desde la campana, sin ocupar ese panel. Escribir en varias líneas sigue ahí, pero solo aparece al pedirlo (`⌘E`).

Las tablas de la base de datos que usaba no se borran de los perfiles que ya las tuvieran.

## 19. Lo que no está instalado no se muestra

Agentes, consumo y Git dependen de programas ajenos. Si faltan, no se ven sus botones, menús, atajos ni ajustes, y su tecla
llega a la terminal (`installed.ts`). Al abrir solo se buscan los archivos: no se ejecuta ningún agente; su versión se
pregunta al ir a iniciar uno, en Ajustes y, una vez al día, para saber si hay otra más nueva. Se vuelve a mirar al regresar a la ventana. Lo último visto se guarda, para
arrancar ya con los botones que tocan.

- Para traerlos queda un sitio, que se ve siempre: Ajustes › Agentes y Git.
- Una ruta escrita a mano que ya no tiene nada sigue a la vista, para corregirla. No se usa otro programa en su lugar.
- La pieza de Git del prompt se puede elegir aunque no haya Git: la rama se lee sin él.

## 20. Saber que un agente trabaja sin que lo diga

Claude abierto desde la aplicación lo cuenta por sus hooks, y eso manda. Los demás, y Claude escrito a mano, no cuentan
nada: se mira lo mismo que vería una persona, sin escribirles ni tocar su configuración (`working.ts`). Cuenta como
trabajo un indicador que gira en el título o en las últimas líneas, o la oferta de interrumpir junto a texto nuevo. Un
signo quieto no basta, porque también son viñetas; a los 1,6 segundos sin señales se da por terminado.

- Solo se mira mientras hay un agente en esa terminal y llega texto. No se guarda ni sale de ahí nada de lo leído.
- Depende de cómo se dibuje cada programa: si uno cambia su indicador, se deja de ver que trabaja, y nada más se rompe.
- De esta forma no se sabe si pide permiso ni qué cambió; eso sigue siendo solo de los hooks.
- Si para después de contestar a un mensaje, por corta que sea la respuesta, o de trabajar más de tres segundos, y su terminal no está delante, deja un aviso, igual que los que tienen hooks. Se espera
  un segundo y medio, porque una pausa no es el final.
- Lo que terminó y nadie ha visto queda **sin leer**: una luz recorre el borde de su fila (o de su pestaña), que se queda encendido, y su
  nombre va en negrita. La marca es la fila entera, sin punto en el icono. No sale un mensaje abajo: la fila ya dice cuál es. Tiene seis
  diseños, uno de ellos sin animación, y se elige si sigue en movimiento hasta abrirla y de qué color es (Ajustes › Animaciones). Con otra aplicación delante avisa el sistema. Se quita al tener esa terminal delante. Si vuelve a trabajar, manda que trabaja.

## 21. Lo que se escribe llega una vez

xterm.js recibe las teclas en un campo oculto y, cuando la letra la entrega el método de entrada del sistema, compara el
campo entero con lo que había. macOS completa y corrige lo que encuentra ahí, y entonces «lo nuevo» era todo lo escrito
desde el último Intro, que se enviaba otra vez. Ahora la letra se lee del propio evento y el campo queda vacío
(`typing.ts`): el sistema no tiene qué completar.

- Las letras que se hacen con varias teclas (`´` y `a`, o las de otros idiomas) siguen siendo de xterm.
- Con el lector de pantalla activado el campo no se vacía, porque de ahí lee lo escrito.
- En macOS una tecla mantenida se repite, como en las demás terminales, en vez de abrir el globo de acentos. Quien lo
  prefiera lo recupera con `defaults write dev.sorodriguezz.consoleflow ApplePressAndHoldEnabled -bool true`.
- Lo que macOS ofrece en gris detrás del cursor tampoco se envía: hay una prueba que lo pone ahí con AppKit entre letra y
  letra.

## 22. Un agente, de su copia a la rama principal

- **Continuar.** Claude Code dice en sus hooks cómo se llama su conversación, y con ese nombre se retoma. Los demás no lo
  dicen: se les pide la última, y a Codex, si hay dos en la misma carpeta, que pregunte cuál. Nunca se retoma sin pulsar.
  Uno escrito a mano en un shell también se recuerda: al volver, su terminal ofrece continuar y escribe la orden en el prompt.
  Si no se sabía cuál era su conversación, Claude Code y Codex la preguntan. Al ejecutar otra cosa allí, deja de ofrecerse.
  Con varias, un aviso las continúa todas a la vez.
- **Sin despedida.** Un corte de luz no avisa: el agente se anota al empezar y su conversación en cuanto aparece en su registro, al
  comienzo del primer turno. Si dos podrían ser la misma, no se adivina. Lo abierto se escribe en el disco de inmediato
  (`save_layout`); el resto de la base puede esperar. Un agente que murió por una señal o un fallo se sigue ofreciendo; uno del
  que se salió, no.
- **Revisar.** El cambio se compara con el punto donde la rama se separó, no con la punta de la otra: así solo sale lo suyo.
  Los comentarios viven mientras la aplicación está abierta y llegan al agente como texto escrito, sin enviar.
- **Integrar.** Es un `git merge` en la carpeta principal. Se exige que la copia no tenga nada sin confirmar, y si hay
  conflictos se deshace y se dice. Si allí ya había otra integración a medias, no se empieza: deshacer la nuestra sería
  deshacer la suya.
- **Proponer.** Se sube la rama y se abre en el navegador la página del servidor para escribir el PR. No hace falta `gh` ni una
  clave. La dirección se arma sin el usuario ni la contraseña que pudiera llevar el remoto.
- **Quitar.** Nunca con `--force`; la rama solo se borra con `-d`, que se niega si algo suyo no está integrado.

## 23. Saber que hay otra versión

Una vez al día se lee un número público: el de ConsoleFlow en GitHub y el de cada agente que esté en el equipo, donde lo
publica (`versions.rs`). De uno que no está no se pregunta. No se envía nada ni se descarga nada. Cada versión se avisa una sola vez.

- **ConsoleFlow se actualiza con un botón** (`updates.rs`), como CodeFlow y GitFlow. Antes solo abría la página de descarga,
  porque sin certificado de Apple ni de Microsoft no se podía saber de quién era un paquete. Ahora lleva la firma de una clave
  del proyecto, sobre esa misma versión, y sin ella no se instala.
- Primero se descarga, sin tocar nada de lo que corre. Después, si hay algo en marcha, pregunta; quien dice que no la encuentra
  lista más tarde. En Mac, si no se pudo instalar, no se detuvo nada.
- En Linux no se publica ningún paquete: ahí sigue abriendo la página.

- OpenCode se mira en GitHub: en npm sigue la primera versión, y saldría siempre «nueva» una más vieja.
- «Actualizar» abre una terminal y ejecuta ahí la orden del propio programa, a la vista.

## 24. Inglés de entrada

La aplicación se abre en inglés, sea cual sea el idioma del equipo. Quien ya había elegido uno lo conserva; «El del sistema»
sigue entre las opciones.

## 25. Los puertos de cada sesión

La barra lateral dice en qué puerto escucha lo que corre en cada terminal. Se le pregunta al sistema solo por los procesos
de las sesiones (`ports.rs`), cada cinco segundos si algo corre y cada treinta si no, y solo con la barra a la vista.

Los que abre el propio agente no se dicen: Codex escucha en uno para hablar con otra parte de sí mismo, y ahí no hay nada que
abrir. Los de un servidor que el agente arranca sí.

## 26. Cerrar la ventana no es salir

Un agente puede trabajar una hora, y cerrar la ventana se hace sin pensar. Así que solo la quita de la vista: los procesos
son del programa y no de la ventana, y la página sigue leyendo lo que escriben (`window.rs`).

- En macOS se oculta la aplicación entera, como con `⌘H`: funciona también a pantalla completa y `⌘Tab` la trae de vuelta.
- En Windows sale un icono junto al reloj, solo mientras la ventana no está. Si no se puede poner, se minimiza.
- En Linux se minimiza: no todos los escritorios tienen dónde poner un icono, y algo que sigue en marcha debe estar en alguna parte.
- Salir pregunta si hay algo en marcha, también desde el Dock. Al cerrar la sesión o apagar no: ahí espera el sistema entero.
- En Windows, la primera vez se dice cómo volver: los iconos nuevos empiezan escondidos. Quien prefiera que cerrar sea salir lo cambia en Ajustes › General.

Se midió con tres millones de líneas: con la ventana oculta tardan lo mismo que a la vista.

## 27. Ajustes: grupos de filas

Cada sección es una lista de grupos; cada grupo, una tarjeta con un título; cada fila, lo que es a la izquierda y lo que se
elige a la derecha (`Group`, `Item`, `Field` y `Switch` en `bits.tsx`). Una explicación va dentro de su fila, y solo si el
nombre no basta. Una cosa se cambia en un solo sitio.

- Lo que se escribe se aplica al terminar, no a cada tecla: a medias, «20000» pasa por «200» y recortaba lo recordado.
- Lo que borra algo pregunta antes.
- No hay un límite de agentes a la vez. Contaba los abiertos y no los que trabajan, y dejaba en cola uno pedido a propósito.

## 28. La paleta empieza por lo que sirve ahora

Con todo lo que tiene nombre en una sola lista, había que leer cincuenta filas para encontrar una. Antes de escribir se ve lo
que tiene sentido en ese momento, por grupos (`palette.tsx`): igualar paneles no sale con uno solo. Lo que se hace con teclas
(la pestaña siguiente, el tamaño de la letra) y cada sección de Ajustes salen al escribir. Nada queda sin encontrarse.

El `+` abre siempre el shell de siempre, sin preguntar. Elegir otro es la flecha de al lado, a la vista: antes era el botón
derecho, y nadie tenía cómo saberlo.

## 29. Los servidores, con el `ssh` del equipo

Una conexión es una terminal que ejecuta `ssh` con sus opciones (`remote.ts`). Una biblioteca propia obligaría a rehacer lo que
ese programa ya resuelve: el agente de claves, `known_hosts`, `ProxyJump`, las llaves físicas y cada línea de `~/.ssh/config`.

- No se guarda ninguna contraseña. La pide `ssh` en su terminal, igual que la huella de un servidor nuevo.
- `~/.ssh/config` se lee, con sus `Include`, para ofrecer los nombres que tiene. Nunca se escribe.
- El nombre del servidor va detrás de `--`: un servidor llamado `-oProxyCommand=…` no llega a ser una opción.
- Al reabrir la aplicación no se conecta con nadie hasta que se pide, como con los agentes (sección 12).
- La carpeta que dice un servidor es suya, no de este equipo: no cambia de proyecto ni convierte rutas en enlaces.
- Subir y bajar es `scp`, en un panel bajo la conexión. Ahí se ve cuánto lleva y se responde si pide la clave. Se cierra solo si
  salió bien; si no, queda a la vista por qué.

## 30. El historial, y deshacer solo lo que es tuyo

Está al final de «Cambios», plegado, y se pide solo al abrirlo. Es la lista de esta rama, sin dibujar las otras.

Deshacer es de la última confirmación y con `reset --soft`: sus cambios vuelven a Preparados y su mensaje al campo. No se ofrece
si ya está en un servidor, porque otros pueden tenerla, ni para la primera ni para la que junta dos ramas. Rust lo comprueba otra
vez en el momento de hacerlo: entre ver la lista y pulsar, un agente pudo confirmar algo.

## 31. Buscar dentro de los archivos

Lo hace Rust recorriendo el proyecto, sin índice que mantener y sin entrar en lo que Git ignora. Busca el texto tal cual, no un patrón, y distingue mayúsculas solo
si se escribe alguna. Tiene un tope de resultados, y cuando lo alcanza lo dice.

## 32. Se mueve la imagen, no el sitio

Las cosas llegan a su lugar en vez de saltar: la marca de la pestaña o la sección elegida va de una a otra, un panel nuevo entra
por su lado, uno maximizado crece desde donde estaba, las barras salen por su borde y lo que se cierra se desvanece (`motion.ts`).

- El sitio cambia de una vez y solo se mueve lo que se ve, con `transform`, `opacity` y `clip-path`. Si un panel cambiara de tamaño
  poco a poco, su programa recibiría un aviso en cada paso y lo dibujaría todo otra vez.
- Dura entre 130 y 220 ms, y nunca hay que esperar: el teclado y los clics van a lo nuevo desde el primer momento.
- Lo que se cierra es el mismo elemento, que React ya soltó, un instante más sobre la página. No se puede pulsar ni lo lee un lector
  de pantalla.
- Lo que dice cada botón al señalarlo lo dibuja la aplicación (`tips.ts`), casi medio segundo después; de uno a otro, enseguida. Sigue
  escrito en `title`, que solo se vacía mientras el puntero está encima.
- Lo que cambia por su cuenta no se anima: ni la salida de un programa, ni un título, ni el arranque.
- Con «Reducir movimiento» en el sistema, o en Ajustes › Animaciones, no se mueve nada.
- Lo que se ve al adjuntar, al terminar un agente y al cambiar el tamaño de los paneles (la línea por un lado y las flechas por otro) tiene seis diseños cada uno (`Looks.tsx`, `looks.css`), y todo se puede dejar sin animación. La
  muestra es la misma pieza que se usa de verdad, en pequeño. Están quietas hasta que se señalan: todas a la vez no se podrían mirar.
- Los ajustes van en grupos: lo de toda la aplicación, Aspecto, Trabajo y Agentes. Todo lo que se mueve está en Animaciones; «Consumo» solo
  aparece si hay un agente que lo diga.

## 33. Ayudar a escribir sin escribir por nadie

Para sugerir, completar o colorear hay que saber qué hay escrito en el prompt. El shell lo dice: su integración marca dónde empieza
el comando (`133;B`), y lo demás se lee de la pantalla (`line.ts`). No se guarda una copia de lo tecleado, que dejaría de ser cierta
con el historial, un atajo o lo que complete el propio shell.

- Nada se ejecuta. Una sugerencia, una opción o una corrección se escriben en el prompt, y la tecla Intro es de quien usa la terminal.
- Lo gris y los colores se dibujan encima de la terminal, no dentro: copiar, buscar y el historial solo ven lo real.
- Si el shell ya tiene sugerencias o colores, se dejan los suyos.
- Si un programa escribe encima de un comando, su color se va con él. xterm.js perdía de vista los colores de las líneas borradas y dejaba
  otros puestos para siempre; se le corrige al crear la terminal (`mendColors`).
- Con `Tab` solo se ofrece donde se sabe qué sigue (`specs.ts`). En lo demás, `Tab` es del shell, como siempre.
- Una corrección solo se propone tras un error, y con un programa, un subcomando o un script que existen.
- No hay nada de esto en un servidor, en un programa de pantalla completa ni donde se escribe una contraseña.

Las flechas con ⇧, ⌥ o Ctrl no significan nada para zsh ni Bash: tocan la campana y escriben el final de su secuencia (`;2A`). Mientras se
escribe un comando, ⇧ selecciona y ⌥ salta palabras o va a los extremos, como en cualquier campo. El shell dice una vez cuáles están libres
(`133;A;keys=…`): las que el usuario ya usa siguen siendo suyas. fish y PowerShell traen las suyas y no se tocan; los programas tampoco.

Lo seleccionado con el ratón también se borra de una vez, en el comando y en el mensaje de un agente. No hay una orden para eso: la aplicación
va con las flechas hasta el final de la selección y retrocede. En el shell se sabe cuántas letras son; en un agente se mira la pantalla tras
cada paso, y si no se llega, no se borra nada. Si la selección empieza en texto ya impreso, la tecla hace lo de siempre. Escribir encima de lo
seleccionado con el ratón no lo reemplaza: suele estar seleccionado para copiarlo.

Un clic lleva el cursor a esa parte de lo que se escribe, con las mismas flechas. No actúa sobre texto impreso, con una tecla pulsada, ni donde el
programa ya recibe el ratón. Se apaga en Ajustes › Comandos.

De cada letra puede salir algo: fuego, chispas, estrellas… (`bursts.ts`, Ajustes › Animaciones; de fábrica, nada). Se dibuja encima, en un lienzo
que solo existe mientras queda algo en el aire. Sale donde la letra ya se ve en pantalla, también en el cursor que dibuja un agente: con una
contraseña, que no se ve, no sale nada. Con el movimiento reducido no hay.

## 34. Comandos guardados

Un hueco es `{{nombre}}`, y `{{nombre=valor}}` dice lo que suele ser. Al rellenarlo, el comando queda en el prompt sin ejecutarse, con
lo escrito tal cual: quien lo rellena ve lo que va a ejecutar.

## 35. Escribir en varias a la vez

Es de una pestaña y se ve en cada panel mientras dura. Lo tecleado va a las terminales a la vista, nunca a un agente, que lo tomaría por
un mensaje, ni a una copia por `scp`. Lo que una terminal contesta sola a su programa, y lo que hace el ratón, no se repite en las demás.

## 36. Leer una salida larga

El comando se queda arriba mientras se ve su salida y no su línea. Filtrar no toca la terminal: abre la lista de las líneas que
coinciden, con su número, y al elegir una se va a ella.

Con un agente, lo que se queda arriba es tu mensaje, también mientras responde, y al subir, el que llevó a lo que se ve. Se busca en lo
que dibujó, por su marca (`❯`, `›` o `>`) contra el borde. Uno a pantalla completa ya lo muestra él, y ahí no se pone otro.

A su derecha hay dos flechas, al anterior y al siguiente (`⌘↑` y `⌘↓`), si hay varios y alguno no se ve. A pantalla completa lo que
pasó solo lo tiene el agente: se mueve con su rueda, mirando lo que dibuja, y se pulsa su fila de arriba, que lleva a ese mensaje
(`hop.ts`). Salen cuando esa fila se ha visto una vez; el agente que no la pone no las tiene. Una tecla o la rueda lo detienen.

## 37. Los archivos de un servidor, por la misma conexión

La terminal abre la conexión y deja que otras preguntas entren por ella (`ControlMaster`). Así no se pide la contraseña otra vez y cada
pregunta tarda lo que tarda la red. No se instala nada en el servidor: cada pregunta es un guion de `sh` con lo que hay en
cualquiera, y su propio `git` (`far.rs`).

- Una carpeta de allí se escribe `ssh://servidor/ruta`. Archivos, editor y cambios son los mismos de siempre; quien lee y escribe es otro.
- El panel sigue a la terminal: su carpeta se mira en `/proc`, o con `ps` y `lsof`. Si hay archivos abiertos, solo se cambia de carpeta al ir a otro repositorio.
- Al guardar se comprueba que nadie cambió el archivo, y se escribe en otro que después toma su lugar. Conserva sus permisos.
- Se pregunta menos que en este equipo (de 3 a 9 segundos), y como mucho seis cosas a la vez: un servidor suele admitir diez por conexión, y la terminal es una.
- Los enchufes de esas conexiones están en una carpeta privada, y se van al salir.
- En Windows el `ssh` del sistema no comparte conexiones. Cada pregunta entra por su cuenta, sin nadie que responda: hace falta una clave.

## 38. El editor y los servidores de lenguaje

Se usa el protocolo común (LSP) con los programas que ya estén instalados. ConsoleFlow no trae ni descarga ninguno: en Ajustes está
el comando de cada uno, y se deja en la terminal sin ejecutar.

- **Se pregunta una vez por proyecto.** Para conocer un proyecto, algunos ejecutan parte de él (`build.rs`, el TypeScript que trae). Abrir un archivo de otro no puede ser ejecutarlo.
- Rust los arranca y pasa los mensajes (`lang.rs`); lo que significan es cosa del editor (`help.ts`). Hay uno por lenguaje y proyecto, desde la carpeta más alta que lo es, para que los paquetes de un mismo proyecto lo compartan.
- Un archivo sigue abierto para el servidor mientras tenga pestaña. Así conoce lo que no se ha guardado en los que no están delante.
- Cambiar un nombre es todo o nada: si uno de los archivos no se puede cambiar, no se toca ninguno. Quedan sin guardar, con un botón para guardarlos.
- Lo que un servidor dice de un nombre llega como HTML. Solo se deja la forma del texto, sin imágenes, enlaces ni atributos.
- El que termina no se arranca otra vez solo: se dice, con su última línea y un botón. El que nadie usa se detiene: al minuto sin archivos abiertos, a los diez si son de un proyecto que no se ve.
- Los archivos de un servidor SSH no tienen esta ayuda: el programa tendría que estar allí.

## 39. Lo que mostraba cada terminal

Al abrir vuelve el texto de cada terminal, con sus colores, y una línea que dice de cuándo es. Es texto: nada se ejecuta otra vez.

- Se guarda un segundo después de cada comando, cada 20 segundos mientras algo imprime, y al salir. Un corte de luz se lleva solo lo último.
- Son como mucho 3000 líneas por terminal, en la misma base de datos. Se van cuando se olvida su terminal (sección 44), y todas al apagarlo en Ajustes → General.
- Lo que parece una clave se oculta antes de llegar al disco, aunque los colores o el borde de la pantalla la partan. Los comandos con un
  espacio delante o excluidos del historial no se guardan, ni lo que imprimieron. Ocultar baja el riesgo y no lo elimina.
- De un programa a pantalla completa (`vim`, `less`) vuelve lo que había debajo, no su pantalla.
- La carpeta la dice el shell en su prompt. Con `cd proyecto && claude` no vuelve al prompt en horas, así que se le pregunta al sistema. En
  Windows no se puede: PowerShell cambia de carpeta sin decírselo.

## 40. Varias cuentas del mismo agente

Claude Code y Codex guardan su sesión con su carpeta, y una variable dice cuál es (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). Una cuenta agregada es
una carpeta de ConsoleFlow; la principal es la de siempre, sin variable, y no se toca. Inicia sesión el propio programa, en el navegador.

- Instrucciones, skills y ajustes se enlazan, no se copian: un cambio se ve en todas. Lo que es de la cuenta no se comparte.
- La elegida vale para lo que se abra después, también para quien escribe `claude` en una terminal. Una sesión abierta no cambia de cuenta.
- Quitar una cierra su sesión y lleva su carpeta a la Papelera, con sus conversaciones. No se puede mientras esté en uso.
- Antigravity tiene una sola. Guarda su sesión en el llavero del sistema y no en su carpeta (probado con la 1.6.5), así que otra carpeta es la
  misma cuenta. Cambiar `HOME` sí las separaría, pero sus comandos dejarían de ver tu configuración de git y de lo demás.

## 41. Lo que hace cualquier terminal

- **Rueda.** El emulador manda un aviso por gesto y frena el trackpad a un tercio. Aquí, en los programas que usan el ratón o toda la
  pantalla, es un paso por cada línea recorrida. La velocidad se elige en Ajustes.
- **Portapapeles.** Un programa puede dejar texto (OSC 52), también desde un servidor. Si pregunta qué hay, no se le contesta: puede ser
  una clave.
- **Progreso, campana y avisos.** OSC 9;4 es una barra en la terminal, en su pestaña y en el Dock. La campana ilumina la terminal y marca
  la que no se ve. Se entienden los avisos de iTerm (9), rxvt (777) y kitty (99).
- **Colores de un comando.** Van encima del texto. Si un programa escribe otra cosa en esas celdas, se quitan.
- **Enlaces.** Uno partido por el borde es uno solo, aunque el salto lo haya puesto el programa.
- **Arrastrar entre terminales.** Una ruta, una imagen, una dirección o lo seleccionado. Dentro de su terminal el puntero sigue seleccionando;
  solo al salir a otra se lleva algo. Se llega a otra pestaña esperando sobre ella, o por su fila en la barra lateral.
- **Desde fuera.** Una carpeta en el icono del Dock, «Abrir con» o `open -a ConsoleFlow .` abre una terminal ahí. Lo soltado que no es un
  archivo se escribe tal cual.
- **Divisores.** Como en CodeFlow: un tirador, luz donde está el puntero y, al arrastrar, una flecha hacia donde va.
- Falta: varias ventanas, imágenes dibujadas en la terminal (sixel, iTerm, kitty), el protocolo de teclado de kitty y la entrada segura de teclado.

## 42. Lo que sigue en el servidor

«Mantener la sesión en el servidor» usa el `tmux` de allí. Uno propio obligaría a instalar algo en cada servidor.

- La conexión lleva un guion de `sh` que entra en su sesión o la crea (`KEEP`, en `remote.ts`). Se llama `cf-` y el principio del panel, y por eso
  al reconectar es la misma. Pasa entre comillas que `sh`, `zsh` y `fish` leen igual.
- Solo a las nuestras se les quita la barra y se les da el ratón. Las que ya tenías se abren como estén.
- Sin `tmux` se conecta como siempre y dice cómo instalarlo.
- El guion cuenta lo que pasa con un OSC propio (7373), que solo se escucha en una conexión.
- Cerrar no detiene nada en el servidor. Detenerlo es otra opción de la misma pregunta.
- El panel de archivos pregunta a `tmux` en qué carpeta está, porque para `/proc` la terminal es `tmux` y no el shell de dentro.

## 43. Conversaciones anteriores

Cada agente ya guarda las suyas; aquí solo se leen, al abrir la lista, y no se copia nada (`talks.rs`). Se toma el título o, si no tiene, cómo
empezó; y también su carpeta y su fecha. No salen las que abrió un programa (`claude -p`, `codex exec`) ni las de los ayudantes de otra.

Se retoma en su carpeta y con su cuenta, porque el agente no la encuentra de otro modo. Si ya está abierta aquí, se va a ella: dos a la vez
escribirían en el mismo sitio. Son como mucho 200 por agente y cuenta.

## 44. Terminales cerradas

Lo que se cierra queda en una lista, también al salir y volver a abrir. `⌘⇧T` reabre lo último; «Terminales cerradas», junto a Ajustes, deja elegir.
Vuelve en su carpeta y debajo de lo que mostraba, con un shell nuevo: nada se ejecuta otra vez (sección 12).

- Un panel vuelve a su sitio si sus vecinos siguen ahí; si no, en una pestaña.
- Son como mucho 40. De las que se abrieron y cerraron sin hacer nada solo queda la última.
- Olvidar una borra también lo que mostraba. Quitar un proyecto olvida las suyas.

## 45. Prompts guardados

Van aparte de los comandos: se dejan en el mensaje de un agente, no en un shell. Los huecos son los mismos (sección 34).

- Nunca se envía solo: queda escrito y la persona pulsa Intro. Sin ningún agente abierto, pasa a ser la tarea de uno nuevo.
- Se guarda desde la lista, desde lo seleccionado en una terminal o desde el mensaje que se está escribiendo. Sin agentes instalados no aparece.

## 46. Temas, mezclas y neón

Hay un tema para el modo oscuro y otro para el claro, y cada uno se recuerda. Un tema tiene un fondo y unos colores, y se eligen
juntos o por separado: «Fondo de Amoled con los colores de Dracula». Las paletas son las de CodeFlow.

- Al mezclar, un color que no se lee sobre el fondo nuevo se acerca al del texto hasta que se lee. Las pruebas recorren todos los
  temas con todos los acentos y todos los colores del prompt.
- El acento es el del tema mientras no se elija otro.
- El brillo neón es solo del modo oscuro. Con alto contraste no se ve.
- El acento «Arcoíris neón» pinta los rellenos y los contornos con todos los colores, quietos. El texto, el cursor y la selección usan uno
  solo, porque la terminal no admite degradados. Con alto contraste también se usa uno.
- Claude Code a pantalla completa dibuja su propia selección en azul. Al mostrarla se cambia por la de aquí, reconociendo los colores exactos
  que pide la versión 2.1.358 (`src/term/chosen.ts`), y solo en un agente que usa el ratón. Si una versión nueva los cambia, se verá su azul.
- La luz del panel de enfrente va por dentro: por fuera caía sobre el de al lado.

## 47. Fuentes y números

La lista trae seis fuentes incluidas y las conocidas que haya en el equipo, cada una escrita con su letra. La página no puede pedir
todas las instaladas, así que comprueba una lista de nombres; «Otra…» deja escribir cualquiera.

Un número se cambia con − y +, con las flechas o escribiéndolo. Si no cabe, dice entre cuáles y queda en el límite más cercano.

## 48. Programados

Un comando, algo en un servidor o un agente con su tarea: una vez, a una hora de ciertos días o cada tantos segundos, minutos u horas
(`schedule.ts`). Cada uno tiene su terminal, sin pestaña. «Ver» le pone una y cerrarla la devuelve atrás: no mirar algo no lo detiene.
Se abren desde arriba del panel lateral o con `⌘K`, no desde el menú de un proyecto: no son de ninguno.

- Solo corren con ConsoleFlow abierto, también con la ventana cerrada. Con el equipo dormido, no: haría falta un servicio del sistema aparte.
  Lo que no se pudo ejecutar a su hora se dice, o se ejecuta al volver si así se eligió. Lo de «cada tanto» no se acumula.
- Nunca hay dos a la vez del mismo: si le toca y aún sigue, se salta y se cuenta.
- Un comando pasa por tu shell con tu configuración, y sus vueltas quedan una debajo de otra. No se guardan al salir.
- Un servidor se abre con `BatchMode`: sin clave falla enseguida, en vez de esperar una contraseña que nadie va a escribir. Con `tmux`, cada
  uno tiene su sesión y vuelve a ella si aún no acabó.
- Un agente termina cuando se queda quieto, porque no se cierra solo. Si pide permiso, avisa y espera: aquí tampoco se aprueba nada solo.
  La vuelta siguiente empieza otra conversación; si tenías abierta la anterior, se queda contigo.
- Si algo falla se avisa siempre. El nombre sale en la notificación solo si se lo pusiste: si no, es el comando.

## 49. Secretos

Una clave que un comando usa sin que la vean el agente ni la terminal (`secrets.rs`). Una variable de entorno no sirve: quien la tiene
puede leerla con `echo`. El valor está en el llavero del sistema; en la base de datos solo queda el nombre, y no hay ninguna llamada que
lo devuelva a la página.

- Se pide con `cf-run --secret NOMBRE -- comando`. **El comando lo inicia ConsoleFlow, no `cf-run`**: si el valor pasara por quien
  pide, bastaría con pedir permiso para una cosa y quedárselo. A quien pide solo le llega la salida, con el valor tapado, también en
  base64, hexadecimal o dentro de una dirección.
- La solicitud es una de verdad, con su huella (sección 5), y se responde sobre la terminal que la hizo. Si algo de lo que se leyó
  cambia antes de responder, no vale.
- «Siempre» es para ese comando, en esa carpeta, con el mismo `PATH`, y mientras no cambien el programa, los archivos que nombra ni las
  recetas de la carpeta (`package.json`, `Makefile`…). Se guarda junto al valor: escribir en nuestra base de datos no lo concede.
- Las variables que hacen que un programa ejecute otra cosa antes (`NODE_OPTIONS`, `LD_PRELOAD`…) se ven en la solicitud.
- `cf-run` es la propia aplicación con otro nombre, por un enlace. En Windows es un programa aparte, porque uno con ventana no tiene
  consola donde escribir (`tauri.windows.conf.json`).

Lo que no puede impedir: el comando permitido tiene el valor, y puede guardarlo, enviarlo o imprimirlo de otra forma. Mientras corre, otro
programa del mismo usuario puede leer su entorno. Y el llavero de Windows y el de Linux, una vez abierta la sesión, no distinguen qué
programa pregunta; el de macOS sí. Por SSH no hay: el valor tendría que viajar al servidor.

Como la aplicación no tiene firma de Apple, macOS puede pedir la contraseña del llavero la primera vez que se usa un secreto después de
actualizar.

## 50. Dictado

Solo en macOS, con el reconocimiento que trae el sistema: no hay modelo que descargar ni que tener en memoria.

- **Siempre en el equipo.** Se exige el reconocimiento sin conexión. Si el Mac no tiene el idioma, se dice y se lleva a donde se agrega;
  no se recurre a los servidores de Apple.
- **Necesita el Dictado de macOS activado.** Apagado, el sistema rechaza cualquier reconocimiento, también sin conexión y con los permisos
  dados. No llega como error: antes de escuchar se mira qué falta (Dictado, idioma y
  los dos permisos) y una ventana lo muestra, lleva a cada sitio y lo marca cuando está. La aplicación no cambia ajustes del sistema.
  Que está apagado se lee de sus preferencias, que Apple no documenta: por eso también se puede intentar igualmente.
- **En otro proceso.** Es la propia aplicación iniciada con `--dictate`, y vive lo que dura el dictado. Apagado no ocupa nada, y si macOS
  lo detiene por falta de un permiso, no se lleva las terminales. Si la aplicación desaparece, termina solo.
- **Nunca pulsa Enter.** Cada frase se escribe cuando ya no va a cambiar, donde esté el teclado. En un shell va como un comando: sin
  mayúscula inicial ni punto final. Detrás de una ventana abierta no se escribe: se ofrece copiarla.
- **Se ve y se apaga.** Mientras escucha hay una cápsula con el nivel y las palabras. Se apaga con un silencio largo y al ocultar la ventana.
- **El micrófono se elige.** Si el elegido no está conectado, se usa el del sistema y se avisa.
- El idioma por defecto es el del sistema, no el de la aplicación: es el de quien habla.

En desarrollo la aplicación nace de una terminal, y macOS le atribuiría a esa terminal los permisos. Por eso, solo en las compilaciones de
desarrollo, el proceso que escucha se inicia de nuevo respondiendo por sí mismo. Como no hay firma de Apple, macOS puede volver a pedir los
permisos después de actualizar.

## 52. El sonido lo pone la aplicación

Antes lo ponía la notificación del sistema, que solo sale con otra aplicación delante: con ConsoleFlow a la vista no sonaba nada. Ahora se
genera en la ventana, sin archivos. Son dos toques, uno para lo que terminó y otro para lo que espera o falló, y se eligen el tono y el
volumen. La terminal que estás viendo no suena, salvo que lo pidas. Varios a la vez son uno. Si la ventana no puede sonar, se pide al
sistema. No conoce los modos de concentración del equipo: para callarlo está el horario de silencio.

## 53. El historial que no se ve se guarda comprimido

xterm.js guarda doce bytes por celda de todo el ancho, escrita o no. Las líneas fuera de la vista se guardan con un byte por letra y una
entrada por cambio de color, a los dos segundos de quedar quieta la terminal. Se restauran al pedirlas a su lista (`lines.get`), que es por
donde pasan la búsqueda, la copia, el cambio de ancho y el dibujo.

- **Toca partes internas de xterm.js.** Antes de empezar comprueba que tienen la forma conocida; si una versión nueva las cambia, no comprime
  nada y todo sigue igual, con más memoria.
- **La línea no cambia de forma.** Solo lleva menos números dentro, sin propiedades nuevas ni accesores.
- **Un solo temporizador.** Quitarlo y ponerlo en cada escritura bajaba la salida masiva a dos tercios de su velocidad.
- **Durante una salida larga no comprime**, porque esas líneas están a punto de irse.

## 54. Las herramientas Flow

Todas trabajan sin IA y sobre lo que la terminal ya tiene. Ninguna está en el camino de lo que se escribe o se imprime.

- **Lens no adivina.** El formato de unas pruebas se reconoce por las líneas que solo escribe ese programa. Los archivos que no llegaron a
  cargarse se cuentan aparte: no son pruebas que fallan. Se leen como mucho las últimas 20.000 líneas o un millón de caracteres, y se dice.
- **El salto busca el texto, no el número de línea.** Al cambiar el ancho las filas son otras. Si la línea ya no está, o hay duda de cuál
  es, se enseña el texto capturado y se avisa.
- **Time Machine no guarda nada que el historial no permita.** Los comandos y traspasos siguen a «Recordar los comandos», los días y las
  exclusiones; su salida exige además «Recuperar lo que mostraba cada terminal», y solo queda la de los últimos 500. Apagar eso la borra.
- **Workspaces desconfía del archivo.** Las carpetas no salen del proyecto, un comando es una línea sin caracteres invisibles, y lo que no
  se conoce se rechaza en vez de ignorarse. Se ve el comando final, completo. El permiso vale para esa vez: no se recuerda, porque el archivo
  puede cambiar con el repositorio. Los agentes se abren sin iniciar. Al guardar, algo que parece una clave impide escribir el archivo.
- **Replay escribe en una terminal a la vista**, cuando su shell dice que está listo. Sin esa señal no ejecuta nada. Un paso va bien si
  termina en 0, o en el código que pida un criterio suyo.
- **Publicar se pregunta en cada ejecución.** Se reconocen `git push`, `npm publish`, `terraform apply` y otros. Es una red y no una
  garantía: un script propio puede publicar sin que se note, y para eso cada paso se puede marcar para que pregunte.
- **Compare no concluye si la receta cambió.** Cada ejecución guarda los pasos y criterios que tenía. Solo dice qué criterios se cumplen; no
  elige una ganadora. Quedan las 50 últimas de cada receta. Con el historial apagado solo viven hasta cerrar la aplicación.

**El SDK de extensiones se deja para después.** Un visualizador, un monitor y un adaptador tienen hoy una sola forma cada uno, y las de
Lens, Workspaces y Replay acaban de nacer. Publicarlas ahora obligaría a mantener algo que aún no se ha usado. Antes hace falta que pasen
por una versión publicada sin cambiar y que un segundo visualizador interno use la misma entrada. Cuando exista: una extensión recibirá
solo el texto que se le abre, declarará cada permiso, correrá aislada, sin acceso a archivos, a la red ni a los secretos, y nunca ejecutará
comandos por sí misma.

## 55. Una luz es de su momento

El destello de la campana era un elemento que quedaba en su panel, y volvía a animarse cada vez que se mostraba: al ir de un agente a otro se
encendía el borde sin que nada hubiera sonado. Ahora, como el de los agentes que terminan, solo se enciende si suena con el panel delante. Lo
que sonó sin nadie queda en su fila.

## 56. Leer una respuesta

El modo de lectura anterior tenía vistas, categorías, resúmenes y una pantalla de ajustes, y se quitó por complejo. Vuelve solo lo que se
usaba: ver la respuesta como una página.

- **El texto es el suyo.** Sale entero del registro de cada agente (`answers.rs`), que solo se lee. No se resume, no se clasifica y no se
  guarda. Lo que está en negrita lo puso el agente.
- **Una sola vista y un ajuste:** apagado, al pedirlo (así viene) o abrir las largas. El botón resalta, sin color, si la respuesta tiene títulos,
  tablas, listas o más de 1.200 caracteres.
- **La terminal sigue debajo.** Se vuelve con Escape, al escribir o cuando el agente trabaja de nuevo.
- **No pide nada fuera.** Sin imágenes, estilos ni scripts; un enlace solo se abre al pulsarlo.
- Un agente escrito a mano en un shell no dice cuál es su conversación: se toma la que coincide con lo que hay en pantalla, y con dudas no
  se muestra ninguna.

## 57. Un panel que no tira de las terminales

Mover el borde de la lista cambiaba un ajuste a cada paso, y cualquier ajuste volvía a pintar todas las terminales, también las que no se ven:
cuanto más había abierto, más costaba. Lo mismo pasaba al abrirla o cerrarla y al llegar el consumo de un plan, en mitad del trabajo.

- **Solo se repinta por un color, una letra o el prompt** (`repaints`). Lo demás no toca las terminales.
- **Mientras se arrastra, solo cambia la página.** El ancho se guarda una vez, al soltar. Cada terminal cambia de tamaño cuando el borde
  descansa: cada tamaño nuevo hace que su programa se dibuje otra vez entero, y un agente lo hacía decenas de veces.
- **Un agente que cambia de paso vuelve a dibujar su fila**, y no la lista ni su terminal.
- Medido con cinco agentes simulados, sobre la aplicación de prueba: por paso de arrastre, de 4–5 ms a 1, y de 53 redibujados a ninguno; al
  abrir y cerrar, de 10 ms a 6, y de 5 fotogramas perdidos en 192 a ninguno.

**En la cabecera, qué hace y cuánto lleva**, en gris. Antes repetía el mensaje entero en el color de la aplicación, y el nombre y la carpeta se
quedaban sin sitio. El mensaje se lee al pulsar ahí. Solo los hooks de Claude dicen el paso; de los demás se sabe que trabajan y desde cuándo.

## 58. Una terminal viva, desde el teléfono

Un servidor SSH propio (`src-tauri/remote`) que solo enseña las terminales que se eligieron. Viene apagado, se enciende cada vez a mano y se
acaba al salir. No abre procesos, no acepta órdenes sueltas, ni archivos, ni túneles. El `sshd` del equipo daría todo eso.

- **Los dispositivos están en el llavero**, como lo permitido para siempre (sección 49): en la base de datos, cualquiera que escriba en ella
  podría añadir uno. De cada clave se guarda la parte pública, sin su comentario.
- **Viajan texto y colores, y nada más.** La página lee las celdas de la pantalla o del historial y las manda con los números de su color. El
  servidor los comprueba: ninguna secuencia de un programa llega al teléfono. Solo van las líneas que cambian, y solo mientras alguien mira.
- **Cada teléfono tiene su alto y su sitio en el historial.** La terminal del equipo no cambia de tamaño por él.
- **Escribe uno.** El primero que entra en una terminal; los demás miran y se les dice quién escribe. El teclado del equipo no cuenta.
- **El turno no se hereda.** Si quien escribía se va, no escribe nadie hasta que alguien vuelva a entrar en esa terminal. Quien miraba puede
  estar tecleando sin saber que ahora sí vale. El mismo dispositivo sí recupera su turno: si perdió la red, su sesión anterior sigue un rato.
- **Un dispositivo es su clave, no su nombre.** Otra clave con el mismo nombre es otro dispositivo.
- **Con el equipo bloqueado, SSH sigue.** Es cuando más falta hace: quien lo encendió se ha ido. Lo que limita es el tiempo para escribir.
- **El intercambio de claves es poscuántico si el cliente sabe** (`mlkem768x25519-sha256`), y si no, `curve25519-sha256`.
- **Escribir caduca**, a los 30 minutos si no se dice otra cosa, con el reloj del servidor y aunque el equipo duerma. Mirar sigue.
- **«Responder» es para no equivocarse, no para encerrar a nadie.** Deja pasar texto y no lo que interrumpe o cierra un programa. Solo está
  cuando el proceso es el agente: si se escribió en un shell, al acabar quedaría el shell. A un agente se le puede pedir que ejecute algo.
- **Que alguien entra se dice siempre**, también en las horas de silencio, y se le puede expulsar desde el aviso o desde arriba.
- Solo escucha en direcciones privadas. Llegar desde fuera es cosa de una VPN; las que tiene el equipo se ofrecen por su nombre.

Cómo se usa, y lo que falta por probar, en [Acceso SSH](ACCESO-SSH.md).
