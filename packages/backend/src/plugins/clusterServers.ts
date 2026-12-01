/**
 * The cluster servers of a programme (design 2026-12-01): one core server (Keycloak + step-ca + OpenBao) and one
 * backup server (S3 store), VMs outside Kubernetes created by the OpenNebula host. Each one is a request file
 * configuration/servers/<zone>-<programme>-<kind>.json of the opennebula repository, written by pull request; the
 * host follows main (configuration.py reconcile → server-create / server-destroy). The checks here repeat the ones of
 * the host that can be made from the topology view, so a request that would be refused there is refused at once.
 */
import type { ClusterFile } from './clusterInfra';
import { kindOf } from './clusterInfra';
import type { ClusterServer, ServerKind, ZoneProgram, ZoneView } from './clusterZone';
import type { ConsolePull } from './clusterVms';

export const SERVER_KINDS: readonly ServerKind[] = ['core', 'backup'];
/** The interfaces of a server in order (eth0, eth1, eth2): each on the network of that role, at the fixed address. */
export const SERVER_NICS = ['common', 'backup', 'admin'] as const;

/** A request file. cpu, memory_mb and data_gb are always written by the console; a delete keeps what the file had. */
export type ServerFile = { zone: string; program: string; kind: ServerKind; cpu?: number; memory_mb?: number; data_gb?: number; vault?: string; delete?: boolean; requested_by?: string; requested_at?: string };
export type ServerRequest = { zone: string; program: string; kind: string; cpu: number; memory_mb: number; data_gb: number; vault?: string };

export const serverFileName = (zone: string, program: string, kind: string) => `${zone}-${program}-${kind}.json`;
/** The OpenNebula name of the VM (servers.vm_name of the host). */
export const serverVmName = (zone: string, program: string, kind: string) => `vm-${zone}-${program}-${kind}-0`;
/** The slug of the branch of its pull request: console/<slug>-<time>. */
export const serverSlug = (zone: string, program: string, kind: string, del = false) => `server${del ? 'del' : ''}-${zone}-${program}-${kind}`;

/** An open pull request of exactly that slug (a programme name may hold "-": a plain prefix would match another one). */
const hasPull = (pulls: Array<Pick<ConsolePull, 'branch'>>, slug: string) => {
  const prefix = `console/${slug}-`;
  return pulls.some(p => p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
};

const ROLE_WORDS: Record<string, string> = { public: 'public', pub: 'public', common: 'common', private: 'private', priv: 'private', admin: 'admin', backup: 'backup' };
const FIVE = ['public', 'common', 'private', 'admin', 'backup'];
/** The role of a network: what the host says, else the suffix of its name. */
const roleOf = (n: { name: string; role?: string }): string | undefined => (n.role && ROLE_WORDS[n.role.toLowerCase()]) || ROLE_WORDS[n.name.match(/-(pub|common|priv|admin|backup)$/)?.[1] ?? ''];

const liveOf = (view: ZoneView, zone: string, program: string): ZoneProgram | undefined => view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program);

/** The fixed addresses of a server: the host octet of the policy on the common, backup and admin networks of the programme. */
export function serverAddresses(view: ZoneView, zone: string, program: string, kind: string): Partial<Record<(typeof SERVER_NICS)[number], string>> {
  const octet = view.servers?.policy[kind as ServerKind]?.address;
  const nets = liveOf(view, zone, program)?.networks ?? [];
  const out: Partial<Record<(typeof SERVER_NICS)[number], string>> = {};
  for (const role of SERVER_NICS) {
    const prefix = nets.find(n => roleOf(n) === role)?.cidr.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\/24$/)?.[1];
    if (prefix && typeof octet === 'number') out[role] = `${prefix}.${octet}`;
  }
  return out;
}

