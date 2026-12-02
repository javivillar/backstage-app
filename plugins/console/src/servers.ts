import { kindOf } from './interconnection';
import { type NetRole, NET_TABLE_ORDER, type ProgrammeNet, programmeNetworks } from './programmeNetworks';
import type { ClusterFile, ClusterServer, ConsolePull, InfraView, ReconcileStep, ServerDisk, ServerFile, ServerKind, ServerPolicy } from './zone';

/**
 * The cluster servers of a programme (design 2026-12-01): one core server (Keycloak, step-ca, OpenBao) and one backup
 * server (S3 store), VMs outside Kubernetes that the OpenNebula host creates from a request file by pull request.
 * Everything here is read from GET /zone (the host view) and GET /infra (the files and pull requests); a host older
 * than the cluster servers publishes none of it, and the screens then say so.
 */
export const SERVER_KINDS: readonly ServerKind[] = ['core', 'backup'];
export type ServerNic = 'common' | 'backup' | 'admin';
/** The interfaces of a server: like a cluster node, with the first one on the common network instead of private. */
export const SERVER_IFACES: ReadonlyArray<{ eth: string; role: ServerNic }> = [
  { eth: 'eth0', role: 'common' },
  { eth: 'eth1', role: 'backup' },
  { eth: 'eth2', role: 'admin' },
];
/** The size a form starts with (the policy decides what may be chosen: these only when it offers them). */
export const USUAL_SIZE: Record<ServerKind, { cpu: number; memoryMb: number; dataGb: number }> = {
  core: { cpu: 2, memoryMb: 6144, dataGb: 40 },
  backup: { cpu: 2, memoryMb: 2048, dataGb: 100 },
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
        vmCa: p.vmCa, servers: { core: p.servers?.core ?? undefined, backup: p.servers?.backup ?? undefined }, keptDisks: p.keptDisks ?? [],
      });
    }
  }
  return out;
}

/** The fixed addresses of a server: the host octet of the policy on the common, backup and admin networks. */
export function serverAddresses(nets: Array<Pick<ProgrammeNet, 'role' | 'cidr'>>, octet?: number): Partial<Record<ServerNic, string>> {
  const out: Partial<Record<ServerNic, string>> = {};
  for (const { role } of SERVER_IFACES) {
    const prefix = nets.find(n => n.role === role)?.cidr?.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\/24$/)?.[1];
    if (prefix && typeof octet === 'number') out[role] = `${prefix}.${octet}`;
  }
  return out;
}

/** The DNS names of a server: each alias of the policy under <zone>.<programme>.<domain>. */
export const serverNames = (policy: Pick<ServerPolicy, 'aliases'> | undefined, zone: string, program: string, domain?: string): string[] =>
  (policy?.aliases ?? []).map(a => `${a}.${zone}.${program}${domain ? `.${domain}` : ''}`);

/** A reason with its message key (messages/servers.ts). */
export type Why = { key: string; vars?: Record<string, string | number> };

/**
 * Why a server of that kind cannot be asked for a programme now, or undefined: it has one, one is asked (a file in
 * git or an open pull request), its image is not registered, or the programme has no VM certificate authority yet.
 */
export function createBlock(view: InfraView, p: ServerProgramme, kind: ServerKind, files: ServerFile[], pulls: ConsolePull[]): Why | undefined {
  const policy = view.servers?.policy[kind];
  if (!policy) return { key: 'srv.block.noPolicy' };
  const have = p.servers[kind];
  if (have) return { key: 'srv.block.exists', vars: { id: p.id, name: have.name } };
  if (files.some(f => f.zone === p.zone && f.program === p.program && f.kind === kind && !f.delete)) return { key: 'srv.block.inGit', vars: { id: p.id } };
  const pull = serverPull(pulls, p.zone, p.program, kind);
  if (pull) return { key: 'srv.block.pull', vars: { n: pull.number } };
  if (!policy.registered) return { key: 'srv.block.image', vars: { image: policy.image } };
  if (p.vmCa === false) return { key: 'srv.block.vmCa', vars: { id: p.id, zone: p.zone, program: p.program } };
  return undefined;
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
        out.push({ tone: 'neg', key: 'srv.att.check', vars: { id: p.id, kind, label: c.label, detail: c.detail ?? '' }, ...(step ? { why: { key: step.key } } : {}) });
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
export type LandRow = { role: NetRole; cidr?: string; isolated: boolean; router: LandCell; cluster: LandCell; core: LandCell; backup: LandCell };

/**
 * "Where it lands": the five networks of the programme by third octet, and what the zone router, the Kubernetes
 * cluster, the core server and the backup server have on each. chosen: the server being asked (drawn as new); a
 * server or a cluster that exists is live, the rest is planned.
 */
export function landing(view: InfraView, p: ServerProgramme, chosen?: ServerKind): LandRow[] {
  const chipOf = (kind: ServerKind): LandChip => {
    if (kind === chosen) return 'new';
    return p.servers[kind] ? 'live' : 'planned';
  };
  const at: Record<ServerKind, Partial<Record<ServerNic, string>>> = {
    core: p.servers.core?.addresses ?? serverAddresses(p.nets, view.servers?.policy.core?.address),
    backup: p.servers.backup?.addresses ?? serverAddresses(p.nets, view.servers?.policy.backup?.address),
  };
  const clusterChip: LandChip = p.cluster ? 'live' : 'planned';
  const nic = (kind: ServerKind, role: NetRole): LandCell => {
    const iface = SERVER_IFACES.find(i => i.role === role);
    return iface ? { key: `srv.land.${kind}.${role}`, eth: iface.eth, address: at[kind][iface.role], chip: chipOf(kind) } : undefined;
  };
  const router = (role: NetRole): LandCell => (role === 'public' || role === 'common' || role === 'admin' ? { key: 'srv.land.router.leg', chip: 'live' } : undefined);
  const cluster = (role: NetRole): LandCell => (role === 'common' ? undefined : { key: `srv.land.cluster.${role}`, chip: clusterChip });
  return NET_TABLE_ORDER.map(role => ({ role, cidr: p.nets.find(n => n.role === role)?.cidr, isolated: role === 'backup', router: router(role), cluster: cluster(role), core: nic('core', role), backup: nic('backup', role) }));
}
