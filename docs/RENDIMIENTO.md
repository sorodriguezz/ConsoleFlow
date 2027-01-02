# Rendimiento

Medido con `pnpm bench`, sobre la compilación optimizada y la ventana real. Las muestras sin resumir y las condiciones
están en [`bench/`](bench/).

## Resultados

<!-- TABLA -->
Los tiempos son mediana · **p95** · desviación. Hay 30 muestras de cada arranque (15 con tu perfil) y de la solicitud, y 60 de cada eco.

| | Meta | Antes | Después | |
|---|---|---|---|---|
| Arranque en caliente, ms | p95 ≤ 750 | 639 · **763** · ±47,7 | 350 · **365** · ±10,7 | cumple |
| Arranque en frío, ms | p95 ≤ 1500 | 617 · **716** · ±47,1 | 363 · **390** · ±13,9 | cumple |
| Arranque con tu perfil, ms | se registra | 685 · **774** · ±40,9 | 362 · **397** · ±16,4 | — |
| Tecla a eco en reposo, ms | p95 ≤ 30 | 13 · **27** · ±6,6 | 12 · **22** · ±6,7 | cumple |
| — ya procesada por el emulador, ms |  | 1 · **11** · ±3,2 | 1 · **1** · ±0,5 | — |
| Tecla a eco con otro panel imprimiendo, ms | p95 ≤ 60 | 24 · **34** · ±7 | 26 · **33** · ±5,1 | cumple |
| Solicitud de permiso a indicador, ms | p95 ≤ 250 | 9 · **16** · ±4,6 | 11 · **17** · ±5,5 | cumple |
| Estrés: líneas rotas, marcas fuera de lugar, terminales con teclas perdidas | 0 · 0 · 0 | 0 · 0 · 0 | 0 · 0 · 0 | cumple |
| Estrés: velocidad con las 8 a la vista | se registra | 2,7 MiB/s | 25,9 MiB/s | — |
| Procesador en reposo, con el teclado en la terminal, % de un núcleo | < 1 | 1,4 (sin anotar si tenía el teclado) | 2,8 | **no cumple** |
| Procesador en reposo, sin el teclado en ella, % de un núcleo | < 1 | — | 0,1 | cumple |
| Memoria con una terminal (WebKit incluido) | se registra | 223 MiB | 216 MiB | — |
| Memoria por terminal más | se registra | 34,4 MiB | 7,2 MiB | — |
| Memoria tras abrir y cerrar 100 terminales | se registra | 528 → 1458 MiB | 349 → 391 MiB | — |
| Terminales cerradas que siguen en memoria, de 100 | ≤ 1 | — | 1 | cumple |
| Shells que quedan al cerrar y al salir | 0 · 0 | 0 · 0 | 0 · 0 | cumple |
<!-- /TABLA -->

## Condiciones

MacBook Air (Mac16,13), Apple M4, 10 núcleos, 16 GB, macOS 27.3, WebKit 22626.1.17, conectado a la corriente. Ventana de
1280×800, JetBrains Mono 14, zsh 5.9 con un archivo de arranque mínimo, 10.000 líneas de historial, perfil aparte.

<!-- CARGA -->
**El equipo no estuvo igual de libre las dos veces.** La carga, con 10 núcleos, fue de entre 26 y 65 en la primera medición
y de entre 2 y 7 en la segunda. Los tiempos y la velocidad de las dos columnas no se pueden comparar entre sí: la mejora
es sobre todo del equipo. Los cambios que sí son del programa están explicados más abajo.
<!-- /CARGA -->

Es un solo equipo. No hay medidas en Windows ni en Linux: en Linux las pruebas corrieron dentro de un contenedor, sin
pantalla real, y ahí medir latencia no dice nada.

## Qué mide cada una

- **Arranque**: desde que se lanza el programa hasta que el primer prompt está en pantalla. En frío, cada muestra usa una
  copia nueva del programa y un perfil vacío, así que el sistema no la ha leído ni revisado. No se reinicia el equipo: un
  arranque tras encenderlo puede tardar más. «Tu perfil» usa el `.zshrc` de quien mide.
