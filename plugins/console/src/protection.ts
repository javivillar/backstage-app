/**
 * Data continuity of the applications (backend plugin protection of packages/backend): Longhorn snapshots and
 * Velero backups by protection plan. Types of GET /api/protection, the hook that reads it and what the pages share.
 */
import { configApiRef, discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useState } from 'react';
import type { Tone } from './components/ui';

export type Plan = {
  title?: string;
  description?: string;
  snapshot?: { cron: string; retain: number };
  backup?: { cron: string; ttl: string };
  weekly?: { cron: string; ttl: string };
  volumes?: boolean;
};
/** `second`: a second store next to the main one (empty when the cluster has one store); `next`: the same, as older charts say it */
export type Store = { kind: string; url: string; bucket: string; region?: string; inCluster: boolean; second?: { kind?: string; url?: string; bucket?: string; region?: string; inCluster?: boolean; location?: string }; next?: { url?: string; bucket?: string }; phase?: string; validated?: string; message?: string };
export type Backup = { name: string; schedule?: string; location?: string; phase: string; started?: string; completed?: string; expires?: string; errors: number; warnings: number; bytes: number; withVolumes: boolean; /** the request that asked for it, when it was taken on demand */ request?: string };
export type Volume = { name: string; volume?: string; bytes: number; storageClass?: string; snapshots: number; snapshotBytes: number; lastSnapshot?: string };
export type AppState = 'ok' | 'late' | 'failed' | 'never' | 'noplan' | 'store';
export type App = {
  app: string;
  namespace: string;
  plan: string;
  holdsStore: boolean;
  state: AppState;
  lateHours?: number;
  volumes: Volume[];
  volumeBytes: number;
  snapshotBytes: number;
  lastSnapshot?: string;
  snapshotTimes: string[];
  lastBackup?: string;
  backupBytes: number;
  backups: Backup[];
  /** the copies asked for on demand that are kept (absent: a backend before copies on demand) */
  copies?: Copy[];
  recoveries?: Recovery[];
  /** when its snapshots on demand were taken: some of snapshotTimes */
  demandSnapshotTimes?: string[];
};

/** waiting: its pull request was accepted and the platform has not started yet */
export type CopyState = 'waiting' | 'running' | 'ready' | 'failed';
export type CopyKind = 'snapshot' | 'backup';
/** A copy asked for on demand, by pull request: a Longhorn snapshot of the volumes or a Velero backup. */
export type Copy = {
  id: string;
  kind: CopyKind;
  reason: string;
  by?: string;
  asked: string;
  taken?: string;
  expires?: string;
  keepDays: number;
  databaseDump: boolean;
  bytes: number;
  state: CopyState;
  message?: string;
  /** the Velero backup, when the kind is backup */
  backup?: string;
};
/** A backup brought back as a copy next to the application, in the namespace `target`. */
/** place: a copy next to the application, or the application itself (`step` while it runs: before, stop, data, start) */
export type Recovery = { id: string; place?: 'copy' | 'here'; backup: string; snapshot?: string; from?: string; target: string; reason: string; by?: string; asked: string; expires?: string; state: CopyState; step?: string; message?: string };
/** What the chart allows of copies on demand; absent when protection-oneke of the cluster does not take them yet. */
export type Requests = { limit: number; keep: { snapshot: number[]; backup: number[] }; recoveredDays: number; path: string };
export type CopyAsk = { kind: CopyKind; reason: string; keepDays: number; databaseDump: boolean; /** a backup: the store it goes to (the main one when absent) */ store?: 'main' | 'second' };
/** in place (`here`) from a backup or from the request of a snapshot; `confirm` is the name of the application */
export type RecoveryAsk = { place: 'copy' | 'here'; backup?: string; snapshot?: string; reason: string; confirm?: string };
export type RequestAnswer = { pull: { number: number; url: string }; id?: string };
/** What a page needs to ask for copies and recoveries: each one opens a pull request. */
export type OnDemandActions = {
  askCopy: (app: string, ask: CopyAsk) => Promise<RequestAnswer>;
  deleteCopy: (app: string, id: string) => Promise<RequestAnswer>;
  askRecovery: (app: string, ask: RecoveryAsk) => Promise<RequestAnswer>;
  reload: () => void;
};

export const COPY_TONE: Record<CopyState, Tone> = { waiting: 'neu', running: 'info', ready: 'pos', failed: 'neg' };
/** The days a new copy is kept unless another is chosen: a week for a snapshot, a month for a backup, when allowed. */
export function defaultKeep(kind: CopyKind, choices: number[]): number {
  const wanted = kind === 'snapshot' ? 7 : 30;
  if (choices.includes(wanted)) return wanted;
  return choices[Math.floor((choices.length - 1) / 2)] ?? wanted;
}
/** The backups an application can be recovered from: completed, with the data of its volumes; newest first. */
export const recoverable = (app: Pick<App, 'backups'>) =>
  app.backups.filter(b => b.phase === 'Completed' && b.withVolumes).sort((a, b) => (b.completed ?? b.started ?? '').localeCompare(a.completed ?? a.started ?? ''));

