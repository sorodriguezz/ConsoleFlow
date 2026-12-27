import type { OfferKind } from "../lib/contracts";
import { t } from "../lib/i18n";
import { writing } from "./line";

/** What each program takes after its name, for the ones used every day. It is not all of it: what is not here is left to
 *  the shell, which has its own way of completing. */

/** What only the disk, a program or the app itself know. */
export type Source = OfferKind | "changed" | "hosts";
export interface Offered {
  name: string;
  about: string;
  /** Another word comes after it, or it is written up to here and goes on. */
  open?: boolean;
}
interface Spec {
  about: [string, string];
  subs?: Record<string, Spec>;
  /** `-m=` takes a value after it, which is nobody's to offer. */
  flags?: [string, string, string][];
  args?: Source[];
}

/** `-a --all: todo: everything; -m=: mensaje: message` */
const flagsOf = (text: string): [string, string, string][] =>
  text.split(";").flatMap((one) => {
    const [names, es, en] = one.split(":").map((part) => part.trim());
    return names.split(" ").map((name): [string, string, string] => [name, es, en]);
  });
const s = (es: string, en: string, flags = "", args: Source[] = [], subs?: Record<string, Spec>): Spec => ({ about: [es, en], flags: flags ? flagsOf(flags) : [], args, subs });

