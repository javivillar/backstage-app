import { kindOf } from './interconnection';
import { type NetRole, NET_TABLE_ORDER, type ProgrammeNet, programmeNetworks } from './programmeNetworks';
import type { ClusterFile, ClusterServer, ConsolePull, InfraView, ReconcileStep, ServerDisk, ServerFile, ServerKind, ServerPolicy } from './zone';

/**
 * The cluster servers of a programme (design 2026-12-01): one core server (Keycloak, step-ca, OpenBao), one backup
 * server (S3 store), one jump server (the operation workstation) and one network sensor (ids: Suricata on a copy of the
 * traffic, design 2026-12-24), VMs outside Kubernetes that the OpenNebula host creates from a request file by pull request.
 * Everything here is read from GET /zone (the host view) and GET /infra (the files and pull requests); a host older
 * than the cluster servers publishes none of it, and the screens then say so.
 */
export const SERVER_KINDS: readonly ServerKind[] = ['core', 'backup', 'jump', 'ids'];
/** span: the bridge with the copy of the public network, which only a network sensor has; it is not a network of the programme. */
export type ServerNic = 'public' | 'common' | 'backup' | 'admin' | 'span';
/** The interfaces of a core or backup server: like a cluster node, with the first one on the common network instead of private. */
export const SERVER_IFACES: ReadonlyArray<{ eth: string; role: ServerNic }> = [
  { eth: 'eth0', role: 'common' },
  { eth: 'eth1', role: 'backup' },
  { eth: 'eth2', role: 'admin' },
];
/** The interfaces of a jump server: public (the default route, where the operators arrive) and admin. */
export const JUMP_IFACES: ReadonlyArray<{ eth: string; role: ServerNic }> = [
  { eth: 'eth0', role: 'public' },
  { eth: 'eth1', role: 'admin' },
];
/** The interfaces of a network sensor: common (the default route), the copy of the traffic (no address: it only listens) and admin. */
export const IDS_IFACES: ReadonlyArray<{ eth: string; role: ServerNic }> = [
  { eth: 'eth0', role: 'common' },
  { eth: 'eth1', role: 'span' },
  { eth: 'eth2', role: 'admin' },
];
const IFACES: Record<ServerKind, ReadonlyArray<{ eth: string; role: ServerNic }>> = { core: SERVER_IFACES, backup: SERVER_IFACES, jump: JUMP_IFACES, ids: IDS_IFACES };
export const serverIfaces = (kind: ServerKind) => IFACES[kind];
/** The size a form starts with (the policy decides what may be chosen: these only when it offers them). */
export const USUAL_SIZE: Record<ServerKind, { cpu: number; memoryMb: number; dataGb: number }> = {
  core: { cpu: 2, memoryMb: 6144, dataGb: 40 },
  backup: { cpu: 2, memoryMb: 2048, dataGb: 100 },
  jump: { cpu: 2, memoryMb: 2048, dataGb: 10 },
  // its disk is the one of the system: it has no data disk
  ids: { cpu: 2, memoryMb: 4096, dataGb: 30 },
};

/** The OpenNebula name of the VM of a server. */
export const serverVmName = (zone: string, program: string, kind: string) => `vm-${zone}-${program}-${kind}-0`;
/** What the host publishes about cluster servers at all (false: a host from before them). */
export const hasServers = (view?: Pick<InfraView, 'servers'>): boolean => !!view?.servers?.policy;
/** What was chosen when the policy offers it, else the usual value, else the first of the list. */
export const pickSize = (asked: string | number | undefined, list: number[], usual: number): number | undefined => [Number(asked), usual].find(x => list.includes(x)) ?? list[0];