export type Protection = { available: boolean; reason?: string; store?: Store; plans: Record<string, Plan>; apps: App[]; may: boolean; groups: string[]; repo: string; path: string; url: string; requests?: Requests };
export type PlanAnswer = { pull: { number: number; url: string }; version: string; changed: Array<{ app: string; from: string; to: string }> };

export const STATE_TONE: Record<AppState, Tone> = { ok: 'pos', late: 'neg', failed: 'neg', never: 'warn', noplan: 'warn', store: 'warn' };
export function planTone(plan: string): Tone {
  if (plan === 'none') return 'warn';
  return plan === 'critical' ? 'info' : 'neu';
}

const GIB = 2 ** 30;
/** "1,6 GiB", "310 MiB"; "—" for nothing */
export function size(bytes: number | undefined, lang: string): string {
  if (!bytes) return '—';
  const [v, unit] = bytes >= GIB ? [bytes / GIB, 'GiB'] : [bytes / 2 ** 20, 'MiB'];
  return `${v.toLocaleString(lang, { maximumFractionDigits: v >= 100 ? 0 : 1 })} ${unit}`;
}

/** "today 02:04", "yesterday 02:04", "3 days ago", or the date */
export function when(iso: string | undefined, t: (k: string, v?: Record<string, string | number>) => string, lang: string, now = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const day = (x: Date) => Math.floor((x.getTime() - x.getTimezoneOffset() * 60_000) / 86_400_000);
  const days = day(now) - day(d);
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (days <= 0) return t('dp.when.today', { time });
  if (days === 1) return t('dp.when.yesterday', { time });
  if (days < 7) return t('dp.when.days', { n: days });
  return d.toLocaleDateString(lang);
}

/** a cron line in words, for the schedules the chart uses; the line itself when it is another */
export function schedule(cron: string | undefined, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (!cron) return t('dp.cron.none');
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} UTC`;
  if (dom !== '*' || mon !== '*') return cron;
  const every = /^\*\/(\d+)$/.exec(h ?? '');
  if (every && dow === '*') return t('dp.cron.hours', { n: every[1] });
  if (!/^\d+$/.test(h ?? '') || !/^\d+$/.test(m ?? '')) return cron;
  if (dow === '*') return t('dp.cron.daily', { time });
  if (/^[0-6]$/.test(dow ?? '')) return t('dp.cron.weekly', { time, day: t(`dp.day.${dow}`) });
  return cron;
}

/** "336h" -> days kept */
export const keptDays = (ttl: string | undefined) => {
  const m = /^(\d+)h/.exec(ttl ?? '');
  return m ? Math.round(Number(m[1]) / 24) : undefined;
};

export type ProtectionPrices = { snapshot?: number; backup?: number; currency: string };
/** what the snapshots and the backups of an application cost a month; undefined without prices */
export function monthlyCost(app: Pick<App, 'snapshotBytes' | 'backupBytes'>, p: ProtectionPrices) {
  if (p.snapshot === undefined && p.backup === undefined) return undefined;
  const snapshots = (app.snapshotBytes / GIB) * (p.snapshot ?? 0);
  const backups = (app.backupBytes / GIB) * (p.backup ?? 0);
  return { snapshots, backups, total: snapshots + backups };
}

export function useProtectionPrices(): ProtectionPrices {
  const config = useApi(configApiRef);
  return {
    snapshot: config.getOptionalNumber('opencost.pricing.protection.snapshotPerGiBMonth'),
    backup: config.getOptionalNumber('opencost.pricing.protection.backupPerGiBMonth'),
    currency: config.getOptionalString('opencost.currency') ?? 'EUR',
  };
}

export function useProtection() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; data?: Protection; error?: string }>({ loading: true });
  // read again after an action; what was read stays on the page meanwhile
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(await discovery.getBaseUrl('protection'));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
      return body as Protection;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState(s => (asked > 0 && s.data ? s : { loading: false, error: (e as Error).message })),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, asked]);
  const send = useCallback(
    async <A,>(path: string, method: 'POST' | 'DELETE', payload?: unknown): Promise<A> => {
      const res = await fetch(`${await discovery.getBaseUrl('protection')}${path}`, {
        method,
        ...(payload === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
      return body as A;
    },
    [discovery, fetch],
  );
  const post = useCallback((changes: Record<string, string>) => send<PlanAnswer>('/plans', 'POST', { changes }), [send]);
  const askCopy = useCallback((app: string, ask: CopyAsk) => send<RequestAnswer>(`/apps/${encodeURIComponent(app)}/copies`, 'POST', ask), [send]);
  const deleteCopy = useCallback((app: string, id: string) => send<RequestAnswer>(`/apps/${encodeURIComponent(app)}/copies/${encodeURIComponent(id)}`, 'DELETE'), [send]);
  const askRecovery = useCallback((app: string, ask: RecoveryAsk) => send<RequestAnswer>(`/apps/${encodeURIComponent(app)}/recoveries`, 'POST', ask), [send]);
  const reload = useCallback(() => setAsked(n => n + 1), []);
  return { ...state, post, askCopy, deleteCopy, askRecovery, reload };
}
