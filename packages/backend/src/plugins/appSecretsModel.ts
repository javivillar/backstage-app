import { isMap, isSeq } from 'yaml';
import { applyChange, ChangeError, entriesOf, type Handler, list, setIn } from './manageModel';

/**
 * The secrets of an application, for the tab Secrets of the console (appSecrets.ts): what exists in its namespace,
 * where each secret comes from, which workloads read it and how old it is. The rules, kept pure for the tests.
 *
 * Nothing here ever carries a value: `secretOf` keeps the names of the keys of a Secret and drops its data.
 */

/**
 * The removal of a declared secret deletes its value and then asks for the declaration to be removed by pull request:
 * when one follows, a repository that cannot be written refuses before anything is deleted.
 */
export async function deleteValueFirst<T>(repo: { assertWritable(): void }, opensPull: boolean, deleteValue: () => Promise<T>): Promise<T> {
  if (opensPull) repo.assertWritable();
  return deleteValue();
}

/** A refusal, with the HTTP status the route answers. */
export class SecretError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
  }
}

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

export type Origin = 'generated' | 'store' | 'certificate' | 'chart' | 'hand' | 'declared';
export type SecretState = 'ok' | 'old' | 'unused' | 'unsynced' | 'waiting';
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
  /** set: only on a declared value of a secret the application declares, whether the value is there */
  keys: Array<{ name: string; uses: Use[]; set?: boolean }>;
  usedBy: Array<{ workload: string; kind: string }>;
  changed?: string;
  days?: number;
  state: SecretState;
  message?: string;
  /** who may see its values: the owners of the application, or only the administrators of the portal */
  shows: Audience;
  /** a secret the application declares: its short name, what it is for and the workloads that read it */
  declared?: { name: string; description: string; workloads: DeclaredWorkload[] };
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

/**
 * The secrets of a namespace as the tab shows them: the ones that need attention first, then by name. `declared`:
 * what the application declares (readDeclarations); a declared secret is listed even before its Secret exists, and
 * waits for a value while the Secret or one of its declared values is missing.
 */
