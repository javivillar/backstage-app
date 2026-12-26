import type { Messages } from '../i18n';

/**
 * Texts of the networks of a segregation (design 2026-11-29): the five networks of a programme, the three interfaces
 * of the VMs of its cluster and the servers that will go on them, on every page that shows networks.
 */
export const NETWORKS: Messages = {
  // the five networks
  'net.role.public': { en: 'public', es: 'pública' },
  'net.role.common': { en: 'common', es: 'común' },
  'net.role.private': { en: 'private', es: 'privada' },
  'net.role.admin': { en: 'admin', es: 'administración' },
  'net.role.backup': { en: 'backup', es: 'backup' },
  'net.role.span': { en: 'copy of public', es: 'copia de la pública' },
  'net.purpose.public': { en: 'What the programme publishes: the VIP of its cluster', es: 'Lo que publica el programa: la VIP de su clúster' },
  'net.purpose.common': { en: 'The servers of the programme itself: backup server, Harbor and Keycloak (deployed later)', es: 'Los servidores propios del programa: servidor de backup, Harbor y Keycloak (se despliegan más adelante)' },
  'net.purpose.private': { en: 'The application network of the cluster nodes', es: 'La red de aplicación de los nodos del clúster' },
  'net.purpose.admin': { en: 'Administrative DMZ: a jump server (later) and the admin interface of every VM', es: 'DMZ administrativa: un servidor de salto (más adelante) y la interfaz de administración de cada VM' },
  'net.purpose.backup': { en: 'Backup traffic between the VMs and the backup server, nothing else', es: 'Tráfico de backup entre las VMs y el servidor de backup, nada más' },
  'net.purpose.other.public': { en: 'What the segregation publishes', es: 'Lo que publica la segregación' },
  'net.purpose.other.private': { en: 'Its private network', es: 'Su red privada' },
  'net.router.yes': { en: 'yes', es: 'sí' },
  'net.router.no': { en: 'no', es: 'no' },
  'net.router.vnf': { en: 'no (behind the cluster VNF)', es: 'no (tras el VNF del clúster)' },
  'net.router.isolated': { en: 'no (isolated)', es: 'no (aislada)' },
  'net.col.subnet': { en: 'Subnet', es: 'Subred' },
  'net.col.router': { en: 'Leg on the zone router', es: 'Pata en el router de zona' },
  'net.col.purpose': { en: 'What it is for', es: 'Para qué sirve' },
  'net.state.pending': { en: 'At the next apply of the host', es: 'En la próxima aplicación del host' },
  'net.state.created': { en: 'Created', es: 'Creada' },
  'net.state.missing': { en: 'Not in OpenNebula', es: 'No está en OpenNebula' },
  // Marketplace › Segregations: what the pull request creates
  'net.preview.title': { en: 'Networks it creates', es: 'Redes que crea' },
  'net.preview.programme': {
    en: '{id} is programme {n} of its zone and gets five networks. The third octet and the VLAN of each one come from n: n, 50 + n, 100 + n, 150 + n and 200 + n.',
    es: '{id} es el programa {n} de su zona y recibe cinco redes. El tercer octeto y la VLAN de cada una salen de n: n, 50 + n, 100 + n, 150 + n y 200 + n.',
  },
  'net.preview.other': { en: '{id} gets two networks, public and private: the five are for programmes.', es: '{id} recibe dos redes, pública y privada: las cinco son para los programas.' },
  'net.preview.common': { en: '{id}, created with it, keeps two networks.', es: '{id}, que se crea con ella, mantiene dos redes.' },
  'net.preview.vms': {
    en: 'Every VM of its Kubernetes cluster (masters, workers, storage) will have three interfaces: eth0 private (everything Kubernetes), eth1 backup and eth2 admin. The cluster VNF keeps public and private.',
    es: 'Cada VM de su clúster Kubernetes (masters, workers, almacenamiento) tendrá tres interfaces: eth0 privada (todo lo de Kubernetes), eth1 backup y eth2 administración. El VNF del clúster mantiene pública y privada.',
  },
  'net.preview.limit': { en: 'A zone holds at most {max} programmes.', es: 'Una zona admite como máximo {max} programas.' },
  'net.seg.full': { en: 'Zone {zone} has no programme numbers left: a zone holds at most {max}', es: 'A la zona {zone} no le quedan números de programa: una zona admite como máximo {max}' },
  // Zones and segregations, a programme, Zone › Networks
  'net.card.all': { en: '{n} networks: {roles}', es: '{n} redes: {roles}' },
  'net.card.pending': { en: '{have} of {n} networks · {more} at the next apply of the host', es: '{have} de {n} redes · {more} en la próxima aplicación del host' },
  'net.sub.programme': {
    en: 'Created by the host from network.toml. A programme has five networks: public (the VIP of its cluster), common (its own servers), private (the cluster nodes), admin (the administrative DMZ) and backup (isolated).',
    es: 'Las crea el host desde network.toml. Un programa tiene cinco redes: pública (la VIP de su clúster), común (sus propios servidores), privada (los nodos del clúster), administración (la DMZ administrativa) y backup (aislada).',
  },
  'net.sub.other': {
    en: 'Created by the host from network.toml: the public network (published services) and the private one (its VMs).',
    es: 'Las crea el host desde network.toml: la red pública (servicios publicados) y la privada (sus VMs).',
  },
  'net.sub.pending': { en: '{n} of them are created at the next apply of the host.', es: '{n} de ellas se crean en la próxima aplicación del host.' },
  'net.zone.pending': { en: '{n} more of the design are created at the next apply of the host.', es: '{n} más del diseño se crean en la próxima aplicación del host.' },
  // the interfaces of the VMs of a cluster
  'net.iface.private': { en: 'application', es: 'aplicación' },
  'net.iface.backup': { en: 'backup', es: 'backup' },
  'net.iface.admin': { en: 'admin', es: 'administración' },
  'net.ifaces.three': {
    en: 'Every node has three interfaces: eth0 on the private network (everything Kubernetes), eth1 on the backup network and eth2 on the admin network. The VNF keeps public and private.',
    es: 'Cada nodo tiene tres interfaces: eth0 en la red privada (todo lo de Kubernetes), eth1 en la red de backup y eth2 en la red de administración. El VNF mantiene pública y privada.',
  },
  'net.ifaces.one': {
    en: 'Its nodes have one interface today, eth0 on the private network: they get eth1 (backup) and eth2 (admin) when the cluster is recreated.',
    es: 'Sus nodos tienen hoy una interfaz, eth0 en la red privada: reciben eth1 (backup) y eth2 (administración) cuando se recree el clúster.',
  },
  'net.ifaces.design': {
    en: 'By design every node has three interfaces: eth0 private (everything Kubernetes), eth1 backup and eth2 admin. A cluster created before keeps one until it is recreated.',
    es: 'Por diseño cada nodo tiene tres interfaces: eth0 privada (todo lo de Kubernetes), eth1 backup y eth2 administración. Un clúster creado antes mantiene una hasta que se recree.',
  },
  'net.cluster.ifaces': {
    en: 'Every VM of the cluster (masters, workers, storage) gets three interfaces: eth0 on the private network (everything Kubernetes), eth1 on the backup network and eth2 on the admin network. The VNF keeps public and private.',
    es: 'Cada VM del clúster (masters, workers, almacenamiento) recibe tres interfaces: eth0 en la red privada (todo lo de Kubernetes), eth1 en la red de backup y eth2 en la red de administración. El VNF mantiene pública y privada.',
  },
  'net.cluster.waitNets': {
    en: '{id} does not have its backup and admin networks yet: the host creates them at its next apply.',
    es: '{id} aún no tiene sus redes de backup y administración: el host las crea en su próxima aplicación.',
  },
  // Platform › Overview › Architecture
  'net.arch.networks': { en: 'Networks', es: 'Redes' },
  'net.arch.pending': { en: '{n} at the next apply of the host', es: '{n} en la próxima aplicación del host' },
  'net.arch.ifaces.three': { en: 'three interfaces per node', es: 'tres interfaces por nodo' },
  'net.arch.ifaces.one': { en: 'one today · three when the cluster is recreated', es: 'una hoy · tres al recrear el clúster' },
  'net.arch.ifaces.design': { en: 'three per node in a new cluster', es: 'tres por nodo en un clúster nuevo' },
  'net.arch.planned': { en: 'Planned servers', es: 'Servidores previstos' },
  'net.arch.coreServer': { en: 'Core server', es: 'Servidor core' },
  'net.arch.plannedShort': { en: 'planned', es: 'previsto' },
  'net.arch.backupServer': { en: 'Backup server', es: 'Servidor de backup' },
  'net.arch.forge': { en: 'Harbor · Keycloak', es: 'Harbor · Keycloak' },
  'net.arch.jump': { en: 'Jump server', es: 'Servidor de salto' },
  'net.arch.sensor': { en: 'Network sensor', es: 'Sensor de red' },
  'net.arch.copy': { en: 'copy: {state}', es: 'copia: {state}' },
  'net.arch.on': { en: 'planned · on {nets}', es: 'previsto · en {nets}' },
  'net.arch.legend': { en: 'networks of a programme', es: 'redes de un programa' },
};