const git = s("", "", "", [], {
  add: s("preparar cambios para confirmarlos", "stage changes for the next commit", "-A --all: todo, también lo borrado: everything, also what was deleted; -p --patch: elegir trozo a trozo: choose piece by piece; -u --update: solo lo que Git ya sigue: only what Git already tracks; -n --dry-run: decir qué haría: say what it would do", ["changed"]),
  branch: s("ver, crear o borrar ramas", "list, create or delete branches", "-a --all: también las del servidor: also the ones of the server; -d --delete: borrar una ya unida: delete a merged one; -D: borrar aunque no esté unida: delete it even if it is not merged; -m --move: cambiarle el nombre: rename it; -v --verbose: con su último commit: with its last commit; -r --remotes: solo las del servidor: only the ones of the server; --merged: las ya unidas: the merged ones; --show-current: la de ahora: the current one", ["branches"]),
  checkout: s("cambiar de rama o recuperar archivos", "switch branches or restore files", "-b=: crear una rama e ir a ella: create a branch and go to it; -f --force: perder los cambios: lose the changes; --ours: quedarse con lo mío: keep mine; --theirs: quedarse con lo suyo: keep theirs; --track: seguir la del servidor: follow the one of the server", ["branches", "changed", "tags"]),
  "cherry-pick": s("traer un commit de otra rama", "bring a commit from another branch", "--continue: seguir tras un conflicto: go on after a conflict; --abort: dejarlo como estaba: leave it as it was; --skip: saltar este: skip this one; -n --no-commit: sin confirmar: without committing; -x: decir de dónde viene: say where it comes from", ["branches"]),
  clean: s("borrar lo que Git no sigue", "delete what Git does not track", "-n --dry-run: decir qué borraría: say what it would delete; -f --force: borrarlo: delete it; -d: también carpetas: also folders; -x: también lo ignorado: also what is ignored"),
  clone: s("copiar un repositorio", "copy a repository", "--depth=: solo los últimos commits: only the last commits; -b= --branch=: empezar en esa rama: start on that branch; --recurse-submodules: con sus submódulos: with its submodules"),
  commit: s("confirmar lo preparado", "record the staged changes", "-m= --message=: el mensaje: the message; -a --all: con todo lo modificado: with everything modified; --amend: cambiar el último: change the last one; --no-edit: con el mismo mensaje: with the same message; --no-verify: sin pasar por los hooks: without going through the hooks; --allow-empty: aunque no cambie nada: even if nothing changes; -s --signoff: con la línea Signed-off-by: with the Signed-off-by line; -v --verbose: ver los cambios al escribir: see the changes while writing; --fixup=: arregla uno anterior: fixes an earlier one"),
  config: s("ver o cambiar la configuración", "see or change the configuration", "--global: la de toda tu cuenta: the one of your whole account; --local: la de este repositorio: the one of this repository; -l --list: verla toda: see all of it; --get=: el valor de una clave: the value of a key; --unset=: quitar una clave: remove a key; -e --edit: abrirla en el editor: open it in the editor"),
  diff: s("ver qué cambió", "see what changed", "--staged --cached: lo preparado: what is staged; --stat: solo cuánto en cada archivo: only how much in each file; --name-only: solo los nombres: only the names; --word-diff: palabra a palabra: word by word; -w --ignore-all-space: sin contar los espacios: without counting spaces", ["changed", "branches"]),
  fetch: s("preguntar al servidor qué hay de nuevo", "ask the server what is new", "--all: a todos los servidores: all the servers; -p --prune: olvidar las ramas que ya no están: forget the branches that are gone; -t --tags: también las etiquetas: also the tags", ["remotes"]),
  init: s("empezar un repositorio aquí", "start a repository here", "-b= --initial-branch=: el nombre de la primera rama: the name of the first branch; --bare: sin archivos de trabajo: without working files"),
  log: s("ver los commits", "see the commits", "--oneline: uno por línea: one per line; --graph: dibujar las ramas: draw the branches; --all: de todas las ramas: of every branch; -n=: cuántos: how many; -p --patch: con sus cambios: with their changes; --stat: con cuánto cambió: with how much changed; --author=: de una persona: of a person; --since=: desde una fecha: since a date; --follow: aunque el archivo cambiara de nombre: even if the file was renamed", ["branches"]),
  merge: s("unir otra rama a esta", "merge another branch into this one", "--no-ff: siempre con un commit: always with a commit; --ff-only: solo si no hace falta: only if none is needed; --squash: todo en un commit: all in one commit; --abort: dejarlo como estaba: leave it as it was; --continue: seguir tras un conflicto: go on after a conflict", ["branches"]),
  mv: s("mover o cambiar de nombre", "move or rename"),
  pull: s("traer lo del servidor y unirlo", "bring what the server has and merge it", "-r --rebase: poner lo mío encima: put mine on top; --ff-only: solo si es directo: only if it is direct; --autostash: guardar lo mío mientras: keep mine meanwhile; --no-rebase: unir con un commit: merge with a commit", ["remotes"]),
  push: s("enviar tus commits al servidor", "send your commits to the server", "-u= --set-upstream=: y seguir esa rama: and follow that branch; --force-with-lease: reemplazar, si nadie más subió: replace, if nobody else pushed; -f --force: reemplazar lo que haya: replace whatever there is; --tags: también las etiquetas: also the tags; -d= --delete=: borrar una del servidor: delete one of the server; -n --dry-run: decir qué haría: say what it would do", ["remotes"]),
  rebase: s("volver a poner tus commits sobre otra rama", "put your commits again on top of another branch", "-i --interactive: elegir qué hacer con cada uno: choose what to do with each; --continue: seguir tras un conflicto: go on after a conflict; --abort: dejarlo como estaba: leave it as it was; --skip: saltar este: skip this one; --onto=: sobre otra base: onto another base; --autostash: guardar lo mío mientras: keep mine meanwhile", ["branches"]),
  reflog: s("por dónde ha pasado HEAD", "where HEAD has been"),
  remote: s("los servidores de este repositorio", "the servers of this repository", "-v --verbose: con su dirección: with their address", ["remotes"], {
    add: s("añadir uno", "add one"),
    remove: s("quitarlo", "remove it", "", ["remotes"]),
    rename: s("cambiarle el nombre", "rename it", "", ["remotes"]),
    "set-url": s("cambiar su dirección", "change its address", "", ["remotes"]),
    "get-url": s("ver su dirección", "see its address", "", ["remotes"]),
    show: s("ver sus ramas", "see its branches", "", ["remotes"]),
    prune: s("olvidar lo que ya no tiene", "forget what it no longer has", "", ["remotes"]),
  }),
  reset: s("mover la rama o quitar lo preparado", "move the branch or unstage", "--soft: dejar los cambios preparados: leave the changes staged; --mixed: dejar los cambios sin preparar: leave the changes unstaged; --hard: perder los cambios: lose the changes", ["branches", "changed"]),
  restore: s("devolver un archivo a como estaba", "put a file back as it was", "-S --staged: solo quitarlo de lo preparado: only unstage it; -s= --source=: como en otro commit: as in another commit; -p --patch: elegir trozo a trozo: choose piece by piece", ["changed"]),
  revert: s("deshacer un commit con otro", "undo a commit with another one", "--no-edit: con el mensaje de siempre: with the usual message; -n --no-commit: sin confirmar: without committing; --abort: dejarlo como estaba: leave it as it was; --continue: seguir: go on"),
  rm: s("borrar y dejar de seguir", "delete and stop tracking", "--cached: dejar de seguirlo sin borrarlo: stop tracking it without deleting it; -r: también carpetas: also folders; -f --force: aunque tenga cambios: even with changes"),
  show: s("ver un commit", "see a commit", "--stat: cuánto cambió: how much changed; --name-only: solo los nombres: only the names", ["branches", "tags"]),
  stash: s("guardar los cambios para después", "keep the changes for later", "", [], {
    push: s("guardarlos", "keep them", "-m= --message=: con un nombre: with a name; -u --include-untracked: también lo nuevo: also what is new; -p --patch: elegir trozo a trozo: choose piece by piece; -k --keep-index: dejar lo preparado: leave what is staged", ["changed"]),
    pop: s("recuperarlos y olvidarlos", "bring them back and forget them", "", ["stashes"]),
    apply: s("recuperarlos sin olvidarlos", "bring them back without forgetting them", "", ["stashes"]),
    list: s("ver los que hay", "see the ones there are"),
    show: s("ver qué tiene uno", "see what one has", "-p --patch: con sus cambios: with its changes", ["stashes"]),
    drop: s("olvidar uno", "forget one", "", ["stashes"]),
    clear: s("olvidarlos todos", "forget them all"),
    branch: s("recuperarlos en una rama nueva", "bring them back on a new branch"),
  }),
  status: s("ver cómo está todo", "see how everything is", "-s --short: en corto: in short; -b --branch: con la rama: with the branch; --ignored: también lo ignorado: also what is ignored"),
  submodule: s("los repositorios de dentro", "the repositories inside", "", [], { update: s("traerlos", "bring them", "--init: prepararlos: set them up; --recursive: también los de dentro: also the ones inside; --remote: a lo último: to the latest"), add: s("añadir uno", "add one"), status: s("cómo están", "how they are"), init: s("prepararlos", "set them up") }),
  switch: s("cambiar de rama", "change branch", "-c= --create=: crearla e ir a ella: create it and go to it; -d --detach: ir a un commit suelto: go to a loose commit; --discard-changes: perder los cambios: lose the changes", ["branches"]),
  tag: s("poner nombre a un commit", "name a commit", "-a: con mensaje: with a message; -m=: el mensaje: the message; -d --delete: borrarla: delete it; -l --list: verlas: see them; -s: firmada: signed", ["tags"]),
  worktree: s("otras copias de trabajo", "other working copies", "", [], { add: s("abrir otra", "open another", "-b=: con una rama nueva: with a new branch", ["branches"]), list: s("ver las que hay", "see the ones there are"), remove: s("quitar una", "remove one"), prune: s("olvidar las que ya no están", "forget the ones that are gone") }),
  blame: s("quién escribió cada línea", "who wrote each line", "-L=: solo unas líneas: only some lines; -w: sin contar los espacios: without counting spaces"),
  bisect: s("buscar qué commit rompió algo", "find which commit broke something", "", [], { start: s("empezar", "start"), good: s("este funciona", "this one works"), bad: s("este falla", "this one fails"), reset: s("terminar", "end"), skip: s("saltar este", "skip this one") }),
  grep: s("buscar en lo que Git sigue", "search in what Git tracks", "-n: con su línea: with its line; -i: sin contar mayúsculas: ignoring case; -l: solo los archivos: only the files"),
  describe: s("la etiqueta más cercana", "the nearest tag", "--tags: cualquiera: any of them; --always: o el commit: or the commit"),
  shortlog: s("los commits por persona", "the commits by person", "-s: solo cuántos: only how many; -n: los que más, primero: the most, first"),
});

