/**
 * The zone layer of the console, read-only: what the OpenNebula host publishes every 5 minutes as topology.json in
 * the ConfigMap refresquito-topology of the Backstage namespace (opennebula configuration/topology.py, timer
 * one-topology-publish). Summarised here: the host, each zone with its router and transit, each programme with its
 * networks, security groups (and where they differ from network.toml), VMs and OneKE cluster.
 *
 * The networks of a programme are the list the host publishes (programs[].networks: name, role, cidr, vlan, exists):
 * two (public, private) from a host before the five networks of a programme, five (public, common, private, admin,
 * backup) after. Nothing is added here: the console derives the ones not published yet from the zone block and vlan_base.
 */
import { type ServerArchive, serverArchive, withoutTexts } from './mailboxArchive';
import { type MailboxView, mailboxViews } from './mailboxView';

type Raw = Record<string, any>;

export type ZoneVm = {
  id: string;
  name: string;
  state: string;
  role: string;
  host?: string;
  vcpu?: string;
  memoryGb?: number;
  ips: string[];
  /** detail page of the console */
  owner?: string;
  group?: string;
  cpuReserved?: string;
  started?: string;
  labels?: string;
  console?: boolean;
  requestedBy?: string;
  /** an interconnection component (VM tags REFRESQUITO_COMPONENT, REFRESQUITO_TRAFFIC): apisix, sftpgo, kafka; u2m | m2m */
  component?: string;
  traffic?: string;
  nics?: Array<{ network: string; ip: string; mac?: string; securityGroups?: string }>;
  disks?: Array<{ image: string; sizeMb: number; datastore?: string; target?: string }>;
  cpuPct?: number;
  memoryUsedGb?: number;
  netRxMb?: number;
  netTxMb?: number;
  history?: Array<{ host: string; start?: string; end?: string; action?: string }>;
};
export type ZoneNetwork = { name: string; role?: string; cidr: string; vlan?: number | string; exists: boolean; state?: string; leases: number; drift: string[] };
export type ZoneSecurityGroup = { name: string; role?: string; exists: boolean; source?: string; rules: string[]; extra: string[]; missing: string[] };
/** A cluster server of a programme (design 2026-12-01): the core server, the backup server, the jump server or the network sensor (ids), a VM outside Kubernetes. */
export type ServerKind = 'core' | 'backup' | 'jump' | 'ids';
/** What a server may be ([servers.<kind>] of network.toml) and whether its image is registered in OpenNebula. */
export type ServerPolicy = { image: string; registered: boolean; cpu: number[]; memoryMb: number[]; dataGb: number[]; /** host octet on its networks (common, backup and admin; public and admin for jump; common and admin for ids) */ address?: number; aliases: string[]; /** backup: where the protected copies may go now */ vault?: string[]; /** ids: the host has the function on; it can copy the traffic now, or why not */ enabled?: boolean; spanReady?: boolean; spanWhy?: string };
/** kind: data | vault, or system for a network sensor, whose only disk it is; server: on a kept disk, the kind of server it belonged to */
export type ServerDisk = { name: string; gb: number; kind: string; server?: string };
/** What the host sees of a service of the server without credentials. ok null: not known. */
export type ServerCheck = { id: string; label: string; ok: boolean | null; detail?: string };
/** The report of a core server about its Keycloak (opennebula gateway_server.py keycloak_numbers): every cluster may read it. */
export type KeycloakNumbers = {
  result: string; /** groups only: never a user name; empty for who only reads */ detail: string; at?: string;
  /** it has its account in the realm */ applies: boolean; /** the people come from git */ takenOver: boolean; heldUntil?: string;
  locked?: number; failedSignIns?: number; /** managed from git */ groups?: number; waiting?: number; differences?: number;
};
/** A certificate that the CA of a core server signed. blocks: a shorter maximum waits for it. */
export type CaCertificate = { name: string; /** how many names more it has */ others?: number; /** the provisioner that asked for it */ by: string; from?: string; to: string; blocks?: boolean };
/** The report of a core server about its CA. What is missing is not known. digest: of the ca.json it is about, or "none". */
export type CaState = {
  digest: string; result: string; /** empty for who only reads */ detail: string; at?: string; /** missing: it does not sign for the cluster yet */ settings?: { defaultDays: number; maxDays: number; /** missing: only its own cluster and the platform get them */ extraNames?: string[] };
  /** why the host does not publish the file that git has */ hostProblems?: string[]; /** not renewed, in the last 30 days */ ended?: number;
  /** when its list of certificates began */ since?: string; total?: number; /** less than a third of their life is left */ ending?: number; intermediateEnd?: string; waitsUntil?: string;
  /** only for the portal of that cluster and the one of the platform; 200 at most, the first to end first */ certificates?: CaCertificate[];
};
/** How the OpenBao of a core server is; unknown: why the rest is not there. */
export type BaoState = {
  state: 'uninitialized' | 'sealed' | 'open' | 'silent'; at?: string; since?: string; lastCopy?: string; certEnd?: string; bootstrapEnd?: string;
  /** names of policies: not as the image writes them, and made by somebody else */ policies?: { differ: string[]; other: string[] }; unknown?: string;
};
export type ClusterServer = {
  name: string; kind: string; id?: string; state: string; image?: string; cpu?: number; memoryMb?: number; disks: ServerDisk[];
  addresses: { public?: string; common?: string; backup?: string; admin?: string }; aliases: string[]; checks: ServerCheck[];
  /** jump: the administrator networks that reach its port 22, its operators by name, the fingerprint of its key towards the cluster */
  adminCidrs?: string[]; operators?: string[]; keyFingerprint?: string;
  /** the operators with the fingerprint of the key the VM carries; missing from an older host */
  operatorKeys?: Array<{ name: string; fingerprint: string }>;
  /** backup: what the server says it applied and has; missing until it reports (its image is older, or it has just started) */
  config?: ServerConfigState;
  /** core: what the server says of its Keycloak, in numbers and without names; missing until it reports */
  keycloak?: KeycloakNumbers;
  /** core: its CA and its OpenBao; missing from an image older than 0.1.9 */
  ca?: CaState;
  openbao?: BaoState;
  /** backup: how the archive of the SFTP mailbox of its programme is; missing while the server has not reported it */
  archive?: ServerArchive;
};
export type BucketState = {
  name: string; lock: string; vault: boolean; identity: boolean; objects?: number; bytes?: number; lastWrite?: string; lastGeneration?: string;
  /** made from git; key: missing | delivered | stopped | stopped-there (by hand, on the server) */
  managed: boolean; key?: string;
};
export type PendingItem = { what: string; name?: string; why?: string; daily?: number; weekly?: number; at?: string };
/** The report of a server that takes its configuration from git (gateway_server.py of opennebula). digest: of the file it is about, or "none". */
export type ServerConfigState = {
  digest: string; result: string; detail: string; at?: string; countedAt?: string; pending: PendingItem[]; copies?: { daily: number; weekly: number };
  buckets: BucketState[]; disks: Array<{ mount: string; pct: number }>; alerts: string[]; lastVerify?: { at: string; ok: boolean };
  /** its store works */
  running?: boolean;
  /** the sections it could not make, with the reason: their figures are not known */
  missing?: { backup?: string; archive?: string };
};
/** The portal of a cluster, installed by the host from its list in git (configuration/portal.py of opennebula). */
export type PortalState = 'none' | 'waiting' | 'installing' | 'installed' | 'failed';
export type PortalInfo = {
  state: PortalState;
  /** what the host needs before it installs; [] until it has looked */
  prerequisites: Array<{ id: string; ok: boolean; detail: string }>;
  /** the services the portal has, [] while it has none */
  apps: string[];
  url: string; phase: string; started: string; finished: string; detail: string; log: string;
  /** the programme has a backup server */
  backupServer: boolean;
};
export type ZoneProgram = {
  name: string;
  id: string;
  status: string;
  ok: boolean | null;
  /** programme | common | landing | integration (missing in an older topology.json: read as its name says) */
  kind?: string;
  fqdn?: string;
  cluster?: { name: string; state: string; vip?: string; roles: Record<string, number>; fqdn?: string };
  networks: ZoneNetwork[];
  securityGroups: ZoneSecurityGroup[];
  vms: ZoneVm[];
  /** false: the programme has no VM certificate authority on the host yet (vm-pki); missing from an older host */
  vmCa?: boolean;
  /** its cluster servers; missing from a host older than the cluster servers, or on a segregation that is not a programme */
  servers?: { core?: ClusterServer; backup?: ClusterServer; jump?: ClusterServer; ids?: ClusterServer };
  /** data disks kept after a server was deleted */
  keptDisks?: ServerDisk[];
  /** missing when the host does not install the portal of this programme, or is older than that function */
  portal?: PortalInfo;
};
export type Zone = {
  name: string;
  label?: string;
  status: string;
  block?: string;
  router?: { name: string; exists: boolean; vms: ZoneVm[] };
  transit?: ZoneNetwork & { hostIp?: string; routerIp?: string };
  programs: ZoneProgram[];
};
export type DriftItem = { zone: string; program?: string; kind: 'network' | 'security group' | 'router' | 'cluster'; name: string; detail: string };
/** What vms-apply did with each VM requested from the console (configuration/vms.py of opennebula). */
export type ConsoleVmStatus = { zone: string; program: string; name: string; size?: string; image?: string; component?: string; traffic?: string; wanted?: string; state: string; detail?: string; id?: string; requested_by?: string };
/** Every zone of the catalog (reserved ones too) with its programmes: where a new segregation can go. */
export type CatalogZone = { name: string; label?: string; status: string; enabled: boolean; block?: string; /** base of the VLANs of the zone: the VLAN of a network is this + its third octet */ vlanBase?: number; maxProgramN?: number; programs: Array<{ name: string; n?: number; kind?: string; declared: boolean; ok: boolean | null; cluster?: string; test?: boolean }> };
/** A programme of the catalogue (programmes.toml of the host): what a classification zone can hold. Reference data: nothing is created from it. */
export type Programme = { zone: string; name: string; title: string; description: string; industry: string; customer: string; customerDetail?: string; nations: string[]; managingBody?: string; primeContractor?: string; spain: boolean; confidence: 'high' | 'verify' };
export type ProgrammeCatalogue = { industries: string[]; programmes: Programme[] };
/** A OneKE profile of [kubernetes.profiles]: the marketplace. */
export type ClusterProfile = {
  name: string;
  default: boolean;
  description: string;
  counts: Record<'vnf' | 'master' | 'worker' | 'storage', number>;
  memoryMb: number;
  roles: Record<'vnf' | 'master' | 'worker' | 'storage', { vcpu: number; memory_mb: number }>;
  nodeImage?: string;
  cni?: string;
  k8sCis: boolean;
  k8sPsa?: string;
  longhorn: boolean;
};
/** A node image a new cluster may choose ([kubernetes] node_images of network.toml): its OS and the Kubernetes it carries. */
export type NodeImage = { name: string; os?: string; kubernetes?: string; default: boolean };
export type ReconcileStep = { file?: string; zone?: string; program?: string; /** of a server step: core | backup | jump | ids */ kind?: string; action: string; state: string; detail?: string; at?: string };
/** What the host did following main (configuration.py reconcile). */
export type ActionResult = { file: string; kind: string; zone?: string; program?: string; vm?: string; requested_by?: string; state: string; detail?: string; at?: string };
export type ReconcileStatus = { started?: string; finished?: string; error?: string | null; segregation?: { state: string; detail?: string; at?: string } | null; clusters: ReconcileStep[]; /** the cluster servers; missing from an older host */ servers?: ReconcileStep[]; actions?: ActionResult[] };
/** Read-only copy of the Templates and Storage sections of OpenNebula (topology.py inventory_view; secrets already hidden). */
export type Inventory = {
  vmTemplates: Array<{ id: string; name: string; owner?: string; group?: string; registered?: string; vrouter: boolean; cpu?: string; vcpu?: string; memoryMb: number; disks: string[]; networks: string[]; instances: string[]; text: string }>;
  serviceTemplates: Array<{ id: string; name: string; deployment?: string; registered?: string; roles: Array<{ name: string; cardinality?: number; templateId?: string }>; networks: string[]; instances: Array<{ name: string; state?: string }>; text: string }>;
  vmGroups: Array<{ id: string; name: string; roles: Array<{ name: string; policy?: string; vms: string[] }>; text: string }>;
  vnTemplates: Array<{ id: string; name: string; driver?: string; vlan?: string; ranges: string[]; text: string }>;
  images: Array<{ id: string; name: string; type: string; datastore: string; sizeMb: number; persistent: boolean; state: string; registered?: string; vms: string[] }>;
  datastores: Array<{ id: string; name: string; type: string; dsMad?: string; tmMad?: string; state: string; totalMb: number; freeMb: number; usedMb: number; images: number; clusters: string[] }>;
  backupJobs: Array<{ id: string; name: string; vms: string[]; keepLast?: string; mode?: string; datastore?: string; last?: string; schedule: string[]; outdated: number; errors: number }>;
  vmBackups: Array<{ vm: string; id: string; job?: string; count: number; last?: string; persistentDisks: number }>;
};
/** What the VM of a gateway last told the host: the digest it works with, how its last change went, its WAF. */
export type GatewayReport = { vm: string; applied: string; result: string; waf: string; detail: string; address?: string; at?: string };
/** An APISIX gateway as the host has it: the digest of each file in git and as published, and why one was refused. */
export type GatewayState = {
  zone: string; program: string; traffic: string; published?: string; served?: string; withdrawn: boolean;
  parts: Record<string, { git?: string; published?: string; problems: string[] }>;
  vms: GatewayReport[];
};

