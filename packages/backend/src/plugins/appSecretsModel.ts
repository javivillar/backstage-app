/**
 * The secrets of an application, for the tab Secrets of the console (appSecrets.ts): what exists in its namespace,
 * where each secret comes from, which workloads read it and how old it is. The rules, kept pure for the tests.
 *
 * Nothing here ever carries a value: `secretOf` keeps the names of the keys of a Secret and drops its data.
 */

export class SecretError extends Error {}

/** a secret not changed for more than this is called old */
export const OLD_DAYS = 365;
/** how long a value stays on the screen once shown (the page hides it; told to the page with the value) */
export const SHOWN_SECONDS = 30;
/** how long the record of who saw a value is kept */
export const KEEP_DAYS = 730;
/** how far back the tab lists the record */
export const LISTED_DAYS = 90;
export const REASON_MIN = 5;
export const REASON_MAX = 200;
const DAY = 24 * 60 * 60 * 1000;

/** Secrets that are machinery of the cluster, never of the application. */
const HIDDEN_TYPES = new Set(['kubernetes.io/service-account-token', 'helm.sh/release.v1', 'bootstrap.kubernetes.io/token']);

export type Origin = 'generated' | 'store' | 'certificate' | 'chart' | 'hand';
export type SecretState = 'ok' | 'old' | 'unused' | 'unsynced';
export type Audience = 'owners' | 'admins';
export type Use = { workload: string; kind: string; how: 'env' | 'file' | 'pull'; as?: string };

/** A Secret as the model needs it: no values. */
export type RawSecret = { name: string; type: string; keys: string[]; created?: string; changed?: string; labels: Record<string, string>; annotations: Record<string, string> };
/** An ExternalSecret: which Secret it writes and from where. */
export type RawExternal = { name: string; target: string; generator?: string; store?: string; remoteKeys: string[]; refresh?: string; ready?: boolean; message?: string };
/** What a workload reads: a whole secret (key undefined) or one key of it. */
export type RawUse = Use & { secret: string; key?: string };

export type SecretView = {
  name: string;
  type: string;
  /** what it is for, by the name the application charts give it: '' (the secret of the release), 's3', 'pull'... */
  role?: string;
  origin: Origin;
  /** where exactly: the generator, the store and its key, the certificate */
  source?: string;
  /** the ExternalSecret that writes it, and how often */
  external?: string;
  refresh?: string;
  keys: Array<{ name: string; uses: Use[] }>;
  usedBy: Array<{ workload: string; kind: string }>;
  changed?: string;
  days?: number;
  state: SecretState;
  message?: string;
  /** who may see its values: the owners of the application, or only the administrators of the portal */
  shows: Audience;
};

type Meta = { name?: string; creationTimestamp?: string | Date; labels?: Record<string, string>; annotations?: Record<string, string>; managedFields?: Array<{ time?: string | Date; fieldsV1?: Record<string, unknown> }>; ownerReferences?: Array<{ kind?: string }> };
const iso = (v: string | Date | undefined) => (v ? new Date(v).toISOString() : undefined);

/** A Secret of the API without its values; undefined for the machinery of the cluster. */
export function secretOf(raw: unknown): RawSecret | undefined {
  const s = raw as { metadata?: Meta; type?: string; data?: Record<string, unknown> };
  const name = s?.metadata?.name;
  const type = s?.type ?? 'Opaque';
  if (!name || HIDDEN_TYPES.has(type)) return undefined;
  // when its data last changed: the latest write that touched data, else when it was created
  const writes = (s.metadata?.managedFields ?? []).filter(f => f.time && f.fieldsV1 && ('f:data' in f.fieldsV1 || 'f:stringData' in f.fieldsV1)).map(f => iso(f.time)!);
  const created = iso(s.metadata?.creationTimestamp);
  return {
    name,
    type,
    keys: Object.keys(s.data ?? {}).sort(),
    created,
    changed: writes.sort().pop() ?? created,
    labels: s.metadata?.labels ?? {},
    annotations: s.metadata?.annotations ?? {},
  };
}