/** Why a new server cannot be asked, or undefined. files: the server files in git; pulls: the open pull requests. */
export function refuseServer(view: ZoneView, files: ServerFile[], pulls: Array<Pick<ConsolePull, 'branch'>>, req: ServerRequest): string | undefined {
  const policies = view.servers?.policy;
  if (!policies) return 'The host does not publish cluster servers yet: its tooling (opennebula repository) is older than this console.';
  if (!(SERVER_KINDS as readonly string[]).includes(req.kind)) return `The kind of server is one of ${SERVER_KINDS.join(', ')}.`;
  const kind = req.kind as ServerKind;
  const id = `${req.zone}/${req.program}`;
  const policy = policies[kind];
  if (!policy) return `The host has no policy for the ${kind} server ([servers.${kind}] of network.toml).`;
  const known = view.catalog?.find(c => c.name === req.zone)?.programs.find(p => p.name === req.program);
  const live = liveOf(view, req.zone, req.program);
  if (!known && !live) return `There is no segregation ${id} yet: create it first (its pull request merged and applied).`;
  const seg = kindOf(req.program, known?.kind ?? live?.kind);
  if (seg !== 'programme') return `${id} is a ${seg} segregation: only a programme has cluster servers.`;
  const have = new Set((live?.networks ?? []).filter(n => n.exists).map(roleOf));
  const lacking = FIVE.filter(r => !have.has(r));
  if (lacking.length) return `${id} does not have its five networks in OpenNebula yet (missing: ${lacking.join(', ')}): the host creates them at its next apply.`;
  if (live?.vmCa === false) return `${id} has no VM certificate authority on the host yet: run \`sudo ./configuration.py vm-pki ${req.zone} ${req.program}\` there first (it asks for the root passphrase).`;
  if (!policy.registered) return `The image ${policy.image} is not registered in OpenNebula yet.`;
  if (!policy.cpu.includes(req.cpu)) return `vCPU is one of ${policy.cpu.join(', ')}.`;
  if (!policy.memoryMb.includes(req.memory_mb)) return `Memory (MB) is one of ${policy.memoryMb.join(', ')}.`;
  if (!policy.dataGb.includes(req.data_gb)) return `The data disk (GB) is one of ${policy.dataGb.join(', ')}.`;
  if (kind === 'core') {
    if (req.vault !== undefined) return 'Only the backup server has protected copies (vault).';
  } else {
    const offered = policy.vault ?? [];
    if (req.vault === undefined || !offered.includes(req.vault)) return offered.length ? `The protected copies (vault) go to one of ${offered.join(', ')}.` : 'This host offers no place for the protected copies of a backup server.';
  }
  const server = live?.servers?.[kind];
  if (server) return `${id} already has its ${kind} server (${server.name}): one of each per programme.`;
  if (files.some(f => f.zone === req.zone && f.program === req.program && f.kind === kind && !f.delete)) return `The ${kind} server of ${id} is already asked in git.`;
  if (hasPull(pulls, serverSlug(req.zone, req.program, kind))) return `There is already a pull request for the ${kind} server of ${id}.`;
  return undefined;
}

/**
 * Deleting a server: its file with delete = true (the host terminates the VM and keeps its data disk). A core server
 * stays while its programme has a Kubernetes cluster, running or asked in git; a backup server can go.
 * file: the request file in git, if any; clusters: the cluster files in git; pulls: the open pull requests.
 */