export type ZoneView = {
  generated?: string;
  /** false: OpenNebula did not answer the host this time, so what is missing may exist */
  opennebula?: boolean;
  /** domain of the names: <vm>.<zone>.<program>.<domain> */
  domain?: string;
  /** what this OpenNebula installation is ([site] role of network.toml): a core site unless it says edge */
  site?: { role: 'core' | 'edge' };
  catalog?: CatalogZone[];
  /** missing when the host is older than the programme catalogue */
  programmeCatalogue?: ProgrammeCatalogue;
  kubernetes?: { profiles: ClusterProfile[]; defaultProfile?: string; template?: string; nodeImages?: NodeImage[] };
  capacity?: { freeMemoryMb?: number; reservedMemoryMb?: number; schedulableMemoryMb?: number };
  reconcile?: ReconcileStatus;
  /** what a cluster server may be; missing when the host is older than the cluster servers */
  servers?: { policy: Partial<Record<ServerKind, ServerPolicy>> };
  consoleVms?: { applied?: string; vms: ConsoleVmStatus[] };
  /** missing when the host is older than the gateways */
  gateways?: GatewayState[];
  inventory?: Inventory;
  /** the SFTP mailboxes; missing from a host that does not have them switched on, or is older */
  mailboxes?: MailboxView[];
  warnings: string[];
  host?: { name: string; cpus?: number; memoryGiB?: number; availableGiB?: number; supernet?: string; interfaces: Array<{ name: string; addresses: string[]; up: boolean }> };
  zones: Zone[];
  drift: DriftItem[];
};

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
const rule = (r: unknown) => (typeof r === 'string' ? r : [r && (r as Raw).direction, (r as Raw)?.protocol, (r as Raw)?.ports, (r as Raw)?.peer].filter(Boolean).join(' '));

