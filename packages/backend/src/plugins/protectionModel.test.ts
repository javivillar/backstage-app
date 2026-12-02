import { parse } from 'yaml';
import {
  appView,
  backupOf,
  bytesOf,
  deleteChange,
  graceHours,
  planChange,
  ProtectionError,
  protectionView,
  pvcOf,
  readCopyAsk,
  readDeclared,
  readPlanChanges,
  readRecoveryAsk,
  readRequestId,
  requestChange,
  requestId,
  requestOf,
  requestsDir,
  snapshotOf,
  spentRequests,
  statusesOf,
  usageOf,
  withPlans,
} from './protectionModel';

const NOW = new Date('2026-11-15T12:00:00Z');
const PLANS = {
  critical: { snapshot: { cron: '0 */6 * * *', retain: 8 }, backup: { cron: '0 2 * * *', ttl: '336h' }, weekly: { cron: '0 4 * * 0', ttl: '1344h' }, volumes: true },
  rebuild: { backup: { cron: '30 3 * * 0', ttl: '672h' }, volumes: false },
};
const pvc = (namespace: string, name: string, gi = 4) => ({ namespace, name, volume: `pvc-${name}`, bytes: gi * 2 ** 30, storageClass: 'longhorn-retain' });
const snap = (name: string, created: string, bytes = 2 ** 20) => ({ volume: `pvc-${name}`, created, bytes, ready: true });
const backup = (name: string, ns: string, phase: string, completed: string, bytes = 0) => ({ name, namespaces: [ns], phase, started: completed, completed, errors: 0, warnings: 0, bytes, withVolumes: true });

const VALUES = `# the plans
plans:
  critical:
    title: Critical data
  standard:
    title: Standard
# The plan of each application
apps:
  iam-oneke: { plan: critical }
  gravitee-oneke: { plan: standard }   # the gateway
  observability-oneke: { plan: none }
`;

describe('the state of an application', () => {
  const app = { plan: 'critical', namespace: 'p-iam-oneke' };
  it('is protected with a backup of last night, and adds up its volumes and snapshots', () => {
    const v = appView('iam-oneke', app, 'p-iam-oneke', PLANS, [pvc('p-iam-oneke', 'db'), pvc('p-other', 'x')],
      [snap('db', '2026-11-15T06:00:00Z', 100), snap('db', '2026-11-15T00:00:00Z', 50), snap('x', '2026-11-15T06:00:00Z')],
      [backup('b1', 'p-iam-oneke', 'Completed', '2026-11-15T02:04:00Z', 900), backup('b0', 'p-iam-oneke', 'Completed', '2026-11-14T02:04:00Z', 800), backup('o', 'p-other', 'Completed', '2026-11-15T02:00:00Z')], NOW);
    expect(v.state).toBe('ok');
    expect(v.volumes).toHaveLength(1);
    expect(v.volumes[0]).toMatchObject({ name: 'db', snapshots: 2, snapshotBytes: 150, lastSnapshot: '2026-11-15T06:00:00Z' });
    expect(v).toMatchObject({ lastBackup: '2026-11-15T02:04:00Z', backupBytes: 900, snapshotBytes: 150, volumeBytes: 4 * 2 ** 30 });
    expect(v.backups.map(b => b.name)).toEqual(['b1', 'b0']);
    expect(v.snapshotTimes).toEqual(['2026-11-15T06:00:00Z', '2026-11-15T00:00:00Z']);
  });
  it('is late when the last good backup is older than a day and two hours', () => {
    const v = appView('iam-oneke', app, 'p-iam-oneke', PLANS, [pvc('p-iam-oneke', 'db')], [], [backup('b', 'p-iam-oneke', 'Completed', '2026-11-12T02:00:00Z'), backup('f', 'p-iam-oneke', 'Failed', '2026-11-15T02:00:00Z')], NOW);
    expect(v.state).toBe('late');
    expect(v.lateHours).toBe(82);
  });
  it('says a failed last backup, no backup yet, no plan and the application that holds the store', () => {
    const vols = [pvc('p-iam-oneke', 'db')];
    expect(appView('a', app, 'p-iam-oneke', PLANS, vols, [], [backup('ok', 'p-iam-oneke', 'Completed', '2026-11-14T12:00:00Z'), backup('f', 'p-iam-oneke', 'PartiallyFailed', '2026-11-15T02:00:00Z')], NOW).state).toBe('failed');
    expect(appView('a', app, 'p-iam-oneke', PLANS, vols, [], [], NOW).state).toBe('never');
    expect(appView('a', app, 'p-iam-oneke', PLANS, vols, [], [backup('f', 'p-iam-oneke', 'Failed', '2026-11-15T02:00:00Z')], NOW).state).toBe('failed');
    expect(appView('a', { plan: 'none', namespace: 'p-iam-oneke' }, 'p-iam-oneke', PLANS, vols, [], [], NOW).state).toBe('noplan');
    expect(appView('a', { plan: 'gone', namespace: 'p-iam-oneke' }, 'p-iam-oneke', PLANS, vols, [], [], NOW)).toMatchObject({ state: 'noplan', plan: 'none' });
    expect(appView('a', { ...app, holdsStore: true }, 'p-iam-oneke', PLANS, vols, [], [], NOW).state).toBe('store');
  });
  it('gives a weekly plan eight days', () => {
    expect(graceHours('0 2 * * *')).toBe(26);
    expect(graceHours('30 3 * * 0')).toBe(192);
    const v = appView('w', { plan: 'rebuild', namespace: 'p-w' }, 'p-w', PLANS, [pvc('p-w', 'idx')], [], [backup('b', 'p-w', 'Completed', '2026-11-09T03:30:00Z')], NOW);
    expect(v.state).toBe('ok');
  });
});

