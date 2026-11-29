import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useState } from 'react';
import type { Tone } from './components/ui';

/**
 * The client of /api/app-secrets (packages/backend appSecrets.ts): the tab Secrets of an application. The list never
 * carries a value; one value is asked for at a time, with a reason, and the page forgets it when it hides it.
 */

export type Origin = 'generated' | 'store' | 'certificate' | 'chart' | 'hand';
export type SecretState = 'ok' | 'old' | 'unused' | 'unsynced';
export type Use = { workload: string; kind: string; how: 'env' | 'file' | 'pull'; as?: string };
export type AppSecret = {
  name: string;
  type: string;
  role?: string;
  origin: Origin;
  source?: string;
  external?: string;
  refresh?: string;
  keys: Array<{ name: string; uses: Use[] }>;
  usedBy: Array<{ workload: string; kind: string }>;
  changed?: string;
  days?: number;
  state: SecretState;
  message?: string;
  /** who may see its values: the owners of the application, or only the administrators of the portal */
  shows: 'owners' | 'admins';
};
export type SecretView = { at: string; user: string; namespace: string; secret: string; key: string; reason: string; result: 'shown' | 'refused' };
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
};
export type Shown = { value: string; binary: boolean; at: string; seconds: number };

export const STATE_TONE: Record<SecretState, Tone> = { ok: 'pos', old: 'warn', unused: 'warn', unsynced: 'neg' };
export const ORIGIN_TONE: Record<Origin, Tone> = { generated: 'info', store: 'neu', certificate: 'neu', chart: 'neu', hand: 'warn' };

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
    oldest,
    shown: d.views.filter(v => v.result === 'shown').length,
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
  return { ...state, reload, show };
}