const slugOf = (zone: string, program: string, kind: string, del: boolean) => `console/server${del ? 'del' : ''}-${zone}-${program}-${kind}-`;
/** The open pull request that asks (or, del, deletes) that server: the branch of exactly that programme and kind. */
export function serverPull(pulls: ConsolePull[], zone: string, program: string, kind: string, del = false): ConsolePull | undefined {
  const prefix = slugOf(zone, program, kind, del);
  return pulls.find(p => !p.merged && p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
}
/** A pull request of a cluster server (asked or deleted). */
export const isServerPull = (p: Pick<ConsolePull, 'branch'>) => /^console\/server(del)?-/.test(p.branch);

/** A programme and what it has of the cluster servers. */
export type ServerProgramme = {
  id: string;
  zone: string;
  program: string;
  test: boolean;
  cluster?: string;
  /** its five networks by third octet, as the host has them */
  nets: ProgrammeNet[];
  /** the five networks are in OpenNebula: a server can be asked */
  ready: boolean;
  vmCa?: boolean;
  servers: Partial<Record<ServerKind, ClusterServer>>;
  keptDisks: ServerDisk[];
};

/** Every segregation of kind programme the host has, with its networks, its servers and its kept disks. */
export function serverProgrammes(view: InfraView): ServerProgramme[] {
  const out: ServerProgramme[] = [];
  for (const z of view.zones) {
    const cat = view.catalog?.find(c => c.name === z.name);
    for (const p of z.programs) {
      const known = cat?.programs.find(x => x.name === p.name);
      if (kindOf(p.name, p.kind ?? known?.kind) !== 'programme') continue;
      const nets = programmeNetworks(z.name, p.name, 'programme', p.networks, { n: known?.n, block: cat?.block ?? z.block, vlanBase: cat?.vlanBase });
      out.push({
        id: `${z.name}/${p.name}`, zone: z.name, program: p.name, test: known?.test === true, cluster: p.cluster?.name,
        nets, ready: nets.length === NET_TABLE_ORDER.length && nets.every(n => n.state === 'created'),
        vmCa: p.vmCa, servers: { core: p.servers?.core ?? undefined, backup: p.servers?.backup ?? undefined, jump: p.servers?.jump ?? undefined, ids: p.servers?.ids ?? undefined }, keptDisks: p.keptDisks ?? [],
      });
    }
  }
  return out;
}

/** The fixed addresses of a server: the host octet of the policy on its networks (common, backup and admin; public and admin for jump; common and admin for ids). */
export function serverAddresses(nets: Array<Pick<ProgrammeNet, 'role' | 'cidr'>>, octet?: number, kind: ServerKind = 'core'): Partial<Record<ServerNic, string>> {
  const out: Partial<Record<ServerNic, string>> = {};
  for (const { role } of serverIfaces(kind)) {
    const prefix = nets.find(n => n.role === role)?.cidr?.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\/24$/)?.[1];
    if (prefix && typeof octet === 'number') out[role] = `${prefix}.${octet}`;
  }
  return out;
}

/** The DNS names of a server: each alias of the policy under <zone>.<programme>.<domain>. */
export const serverNames = (policy: Pick<ServerPolicy, 'aliases'> | undefined, zone: string, program: string, domain?: string): string[] =>
  (policy?.aliases ?? []).map(a => `${a}.${zone}.${program}${domain ? `.${domain}` : ''}`);

export const gib = (mb?: number) => (typeof mb === 'number' ? `${Math.round((mb / 1024) * 10) / 10} GiB` : '—');

/** Memory asked and free, for "it does not fit": the free one is rounded down, and both go in MB when they would read the same. */
export function memoryShort(needMb: number, freeMb: number): { need: string; free: string } {
  const need = gib(needMb);
  const free = `${Math.floor((freeMb / 1024) * 10) / 10} GiB`;
  return need === free ? { need: `${needMb} MB`, free: `${freeMb} MB` } : { need, free };
}

/** A reason with its message key (messages/servers.ts). */
export type Why = { key: string; vars?: Record<string, string | number> };

