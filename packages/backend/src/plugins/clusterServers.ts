/**
 * The cluster servers of a programme (design 2026-12-01): one core server (Keycloak + step-ca + OpenBao), one
 * backup server (S3 store), one jump server (the operation workstation) and one network sensor (ids: Suricata on a
 * copy of the traffic of the public network, design 2026-12-24), VMs outside Kubernetes created by the OpenNebula
 * host. Each one is a request file configuration/servers/<zone>-<programme>-<kind>.json of the opennebula
 * repository, written by pull request; the host follows main (configuration.py reconcile → server-create /
 * server-destroy). The checks here repeat the ones of the host that can be made from the topology view, so a request
 * that would be refused there is refused at once.
 */
import type { ClusterFile } from './clusterInfra';
import { kindOf } from './clusterInfra';
import type { ClusterServer, ServerKind, ServerPolicy, ZoneProgram, ZoneView } from './clusterZone';
import type { ConsolePull } from './clusterVms';

export const SERVER_KINDS: readonly ServerKind[] = ['core', 'backup', 'jump', 'ids'];
/** The interfaces of a core or backup server in order (eth0, eth1, eth2): each on the network of that role, at the fixed address. */
export const SERVER_NICS = ['common', 'backup', 'admin'] as const;
/** The interfaces of a jump server (host servers.py NICS): eth0 public (the default route), eth1 admin. */
export const JUMP_NICS = ['public', 'admin'] as const;
/** The interfaces of a network sensor: eth0 common, eth1 the bridge with the copy of the traffic (no address), eth2 admin. */
export const IDS_NICS = ['common', 'span', 'admin'] as const;
export type ServerNic = (typeof SERVER_NICS)[number] | (typeof JUMP_NICS)[number] | (typeof IDS_NICS)[number];
export function serverNics(kind: string): readonly ServerNic[] {
  if (kind === 'jump') return JUMP_NICS;
  return kind === 'ids' ? IDS_NICS : SERVER_NICS;
}

/** An operator of a jump server: a personal Linux account with one public key. */
export type JumpOperator = { name: string; ssh_key: string; /** only in what the console is sent (jumpLists.ts), never in the file */ fingerprint?: string };
/** A request file. cpu, memory_mb and data_gb are always written by the console; a delete keeps what the file had. */
export type ServerFile = {
  zone: string; program: string; kind: ServerKind; cpu?: number; memory_mb?: number; data_gb?: number; vault?: string;
  /** jump only: who may reach its port 22, and who logs in */
  admin_cidrs?: string[]; operators?: JumpOperator[];
  delete?: boolean; requested_by?: string; requested_at?: string;
};
export type ServerRequest = { zone: string; program: string; kind: string; cpu: number; memory_mb: number; data_gb: number; vault?: string; admin_cidrs?: string[]; operators?: JumpOperator[] };

export const serverFileName = (zone: string, program: string, kind: string) => `${zone}-${program}-${kind}.json`;
/** The OpenNebula name of the VM (servers.vm_name of the host). */
export const serverVmName = (zone: string, program: string, kind: string) => `vm-${zone}-${program}-${kind}-0`;
/** The slug of the branch of its pull request: console/<slug>-<time>. */
export const serverSlug = (zone: string, program: string, kind: string, del = false) => `server${del ? 'del' : ''}-${zone}-${program}-${kind}`;

/** An open pull request of exactly that slug (a programme name may hold "-": a plain prefix would match another one). */
export const hasPull = (pulls: Array<Pick<ConsolePull, 'branch'>>, slug: string) => {
  const prefix = `console/${slug}-`;
  return pulls.some(p => p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
};

const ROLE_WORDS: Record<string, string> = { public: 'public', pub: 'public', common: 'common', private: 'private', priv: 'private', admin: 'admin', backup: 'backup' };
const FIVE = ['public', 'common', 'private', 'admin', 'backup'];
/** The role of a network: what the host says, else the suffix of its name. */
const roleOf = (n: { name: string; role?: string }): string | undefined => (n.role && ROLE_WORDS[n.role.toLowerCase()]) || ROLE_WORDS[n.name.match(/-(pub|common|priv|admin|backup)$/)?.[1] ?? ''];

const liveOf = (view: ZoneView, zone: string, program: string): ZoneProgram | undefined => view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program);