function vm(x: Raw): ZoneVm {
  return {
    id: str(x.id),
    name: str(x.name),
    state: str(x.state) || '?',
    role: str(x.role),
    host: x.host || undefined,
    vcpu: x.vcpu ? str(x.vcpu) : undefined,
    memoryGb: typeof x.memory_gb === 'number' ? x.memory_gb : undefined,
    ips: (x.nics ?? []).map((n: Raw) => str(n.ip)).filter(Boolean),
    owner: x.owner || undefined,
    group: x.group || undefined,
    cpuReserved: x.cpu_reserved ? str(x.cpu_reserved) : undefined,
    started: typeof x.started === 'number' ? new Date(x.started * 1000).toISOString() : undefined,
    labels: x.labels || undefined,
    console: x.console === true ? true : undefined,
    requestedBy: x.requested_by || undefined,
    component: x.component ? str(x.component) : undefined,
    traffic: x.traffic ? str(x.traffic) : undefined,
    nics: Array.isArray(x.nics) ? x.nics.map((n: Raw) => ({ network: str(n.network), ip: str(n.ip), mac: n.mac || undefined, securityGroups: n.security_groups || undefined })) : undefined,
    disks: Array.isArray(x.disks) ? x.disks.map((d: Raw) => ({ image: str(d.image), sizeMb: Number(d.size_mb ?? 0), datastore: d.datastore || undefined, target: d.target || undefined })) : undefined,
    cpuPct: typeof x.cpu_pct === 'number' ? x.cpu_pct : undefined,
    memoryUsedGb: typeof x.memory_used_gb === 'number' ? x.memory_used_gb : undefined,
    netRxMb: typeof x.net_rx_mb === 'number' ? x.net_rx_mb : undefined,
    netTxMb: typeof x.net_tx_mb === 'number' ? x.net_tx_mb : undefined,
    history: Array.isArray(x.history)
      ? x.history.map((h: Raw) => ({ host: str(h.host), start: h.start ? new Date(h.start * 1000).toISOString() : undefined, end: h.end ? new Date(h.end * 1000).toISOString() : undefined, action: h.action || undefined }))
      : undefined,
  };
}

