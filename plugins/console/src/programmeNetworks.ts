import type { SegKind } from './interconnection';
import type { ZoneNetwork, ZoneVm } from './zone';

/**
 * The networks of a segregation (design 2026-11-29). A programme has five: public (what it publishes: the VIP of its
 * cluster), common (its own servers), private (the application network of the cluster nodes), admin (administrative
 * DMZ) and backup (isolated). Common, a landing zone and an integration zone keep public and private. The third octet
 * of a network is its offset + n and its VLAN the base of the zone + that octet, so a zone holds at most 50 programmes.
 *
 * The console reads the networks of a programme from GET /zone (topology.json of the host, programs[].networks). A
 * host from before this design publishes two: the other three are derived here from the formula and shown as created
 * at the next apply of the host, never as existing. What the host publishes always wins over what is derived.
 */
export const MAX_PROGRAMMES = 50;

export type NetRole = 'public' | 'common' | 'private' | 'admin' | 'backup';
export type NetSpec = { suffix: string; offset: number; onRouter: boolean };
/** suffix: <zone>-<programme>-<suffix> is the name of the network; onRouter: it has a leg on the zone router. */
export const NET_SPEC: Record<NetRole, NetSpec> = {
  public: { suffix: 'pub', offset: 0, onRouter: true },
  common: { suffix: 'common', offset: 50, onRouter: true },
  private: { suffix: 'priv', offset: 100, onRouter: false },
  admin: { suffix: 'admin', offset: 150, onRouter: true },
  backup: { suffix: 'backup', offset: 200, onRouter: false },
};
/** In a table: by third octet. In a picture: as the design draws them. */
export const NET_TABLE_ORDER: readonly NetRole[] = ['public', 'common', 'private', 'admin', 'backup'];
export const NET_PICTURE_ORDER: readonly NetRole[] = ['public', 'private', 'backup', 'admin', 'common'];
const TWO: readonly NetRole[] = ['public', 'private'];

/** The networks a segregation of this kind has, by third octet. */
export const rolesOfKind = (kind: SegKind): readonly NetRole[] => (kind === 'programme' ? NET_TABLE_ORDER : TWO);

/** How many segregation numbers a zone has: what the host says, never more than the 50 the five networks leave. */
export const programmeLimit = (z?: { maxProgramN?: number }): number => Math.min(z?.maxProgramN ?? MAX_PROGRAMMES, MAX_PROGRAMMES);

const ROLE_WORDS: Record<string, NetRole> = { public: 'public', pub: 'public', common: 'common', private: 'private', priv: 'private', admin: 'admin', backup: 'backup' };

/** The role of a network: what the host says (public, private, common, admin, backup; pub and priv too), else the suffix of its name. */
export function netRole(n: { name: string; role?: string }): NetRole | undefined {
  const said = n.role ? ROLE_WORDS[n.role.toLowerCase()] : undefined;
  if (said) return said;
  const suffix = n.name.match(/-(pub|common|priv|admin|backup)$/)?.[1];
  return suffix ? ROLE_WORDS[suffix] : undefined;
}

/** Where the networks of a zone are: its block (10.102.0.0/16) and the base of its VLANs. */
export type Addressing = { block?: string; vlanBase?: number };
export type PlannedNet = { role: NetRole; name: string; cidr?: string; vlan?: number | string; onRouter: boolean };

const blockPrefix = (block?: string) => block?.match(/^(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}\/16$/)?.[1];

/** The networks of segregation n by the formula: name always, subnet and VLAN when n and the zone are known. */
export function plannedNetworks(zone: string, name: string, n: number | undefined, kind: SegKind, at: Addressing = {}): PlannedNet[] {
  const prefix = blockPrefix(at.block);
  return rolesOfKind(kind).map(role => {
    const spec = NET_SPEC[role];
    const out: PlannedNet = { role, name: `${zone}-${name}-${spec.suffix}`, onRouter: spec.onRouter };
    if (typeof n === 'number' && prefix) out.cidr = `${prefix}.${spec.offset + n}.0/24`;
    if (typeof n === 'number' && typeof at.vlanBase === 'number') out.vlan = at.vlanBase + spec.offset + n;
    return out;
  });
}

/**
 * n, the block and the VLAN base read back from a network the host published: 10.102.1.0/24 on VLAN 2001 as the
 * public network says n = 1, block 10.102.0.0/16 and base 2000. For a topology that carries neither n nor the base.
 */