- **Tecla a eco**: la letra entra por el camino del teclado. Se anotan tres momentos: el emulador ya la procesó, ya la
  dibujó, y empezó el cuadro siguiente, que es cuando el anterior se entregó a la pantalla. La meta se compara con el
  tercero. No incluye el teclado físico ni el panel. WebKit da milisegundos enteros.
- **Solicitud**: desde que Rust recibe la petición de permiso hasta que está dibujada en la barra lateral.
- **Estrés**: ocho terminales; una imprime 101 MiB con colores, tildes y caracteres anchos, un chat responde palabra por
  palabra y se escribe en las otras siete. Cada mil líneas hay una marca numerada: si falta una o llega fuera de orden,
  se nota. El chat ya no existe en la aplicación, y la prueba ya no lo incluye; estas cifras son de cuando estaba. Al final se comparan las líneas del historial y lo que recibió cada programa.
- **Reposo**: 20 segundos con el teclado en la terminal y otros 20 sin él, tras 18 sin tocar nada. Suma la aplicación y sus
  procesos de WebKit. La primera medición no anotó si la ventana tenía el teclado.
- **Ciclos**: abrir y cerrar 100 terminales, y buscar shells que hayan quedado.

## Qué se encontró y qué cambió

- **Las terminales cerradas no se liberaban** (corregido). Cada una dejaba unos 9 MiB. El componente que dibuja con WebGL
  (`@xterm/addon-webgl` 0.19) no apaga el temporizador de su cursor al desecharse, y el temporizador sujetaba la terminal
  entera. Ahora se apaga antes. Una prueba cuenta los temporizadores tras abrir y cerrar, y falla sin el arreglo.
- **Una carpeta recién abierta podía no guardarse** (corregido). Tras un `cd` a un repositorio se esperaba a Git antes de
  guardar. Si Git tardaba y la aplicación se cerraba de golpe, al volver se abría la carpeta anterior.
- **El reposo no cumple con el teclado en la terminal**: entre 1,4 % y 3,2 % de un núcleo, según la vez, y casi cero sin él. Lo que
  queda es el cursor de WebKit, que parpadea en el campo invisible que recibe las teclas. Se probó a ocultarlo, recortarlo,
  sacarlo de la página y darle su propia capa, sin diferencia clara, y WebKit no tiene un ajuste para apagarlo. Quitarle el
  foco a ese campo lo resuelve, pero se perderían las tildes y las teclas muertas, así que se deja como está.
- **El cursor de la terminal se queda quieto** tras 15 segundos sin teclas. Alternando las dos formas en la misma ventana,
  con el teclado en ella, el gasto baja entre un cuarto y un tercio (de 4,6 % a 3,2 % y de 2,4 % a 1,6 %).

- **El diseño nuevo no empeora nada que se note.** La columna «Después» es ya la suya; la medición anterior a él está en
  [`bench/2026-12-25-despues.json`](bench/2026-12-25-despues.json). El arranque sale unos 30 ms más lento. El reposo con el
  teclado dio 2,6 % y 2,8 %, dentro del margen que ya se había visto. Lo demás varía lo mismo que de una vez a otra. La memoria tras 100 terminales sube y baja según cuándo limpie WebKit, así que
  ahora se cuenta también cuántas terminales cerradas siguen en ella.

- **El historial ocupaba 16 veces lo necesario** (corregido, 30-12-2026). Con 10.000 líneas de 142 columnas, las celdas de cada terminal
  pasan de 16,3 MB a 1,0 MB. Con cuatro terminales así, el proceso de la interfaz dio una mediana de 263 MB sin el cambio (de 205 a 326, 8
  tandas) y de 194 MB con él (de 138 a 300, 8 tandas), alternando las dos formas en el mismo binario. La dispersión es de WebKit, que en una
  aplicación quieta no recoge lo que ya no se usa. La velocidad con salida masiva queda igual: unos 85 MB/s de `cat` y unos 36 MiB/s con
  ocho terminales, de las dos formas.
