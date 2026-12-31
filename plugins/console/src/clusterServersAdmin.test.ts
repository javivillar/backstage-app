import { type AdminServer, adminServers, canChange, jumpDelivery } from './clusterServersAdmin';
import { backupServer, coreServer, jumpServer, olderView, serverFiles, serversView } from './serversFixture';
import { type ClusterServer, type ConsolePull, type InfraView, lifecycle, pullKind, type ReconcileStep, type ServerFile, type ServerKind } from './zone';

const NOW = new Date('2026-12-31T10:00:00Z');
const fresh: InfraView = { ...serversView, generated: '2026-12-31T09:57:00Z' };
/** the view with exactly these servers in nato/<program>. */
const having = (program: string, servers: Partial<Record<ServerKind, ClusterServer>>, more: Partial<InfraView> = {}): InfraView => ({
  ...fresh, ...more, zones: fresh.zones.map(z => ({ ...z, programs: z.programs.map(p => (p.name === program ? { ...p, servers, keptDisks: [] } : p)) })),
});
const step = (kind: string, state: string, detail = ''): Partial<InfraView> => ({ reconcile: { finished: '', error: null, segregation: null, clusters: [], servers: [{ zone: 'nato', program: 'a400m', kind, state, detail } as unknown as ReconcileStep] } } as Partial<InfraView>);
const git = (servers: ServerFile[] = [], pulls: ConsolePull[] = []) => ({ servers, pulls, serversKnown: true });
const pull = (branch: string): ConsolePull => ({ number: 9, title: '', url: 'https://github.com/x/pull/9', branch, created: '2026-12-31T08:00:00Z' });
const see = (view: InfraView | undefined, infra: Parameters<typeof adminServers>[1], program = 'a400m', now = NOW) => Object.fromEntries(adminServers(view, infra, 'nato', program, now).map(s => [s.kind, s])) as Record<'jump' | 'backup' | 'core', AdminServer>;
const situations = (x: Record<string, AdminServer>) => Object.fromEntries(Object.entries(x).map(([k, s]) => [k, s.situation]));
const file = (kind: ServerKind, more: Partial<ServerFile> = {}): ServerFile => ({ zone: 'nato', program: 'a400m', kind, ...more });

describe('the situation of each server of a cluster', () => {
  it('always tells of the three, each on its own', () => {
    expect(situations(see(having('a400m', {}), git()))).toEqual({ jump: 'absent', backup: 'absent', core: 'absent' });
    expect(situations(see(having('a400m', { backup: backupServer }), git()))).toEqual({ jump: 'absent', backup: 'running', core: 'absent' });
  });
  it('does not know when the host says nothing, says little or stopped saying', () => {
    const unknown = { jump: 'unknown', backup: 'unknown', core: 'unknown' };
    expect(situations(see(undefined, git()))).toEqual(unknown);
    expect(situations(see({ ...olderView, generated: fresh.generated }, git()))).toEqual(unknown);
    expect(situations(see(fresh, git(), 'nowhere'))).toEqual(unknown);
    expect(situations(see({ ...fresh, generated: undefined }, git()))).toEqual(unknown);
    const old = see(having('a400m', { core: coreServer }), git(), 'a400m', new Date('2026-12-31T10:12:01Z'));
    expect(situations(old)).toEqual(unknown);
    expect(old.core.server).toEqual(coreServer);
    expect(situations(see(having('a400m', {}), git(), 'a400m', new Date('2026-12-31T10:11:59Z'))).jump).toBe('absent');
  });
  it('does not know when OpenNebula did not answer the host', () => {
    const x = see(having('a400m', {}, { opennebula: false }), git([file('jump')]));
    expect(situations(x)).toEqual({ jump: 'unknown', backup: 'unknown', core: 'unknown' });
  });
  it('does not take a silent GitHub for "not created" nor for "made by hand"', () => {
    for (const infra of [undefined, { ...git(), serversKnown: false }]) {
      const x = see(having('a400m', { jump: jumpServer }), infra);
      expect(situations(x)).toEqual({ jump: 'running', backup: 'unknown', core: 'unknown' });
      expect(x.jump.byHand).toBe(false);
    }
  });
  it('tells asked, being created and failed apart', () => {
    expect(see(having('a400m', {}), git([], [pull('console/server-nato-a400m-jump-mc4a1b')])).jump).toMatchObject({ situation: 'asked', pull: { number: 9 } });
    expect(see(having('a400m', {}), git([file('jump')])).jump.situation).toBe('creating');
    expect(see(having('a400m', {}, step('jump', 'waiting', 'no memory')), git([file('jump')])).jump).toMatchObject({ situation: 'creating', detail: 'no memory' });
    expect(see(having('a400m', {}, step('jump', 'failed', 'no image')), git([file('jump')])).jump).toMatchObject({ situation: 'failed', detail: 'no image' });
    expect(see(having('a400m', {}, step('jump', 'refused', 'bad list')), git([file('jump')])).jump.situation).toBe('failed');
  });
  it('remembers the disk of a deleted server', () => {
    const view = { ...fresh, zones: having('a400m', {}).zones.map(z => ({ ...z, programs: z.programs.map(p => (p.name === 'a400m' ? { ...p, keptDisks: [{ name: 'd', gb: 40, kind: 'data', server: 'core' }] } : p)) })) };
    const x = see(view, git([file('core', { delete: true })]));
    expect(situations(x)).toEqual({ jump: 'absent', backup: 'absent', core: 'deleted-kept' });
    expect(x.core.keptDisks).toHaveLength(1);
  });
  it('tells off, with steps left and running apart', () => {
    expect(see(having('a400m', { jump: { ...jumpServer, state: 'POWEROFF' } }), git()).jump.situation).toBe('off');
    const core = see(having('a400m', { core: coreServer }), git()).core;
    expect(core.situation).toBe('starting');
    expect(core.openSteps.map(s => s.check)).toEqual(['openbao']);
    expect(see(having('a400m', { core: { ...coreServer, checks: [] } }), git()).core.situation).toBe('running');
  });
  it('does not call off a server that OpenNebula is still starting (seen live: ACTIVE (LCM 1))', () => {
    for (const state of ['ACTIVE (LCM 1)', 'PENDING', 'INIT']) {
      const jump = see(having('a400m', { jump: { ...jumpServer, state } }), git()).jump;
      expect(jump.situation).toBe('changing');
      expect(canChange(jump, { allowed: true, writable: true })).toBe('no-server');
    }
  });
  it('knows a server made by hand', () => {
    expect(see(having('a400m', { jump: jumpServer }), git()).jump.byHand).toBe(true);
    expect(see(having('a400m', { jump: jumpServer }), git([file('jump')])).jump.byHand).toBe(false);
    expect(see(having('a400m', {}), git()).jump.byHand).toBe(false);
    expect(serverFiles.length).toBeGreaterThan(0);
  });
});

