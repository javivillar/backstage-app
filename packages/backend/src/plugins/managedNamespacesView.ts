/**
 * What the pages of Platform as a Service show of the managed namespaces that exist: read from the catalogue (its
 * annotations) and from Kubernetes. What could not be read is undefined, never a zero or a "no": the page says so.
 */
import type { Entity } from '@backstage/catalog-model';
import type { ChangePull } from './consolePulls';
import { STAGES, type Stage } from './managedNamespacesModel';

export const DELIVERY = 'refresquito.io/delivery';
export const MANAGED = 'managed-namespace';
const NAMESPACE = 'backstage.io/kubernetes-namespace';
const APPLICATION = 'refresquito.io/application';
const STAGE = 'refresquito.io/stage';
const SIZE = 'refresquito.io/namespace-size';

export type Used = { used: number; hard: number };
/** cpu in cores; memory and disk in bytes */
export type Quota = { cpu?: Used; memory?: Used; disk?: Used };
export type StageState = {
  stage: Stage;
  /** the entity of the catalogue */
  entity: string;
  namespace: string;
  url?: string;
  /** the namespace is in the cluster; undefined: it could not be read */
  exists?: boolean;
  /** nothing goes in or out but what the platform opens */
  closed?: boolean;
  quota?: Quota;
  workloads?: { ready: number; total: number };
  images?: string[];
};
export type App = { name: string; title: string; owner?: string; system?: string; tier?: string; size?: string; stages: StageState[] };

const UNITS: Record<string, number> = { '': 1, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 };
/** A quantity of Kubernetes (1500m, 2, 512Mi) as a number; undefined when it is not one. */
export function quantity(v: unknown): number | undefined {
  const m = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(String(v ?? '').trim());
  if (!m || !Object.hasOwn(UNITS, m[2])) return undefined;
  return Number(m[1]) * UNITS[m[2]];
}

