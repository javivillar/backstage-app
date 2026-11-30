import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useState } from 'react';
import type { Tone } from './components/ui';

/**
 * The client of /api/app-secrets (packages/backend appSecrets.ts): the tab Secrets of an application. The list never
 * carries a value; one value is asked for at a time, with a reason, and the page forgets it when it hides it.
 */

export type Origin = 'generated' | 'store' | 'certificate' | 'chart' | 'hand' | 'declared';
export type SecretState = 'ok' | 'old' | 'unused' | 'unsynced' | 'waiting';
export type DeclaredWorkload = { role: string; kind: string; name: string };
export type Use = { workload: string; kind: string; how: 'env' | 'file' | 'pull'; as?: string };
export type AppSecret = {
  name: string;
  type: string;
  role?: string;
  origin: Origin;
  source?: string;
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
  shows: 'owners' | 'admins';
  /** a secret the application declares: its short name, what it is for and the workloads that read it */
  declared?: { name: string; description: string; workloads: DeclaredWorkload[] };
};
/** key: the name of the value; '*' for a whole secret (removed) */
export type SecretView = { at: string; user: string; namespace: string; secret: string; key: string; reason: string; action: 'shown' | 'set' | 'removed'; result: 'done' | 'refused' | 'failed' };
/** What the chart of the instance takes of secrets of the application's own; absent with a chart that takes none. */
export type Declaring = {
  app: string;
  stage: string;
  release: string;
  /** names a secret may not take */
  reserved: string[];
  /** the roles of the workloads that may read one (python: api, web; spring: each service and web) */
  workloads: string[];
  /** the ones that read a secret that names none */
  defaultWorkloads: string[];
  /** how a value name may not start: the variables the platform sets */
  reservedKeyPrefixes: string[];
  /** the names declared already */
  names: string[];
  mayDeclare: boolean;
  maySet: boolean;
  repo: string;
  file: string;
  url: string;
  valueMax: number;
};
export type AppSecrets = {
  available: boolean;
  /** why not: Backstage outside a cluster, no Role in the namespace, or no such namespace */
  why?: 'no-cluster' | 'not-allowed' | 'no-namespace';
  namespace: string;
  secrets: AppSecret[];
  views: SecretView[];
  warnings: string[];
  may: boolean;
  /** an administrator of the portal: may also see the credentials of the platform */
  admin: boolean;
  groups: string[];
  owner?: string;
  recorded: boolean;
  production: boolean;
  oldDays: number;
  listedDays: number;
  reason: { min: number; max: number };
  declared?: Declaring;
};
export type DeclareAsk = { name: string; description: string; keys: string[]; workloads: string[] };
export type Pull = { number: number; url: string };
export type SetDone = { at: string; created: boolean; restarted: string[]; notRestarted: string[] };
export type RemoveDone = { deleted: boolean; pull?: Pull; holding: string[]; unchecked: string[] };
export type Shown = { value: string; binary: boolean; at: string; seconds: number };

export const STATE_TONE: Record<SecretState, Tone> = { ok: 'pos', old: 'warn', unused: 'warn', unsynced: 'neg', waiting: 'warn' };
export const ORIGIN_TONE: Record<Origin, Tone> = { generated: 'info', store: 'neu', certificate: 'neu', chart: 'neu', hand: 'warn', declared: 'pos' };

export const DECLARED_NAME = /^[a-z][a-z0-9-]{0,29}[a-z0-9]$/;
export const DECLARED_KEY = /^[A-Z][A-Z0-9_]{0,62}$/;
/** What is typed as the name of a value, the way an environment variable is written: `maps api-key` → `MAPS_API_KEY`. */
export const keyName = (typed: string) => typed.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_');

/** A value name that starts like a variable the platform sets: the chart refuses it. */
export const reservedKey = (key: string, prefixes: string[]) => prefixes.some(p => p && key.startsWith(p));

/** What is wrong with a declaration before it is asked for (the backend checks it again): the key of its message. */
export function declareFault(ask: DeclareAsk, d: Pick<Declaring, 'reserved' | 'names' | 'reservedKeyPrefixes'>): string | undefined {
  if (!DECLARED_NAME.test(ask.name)) return 'sx.own.fault.name';
  if (d.reserved.includes(ask.name)) return 'sx.own.fault.reserved';
  if (d.names.includes(ask.name)) return 'sx.own.fault.taken';
  if (!ask.description.trim()) return 'sx.own.fault.what';
  if (!ask.keys.length) return 'sx.own.fault.keys';
  if (ask.keys.some(k => !DECLARED_KEY.test(k))) return 'sx.own.fault.key';
  if (ask.keys.some(k => reservedKey(k, d.reservedKeyPrefixes))) return 'sx.own.fault.prefix';
  if (!ask.workloads.length) return 'sx.own.fault.workloads';
  return undefined;
}