/**
 * Why a server of that kind cannot be asked for a programme now, or undefined: it has one, one is asked (a file in
 * git or an open pull request), its image is not registered, or the programme has no VM certificate authority yet. A
 * network sensor also needs the function on in the host, the copy of the traffic, and memory for its smallest size.
 */
export function createBlock(view: InfraView, p: ServerProgramme, kind: ServerKind, files: ServerFile[], pulls: ConsolePull[]): Why | undefined {
  const policy = view.servers?.policy[kind];
  if (!policy) return { key: 'srv.block.noPolicy' };
  const have = p.servers[kind];
  if (have) return { key: 'srv.block.exists', vars: { id: p.id, name: have.name } };
  if (files.some(f => f.zone === p.zone && f.program === p.program && f.kind === kind && !f.delete)) return { key: 'srv.block.inGit', vars: { id: p.id } };
  const pull = serverPull(pulls, p.zone, p.program, kind);
  if (pull) return { key: 'srv.block.pull', vars: { n: pull.number } };
  if (kind === 'ids') {
    if (!policy.enabled) return { key: 'srv.block.idsOff' };
    if (!policy.spanReady) return policy.spanWhy ? { key: 'srv.block.span', vars: { why: policy.spanWhy } } : { key: 'srv.block.spanNoWhy' };
  }
  if (!policy.registered) return { key: 'srv.block.image', vars: { image: policy.image } };
  if (p.vmCa === false) return { key: 'srv.block.vmCa', vars: { id: p.id, zone: p.zone, program: p.program } };
  const free = view.capacity?.freeMemoryMb;
  if (kind === 'ids' && policy.memoryMb.length && typeof free === 'number') {
    const least = Math.min(...policy.memoryMb);
    if (least > free) return { key: 'srv.block.memory', vars: memoryShort(least, free) };
  }
  return undefined;
}

/** The host has network sensors on, or this programme has one: before that, the page of the servers does not name them. */
export const showsSensor = (view: Pick<InfraView, 'servers'>, p: ServerProgramme): boolean => !!p.servers.ids || view.servers?.policy.ids?.enabled === true;

/**
 * What to say about the Wazuh a new network sensor would send its alerts to; a notice, never a reason not to ask the
 * sensor. undefined: the host says that the portal of the programme has it.
 */
export function wazuhNotice(view: InfraView, p: ServerProgramme): Why | undefined {
  const portal = view.zones.find(z => z.name === p.zone)?.programs.find(x => x.name === p.program)?.portal;
  if (portal?.state === 'installed' && portal.apps.includes('wazuh-oneke')) return undefined;
  return p.cluster ? { key: 'srv.ids.wazuhUnknown', vars: { cluster: p.cluster } } : { key: 'srv.ids.noCluster', vars: { id: p.id } };
}

/**
 * Why a server cannot be deleted from here now, or undefined: its deletion is already asked, or it is the core server
 * of a programme that has a Kubernetes cluster (running, or asked in git). A backup server can go with a cluster.
 */
export function deleteBlock(p: ServerProgramme, kind: ServerKind, files: ServerFile[], clusters: ClusterFile[], pulls: ConsolePull[]): Why | undefined {
  if (files.some(f => f.zone === p.zone && f.program === p.program && f.kind === kind && f.delete)) return { key: 'srv.del.asked' };
  const pull = serverPull(pulls, p.zone, p.program, kind, true);
  if (pull) return { key: 'srv.del.pull', vars: { n: pull.number } };
  if (kind === 'core') {
    if (p.cluster) return { key: 'srv.del.cluster', vars: { id: p.id, cluster: p.cluster } };
    if (clusters.some(c => c.zone === p.zone && c.program === p.program && !c.delete)) return { key: 'srv.del.clusterAsked', vars: { id: p.id } };
  }
  return undefined;
}