const composeUp = "-d --detach: en segundo plano: in the background; --build: construir antes: build first; --force-recreate: crearlos de nuevo: create them again; --remove-orphans: quitar los que sobran: remove the ones left over; --wait: esperar a que estén listos: wait until they are ready";
const compose = s("varios contenedores a la vez", "several containers at once", "-f= --file=: con otro archivo: with another file; -p= --project-name=: con otro nombre: with another name; --profile=: con ese perfil: with that profile", [], {
  up: s("crearlos y arrancarlos", "create and start them", composeUp, ["services"]),
  down: s("pararlos y quitarlos", "stop and remove them", "-v --volumes: también sus datos: also their data; --remove-orphans: también los que sobran: also the ones left over; --rmi=: también sus imágenes: also their images"),
  logs: s("ver qué dicen", "see what they say", "-f --follow: seguir mirando: keep looking; --tail=: solo las últimas líneas: only the last lines; -t --timestamps: con la hora: with the time", ["services"]),
  ps: s("ver cómo están", "see how they are", "-a --all: también los parados: also the stopped ones", ["services"]),
  build: s("construir sus imágenes", "build their images", "--no-cache: desde cero: from scratch; --pull: con la última base: with the latest base", ["services"]),
  exec: s("ejecutar algo en uno", "run something in one", "-T: sin terminal: without a terminal; -u= --user=: como otro usuario: as another user", ["services"]),
  run: s("ejecutar algo en uno nuevo", "run something in a new one", "--rm: y quitarlo al acabar: and remove it at the end; --no-deps: sin los demás: without the others", ["services"]),
  start: s("arrancarlos", "start them", "", ["services"]),
  stop: s("pararlos", "stop them", "", ["services"]),
  restart: s("reiniciarlos", "restart them", "", ["services"]),
  pull: s("descargar sus imágenes", "download their images", "", ["services"]),
  config: s("ver la configuración resuelta", "see the resolved configuration", "--services: solo los nombres: only the names"),
  rm: s("quitar los parados", "remove the stopped ones", "-f --force: sin preguntar: without asking", ["services"]),
  top: s("qué corre en ellos", "what runs in them", "", ["services"]),
  watch: s("actualizarlos al cambiar archivos", "update them as files change", "", ["services"]),
});
const dockerRun = "-d --detach: en segundo plano: in the background; -it: con una terminal: with a terminal; --rm: quitarlo al acabar: remove it at the end; -p= --publish=: abrir un puerto: open a port; -v= --volume=: montar una carpeta: mount a folder; -e= --env=: una variable: a variable; --env-file=: un archivo de variables: a file of variables; --name=: con ese nombre: with that name; --network=: en esa red: on that network; -w= --workdir=: en esa carpeta: in that folder; --entrypoint=: con otro programa: with another program; -u= --user=: como otro usuario: as another user; --platform=: para otro equipo: for another machine";
const docker = s("", "", "", [], {
  build: s("construir una imagen", "build an image", "-t= --tag=: con ese nombre: with that name; -f= --file=: con otro Dockerfile: with another Dockerfile; --no-cache: desde cero: from scratch; --build-arg=: un argumento: an argument; --target=: hasta esa etapa: up to that stage; --platform=: para otro equipo: for another machine; --pull: con la última base: with the latest base"),
  compose,
  run: s("crear un contenedor y arrancarlo", "create a container and start it", dockerRun, ["images"]),
  exec: s("ejecutar algo en uno que corre", "run something in a running one", "-it: con una terminal: with a terminal; -e= --env=: una variable: a variable; -u= --user=: como otro usuario: as another user; -w= --workdir=: en esa carpeta: in that folder", ["containers"]),
  ps: s("ver los contenedores", "see the containers", "-a --all: también los parados: also the stopped ones; -q --quiet: solo los números: only the ids; -s --size: con su tamaño: with their size"),
  logs: s("ver qué dice uno", "see what one says", "-f --follow: seguir mirando: keep looking; --tail=: solo las últimas líneas: only the last lines; --since=: desde cuándo: since when; -t --timestamps: con la hora: with the time", ["containers"]),
  stop: s("pararlo", "stop it", "", ["containers"]),
  start: s("arrancarlo", "start it", "-a --attach: viendo lo que dice: seeing what it says", ["containers"]),
  restart: s("reiniciarlo", "restart it", "", ["containers"]),
  kill: s("cortarlo", "cut it", "", ["containers"]),
  rm: s("quitar un contenedor", "remove a container", "-f --force: aunque corra: even if it runs; -v --volumes: con sus datos: with its data", ["containers"]),
  images: s("ver las imágenes", "see the images", "-a --all: todas: all of them; -q --quiet: solo los números: only the ids"),
  rmi: s("quitar una imagen", "remove an image", "-f --force: aunque se use: even if it is used", ["images"]),
  pull: s("descargar una imagen", "download an image", "", ["images"]),
  push: s("subir una imagen", "upload an image", "", ["images"]),
  tag: s("darle otro nombre a una imagen", "give an image another name", "", ["images"]),
  inspect: s("todo lo que se sabe de algo", "everything known about something", "", ["containers", "images"]),
  cp: s("copiar archivos de o a uno", "copy files from or to one", "", ["containers"]),
  stats: s("cuánto gastan", "how much they use", "--no-stream: una vez: once", ["containers"]),
  top: s("qué corre en él", "what runs in it", "", ["containers"]),
  login: s("entrar en un registro", "log in to a registry"),
  network: s("las redes", "the networks", "", [], { ls: s("verlas", "see them"), create: s("crear una", "create one"), rm: s("quitarla", "remove it", "", ["networks"]), inspect: s("ver cómo es", "see how it is", "", ["networks"]), prune: s("quitar las que no se usan", "remove the unused ones") }),
  volume: s("los datos que se guardan", "the data that is kept", "", [], { ls: s("verlos", "see them"), create: s("crear uno", "create one"), rm: s("quitarlo", "remove it", "", ["volumes"]), inspect: s("ver cómo es", "see how it is", "", ["volumes"]), prune: s("quitar los que no se usan", "remove the unused ones") }),
  system: s("todo Docker", "all of Docker", "", [], { df: s("cuánto ocupa", "how much room it takes"), prune: s("quitar lo que no se usa", "remove what is not used", "-a --all: también las imágenes: also the images; --volumes: también los datos: also the data"), info: s("cómo está", "how it is") }),
  context: s("a qué Docker se habla", "which Docker is spoken to", "", [], { ls: s("verlos", "see them"), use: s("cambiar", "change"), show: s("el de ahora", "the current one") }),
});