export function secretsView(secrets: RawSecret[], externals: RawExternal[], uses: RawUse[], now: Date, namespace?: string, declared: DeclaredSecret[] = []): SecretView[] {
  const order: Record<SecretState, number> = { unsynced: 0, waiting: 1, old: 2, unused: 3, ok: 4 };
  // a declared secret with no value yet has no Secret: it is listed as an empty one
  const missing = declared.filter(d => !secrets.some(s => s.name === d.secret)).map((d): RawSecret => ({ name: d.secret, type: 'Opaque', keys: [], labels: {}, annotations: {} }));
  return [...secrets, ...missing]
    .map((s): SecretView => {
      const own = declared.find(d => d.secret === s.name);
      const ext = externals.find(e => e.target === s.name);
      const mine = uses.filter(u => u.secret === s.name);
      // the workloads the declaration names read it even when their pod template could not be read
      const readers = [...mine, ...(own?.workloads ?? []).map(w => ({ workload: w.name, kind: w.kind }))];
      const usedBy = [...new Map(readers.map(u => [`${u.kind}/${u.workload}`, { workload: u.workload, kind: u.kind }])).values()].sort((a, b) => a.workload.localeCompare(b.workload));
      const days = s.changed ? Math.max(0, Math.floor((now.getTime() - new Date(s.changed).getTime()) / DAY)) : undefined;
      let state: SecretState = 'ok';
      if (ext?.ready === false) state = 'unsynced';
      else if (own && own.keys.some(k => !s.keys.includes(k))) state = 'waiting';
      else if (days !== undefined && days > OLD_DAYS) state = 'old';
      else if (!usedBy.length) state = 'unused';
      const strip = ({ workload, kind, how, as }: RawUse): Use => ({ workload, kind, how, ...(as ? { as } : {}) });
      const found = originOf(s, ext);
      const from = own ? { ...found, origin: 'declared' as Origin, source: found.external ? found.source : undefined } : found;
      const usesOfKey = (name: string) => mine.filter(u => u.key === name || u.key === undefined).map(strip);
      // the declared values in the order of the declaration, then whatever else the Secret holds
      const keys = own
        ? [...own.keys.map(name => ({ name, uses: usesOfKey(name), set: s.keys.includes(name) })), ...s.keys.filter(k => !own.keys.includes(k)).map(name => ({ name, uses: usesOfKey(name) }))]
        : s.keys.map(name => ({ name, uses: usesOfKey(name) }));
      return {
        name: s.name,
        type: s.type,
        role: own ? undefined : roleOf(s, namespace),
        ...from,
        // what an ExternalSecret copies from the store stays a credential of the platform, whatever declares it
        shows: audienceOf(found.origin),
        keys,
        ...(own ? { declared: { name: own.name, description: own.description, workloads: own.workloads } } : {}),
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

// ============================================================================ secrets declared by the application
//
// An application of the Python or Spring framework declares secrets of its own in its file of the app-of-apps
// (bootstrap/app-of-apps/apps/<app>.yaml, top-level `secrets:`): a name, the names of its values, the workloads
// that read them; never a value. Its chart writes what it declares in the ConfigMap <release>-declared-secrets of
// each instance, makes the workloads read the Secret <release>-<name> (optional) and lets Backstage write that
// Secret in the namespace. The value is set from the tab, per stage, straight into that Secret.

/** 2 to 31 characters, a letter first, never a hyphen last */
export const DECLARED_NAME = /^[a-z][a-z0-9-]{0,29}[a-z0-9]$/;
export const DECLARED_KEY = /^[A-Z][A-Z0-9_]{0,62}$/;
/** the label of the ConfigMap of the chart, and its key */
export const DECLARED_MAP_LABEL = 'refresquito.io/declared-secrets';
export const DECLARED_MAP_KEY = 'secrets.json';
/** the label Backstage puts on the Secret it writes */
export const DECLARED_SECRET_LABEL = 'refresquito.io/declared-secret';
export const RESTARTED_AT = 'kubectl.kubernetes.io/restartedAt';
/** a value: 1 to this many bytes */
export const VALUE_MAX = 65536;
export const DESCRIPTION_MAX = 200;
export const KEYS_MAX = 20;
const K8S_NAME = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;

export type DeclaredWorkload = { role: string; kind: string; name: string };
export type DeclaredSecret = { name: string; secret: string; description: string; keys: string[]; workloads: DeclaredWorkload[] };
/**
 * What the chart of an instance says: the declared secrets, the names a secret may not take, the roles of the
 * workloads it has (python: api, web; spring: each service and web), the ones that read a secret when it names none,
 * and how a value name may not start (the variables the platform sets: a clash makes the synchronisation fail).
 */
export type Declarations = { secrets: DeclaredSecret[]; reserved: string[]; workloads: string[]; defaultWorkloads: string[]; reservedKeyPrefixes: string[] };

/** An instance of an application: `petstore` in `dev` is the release `petstore-dev-oneke`; in pro, `petstore-oneke`. */
export type Instance = { app: string; stage: string; release: string };
const APP_NAME = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;

export const releaseOf = (app: string, stage: string) => (stage === 'pro' ? `${app}-oneke` : `${app}-${stage}-oneke`);
export const declaredMapName = (release: string) => `${release}-declared-secrets`;
export const declaredSecretName = (release: string, name: string) => `${release}-${name}`;

/**
 * The instance an entity of the catalogue is: its application (refresquito.io/application) and stage
 * (refresquito.io/stage, pro when it has none). The namespace has to end with the release they give
 * (`<zone>-<program>-<release>`): otherwise the entity does not say what runs there and nothing is declared from it.
 */
export function instanceOf(namespace: string, annotations: Record<string, string> | undefined): Instance | undefined {
  const app = annotations?.['refresquito.io/application'];
  const stage = annotations?.['refresquito.io/stage'] ?? 'pro';
  if (!app || !APP_NAME.test(app) || !/^[a-z0-9]{1,16}$/.test(stage)) return undefined;
  const release = releaseOf(app, stage);
  return namespace === release || namespace.endsWith(`-${release}`) ? { app, stage, release } : undefined;
}

/**
 * Who may set the value of a declared secret: in dev, the owners of the application and the administrators of the
 * portal; in pre, pro and any other stage, only the administrators. Without a stage nobody but them.
 */
export function maySetValue(who: { admin: boolean; owner: boolean }, stage: string | undefined): boolean {
  if (who.admin === true) return true;
  return who.owner === true && stage === 'dev';
}

/**
 * The ConfigMap <release>-declared-secrets of the chart, checked: a secret is kept only when its name, its values
 * and its workloads are well formed and its Secret is the one of this release. Undefined when it is not JSON.
 */
export function readDeclarations(json: string | undefined, release: string): Declarations | undefined {
  let raw: { secrets?: unknown; reserved?: unknown; workloads?: unknown; defaultWorkloads?: unknown; reservedKeyPrefixes?: unknown };
  try {
    raw = JSON.parse(json ?? '');
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const secrets = (Array.isArray(raw.secrets) ? raw.secrets : []).flatMap((x): DeclaredSecret[] => {
    const d = (x ?? {}) as Record<string, unknown>;
    const name = typeof d.name === 'string' ? d.name : '';
    const keys = [...new Set(strings(d.keys).filter(k => DECLARED_KEY.test(k)))];
    if (!DECLARED_NAME.test(name) || !keys.length) return [];
    if (d.secret !== undefined && d.secret !== declaredSecretName(release, name)) return [];
    const workloads = (Array.isArray(d.workloads) ? d.workloads : []).flatMap((w): DeclaredWorkload[] => {
      const o = (w ?? {}) as Record<string, unknown>;
      return typeof o.role === 'string' && typeof o.kind === 'string' && typeof o.name === 'string' && K8S_NAME.test(o.name) ? [{ role: o.role, kind: o.kind, name: o.name }] : [];
    });
    return [{ name, secret: declaredSecretName(release, name), description: typeof d.description === 'string' ? d.description : '', keys, workloads }];
  });
  return { secrets, reserved: strings(raw.reserved), workloads: strings(raw.workloads), defaultWorkloads: strings(raw.defaultWorkloads), reservedKeyPrefixes: strings(raw.reservedKeyPrefixes).filter(Boolean) };
}

/** workloads: undefined leaves it to the chart (its default workload) */
export type DeclareAsk = { name: string; description: string; keys: string[]; workloads?: string[] };

/** What the form asks to declare, checked against what the chart allows; every fault is said at once. */
export function readDeclare(body: unknown, allowed: Pick<Declarations, 'reserved' | 'workloads' | 'reservedKeyPrefixes'>): DeclareAsk {
  const b = (body ?? {}) as Record<string, unknown>;
  const errors: string[] = [];
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!DECLARED_NAME.test(name)) errors.push('Name: 2 to 31 lower case letters, digits and hyphens, starting with a letter and not ending with a hyphen.');
  else if (allowed.reserved.includes(name)) errors.push(`Name: ${name} is taken by the platform (${allowed.reserved.join(', ')}).`);
  const description = typeof b.description === 'string' ? b.description.replace(/\s+/g, ' ').trim() : '';
  if (!description) errors.push('Say what the secret is for.');
  else if (description.length > DESCRIPTION_MAX) errors.push(`What it is for: at most ${DESCRIPTION_MAX} characters.`);
  const keys = Array.isArray(b.keys) ? b.keys.map(k => (typeof k === 'string' ? k.trim() : '')) : [];
  if (!keys.length) errors.push('Add at least one value name.');
  else if (keys.length > KEYS_MAX) errors.push(`At most ${KEYS_MAX} values in a secret.`);
  else if (keys.some(k => !DECLARED_KEY.test(k))) errors.push('Names of its values: capital letters, digits and "_", starting with a letter (they become environment variables).');
  else if (new Set(keys).size !== keys.length) errors.push('The same value name is there twice.');
  else {
    // the variables the platform sets itself: the chart refuses them, and the application would not synchronise
    const taken = keys.filter(k => allowed.reservedKeyPrefixes.some(p => k.startsWith(p)));
    if (taken.length) errors.push(`${taken.join(', ')}: a value name may not start with ${allowed.reservedKeyPrefixes.join(', ')} (variables of the platform).`);
  }
  // no workloads said: the key stays out of the file and the chart gives its default
  const unsaid = b.workloads === undefined || b.workloads === null;
  const workloads = Array.isArray(b.workloads) ? [...new Set(b.workloads.map(w => (typeof w === 'string' ? w : '')))] : [];
  if (!unsaid && !workloads.length) errors.push('Choose at least one workload that reads it.');
  else if (workloads.some(w => !allowed.workloads.includes(w))) errors.push(`Read by: one of ${allowed.workloads.join(', ') || 'none'}.`);
  if (errors.length) throw new SecretError(errors.join(' '));
  return { name, description, keys, ...(unsaid ? {} : { workloads }) };
}

/** The name of a declared secret in a path. */
export function readDeclaredName(name: unknown): string {
  if (typeof name !== 'string' || !DECLARED_NAME.test(name)) throw new SecretError('That is not the name of a declared secret.');
  return name;
}

/** A value to set: the value as it was typed (not trimmed, never logged), why, and whether to restart who reads it. */
export function readSetValue(body: unknown, key: unknown): { key: string; value: string; reason: string; restart: boolean } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof key !== 'string' || !DECLARED_KEY.test(key)) throw new SecretError('That is not the name of a value.');
  const value = typeof b.value === 'string' ? b.value : '';
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes < 1) throw new SecretError('Give the value.');
  if (bytes > VALUE_MAX) throw new SecretError(`The value is too long (at most ${VALUE_MAX} bytes).`);
  const reason = typeof b.reason === 'string' ? b.reason.trim().replace(/\s+/g, ' ') : '';
  if (reason.length < REASON_MIN) throw new SecretError(`Write why you set the value (at least ${REASON_MIN} characters): it is kept with your name.`);
  if (reason.length > REASON_MAX) throw new SecretError(`The reason is too long (at most ${REASON_MAX} characters).`);
  return { key, value, reason, restart: b.restart !== false };
}

/** The merge patch that sets one value of a Secret and touches nothing else of it. */
export const valuePatch = (key: string, value: string) => ({ metadata: { labels: { [DECLARED_SECRET_LABEL]: 'true' } }, data: { [key]: Buffer.from(value, 'utf8').toString('base64') } });
/** The Secret of a declared secret when it does not exist yet. */
export const valueSecret = (name: string, key: string, value: string) => ({ apiVersion: 'v1', kind: 'Secret', type: 'Opaque', ...valuePatch(key, value), metadata: { name, labels: { [DECLARED_SECRET_LABEL]: 'true' } } });
/** The patch that restarts a Deployment: the annotation kubectl rollout restart writes on its pod template. */
export const restartPatch = (now: Date) => ({ spec: { template: { metadata: { annotations: { [RESTARTED_AT]: now.toISOString() } } } } });

// ---- the pull request on the application file

export const declaredFile = (app: string) => `bootstrap/app-of-apps/apps/${app}.yaml`;
/** The branches of the pull requests of the declared secrets of an application. */
export const declaredBranchPrefix = (app: string) => `console/appsecret-${app}--`;

const editOf = (apply: Handler['apply']): Handler => ({
  service: 'app-secrets',
  object: 'secret',
  label: 'secret',
  target: () => {
    throw new ChangeError(501, 'Not a Manage object.');
  },
  validate: () => [],
  apply,
});
/** Edits the application file with the helpers of Manage (only what changes is written again); its refusals as SecretError. */
function edit(text: string, app: string, name: string, apply: Handler['apply']): string {
  try {
    return applyChange(text, editOf(apply), { service: 'app-secrets', object: 'secret', action: 'update', id: name, owner: { kind: 'application', name: app } }).text;
  } catch (e) {
    if (e instanceof ChangeError) throw new SecretError([e.message, ...e.errors].join(' '), e.status);
    throw e;
  }
}

/**
 * The pull request that declares a secret: its entry at the end of `secrets:` of the application file (added when
 * the file has none), everything else of the file as it was. Refused when the name is declared already, or one of
 * its values is a value of another secret of the application (each one is an environment variable).
 */
export function declareChange(text: string, app: string, ask: DeclareAsk, by: string): { title: string; body: string; files: Array<{ path: string; text: string | null }> } {
  if (text.trim() === '') throw new SecretError(`${declaredFile(app)} is empty.`, 422);
  const next = edit(text, app, ask.name, (doc, _req, touched) => {
    const root = doc.contents;
    if (!isMap(root)) throw new ChangeError(422, 'The application file is not a mapping.');
    const now = entriesOf(doc, ['secrets']);
    if (now.some(e => e.id === ask.name)) throw new ChangeError(409, `${app} already declares a secret ${ask.name}.`);
    for (const e of now) {
      const taken = (Array.isArray(e.spec.keys) ? e.spec.keys : []).filter(k => ask.keys.includes(k as string));
      if (taken.length) throw new ChangeError(422, `${taken.join(', ')} ${taken.length === 1 ? 'is' : 'are'} already of the secret ${e.id}: a value name is one environment variable.`);
    }
    // `secrets:` with nothing after it: the key goes, and comes back with the entry
    if (root.has('secrets') && !isSeq(root.get('secrets', true))) {
      const value = root.get('secrets');
      if (value !== null && value !== undefined) throw new ChangeError(422, 'secrets of the application file is not a list.');
      setIn(doc, root, 'secrets', undefined, touched);
    }
    list(doc, root, 'secrets', touched).items.push(doc.createNode({ name: ask.name, description: ask.description, keys: ask.keys, ...(ask.workloads ? { workloads: ask.workloads } : {}) }));
  });
  return {
    title: `Declare the secret ${ask.name} of ${app} (${ask.keys.join(', ')})`,
    body: [
      `Asked for from the console (Secrets of the application) by ${by}.`,
      '',
      `Declares the secret \`${ask.name}\` of **${app}**: ${ask.description}`,
      '',
      `- values: ${ask.keys.map(k => `\`${k}\``).join(', ')} (names only: no value is in this pull request, nor in git)`,
      `- read by: ${ask.workloads ? ask.workloads.join(', ') : 'the default workload of the application'}`,
      '',
      `Nothing changes until this is merged. Then every stage of ${app} reads the Secret \`<release>-${ask.name}\` of its namespace, and its value is set from the tab Secrets of each stage.`,
    ].join('\n'),
    files: [{ path: declaredFile(app), text: next }],
  };
}