export function deleteServer(view: ZoneView, file: ServerFile | undefined, zone: string, program: string, kind: string, user: string, clusters: ClusterFile[] = [], pulls: Array<Pick<ConsolePull, 'branch'>> = []): ServerFile | string {
  if (!(SERVER_KINDS as readonly string[]).includes(kind)) return `The kind of server is one of ${SERVER_KINDS.join(', ')}.`;
  const k = kind as ServerKind;
  const id = `${zone}/${program}`;
  const live = liveOf(view, zone, program);
  const server: ClusterServer | undefined = live?.servers?.[k];
  if (!server && !file) return `There is no ${k} server in ${id}.`;
  if (file?.delete) return `The deletion of the ${k} server of ${id} is already asked.`;
  if (k === 'core') {
    if (live?.cluster) return `${id} has the cluster ${live.cluster.name}: its core server is not deleted while the programme has a Kubernetes cluster.`;
    if (clusters.some(c => c.zone === zone && c.program === program && !c.delete)) return `A cluster of ${id} is asked in git: its core server is not deleted while the programme has a Kubernetes cluster.`;
  }
  if (hasPull(pulls, serverSlug(zone, program, k, true))) return `There is already a pull request deleting the ${k} server of ${id}.`;
  // a server made by hand on the host has no file: the sizes of the VM, so the file says what there was
  const data = server?.disks.find(d => d.kind === 'data')?.gb;
  const base: ServerFile = file ?? {
    zone, program, kind: k,
    ...(typeof server?.cpu === 'number' ? { cpu: server.cpu } : {}),
    ...(typeof server?.memoryMb === 'number' ? { memory_mb: server.memoryMb } : {}),
    ...(typeof data === 'number' ? { data_gb: data } : {}),
    ...(k === 'backup' ? { vault: server?.disks.some(d => d.kind === 'vault') ? 'disk' : 'folder' } : {}),
  };
  return { ...base, delete: true, requested_by: user, requested_at: new Date().toISOString() };
}

const gib = (mb?: number) => (typeof mb === 'number' ? `${Math.round((mb / 1024) * 10) / 10} GiB` : '—');

/** What the pull request of a new server says after its fields: what the host creates once it is merged. */
export function serverPullText(view: ZoneView, f: ServerFile): string {
  const vm = serverVmName(f.zone, f.program, f.kind);
  const at = serverAddresses(view, f.zone, f.program, f.kind);
  const policy = view.servers?.policy[f.kind];
  const names = (policy?.aliases ?? []).map(a => `\`${a}.${f.zone}.${f.program}${view.domain ? `.${view.domain}` : ''}\``);
  const lines = [
    `Once merged, the host creates the VM \`${vm}\` within 5 minutes (configuration.py reconcile → server-create ${f.zone} ${f.program} ${f.kind}), from the fixed image \`${policy?.image ?? '?'}\`, with ${f.cpu} vCPU and ${gib(f.memory_mb)} of memory.`,
    '',
    'Three interfaces, each at a fixed address below the range OpenNebula hands out:',
    '',
    '| Interface | Network | Address |',
    '|---|---|---|',
    ...SERVER_NICS.map((role, i) => `| eth${i} | ${role} | ${at[role] ?? `host address .${policy?.address ?? '?'}`} |`),
    '',
    `Persistent data disk \`${vm}-data\` of ${f.data_gb} GB: created once, and reused as it is when it already exists.${f.vault === 'disk' ? ` A second persistent disk \`${vm}-vault\` of the same size, on another datastore, holds the protected copies.` : ''}${f.vault === 'folder' ? ' The protected copies go to a folder of the data disk.' : ''}`,
  ];
  if (names.length) lines.push('', `DNS names: ${names.join(', ')}.`);
  lines.push('', f.kind === 'core'
    ? 'Steps by hand after the merge, on the host: sign the intermediate CA request of the server with the platform root; initialise and unseal OpenBao with the key shares.'
    : 'Step by hand after the merge: hand each client key of the store to the secret store.');
  return `${lines.join('\n')}\n`;
}

/** What the pull request that deletes a server says after its fields. */
export function serverDeletePullText(f: Pick<ServerFile, 'zone' | 'program' | 'kind'>): string {
  const vm = serverVmName(f.zone, f.program, f.kind);
  return `Once merged, the host terminates the VM \`${vm}\` within 5 minutes (configuration.py reconcile → server-destroy ${f.zone} ${f.program} ${f.kind}). Its data disk \`${vm}-data\` is KEPT: creating the server again finds it and attaches it. Removing the disk is a separate command on the host (\`sudo ./configuration.py server-destroy ${f.zone} ${f.program} ${f.kind} --purge-data\`), never done from the console.\n`;
}
