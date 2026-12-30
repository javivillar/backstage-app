import type { Entity } from '@backstage/catalog-model';
import { appsOf, closedOf, imagesOf, quantity, quotaOf, readyOf, type StageState, stepsOf } from './managedNamespacesView';

const GI = 1024 ** 3;
const entity = (name: string, stage: string, over: Record<string, string> = {}, description = 'Inventory: Stock'): Entity => ({
  apiVersion: 'backstage.io/v1alpha1', kind: 'Component',
  metadata: { name, description, annotations: { 'refresquito.io/delivery': 'managed-namespace', 'refresquito.io/application': 'inventory', 'refresquito.io/stage': stage, 'refresquito.io/namespace-size': 'M', 'refresquito.io/sla-tier': 'silver', 'backstage.io/kubernetes-namespace': `nato-cistest-${name}`, ...over } },
  spec: { type: 'application-instance', owner: 'group:default/logistics-team', system: 'logistics' },
});

describe('the managed namespaces of the catalogue', () => {
  it('are one application with its stages in order', () => {
    const apps = appsOf([entity('inventory-oneke', 'pro'), entity('inventory-dev-oneke', 'dev', {}, 'Inventory (dev): Stock'), entity('petstore-oneke', 'pro', { 'refresquito.io/delivery': '' })]);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ name: 'inventory', title: 'Inventory', owner: 'logistics-team', system: 'logistics', size: 'M', tier: 'silver' });
    expect(apps[0].stages.map(s => [s.stage, s.entity])).toEqual([['dev', 'component:default/inventory-dev-oneke'], ['pro', 'component:default/inventory-oneke']]);
  });
});

describe('the quota', () => {
  it.each([['1500m', 1.5], ['2', 2], ['512Mi', 512 * 1024 ** 2], ['8Gi', 8 * GI], ['0', 0], ['', undefined], ['x', undefined], ['1constructor', undefined]])('%s is %s', (v, n) => {
    expect(quantity(v)).toBe(n);
  });

  it('is what it uses of what it has', () => {
    const hard = { 'limits.cpu': '4', 'limits.memory': '8Gi', 'requests.storage': '50Gi', 'longhorn.storageclass.storage.k8s.io/requests.storage': '0' };
    expect(quotaOf([{ status: { hard, used: { 'limits.cpu': '1500m', 'limits.memory': '4Gi', 'requests.storage': '0' } } }])).toEqual({ cpu: { used: 1.5, hard: 4 }, memory: { used: 4 * GI, hard: 8 * GI }, disk: { used: 0, hard: 50 * GI } });
  });

  it('is not known, not zero, before Kubernetes counts it', () => {
    expect(quotaOf([{ spec: { hard: { 'limits.cpu': '4' } } }])).toBeUndefined();
    expect(quotaOf([])).toBeUndefined();
  });
});

describe('the closed network', () => {
  const closed = { spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] } };
  it('is closed with the doors of the platform', () => {
    expect(closedOf([closed, { spec: { podSelector: {}, policyTypes: ['Ingress'], ingress: [{ _from: [{}] }] } }])).toBe(true);
  });
  it.each([
    ['no policy', []],
    ['only for some pods', [{ spec: { podSelector: { matchLabels: { app: 'x' } }, policyTypes: ['Ingress', 'Egress'] } }]],
    ['only one direction', [{ spec: { podSelector: {}, policyTypes: ['Ingress'] } }]],
    ['a rule for everybody', [closed, { spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{}] } }]],
    ['every address', [closed, { spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '0.0.0.0/0' } }] }] } }]],
  ])('is not with %s', (_what, policies) => {
    expect(closedOf(policies)).toBe(false);
  });
});

describe('what runs', () => {
  const dep = (image: string, ready = 1, replicas = 1) => ({ spec: { replicas, template: { spec: { containers: [{ image }], initContainers: [{ image: 'h/app-x/init@sha256:1' }] } } }, status: { readyReplicas: ready } });
  it('takes the images of init containers and of cron jobs, once each', () => {
    expect(imagesOf([dep('h/app-x/web:1'), dep('h/app-x/web:1'), { spec: { jobTemplate: { spec: { template: { spec: { containers: [{ image: 'h/app-x/job:1' }] } } } } } }])).toEqual(['h/app-x/init@sha256:1', 'h/app-x/job:1', 'h/app-x/web:1']);
  });
  it('counts the workloads that have every pod; one stopped on purpose is not missing', () => {
    expect(readyOf([dep('a'), dep('b', 1, 2), dep('c', 0, 0)])).toEqual({ ready: 1, total: 2 });
  });
});

describe('the steps of a request', () => {
  const stage = (over: Partial<StageState> = {}): StageState => ({ stage: 'dev', entity: 'e', namespace: 'n', ...over });
  const states = (...a: Parameters<typeof stepsOf>) => stepsOf(...a).map(s => s.state).join(' ');
  it.each([
    ['waiting for approval', { state: 'ready' as const }, [], 'done now waiting waiting waiting'],
    ['a check failed', { state: 'failed' as const }, [], 'done failed waiting waiting waiting'],
    ['closed without merging', { state: 'closed' as const }, [], 'done failed waiting waiting waiting'],
    ['merged, not there yet', { state: 'merged' as const }, [], 'done done now waiting waiting'],
    ['in the catalogue, not in the cluster', undefined, [stage({ exists: false })], 'done done now waiting waiting'],
    ['the cluster does not answer', undefined, [stage()], 'done done unknown waiting waiting'],
    ['there, with nothing deployed', undefined, [stage({ exists: true, workloads: { ready: 0, total: 0 } })], 'done done done now waiting'],
    ['its image cannot be pulled', undefined, [stage({ exists: true, workloads: { ready: 0, total: 1 } })], 'done done done now waiting'],
    ['one stage of two runs', undefined, [stage({ exists: true, workloads: { ready: 1, total: 1 } }), stage({ exists: true, workloads: { ready: 0, total: 0 } })], 'done done done done now'],
    ['everything runs', undefined, [stage({ exists: true, workloads: { ready: 2, total: 2 } })], 'done done done done done'],
    ['its workloads cannot be read', undefined, [stage({ exists: true })], 'done done done unknown unknown'],
  ])('%s', (_what, pull, stages, want) => {
    expect(states(pull, stages)).toBe(want);
  });
});