describe('every application', () => {
  const declared = { store: { kind: 'seaweedfs', url: 'http://s', bucket: 'velero', inCluster: true }, plans: PLANS, apps: { 'iam-oneke': { plan: 'critical', namespace: 'p-iam-oneke' }, 'absent-oneke': { plan: 'critical', namespace: 'p-absent-oneke' } } };
  it('lists the declared ones that are installed and every other namespace of the cluster with volumes as no plan', () => {
    const views = protectionView(declared, 'p-', [pvc('p-iam-oneke', 'db'), pvc('p-loose-oneke', 'data'), pvc('kube-system', 'x')], [snap('data', '2026-11-15T00:00:00Z', 7)], [backup('b', 'p-iam-oneke', 'Completed', '2026-11-15T02:00:00Z', 5)], NOW);
    expect(views.map(v => [v.app, v.state])).toEqual([['iam-oneke', 'ok'], ['loose-oneke', 'noplan']]);
    expect(usageOf(views)).toEqual({ 'p-iam-oneke': { snapshotBytes: 0, backupBytes: 5, plan: 'critical' }, 'p-loose-oneke': { snapshotBytes: 7, backupBytes: 0, plan: 'none' } });
  });
});

describe('Kubernetes objects', () => {
  it('reads quantities, volumes, snapshots and backups', () => {
    expect(bytesOf('8Gi')).toBe(8 * 2 ** 30);
    expect(bytesOf('500M')).toBe(5e8);
    expect(bytesOf(undefined)).toBe(0);
    expect(pvcOf({ metadata: { namespace: 'n', name: 'db' }, spec: { volumeName: 'pvc-1', storageClassName: 'longhorn', resources: { requests: { storage: '4Gi' } } }, status: { capacity: { storage: '5Gi' } } }))
      .toEqual({ namespace: 'n', name: 'db', volume: 'pvc-1', bytes: 5 * 2 ** 30, storageClass: 'longhorn' });
    expect(snapshotOf({ metadata: { name: 'volume-head' }, spec: { volume: 'pvc-1' } })).toBeUndefined();
    expect(snapshotOf({ metadata: { name: 's' }, spec: { volume: 'pvc-1' }, status: { creationTime: '2026-11-15T06:00:00Z', size: '1048576', readyToUse: true } }))
      .toEqual({ volume: 'pvc-1', created: '2026-11-15T06:00:00Z', bytes: 1048576, ready: true });
    const b = backupOf({ metadata: { name: 'iam-1', labels: { 'velero.io/schedule-name': 'iam-oneke' } }, spec: { includedNamespaces: ['p-iam-oneke'], storageLocation: 'default' }, status: { phase: 'Completed', completionTimestamp: 't', errors: 0 } },
      [{ metadata: { labels: { 'velero.io/backup-name': 'iam-1' } }, status: { progress: { totalBytes: 300 } } }, { metadata: { labels: { 'velero.io/backup-name': 'other' } }, status: { progress: { totalBytes: 9 } } }]);
    expect(b).toMatchObject({ name: 'iam-1', schedule: 'iam-oneke', phase: 'Completed', bytes: 300, withVolumes: true });
  });
  it('reads what the chart declares and refuses anything else', () => {
    expect(readDeclared('{"store":{"kind":"s3"},"plans":{},"apps":{}}').store.kind).toBe('s3');
    expect(() => readDeclared('nope')).toThrow(ProtectionError);
    expect(() => readDeclared('{"plans":{}}')).toThrow(ProtectionError);
  });
});

