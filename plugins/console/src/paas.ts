import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useState } from 'react';
import type { ChangePull } from './pulls';

/** Platform as a Service: what the backend plugin managed-namespaces answers (packages/backend managedNamespaces.ts). */
export type Stage = 'dev' | 'pre' | 'pro';
export const STAGES: Stage[] = ['dev', 'pre', 'pro'];
export type Size = 'S' | 'M' | 'L';
export type SizeLimits = { cpu: number; memoryGi: number; diskGi: number };
export type Used = { used: number; hard: number };
/** A value that could not be read is undefined: the pages say so, they never show it as a zero. */
export type StageState = {
  stage: Stage; entity: string; namespace: string; url?: string; exists?: boolean; closed?: boolean;
  quota?: { cpu?: Used; memory?: Used; disk?: Used }; workloads?: { ready: number; total: number }; images?: string[];
};
export type App = { name: string; title: string; owner?: string; system?: string; tier?: string; size?: string; stages: StageState[] };
export type Named = { name: string; title?: string };
export type PaasView = {
  available: boolean; reason?: string; cluster?: string; domain: string; hosts: string[]; harbor: string; sizes: Record<Size, SizeLimits>;
  admin: boolean; teams: Named[]; systems: Named[]; apps: App[]; warnings: string[]; repo: string;
};
export type Form = {
  name: string; title: string; description: string; system: string; newSystem: boolean; owner: string; tier: string; dataClassification: string;
  repository: string; path: string; format: string; stages: Stage[]; size: Size; web?: { service: string; port: number }; plan: string; reason?: string;
};
export type StepState = 'done' | 'now' | 'waiting' | 'failed' | 'unknown';
export type RequestState = {
  name: string; title: string; app?: App; pull?: ChangePull; harbor: string; warnings: string[];
  steps: Array<{ id: 'request' | 'approval' | 'namespaces' | 'harbor' | 'deploy'; state: StepState }>;
};

export type ImageState = 'ready' | 'checking' | 'unsigned' | 'critical' | 'excepted' | 'failed';
/** the figures of the scan are there only when it has ended */
export type ImageVersion = { digest: string; tags: string[]; pushed?: string; size?: number; state: ImageState; sbom: boolean; critical?: number; high?: number; medium?: number };
export type ImageRepository = { name: string; versions: ImageVersion[]; more: boolean };
/** The project of Harbor of an application (packages/backend managedNamespacesImages.ts). */
export type ProjectImages = { available: boolean; reason?: string; url?: string; repositories: ImageRepository[] };

/** Whether the repository has the folder of each stage (packages/backend managedNamespacesRepository.ts). */
export type RepositoryCheck =
  | { checked: true; stages: Partial<Record<Stage, 'ok' | 'missing' | 'empty'>>; others: Stage[] }
  | { checked: false; why: 'host' | 'unreadable' | 'failed' };

/** A refusal of the backend, with what is wrong by field when it is about the form. */
export class PaasError extends Error {
  constructor(message: string, readonly status: number, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

export function usePaasCall() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  return useCallback(
    async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${await discovery.getBaseUrl('managed-namespaces')}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new PaasError(typeof answer.error === 'string' ? answer.error : `${res.status} ${res.statusText}`, res.status, answer.fields);
      return answer as T;
    },
    [discovery, fetch],
  );
}

type Loaded<T> = { loading: boolean; data?: T; error?: PaasError };
/** Reads a path when the page opens and when reload() is called; path undefined: nothing to read. */
export function usePaas<T>(path: string | undefined): Loaded<T> & { reload: () => void } {
  const call = usePaasCall();
  const [state, setState] = useState<Loaded<T>>({ loading: true });
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let alive = true;
    if (path === undefined) {
      setState({ loading: false });
      return undefined;
    }
    setState(s => ({ ...s, loading: true }));
    call<T>('GET', path).then(
      data => alive && setState({ loading: false, data }),
      error => alive && setState({ loading: false, error }),
    );
    return () => {
      alive = false;
    };
  }, [call, path, asked]);
  return { ...state, reload: useCallback(() => setAsked(n => n + 1), []) };
}

/**
 * Looks at the repository when what is written has stopped changing. asked undefined: nothing to look at. An answer is only
 * given for what is written now; when the portal cannot say, it is as a repository that could not be looked at.
 */
export function useRepositoryCheck(asked: Pick<Form, 'repository' | 'path' | 'format' | 'stages'> | undefined, wait = 700): { loading: boolean; check?: RepositoryCheck } {
  const call = usePaasCall();
  const query = asked && new URLSearchParams({ url: asked.repository.trim(), path: asked.path.trim(), format: asked.format, stages: asked.stages.join(',') }).toString();
  const [state, setState] = useState<{ query?: string; check?: RepositoryCheck }>({});
  useEffect(() => {
    if (!query) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      call<RepositoryCheck>('GET', `/repository?${query}`).then(
        check => alive && setState({ query, check }),
        () => alive && setState({ query, check: { checked: false, why: 'failed' } }),
      );
    }, wait);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [call, query, wait]);
  return { loading: Boolean(query) && state.query !== query, check: query && state.query === query ? state.check : undefined };
}

/** Whether each image has its SBOM in the registry; an image that could not be asked about is not in the answer. */
export function useSboms(images: string[]): { loading: boolean; has: Record<string, boolean> } {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const key = [...new Set(images)].sort().join(' ');
  const [state, setState] = useState<{ key?: string; has: Record<string, boolean> }>({ has: {} });
  useEffect(() => {
    let alive = true;
    const refs = key ? key.split(' ') : [];
    (async () => {
      const base = refs.length ? await discovery.getBaseUrl('sbom') : '';
      const found = await Promise.all(
        refs.map(async ref => {
          const res = await fetch(`${base}/image?ref=${encodeURIComponent(ref)}`).catch(() => undefined);
          const body = res?.ok ? await res.json().catch(() => undefined) : undefined;
          return body && 'summary' in body ? ([ref, Boolean(body.summary)] as const) : undefined;
        }),
      );
      return Object.fromEntries(found.filter((f): f is readonly [string, boolean] => Boolean(f)));
    })().then(
      has => alive && setState({ key, has }),
      () => alive && setState({ key, has: {} }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, key]);
  return { loading: state.key !== key, has: state.has };
}

/** The share of the quota most used in a stage, in percent; undefined when nothing is known. */
export function fullest(s: StageState): number | undefined {
  const shares = Object.values(s.quota ?? {}).filter((q): q is Used => Boolean(q && q.hard > 0)).map(q => (q.used / q.hard) * 100);
  return shares.length ? Math.max(...shares) : undefined;
}
export const QUOTA_HIGH = 90;

/**
 * n of m, only of what is known: `unknown` says how many are missing, so nothing looks complete when it is not.
 */
export function count(values: Array<boolean | undefined>): { yes: number; known: number; unknown: number } {
  const known = values.filter(v => v !== undefined);
  return { yes: known.filter(Boolean).length, known: known.length, unknown: values.length - known.length };
}

/** ns of a stage: <cluster>-<name>-oneke in pro, <cluster>-<name>-<stage>-oneke in the others */
export const instance = (name: string, stage: Stage) => (stage === 'pro' ? name : `${name}-${stage}`);
export const namespaceOf = (cluster: string, name: string, stage: Stage) => `${cluster}-${instance(name, stage)}-oneke`;