function network(x: Raw): ZoneNetwork {
  return {
    name: str(x.name),
    role: x.role || undefined,
    cidr: str(x.cidr),
    vlan: x.vlan,
    exists: !!x.exists,
    state: x.state || undefined,
    leases: Array.isArray(x.leases) ? x.leases.length : 0,
    drift: Array.isArray(x.drift) ? x.drift.map(str) : [],
  };
}

const when = (v: unknown) => (typeof v === 'number' && v > 0 ? new Date(v * 1000).toISOString() : undefined);
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str) : []);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []);

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter(Number.isFinite) : []);
const disk = (d: Raw): ServerDisk => ({ name: str(d.name), gb: Number(d.gb ?? 0), kind: str(d.kind) || 'data', ...(d.server ? { server: str(d.server) } : {}) });

/** A cluster server as the host publishes it (servers.view of the host), or undefined when the programme has none. */
const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
function serverConfig(x: Raw): ServerConfigState {
  const { copies, last_verify: verify, missing } = x;
  // JSON of what is not there is null: it is left out
  const some = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
  return {
    digest: str(x.digest), result: str(x.result), detail: str(x.detail), ...some({ at: str(x.at), countedAt: str(x.counted_at) }),
    pending: list(x.pending).map(p => some({ what: str(p.what), name: str(p.name), why: str(p.why), daily: num(p.daily), weekly: num(p.weekly), at: str(p.at) })),
    ...(copies && num(copies.daily) && num(copies.weekly) ? { copies: { daily: copies.daily, weekly: copies.weekly } } : {}),
    buckets: list(x.buckets).map(b => some({ name: str(b.name), lock: str(b.lock), vault: b.vault !== false, identity: b.identity === true, objects: num(b.objects), bytes: num(b.bytes), lastWrite: str(b.last_write), lastGeneration: str(b.last_generation), managed: b.managed === true, key: str(b.key) })),
    disks: list(x.disks).map(d => ({ mount: str(d.mount), pct: Number(d.pct) || 0 })),
    alerts: strs(x.alerts),
    ...(verify && typeof verify === 'object' ? { lastVerify: { at: str(verify.at), ok: verify.ok === true } } : {}),
    ...(typeof x.running === 'boolean' ? { running: x.running } : {}),
    ...(missing && typeof missing === 'object' && (missing.backup || missing.archive) ? { missing: some({ backup: str(missing.backup), archive: str(missing.archive) }) } : {}),
  };
}
function keycloakNumbers(x: Raw): KeycloakNumbers {
  const fields = { at: str(x.at) || undefined, heldUntil: str(x.held_until) || undefined, locked: num(x.locked), failedSignIns: num(x.failed_sign_ins), groups: num(x.groups), waiting: num(x.waiting), differences: num(x.differences) };
  return { result: str(x.result), detail: str(x.detail), applies: x.applies === true, takenOver: x.taken_over === true, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) };
}
const isRaw = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const day = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined);
const known = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
function caState(x: Raw): CaState {
  const s: Raw = isRaw(x.settings) ? x.settings : {};
  const certificate = (c: Raw): CaCertificate | undefined => {
    const [name, to] = isRaw(c) ? [words(c.name), day(c.to)] : [];
    return name && to ? known({ name, others: num(c.others), by: words(c.by) ?? '', from: day(c.from), to, blocks: c.blocks === true ? true : undefined }) : undefined;
  };
  return known({
    digest: str(x.digest), result: str(x.result), detail: str(x.detail), at: day(x.at),
    settings: num(s.default_days) && num(s.max_days) ? { defaultDays: s.default_days, maxDays: s.max_days, ...(Array.isArray(s.extra_names) ? { extraNames: strs(s.extra_names) } : {}) } : undefined,
    hostProblems: strs(x.host_problems).length ? strs(x.host_problems) : undefined, ended: num(x.ended),
    since: day(x.since), total: num(x.total), ending: num(x.ending), intermediateEnd: day(x.intermediate_end), waitsUntil: day(x.waits_until),
    certificates: Array.isArray(x.certificates) ? x.certificates.map(certificate).filter((c): c is CaCertificate => !!c) : undefined,
  });
}
const BAO_STATES = ['uninitialized', 'sealed', 'open', 'silent'] as const;
function baoState(x: Raw): BaoState {
  const p = isRaw(x.policies) ? x.policies : undefined;
  return known({
    state: BAO_STATES.find(s => s === x.state) ?? 'silent', at: day(x.at), since: day(x.since), lastCopy: day(x.last_copy), certEnd: day(x.cert_end), bootstrapEnd: day(x.bootstrap_end),
    policies: p ? { differ: strs(p.differ), other: strs(p.other) } : undefined, unknown: words(x.unknown),
  });
}
/** What the server says of itself: each kind in its own shape. */
function reported(x: Raw): Pick<ClusterServer, 'config' | 'keycloak' | 'ca' | 'openbao'> {
  const config = isRaw(x.config) ? x.config : undefined;
  if (x.kind !== 'core') return config ? { config: serverConfig(config) } : {};
  return { ...(config ? { keycloak: keycloakNumbers(config) } : {}), ...(isRaw(x.ca) ? { ca: caState(x.ca) } : {}), ...(isRaw(x.openbao) ? { openbao: baoState(x.openbao) } : {}) };
}
function server(x: Raw | null | undefined): ClusterServer | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const a = x.addresses && typeof x.addresses === 'object' ? x.addresses : {};
  return {
    name: str(x.name),
    kind: str(x.kind),
    id: x.id !== undefined && x.id !== null && x.id !== '' ? str(x.id) : undefined,
    state: str(x.state) || '?',
    image: x.image ? str(x.image) : undefined,
    cpu: typeof x.cpu === 'number' ? x.cpu : undefined,
    memoryMb: typeof x.memory_mb === 'number' ? x.memory_mb : undefined,
    disks: list(x.disks).map(disk),
    // the host names the public network "pub" (a jump server); an older one has no public address at all
    addresses: { ...(a.public || a.pub ? { public: str(a.public || a.pub) } : {}), common: a.common ? str(a.common) : undefined, backup: a.backup ? str(a.backup) : undefined, admin: a.admin ? str(a.admin) : undefined },
    aliases: strs(x.aliases),
    checks: list(x.checks).map(c => ({ id: str(c.id), label: str(c.label) || str(c.id), ok: typeof c.ok === 'boolean' ? c.ok : null, detail: c.detail ? str(c.detail) : undefined })),
    ...(Array.isArray(x.admin_cidrs) ? { adminCidrs: strs(x.admin_cidrs) } : {}),
    ...(Array.isArray(x.operators) ? { operators: x.operators.map((o: Raw) => (o && typeof o === 'object' ? str(o.name) : str(o))) } : {}),
    ...(Array.isArray(x.operator_keys) ? { operatorKeys: list(x.operator_keys).map(k => ({ name: str(k.name), fingerprint: str(k.fingerprint) })) } : {}),
    ...(x.key_fingerprint ? { keyFingerprint: str(x.key_fingerprint) } : {}),
    ...reported(x),
  };
}