/** The fixed addresses of a server: the host octet of the policy on each of its networks (common, backup and admin; public and admin for jump; common and admin for ids). */
export function serverAddresses(view: ZoneView, zone: string, program: string, kind: string): Partial<Record<ServerNic, string>> {
  const octet = view.servers?.policy[kind as ServerKind]?.address;
  const nets = liveOf(view, zone, program)?.networks ?? [];
  const out: Partial<Record<ServerNic, string>> = {};
  for (const role of serverNics(kind)) {
    const prefix = nets.find(n => roleOf(n) === role)?.cidr.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\/24$/)?.[1];
    if (prefix && typeof octet === 'number') out[role] = `${prefix}.${octet}`;
  }
  return out;
}

// ------------------------------------------------------------------ the two lists of a jump server (host jump.py)

export const JUMP_MAX_CIDRS = 16;
export const JUMP_MAX_OPERATORS = 32;
/** an administrator network is a /24 or narrower */
export const JUMP_MIN_PREFIX = 24;
export const RSA_MIN_BITS = 3072;
const MAX_COMMENT = 120;
/** a Linux user name; JavaScript's $ (without the m flag) never accepts a trailing line break */
const NAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
/** names an operator cannot have: root, the account of the key towards the cluster, the admin user of the images */
export const RESERVED_OPERATORS = ['root', 'jumpkey', 'refresquito'];
export const KEY_TYPES = ['ssh-ed25519', 'sk-ssh-ed25519@openssh.com', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'];
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** printable, without quotes or backslashes (spaces are fine) */
const COMMENT_RE = /^(?:[^"\\\p{C}\p{Z}]| )*$/u;

/** An IPv4 address or network ("a.b.c.d" or "a.b.c.d/n", host bits allowed): its network address and prefix, or undefined. */
export function ipv4Network(text: unknown): { net: number; prefix: number } | undefined {
  if (typeof text !== 'string' || !/^[0-9./]{7,18}$/.test(text)) return undefined;
  const m = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/);
  if (!m) return undefined;
  const octets = m.slice(1, 5);
  if (octets.some(o => Number(o) > 255 || /^0\d/.test(o))) return undefined;
  const prefix = m[5] === undefined ? 32 : Number(m[5]);
  if (prefix > 32) return undefined;
  const addr = octets.reduce((a, o) => a * 256 + Number(o), 0);
  const size = 2 ** (32 - prefix);
  return { net: Math.floor(addr / size) * size, prefix };
}
const overlaps = (a: { net: number; prefix: number }, b: { net: number; prefix: number }) => a.net < b.net + 2 ** (32 - b.prefix) && b.net < a.net + 2 ** (32 - a.prefix);

/** What is wrong in the administrator networks of a jump server: who may reach its port 22. */
export function cidrErrors(view: ZoneView, cidrs: unknown): string[] {
  if (cidrs === undefined) return ['admin_cidrs is missing'];
  if (!Array.isArray(cidrs)) return ['admin_cidrs must be a list of IPv4 addresses or networks'];
  if (!cidrs.length) return ['admin_cidrs: at least one administrator address (nobody could reach the jump server)'];
  if (cidrs.length > JUMP_MAX_CIDRS) return [`admin_cidrs: at most ${JUMP_MAX_CIDRS} networks`];
  // the installation itself: the blocks of its zones; the host addresses of the zones are the only ones inside it allowed
  const blocks = [...(view.catalog ?? []).map(z => z.block), ...view.zones.map(z => z.block)].map(ipv4Network).filter((b): b is { net: number; prefix: number } => !!b);
  const hosts = view.zones.map(z => ipv4Network(z.transit?.hostIp)).filter((h): h is { net: number; prefix: number } => !!h && h.prefix === 32);
  const err: string[] = [];
  for (const c of cidrs) {
    const n = ipv4Network(c);
    const shown = typeof c === 'string' && c.length <= 40 && !/\p{C}/u.test(c) ? c : 'an entry';
    if (!n) err.push(`admin_cidrs: ${shown} is not an IPv4 address or network`);
    else if (n.prefix < JUMP_MIN_PREFIX) err.push(`admin_cidrs: ${shown} is wider than a /${JUMP_MIN_PREFIX}: name the administrators' addresses, not a whole network`);
    else if (!hosts.some(h => h.net === n.net && n.prefix === 32) && blocks.some(b => overlaps(n, b))) err.push(`admin_cidrs: ${shown} is inside the installation itself: administrators arrive from outside it`);
  }
  return err;
}

/** The size of the modulus of an ssh-rsa blob (type, e, n), or undefined when it is not one. */
function rsaBits(raw: Buffer): number | undefined {
  const fields: Buffer[] = [];
  let i = 0;
  while (i < raw.length && fields.length < 4) {
    if (raw.length - i < 4) return undefined;
    const n = raw.readUInt32BE(i);
    if (n > raw.length - i - 4) return undefined;
    fields.push(raw.subarray(i + 4, i + 4 + n));
    i += 4 + n;
  }
  if (fields.length !== 3 || i !== raw.length) return undefined;
  const mod = fields[2];
  let k = 0;
  while (k < mod.length && mod[k] === 0) k++;
  return k === mod.length ? 0 : (mod.length - k - 1) * 8 + mod[k].toString(2).length;
}

/** Why a public key line is not acceptable, or "". Never quotes the key. */
export function keyError(key: unknown): string {
  if (typeof key !== 'string' || /[\r\n]/.test(key)) return 'the key must be one line of text';
  const [typ, blob, ...rest] = key.split(' ');
  if (blob === undefined || !KEY_TYPES.includes(typ)) return `the key must start with its type, one of ${KEY_TYPES.join(', ')} (no options before it)`;
  const notOpenSsh = 'the key is not a public key in OpenSSH format';
  if (!B64_RE.test(blob) || blob.length % 4 !== 0) return notOpenSsh;
  const raw = Buffer.from(blob, 'base64');
  if (raw.length < 4) return notOpenSsh;
  const inner = raw.subarray(4, 4 + raw.readUInt32BE(0));
  if (inner.some(b => b > 127)) return notOpenSsh;
  if (inner.toString('ascii') !== typ) return 'the key is not of the type it declares';
  if (typ === 'ssh-rsa') {
    const bits = rsaBits(raw);
    if (bits === undefined) return notOpenSsh;
    if (bits < RSA_MIN_BITS) return `an RSA key needs ${RSA_MIN_BITS} bits or more (this one has ${bits}); better, an ed25519 key`;
  }
  const comment = rest.join(' ');
  if (comment.length > MAX_COMMENT || !COMMENT_RE.test(comment)) return `the comment of the key: at most ${MAX_COMMENT} printable characters, without quotes or backslashes`;
  return '';
}

/** What is wrong in the operators of a jump server: [{ name, ssh_key }]. */
export function operatorErrors(operators: unknown): string[] {
  if (operators === undefined) return ['operators is missing'];
  if (!Array.isArray(operators)) return ['operators must be a list of {name, ssh_key}'];
  if (!operators.length) return ['operators: at least one operator (nobody could log in)'];
  if (operators.length > JUMP_MAX_OPERATORS) return [`operators: at most ${JUMP_MAX_OPERATORS}`];
  const err: string[] = [];
  const seen = new Set<string>();
  operators.forEach((o, i) => {
    if (!o || typeof o !== 'object' || !('name' in o) || !('ssh_key' in o)) {
      err.push(`operators: entry ${i + 1} needs name and ssh_key`);
      return;
    }
    const { name, ssh_key: key } = o as { name: unknown; ssh_key: unknown };
    if (typeof name !== 'string' || !NAME_RE.test(name)) {
      err.push(`operators: entry ${i + 1}: the name must be a Linux user name (lower case letters, digits, _ and -, at most 32, starting with a letter or _)`);
      return;
    }
    if (RESERVED_OPERATORS.includes(name)) err.push(`operators: ${name} is a reserved name`);
    else if (seen.has(name)) err.push(`operators: ${name} is listed twice`);
    seen.add(name);
    const e = keyError(key);
    if (e) err.push(`operators: ${name}: ${e}`);
  });
  return err;
}

/** What is wrong in the two lists of a jump server (the host checks the same before it creates or changes anything). */
export const jumpListErrors = (view: ZoneView, cidrs: unknown, operators: unknown): string[] => [...cidrErrors(view, cidrs), ...operatorErrors(operators)];

/**
 * The two lists of a jump server from the fields of a request: adminAction hands every field as text, so the
 * console sends each list as JSON. A field left out stays out; text that is not JSON is refused here.
 */
export function jumpListsOf(b: Record<string, string | undefined>): Pick<ServerRequest, 'admin_cidrs' | 'operators'> | string {
  const out: Pick<ServerRequest, 'admin_cidrs' | 'operators'> = {};
  for (const key of ['admin_cidrs', 'operators'] as const) {
    const text = b[key];
    if (text === undefined || text === '') continue;
    try {
      out[key] = JSON.parse(text);
    } catch {
      return `${key} must be a JSON list.`;
    }
  }
  return out;
}

const gib = (mb?: number) => (typeof mb === 'number' ? `${Math.round((mb / 1024) * 10) / 10} GiB` : '—');

/** Memory asked and free, for "it does not fit": the free one is rounded down, and both go in MB when they would read the same. */
function memoryShort(needMb: number, freeMb: number): { need: string; free: string } {
  const need = gib(needMb);
  const free = `${Math.floor((freeMb / 1024) * 10) / 10} GiB`;
  return need === free ? { need: `${needMb} MB`, free: `${freeMb} MB` } : { need, free };
}

/** Why the host cannot have a network sensor now, or undefined: the function is off, or it cannot copy the traffic. */
function refuseSpan(policy: ServerPolicy): string | undefined {
  if (!policy.enabled) return 'The network sensor is off on this host: [servers.ids] enabled of network.toml.';
  if (!policy.spanReady) return `The host cannot copy the traffic to a sensor yet: ${policy.spanWhy || 'it gives no reason'}`;
  return undefined;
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
  if (kind === 'ids') {
    const no = refuseSpan(policy);
    if (no) return no;
  }
  if (live?.vmCa === false) return `${id} has no VM certificate authority on the host yet: run \`sudo ./configuration.py vm-pki ${req.zone} ${req.program}\` there first (it asks for the root passphrase).`;
  if (!policy.registered) return `The image ${policy.image} is not registered in OpenNebula yet.`;
  if (!policy.cpu.includes(req.cpu)) return `vCPU is one of ${policy.cpu.join(', ')}.`;
  if (!policy.memoryMb.includes(req.memory_mb)) return `Memory (MB) is one of ${policy.memoryMb.join(', ')}.`;
  if (!policy.dataGb.includes(req.data_gb)) return `The ${kind === 'ids' ? 'system' : 'data'} disk (GB) is one of ${policy.dataGb.join(', ')}.`;
  if (kind === 'backup') {
    const offered = policy.vault ?? [];
    if (req.vault === undefined || !offered.includes(req.vault)) return offered.length ? `The protected copies (vault) go to one of ${offered.join(', ')}.` : 'This host offers no place for the protected copies of a backup server.';
  } else if (req.vault !== undefined) return 'Only the backup server has protected copies (vault).';
  if (kind === 'jump') {
    const errors = jumpListErrors(view, req.admin_cidrs, req.operators);
    if (errors.length) return `The lists of the jump server: ${errors.join('; ')}.`;
  } else if (req.admin_cidrs !== undefined || req.operators !== undefined) return 'Only the jump server has administrator networks and operators.';
  const server = live?.servers?.[kind];
  if (server) return `${id} already has its ${kind} server (${server.name}): one of each per programme.`;
  if (files.some(f => f.zone === req.zone && f.program === req.program && f.kind === kind && !f.delete)) return `The ${kind} server of ${id} is already asked in git.`;
  if (hasPull(pulls, serverSlug(req.zone, req.program, kind))) return `There is already a pull request for the ${kind} server of ${id}.`;
  // the sensor is an extra of a host that is nearly full: it never takes memory that is not there
  const free = view.capacity?.freeMemoryMb;
  if (kind === 'ids' && typeof free === 'number' && req.memory_mb > free) {
    const short = memoryShort(req.memory_mb, free);
    return `The sensor takes ${short.need} of memory and the host has ${short.free} free.`;
  }
  return undefined;
}

/**
 * Deleting a server: its file with delete = true (the host terminates the VM and keeps its data disk; a
 * network sensor has none: what it holds goes with it). A core server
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
  // (a network sensor has one disk, the one of the system)
  const data = server?.disks.find(d => d.kind === (k === 'ids' ? 'system' : 'data'))?.gb;
  const base: ServerFile = file ?? {
    zone, program, kind: k,
    ...(typeof server?.cpu === 'number' ? { cpu: server.cpu } : {}),
    ...(typeof server?.memoryMb === 'number' ? { memory_mb: server.memoryMb } : {}),
    ...(typeof data === 'number' ? { data_gb: data } : {}),
    ...(k === 'backup' ? { vault: server?.disks.some(d => d.kind === 'vault') ? 'disk' : 'folder' } : {}),
  };
  return { ...base, delete: true, requested_by: user, requested_at: new Date().toISOString() };
}

/** The title of the pull request that asks a server, and of the one that deletes it. */
export const serverMessage = (f: ServerFile) => `console: new ${f.kind} server of ${f.zone}/${f.program} (${serverVmName(f.zone, f.program, f.kind)}, ${f.cpu} vCPU, ${f.memory_mb} MB, ${f.data_gb} GB ${f.kind === 'ids' ? 'system disk' : 'data'})`;
export const serverDeleteMessage = (f: Pick<ServerFile, 'zone' | 'program' | 'kind'>) => `console: delete the ${f.kind} server of ${f.zone}/${f.program} (${serverVmName(f.zone, f.program, f.kind)}; ${f.kind === 'ids' ? 'its history is lost' : 'its data disk is kept'})`;

/** What the pull request of a new server says after its fields: what the host creates once it is merged. */
export function serverPullText(view: ZoneView, f: ServerFile): string {
  const vm = serverVmName(f.zone, f.program, f.kind);
  const at = serverAddresses(view, f.zone, f.program, f.kind);
  const policy = view.servers?.policy[f.kind];
  const names = (policy?.aliases ?? []).map(a => `\`${a}.${f.zone}.${f.program}${view.domain ? `.${view.domain}` : ''}\``);
  const nics = serverNics(f.kind);
  const addressOf = (role: ServerNic) => (role === 'span' ? 'no address: it only listens to the copy' : at[role] ?? `host address .${policy?.address ?? '?'}`);
  const disks = f.kind === 'ids'
    ? `One disk, the one of the system, of ${f.data_gb} GB: there is no data disk, so the history of the sensor goes with the VM.`
    : `Persistent data disk \`${vm}-data\` of ${f.data_gb} GB: created once, and reused as it is when it already exists.${f.vault === 'disk' ? ` A second persistent disk \`${vm}-vault\` of the same size, on another datastore, holds the protected copies.` : ''}${f.vault === 'folder' ? ' The protected copies go to a folder of the data disk.' : ''}`;
  const lines = [
    `Once merged, the host creates the VM \`${vm}\` within 5 minutes (configuration.py reconcile → server-create ${f.zone} ${f.program} ${f.kind}), from the fixed image \`${policy?.image ?? '?'}\`, with ${f.cpu} vCPU and ${gib(f.memory_mb)} of memory.`,
    '',
    `${nics.length === 2 ? 'Two' : 'Three'} interfaces, ${f.kind === 'ids' ? 'two of them' : 'each'} at a fixed address below the range OpenNebula hands out${f.kind === 'jump' ? ' (eth0 has the default route)' : ''}:`,
    '',
    '| Interface | Network | Address |',
    '|---|---|---|',
    ...nics.map((role, i) => `| eth${i} | ${role} | ${addressOf(role)} |`),
    '',
    disks,
  ];
  if (f.kind === 'jump') {
    const cidrs = f.admin_cidrs ?? [];
    lines.push('', `Port 22 only from the administrator networks: ${cidrs.map(c => `\`${c}\``).join(', ') || '—'} (its own security group and the forwarding rules of the host).`);
    lines.push('', `Operators, one public key each: ${(f.operators ?? []).map(o => `\`${o.name}\``).join(', ') || '—'}.`);
  }
  if (names.length) lines.push('', `DNS names: ${names.join(', ')}.`);
  const steps: Record<ServerKind, string> = {
    core: 'Steps by hand after the merge, on the host: sign the intermediate CA request of the server with the platform root; initialise and unseal OpenBao with the key shares.',
    backup: 'Step by hand after the merge: hand each client key of the store to the secret store.',
    jump: `No step by hand: the operators log in with \`ssh <name>@${at.public ?? 'its public address'}\` from an administrator network. A later change of the two lists in this file is applied to the running server (server-update); its size is never changed in place.`,
    ids: 'No step by hand: the host copies the traffic of the public network of the programme to the sensor, and gives it the address of Wazuh. It does not block, and if it stops the applications do not notice. Its alerts are read in Wazuh.',
  };
  lines.push('', steps[f.kind]);
  return `${lines.join('\n')}\n`;
}

/** What the pull request that deletes a server says after its fields. */
export function serverDeletePullText(f: Pick<ServerFile, 'zone' | 'program' | 'kind'>): string {
  const vm = serverVmName(f.zone, f.program, f.kind);
  if (f.kind === 'ids') return `Once merged, the host terminates the VM \`${vm}\` within 5 minutes (configuration.py reconcile → server-destroy ${f.zone} ${f.program} ${f.kind}) and removes the copy of the traffic. There is no data disk: the history of the sensor is lost. The alerts Wazuh already has stay there.\n`;
  return `Once merged, the host terminates the VM \`${vm}\` within 5 minutes (configuration.py reconcile → server-destroy ${f.zone} ${f.program} ${f.kind}). Its data disk \`${vm}-data\` is KEPT: creating the server again finds it and attaches it. Removing the disk is a separate command on the host (\`sudo ./configuration.py server-destroy ${f.zone} ${f.program} ${f.kind} --purge-data\`), never done from the console.\n`;
}
