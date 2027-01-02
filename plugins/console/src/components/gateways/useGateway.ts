import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { changedTexts, type CheckAnswer, type Edit, type Gateway, type GatewaysAnswer, type GwFiles, liveFiles, lost, outdated, partsOf, play } from '../../gateways';
import { useClusterGet } from '../../namespace';

export type SentLogin = { app: string; pull?: { number: number; url: string }; why?: string };
export type Sent = { pull: { number: number; url: string }; logins: SentLogin[] };

/** Asks the backend about the gateways; throws its reason, with the problems of the files in it. */
export function useGatewaysApi() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  return useCallback(
    async <T,>(path: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${await discovery.getBaseUrl('cluster')}/infra/gateways${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = Object.entries((answer.problems ?? {}) as Record<string, string[]>).flatMap(([p, l]) => l.map(x => `${p}: ${x}`));
        throw new Error([answer.error ?? `${res.status} ${res.statusText}`, ...why.slice(0, 5)].join(' '));
      }
      return answer as T;
    },
    [discovery, fetch],
  );
}

export type Verdict = { state: 'none' | 'checking' | 'done' | 'failed'; answer?: CheckAnswer; error?: string };
const AGAIN = 10_000;
/** What the backend thinks of these files, asked a moment after the last change of them, and again while it does not answer. */
export function useCheck(id: string, texts: Record<string, string>): Verdict {
  const ask = useGatewaysApi();
  const key = JSON.stringify(texts);
  const none = key === '{}';
  const [done, setDone] = useState<{ key: string; answer?: CheckAnswer; error?: string }>();
  useEffect(() => {
    if (none) return undefined;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => {
      ask<CheckAnswer>('/check', { id, files: JSON.parse(key) }).then(
        answer => !gone && setDone({ key, answer }),
        e => {
          if (gone) return;
          setDone({ key, error: (e as Error).message });
          timer = setTimeout(run, AGAIN);
        },
      );
    };
    timer = setTimeout(run, 400);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [ask, id, key, none]);
  if (none) return { state: 'none' };
  if (done?.key !== key) return { state: 'checking' };
  return done.error ? { state: 'failed', error: done.error } : { state: 'done', answer: done.answer };
}

const DRAFT = 'refresquito.gateways.draft.';
const readDraft = (id: string): Edit[] => {
  try {
    const l = JSON.parse(sessionStorage.getItem(DRAFT + id) ?? '[]');
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
};

function keepDraft(id: string, edits: Edit[]) {
  try {
    if (edits.length) sessionStorage.setItem(DRAFT + id, JSON.stringify(edits));
    else sessionStorage.removeItem(DRAFT + id);
  } catch {
    // no storage, or full: the edits last while the page is open
  }
}

/** The edits in preparation of one gateway: kept in this tab of the browser until they are asked for. */
function useDraft(id: string) {
  const [edits, setEdits] = useState<Edit[]>(() => readDraft(id));
  useEffect(() => keepDraft(id, edits), [edits, id]);
  const discard = () => {
    setEdits([]);
    // the page may be gone by now (sent, and then another gateway): the effect would not run
    keepDraft(id, []);
  };
  return { edits, add: (e: Edit) => setEdits(l => [...l, e]), undo: (i: number) => setEdits(l => l.filter((_, j) => j !== i)), discard };
}

export type Tab = 'routes' | 'access' | 'coraza' | 'clients' | 'plugins' | 'certificates' | 'file' | 'history';
export const TABS: Tab[] = ['routes', 'access', 'coraza', 'clients', 'plugins', 'certificates', 'file', 'history'];
export type Doing = 'route' | 'source' | 'waf' | 'exception' | 'block' | 'client' | 'plugin' | 'review';
const DOING: Doing[] = ['route', 'source', 'waf', 'exception', 'block', 'client', 'plugin', 'review'];
export type Where = { tab?: Tab; part?: string; do?: Doing; of?: string; id?: string; rule?: string; target?: string };

export type Gw = {
  g: Gateway;
  answer: GatewaysAnswer;
  can: boolean;
  /** the files in git, and as the edits leave them; broken: the ones that are not JSON */
  live: GwFiles;
  next: GwFiles;
  broken: string[];
  edits: Edit[];
  /** the ones to be undone: over a file that changed, or (lost) about something that is not there */
  old: Edit[];
  lost: Edit[];
  texts: Record<string, string>;
  verdict: Verdict;
  add: (e: Edit) => void;
  undo: (i: number) => void;
  discard: () => void;
  tab: Tab;
  /** the programme chosen, or all; parts: the files that shows */
  part: string;
  parts: string[];
  doing?: Doing;
  /** the file, the route (or the client) and the rule (or the plugin) the form is about */
  of: string;
  id: string;
  rule: string;
  target: string;
  go: (w: Where) => void;
  rev: (part: string) => string;
};

/** Everything the page of a gateway works with: what git has, the edits over it, and where in the page it is (address). */
export function useGateway(g: Gateway, answer: GatewaysAnswer): Gw {
  const draft = useDraft(g.id);
  const [search, setSearch] = useSearchParams();
  const { files: live, broken } = useMemo(() => liveFiles(g), [g]);
  const next = useMemo(() => play(g, live, draft.edits), [g, live, draft.edits]);
  const texts = useMemo(() => changedTexts(live, next), [live, next]);
  const verdict = useCheck(g.id, texts);
  const gone = useMemo(() => lost(g, draft.edits), [g, draft.edits]);
  const stale = outdated(g, draft.edits);
  const all = partsOf(g);
  const said = (k: string) => search.get(k) ?? '';
  const part = all.includes(said('part')) ? said('part') : 'all';
  return {
    g, answer, live, next, broken, texts, verdict,
    can: answer.allowed && answer.writable,
    edits: draft.edits,
    old: draft.edits.filter(e => stale.includes(e) || gone.includes(e)),
    lost: gone,
    add: draft.add,
    undo: draft.undo,
    discard: draft.discard,
    tab: TABS.find(t => t === said('tab')) ?? 'routes',
    part,
    parts: part === 'all' ? all : [part],
    doing: DOING.find(d => d === said('do')),
    of: all.includes(said('of')) ? said('of') : '',
    id: said('id'),
    rule: said('rule'),
    target: said('target'),
    go: w => {
      const keep = { tab: w.tab ?? said('tab'), part: w.part ?? said('part') };
      const now = Object.entries({ ...keep, do: w.do, of: w.of, id: w.id, rule: w.rule, target: w.target }).filter((e): e is [string, string] => !!e[1] && e[1] !== 'all');
      setSearch(Object.fromEntries(now));
    },
    rev: p => g.parts[p]?.rev ?? '',
  };
}

export const useGateways = () => useClusterGet<GatewaysAnswer>('/infra/gateways', 60_000);