describe('changing plans', () => {
  it('reads the changes of a request', () => {
    expect(readPlanChanges({ 'iam-oneke': 'standard' })).toEqual({ 'iam-oneke': 'standard' });
    expect(() => readPlanChanges({})).toThrow(ProtectionError);
    expect(() => readPlanChanges({ 'Bad Name': 'standard' })).toThrow(ProtectionError);
    expect(() => readPlanChanges({ 'iam-oneke': 3 })).toThrow(ProtectionError);
  });
  it('changes the plans in values.yaml and keeps its comments', () => {
    const { text, changed } = withPlans(VALUES, { 'observability-oneke': 'standard', 'iam-oneke': 'critical', 'new-oneke': 'critical' });
    expect(changed).toEqual([{ app: 'observability-oneke', from: 'none', to: 'standard' }, { app: 'new-oneke', from: 'none', to: 'critical' }]);
    expect(text).toContain('observability-oneke: { plan: standard }');
    expect(text).toContain('new-oneke: { plan: critical }');
    expect(text).toContain('gravitee-oneke: { plan: standard } # the gateway');
    expect(text).toContain('# The plan of each application');
  });
  it('refuses a plan the chart does not have, and a change that changes nothing', () => {
    expect(() => withPlans(VALUES, { 'iam-oneke': 'gold' })).toThrow(/not a plan/);
    expect(() => withPlans(VALUES, { 'iam-oneke': 'critical' })).toThrow(/Nothing changes/);
  });
  it('writes the five files of the pull request', () => {
    const files = {
      values: VALUES,
      chart: 'name: protection-oneke\nversion: 0.1.0\n',
      changelog: '# Release notes\n\n## 0.1.0 - 2026-11-15\n\n- First version.\n',
      overview: '| Chart | `charts/protection-oneke`, version 0.1.0 |\n\n## Latest release\n\n**0.1.0 - 2026-11-15**\n\n- First version.\n\nEvery version: [Release notes](changelog.md)\n',
      versions: '"protection-oneke": "0.1.0"\n',
    };
    const c = planChange(files, { 'observability-oneke': 'standard' }, { chart: 'protection-oneke', by: 'user:default/ana', date: '2026-11-16' });
    expect(c.next).toBe('0.1.1');
    expect(c.title).toBe('protection-oneke 0.1.1: plan of observability-oneke');
    expect(c.files.map(f => f.path)).toEqual(['charts/protection-oneke/values.yaml', 'charts/protection-oneke/Chart.yaml', 'charts/protection-oneke/CHANGELOG.md', 'charts/protection-oneke/docs/index.md', 'bootstrap/app-of-apps/files/chart-versions.yaml']);
    expect(c.files[2].text).toContain('## 0.1.1 - 2026-11-16\n\n- **Protection plans** changed from the console');
    expect(c.files[2].text).toContain('  - `observability-oneke`: none → standard');
    expect(c.files[4].text).toBe('"protection-oneke": "0.1.1"\n');
  });
});