export function externalOf(raw: unknown): RawExternal | undefined {
  const e = raw as {
    metadata?: Meta;
    spec?: {
      refreshInterval?: string;
      target?: { name?: string };
      secretStoreRef?: { name?: string };
      data?: Array<{ remoteRef?: { key?: string; property?: string }; sourceRef?: { storeRef?: { name?: string } } }>;
      dataFrom?: Array<{ sourceRef?: { generatorRef?: { kind?: string; name?: string }; storeRef?: { name?: string } }; extract?: { key?: string }; find?: unknown }>;
    };
    status?: { conditions?: Array<{ type?: string; status?: string; message?: string }> };
  };
  const name = e?.metadata?.name;
  if (!name) return undefined;
  const spec = e.spec ?? {};
  const gen = (spec.dataFrom ?? []).map(d => d.sourceRef?.generatorRef).find(g => g?.name);
  const store = spec.secretStoreRef?.name ?? [...(spec.data ?? []), ...(spec.dataFrom ?? [])].map(d => d.sourceRef?.storeRef?.name).find(Boolean);
  const remoteKeys = [...(spec.data ?? []).map(d => [d.remoteRef?.key, d.remoteRef?.property].filter(Boolean).join('.')), ...(spec.dataFrom ?? []).map(d => d.extract?.key ?? '')].filter(Boolean);
  const ready = (e.status?.conditions ?? []).find(c => c.type === 'Ready');
  return {
    name,
    target: spec.target?.name ?? name,
    generator: gen ? `${gen.kind ?? 'Generator'} ${gen.name}` : undefined,
    store,
    remoteKeys: [...new Set(remoteKeys)],
    refresh: spec.refreshInterval,
    ready: ready ? ready.status === 'True' : undefined,
    message: ready && ready.status !== 'True' ? ready.message : undefined,
  };
}

type Container = { env?: Array<{ name?: string; valueFrom?: { secretKeyRef?: { name?: string; key?: string } } }>; envFrom?: Array<{ secretRef?: { name?: string } }> };
type PodSpec = {
  containers?: Container[];
  initContainers?: Container[];
  imagePullSecrets?: Array<{ name?: string }>;
  volumes?: Array<{ secret?: { secretName?: string }; projected?: { sources?: Array<{ secret?: { name?: string } }> } }>;
};

/**
 * What a workload reads of the secrets, from its pod template. `kind`: Deployment, StatefulSet, DaemonSet, CronJob
 * or Job; a Job made by a CronJob is not counted (its CronJob is).
 */
export function usesOf(kind: string, raw: unknown): RawUse[] {
  const w = raw as { metadata?: Meta; spec?: { template?: { spec?: PodSpec }; jobTemplate?: { spec?: { template?: { spec?: PodSpec } } } } };
  const workload = w?.metadata?.name;
  if (!workload) return [];
  if (kind === 'Job' && (w.metadata?.ownerReferences ?? []).some(o => o.kind === 'CronJob')) return [];
  const pod = (kind === 'CronJob' ? w.spec?.jobTemplate?.spec?.template?.spec : w.spec?.template?.spec) ?? {};
  const out: RawUse[] = [];
  const add = (secret: string | undefined, how: Use['how'], key?: string, as?: string) => {
    if (secret && !out.some(u => u.secret === secret && u.how === how && u.key === key && u.as === as)) out.push({ workload, kind, secret, how, key, as });
  };
  for (const c of [...(pod.initContainers ?? []), ...(pod.containers ?? [])]) {
    for (const e of c.env ?? []) add(e.valueFrom?.secretKeyRef?.name, 'env', e.valueFrom?.secretKeyRef?.key, e.name);
    for (const e of c.envFrom ?? []) add(e.secretRef?.name, 'env');
  }
  for (const v of pod.volumes ?? []) {
    add(v.secret?.secretName, 'file');
    for (const s of v.projected?.sources ?? []) add(s.secret?.name, 'file');
  }
  for (const p of pod.imagePullSecrets ?? []) add(p.name, 'pull');
  return out;
}

function originOf(s: RawSecret, ext: RawExternal | undefined): Pick<SecretView, 'origin' | 'source' | 'external' | 'refresh'> {
  if (ext?.generator) return { origin: 'generated', source: ext.generator, external: ext.name, refresh: ext.refresh };
  if (ext) {
    // a secret made of many keys of the store names how many, not all of them
    const keys = ext.remoteKeys.length > 2 ? `${ext.remoteKeys.length} keys` : ext.remoteKeys.join(', ');
    return { origin: 'store', source: [ext.store, keys].filter(Boolean).join(' · ') || undefined, external: ext.name, refresh: ext.refresh };
  }
  const cert = s.annotations['cert-manager.io/certificate-name'];
  if (cert) return { origin: 'certificate', source: [s.annotations['cert-manager.io/issuer-name'], cert].filter(Boolean).join(' · ') };
  if ((s.labels['app.kubernetes.io/managed-by'] ?? '').toLowerCase() === 'helm') return { origin: 'chart', source: s.labels['helm.sh/chart'] };
  return { origin: 'hand', source: undefined };
}

