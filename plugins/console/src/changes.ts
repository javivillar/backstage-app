import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useState } from 'react';
import type { Tone } from './components/ui';

/**
 * The register of changes of a console (backend plugin changes): every pull request that changed the platform, who
 * asked for it, who approved it and whether it is in service; and what reached the main branch without one.
 * GET /api/changes?scope=platform|cluster|portal → { changes, repos, argo, ... }.
 */
export type Scope = 'platform' | 'cluster' | 'portal';
export type ChangeType = 'standard' | 'normal' | 'emergency';
export type ChangeState = 'waiting' | 'checking' | 'failing' | 'conflict' | 'merged' | 'applied' | 'pending' | 'unapplied' | 'cancelled' | 'direct';
export type ChangeFile = { path: string; additions: number; deletions: number };
export type Change = {
  id: string;
  repo: string;
  number?: number;
  sha?: string;
  url: string;
  title: string;
  asked: string;
  kind: string;
  type: ChangeType;
  via?: string;
  affects: string[];
  askedBy: string;
  askedInPortal: boolean;
  reviewers: string[];
  approvedBy?: string;
  approvedAt?: string;
  closedAt?: string;
  draft: boolean;
  checks: 'passed' | 'failed' | 'running' | 'none';
  state: ChangeState;
  applied?: { apps: string[]; at?: string };
  /** a change of the platform: the commit the host is at, and why it is not applied */
  host?: { commit: string; reason?: 'behind' | 'error' | 'segregation' | 'cluster' | 'clusterPending' };
  same: boolean;
  unreviewed: boolean;
  files: ChangeFile[];
  changedFiles: number;
  additions: number;
  deletions: number;
};
export type Register = { scope: Scope; days: number; readAt: string; cluster?: string; argo: boolean; host?: { commit: string; at?: string; error?: string }; repos: Array<{ repo: string; ok: boolean; error?: string }>; changes: Change[] };

export const STATE_TONE: Record<ChangeState, Tone> = { waiting: 'info', checking: 'info', failing: 'neg', conflict: 'warn', merged: 'pos', applied: 'pos', pending: 'warn', unapplied: 'neg', cancelled: 'neu', direct: 'neg' };
export const TYPE_TONE: Record<ChangeType, Tone> = { standard: 'info', normal: 'neu', emergency: 'neg' };

export const isOpen = (c: Pick<Change, 'state'>) => c.state === 'waiting' || c.state === 'checking' || c.state === 'failing' || c.state === 'conflict';
/** approved (merged) but not in service: Argo CD is behind, or the application differs from Git */
export const notApplied = (c: Pick<Change, 'state'>) => c.state === 'pending' || c.state === 'unapplied';
/** in service as far as it is known: applied, or merged where nothing says more */
export const isDone = (c: Pick<Change, 'state'>) => c.state === 'applied' || c.state === 'merged';

export type Filter = 'all' | 'open' | 'done' | 'notApplied' | 'same' | 'outside';
export const FILTERS: Filter[] = ['all', 'open', 'done', 'notApplied', 'same', 'outside'];
const FILTER: Record<Filter, (c: Change) => boolean> = {
  all: () => true,
  open: isOpen,
  done: isDone,
  notApplied,
  same: c => c.same,
  outside: c => c.state === 'direct',
};
export const countOf = (changes: Change[], f: Filter) => changes.filter(FILTER[f]).length;

/** <repo> #<number>, or <repo> and the first characters of the commit. */
export const refOf = (c: Pick<Change, 'repo' | 'number' | 'sha'>) => (c.number ? `${c.repo} #${c.number}` : `${c.repo} · ${(c.sha ?? '').slice(0, 7)}`);