const kinds = "pods deployments services ingress configmaps secrets nodes namespaces jobs cronjobs statefulsets daemonsets events pvc".split(" ");
const resources = (args: Source[] = []) => Object.fromEntries(kinds.map((kind) => [kind, s("", "", "-n= --namespace=: en ese espacio: in that namespace; -A --all-namespaces: en todos: in all of them; -o= --output=: de qué forma: in which form; -w --watch: seguir mirando: keep looking; -l= --selector=: con esas etiquetas: with those labels", args)]));
const kubectl = s("", "", "", [], {
  get: s("ver qué hay", "see what there is", "", [], resources()),
  describe: s("todo de algo", "everything about something", "", [], resources()),
  delete: s("borrar", "delete", "-f= --filename=: lo de un archivo: what a file says", [], resources()),
  apply: s("aplicar un archivo", "apply a file", "-f= --filename=: cuál: which one; -k= --kustomize=: una carpeta de kustomize: a kustomize folder; --dry-run=: sin hacerlo: without doing it"),
  logs: s("ver qué dice un pod", "see what a pod says", "-f --follow: seguir mirando: keep looking; --tail=: solo las últimas líneas: only the last lines; -c= --container=: de ese contenedor: of that container; -p --previous: del anterior: of the previous one; -n= --namespace=: en ese espacio: in that namespace"),
  exec: s("ejecutar algo en un pod", "run something in a pod", "-it: con una terminal: with a terminal; -c= --container=: en ese contenedor: in that container; -n= --namespace=: en ese espacio: in that namespace"),
  "port-forward": s("abrir aquí un puerto de allí", "open here a port from there"),
  rollout: s("los despliegues", "the rollouts", "", [], { status: s("cómo va", "how it goes"), restart: s("empezar de nuevo", "start again"), undo: s("volver atrás", "go back"), history: s("los anteriores", "the earlier ones") }),
  scale: s("cuántas copias", "how many copies", "--replicas=: cuántas: how many"),
  config: s("a qué clúster se habla", "which cluster is spoken to", "", [], { "use-context": s("cambiar de clúster", "change cluster", "", ["contexts"]), "get-contexts": s("ver los que hay", "see the ones there are"), "current-context": s("el de ahora", "the current one"), view: s("verla entera", "see all of it") }),
  edit: s("cambiar algo en el editor", "change something in the editor", "", [], resources()),
  create: s("crear algo", "create something", "-f= --filename=: de un archivo: from a file"),
  top: s("cuánto gastan", "how much they use", "", [], { pods: s("los pods", "the pods"), nodes: s("los nodos", "the nodes") }),
});