describe('copies and recoveries on demand', () => {
  const REQUESTS = { limit: 5, keep: { snapshot: [1, 7, 14], backup: [7, 30, 90] }, recoveredDays: 7 };
  const ask = (id: string, kind: 'snapshot' | 'backup' | 'recover', more: object = {}) => ({ id, kind, app: 'shop-oneke', reason: 'Before 1.5', askedBy: 'user:default/javi', asked: `2026-11-15T0${id.length}:00:00Z`, keepDays: 7, ...more });
  const done = (more: object = {}) => ({ state: 'done' as const, at: '2026-11-15T08:00:00Z', expires: '2026-11-22T08:00:00Z', ...more });

  it('reads a request and the status the chart writes', () => {
    const cm = { metadata: { labels: { 'refresquito.io/protection-request': 'a' } }, data: { 'request.json': JSON.stringify(ask('a', 'backup', { databaseDump: true })) } };
    expect(requestOf(cm)).toMatchObject({ id: 'a', kind: 'backup', app: 'shop-oneke', databaseDump: true, keepDays: 7 });
    expect(requestOf({ metadata: { labels: { 'refresquito.io/protection-request': 'b' } }, data: { 'request.json': cm.data['request.json'] } })).toBeUndefined();
    expect(requestOf({ metadata: { name: 'protection-plans' }, data: {} })).toBeUndefined();
    expect(statusesOf({ data: { a: JSON.stringify(done()), bad: '{' } })).toEqual({ a: done() });
    expect(readDeclared(JSON.stringify({ store: {}, plans: {}, apps: {}, requests: REQUESTS })).requests).toEqual(REQUESTS);
    expect(readDeclared(JSON.stringify({ store: {}, plans: {}, apps: {} })).requests).toBeUndefined();
  });

  it('says where each copy stands, and leaves out what expired or was deleted', () => {
    const requests = [ask('s', 'snapshot'), ask('bb', 'backup'), ask('www', 'backup'), ask('xxxx', 'snapshot'), ask('fffff', 'snapshot'), ask('other', 'snapshot', { app: 'iam-oneke' })];
    const statuses = { s: done(), bb: done(), xxxx: { ...done(), state: 'expired' as const }, fffff: { state: 'failed' as const, at: '2026-11-15T08:00:00Z', message: 'no Longhorn volume' } };
    const v = appView('shop-oneke', undefined, 'p-shop-oneke', PLANS, [pvc('p-shop-oneke', 'db')],
      [{ ...snap('db', '2026-11-15T08:00:05Z', 70), request: 's' }, snap('db', '2026-11-15T06:00:00Z')],
      [{ ...backup('ondemand-bb', 'p-shop-oneke', 'Completed', '2026-11-15T08:03:00Z', 900), request: 'bb', expires: '2026-12-15T08:00:00Z' }], NOW, { requests, statuses, restores: [] });
    expect(v.copies.map(c => [c.id, c.state])).toEqual([['fffff', 'failed'], ['www', 'waiting'], ['bb', 'ready'], ['s', 'ready']]);
    expect(v.copies.find(c => c.id === 's')).toMatchObject({ kind: 'snapshot', bytes: 70, taken: '2026-11-15T08:00:05Z', by: 'javi', expires: '2026-11-22T08:00:00Z' });
    expect(v.copies.find(c => c.id === 'bb')).toMatchObject({ backup: 'ondemand-bb', bytes: 900, expires: '2026-12-15T08:00:00Z' });
    expect(v.copies.find(c => c.id === 'fffff')?.message).toBe('no Longhorn volume');
    expect(v.demandSnapshotTimes).toEqual(['2026-11-15T08:00:05Z']);
    expect(v.backups[0].request).toBe('bb');
  });

  it('follows a recovery through its Velero restore', () => {
    const requests = [ask('r', 'recover', { backup: 'nightly-1' })];
    const view = (restores: Array<{ name: string; phase: string }>, statuses = { r: done({ target: 'p-shop-recovered' }) }) =>
      appView('shop-oneke', undefined, 'p-shop-oneke', PLANS, [pvc('p-shop-oneke', 'db')], [], [backup('nightly-1', 'p-shop-oneke', 'Completed', '2026-11-15T02:00:00Z')], NOW, { requests, statuses, restores }).recoveries[0];
    expect(view([], {} as never)).toMatchObject({ state: 'waiting', place: 'copy', backup: 'nightly-1', from: '2026-11-15T02:00:00Z', target: '' });
    expect(view([{ name: 'recover-r', phase: 'InProgress' }])).toMatchObject({ state: 'running', target: 'p-shop-recovered' });
    expect(view([{ name: 'recover-r', phase: 'Completed' }]).state).toBe('ready');
    expect(view([{ name: 'recover-r', phase: 'PartiallyFailed' }])).toMatchObject({ state: 'failed', message: 'PartiallyFailed' });
  });

  it('follows a recovery in place through the steps the chart writes', () => {
    const requests = [ask('r', 'recover', { place: 'here', snapshot: 's' })];
    const view = (status?: object) =>
      appView('shop-oneke', undefined, 'p-shop-oneke', PLANS, [pvc('p-shop-oneke', 'db')], [{ ...snap('db', '2026-11-15T08:00:05Z'), request: 's' }], [], NOW, { requests, statuses: status ? { r: status as never } : {}, restores: [] }).recoveries[0];
    expect(view()).toMatchObject({ state: 'waiting', place: 'here', snapshot: 's', from: '2026-11-15T08:00:05Z', backup: '' });
    expect(view({ state: 'running', step: 'data', at: '2026-11-15T09:00:00Z' })).toMatchObject({ state: 'running', step: 'data' });
    expect(view({ state: 'done', step: 'start', expires: '2026-11-22T09:00:00Z' })).toMatchObject({ state: 'ready', expires: '2026-11-22T09:00:00Z' });
    expect(view({ state: 'failed', message: 'the restore did not complete' })).toMatchObject({ state: 'failed', message: 'the restore did not complete' });
    expect(requestChange({ ...requests[0], id: 'r' }, 'd', [], REQUESTS)).toMatchObject({ title: 'Recover shop-oneke in place: Before 1.5' });
    expect(requestOf({ metadata: { labels: { 'refresquito.io/protection-request': 'r' } }, data: { 'request.json': JSON.stringify(requests[0]) } })).toMatchObject({ place: 'here', snapshot: 's' });
  });

  it('checks what the forms send', () => {
    expect(readCopyAsk({ kind: 'backup', reason: '  Before   1.5 ', keepDays: 30, databaseDump: true }, REQUESTS)).toEqual({ kind: 'backup', reason: 'Before 1.5', keepDays: 30, databaseDump: true });
    expect(readCopyAsk({ kind: 'snapshot', reason: 'x', keepDays: 7, databaseDump: true }, REQUESTS).databaseDump).toBe(false);
    expect(() => readCopyAsk({ kind: 'snapshot', reason: 'x', keepDays: 30 }, REQUESTS)).toThrow('1, 7, 14');
    expect(() => readCopyAsk({ kind: 'backup', reason: ' ', keepDays: 30 }, REQUESTS)).toThrow(ProtectionError);
    expect(() => readCopyAsk({ kind: 'format', reason: 'x', keepDays: 7 }, REQUESTS)).toThrow(ProtectionError);
    expect(readCopyAsk({ kind: 'backup', reason: 'x', keepDays: 7, store: 'second' }, REQUESTS, true)).toEqual({ kind: 'backup', reason: 'x', keepDays: 7, databaseDump: false, store: 'second' });
    expect(readCopyAsk({ kind: 'backup', reason: 'x', keepDays: 7, store: 'main' }, REQUESTS, true)).toEqual({ kind: 'backup', reason: 'x', keepDays: 7, databaseDump: false });
    expect(readCopyAsk({ kind: 'backup', reason: 'x', keepDays: 7, store: 'main' }, REQUESTS)).not.toHaveProperty('store');
    expect(() => readCopyAsk({ kind: 'backup', reason: 'x', keepDays: 7, store: 'second' }, REQUESTS)).toThrow('no second backup store');
    expect(() => readCopyAsk({ kind: 'backup', reason: 'x', keepDays: 7, store: 'third' }, REQUESTS, true)).toThrow(ProtectionError);
    expect(() => readCopyAsk({ kind: 'snapshot', reason: 'x', keepDays: 7, store: 'second' }, REQUESTS, true)).toThrow(ProtectionError);
    expect(readRecoveryAsk({ backup: 'shop-oneke-20261115020000', reason: 'look' }, 'shop-oneke')).toEqual({ place: 'copy', backup: 'shop-oneke-20261115020000', reason: 'look' });
    expect(() => readRecoveryAsk({ backup: '../x', reason: 'look' }, 'shop-oneke')).toThrow(ProtectionError);
    expect(readRecoveryAsk({ place: 'here', snapshot: 's1', reason: 'undo', confirm: 'shop-oneke' }, 'shop-oneke')).toEqual({ place: 'here', snapshot: 's1', reason: 'undo' });
    expect(readRecoveryAsk({ place: 'here', backup: 'b1', reason: 'undo', confirm: 'shop-oneke' }, 'shop-oneke')).toEqual({ place: 'here', backup: 'b1', reason: 'undo' });
    expect(() => readRecoveryAsk({ place: 'here', snapshot: 's1', reason: 'undo', confirm: 'shop' }, 'shop-oneke')).toThrow('Write shop-oneke');
    expect(() => readRecoveryAsk({ place: 'here', snapshot: 's1', backup: 'b1', reason: 'undo', confirm: 'shop-oneke' }, 'shop-oneke')).toThrow('one thing');
    expect(() => readRecoveryAsk({ place: 'moon', backup: 'b1', reason: 'x' }, 'shop-oneke')).toThrow(ProtectionError);
    expect(() => readRequestId('a/b')).toThrow(ProtectionError);
  });

  it('writes one file per request, in the folder of the cluster', () => {
    const id = requestId('shop-oneke', 'backup', new Date('2026-11-29T08:05:09Z'));
    expect(id).toBe('shop-oneke-20261129080509-b');
    expect(requestId('a-very-long-name-of-an-application-that-goes-on-oneke', 'recover', NOW).length).toBeLessThanOrEqual(50);
    expect(requestsDir('protection-requests/', 'nato-sirtap-')).toBe('protection-requests/nato-sirtap');
    expect(requestsDir('protection-requests', '')).toBe('protection-requests/cluster');
    const request = { ...ask(id, 'backup', { databaseDump: true }), id };
    const change = requestChange(request, 'protection-requests/nato-sirtap', ['old-1'], REQUESTS);
    expect(change.title).toBe('Backup of shop-oneke: Before 1.5');
    expect(change.body).toContain('by user:default/javi');
    expect(change.files.map(f => [f.path, f.text === null])).toEqual([[`protection-requests/nato-sirtap/${id}.yaml`, false], ['protection-requests/nato-sirtap/old-1.yaml', true]]);
    const cm = parse(change.files[0].text as string);
    expect(cm.metadata).toEqual({ name: `request-${id}`, labels: { 'refresquito.io/protection-request': id, 'refresquito.io/protection-app': 'shop-oneke' } });
    expect(requestOf(cm)).toMatchObject({ id, kind: 'backup', keepDays: 7, databaseDump: true });
    expect(JSON.parse(cm.data['request.json'])).not.toHaveProperty('store');
    const toSecond = requestChange({ ...request, store: 'second' as const }, 'd', [], REQUESTS);
    expect(JSON.parse(parse(toSecond.files[0].text as string).data['request.json'])).toMatchObject({ kind: 'backup', store: 'second' });
    expect(toSecond.body).toContain('in the second backup store');
    expect(deleteChange(request, 'd', 'user:default/ana')).toMatchObject({ files: [{ path: `d/${id}.yaml`, text: null }] });
    expect(requestChange({ ...request, kind: 'recover', backup: 'b1' }, 'd', [], REQUESTS).title).toBe('Recover shop-oneke as a copy: Before 1.5');
  });

  it('finds the requests that keep nothing any more', () => {
    const requests = [ask('a', 'snapshot'), ask('b', 'backup'), ask('c', 'snapshot'), ask('d', 'snapshot'), ask('e', 'snapshot', { app: 'iam-oneke' })];
    const statuses = { a: { ...done(), state: 'expired' as const }, b: done(), c: { state: 'failed' as const, at: '2026-11-10T00:00:00Z' }, d: { state: 'failed' as const, at: '2026-11-15T11:00:00Z' }, e: { ...done(), state: 'deleted' as const } };
    expect(spentRequests('shop-oneke', requests, statuses, NOW)).toEqual(['a', 'c']);
  });
});