/**
 * Who may see the values of a secret. What comes from the secret store of the zone is a credential of the platform
 * lent to the application (the accounts its provisioner uses on the platform services, the pull token of the
 * cluster): never for its owners, only for the administrators of the portal. Everything else is the application's own.
 */
export const audienceOf = (origin: Origin): Audience => (origin === 'store' ? 'admins' : 'owners');

/**
 * `petstore-oneke-s3` of the release `petstore-oneke` is its `s3`; the secret called as the release is ''. The
 * release is not written on the secret, so it is tried, the longest name first: the namespace without its prefix
 * (`<zone>-<program>-petstore-oneke` runs the release `petstore-oneke`), the label app.kubernetes.io/instance with
 * and without `-oneke`, and the same names of the namespace without `-oneke`.
 */
function roleOf(s: RawSecret, namespace?: string): string | undefined {
  const parts = (namespace ?? '').split('-').filter(Boolean);
  const tails = parts.map((_, i) => parts.slice(i).join('-'));
  const label = s.labels['app.kubernetes.io/instance'];
  const releases = [...tails, ...(label ? [`${label}-oneke`, label] : []), ...tails.filter(x => x.endsWith('-oneke')).map(x => x.slice(0, -'-oneke'.length))];
  for (const release of releases) {
    if (!release || release === 'oneke') continue;
    if (s.name === release) return '';
    if (s.name.startsWith(`${release}-`)) return s.name.slice(release.length + 1);
  }
  return undefined;
}

/** The secrets of a namespace as the tab shows them: the ones that need attention first, then by name. */
export function secretsView(secrets: RawSecret[], externals: RawExternal[], uses: RawUse[], now: Date, namespace?: string): SecretView[] {
  const order: Record<SecretState, number> = { unsynced: 0, old: 1, unused: 2, ok: 3 };
  return secrets
    .map(s => {
      const ext = externals.find(e => e.target === s.name);
      const mine = uses.filter(u => u.secret === s.name);
      const usedBy = [...new Map(mine.map(u => [`${u.kind}/${u.workload}`, { workload: u.workload, kind: u.kind }])).values()].sort((a, b) => a.workload.localeCompare(b.workload));
      const days = s.changed ? Math.max(0, Math.floor((now.getTime() - new Date(s.changed).getTime()) / DAY)) : undefined;
      let state: SecretState = 'ok';
      if (ext?.ready === false) state = 'unsynced';
      else if (days !== undefined && days > OLD_DAYS) state = 'old';
      else if (!usedBy.length) state = 'unused';
      const strip = ({ workload, kind, how, as }: RawUse): Use => ({ workload, kind, how, ...(as ? { as } : {}) });
      const from = originOf(s, ext);
      return {
        name: s.name,
        type: s.type,
        role: roleOf(s, namespace),
        ...from,
        shows: audienceOf(from.origin),
        keys: s.keys.map(name => ({ name, uses: mine.filter(u => u.key === name || u.key === undefined).map(strip) })),
        usedBy,
        changed: s.changed,
        days,
        state,
        message: ext?.message,
      };
    })
    .sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
}

/** What the page asks to see, checked: names of Kubernetes and a reason a person wrote. */
export function readShow(body: unknown): { entity: string; secret: string; key: string; reason: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
  const entity = text('entity');
  const secret = text('secret');
  const key = text('key');
  const reason = text('reason').replace(/\s+/g, ' ');
  if (!entity) throw new SecretError('Say which application (entity).');
  if (!/^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/.test(secret)) throw new SecretError('That is not the name of a secret.');
  if (!/^[-._a-zA-Z0-9]{1,253}$/.test(key)) throw new SecretError('That is not the name of a value.');
  if (reason.length < REASON_MIN) throw new SecretError(`Write why you need the value (at least ${REASON_MIN} characters): it is kept with your name.`);
  if (reason.length > REASON_MAX) throw new SecretError(`The reason is too long (at most ${REASON_MAX} characters).`);
  return { entity, secret, key, reason };
}

/** A value of a Secret (base64 in the API) as text; as base64 when it is not text. */
export function valueOf(b64: string): { value: string; binary: boolean } {
  const bytes = Buffer.from(b64, 'base64');
  const text = bytes.toString('utf8');
  // eslint-disable-next-line no-control-regex
  const binary = text.includes('�') || /[\u0000-\u0008\u000E-\u001F]/.test(text);
  return binary ? { value: b64, binary: true } : { value: text, binary: false };
}