const packages = (own: Record<string, Spec>): Spec =>
  s("", "", "", [], {
    install: s("instalar lo que pide el proyecto", "install what the project asks for", "-D --save-dev: solo para desarrollar: only for development; -g --global: en todo el equipo: on the whole computer"),
    run: s("ejecutar un script del proyecto", "run a script of the project", "", ["scripts"]),
    test: s("pasar las pruebas", "run the tests"),
    start: s("arrancar el proyecto", "start the project"),
    publish: s("publicar el paquete", "publish the package", "--dry-run: sin publicarlo: without publishing it; --access=: quién lo ve: who sees it; --tag=: con esa etiqueta: with that tag"),
    init: s("empezar un proyecto", "start a project"),
    outdated: s("qué tiene versión nueva", "what has a new version"),
    audit: s("buscar problemas conocidos", "look for known problems"),
    link: s("usar un paquete de este equipo", "use a package of this computer"),
    ...own,
  });
const added = "-D --save-dev: solo para desarrollar: only for development; -g --global: en todo el equipo: on the whole computer";
const npm = packages({
  ci: s("instalar justo lo que dice el lockfile", "install exactly what the lockfile says"),
  uninstall: s("quitar un paquete", "remove a package"),
  update: s("actualizar los paquetes", "update the packages"),
  exec: s("ejecutar un programa de un paquete", "run a program of a package"),
  ls: s("ver los instalados", "see the installed ones", "-g --global: en todo el equipo: on the whole computer; --depth=: hasta dónde: how far"),
  view: s("lo que se sabe de un paquete", "what is known of a package"),
  version: s("subir la versión", "raise the version", "", [], { patch: s("un arreglo", "a fix"), minor: s("algo nuevo", "something new"), major: s("un cambio que rompe", "a breaking change") }),
  login: s("entrar en el registro", "log in to the registry"),
  cache: s("lo descargado", "what was downloaded", "", [], { clean: s("borrarlo", "delete it", "--force: sí, borrarlo: yes, delete it"), verify: s("comprobarlo", "check it") }),
});
const pnpm = packages({
  add: s("añadir un paquete", "add a package", `${added}; -w --workspace-root: en la raíz: at the root`),
  remove: s("quitar un paquete", "remove a package"),
  update: s("actualizar los paquetes", "update the packages", "-L --latest: aunque rompa: even if it breaks; -i --interactive: eligiendo: choosing"),
  dlx: s("ejecutar un paquete sin instalarlo", "run a package without installing it"),
  exec: s("ejecutar un programa del proyecto", "run a program of the project"),
  store: s("lo descargado", "what was downloaded", "", [], { prune: s("quitar lo que no se usa", "remove what is not used"), path: s("dónde está", "where it is") }),
  why: s("por qué está un paquete", "why a package is there"),
});
const yarn = packages({ add: s("añadir un paquete", "add a package", "-D --dev: solo para desarrollar: only for development"), remove: s("quitar un paquete", "remove a package"), upgrade: s("actualizar los paquetes", "update the packages"), dlx: s("ejecutar un paquete sin instalarlo", "run a package without installing it"), why: s("por qué está un paquete", "why a package is there"), workspaces: s("los proyectos de dentro", "the projects inside") });
const bun = packages({ add: s("añadir un paquete", "add a package", "-d --dev: solo para desarrollar: only for development; -g --global: en todo el equipo: on the whole computer"), remove: s("quitar un paquete", "remove a package"), update: s("actualizar los paquetes", "update the packages"), build: s("empaquetar", "bundle"), x: s("ejecutar un programa de un paquete", "run a program of a package"), create: s("empezar con una plantilla", "start from a template") });

