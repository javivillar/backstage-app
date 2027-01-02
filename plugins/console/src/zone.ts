import type { ServerArchive } from './mailboxEvidence';
import type { MailboxView } from './mailbox';
import { useClusterGet } from './namespace';

/** GET /api/cluster/zone (clusterZone.ts): the zone as the OpenNebula host publishes it, read-only. */
export type ZoneVm = {
  id: string;
  name: string;
  state: string;
  role: string;
  host?: string;
  vcpu?: string;
  memoryGb?: number;
  ips: string[];
  owner?: string;
  group?: string;
  cpuReserved?: string;
  started?: string;
  labels?: string;
  console?: boolean;
  requestedBy?: string;
  /** an interconnection component (apisix, sftpgo, kafka) and, for APISIX, its traffic (u2m, m2m) */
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
/** A cluster server of a programme (design 2026-12-01): its core server, its backup server, its jump server or its network sensor (ids), a VM outside Kubernetes. */
export type ServerKind = 'core' | 'backup' | 'jump' | 'ids';
/** What a server may be ([servers.<kind>] of network.toml) and whether its image is registered in OpenNebula. */
export type ServerPolicy = { image: string; registered: boolean; cpu: number[]; memoryMb: number[]; dataGb: number[]; /** host octet on its networks (common, backup and admin; public and admin for jump; common and admin for ids) */ address?: number; aliases: string[]; /** backup: where the protected copies may go now */ vault?: string[]; /** ids: the host has the function on; it can copy the traffic now, or why not */ enabled?: boolean; spanReady?: boolean; spanWhy?: string };
/** kind: data | vault, or system for a network sensor, whose only disk it is; server: on a kept disk, the kind of server it belonged to */
export type ServerDisk = { name: string; gb: number; kind: string; server?: string };
/** What the host sees of a service of the server without credentials. ok null: not known. */
export type ServerCheck = { id: string; label: string; ok: boolean | null; detail?: string };
/** The report of a core server about its Keycloak (backend clusterZone.ts). */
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
  /** backup: what the server says it applied and has; missing until it reports */
  config?: ServerConfigState;
  /** core: what the server says of its Keycloak, in numbers; missing until it reports */
  keycloak?: KeycloakNumbers;
  /** core: its CA and its OpenBao; missing from an image older than 0.1.9 */
  ca?: CaState;
  openbao?: BaoState;
  /** backup: what it says of the archive of the SFTP mailbox of its programme; missing from an older image */
  archive?: ServerArchive;
};
/** A bucket as the backup server has it. managed: made from git; key: missing | delivered | stopped. */
export type BucketState = { name: string; lock: string; vault: boolean; identity: boolean; objects?: number; bytes?: number; lastWrite?: string; lastGeneration?: string; managed: boolean; key?: string };
export type CopiesKept = { daily: number; weekly: number };
/** The report of a server (backend clusterZone.ts). digest: the sha256 of the file of git it is about, or "none". */
export type ServerConfigState = {
  digest: string; result: string; detail: string; at?: string; countedAt?: string;
  pending: Array<{ what: string; name?: string; why?: string; daily?: number; weekly?: number; at?: string }>;
  copies?: CopiesKept; buckets: BucketState[]; disks: Array<{ mount: string; pct: number }>; alerts: string[]; lastVerify?: { at: string; ok: boolean };
  /** its store works */
  running?: boolean;
  /** what it could not say, and why */
  missing?: { backup?: string; archive?: string };
};
/** The portal of a cluster, installed by the host from its list of services in git (backend clusterZone.ts). */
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
  /** programme | common | landing | integration; missing in a topology.json from before the interconnection */
  kind?: string;
  fqdn?: string;
  cluster?: { name: string; state: string; vip?: string; roles: Record<string, number>; fqdn?: string };
  networks: ZoneNetwork[];
  securityGroups: ZoneSecurityGroup[];
  vms: ZoneVm[];
  /** false: the programme has no VM certificate authority on the host yet; missing from an older host */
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
export type DriftItem = { zone: string; program?: string; kind: string; name: string; detail: string };
export type ConsoleVmStatus = { zone: string; program: string; name: string; size?: string; image?: string; component?: string; traffic?: string; wanted?: string; state: string; detail?: string; id?: string; requested_by?: string };
export type ZoneView = {
  generated?: string;
  /** false: OpenNebula did not answer the host this time, so what is missing may exist */
  opennebula?: boolean;
  domain?: string;
  /** what this OpenNebula installation is: a core site (landing zones) or an edge site (an integration zone); missing = core */
  site?: { role: 'core' | 'edge' };
  consoleVms?: { applied?: string; vms: ConsoleVmStatus[] };
  inventory?: Inventory;
  /** the SFTP mailboxes; missing from a host that does not have them switched on */
  mailboxes?: MailboxView[];
  warnings: string[];
  host?: { name: string; cpus?: number; memoryGiB?: number; availableGiB?: number; supernet?: string; interfaces: Array<{ name: string; addresses: string[]; up: boolean }> };
  zones: Zone[];
  drift: DriftItem[];
};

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