/** done: its check answers; open: its check says no; unknown: the host cannot tell; plain: an instruction with no check behind it. */
export type StepState = 'done' | 'open' | 'unknown' | 'plain';
export type HandStep = { key: string; check?: string; state: StepState };
/** The steps by hand of each kind, on the host after the merge, and the check that says whether each one is done. */
const HAND_STEPS: Record<ServerKind, Array<{ key: string; check?: string }>> = {
  core: [
    { key: 'srv.step.core.ca', check: 'ca' },
    // the host cannot see who the administrators of Keycloak are: an instruction, with no state
    { key: 'srv.step.core.keycloak' },
    { key: 'srv.step.core.openbao', check: 'openbao' },
  ],
  backup: [{ key: 'srv.step.backup.keys' }],
  // nothing to do by hand: how the operators come in, with no check behind it
  jump: [{ key: 'srv.step.jump.login' }],
  ids: [{ key: 'srv.step.ids.alerts' }],
};

/** The steps by hand of a server and where each one stands, from its checks (none given: as instructions, before it exists). */
export function handSteps(kind: ServerKind, server?: Pick<ClusterServer, 'checks'>): HandStep[] {
  return HAND_STEPS[kind].map(s => {
    if (!s.check || !server) return { ...s, state: 'plain' as const };
    const ok = server.checks.find(c => c.id === s.check)?.ok;
    if (ok === true) return { ...s, state: 'done' as const };
    return { ...s, state: ok === false ? ('open' as const) : ('unknown' as const) };
  });
}
/** How many steps by hand are known to be open (not known and plain ones do not count). */
export const openSteps = (steps: HandStep[]): number => steps.filter(s => s.state === 'open').length;

/** What the host last did with the file of a server (reconcile.servers). */
export const serverStep = (view: Pick<InfraView, 'reconcile'>, zone: string, program: string, kind: string): ReconcileStep | undefined =>
  view.reconcile?.servers?.find(s => s.zone === zone && s.program === program && s.kind === kind);

export type ServerAttention = { tone: 'neg' | 'warn'; key: string; vars: Record<string, string | number>; why?: Why };

/**
 * What needs attention: a check that says no (never one the host cannot tell), a request the host refused or failed
 * to apply, and a programme with a Kubernetes cluster and no backup server.
 */
export function serversAttention(view: InfraView, programmes: ServerProgramme[]): ServerAttention[] {
  const out: ServerAttention[] = [];
  for (const p of programmes) {
    for (const kind of SERVER_KINDS) {
      const s = p.servers[kind];
      for (const c of s?.checks ?? []) {
        if (c.ok !== false) continue;
        const step = HAND_STEPS[kind].find(h => h.check === c.id);
        out.push({ tone: 'neg', key: 'srv.att.check', vars: { id: p.id, kind, check: c.id, label: c.label, detail: c.detail ?? '' }, ...(step ? { why: { key: step.key } } : {}) });
      }
      const step = serverStep(view, p.zone, p.program, kind);
      if (step && (step.state === 'failed' || step.state === 'refused')) out.push({ tone: 'neg', key: `srv.att.${step.state}`, vars: { id: p.id, kind, detail: (step.detail ?? '').split('\n').slice(-2).join(' ') } });
    }
    if (p.cluster && !p.servers.backup) out.push({ tone: 'warn', key: 'srv.att.noBackup', vars: { id: p.id, cluster: p.cluster }, why: { key: 'srv.att.noBackupWhy' } });
  }
  return out;
}

export type LandChip = 'new' | 'live' | 'planned';
/** One cell of "Where it lands": what that column has on that network (a message key), its interface and address. */
export type LandCell = { key: string; eth?: string; address?: string; chip: LandChip } | undefined;
export type LandRow = { role: NetRole; cidr?: string; isolated: boolean; router: LandCell; cluster: LandCell; core: LandCell; backup: LandCell; jump: LandCell; /** only when it is the one asked, or it exists */ ids: LandCell };