- **Las marcas de los comandos que ya no se recuerdan quedaban vivas** (corregido, 30-12-2026). Tras 1.200 comandos en una terminal había
  3.602 marcas; ahora, 1.502, y no crecen.
- **Las luces de «sin leer» que siguen hasta leerlo se repintaban en cada cuadro** (corregido, 30-12-2026). «Luz que recorre» gastaba
  cerca de un 30 % de un núcleo entre los tres procesos, y ahora un 3 %. «Aurora», de 29 % a 2 %. «Reflejo», de 25 % a 3 %.
- **Un agente trabajando cuesta** alrededor de un 15 % de un núcleo a la vista y entre un 6 % y un 9 % en otra pestaña, con doce dibujos por segundo.
  Espaciar los acuses de recibo de 20 a 500 ms no dio una diferencia clara, y se dejó como estaba.

El arranque se reparte así, en una muestra de 8 con el equipo cargado: unos 320 ms de macOS preparando la ventana y WebKit, 50 ms de la página
y 165 ms del shell y su primer prompt.

## Comparar con Warp: pendiente

Warp no está instalado en este equipo. No se afirma que ConsoleFlow sea más rápida ni más lenta.

1. El mismo equipo, con corriente, sin otros trabajos y la misma ventana, fuente, shell e historial.
2. Alterna el orden, A-B-B-A, con al menos 30 muestras de cada escenario; 100 para el p95.
3. Los tiempos internos de ConsoleFlow no sirven para comparar, porque de Warp no se tienen. Graba la pantalla de ambos a
   240 cuadros por segundo con el teclado a la vista, y cuenta cuadros desde la tecla hasta la letra.
4. Arranque: en la misma grabación, desde el clic hasta el prompt. En frío, tras reiniciar el equipo.
5. Carga: `cat` de un mismo archivo de 100 MiB, medido con `time`, mientras se escribe en otro panel.
6. Informa mediana, p95 y desviación.

## Acceso SSH

`pnpm bench ssh`, el 2 de enero de 2027, con el `ssh` del mismo equipo como teléfono: es el tiempo del programa, sin el de la red. «Trabajando»
es un agente que cambia una línea ocho veces por segundo. Las muestras de la pasada completa están en [`bench/`](bench/2027-01-02-ssh.json).

| | Meta | Medido |
|---|---|---|
| Memoria de más, encendido y sin nadie | < 5 MiB | no se nota |
| Memoria de más, uno mirando una terminal quieta | < 10 MiB | no se nota |
| Memoria de más, uno con un agente trabajando | < 15 MiB | 3 a 5 MiB |
| Memoria de más, cuatro con un agente trabajando | < 40 MiB | 8 a 12 MiB |
| Procesador de más, encendido, con nadie o con uno en reposo | < 0,2 % de un núcleo | no se nota |
| Procesador de más, uno con un agente trabajando | < 2 % | 1,9 y 2,7 % |
| Procesador de más, cuatro con un agente trabajando | < 5 % | 1,9 y 1,6 % |
| Tecla del teléfono a su eco en el teléfono, mediana · p95 · p99 | se registra | 13,5 · 24,2 · 26 ms |
| Red por teléfono, con un agente trabajando | se registra | 1,2 KiB/s |
| Red por teléfono, con un registro que no para (53 MiB/s) | se registra | 22 KiB/s |
| Imágenes por segundo del equipo durante ese registro, sin nadie y con cuatro | iguales | 60 y 60 |
| Memoria del programa tras 1002 visitas | igual | 29 → 29 MiB |

- **El procesador es una cifra floja.** La misma carga, sin ningún teléfono, varió hasta 3,7 puntos entre dos medidas. Por eso se mide antes y
  después y se resta la media. La pasada completa se hizo cuando solo se medía antes, y daba 4,5 y 7,3 %: la tabla usa las dos siguientes.
- Solo viajan las líneas que cambian. El historial no se manda entero: cada teléfono pide la parte que mira.
- El primer cambio sale en el acto y los que le siguen se agrupan cada 60 ms. Antes esperaban todos, y el eco tardaba 77 ms de mediana.
- No está medido lo que pasa después de 24 horas.