/** A backup server, with the archive that it reports. */
function backupServer(x: Raw | null | undefined): ClusterServer | undefined {
  const seen = server(x);
  const archive = serverArchive(x?.archive);
  return seen && archive ? { ...seen, archive } : seen;
}

/** The policy of the cluster servers ([servers] of network.toml through the host view), or undefined from an older host. */
function serversPolicy(raw: Raw | undefined | null): ZoneView['servers'] {
  const p = raw?.policy;
  if (!p || typeof p !== 'object') return undefined;
  const policy: Partial<Record<ServerKind, ServerPolicy>> = {};
  for (const kind of ['core', 'backup', 'jump', 'ids'] as const) {
    const x = p[kind];
    if (!x || typeof x !== 'object') continue;
    policy[kind] = {
      image: str(x.image), registered: x.registered === true, cpu: nums(x.cpu), memoryMb: nums(x.memory_mb), dataGb: nums(x.data_gb),
      address: typeof x.address === 'number' ? x.address : undefined, aliases: strs(x.aliases), ...(Array.isArray(x.vault) ? { vault: strs(x.vault) } : {}),
      ...(kind === 'ids' ? { enabled: x.enabled === true, spanReady: x.span_ready === true, spanWhy: str(x.span_why) } : {}),
    };
  }
  return { policy };
}