/**
 * "Where it lands": the five networks of the programme by third octet, and what the zone router, the Kubernetes
 * cluster, the core server, the backup server and the jump server have on each. chosen: the server being asked (drawn as new); a
 * server or a cluster that exists is live, the rest is planned. A network sensor is there only when it is asked or exists,
 * and on the public network it has no interface: it gets a copy of its traffic.
 */
export function landing(view: InfraView, p: ServerProgramme, chosen?: ServerKind): LandRow[] {
  const chipOf = (kind: ServerKind): LandChip => {
    if (kind === chosen) return 'new';
    return p.servers[kind] ? 'live' : 'planned';
  };
  const at: Record<ServerKind, Partial<Record<ServerNic, string>>> = {
    core: p.servers.core?.addresses ?? serverAddresses(p.nets, view.servers?.policy.core?.address),
    backup: p.servers.backup?.addresses ?? serverAddresses(p.nets, view.servers?.policy.backup?.address),
    jump: p.servers.jump?.addresses ?? serverAddresses(p.nets, view.servers?.policy.jump?.address, 'jump'),
    ids: p.servers.ids?.addresses ?? serverAddresses(p.nets, view.servers?.policy.ids?.address, 'ids'),
  };
  const clusterChip: LandChip = p.cluster ? 'live' : 'planned';
  const nic = (kind: ServerKind, role: NetRole): LandCell => {
    const iface = serverIfaces(kind).find(i => i.role === role);
    return iface ? { key: `srv.land.${kind}.${role}`, eth: iface.eth, address: at[kind][iface.role], chip: chipOf(kind) } : undefined;
  };
  const sensor = (role: NetRole): LandCell => {
    if (chosen !== 'ids' && !p.servers.ids) return undefined;
    return role === 'public' ? { key: 'srv.land.ids.copy', eth: IDS_IFACES.find(i => i.role === 'span')?.eth, chip: chipOf('ids') } : nic('ids', role);
  };
  const router = (role: NetRole): LandCell => (role === 'public' || role === 'common' || role === 'admin' ? { key: 'srv.land.router.leg', chip: 'live' } : undefined);
  const cluster = (role: NetRole): LandCell => (role === 'common' ? undefined : { key: `srv.land.cluster.${role}`, chip: clusterChip });
  return NET_TABLE_ORDER.map(role => ({ role, cidr: p.nets.find(n => n.role === role)?.cidr, isolated: role === 'backup', router: router(role), cluster: cluster(role), core: nic('core', role), backup: nic('backup', role), jump: nic('jump', role), ids: sensor(role) }));
}

// ------------------------------------------------------------------ the two lists of a jump server

/**
 * The checks of the host (opennebula jump.py) mirrored for early feedback in the form; the backend repeats them all
 * and is the one that decides (it also refuses an administrator network inside the installation itself).
 */
export const JUMP_MAX_CIDRS = 16;
export const JUMP_MAX_OPERATORS = 32;
const RESERVED_OPERATORS = ['root', 'jumpkey', 'refresquito'];
const KEY_TYPES = ['ssh-ed25519', 'sk-ssh-ed25519@openssh.com', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'];

/** Why an administrator network is not one, or undefined: an IPv4 address or network, a /24 or narrower. */
export function cidrWhy(text: string): Why | undefined {
  const m = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/);
  if (!m || m.slice(1, 5).some(o => Number(o) > 255 || /^0\d/.test(o)) || Number(m[5] ?? 32) > 32) return { key: 'srv.jump.cidr.bad', vars: { value: text } };
  if (Number(m[5] ?? 32) < 24) return { key: 'srv.jump.cidr.wide', vars: { value: text } };
  return undefined;
}

/** The bytes of a base64 text, or undefined. */
const b64 = (text: string): Uint8Array | undefined => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) return undefined;
  try {
    return Uint8Array.from(atob(text), c => c.charCodeAt(0));
  } catch {
    return undefined;
  }
};
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];