const cargoFlags = "--release: optimizado: optimized; -p= --package=: solo ese paquete: only that package; --all-targets: también pruebas y ejemplos: also tests and examples; --all-features: con todo activado: with everything on; --features=: con esas funciones: with those features; --bin=: ese programa: that program; --workspace: todos los paquetes: every package; --locked: sin tocar el lockfile: without touching the lockfile";
const cargo = s("", "", "", [], {
  build: s("compilar", "compile", cargoFlags),
  run: s("compilar y ejecutar", "compile and run", cargoFlags),
  test: s("pasar las pruebas", "run the tests", `${cargoFlags}; --no-run: solo compilarlas: only compile them; --lib: solo las de la librería: only the ones of the library`),
  check: s("ver si compila", "see whether it compiles", cargoFlags),
  clippy: s("consejos sobre el código", "advice on the code", `${cargoFlags}; --fix: aplicarlos: apply them`),
  fmt: s("dar formato", "format", "--check: solo comprobar: only check; --all: todos los paquetes: every package"),
  add: s("añadir una dependencia", "add a dependency", "--dev: solo para pruebas: only for tests; --build: solo para compilar: only to build; -F= --features=: con esas funciones: with those features"),
  remove: s("quitar una dependencia", "remove a dependency"),
  update: s("actualizar el lockfile", "update the lockfile", "-p= --package=: solo ese: only that one"),
  doc: s("escribir la documentación", "write the documentation", "--open: y abrirla: and open it; --no-deps: sin las dependencias: without the dependencies"),
  bench: s("medir", "measure", cargoFlags),
  clean: s("borrar lo compilado", "delete what was compiled"),
  install: s("instalar un programa", "install a program", "--path=: de una carpeta: from a folder; --locked: con su lockfile: with its lockfile; --force: aunque ya esté: even if it is there"),
  new: s("empezar un proyecto", "start a project", "--lib: una librería: a library"),
  init: s("empezar uno aquí", "start one here"),
  publish: s("publicar", "publish", "--dry-run: sin publicarlo: without publishing it"),
  tree: s("de qué depende", "what it depends on", "-d --duplicates: lo repetido: what is repeated; -i= --invert=: quién usa eso: who uses that"),
});
const go = s("", "", "", [], {
  build: s("compilar", "compile", "-o=: con ese nombre: with that name; -race: buscar carreras: look for races; -v: decir qué hace: say what it does"),
  run: s("compilar y ejecutar", "compile and run"),
  test: s("pasar las pruebas", "run the tests", "-v: una a una: one by one; -run=: solo esas: only those; -race: buscar carreras: look for races; -cover: cuánto se prueba: how much is tested; -bench=: medir: measure; -count=: cuántas veces: how many times"),
  mod: s("las dependencias", "the dependencies", "", [], { tidy: s("dejar las que se usan", "leave the ones in use"), init: s("empezar un módulo", "start a module"), download: s("descargarlas", "download them"), vendor: s("copiarlas aquí", "copy them here"), why: s("por qué está una", "why one is there") }),
  get: s("añadir una dependencia", "add a dependency", "-u: a lo último: to the latest"),
  fmt: s("dar formato", "format"),
  vet: s("buscar errores probables", "look for likely mistakes"),
  install: s("instalar un programa", "install a program"),
  generate: s("escribir lo que se genera", "write what is generated"),
  env: s("cómo está configurado", "how it is set up"),
  work: s("varios módulos a la vez", "several modules at once", "", [], { init: s("empezar", "start"), use: s("añadir uno", "add one"), sync: s("igualarlos", "even them out") }),
  doc: s("leer la documentación", "read the documentation"),
  version: s("la versión", "the version"),
});
const brew = s("", "", "", [], {
  install: s("instalar", "install", "--cask: una aplicación: an application; --HEAD: lo último de su código: the latest of its code"),
  uninstall: s("quitar", "remove", "--cask: una aplicación: an application; --zap: con todo lo suyo: with everything of its own"),
  upgrade: s("actualizar lo instalado", "update what is installed", "--cask: las aplicaciones: the applications; --dry-run: decir qué haría: say what it would do"),
  update: s("preguntar qué hay de nuevo", "ask what is new"),
  list: s("ver lo instalado", "see what is installed", "--cask: las aplicaciones: the applications; --formula: los programas: the programs; --versions: con su versión: with their version"),
  search: s("buscar", "search"),
  info: s("lo que se sabe de algo", "what is known of something"),
  outdated: s("qué tiene versión nueva", "what has a new version"),
  cleanup: s("borrar lo viejo", "delete what is old", "-n --dry-run: decir qué borraría: say what it would delete"),
  doctor: s("buscar problemas", "look for problems"),
  services: s("lo que corre de fondo", "what runs in the background", "", [], { list: s("verlo", "see it"), start: s("arrancar", "start"), stop: s("parar", "stop"), restart: s("reiniciar", "restart"), run: s("arrancar solo esta vez", "start only this time") }),
  tap: s("añadir otra fuente", "add another source"),
  deps: s("de qué depende", "what it depends on", "--tree: como un árbol: as a tree"),
  pin: s("no actualizarlo", "do not update it"),
});
const gh = s("", "", "", [], {
  pr: s("las pull requests", "the pull requests", "", [], {
    create: s("abrir una", "open one", "-t= --title=: el título: the title; -b= --body=: el texto: the text; -f --fill: con lo de los commits: with what the commits say; -d --draft: sin terminar: not finished; -B= --base=: hacia esa rama: into that branch; -w --web: en el navegador: in the browser"),
    list: s("verlas", "see them", "-s= --state=: en qué estado: in which state; -A= --author=: de quién: of whom"),
    view: s("ver una", "see one", "-w --web: en el navegador: in the browser; -c --comments: con los comentarios: with the comments"),
    checkout: s("traer su rama", "bring its branch"),
    merge: s("unirla", "merge it", "-m --merge: con un commit: with a commit; -s --squash: todo en uno: all in one; -r --rebase: uno a uno: one by one; -d --delete-branch: y borrar la rama: and delete the branch"),
    checks: s("cómo van sus pruebas", "how its checks go", "--watch: hasta que acaben: until they end"),
    diff: s("ver sus cambios", "see its changes"),
    review: s("dar tu opinión", "give your opinion", "-a --approve: aprobarla: approve it; -r --request-changes: pedir cambios: ask for changes; -c --comment: solo comentar: only comment"),
    ready: s("darla por terminada", "mark it as ready"),
    status: s("las que te tocan", "the ones that concern you"),
    close: s("cerrarla", "close it"),
  }),
  issue: s("las incidencias", "the issues", "", [], { create: s("abrir una", "open one"), list: s("verlas", "see them"), view: s("ver una", "see one", "-w --web: en el navegador: in the browser"), close: s("cerrarla", "close it"), comment: s("comentar", "comment") }),
  repo: s("los repositorios", "the repositories", "", [], { clone: s("copiar uno", "copy one"), view: s("ver uno", "see one", "-w --web: en el navegador: in the browser"), create: s("crear uno", "create one", "--public: a la vista: in sight; --private: solo para ti: only for you"), fork: s("hacer uno tuyo a partir de él", "make one of your own from it"), list: s("verlos", "see them") }),
  run: s("lo que ejecuta Actions", "what Actions runs", "", [], { list: s("verlo", "see it"), view: s("ver uno", "see one", "--log: con lo que dice: with what it says; --log-failed: solo lo que falló: only what failed"), watch: s("hasta que acabe", "until it ends"), rerun: s("repetirlo", "do it again", "--failed: solo lo que falló: only what failed"), cancel: s("cortarlo", "cut it"), download: s("bajar lo que dejó", "download what it left") }),
  workflow: s("los flujos de Actions", "the workflows of Actions", "", [], { list: s("verlos", "see them"), run: s("lanzar uno", "start one"), view: s("ver uno", "see one") }),
  release: s("las versiones publicadas", "the published versions", "", [], { create: s("publicar una", "publish one"), list: s("verlas", "see them"), view: s("ver una", "see one"), download: s("bajar sus archivos", "download its files") }),
  auth: s("tu cuenta", "your account", "", [], { login: s("entrar", "log in"), status: s("cómo está", "how it is"), logout: s("salir", "log out") }),
  api: s("preguntar a la API", "ask the API"),
  browse: s("abrirlo en el navegador", "open it in the browser"),
});
const terraform = s("", "", "", [], { init: s("preparar la carpeta", "set up the folder", "-upgrade: con lo último: with the latest"), plan: s("qué cambiaría", "what would change", "-out=: guardarlo: keep it; -var-file=: con esas variables: with those variables"), apply: s("hacer los cambios", "make the changes", "-auto-approve: sin preguntar: without asking"), destroy: s("borrarlo todo", "delete everything"), fmt: s("dar formato", "format", "-recursive: también lo de dentro: also what is inside"), validate: s("comprobar que está bien", "check that it is right"), output: s("ver los resultados", "see the outputs"), state: s("lo que recuerda", "what it remembers", "", [], { list: s("verlo", "see it"), show: s("ver uno", "see one"), rm: s("olvidarlo", "forget it"), mv: s("moverlo", "move it") }) });