const PORTAL_STATES: readonly string[] = ['none', 'waiting', 'installing', 'installed', 'failed'];
/** The portal of a programme as the host publishes it (portal.view of the host); undefined without one, or in a state not known here. */
function portalInfo(x: Raw | null | undefined): PortalInfo | undefined {
  if (!x || typeof x !== 'object' || !PORTAL_STATES.includes(x.state)) return undefined;
  return {
    state: x.state as PortalState,
    prerequisites: list(x.prerequisites).map(c => ({ id: str(c.id), ok: c.ok === true, detail: str(c.detail) })),
    apps: strs(x.apps),
    url: str(x.url), phase: str(x.phase), started: str(x.started), finished: str(x.finished), detail: str(x.detail), log: str(x.log),
    backupServer: x.backup_server === true,
  };
}

/** The inventory of topology.json in the shape of the console (undefined when the host did not read OpenNebula). */
export function inventory(raw: Raw | undefined | null): Inventory | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    vmTemplates: list(raw.vm_templates).map(t => ({
      id: str(t.id), name: str(t.name), owner: t.owner || undefined, group: t.group || undefined, registered: when(t.registered), vrouter: !!t.vrouter,
      cpu: t.cpu || undefined, vcpu: t.vcpu || undefined, memoryMb: Number(t.memory_mb ?? 0), disks: strs(t.disks), networks: strs(t.networks), instances: strs(t.instances), text: str(t.text),
    })),
    serviceTemplates: list(raw.service_templates).map(t => ({
      id: str(t.id), name: str(t.name), deployment: t.deployment || undefined, registered: when(t.registered),
      roles: list(t.roles).map(r => ({ name: str(r.name), cardinality: typeof r.cardinality === 'number' ? r.cardinality : undefined, templateId: r.template_id ? str(r.template_id) : undefined })),
      networks: strs(t.networks), instances: list(t.instances).map(i => ({ name: str(i.name), state: i.state ? str(i.state) : undefined })), text: str(t.text),
    })),
    vmGroups: list(raw.vm_groups).map(g => ({ id: str(g.id), name: str(g.name), roles: list(g.roles).map(r => ({ name: str(r.name), policy: r.policy || undefined, vms: strs(r.vms) })), text: str(g.text) })),
    vnTemplates: list(raw.vn_templates).map(n => ({ id: str(n.id), name: str(n.name), driver: n.driver || undefined, vlan: n.vlan || undefined, ranges: strs(n.ranges), text: str(n.text) })),
    images: list(raw.images).map(i => ({
      id: str(i.id), name: str(i.name), type: str(i.type), datastore: str(i.datastore), sizeMb: Number(i.size_mb ?? 0), persistent: !!i.persistent, state: str(i.state), registered: when(i.registered), vms: strs(i.vms),
    })),
    datastores: list(raw.datastores).map(d => ({
      id: str(d.id), name: str(d.name), type: str(d.type), dsMad: d.ds_mad || undefined, tmMad: d.tm_mad || undefined, state: str(d.state),
      totalMb: Number(d.total_mb ?? 0), freeMb: Number(d.free_mb ?? 0), usedMb: Number(d.used_mb ?? 0), images: Number(d.images ?? 0), clusters: strs(d.clusters),
    })),
    backupJobs: list(raw.backup_jobs).map(j => ({
      id: str(j.id), name: str(j.name), vms: strs(j.vms), keepLast: j.keep_last || undefined, mode: j.mode || undefined, datastore: j.datastore || undefined,
      last: when(j.last), schedule: strs(j.schedule), outdated: Number(j.outdated ?? 0), errors: Number(j.errors ?? 0),
    })),
    vmBackups: list(raw.vm_backups).map(b => ({ vm: str(b.vm), id: str(b.id), job: b.job || undefined, count: Number(b.count ?? 0), last: when(b.last), persistentDisks: Number(b.persistent_disks ?? 0) })),
  };
}

const gateway = (g: Raw): GatewayState => ({
  zone: str(g.zone),
  program: str(g.program),
  traffic: str(g.traffic),
  published: g.published ? str(g.published) : undefined,
  ...(g.served ? { served: str(g.served) } : {}),
  withdrawn: g.withdrawn === true,
  parts: Object.fromEntries(Object.entries((g.parts ?? {}) as Record<string, Raw>).map(([name, p]) => [name, { git: p?.git ? str(p.git) : undefined, published: p?.published ? str(p.published) : undefined, problems: Array.isArray(p?.problems) ? p.problems.map(str) : [] }])),
  vms: (Array.isArray(g.vms) ? g.vms : []).map((v: Raw) => ({ vm: str(v.vm), applied: str(v.applied), result: str(v.result), waf: str(v.waf), detail: str(v.detail), address: v.address ? str(v.address) : undefined, at: v.at ? str(v.at) : undefined })),
});