describe('the delivery of the lists of a jump server', () => {
  const lists = file('jump', { admin_cidrs: ['10.0.0.5', '192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: 'k', fingerprint: 'SHA256:a' }, { name: 'luis', ssh_key: 'k', fingerprint: 'SHA256:l' }] });
  const live: ClusterServer = { ...jumpServer, adminCidrs: ['192.168.10.0/24', '10.0.0.5/32'], operators: ['luis', 'ana'], operatorKeys: [{ name: 'luis', fingerprint: 'SHA256:l' }, { name: 'ana', fingerprint: 'SHA256:a' }] };
  const failed = { state: 'failed', detail: 'x' } as unknown as ReconcileStep;
  it('compares what git says with what the server was sent', () => {
    expect(jumpDelivery(lists, live)).toBe('delivered');
    expect(jumpDelivery(lists, live, failed)).toBe('delivered');
    // the host publishes the network, whatever address of it was written
    expect(jumpDelivery({ ...lists, admin_cidrs: ['10.0.0.5', '192.168.10.77/24'] }, live)).toBe('delivered');
    expect(jumpDelivery(lists, { ...live, adminCidrs: ['10.0.0.5/32'] })).toBe('pending');
    expect(jumpDelivery(lists, { ...live, operators: ['ana'], operatorKeys: live.operatorKeys!.slice(1) })).toBe('pending');
    expect(jumpDelivery(lists, { ...live, operatorKeys: [live.operatorKeys![0], { name: 'ana', fingerprint: 'SHA256:other' }] })).toBe('pending');
    expect(jumpDelivery(lists, { ...live, adminCidrs: [] }, failed)).toBe('failed');
  });
  it('says when it cannot tell', () => {
    expect(jumpDelivery(lists, { ...live, operatorKeys: undefined })).toBe('unverifiable');
    expect(jumpDelivery(lists, { ...live, operatorKeys: undefined, operators: ['ana'] })).toBe('pending');
    expect(jumpDelivery(undefined, live)).toBeUndefined();
    expect(jumpDelivery(lists, undefined)).toBeUndefined();
  });
});

describe('who may change a server from here', () => {
  const at = (situation: AdminServer['situation']): AdminServer => ({ kind: 'jump', situation, openSteps: [], keptDisks: [], byHand: false });
  it('needs a server, a portal that writes and an administrator', () => {
    const all = { allowed: true, writable: true };
    expect(canChange(at('running'), all)).toBe('yes');
    expect(canChange(at('running'), { ...all, writable: false })).toBe('here-not');
    expect(canChange(at('running'), { allowed: true })).toBe('here-not');
    expect(canChange(at('running'), { ...all, allowed: false })).toBe('not-you');
    for (const s of ['absent', 'asked', 'creating', 'failed', 'deleted-kept', 'off', 'unknown'] as const) expect(canChange(at(s), all)).toBe('no-server');
  });
});

it('names its pull request', () => {
  expect(pullKind(pull('console/serverset-nato-sirtap-jump-mc4a1b'))).toBe('Change cluster server');
  const merged = { ...pull('console/serverset-nato-a400m-jump-mc4a1b'), merged: '2026-12-31T09:00:00Z', body: '```json\n{"zone":"nato","program":"a400m","kind":"jump"}\n```' };
  const at = { at: '2026-12-31T09:05:00Z' };
  const r = step('jump', 'failed', 'OneGate').reconcile!;
  expect(lifecycle(merged, { ...r, servers: r.servers!.map(s => ({ ...s, ...at })) })).toMatchObject({ label: 'Failed', detail: 'OneGate' });
});
