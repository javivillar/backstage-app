import type { Messages } from '../i18n';

/**
 * The help panel: for each service, and for the home of each console, what it is, how to do the usual things and what
 * its words mean ("word: meaning"). A service without text shows its description. Keys: help.<service>.what, .how1..4, .word1..4.
 */
type Texts = { what: [en: string, es: string]; how?: Array<[en: string, es: string]>; words?: Array<[en: string, es: string]> };

const TEXTS: Record<string, Texts> = {
  'home-infra': {
    what: ['Platform is what everything runs on: the zones, their networks, the virtual machines and the clusters. A change here can affect every programme.', 'Plataforma es lo que sostiene todo: las zonas, sus redes, las máquinas virtuales y los clústeres. Un cambio aquí puede afectar a todos los programas.'],
    how: [
      ['Change console with the tabs of the bar. Its colour changes with them.', 'Cambia de consola con las pestañas de la barra. Su color cambia con ellas.'],
      ['Search with Alt+S: it finds things of the three consoles.', 'Busca con Alt+S: encuentra cosas de las tres consolas.'],
      ['Order a cluster, a server or a component in Marketplace.', 'Pide un clúster, un servidor o un componente en Marketplace.'],
    ],
    words: [
      ['Zone: a security area with its own networks. Its traffic with other zones goes through interconnection.', 'Zona: un área de seguridad con sus propias redes. Su tráfico con otras zonas pasa por la interconexión.'],
      ['Segregation: the part of a zone that belongs to one programme.', 'Segregación: la parte de una zona que pertenece a un programa.'],
    ],
  },
  'home-cluster': {
    what: ['Cluster is this Kubernetes cluster: its nodes, what is deployed in it, its network and its volumes. A change here affects what runs in it, not other clusters.', 'Clúster es este clúster de Kubernetes: sus nodos, lo que tiene desplegado, su red y sus volúmenes. Un cambio aquí afecta a lo que corre en él, no a otros clústeres.'],
    how: [
      ['Open another cluster from the selector on the right of the bar.', 'Abre otro clúster con el selector de la derecha de la barra.'],
      ['Search with Alt+S: it finds things of the three consoles.', 'Busca con Alt+S: encuentra cosas de las tres consolas.'],
      ['Start with “Needs attention”: each line opens the page where it is fixed.', 'Empieza por «Necesita atención»: cada línea abre la página donde se resuelve.'],
    ],
    words: [['Node: a virtual machine of the cluster, where the applications run.', 'Nodo: una máquina virtual del clúster, donde corren las aplicaciones.']],
  },
  'home-portal': {
    what: ['Portal is where applications are created, used and looked after: the catalogue, development, the business, the costs and support.', 'Portal es donde se crean, se usan y se cuidan las aplicaciones: el catálogo, el desarrollo, el negocio, los costes y el soporte.'],
    how: [
      ['Open Services to see everything the Portal has, by category.', 'Abre Servicios para ver todo lo que tiene el Portal, por categorías.'],
      ['Mark a service with its star to keep it in the row of favourites.', 'Marca un servicio con su estrella para tenerlo en la fila de favoritos.'],
      ['Search with Alt+S: it finds things of the three consoles.', 'Busca con Alt+S: encuentra cosas de las tres consolas.'],
    ],
    words: [
      ['Business application: what your people use to do their work.', 'Aplicación de negocio: lo que tu gente usa para hacer su trabajo.'],
      ['Refresquito service: what the platform gives to the applications, such as identity or storage.', 'Servicio de Refresquito: lo que la plataforma da a las aplicaciones, como la identidad o el almacenamiento.'],
    ],
  },
  vms: {
    what: ['The virtual machines of the zone of this cluster, with their state, size and addresses, and the templates they are made from.', 'Las máquinas virtuales de la zona de este clúster, con su estado, tamaño y direcciones, y las plantillas con las que se crean.'],
    how: [
      ['Open a machine by its name to see its networks and disks.', 'Abre una máquina por su nombre para ver sus redes y discos.'],
      ['Templates can only be read here.', 'Las plantillas solo se pueden consultar aquí.'],
    ],
    words: [['Template: an image, a size and networks already chosen.', 'Plantilla: una imagen, un tamaño y unas redes ya elegidos.']],
  },
  clusters: {
    what: ['Every Kubernetes cluster of the platform and the servers that go with them: core, backup and jump.', 'Todos los clústeres de Kubernetes de la plataforma y los servidores que los acompañan: core, copias y salto.'],
    how: [
      ['Open shows the console of that cluster; Scale changes its nodes.', 'Abrir muestra la consola de ese clúster; Escalar cambia sus nodos.'],
      ['Delete asks for the name and opens a pull request.', 'Borrar pide el nombre y abre un pull request.'],
      ['Order a new one in Marketplace.', 'Pide uno nuevo en Marketplace.'],
    ],
    words: [
      ['Core server: identity, certificates and secrets of a programme.', 'Servidor core: la identidad, los certificados y los secretos de un programa.'],
      ['Jump server: the machine one goes through to reach the others.', 'Servidor de salto: la máquina por la que se pasa para llegar a las demás.'],
    ],
  },
  zones: {
    what: ['The zones of the platform, the segregations of each programme, their networks and the rules that say who may talk to whom.', 'Las zonas de la plataforma, las segregaciones de cada programa, sus redes y las reglas que dicen quién puede hablar con quién.'],
    how: [
      ['Zones and segregations lists every zone. Networks and Security groups show the zone of this cluster.', 'Zonas y segregaciones lista todas las zonas. Redes y Grupos de seguridad muestran la zona de este clúster.'],
      ['Order a segregation in Marketplace.', 'Pide una segregación en Marketplace.'],
    ],
    words: [
      ['Segregation: the part of a zone that belongs to one programme.', 'Segregación: la parte de una zona que pertenece a un programa.'],
      ['Security group: a list of the traffic a machine accepts and sends.', 'Grupo de seguridad: la lista del tráfico que una máquina acepta y envía.'],
    ],
  },
  interconnection: {
    what: ['The landing and integration zones: the way in and out of the platform, piece by piece, for people and for systems.', 'Las zonas de aterrizaje y de integración: la entrada y la salida de la plataforma, pieza a pieza, para personas y para sistemas.'],
    how: [
      ['Order a missing piece in Marketplace, tab Components.', 'Pide una pieza que falte en Marketplace, pestaña Componentes.'],
      ['Change the routes, the networks and Coraza of an APISIX in Gateways: the edits gather and leave in one pull request.', 'Cambia las rutas, las redes y Coraza de un APISIX en Pasarelas: las ediciones se juntan y salen en un solo pull request.'],
    ],
    words: [
      ['U2M: a person who uses a system.', 'U2M: una persona que usa un sistema.'],
      ['M2M: a system that talks to another.', 'M2M: un sistema que habla con otro.'],
      ['Coraza: the firewall that reads each request and looks for attacks.', 'Coraza: el cortafuegos que lee cada petición y busca ataques.'],
    ],
  },
  'zone-storage': {
    what: ['The images, the datastores and the backups of the virtual machines, as the zone has them. It can only be read here.', 'Las imágenes, los datastores y las copias de las máquinas virtuales, tal como los tiene la zona. Aquí solo se consultan.'],
    words: [['Datastore: the disk space of the hosts where images and machines are kept.', 'Datastore: el espacio en disco de los hosts donde se guardan imágenes y máquinas.']],
  },
  'platform-status': {
    what: ['The summary of the platform, its architecture and the infrastructure of the zone.', 'El resumen de la plataforma, su arquitectura y la infraestructura de la zona.'],
    how: [['Start with what needs attention in the overview.', 'Empieza por lo que necesita atención en el resumen.']],
  },
  marketplace: {
    what: ['Where new things of the platform are ordered: segregations, cluster servers, clusters, interconnection components and the portal of a cluster.', 'Donde se piden cosas nuevas de la plataforma: segregaciones, servidores del clúster, clústeres, componentes de interconexión y el portal de un clúster.'],
    how: [
      ['Fill in the form and check the summary before ordering.', 'Rellena el formulario y revisa el resumen antes de pedir.'],
      ['Each order opens a pull request; it is created once it is approved.', 'Cada petición abre un pull request; se crea cuando se aprueba.'],
      ['A cluster needs its segregation first.', 'Un clúster necesita antes su segregación.'],
      ['A new cluster is empty: install its portal in the last tab, which says what is missing.', 'Un clúster nuevo está vacío: instala su portal en la última pestaña, que dice lo que falta.'],
    ],
  },
  programmes: {
    what: ['The catalogue of programmes and what the platform already has of each one.', 'El catálogo de programas y lo que la plataforma ya tiene de cada uno.'],
    how: [['Select a value of the table to search by it.', 'Selecciona un valor de la tabla para buscar por él.']],
  },
  'platform-changes': {
    what: ['Every change of the platform: who asked for it, who approved it and whether it is in service.', 'Todos los cambios de la plataforma: quién los pidió, quién los aprobó y si están en servicio.'],
    how: [['Select a change to follow it from the request to the service. It is approved in GitHub.', 'Selecciona un cambio para seguirlo desde la petición hasta el servicio. Se aprueba en GitHub.']],
    words: [['Emergency: a change made without a pull request or a review.', 'Emergencia: un cambio hecho sin pull request ni revisión.']],
  },
  'cluster-status': {
    what: ['The state of this cluster now: its nodes, its applications, its capacity and what it costs.', 'El estado de este clúster ahora: sus nodos, sus aplicaciones, su capacidad y lo que cuesta.'],
    how: [
      ['See what is deployed, layer by layer, in the Architecture tab.', 'Mira lo que hay desplegado, capa a capa, en la pestaña Arquitectura.'],
      ['Open another cluster from Your clusters or from the bar.', 'Abre otro clúster desde Tus clústeres o desde la barra.'],
    ],
    words: [['Requested memory: what the applications have reserved, even if they do not use it.', 'Memoria solicitada: la que las aplicaciones tienen reservada, aunque no la usen.']],
  },
  applications: {
    what: ['Everything Argo CD deploys in this cluster, with the problems first.', 'Todo lo que Argo CD despliega en este clúster, con los problemas primero.'],
    words: [
      ['Healthy: its parts are running as they should.', 'Healthy: sus piezas funcionan como deben.'],
      ['OutOfSync: what runs is not what git says.', 'OutOfSync: lo que está en marcha no es lo que dice git.'],
      ['Namespace: the space of an application inside the cluster.', 'Namespace: el espacio de una aplicación dentro del clúster.'],
    ],
  },
  scaling: {
    what: ['Add nodes to the cluster, or remove workers.', 'Añade nodos al clúster, o quita workers.'],
    how: [['Check the free memory of the hosts first: a node that does not fit waits.', 'Mira antes la memoria libre de los hosts: un nodo que no cabe se queda esperando.']],
    words: [
      ['Master: runs the control of the cluster. It is only added, never removed.', 'Master: lleva el control del clúster. Solo se añade, nunca se quita.'],
      ['Storage node: keeps the copies of the volumes. It is only added, never removed.', 'Nodo de almacenamiento: guarda las copias de los volúmenes. Solo se añade, nunca se quita.'],
      ['Worker: runs the applications.', 'Worker: ejecuta las aplicaciones.'],
    ],
  },
  'cluster-network': {
    what: ['How this cluster is reached and how it is isolated, read live from Kubernetes and Calico.', 'Cómo se llega a este clúster y cómo está aislado, leído en vivo de Kubernetes y Calico.'],
    words: [
      ['Segment: a group of namespaces that shares the same network rules.', 'Segmento: un grupo de namespaces que comparte las mismas reglas de red.'],
      ['Policy: the rule that says which traffic is allowed.', 'Política: la regla que dice qué tráfico se permite.'],
    ],
  },
  volumes: {
    what: ['The volumes of the cluster, kept by Longhorn, the fullest first.', 'Los volúmenes del clúster, guardados por Longhorn, los más llenos primero.'],
    how: [['Look at the ones at 80 % or more: an application stops when its volume is full.', 'Mira los que están al 80 % o más: una aplicación se para cuando su volumen se llena.']],
    words: [['Volume: the disk where an application keeps its data.', 'Volumen: el disco donde una aplicación guarda sus datos.']],
  },
  'cluster-servers': {
    what: ['The servers of this cluster outside Kubernetes: jump, backup and core. A cluster may have none of them.', 'Los servidores de este clúster fuera de Kubernetes: el de salto, el de backup y el core. Un clúster puede no tener ninguno.'],
    how: [['Changes are asked for in the platform portal, in Servers administration, and each one is a pull request.', 'Los cambios se piden en el portal de plataforma, en Administración de servidores, y cada uno es un pull request.']],
    words: [
      ['Jump server: the only way in by SSH to the nodes and the other servers.', 'Servidor de salto: la única entrada por SSH a los nodos y a los otros servidores.'],
      ['Core server: keeps the identity, the certificates and the secrets outside the cluster.', 'Servidor core: guarda la identidad, los certificados y los secretos fuera del clúster.'],
    ],
  },
  cis: {
    what: ['The CIS checks of Kubernetes and of the operating system of its nodes, and how to fix what fails.', 'Los controles CIS de Kubernetes y del sistema operativo de sus nodos, y cómo arreglar lo que falla.'],
    how: [['Open a failing check to see where it fails and its remediation.', 'Abre un control que falla para ver dónde falla y cómo se arregla.']],
    words: [['CIS: an organisation that publishes guides to secure systems. Each check comes from one of them.', 'CIS: una organización que publica guías para asegurar sistemas. Cada control sale de una de ellas.']],
  },
  images: {
    what: ['The images a system may use, with their vulnerabilities, end of life and supply chain.', 'Las imágenes que puede usar un sistema, con sus vulnerabilidades, su fin de vida y su cadena de suministro.'],
    how: [['Missing one? Ask for it: it arrives through the quarantine.', '¿Falta alguna? Pídela: llega pasando por la cuarentena.']],
    words: [
      ['Quarantine: where a new image is scanned before anyone can use it.', 'Cuarentena: donde se analiza una imagen nueva antes de que nadie la use.'],
      ['SBOM: the list of everything an image contains.', 'SBOM: la lista de todo lo que contiene una imagen.'],
    ],
  },
  'cluster-changes': {
    what: ['Every change of this cluster: who asked for it, who approved it and whether it is in service.', 'Todos los cambios de este clúster: quién los pidió, quién los aprobó y si están en servicio.'],
    how: [['Select a change to follow it from the request to the service. It is approved in GitHub.', 'Selecciona un cambio para seguirlo desde la petición hasta el servicio. Se aprueba en GitHub.']],
    words: [['Emergency: a change made without a pull request or a review.', 'Emergencia: un cambio hecho sin pull request ni revisión.']],
  },
  catalogue: {
    what: ['The business applications and the Refresquito services, with their APIs, their documentation and what each one needs.', 'Las aplicaciones de negocio y los servicios de Refresquito, con sus APIs, su documentación y lo que necesita cada uno.'],
    how: [
      ['Open an application to see its state, its costs and its security.', 'Abre una aplicación para ver su estado, sus costes y su seguridad.'],
      ['Before you change something, see in Dependencies who uses it.', 'Antes de cambiar algo, mira en Dependencias quién lo usa.'],
    ],
    words: [['API: the way an application offers its data to others.', 'API: la forma en que una aplicación ofrece sus datos a otras.']],
  },
  development: {
    what: ['Create applications with the frameworks of Refresquito, and see which line each application uses.', 'Crea aplicaciones con los frameworks de Refresquito y mira qué línea usa cada una.'],
    how: [
      ['One application with its web: Python. Several services: Spring.', 'Una sola aplicación con su web: Python. Varios servicios: Spring.'],
      ['The form creates the repository and opens what is needed to deploy it.', 'El formulario crea el repositorio y abre lo necesario para desplegarla.'],
    ],
    words: [['Line: a version of the framework that is maintained until a date.', 'Línea: una versión del framework que se mantiene hasta una fecha.']],
  },
  paas: {
    what: ['Run an application that is already in containers, or a product of somebody else, without a framework.', 'Ejecuta una aplicación que ya está en contenedores, o un producto de terceros, sin framework.'],
    how: [
      ['Ask for a managed namespace. The platform team approves it.', 'Pide un namespace gestionado. Lo aprueba el equipo de plataforma.'],
      ['Push your images to Harbor, and keep the manifests in your repository: Helm, Kustomize or YAML. Argo CD deploys them.', 'Sube tus imágenes a Harbor y guarda los manifiestos en tu repositorio: Helm, Kustomize o YAML. Argo CD los despliega.'],
      ['Choose the version of each stage in the page Images of your application.', 'Elige la versión de cada entorno en la página Imágenes de tu aplicación.'],
    ],
    words: [
      ['Managed namespace: a place for an application already in containers, without a framework.', 'Namespace gestionado: un sitio para una aplicación que ya está en contenedores, sin framework.'],
      ['Digest: the name of one exact image. A tag can move to another one; a digest cannot.', 'Digest: el nombre de una imagen exacta. Una etiqueta puede pasar a otra; un digest no.'],
    ],
  },
  ide: {
    what: ['Write code in the browser, with the tools of the platform already installed.', 'Programa en el navegador, con las herramientas de la plataforma ya instaladas.'],
    how: [['Start with a blank space, or with the code of an application.', 'Empieza con un espacio en blanco o con el código de una aplicación.']],
  },
  assistants: {
    what: ['Assistants that know Refresquito. Each one has a job and sees only what it needs for it.', 'Asistentes que conocen Refresquito. Cada uno tiene un trabajo y solo ve lo que necesita para hacerlo.'],
    how: [
      ['An idea to define: functional. How to build it: architect. The code: developer.', 'Una idea por definir: funcional. Cómo construirla: arquitecto. El código: desarrollador.'],
      ['Something that fails: operations. Risks and vulnerabilities: security.', 'Algo que falla: operaciones. Riesgos y vulnerabilidades: seguridad.'],
    ],
  },
  business: {
    what: ['The processes of the business, what each one depends on, and whether it would carry on if something failed.', 'Los procesos del negocio, de qué depende cada uno y si seguiría adelante si algo fallara.'],
    how: [
      ['Follow a process down to its data in the continuity navigator.', 'Sigue un proceso hasta sus datos en el navegador de continuidad.'],
      ['Copies and recovery of the data are in Data continuity.', 'Las copias y la recuperación de los datos están en Continuidad del dato.'],
    ],
    words: [
      ['RTO: how long the business can wait for something to be back.', 'RTO: cuánto puede esperar el negocio a que algo vuelva.'],
      ['RPO: how much recent data it can lose.', 'RPO: cuántos datos recientes puede perder.'],
    ],
  },
  finops: {
    what: ['What each application costs, how good it is, and the prices used to work it out.', 'Lo que cuesta cada aplicación, su calidad y los precios con los que se calcula.'],
    how: [['A price is changed with a pull request, from Prices.', 'Un precio se cambia con un pull request, desde Precios.']],
    words: [['Idle: capacity that is paid for and nobody uses.', 'Ocioso: capacidad que se paga y nadie usa.']],
  },
  support: {
    what: ['Incidents, the register of changes, monitoring and the teams that answer for each thing.', 'Incidencias, el registro de cambios, la monitorización y los equipos que responden de cada cosa.'],
    how: [
      ['Before you open an incident, see in Changes what changed that day.', 'Antes de abrir una incidencia, mira en Cambios qué cambió ese día.'],
      ['Find who answers for something in Resolution groups.', 'Busca quién responde de algo en Grupos de resolución.'],
    ],
  },
  'service-management': {
    what: ['Look after the services of the platform, such as identity, APIs, storage or processes.', 'Cuida los servicios de la plataforma, como la identidad, las APIs, el almacenamiento o los procesos.'],
    how: [['Start in All services to see which one you need.', 'Empieza en Todos los servicios para ver cuál necesitas.']],
  },
  compliance: {
    what: ['The policies that apply, their controls and the evidence of each one.', 'Las políticas que se aplican, sus controles y la evidencia de cada uno.'],
    words: [
      ['Control: what a policy asks for, in a form that can be checked.', 'Control: lo que pide una política, dicho de forma que se pueda comprobar.'],
      ['Evidence: the proof that a control is met.', 'Evidencia: la prueba de que un control se cumple.'],
    ],
  },
  administration: {
    what: ['Who can use what: the groups of each product, the requests, the evidence and the roles.', 'Quién puede usar qué: los grupos de cada producto, las solicitudes, las evidencias y los roles.'],
    how: [
      ['To use a product, ask for one of its groups in Access requests and say why.', 'Para usar un producto, pide uno de sus grupos en Solicitudes de acceso y di por qué.'],
      ['An administrator of the product approves the request.', 'La solicitud la aprueba quien administra el producto.'],
    ],
    words: [['Group: gives its members the same permissions in a product.', 'Grupo: da a sus miembros los mismos permisos en un producto.']],
  },
};

export const HELP: Messages = {
  'help.title': { en: 'Help', es: 'Ayuda' },
  'help.close': { en: 'Close the help', es: 'Cerrar la ayuda' },
  'help.console': { en: '{console} console', es: 'Consola {console}' },
  'help.how': { en: 'How to', es: 'Cómo se hace' },
  'help.words': { en: 'What the words mean', es: 'Qué significa' },
  'help.more': { en: 'Still have questions?', es: '¿Sigues con dudas?' },
  'help.docs': { en: 'Read the documentation', es: 'Leer la documentación' },
  'help.ask': { en: 'Ask an assistant', es: 'Preguntar a un asistente' },
};
for (const [id, { what, how = [], words = [] }] of Object.entries(TEXTS)) {
  const add = (key: string, [en, es]: [string, string]) => {
    HELP[`help.${id}.${key}`] = { en, es };
  };
  add('what', what);
  how.forEach((x, i) => add(`how${i + 1}`, x));
  words.forEach((x, i) => add(`word${i + 1}`, x));
}
