/**
 * Data continuity of the applications (console: Portal › Business management › Data continuity, and the tab
 * Data continuity of an application): what the chart protection-oneke declares (plans, the plan of each
 * application, the backup store) put together with what the cluster holds (volumes, Longhorn snapshots, Velero
 * backups). Pure functions: the plugin (protection.ts) reads the cluster and the repository.
 *
 * Snapshots are taken by Longhorn and live on the disk of the volume; backups are taken by Velero and live in the
 * backup store. The size of a backup is what its data mover read (the data protected), not what the store keeps:
 * Velero does not report the space of each application in the store.
 */
import { parseDocument } from 'yaml';
import { nextVersion, pricePaths, PriceError, PriceFiles, withChangelog, withChartVersion, withOverview } from './costPrices';

export class ProtectionError extends PriceError {}

/** the label of what belongs to a request on demand: its ConfigMap, and the snapshots, backup or restore it created */
export const REQUEST_LABEL = 'refresquito.io/protection-request';

export type Plan = {
  title?: string;
  description?: string;
  snapshot?: { cron: string; retain: number };
  backup?: { cron: string; ttl: string };
  weekly?: { cron: string; ttl: string };
  volumes?: boolean;
};
export type Declared = {
  /** copies on demand: absent when the chart of the cluster does not carry them out yet */
  requests?: Requests;
  /** `second`: a second store next to the main one (empty when the cluster has one store); `next`: the same, as older charts say it */
  store: { kind: string; url: string; bucket: string; region?: string; inCluster: boolean; second?: { kind?: string; url?: string; bucket?: string; region?: string; inCluster?: boolean; location?: string }; next?: { url?: string; bucket?: string } };
  plans: Record<string, Plan>;
  apps: Record<string, { plan: string; namespace: string; holdsStore?: boolean }>;
};

export type Pvc = { namespace: string; name: string; volume?: string; bytes: number; storageClass?: string };
export type Snapshot = { volume: string; created?: string; bytes: number; ready: boolean; /** the request it was taken for, when on demand */ request?: string };
export type Backup = {
  name: string;
  namespaces: string[];
  schedule?: string;
  location?: string;
  phase: string;
  started?: string;
  completed?: string;
  expires?: string;
  errors: number;
  warnings: number;
  /** what its data uploads read: the data protected */
  bytes: number;
  withVolumes: boolean;
  /** the request it was taken for, when on demand */
  request?: string;
};

export type Demand = { requests: Request[]; statuses: Record<string, RequestStatus>; restores: Restore[] };
const NO_DEMAND: Demand = { requests: [], statuses: {}, restores: [] };

export type AppState = 'ok' | 'late' | 'failed' | 'never' | 'noplan' | 'store';
export type VolumeView = { name: string; volume?: string; bytes: number; storageClass?: string; snapshots: number; snapshotBytes: number; lastSnapshot?: string };
export type AppView = {
  app: string;
  namespace: string;
  plan: string;
  holdsStore: boolean;
  state: AppState;
  /** hours since the last backup that completed, when the state is late */
  lateHours?: number;
  volumes: VolumeView[];
  volumeBytes: number;
  snapshotBytes: number;
  lastSnapshot?: string;
  /** when its snapshots were taken, newest first (the last 60 moments) */
  snapshotTimes: string[];
  lastBackup?: string;
  /** the data protected by the last backup that completed */
  backupBytes: number;
  backups: Backup[];
  copies: Copy[];
  recoveries: Recovery[];
  /** when its snapshots on demand were taken (they are also in snapshotTimes) */
  demandSnapshotTimes: string[];
};

const OK = new Set(['Completed']);
const FAILED = new Set(['Failed', 'PartiallyFailed', 'FailedValidation']);

/** hours a backup of this schedule may be old before it is late: a day and two hours, or eight days when it is weekly */
export function graceHours(cron: string | undefined): number {
  const dow = (cron ?? '').trim().split(/\s+/)[4];
  return dow && dow !== '*' ? 8 * 24 : 26;
}