/** Why a public key line is not acceptable, or undefined: one line, a type it accepts, OpenSSH format, RSA from 3072 bits. */
export function keyWhy(key: string): Why | undefined {
  if (!key) return { key: 'srv.jump.key.empty' };
  const [typ, blob] = key.split(' ');
  if (/[\r\n]/.test(key) || blob === undefined || !KEY_TYPES.includes(typ)) return { key: 'srv.jump.key.type' };
  const raw = b64(blob);
  if (!raw || raw.length < 4) return { key: 'srv.jump.key.format' };
  const n = u32(raw, 0);
  if (String.fromCharCode(...Array.from(raw.slice(4, 4 + n))) !== typ) return { key: 'srv.jump.key.format' };
  if (typ === 'ssh-rsa') {
    // type, e, n: the size of the modulus
    let i = 0;
    const fields: Uint8Array[] = [];
    while (i + 4 <= raw.length && fields.length < 3) {
      const len = u32(raw, i);
      fields.push(raw.slice(i + 4, i + 4 + len));
      i += 4 + len;
    }
    const mod = fields[2];
    if (!mod || i !== raw.length) return { key: 'srv.jump.key.format' };
    let k = 0;
    while (k < mod.length && mod[k] === 0) k++;
    const bits = k === mod.length ? 0 : (mod.length - k - 1) * 8 + mod[k].toString(2).length;
    if (bits < 3072) return { key: 'srv.jump.key.rsa', vars: { bits } };
  }
  return undefined;
}

/** A row of the operators of the form: a name and its public key. */
export type OperatorRow = { name: string; key: string };
export type JumpLists = {
  /** one reason per row of the form (a blank row has none: it is left out) */
  cidrs: Array<Why | undefined>;
  operators: Array<{ name?: Why; key?: Why }>;
  /** what is wrong with a list as a whole */
  list: Why[];
  /** what is sent: the rows that are not blank, trimmed */
  adminCidrs: string[];
  ops: Array<{ name: string; ssh_key: string }>;
  ok: boolean;
};

/** The two lists of a jump server as the form has them: what is wrong in each row, and what is sent. */
export function jumpLists(cidrRows: string[], operatorRows: OperatorRow[]): JumpLists {
  const adminCidrs = cidrRows.map(c => c.trim()).filter(Boolean);
  const cidrs = cidrRows.map(c => (c.trim() ? cidrWhy(c.trim()) : undefined));
  const seen = new Set<string>();
  const operators = operatorRows.map(r => {
    const name = r.name.trim();
    const key = r.key.trim();
    if (!name && !key) return {};
    let why: Why | undefined;
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) why = { key: 'srv.jump.op.name' };
    else if (RESERVED_OPERATORS.includes(name)) why = { key: 'srv.jump.op.reserved', vars: { name } };
    else if (seen.has(name)) why = { key: 'srv.jump.op.twice', vars: { name } };
    seen.add(name);
    return { ...(why ? { name: why } : {}), ...(keyWhy(key) ? { key: keyWhy(key) } : {}) };
  });
  const ops = operatorRows.map(r => ({ name: r.name.trim(), ssh_key: r.key.trim() })).filter(o => o.name || o.ssh_key);
  const list: Why[] = [];
  if (!adminCidrs.length) list.push({ key: 'srv.jump.cidr.none' });
  if (adminCidrs.length > JUMP_MAX_CIDRS) list.push({ key: 'srv.jump.cidr.many', vars: { n: JUMP_MAX_CIDRS } });
  if (!ops.length) list.push({ key: 'srv.jump.op.none' });
  if (ops.length > JUMP_MAX_OPERATORS) list.push({ key: 'srv.jump.op.many', vars: { n: JUMP_MAX_OPERATORS } });
  const ok = !list.length && cidrs.every(c => !c) && operators.every(o => !o.name && !o.key);
  return { cidrs, operators, list, adminCidrs, ops, ok };
}
