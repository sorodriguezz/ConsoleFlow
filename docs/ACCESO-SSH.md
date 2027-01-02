# Una terminal en curso, desde el teléfono

Comparte terminales que ya están abiertas con un cliente SSH como Termius. Viene apagado. El equipo tiene que seguir encendido, despierto y
con ConsoleFlow abierto. No hace falta activar el inicio de sesión remoto del sistema.

## La primera vez

1. En Termius crea una clave **Ed25519** y copia su parte pública. La privada se queda en el teléfono.
2. En Ajustes → Acceso SSH, «Añadir un dispositivo…»: un nombre y esa clave. Queda en el llavero del equipo y no hay que pegarla otra vez.
3. Elige la dirección: la de la red local, o la de una VPN. `127.0.0.1` solo sirve para probar desde el mismo equipo.
4. Elige qué puede hacer en cada terminal y pulsa «Iniciar SSH».
5. En Termius crea un servidor con esa dirección, el puerto, el usuario `consoleflow` y la clave. Antes de aceptar, comprueba que la huella es
   la que dice Ajustes. Si no lo es, no sigas.

Las demás veces basta con elegir las terminales e iniciar: la dirección, el puerto y los dispositivos se recuerdan.

## Qué puede hacer en cada una

| | Mira | Escribe |
|---|---|---|
| Solo lectura | La pantalla y su historial | No |
| Responder | Igual | Texto, Intro, Escape y flechas, a un agente. No lo que lo interrumpe o lo cierra |
| Control | Igual | Todo, como tu teclado |

**Control es tu teclado, con tus permisos.** Desde una terminal se llega a otras carpetas, claves y servicios. «Responder» evita errores, pero
un agente puede ejecutar lo que se le pida. Y en cualquiera de las tres se ve todo lo que haya escrito, también un secreto.

Escribir caduca al tiempo que elijas. Después solo se mira, hasta que lo renueves en el equipo.

## En el teléfono

- Un número e Intro entran en una terminal. `Ctrl+]` vuelve al menú, y allí `q` sale.
- RePág y AvPág, o deslizar si el cliente lo manda como una rueda, recorren el historial. Al escribir vuelve al final.
- Entran hasta cuatro a la vez. En una misma terminal escribe el primero que entró; los demás miran. Cuando se va no escribe nadie: para
  hacerlo tú, `Ctrl+]` y vuelve a entrar.
- Lo que no cabe a lo ancho se corta siguiendo el cursor. En horizontal se ve más.
- Si la red se pierde sin avisar, el equipo puede tardar cerca de un minuto en darse cuenta.

## En el equipo

Cuando alguien entra sale un aviso con «Expulsar». El icono de arriba dice cuántos hay, y desde él se expulsa, se renueva el tiempo o se
detiene todo. Quien se expulsa no puede volver hasta que se inicie SSH otra vez; para que no vuelva nunca, quítalo de la lista.

Cerrar una terminal la quita del teléfono. Salir de ConsoleFlow corta el acceso.

## Qué pasa cuando…

| | |
|---|---|
| Dos entran a la vez en una terminal | Escribe uno. Al otro se le dice quién |
| Se acaba el tiempo mientras escribes | Lo que llega después no se escribe, y se dice |
| Expulsas a alguien, o quitas su dispositivo | Se corta en el acto, y no puede volver a entrar |
| Cierras una terminal y abres otra | La nueva no se comparte, aunque ocupe el mismo sitio |
| El teléfono pierde la red | El programa sigue. Al volver, el mismo dispositivo recupera su sitio y su turno |
| Llega un quinto teléfono | Se le dice que no hay sitio |
| Un teléfono va muy lento | Se salta pantallas intermedias. No frena a los demás ni al equipo |
| Bloqueas el equipo | SSH sigue, con el mismo tiempo para escribir |
| El equipo se duerme | Nadie llega a él, y el tiempo para escribir corre igual. Al despertar, vuelve a conectar. Si su dirección cambió, detén SSH e inícialo con la nueva |

Los dos últimos no tienen prueba automática.

## Fuera de casa

**No abras este puerto en el router.** Usa una VPN en los dos equipos: así el teléfono llega a una dirección privada y nada queda a la vista
de Internet. ConsoleFlow solo escucha en direcciones privadas y en las de `100.64.0.0/10`.

- [Tailscale](https://tailscale.com/download) es lo más sencillo: se instala en los dos con la misma cuenta, y su dirección sale en la lista.
- [WireGuard](https://www.wireguard.com/quickstart/) no depende de nadie, pero hace falta que el router deje entrar su puerto UDP, o un
  servidor propio en medio si el proveedor no da una dirección pública.

## Pruebas

```sh
pnpm test:rust                                    # el servidor, con el `ssh` del equipo
pnpm desktop:build && pnpm test:desktop ssh-access  # la aplicación entera, con dos teléfonos
```

Falta probarlo con Termius en un teléfono de verdad: el teclado, los acentos, girar la pantalla, deslizar y volver después de perder la red.