export type Filter = 'all' | 'bad' | Origin;

/** The secrets a filter and a search leave: the search looks at the secret, its values and who reads it. */
export function filterSecrets(secrets: AppSecret[], filter: Filter, query: string): AppSecret[] {
  const q = query.trim().toLowerCase();
  return secrets.filter(s => {
    if (filter === 'bad' ? s.state === 'ok' : filter !== 'all' && s.origin !== filter) return false;
    return !q || [s.name, ...s.keys.map(k => k.name), ...s.usedBy.map(u => u.workload)].some(x => x.toLowerCase().includes(q));
  });
}

/** The figures of the strip. */
export function figures(d: Pick<AppSecrets, 'secrets' | 'views'>) {
  const oldest = d.secrets.filter(s => s.days !== undefined).sort((a, b) => b.days! - a.days!)[0];
  return {
    secrets: d.secrets.length,
    values: d.secrets.reduce((n, s) => n + s.keys.length, 0),
    used: d.secrets.filter(s => s.usedBy.length > 0).length,
    bad: d.secrets.filter(s => s.state !== 'ok').length,
    generated: d.secrets.filter(s => s.origin === 'generated').length,
    declared: d.secrets.filter(s => s.origin === 'declared').length,
    oldest,
    // the values shown or set (not the attempts refused or failed)
    shown: d.views.filter(v => v.result === 'done').length,
  };
}

/** How the uses of a value read, the same use by several workloads said once: [how, as, workloads]. */
export function groupUses(uses: Use[]): Array<{ how: Use['how']; as?: string; workloads: string[] }> {
  const out = new Map<string, { how: Use['how']; as?: string; workloads: string[] }>();
  for (const u of uses) {
    const k = `${u.how}/${u.as ?? ''}`;
    const g = out.get(k) ?? { how: u.how, as: u.as, workloads: [] };
    if (!g.workloads.includes(u.workload)) g.workloads.push(u.workload);
    out.set(k, g);
  }
  return [...out.values()];
}

/** `user:default/javi` as `javi`. */
export const person = (ref: string) => ref.split('/').pop() ?? ref;

export function useAppSecrets(entityRef: string) {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; data?: AppSecrets; error?: string }>({ loading: true });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(`${await discovery.getBaseUrl('app-secrets')}?entity=${encodeURIComponent(entityRef)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
      return body as AppSecrets;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState(s => ({ loading: false, data: s.data, error: (e as Error).message })),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, entityRef, turn]);
  const reload = useCallback(() => setTurn(n => n + 1), []);
  const show = useCallback(
    async (secret: string, key: string, reason: string): Promise<Shown> => {
      const res = await fetch(`${await discovery.getBaseUrl('app-secrets')}/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: entityRef, secret, key, reason }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
      return body as Shown;
    },
    [discovery, fetch, entityRef],
  );
  const send = useCallback(
    async <R,>(method: string, path: string, body?: Record<string, unknown>): Promise<R> => {
      const res = await fetch(`${await discovery.getBaseUrl('app-secrets')}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: entityRef, ...body }) } : {}),
      });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((answer as { error?: string }).error ?? `${res.status} ${res.statusText}`);
      return answer as R;
    },
    [discovery, fetch, entityRef],
  );
  /** asks for the pull request that declares a secret */
  const declare = useCallback((ask: DeclareAsk) => send<{ pull: Pull }>('POST', '/declared', ask), [send]);
  /** sets one value of a declared secret in this stage; the value goes once and is not kept here */
  const setValue = useCallback(
    (name: string, key: string, value: string, reason: string, restart: boolean) => send<SetDone>('PUT', `/declared/${encodeURIComponent(name)}/values/${encodeURIComponent(key)}`, { value, reason, restart }),
    [send],
  );
  /** deletes the value of this stage and asks for the pull request that removes the declaration */
  const remove = useCallback((name: string) => send<RemoveDone>('DELETE', `/declared/${encodeURIComponent(name)}?entity=${encodeURIComponent(entityRef)}`), [send, entityRef]);
  return { ...state, reload, show, declare, setValue, remove };
}