export function summariseZone(raw: Raw): ZoneView {
  const drift: DriftItem[] = [];
  const zones: Zone[] = (raw.zones ?? [])
    .filter((z: Raw) => z.enabled || (z.programs ?? []).length)
    .map((z: Raw) => {
      const zone = str(z.name);
      const router = z.router ? { name: str(z.router.name), exists: !!z.router.exists, vms: (z.router.vms ?? []).map(vm) } : undefined;
      if (router && !router.exists) drift.push({ zone, kind: 'router', name: router.name, detail: 'declared in network.toml, not in OpenNebula' });
      const transit = z.transit ? { ...network(z.transit), hostIp: z.transit.host_ip, routerIp: z.transit.router_ip } : undefined;
      const programs: ZoneProgram[] = (z.programs ?? []).map((p: Raw) => {
        const program = str(p.name);
        const networks = (p.networks ?? []).map(network);
        for (const n of networks) {
          if (!n.exists) drift.push({ zone, program, kind: 'network', name: n.name, detail: 'declared in network.toml, not in OpenNebula' });
          for (const d of n.drift) drift.push({ zone, program, kind: 'network', name: n.name, detail: d });
        }
        const securityGroups: ZoneSecurityGroup[] = (p.security_groups ?? []).map((g: Raw) => {
          const sg = { name: str(g.name), role: g.role || undefined, exists: !!g.exists, source: g.source || undefined, rules: (g.rules ?? []).map(rule), extra: (g.extra ?? []).map(rule), missing: (g.missing ?? []).map(rule) };
          if (!sg.exists) drift.push({ zone, program, kind: 'security group', name: sg.name, detail: 'declared in network.toml, not in OpenNebula' });
          for (const e of sg.extra) drift.push({ zone, program, kind: 'security group', name: sg.name, detail: `rule not in the design: ${e}` });
          for (const m of sg.missing) drift.push({ zone, program, kind: 'security group', name: sg.name, detail: `rule of the design missing: ${m}` });
          return sg;
        });
        const c = p.cluster;
        const cluster = c ? { name: str(c.name), state: str(c.state), vip: c.vip || undefined, roles: c.roles ?? {}, fqdn: c.fqdn || undefined } : undefined;
        if (cluster && /not read|failed|error/i.test(cluster.state)) drift.push({ zone, program, kind: 'cluster', name: cluster.name, detail: `OneFlow says: ${cluster.state}` });
        const portal = portalInfo(p.portal);
        return { name: program, id: str(p.id), status: str(p.status), ok: typeof p.ok === 'boolean' ? p.ok : null, kind: p.kind ? str(p.kind) : undefined, fqdn: p.fqdn || undefined, cluster, networks, securityGroups, vms: (p.vms ?? []).map(vm),
          // the cluster servers (only what a newer host publishes: nothing is added for an older one)
          ...(typeof p.vm_ca === 'boolean' ? { vmCa: p.vm_ca } : {}),
          ...(p.servers && typeof p.servers === 'object' ? { servers: { core: server(p.servers.core), backup: backupServer(p.servers.backup), jump: server(p.servers.jump), ids: server(p.servers.ids) } } : {}),
          ...(Array.isArray(p.kept_disks) ? { keptDisks: p.kept_disks.map(disk) } : {}),
          ...(portal ? { portal } : {}),
        };
      });
      return { name: zone, label: z.label || undefined, status: str(z.status), block: z.block || undefined, router, transit, programs };
    });
  const h = raw.host;
  const cv = raw.console_vms;
  const catalog: CatalogZone[] = (raw.zones ?? []).map((z: Raw) => ({
    name: str(z.name),
    label: z.label || undefined,
    status: str(z.status),
    enabled: !!z.enabled,
    block: z.block || undefined,
    vlanBase: typeof z.vlan_base === 'number' ? z.vlan_base : undefined,
    maxProgramN: typeof z.max_program_n === 'number' ? z.max_program_n : undefined,
    programs: (z.programs ?? []).map((p: Raw) => ({ name: str(p.name), n: typeof p.n === 'number' ? p.n : undefined, kind: p.kind ? str(p.kind) : undefined, declared: p.declared !== false, ok: typeof p.ok === 'boolean' ? p.ok : null, cluster: p.cluster?.name || undefined, ...(p.test === true ? { test: true } : {}) })),
  }));
  const pc = raw.programme_catalogue;
  const programmeCatalogue: ProgrammeCatalogue | undefined =
    pc && Array.isArray(pc.programmes)
      ? {
          industries: strs(pc.industries),
          programmes: pc.programmes
            .filter((p: Raw) => p?.zone && p?.name)
            .map((p: Raw) => ({
              zone: str(p.zone), name: str(p.name), title: str(p.title) || str(p.name), description: str(p.description), industry: str(p.industry), customer: str(p.customer),
              customerDetail: p.customer_detail ? str(p.customer_detail) : undefined, nations: strs(p.nations), managingBody: p.managing_body ? str(p.managing_body) : undefined,
              primeContractor: p.prime_contractor ? str(p.prime_contractor) : undefined, spain: p.spain === true, confidence: p.confidence === 'verify' ? 'verify' : 'high',
            })),
        }
      : undefined;
  const k = raw.kubernetes;
  const rc = raw.reconcile;
  return {
    generated: raw.generated ? str(raw.generated) : undefined,
    ...(raw.opennebula === false ? { opennebula: false } : {}),
    domain: raw.domain ? str(raw.domain) : undefined,
    site: raw.site && typeof raw.site === 'object' ? { role: raw.site.role === 'edge' ? 'edge' : 'core' } : undefined,
    catalog,
    programmeCatalogue,
    kubernetes: k && Array.isArray(k.profiles)
      ? {
          defaultProfile: k.default_profile || undefined,
          template: k.template || undefined,
          nodeImages: Array.isArray(k.node_images)
            ? k.node_images.filter((i: Raw) => i?.name).map((i: Raw) => ({ name: str(i.name), os: i.os ? str(i.os) : undefined, kubernetes: i.kubernetes ? str(i.kubernetes) : undefined, default: !!i.default }))
            : undefined,
          profiles: k.profiles.map((p: Raw) => ({
            name: str(p.name),
            default: !!p.default,
            description: str(p.description),
            counts: p.counts ?? {},
            memoryMb: Number(p.memory_mb ?? 0),
            roles: p.roles ?? {},
            nodeImage: p.node_image || undefined,
            cni: p.cni || undefined,
            k8sCis: !!p.k8s_cis,
            k8sPsa: p.k8s_psa || undefined,
            longhorn: !!p.longhorn,
          })),
        }
      : undefined,
    capacity: raw.capacity ? { freeMemoryMb: raw.capacity.schedulable_memory_mb ?? raw.capacity.free_memory_mb ?? undefined, reservedMemoryMb: raw.capacity.reserved_memory_mb ?? undefined, schedulableMemoryMb: raw.capacity.schedulable_memory_mb ?? undefined } : undefined,
    reconcile: rc ? { started: rc.started, finished: rc.finished, error: rc.error ?? null, segregation: rc.segregation ?? null, clusters: Array.isArray(rc.clusters) ? rc.clusters : [], ...(Array.isArray(rc.servers) ? { servers: rc.servers } : {}), actions: Array.isArray(rc.actions) ? rc.actions : [] } : undefined,
    servers: serversPolicy(raw.servers),
    consoleVms: cv && Array.isArray(cv.vms) ? { applied: cv.applied ? str(cv.applied) : undefined, vms: cv.vms as ConsoleVmStatus[] } : undefined,
    ...(Array.isArray(raw.gateways) ? { gateways: raw.gateways.filter((g: Raw) => g?.zone && g?.program && g?.traffic).map(gateway) } : {}),
    inventory: inventory(raw.inventory),
    ...(Array.isArray(raw.mailboxes) ? { mailboxes: mailboxViews(raw.mailboxes) } : {}),
    warnings: (raw.warnings ?? []).map(str),
    host: h
      ? {
          name: str(h.name),
          cpus: h.cpus,
          memoryGiB: h.memory_gib,
          availableGiB: h.available_gib,
          supernet: h.supernet,
          interfaces: (h.interfaces ?? []).map((i: Raw) => ({ name: str(i.name), addresses: (i.addresses ?? []).map(str), up: !!i.up })),
        }
      : undefined,
    zones,
    drift,
  };
}