/** The pull request that removes a declared secret from the application file; the last one takes `secrets:` with it. */
export function undeclareChange(text: string, app: string, name: string, by: string): { title: string; body: string; files: Array<{ path: string; text: string | null }> } {
  const next = edit(text, app, name, (doc, _req, touched) => {
    const root = doc.contents;
    const at = isMap(root) ? root.get('secrets', true) : undefined;
    const index = isSeq(at) ? at.items.findIndex(it => isMap(it) && it.get('name') === name) : -1;
    if (!isMap(root) || !isSeq(at) || index < 0) throw new ChangeError(404, `${app} declares no secret ${name}.`);
    if (at.items.length === 1) setIn(doc, root, 'secrets', undefined, touched);
    else list(doc, root, 'secrets', touched).items.splice(index, 1);
  });
  return {
    title: `Remove the secret ${name} of ${app}`,
    body: [
      `Asked for from the console (Secrets of the application) by ${by}.`,
      '',
      `Removes the declaration of the secret \`${name}\` of **${app}**, for every stage. Once merged, its workloads stop reading \`<release>-${name}\`.`,
      '',
      'The value of the stage this was asked from was deleted before this pull request was opened. Argo CD does not delete the Secret of another stage: remove its value from the tab Secrets of that stage before merging.',
    ].join('\n'),
    files: [{ path: declaredFile(app), text: next }],
  };
}

/** A stage of the same application that still holds (or may hold) a value of a secret. */
export type OtherStage = { stage: string; namespace: string; holds: boolean | undefined };
/** What is said after removing: the declaration stays while another stage holds a value. */
export function removalOf(others: OtherStage[]): { holding: string[]; unchecked: string[]; removes: boolean } {
  const holding = others.filter(o => o.holds === true).map(o => o.stage);
  return { holding, unchecked: others.filter(o => o.holds === undefined).map(o => o.stage), removes: holding.length === 0 };
}