export const useZone = () => useClusterGet<ZoneView>('/zone', 120_000);

/** All the VMs of a zone, with the programme they belong to (the zone routers as programme "zone"). */
export function zoneVms(z: Zone): Array<ZoneVm & { program: string }> {
  // a VM with leases on several networks (the zone router) is listed by every programme: once, the first time
  const seen = new Set<string>();
  return [...(z.router?.vms ?? []).map(v => ({ ...v, program: 'zone' })), ...z.programs.flatMap(p => p.vms.map(v => ({ ...v, program: p.name })))].filter(v => {
    const key = v.id || v.name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** GET /api/cluster/zone/vms: the VMs requested from the console (files of console-vms-oneke) and their Workspace. */
/** A component of the interconnection (policy.json "components"): its fixed image and what may be chosen. */
export type ComponentPolicy = { image: string; kinds: string[]; traffic?: string[]; cpu: number[]; memory_mb: number[]; disk_gb: number[]; cpu_model?: string; one_per_zone?: boolean };
export type VmLimits = { vms?: number; cpu?: number; memory_mb?: number };
export type VmPolicy = {
  images: Record<string, string>;
  sizes: Record<string, { cpu: number; memory_mb: number; disk_gb: number }>;
  limits: VmLimits;
  /** missing while the chart console-vms-oneke has no interconnection components */
  components?: Record<string, ComponentPolicy>;
  component_limits?: VmLimits;
};
export type VmState = { synced?: boolean; ready?: boolean; message?: string; outputs?: Record<string, unknown> };
/** A VM file: a plain VM (size and image of the policy) or a component (its own cpu, memory and disk). */
export type VmRequest = {
  zone: string;
  program: string;
  name: string;
  size?: string;
  image?: string;
  component?: string;
  traffic?: string;
  cpu?: number;
  memory_mb?: number;
  disk_gb?: number;
  requested_by?: string;
  requested_at?: string;
  state?: VmState;
};
export const useVmRequests = () => useClusterGet<{ policy: VmPolicy; vms: VmRequest[]; pulls?: ConsolePull[]; merged?: ConsolePull[]; allowed: boolean }>('/zone/vms', 30_000);

/** Where a VM is, in words: from its Workspace (Argo CD → Crossplane → Terraform → OpenNebula). */
export function vmStatus(v: VmRequest): { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'off'; detail: string } {
  const s = v.state;
  if (!s) return { label: 'In git', tone: 'info', detail: 'waiting for Argo CD to sync it' };
  if (s.synced === false) return { label: 'Failed', tone: 'bad', detail: s.message ?? 'Crossplane could not apply it' };
  if (s.ready) {
    const ip = s.outputs?.ip ? String(s.outputs.ip) : '';
    return { label: 'Running', tone: 'ok', detail: ip ? `address ${ip}` : '' };
  }
  return { label: 'Creating', tone: 'info', detail: s.message ?? 'Terraform is creating it in OpenNebula' };
}

/** Every zone of the catalog (reserved too) and its programmes: where a new segregation can go. */
export type CatalogZone = { name: string; label?: string; status: string; enabled: boolean; block?: string; /** base of the VLANs of the zone: the VLAN of a network is this + its third octet */ vlanBase?: number; maxProgramN?: number; programs: Array<{ name: string; n?: number; kind?: string; declared: boolean; ok: boolean | null; cluster?: string; test?: boolean }> };
/** A programme of the catalogue of the host (programmes.toml): what a classification zone can hold. Reference data only. */
export type Programme = { zone: string; name: string; title: string; description: string; industry: string; customer: string; customerDetail?: string; nations: string[]; managingBody?: string; primeContractor?: string; spain: boolean; confidence: 'high' | 'verify' };
export type ProgrammeCatalogue = { industries: string[]; programmes: Programme[] };
export type RoleName = 'vnf' | 'master' | 'worker' | 'storage';
/** A OneKE profile of the marketplace ([kubernetes.profiles] of network.toml). */
export type ClusterProfile = {
  name: string;
  default: boolean;
  description: string;
  counts: Record<RoleName, number>;
  memoryMb: number;
  roles: Record<RoleName, { vcpu: number; memory_mb: number }>;
  nodeImage?: string;
  cni?: string;
  k8sCis: boolean;
  k8sPsa?: string;
  longhorn: boolean;
};
/** A node image a new cluster may choose: its OS and the Kubernetes it carries. */
export type NodeImage = { name: string; os?: string; kubernetes?: string; default: boolean };
export type ReconcileStep = { file?: string; zone?: string; program?: string; /** of a server step: core | backup | jump | ids */ kind?: string; action: string; state: string; detail?: string; at?: string; last?: { action?: string; state: string; detail?: string; at?: string } | null };
export type ActionResult = { file: string; kind: string; zone?: string; program?: string; vm?: string; requested_by?: string; state: string; detail?: string; at?: string };
export type ReconcileStatus = { started?: string; finished?: string; error?: string | null; main?: { commit?: string; at?: string }; segregation?: { state: string; detail?: string; at?: string } | null; clusters: ReconcileStep[]; /** the cluster servers; missing from an older host */ servers?: ReconcileStep[]; actions?: ActionResult[] };
/** The parts of GET /zone the Infrastructure pages use (the host publishes them with topology.json). */
export type InfraView = ZoneView & {
  catalog?: CatalogZone[];
  /** missing when the host is older than the programme catalogue: the Marketplace then asks for a typed name */
  programmeCatalogue?: ProgrammeCatalogue;
  kubernetes?: { profiles: ClusterProfile[]; defaultProfile?: string; template?: string; nodeImages?: NodeImage[] };
  capacity?: { freeMemoryMb?: number; reservedMemoryMb?: number; schedulableMemoryMb?: number };
  reconcile?: ReconcileStatus;
  /** what a cluster server may be; missing when the host is older than the cluster servers */
  servers?: { policy: Partial<Record<ServerKind, ServerPolicy>> };
};

/** An open pull request of the console (branch console/...). */
export type ConsolePull = { number: number; title: string; url: string; branch: string; created: string; body?: string; merged?: string };
export type ClusterFile = { zone: string; program: string; profile?: string; masters?: number; workers?: number; storage?: number; delete?: boolean; requested_by?: string; requested_at?: string };
/** A request file of a cluster server (configuration/servers/<zone>-<programme>-<kind>.json of the infra repository). */
export type ServerFile = {
  zone: string; program: string; kind: ServerKind; cpu?: number; memory_mb?: number; data_gb?: number; vault?: string;
  /** jump only: who may reach its port 22, and who logs in */
  admin_cidrs?: string[]; operators?: Array<{ name: string; ssh_key: string; /** of the key, added by the backend; not in the file */ fingerprint?: string }>;
  delete?: boolean; requested_by?: string; requested_at?: string;
  /** the version of the file in git, added by the backend: a change says which one it was made over */
  rev?: string;
};
/** How a server is set up in git (configuration/server-config of the infra repository). rev: the version of the file; digest: the sha256 the server reports. */
export type BucketAsk = { name: string; lock_days?: number; vault?: boolean };
export type ServerConfigFile = { zone: string; program: string; component: string; rev: string; digest: string; readable: boolean; copies?: CopiesKept; buckets?: BucketAsk[]; /** of a ca.json */ defaultDays?: number; maxDays?: number; extraNames?: string[] };
/** GET /api/cluster/infra: open pull requests of segregations, clusters and cluster servers, and the cluster and server files in git. */
export const useInfra = () => useClusterGet<{ allowed: boolean; admins?: string[]; repo: string; pulls: ConsolePull[]; merged?: ConsolePull[]; clusters: ClusterFile[]; /** missing from a backend older than the cluster servers */ servers?: ServerFile[]; /** this portal may write to the repository of the host; missing from an older backend */ writable?: boolean; /** false: the server files could not be read */ serversKnown?: boolean; /** missing when they could not be read, or from an older backend */ serverConfigs?: ServerConfigFile[] }>('/infra', 60_000);
/** A service a portal may have: base ones always, optional ones when chosen; needs: the services it does not work without. */
export type PortalService = { name: string; mode: 'base' | 'optional'; needs: string[] };
/** files: the list of services in git of each cluster, by "<zone>-<programme>"; [] when it cannot be read as a list. */
export type PortalsAnswer = { services: PortalService[]; files: Record<string, string[]>; pulls: ConsolePull[] };
/** GET /api/cluster/infra/portal (clusterPortal.ts): what a portal may have, the list of each cluster and the open pull requests. */
export const usePortals = () => useClusterGet<PortalsAnswer>('/infra/portal', 60_000);
export const SCALE_LIMITS = { workers: 8, storage: 3, masters: 5 };

/** What a pull request of the console asks, from its branch. */
export function pullKind(p: ConsolePull): string {
  const b = p.branch.replace(/^console\//, '');
  // a VM of a landing or integration zone is a component of the interconnection
  const component = /^vm-(new|del)-/.test(b) && ['landing', 'integration'].includes(pullTarget(p).program ?? '');
  if (b.startsWith('vm-new-')) return component ? 'New component' : 'New VM';
  if (b.startsWith('vm-del-')) return component ? 'Delete component' : 'Delete VM';
  if (b.startsWith('seg-')) return 'New segregation';
  if (b.startsWith('segdel-')) return 'Remove segregation';
  if (b.startsWith('server-')) return 'New cluster server';
  if (b.startsWith('serverset-')) return 'Change cluster server';
  if (b.startsWith('serverdel-')) return 'Delete cluster server';
  if (b.startsWith('portal-')) return 'Cluster portal';
  if (b.startsWith('mailbox-')) return 'Change SFTP mailbox';
  if (b.startsWith('cluster-')) return 'New cluster';
  if (b.startsWith('clusterdel-')) return 'Delete cluster';
  return 'Change';
}

/** Where a programme is in what the host did following main: the last reconcile step for its cluster file. */
export function reconcileStep(r: ReconcileStatus | undefined, zone: string, program: string): ReconcileStep | undefined {
  return r?.clusters.find(c => c.zone === zone && c.program === program);
}

/** What a pull request of the console asked: the JSON block the backend writes in its description. */
export function pullTarget(p: ConsolePull): { zone?: string; program?: string; name?: string; kind?: string } {
  const m = p.body?.match(/```json\n([\s\S]*?)\n```/);
  try {
    return m ? (JSON.parse(m[1]) as { zone?: string; program?: string; name?: string; kind?: string }) : {};
  } catch {
    return {};
  }
}

export type Lifecycle = { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'off'; detail: string };

/**
 * Where a request is: waiting for review (open), merged and waiting for the host or Argo CD, applied or failed.
 * The host's last result counts only when it is newer than the merge.
 */
export function lifecycle(p: ConsolePull, r?: ReconcileStatus): Lifecycle {
  if (!p.merged) return { label: 'Waiting for review', tone: 'warn', detail: 'merge the pull request to go on' };
  const merged = Date.parse(p.merged);
  const kind = pullKind(p);
  if (/ (VM|component)$/.test(kind)) return { label: 'Merged', tone: 'info', detail: 'Argo CD and Crossplane do it: see the VM' };
  // the steps of the host are of the cluster itself: they say nothing of its portal, which has its own state
  if (kind === 'Cluster portal') return { label: 'Merged', tone: 'info', detail: 'the host installs it: see Marketplace › Portal' };
  if (kind === 'Change SFTP mailbox') return { label: 'Merged', tone: 'info', detail: 'the host and the mailbox take it: see Interconnection › Administer' };
  const after = (at?: string) => !!at && Date.parse(at) >= merged;
  if (kind === 'New segregation' || kind === 'Remove segregation') {
    const s = r?.segregation;
    if (s && after(s.at)) return s.state === 'applied' ? { label: 'Applied', tone: 'ok', detail: `by the host ${new Date(s.at!).toLocaleString()}` } : { label: 'Failed', tone: 'bad', detail: (s.detail ?? '').split('\n').slice(-2).join(' ') };
    return { label: 'Merged · waiting for the host', tone: 'info', detail: 'the host applies network.toml within 5 minutes' };
  }
  const t = pullTarget(p);
  // a cluster server: the step of its own file (zone, programme and kind) in what the host did with the servers
  const server = / cluster server$/.test(kind);
  const step = server ? r?.servers?.find(c => c.zone === t.zone && c.program === t.program && c.kind === t.kind) : r?.clusters.find(c => c.zone === t.zone && c.program === t.program);
  const settled = !!step && (step.state === 'ok' || step.state === 'deleted' || (server && step.state === 'done'));
  if (step?.last && after(step.last.at)) {
    if (step.last.state === 'failed') return { label: 'Failed', tone: 'bad', detail: (step.last.detail ?? '').split('\n').slice(-2).join(' ') };
    if (settled) return { label: 'Done', tone: 'ok', detail: `${step.last.action ?? ''} by the host` };
    return { label: 'In progress', tone: 'info', detail: server ? `${step.last.action ?? ''} started on the host` : `${step.last.action ?? ''} started; OneFlow is getting there` };
  }
  if (server && step?.state === 'failed' && after(step.at)) return { label: 'Failed', tone: 'bad', detail: (step.detail ?? '').split('\n').slice(-2).join(' ') };
  if (step && settled && after(r?.finished)) return { label: 'Done', tone: 'ok', detail: server ? 'the server is as asked' : 'the cluster is as asked' };
  if (step?.state === 'refused') return { label: 'Refused by the host', tone: 'bad', detail: step.detail ?? '' };
  return { label: 'Merged · waiting for the host', tone: 'info', detail: 'the host acts within 5 minutes' };
}

/** The OpenNebula name of a VM of the console: vm-<zone>-<programme>-<name> (chart console-vms-oneke). */
export const consoleVmName = (v: { zone: string; program: string; name: string }) => `vm-${v.zone}-${v.program}-${v.name}`;
/** The detail page of a VM. */
export const vmHref = (name: string) => `/console/infrastructure/vm/${encodeURIComponent(name)}`;