const newest = (dates: Array<string | undefined>) => dates.filter((d): d is string => Boolean(d)).sort().pop();

/** One application: its volumes with their snapshots, its backups (newest first) and whether it is protected. */
export function appView(
  app: string,
  declared: { plan: string; namespace: string; holdsStore?: boolean } | undefined,
  namespace: string,
  plans: Record<string, Plan>,
  pvcs: Pvc[],
  snapshots: Snapshot[],
  backups: Backup[],
  now = new Date(),
  demand: Demand = NO_DEMAND,
): AppView {
  const plan = declared?.plan ?? 'none';
  const p = plans[plan];
  const byVolume = new Map<string, Snapshot[]>();
  for (const s of snapshots) if (s.ready) byVolume.set(s.volume, [...(byVolume.get(s.volume) ?? []), s]);
  const volumes = pvcs
    .filter(v => v.namespace === namespace)
    .map(v => {
      const own = (v.volume && byVolume.get(v.volume)) || [];
      return {
        name: v.name,
        volume: v.volume,
        bytes: v.bytes,
        storageClass: v.storageClass,
        snapshots: own.length,
        snapshotBytes: own.reduce((s, x) => s + x.bytes, 0),
        lastSnapshot: newest(own.map(x => x.created)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const mine = backups.filter(b => b.namespaces.includes(namespace)).sort((a, b) => (b.started ?? '').localeCompare(a.started ?? ''));
  const done = mine.filter(b => OK.has(b.phase));
  const last = done[0];
  const holdsStore = Boolean(declared?.holdsStore);
  let state: AppState = 'ok';
  let lateHours: number | undefined;
  if (!p || plan === 'none') state = 'noplan';
  else if (holdsStore) state = 'store';
  else if (!last) state = mine.some(b => FAILED.has(b.phase)) ? 'failed' : 'never';
  else {
    const hours = (now.getTime() - new Date(last.completed ?? last.started ?? 0).getTime()) / 3_600_000;
    if (hours > graceHours(p.backup?.cron)) {
      state = 'late';
      lateHours = Math.round(hours);
    } else if (mine[0] && FAILED.has(mine[0].phase)) state = 'failed';
  }
  return {
    app,
    namespace,
    plan: p ? plan : 'none',
    holdsStore,
    state,
    lateHours,
    volumes,
    volumeBytes: volumes.reduce((s, v) => s + v.bytes, 0),
    snapshotBytes: volumes.reduce((s, v) => s + v.snapshotBytes, 0),
    lastSnapshot: newest(volumes.map(v => v.lastSnapshot)),
    snapshotTimes: [...new Set(volumes.flatMap(v => ((v.volume && byVolume.get(v.volume)) || []).map(x => x.created ?? '')))].filter(Boolean).sort().reverse().slice(0, 60),
    lastBackup: last?.completed ?? last?.started,
    backupBytes: last?.bytes ?? 0,
    // the last 20, and every one taken on demand (they can be recovered from the list of copies)
    backups: mine.filter((b, i) => i < 20 || b.request),
    ...onDemandOf(app, demand.requests, demand.statuses, volumes.map(v => v.volume ?? ''), snapshots, mine, demand.restores),
  };
}

/**
 * Every application: the ones the chart declares, and every other namespace of the cluster (those that start with
 * the prefix) that has volumes, as "no plan".
 */
export function protectionView(declared: Declared, prefix: string, pvcs: Pvc[], snapshots: Snapshot[], backups: Backup[], now = new Date(), demand: Demand = NO_DEMAND): AppView[] {
  const views: AppView[] = [];
  const seen = new Set<string>();
  for (const [app, a] of Object.entries(declared.apps)) {
    seen.add(a.namespace);
    // an application of the list that is not installed here (no volumes, no backups) is not shown
    const view = appView(app, a, a.namespace, declared.plans, pvcs, snapshots, backups, now, demand);
    if (view.volumes.length || view.backups.length) views.push(view);
  }
  for (const ns of [...new Set(pvcs.map(v => v.namespace))].sort()) {
    if (seen.has(ns) || (prefix && !ns.startsWith(prefix))) continue;
    views.push(appView(prefix ? ns.slice(prefix.length) : ns, undefined, ns, declared.plans, pvcs, snapshots, backups, now, demand));
  }
  return views.sort((a, b) => a.app.localeCompare(b.app));
}

/** Per namespace, what is charged: the space of its snapshots and the data its last backup protects. */
export const usageOf = (views: AppView[]) =>
  Object.fromEntries(views.map(v => [v.namespace, { snapshotBytes: v.snapshotBytes, backupBytes: v.backupBytes, plan: v.plan }]));

// ---- Kubernetes objects to the shapes above ----------------------------------------------------------------------

const QUANTITY: Record<string, number> = { Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, K: 1e3, M: 1e6, G: 1e9, T: 1e12, k: 1e3 };
export function bytesOf(quantity: unknown): number {
  const m = /^([0-9.]+)\s*([A-Za-z]*)$/.exec(String(quantity ?? '').trim());
  if (!m) return 0;
  return Math.round(Number(m[1]) * (QUANTITY[m[2]] ?? 1));
}

export const pvcOf = (o: any): Pvc => ({
  namespace: o?.metadata?.namespace ?? '',
  name: o?.metadata?.name ?? '',
  volume: o?.spec?.volumeName || undefined,
  bytes: bytesOf(o?.status?.capacity?.storage ?? o?.spec?.resources?.requests?.storage),
  storageClass: o?.spec?.storageClassName || undefined,
});

/** a Longhorn Snapshot (longhorn.io/v1beta2); the volume-head (the live data) is not a snapshot */
export const snapshotOf = (o: any): Snapshot | undefined =>
  !o?.spec?.volume || o?.metadata?.name === 'volume-head' || o?.status?.markRemoved
    ? undefined
    : { volume: o.spec.volume, created: o?.status?.creationTime || o?.metadata?.creationTimestamp, bytes: Number(o?.status?.size) || 0, ready: o?.status?.readyToUse !== false, request: o?.metadata?.labels?.[REQUEST_LABEL] || undefined };

/** a Velero Backup with the bytes of its DataUploads (velero.io/v2alpha1, label velero.io/backup-name) */
export function backupOf(o: any, uploads: any[] = []): Backup {
  const name = o?.metadata?.name ?? '';
  const own = uploads.filter(u => u?.metadata?.labels?.['velero.io/backup-name'] === name);
  return {
    name,
    namespaces: o?.spec?.includedNamespaces ?? [],
    schedule: o?.metadata?.labels?.['velero.io/schedule-name'],
    location: o?.spec?.storageLocation,
    phase: o?.status?.phase ?? 'New',
    started: o?.status?.startTimestamp,
    completed: o?.status?.completionTimestamp,
    expires: o?.status?.expiration,
    errors: Number(o?.status?.errors) || 0,
    warnings: Number(o?.status?.warnings) || 0,
    bytes: own.reduce((s, u) => s + (Number(u?.status?.progress?.totalBytes) || 0), 0),
    withVolumes: o?.spec?.snapshotVolumes !== false,
    request: o?.metadata?.labels?.[REQUEST_LABEL] || undefined,
  };
}

export function readDeclared(json: string): Declared {
  let d: any;
  try {
    d = JSON.parse(json);
  } catch {
    throw new ProtectionError('The ConfigMap protection-plans is not JSON.');
  }
  if (!d?.store || typeof d.plans !== 'object' || typeof d.apps !== 'object') throw new ProtectionError('The ConfigMap protection-plans is not as protection-oneke writes it.');
  const r = d.requests;
  const requests = r && Number.isInteger(r.limit) && Array.isArray(r.keep?.snapshot) && Array.isArray(r.keep?.backup) ? { limit: r.limit, keep: { snapshot: r.keep.snapshot, backup: r.keep.backup }, recoveredDays: Number(r.recoveredDays) || 7 } : undefined;
  return { store: d.store, plans: d.plans ?? {}, apps: d.apps ?? {}, requests };
}

// ---- Changing the plan of applications: a pull request on the chart ----------------------------------------------

const APP = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function readPlanChanges(body: unknown): Record<string, string> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ProtectionError('No changes.');
  const out: Record<string, string> = {};
  for (const [app, plan] of Object.entries(body as Record<string, unknown>)) {
    if (!APP.test(app)) throw new ProtectionError(`"${app}" is not the name of an application.`);
    if (typeof plan !== 'string' || !/^[a-z0-9-]{1,30}$/.test(plan)) throw new ProtectionError(`The plan of ${app} is not valid.`);
    out[app] = plan;
  }
  if (!Object.keys(out).length) throw new ProtectionError('No changes.');
  if (Object.keys(out).length > 60) throw new ProtectionError('Too many changes at once.');
  return out;
}

/** values.yaml of protection-oneke with the plans of `changes`, keeping its comments; what changed, one entry each. */
export function withPlans(valuesText: string, changes: Record<string, string>): { text: string; changed: Array<{ app: string; from: string; to: string }> } {
  const doc = parseDocument(valuesText);
  const plans = Object.keys((doc.toJS()?.plans ?? {}) as object);
  const apps = doc.get('apps') as any;
  if (!apps || typeof apps.get !== 'function') throw new ProtectionError('values.yaml of the chart has no `apps`.');
  const changed: Array<{ app: string; from: string; to: string }> = [];
  for (const [app, plan] of Object.entries(changes)) {
    if (plan !== 'none' && !plans.includes(plan)) throw new ProtectionError(`"${plan}" is not a plan of the chart (${plans.join(', ')}, none).`);
    const from = String(doc.getIn(['apps', app, 'plan']) ?? 'none');
    if (from === plan) continue;
    if (doc.hasIn(['apps', app])) doc.setIn(['apps', app, 'plan'], plan);
    else {
      const node = doc.createNode({ plan });
      (node as any).flow = true;
      doc.setIn(['apps', app], node);
    }
    changed.push({ app, from, to: plan });
  }
  if (!changed.length) throw new ProtectionError('Nothing changes: every application already has that plan.');
  return { text: doc.toString({ lineWidth: 0 }), changed };
}

/** The five files of the change, and the title and text of its pull request. */
export function planChange(files: PriceFiles, changes: Record<string, string>, opts: { chart: string; by: string; date: string }) {
  const { text: values, changed } = withPlans(files.values, changes);
  const { version, next, text: chart } = nextVersion(files.chart);
  const lines = changed.map(c => `  - \`${c.app}\`: ${c.from} → ${c.to}`);
  const entry = [`- **Protection plans** changed from the console (Data continuity › Protection plans) by ${opts.by}:`, ...lines].join('\n');
  const paths = pricePaths(opts.chart);
  return {
    version,
    next,
    changed,
    title: `${opts.chart} ${next}: ${changed.length === 1 ? `plan of ${changed[0].app}` : `the plan of ${changed.length} applications`}`,
    body: [
      `Protection plans changed from the console (Data continuity › Protection plans) by ${opts.by}.`,
      '',
      ...lines.map(l => l.slice(2)),
      '',
      `Chart \`${opts.chart}\` ${version} → ${next}. Nothing changes until this is merged and the chart is deployed: then the volumes of each application move to the snapshots of its new plan within ten minutes, and its backups follow the new schedule.`,
      'Backups and snapshots already taken are kept until they expire.',
    ].join('\n'),
    files: [
      { path: paths.values, text: values },
      { path: paths.chart, text: chart },
      { path: paths.changelog, text: withChangelog(files.changelog, next, opts.date, entry) },
      { path: paths.overview, text: withOverview(files.overview, opts.chart, next, opts.date, entry) },
      { path: paths.versions, text: withChartVersion(files.versions, opts.chart, next) },
    ],
  };
}

// ---- Copies and recoveries on demand: one file per request, by pull request --------------------------------------
// The console writes protection-requests/<cluster>/<id>.yaml (a ConfigMap with the request); Argo CD applies it and
// the CronJob protection-requests of the chart carries it out and writes what it did in protection-requests-status.

export type Requests = { limit: number; keep: { snapshot: number[]; backup: number[] }; recoveredDays: number };
export type CopyKind = 'snapshot' | 'backup';
export type Request = { id: string; kind: CopyKind | 'recover'; app: string; reason: string; askedBy?: string; asked?: string; keepDays?: number; databaseDump?: boolean; /** backup: written only when it goes to the second store (the main one otherwise) */ store?: 'second'; backup?: string; /** recover: as a copy next to the application (default) or the application itself */ place?: Place; /** recover in place: the request of the snapshot to go back to */ snapshot?: string };
export type Place = 'copy' | 'here';
export type RequestStatus = { kind?: string; app?: string; state: 'running' | 'done' | 'failed' | 'expired' | 'deleted'; at?: string; expires?: string; message?: string; objects?: string[]; target?: string; /** a recovery in place: before, stop, data, start */ step?: string };
export type Restore = { name: string; backup?: string; phase: string; completed?: string };
/** waiting: accepted, the platform has not started it yet */
export type CopyState = 'waiting' | 'running' | 'ready' | 'failed';
export type Copy = { id: string; kind: CopyKind; reason: string; by?: string; asked: string; taken?: string; expires?: string; keepDays: number; databaseDump: boolean; bytes: number; state: CopyState; message?: string; backup?: string };
export type Recovery = { id: string; place: Place; backup: string; snapshot?: string; from?: string; target: string; reason: string; by?: string; asked: string; expires?: string; state: CopyState; step?: string; message?: string };

const REQUEST_ID = /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/;
const BACKUP_NAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

const placeOf = (place: unknown): Place => (place === 'here' ? 'here' : 'copy');

/** The request of a ConfigMap of the cluster (label refresquito.io/protection-request); undefined when it is not one. */
export function requestOf(o: any): Request | undefined {
  const id = o?.metadata?.labels?.[REQUEST_LABEL];
  if (!id) return undefined;
  try {
    const r = JSON.parse(o?.data?.['request.json'] ?? '');
    if (r?.id !== id || !['snapshot', 'backup', 'recover'].includes(r.kind) || typeof r.app !== 'string') return undefined;
    return { id, kind: r.kind, app: r.app, reason: String(r.reason ?? ''), askedBy: r.askedBy, asked: r.asked, keepDays: Number(r.keepDays) || undefined, databaseDump: r.databaseDump === true, backup: r.backup, place: r.kind === 'recover' ? placeOf(r.place) : undefined, snapshot: r.snapshot };
  } catch {
    return undefined;
  }
}

/** What the CronJob did with each request: the data of the ConfigMap protection-requests-status. */
export function statusesOf(o: any): Record<string, RequestStatus> {
  const out: Record<string, RequestStatus> = {};
  for (const [id, text] of Object.entries((o?.data ?? {}) as Record<string, string>)) {
    try {
      out[id] = JSON.parse(text);
    } catch {
      // an entry that is not JSON says nothing
    }
  }
  return out;
}

export const restoreOf = (o: any): Restore => ({ name: o?.metadata?.name ?? '', backup: o?.spec?.backupName, phase: o?.status?.phase ?? 'New', completed: o?.status?.completionTimestamp });

const userName = (ref: string | undefined) => (ref ?? '').split('/').pop() || undefined;

/**
 * The copies on demand an application keeps (or is about to) and its recoveries, newest first: each request with
 * what the cluster says of it. A copy that expired or was deleted is not listed.
 */
export function onDemandOf(
  app: string,
  requests: Request[],
  statuses: Record<string, RequestStatus>,
  volumes: string[],
  snapshots: Snapshot[],
  backups: Backup[],
  restores: Restore[],
): { copies: Copy[]; recoveries: Recovery[]; demandSnapshotTimes: string[] } {
  const copies: Copy[] = [];
  const recoveries: Recovery[] = [];
  const mine = requests.filter(r => r.app === app).sort((a, b) => (b.asked ?? b.id).localeCompare(a.asked ?? a.id));
  for (const r of mine) {
    const s = statuses[r.id];
    if (s && (s.state === 'expired' || s.state === 'deleted')) continue;
    const base = { id: r.id, reason: r.reason, by: userName(r.askedBy), asked: r.asked ?? s?.at ?? '' };
    let state: CopyState = 'waiting';
    if (s) state = s.state === 'failed' ? 'failed' : 'running';
    let message = s?.state === 'failed' ? s.message : undefined;
    if (r.kind === 'recover') {
      const place: Place = r.place ?? 'copy';
      const restore = restores.find(x => x.name === `recover-${r.id}`);
      if (place === 'here') {
        // the chart moves it step by step and says when it is done
        if (s?.state === 'done') state = 'ready';
      } else if (s?.state === 'done' && restore) {
        if (restore.phase === 'Completed') state = 'ready';
        else if (FAILED.has(restore.phase)) {
          state = 'failed';
          message = restore.phase;
        }
      }
      const source = backups.find(b => b.name === r.backup);
      const from = r.snapshot ? newest(snapshots.filter(x => x.request === r.snapshot).map(x => x.created)) : source?.completed ?? source?.started;
      recoveries.push({ ...base, place, backup: r.backup ?? '', snapshot: r.snapshot, from, target: s?.target ?? '', expires: s?.expires, state, step: s?.state === 'running' ? s.step : undefined, message });
      continue;
    }
    const copy: Copy = { ...base, kind: r.kind, keepDays: r.keepDays ?? 0, databaseDump: Boolean(r.databaseDump), bytes: 0, expires: s?.expires, state, message };
    if (r.kind === 'snapshot') {
      const own = snapshots.filter(x => x.request === r.id);
      if (s?.state === 'done' && own.length && own.every(x => x.ready)) copy.state = 'ready';
      copy.bytes = own.reduce((sum, x) => sum + x.bytes, 0);
      copy.taken = newest(own.map(x => x.created));
    } else {
      copy.backup = `ondemand-${r.id}`;
      const b = backups.find(x => x.name === copy.backup);
      if (s?.state === 'done' && b) {
        if (OK.has(b.phase)) copy.state = 'ready';
        else if (FAILED.has(b.phase)) {
          copy.state = 'failed';
          copy.message = b.phase;
        }
        copy.bytes = b.bytes;
        copy.taken = b.completed ?? b.started;
        copy.expires = b.expires ?? copy.expires;
      }
    }
    copies.push(copy);
  }
  const own = new Set(volumes);
  const demandSnapshotTimes = [...new Set(snapshots.filter(x => x.request && x.ready && own.has(x.volume)).map(x => x.created ?? ''))].filter(Boolean).sort().reverse();
  return { copies, recoveries, demandSnapshotTimes };
}

/** The folder of the requests of a cluster: its namespace prefix without the last dash ("cluster" without prefix). */
export const requestsDir = (base: string, prefix: string) => `${base.replace(/\/+$/, '')}/${prefix.replace(/-$/, '') || 'cluster'}`;

/** <application>-<yyyymmddhhmmss>-<s|b|r>: unique per second, and short enough to name the objects it creates. */
export function requestId(app: string, kind: Request['kind'], now: Date): string {
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  return `${app.slice(0, 32).replace(/-+$/, '')}-${stamp}-${kind[0]}`;
}

const reasonOf = (body: any): string => {
  const reason = typeof body?.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim() : '';
  if (!reason) throw new ProtectionError('Write the reason.');
  if (reason.length > 120) throw new ProtectionError('The reason is too long (120 characters at most).');
  return reason;
};

/**
 * What the form of a copy sends, checked against what the chart allows. A backup may choose its store: `second` only
 * when the cluster has a second store (`hasSecond`), and it is the only one answered (the main store is no field).
 */
export function readCopyAsk(body: unknown, requests: Requests, hasSecond = false): { kind: CopyKind; reason: string; keepDays: number; databaseDump: boolean; store?: 'second' } {
  const b = (body ?? {}) as any;
  if (b.kind !== 'snapshot' && b.kind !== 'backup') throw new ProtectionError('Choose a snapshot or a backup.');
  const kind: CopyKind = b.kind;
  const days = requests.keep[kind] ?? [];
  if (!Number.isInteger(b.keepDays) || !days.includes(b.keepDays)) throw new ProtectionError(`A ${kind} on demand is kept ${days.join(', ')} days.`);
  if (b.store !== undefined && b.store !== 'main' && b.store !== 'second') throw new ProtectionError('Choose the main store or the second store.');
  const second = b.store === 'second';
  if (second && kind !== 'backup') throw new ProtectionError('Only a backup goes to a store.');
  if (second && !hasSecond) throw new ProtectionError('This cluster has no second backup store.');
  return { kind, reason: reasonOf(b), keepDays: b.keepDays, databaseDump: kind === 'backup' && b.databaseDump === true, ...(second ? { store: 'second' as const } : {}) };
}

/**
 * What the form of a recovery sends: where (a copy next to the application, or the application itself), from what
 * (a backup; in place also a snapshot taken on demand) and why. In place asks for the name of the application.
 */
export function readRecoveryAsk(body: unknown, app: string): { place: Place; backup?: string; snapshot?: string; reason: string } {
  const b = (body ?? {}) as any;
  const place = placeOf(b.place);
  if (b.place !== undefined && b.place !== 'here' && b.place !== 'copy') throw new ProtectionError('Recover as a copy or in place.');
  if (place === 'here' && b.confirm !== app) throw new ProtectionError(`Write ${app} to confirm that its data go back.`);
  if (place === 'here' && b.snapshot !== undefined) {
    if (b.backup !== undefined) throw new ProtectionError('Choose one thing to recover from.');
    return { place, snapshot: readRequestId(b.snapshot), reason: reasonOf(b) };
  }
  if (typeof b.backup !== 'string' || !BACKUP_NAME.test(b.backup)) throw new ProtectionError(place === 'here' ? 'Choose the backup or the snapshot to go back to.' : 'Choose the backup to recover.');
  return { place, backup: b.backup, reason: reasonOf(b) };
}

export function readRequestId(id: unknown): string {
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) throw new ProtectionError('That is not a request.');
  return id;
}

/** The file of a request: a ConfigMap Argo CD applies to the namespace of protection-oneke. */
export function requestFile(r: Request): string {
  if (!REQUEST_ID.test(r.id) || !APP.test(r.app)) throw new ProtectionError('The request cannot be named.');
  const request = JSON.stringify(r, null, 2);
  return [
    `# ${r.kind} of ${r.app}, asked for from the console. Removing this file undoes it (protection-requests/README.md).`,
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    `  name: request-${r.id}`,
    '  labels:',
    `    ${REQUEST_LABEL}: ${r.id}`,
    `    refresquito.io/protection-app: ${r.app}`,
    'data:',
    '  request.json: |',
    ...request.split('\n').map(l => `    ${l}`),
    '',
  ].join('\n');
}

const KIND_TITLE: Record<Request['kind'], string> = { snapshot: 'Snapshot', backup: 'Backup', recover: 'Recover' };

/** The pull request that asks for a copy or a recovery: its file, and the expired files of the application it removes. */
export function requestChange(r: Request, dir: string, expired: string[], requests: Requests) {
  const inPlace = [
    `**The application itself goes back** to ${r.snapshot ? `the snapshot taken on demand \`${r.snapshot}\`` : `the backup \`${r.backup}\``}: what was written after that moment is lost.`,
    `It is stopped for a few minutes (its Argo CD application is paused meanwhile) and started again. A copy of the data of now is taken first and kept ${requests.recoveredDays} days.`,
  ];
  const asCopy = [`Brings the backup \`${r.backup}\` back as a copy next to the application (\`…-recovered\`): the application in use is not touched.`, `The copy has no public address and is deleted after ${requests.recoveredDays} days.`];
  const recovery = r.place === 'here' ? inPlace : asCopy;
  const lines =
    r.kind === 'recover'
      ? recovery
      : [
          r.kind === 'snapshot' ? 'A Longhorn snapshot of each of its volumes, on the disk of the cluster.' : `A Velero backup of its volumes and definitions, in the ${r.store === 'second' ? 'second backup store' : 'backup store'}${r.databaseDump ? ', with a dump of each PostgreSQL written just before' : ''}.`,
          `Kept ${r.keepDays} days, then deleted on its own.`,
        ];
  return {
    title: r.kind === 'recover' ? `Recover ${r.app} ${r.place === 'here' ? 'in place' : 'as a copy'}: ${r.reason}` : `${KIND_TITLE[r.kind]} of ${r.app}: ${r.reason}`,
    body: [
      `Asked for from the console (Data continuity of the application) by ${r.askedBy ?? 'a user of the console'}.`,
      '',
      ...lines,
      '',
      'Nothing happens until this is merged: Argo CD then applies the request and it is carried out within a few minutes.',
      ...(expired.length ? ['', `Also removes ${expired.length} request${expired.length === 1 ? '' : 's'} of this application that already expired.`] : []),
    ].join('\n'),
    files: [{ path: `${dir}/${r.id}.yaml`, text: requestFile(r) as string | null }, ...expired.map(id => ({ path: `${dir}/${id}.yaml`, text: null as string | null }))],
  };
}

const DELETED: Record<Request['kind'], string> = { snapshot: 'its snapshots are deleted', backup: 'its backup is deleted from the store', recover: 'its namespace is deleted' };

/** The pull request that deletes a copy or a recovered copy: its file leaves the repository. */
export function deleteChange(r: Request, dir: string, by: string) {
  const recovered = r.place === 'here' ? `the record of the recovery in place of ${r.app}` : `the recovered copy of ${r.app}`;
  const what = r.kind === 'recover' ? recovered : `the ${r.kind} on demand of ${r.app}`;
  return {
    title: `Delete ${what}: ${r.reason}`,
    body: [`Asked for from the console (Data continuity of the application) by ${by}.`, '', `Removes the request \`${r.id}\`. Once merged, ${DELETED[r.kind]}.`].join('\n'),
    files: [{ path: `${dir}/${r.id}.yaml`, text: null as string | null }],
  };
}

/** The requests of an application that no longer keep anything (expired, deleted, or refused over a day ago). */
export function spentRequests(app: string, requests: Request[], statuses: Record<string, RequestStatus>, now = new Date()): string[] {
  return requests
    .filter(r => r.app === app)
    .filter(r => {
      const s = statuses[r.id];
      if (!s) return false;
      return s.state === 'expired' || s.state === 'deleted' || (s.state === 'failed' && now.getTime() - new Date(s.at ?? 0).getTime() > 86_400_000);
    })
    .map(r => r.id);
}