/** Which alert it is, without its text. */
const alertCode = (text: string) => /^ALERT [a-z][a-z-]{0,39}(?= |$)/.exec(text)?.[0] ?? 'ALERT';

/**
 * The view for who only reads: the same, without the texts of a backup server (withoutTexts). The alerts of its report also
 * have the ones of the archives. The view itself is not changed: it is shared.
 */
export const zoneForReaders = (view: ZoneView): ZoneView => ({
  ...view,
  zones: view.zones.map(z => ({ ...z, programs: z.programs.map(p => {
    const { backup, core } = p.servers ?? {};
    const says = !!(core?.keycloak || core?.ca);
    const quiet = says ? { core: { ...core!, ...(core!.keycloak ? { keycloak: { ...core!.keycloak, detail: '' } } : {}), ...(core!.ca ? { ca: { ...core!.ca, detail: '' } } : {}) } } : {};
    if (!backup?.archive && !backup?.config) return says ? { ...p, servers: { ...p.servers, ...quiet } } : p;
    const { archive, config } = backup;
    return { ...p, servers: { ...p.servers, ...quiet, backup: {
      ...backup,
      ...(archive ? { archive: withoutTexts(archive) } : {}),
      ...(config ? { config: { ...config, detail: '', alerts: config.alerts.map(alertCode) } } : {}),
    } } };
  }) })),
});