export function addressingOf(nets: Array<Pick<ZoneNetwork, 'name' | 'role' | 'cidr' | 'vlan'>>): (Addressing & { n: number }) | undefined {
  for (const net of nets) {
    const role = netRole(net);
    const m = net.cidr.match(/^(\d{1,3}\.\d{1,3})\.(\d{1,3})\.0\/24$/);
    if (!role || !m) continue;
    const octet = Number(m[2]);
    const n = octet - NET_SPEC[role].offset;
    if (n < 1 || n > 99) continue;
    const vlan = Number(net.vlan);
    const known = net.vlan !== undefined && net.vlan !== '' && Number.isInteger(vlan);
    return { n, block: `${m[1]}.0.0/16`, ...(known ? { vlanBase: vlan - octet } : {}) };
  }
  return undefined;
}

/** created: OpenNebula has it. missing: the host declares it and OpenNebula does not have it. pending: not published yet, created at the next apply of the host. */
export type NetState = 'created' | 'missing' | 'pending';
export type ProgrammeNet = PlannedNet & { state: NetState; live?: ZoneNetwork };

/**
 * The networks of a segregation by third octet: the ones the host published as they are, and the ones of the design
 * it has not published yet, derived from the formula (pending). known: what the catalog says of n and of the zone;
 * what is missing there is read back from the published networks.
 */
export function programmeNetworks(zone: string, name: string, kind: SegKind, live: ZoneNetwork[], known: Addressing & { n?: number } = {}): ProgrammeNet[] {
  const read = addressingOf(live);
  const at: Addressing = { block: known.block ?? read?.block, vlanBase: known.vlanBase ?? read?.vlanBase };
  return plannedNetworks(zone, name, known.n ?? read?.n, kind, at).map(plan => {
    const have = live.find(x => netRole(x) === plan.role);
    if (!have) return { ...plan, state: 'pending' as const };
    return { role: plan.role, name: have.name, cidr: have.cidr, vlan: have.vlan, onRouter: plan.onRouter, state: have.exists ? ('created' as const) : ('missing' as const), live: have };
  });
}

/** Networks the host published that are none of the design (shown as they come, never hidden). */
export const otherNetworks = (kind: SegKind, live: ZoneNetwork[]): ZoneNetwork[] =>
  live.filter(x => {
    const role = netRole(x);
    return !role || !rolesOfKind(kind).includes(role);
  });

/** The message key of what a network is for. */
export const purposeKey = (kind: SegKind, role: NetRole): string => (kind === 'programme' ? `net.purpose.${role}` : `net.purpose.other.${role}`);

/** The message key of whether a network has a leg on the zone router. */
export function routerKey(kind: SegKind, role: NetRole): string {
  if (NET_SPEC[role].onRouter) return 'net.router.yes';
  if (role === 'backup') return 'net.router.isolated';
  return kind === 'programme' ? 'net.router.vnf' : 'net.router.no';
}

export type NodeNetRole = 'private' | 'backup' | 'admin';
/** The interfaces of a VM of a Kubernetes cluster: eth0 carries everything Kubernetes does, as before. */
export const NODE_IFACES: ReadonlyArray<{ eth: string; role: NodeNetRole }> = [
  { eth: 'eth0', role: 'private' },
  { eth: 'eth1', role: 'backup' },
  { eth: 'eth2', role: 'admin' },
];
const NODE_ROLES = ['master', 'worker', 'storage'];

export type NodeIfaces = {
  /** the nodes whose interfaces the host published */
  nodes: number;
  /** false: the topology does not say which interfaces the nodes have */
  known: boolean;
  /** every node has an interface on that network */
  has: Record<NodeNetRole, boolean>;
  /** every node has the three */
  three: boolean;
};

/**
 * Which of the three interfaces the nodes of a cluster have, from the NICs the host publishes for its VMs. A cluster
 * from before this design has one (private) until it is recreated; nothing is assumed when the NICs are not published.
 */
export function nodeInterfaces(vms: ZoneVm[], nets: ZoneNetwork[]): NodeIfaces {
  const nodes = vms.filter(v => NODE_ROLES.includes(v.role) && (v.nics?.length ?? 0) > 0);
  const roleOfNic = (network: string) => netRole(nets.find(x => x.name === network) ?? { name: network });
  const on = (role: NodeNetRole) => nodes.length > 0 && nodes.every(v => (v.nics ?? []).some(nic => roleOfNic(nic.network) === role));
  const has = { private: on('private'), backup: on('backup'), admin: on('admin') };
  return { nodes: nodes.length, known: nodes.length > 0, has, three: has.private && has.backup && has.admin };
}

/** The message key of what the interfaces of the nodes of a cluster are today. */
export function ifacesKey(i: NodeIfaces): string {
  if (!i.known) return 'net.ifaces.design';
  return i.three ? 'net.ifaces.three' : 'net.ifaces.one';
}

/** How many networks the design gives a segregation, how many OpenNebula has, and how many wait for the next apply of the host. */
export function networkCounts(nets: ProgrammeNet[]): { all: number; created: number; pending: number } {
  return { all: nets.length, created: nets.filter(x => x.state === 'created').length, pending: nets.filter(x => x.state === 'pending').length };
}