export const SPECS: Record<string, Spec> = {
  git, docker, kubectl, npm, pnpm, yarn, bun, cargo, go, brew, gh, terraform,
  "docker-compose": compose,
  podman: docker,
  k: kubectl,
  make: s("", "", "-j=: cuántos a la vez: how many at once; -B --always-make: aunque no haga falta: even if it is not needed; -n --dry-run: decir qué haría: say what it would do; -C=: en esa carpeta: in that folder", ["targets"]),
  ssh: s("", "", "-p=: por ese puerto: through that port; -i=: con esa clave: with that key; -L=: traer un puerto: bring a port; -N: sin abrir un shell: without opening a shell; -v: decir qué hace: say what it does", ["hosts"]),
  mosh: s("", "", "", ["hosts"]),
};
/** The ones whose scripts are run by their name alone. */
const BARE = new Set(["pnpm", "yarn", "bun"]);

export interface Asked {
  /** Where the word that is being written starts in the line. */
  from: number;
  typed: string;
  offered: Offered[];
  sources: Source[];
}

/** What may come where the line ends, if it is known: what is always the same, and who has to be asked for the rest. */
export function askedBy(line: string): Asked | null {
  const at = writing(line);
  if (!at?.plain || at.before.length === 0) return null;
  const { before, now } = at;
  let spec: Spec | undefined = SPECS[before[0].split(/[\\/]/).pop()!.replace(/\.exe$/i, "")];
  if (!spec) return null;
  const root = spec;
  let depth = 0;
  let waits = false;
  for (const word of before.slice(1)) {
    if (waits) {
      waits = false;
      continue;
    }
    if (word === "--") return null;
    if (word.startsWith("-")) {
      waits = [spec, root].some((one) => one?.flags?.some(([name]) => name === `${word}=`));
      continue;
    }
    const sub: Spec | undefined = depth === 0 || spec.subs ? spec.subs?.[word] : undefined;
    if (sub) {
      spec = sub;
      depth++;
    } else if (spec.subs && depth === 0) return null;
  }
  if (waits) return null;
  const say = (about: [string, string]) => t(...about);
  const typed = now.text;
  if (typed.startsWith("-")) {
    if (typed.includes("=")) return null;
    const flags = (spec.flags ?? []).map(([name, es, en]) => ({ name: name.replace(/=$/, ""), about: t(es, en) }));
    return { from: now.from, typed, offered: flags.filter((one) => !before.includes(one.name)), sources: [] };
  }
  const offered = Object.entries(spec.subs ?? {}).map(([name, one]) => ({ name, about: say(one.about), open: true }));
  const sources = [...(spec.args ?? []), ...(depth === 0 && BARE.has(before[0]) ? (["scripts"] as const) : [])];
  return offered.length + sources.length > 0 ? { from: now.from, typed, offered, sources } : null;
}

/** The ones that start like what was typed go first; then the ones that have it inside. */
export function sift(all: Offered[], typed: string): Offered[] {
  const wanted = typed.toLowerCase();
  const seen = new Set<string>();
  const rank = ({ name }: Offered) => (name.startsWith(typed) ? 0 : name.toLowerCase().startsWith(wanted) ? 1 : typed.length > 1 && name.toLowerCase().includes(wanted) ? 2 : 3);
  return all
    .filter((one) => !seen.has(one.name) && seen.add(one.name))
    .map((one) => ({ one, at: rank(one) }))
    .filter(({ at }) => at < 3)
    .sort((a, b) => a.at - b.at)
    .map(({ one }) => one);
}