/** The changes of a filter and a kind whose texts hold every word typed. */
export function shown(changes: Change[], filter: Filter, kind: string, text: string): Change[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return changes.filter(c => {
    if (!FILTER[filter](c) || (kind && c.kind !== kind)) return false;
    if (!words.length) return true;
    const hay = [c.title, refOf(c), c.askedBy, c.approvedBy ?? '', ...c.reviewers, ...c.affects, c.kind].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

/** The kinds present, the most frequent first. */
export function kindsOf(changes: Change[]): string[] {
  const n = new Map<string, number>();
  for (const c of changes) n.set(c.kind, (n.get(c.kind) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}

export type DayTone = 'done' | 'open' | 'bad';
export function dayTone(c: Pick<Change, 'state'>): DayTone {
  if (isOpen(c)) return 'open';
  return c.state === 'direct' || notApplied(c) ? 'bad' : 'done';
}
/** One entry for each of the last `days` days (oldest first) with the changes asked for that day, by tone. */
export function daysOf(changes: Change[], days: number, now: Date): Array<{ date: Date; weekend: boolean; done: number; open: number; bad: number }> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const out = Array.from({ length: days }, (_, i) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return { date, weekend: date.getDay() === 0 || date.getDay() === 6, done: 0, open: 0, bad: 0 };
  });
  for (const c of changes) {
    const d = new Date(c.asked);
    const i = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - start.getTime()) / 86_400_000);
    if (i >= 0 && i < days) out[i][dayTone(c)] += 1;
  }
  return out;
}

export type StepState = 'done' | 'now' | 'bad' | 'skipped' | 'todo';
export type Step = { id: 'asked' | 'checks' | 'reviewed' | 'approved' | 'applied'; state: StepState };
/** The path of a change: asked, checks, reviewed, approved, applied; where it stands and what was skipped. */
export function stepsOf(c: Change): Step[] {
  const direct = c.state === 'direct';
  const cancelled = c.state === 'cancelled';
  const merged = !!c.approvedBy;
  const pick = <T,>(cases: Array<[boolean, T]>, other: T) => cases.find(([on]) => on)?.[1] ?? other;
  const checks = pick<StepState>([[direct, 'skipped'], [c.checks === 'failed', 'bad'], [c.checks === 'running', 'now'], [c.checks === 'passed', 'done'], [merged, 'skipped']], 'todo');
  const reviewed = pick<StepState>([[c.reviewers.length > 0, 'done'], [direct || merged, 'skipped']], 'todo');
  const approved = pick<StepState>([[merged, 'done'], [direct, 'skipped'], [c.state === 'conflict', 'bad'], [c.state === 'waiting', 'now']], 'todo');
  const applied = pick<StepState>([[c.state === 'applied' || direct, 'done'], [c.state === 'unapplied', 'bad'], [c.state === 'pending', 'now'], [cancelled, 'todo']], 'todo');
  return [{ id: 'asked', state: 'done' }, { id: 'checks', state: checks }, { id: 'reviewed', state: reviewed }, { id: 'approved', state: approved }, { id: 'applied', state: applied }];
}

const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** The register as CSV, for the evidence of an audit. */
export function toCsv(changes: Change[]): string {
  const head = ['asked', 'repository', 'reference', 'title', 'kind', 'type', 'affects', 'asked by', 'reviewed by', 'approved by', 'approved', 'state', 'applied', 'same person', 'url'];
  const rows = changes.map(c => [c.asked, c.repo, c.number ? `#${c.number}` : (c.sha ?? ''), c.title, c.kind, c.type, c.affects.join(' '), c.askedBy, c.reviewers.join(' '), c.approvedBy ?? '', c.approvedAt ?? '', c.state, c.applied?.at ?? '', c.same ? 'yes' : 'no', c.url]);
  return [head, ...rows].map(r => r.map(cell).join(',')).join('\n');
}

/** The register of a console; reload() asks the backend to read GitHub and Argo CD again. */
export function useChanges(scope: Scope): { loading: boolean; data?: Register; error?: string; reload: () => void } {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; data?: Register; error?: string }>({ loading: true });
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true }));
    (async () => {
      const res = await fetch(`${await discovery.getBaseUrl('changes')}?scope=${scope}${asked > 0 ? '&fresh=1' : ''}`);
      const body = (await res.json().catch(() => ({}))) as Register & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `${res.status} ${res.statusText}`);
      return body;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState(s => ({ loading: false, data: s.data, error: (e as Error).message })),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, scope, asked]);
  const reload = useCallback(() => setAsked(n => n + 1), []);
  return { ...state, reload };
}
