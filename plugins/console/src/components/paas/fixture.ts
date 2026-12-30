import type { App, Form, PaasView, RequestState, StageState } from '../../paas';

/** Answers of the backend for the tests of these pages. */
const GI = 1024 ** 3;
const HARBOR = 'harbor.nato.example/app-inventory';
export const stage = (name: string, s: StageState['stage'], over: Partial<StageState> = {}): StageState => {
  const id = `${s === 'pro' ? name : `${name}-${s}`}-oneke`;
  return {
    stage: s, entity: `component:default/${id}`, namespace: `nato-cistest-${id}`, exists: true, closed: true, workloads: { ready: 2, total: 2 },
    quota: { cpu: { used: 1.5, hard: 4 }, memory: { used: 2 * GI, hard: 8 * GI }, disk: { used: 10 * GI, hard: 50 * GI } }, images: [`${HARBOR}/web@sha256:1`], ...over,
  };
};
const app = (name: string, title: string, stages: StageState[], over: Partial<App> = {}): App => ({ name, title, owner: 'logistics-team', system: 'logistics', tier: 'silver', size: 'M', stages, ...over });
export const inventory = app('inventory', 'Inventory', [stage('inventory', 'dev'), stage('inventory', 'pro', { images: [`${HARBOR}/web@sha256:1`, `${HARBOR}/job@sha256:2`] })]);
export const view = (over: Partial<PaasView> = {}): PaasView => ({
  available: true, cluster: 'nato-cistest', domain: 'platform.nato.example', hosts: ['gitlab.nato.example'], harbor: 'harbor.nato.example',
  sizes: { S: { cpu: 2, memoryGi: 4, diskGi: 20 }, M: { cpu: 4, memoryGi: 8, diskGi: 50 }, L: { cpu: 8, memoryGi: 16, diskGi: 100 } },
  admin: false, teams: [{ name: 'logistics-team', title: 'Logistics' }], systems: [{ name: 'logistics', title: 'Logistics' }, { name: 'access', title: 'Access to the site' }],
  apps: [
    inventory,
    app('visits', 'Visits', [stage('visits', 'dev', { workloads: { ready: 0, total: 0 }, images: [] })], { owner: 'facilities-team', system: 'access', size: 'S' }),
    app('converter', 'Document converter', [stage('converter', 'pre', { quota: { cpu: { used: 1, hard: 2 }, memory: { used: 1 * GI, hard: 4 * GI }, disk: { used: 19 * GI, hard: 20 * GI } }, images: [] })], { size: 'S' }),
  ],
  warnings: [], repo: 'o/r', ...over,
});
export const form: Form = {
  name: 'inventory', title: 'Inventory', description: 'Stock and orders', system: 'logistics', newSystem: false, owner: 'logistics-team', tier: 'silver', dataClassification: 'INTERNAL',
  repository: 'https://gitlab.nato.example/apps/inventory', path: 'deploy', format: 'helm', stages: ['dev', 'pro'], size: 'M', web: { service: 'web', port: 8080 }, plan: 'standard',
};
const steps = (...states: Array<RequestState['steps'][number]['state']>): RequestState['steps'] => (['request', 'approval', 'namespaces', 'harbor', 'deploy'] as const).map((id, i) => ({ id, state: states[i] }));
export const running: RequestState = { name: 'inventory', title: 'Inventory', app: inventory, harbor: 'harbor.nato.example', warnings: [], steps: steps('done', 'done', 'done', 'done', 'done') };
export const asked: RequestState = {
  name: 'inventory', title: 'inventory', harbor: 'harbor.nato.example', warnings: [], steps: steps('done', 'now', 'waiting', 'waiting', 'waiting'),
  pull: { number: 7, title: 'console: managed namespace inventory (dev, pro, size M)', url: 'https://github.com/o/r/pull/7', branch: 'console/paas-inventory--1', created: '2026-12-30T08:00:00Z', by: 'user:default/ana', state: 'ready', cancel: true },
};