type RawQuota = { spec?: { hard?: Record<string, string> }; status?: { hard?: Record<string, string>; used?: Record<string, string> } };
/** Use and limit of the quota of the namespace; undefined when it has none that counts them. */
export function quotaOf(quotas: RawQuota[]): Quota | undefined {
  const out: Quota = {};
  for (const [key, resource] of [['cpu', 'limits.cpu'], ['memory', 'limits.memory'], ['disk', 'requests.storage']] as const) {
    for (const q of quotas) {
      const hard = quantity(q.status?.hard?.[resource]);
      const used = quantity(q.status?.used?.[resource]);
      if (hard !== undefined && used !== undefined) out[key] = { used, hard };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

type Peer = { ipBlock?: { cidr?: string } };
type RawPolicy = { spec?: { podSelector?: { matchLabels?: object; matchExpressions?: unknown[] }; policyTypes?: string[]; ingress?: Array<{ from?: Peer[]; _from?: Peer[] }>; egress?: Array<{ to?: Peer[] }> } };
/** a rule with no peer, or with every address, opens the namespace to everybody */
const wide = (peers?: Peer[]) => !peers?.length || peers.some(p => /\/0$/.test(p.ipBlock?.cidr ?? ''));
/**
 * Closed: some policy takes every pod in both directions, and no other opens one to everybody. Policies add up, so
 * one open rule undoes the closed one. (@kubernetes/client-node calls `from` `_from`.)
 */
export function closedOf(policies: RawPolicy[]): boolean {
  const every = (p: RawPolicy) => !Object.keys(p.spec?.podSelector?.matchLabels ?? {}).length && !p.spec?.podSelector?.matchExpressions?.length;
  const shut = policies.some(p => every(p) && ['Ingress', 'Egress'].every(t => p.spec?.policyTypes?.includes(t)));
  const open = policies.some(p => (p.spec?.ingress ?? []).some(r => wide(r.from ?? r._from)) || (p.spec?.egress ?? []).some(r => wide(r.to)));
  return shut && !open;
}

type PodSpec = { containers?: Array<{ image?: string }>; initContainers?: Array<{ image?: string }> };
type RawWorkload = { kind?: string; spec?: { replicas?: number; template?: { spec?: PodSpec }; jobTemplate?: { spec?: { template?: { spec?: PodSpec } } } }; status?: { readyReplicas?: number } };
/** The images the workloads of a namespace run, init containers too, once each. */
export function imagesOf(workloads: RawWorkload[]): string[] {
  const specs = workloads.map(w => w.spec?.template?.spec ?? w.spec?.jobTemplate?.spec?.template?.spec);
  return [...new Set(specs.flatMap(s => [...(s?.containers ?? []), ...(s?.initContainers ?? [])]).map(c => c.image ?? '').filter(Boolean))].sort();
}
/** Deployments and StatefulSets with all their pods ready, of the ones that want any. */
export function readyOf(workloads: RawWorkload[]): { ready: number; total: number } {
  const wanted = workloads.filter(w => (w.spec?.replicas ?? 1) > 0);
  return { ready: wanted.filter(w => (w.status?.readyReplicas ?? 0) >= (w.spec?.replicas ?? 1)).length, total: wanted.length };
}

const ann = (e: Entity, k: string) => e.metadata.annotations?.[k];
export const isManaged = (e: Entity) => ann(e, DELIVERY) === MANAGED;

/** The managed namespaces of the catalogue, one per application with its stages in order. */
export function appsOf(entities: Entity[]): App[] {
  const apps = new Map<string, App>();
  for (const e of entities.filter(isManaged)) {
    const name = ann(e, APPLICATION);
    const stage = STAGES.find(s => s === ann(e, STAGE));
    const namespace = ann(e, NAMESPACE);
    if (!name || !stage || !namespace) continue;
    const spec = (e.spec ?? {}) as { owner?: string; system?: string };
    const app = apps.get(name) ?? { name, title: name, stages: [] };
    Object.assign(app, { owner: spec.owner?.split('/').pop(), system: spec.system?.split('/').pop(), tier: ann(e, 'refresquito.io/sla-tier'), size: ann(e, SIZE) });
    // the description starts with the title: "Inventory (dev): Stock and orders"
    const title = e.metadata.title ?? new RegExp(`^(.+?)(?: \\(${stage}\\))?: `).exec(e.metadata.description ?? '')?.[1];
    if (title) app.title = title;
    app.stages.push({ stage, entity: `component:${e.metadata.namespace ?? 'default'}/${e.metadata.name}`, namespace, url: ann(e, 'refresquito.io/url') });
    apps.set(name, app);
  }
  for (const a of apps.values()) a.stages.sort((x, y) => STAGES.indexOf(x.stage) - STAGES.indexOf(y.stage));
  return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type StepState = 'done' | 'now' | 'waiting' | 'failed' | 'unknown';
export type Step = { id: 'request' | 'approval' | 'namespaces' | 'harbor' | 'deploy'; state: StepState };

function approvalOf(pull?: Pick<ChangePull, 'state'>): StepState {
  if (!pull || pull.state === 'merged') return 'done';
  return pull.state === 'closed' || pull.state === 'failed' || pull.state === 'conflict' ? 'failed' : 'now';
}

/**
 * Where a request is. pull: the one that asked for the namespace, undefined when it is no longer in the list (then
 * it was merged: it is in the catalogue). The step of Harbor is done by hand, outside the cluster: it is known to be
 * done when a workload has its image, and until then nobody can say.
 */
export function stepsOf(pull: Pick<ChangePull, 'state'> | undefined, stages: StageState[]): Step[] {
  const approval = approvalOf(pull);
  const merged = approval === 'done';
  const exist = stages.map(s => s.exists);
  let namespaces: StepState = 'waiting';
  if (merged) {
    if (stages.length && exist.every(x => x === true)) namespaces = 'done';
    else namespaces = exist.some(x => x === undefined) && stages.length ? 'unknown' : 'now';
  }
  const running = stages.some(s => (s.workloads?.ready ?? 0) > 0);
  const all = stages.length > 0 && stages.every(s => s.workloads && s.workloads.total > 0 && s.workloads.ready === s.workloads.total);
  const unread = stages.some(s => s.exists && !s.workloads);
  let harbor: StepState = 'waiting';
  let deploy: StepState = 'waiting';
  if (namespaces === 'done') {
    if (running) harbor = 'done';
    else harbor = unread ? 'unknown' : 'now';
    if (all) deploy = 'done';
    else if (unread) deploy = 'unknown';
    else deploy = running ? 'now' : 'waiting';
  }
  return [
    { id: 'request', state: 'done' },
    { id: 'approval', state: approval },
    { id: 'namespaces', state: namespaces },
    { id: 'harbor', state: harbor },
    { id: 'deploy', state: deploy },
  ];
}
