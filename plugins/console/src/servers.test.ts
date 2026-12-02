import { createBlock, deleteBlock, handSteps, hasServers, isServerPull, landing, openSteps, pickSize, serverAddresses, serverNames, serverProgrammes, serverPull, serversAttention, serverVmName } from './servers';
import { olderView, serverFiles, serversView } from './serversFixture';
import { type ConsolePull, type InfraView, lifecycle, pullKind, type ReconcileStep } from './zone';

const pull = (branch: string, more: Partial<ConsolePull> = {}): ConsolePull => ({ number: 12, title: 'console: x', url: 'https://github.com/x/pull/12', branch, created: '2026-12-01T08:00:00Z', ...more });
const by = (id: string, view: InfraView = serversView) => serverProgrammes(view).find(p => p.id === id)!;

describe('the cluster servers of a programme', () => {
  it('lists the programmes (never a landing zone) with their networks, servers and kept disks', () => {
    const ps = serverProgrammes(serversView);
    expect(ps.map(p => [p.id, p.ready, p.cluster])).toEqual([['nato/sirtap', true, 'oneke-nato-sirtap'], ['nato/cistest', true, 'oneke-nato-cistest'], ['nato/a400m', true, undefined], ['nato/half', false, undefined]]);
    expect(by('nato/cistest').test).toBe(true);
    expect(by('nato/sirtap').servers.core?.name).toBe('vm-nato-sirtap-core-0');
    expect(by('nato/cistest').keptDisks.map(d => d.name)).toEqual(['vm-nato-cistest-core-0-data']);
    expect(by('nato/a400m').vmCa).toBe(false);
    expect(hasServers(serversView)).toBe(true);
  });

  it('names the VM and gives the fixed addresses .5 and .6 on common, backup and admin', () => {
    expect(serverVmName('nato', 'sirtap', 'core')).toBe('vm-nato-sirtap-core-0');
    expect(serverAddresses(by('nato/cistest').nets, 5)).toEqual({ common: '10.102.52.5', backup: '10.102.202.5', admin: '10.102.152.5' });
    expect(serverAddresses(by('nato/cistest').nets, 6)).toEqual({ common: '10.102.52.6', backup: '10.102.202.6', admin: '10.102.152.6' });
    expect(serverAddresses(by('nato/cistest').nets, undefined)).toEqual({});
    expect(serverNames(serversView.servers!.policy.core, 'nato', 'cistest', 'iaas.refresquito.io')).toEqual(['keycloak.nato.cistest.iaas.refresquito.io', 'ca.nato.cistest.iaas.refresquito.io', 'secrets.nato.cistest.iaas.refresquito.io']);
  });

  it('takes a size the policy offers: what was chosen, else the usual one, else the first', () => {
    expect(pickSize('4', [2, 4], 2)).toBe(4);
    expect(pickSize('', [2, 4], 2)).toBe(2);
    expect(pickSize('16', [4096, 8192], 6144)).toBe(4096);
    expect(pickSize('', [], 2)).toBeUndefined();
  });

  it('says why a server cannot be asked: it exists, it is asked, its image is not registered, no VM certificate authority', () => {
    expect(createBlock(serversView, by('nato/cistest'), 'core', [], [])).toBeUndefined();
    expect(createBlock(serversView, by('nato/sirtap'), 'core', [], [])).toEqual({ key: 'srv.block.exists', vars: { id: 'nato/sirtap', name: 'vm-nato-sirtap-core-0' } });
    expect(createBlock(serversView, by('nato/cistest'), 'core', [{ zone: 'nato', program: 'cistest', kind: 'core' }], [])?.key).toBe('srv.block.inGit');
    expect(createBlock(serversView, by('nato/cistest'), 'core', [{ zone: 'nato', program: 'cistest', kind: 'core', delete: true }], [])).toBeUndefined();
    expect(createBlock(serversView, by('nato/cistest'), 'core', [], [pull('console/server-nato-cistest-core-mc4a1b')])).toEqual({ key: 'srv.block.pull', vars: { n: 12 } });
    // another kind, a deletion, a merged one, or a programme whose name only starts the same: not this request
    expect(createBlock(serversView, by('nato/cistest'), 'core', [], [pull('console/server-nato-cistest-backup-mc4a1b'), pull('console/serverdel-nato-cistest-core-mc4a1b'), pull('console/server-nato-cistest-core-core-mc4a1b'), pull('console/server-nato-cistest-core-zz', { merged: '2026-12-01T09:00:00Z' })])).toBeUndefined();
    const unregistered: InfraView = { ...serversView, servers: { policy: { ...serversView.servers!.policy, backup: { ...serversView.servers!.policy.backup!, registered: false } } } };
    expect(createBlock(unregistered, by('nato/cistest'), 'backup', [], [])).toEqual({ key: 'srv.block.image', vars: { image: 'refresquito-backup-ubuntu2404-0.1.0' } });
    expect(createBlock(serversView, by('nato/a400m'), 'core', [], [])).toEqual({ key: 'srv.block.vmCa', vars: { id: 'nato/a400m', zone: 'nato', program: 'a400m' } });
    expect(createBlock(olderView, by('nato/cistest'), 'core', [], [])?.key).toBe('srv.block.noPolicy');
  });

  it('never offers Delete for the core server of a programme with a cluster; a backup server can go', () => {
    const sirtap = by('nato/sirtap');
    expect(deleteBlock(sirtap, 'core', serverFiles, [], [])).toEqual({ key: 'srv.del.cluster', vars: { id: 'nato/sirtap', cluster: 'oneke-nato-sirtap' } });
    expect(deleteBlock(sirtap, 'backup', serverFiles, [], [])).toBeUndefined();
    const noCluster = { ...sirtap, cluster: undefined };
    expect(deleteBlock(noCluster, 'core', serverFiles, [], [])).toBeUndefined();
    expect(deleteBlock(noCluster, 'core', serverFiles, [{ zone: 'nato', program: 'sirtap' }], [])?.key).toBe('srv.del.clusterAsked');
    expect(deleteBlock(noCluster, 'core', serverFiles, [{ zone: 'nato', program: 'sirtap', delete: true }], [])).toBeUndefined();
    expect(deleteBlock(sirtap, 'backup', [{ zone: 'nato', program: 'sirtap', kind: 'backup', delete: true }], [], [])?.key).toBe('srv.del.asked');
    expect(deleteBlock(sirtap, 'backup', serverFiles, [], [pull('console/serverdel-nato-sirtap-backup-abc')])).toEqual({ key: 'srv.del.pull', vars: { n: 12 } });
  });

  it('reads the steps by hand from the checks: open only when a check says no', () => {
    const core = by('nato/sirtap').servers.core!;
    expect(handSteps('core', core)).toEqual([{ key: 'srv.step.core.ca', check: 'ca', state: 'done' }, { key: 'srv.step.core.keycloak', state: 'plain' }, { key: 'srv.step.core.openbao', check: 'openbao', state: 'open' }]);
    expect(openSteps(handSteps('core', core))).toBe(1);
    // a check the host cannot tell is not known: neither open nor done
    expect(handSteps('core', { checks: [{ id: 'ca', label: 'CA', ok: null }] }).map(s => s.state)).toEqual(['unknown', 'plain', 'unknown']);
    // a step with no check behind it is a plain instruction, and so is every step before the server exists
    expect(handSteps('backup', by('nato/sirtap').servers.backup).map(s => s.state)).toEqual(['plain']);
    expect(handSteps('core').map(s => s.state)).toEqual(['plain', 'plain', 'plain']);
  });

  it('raises attention for a check that fails, a request the host refused, and a cluster without backup server', () => {
    const programmes = serverProgrammes(serversView);
    const items = serversAttention(serversView, programmes);
    expect(items.map(a => [a.key, a.vars.id, a.vars.label ?? ''])).toEqual([['srv.att.check', 'nato/sirtap', 'Secret store'], ['srv.att.noBackup', 'nato/cistest', '']]);
    expect(items[0]).toMatchObject({ tone: 'neg', vars: { kind: 'core', detail: 'sealed' }, why: { key: 'srv.step.core.openbao' } });
    // nato/a400m has no cluster: nothing is missing there; a check that is not known (Keycloak) raises nothing
    const refused: InfraView = { ...serversView, reconcile: { clusters: [], servers: [{ file: 'nato-a400m-core.json', zone: 'nato', program: 'a400m', kind: 'core', action: 'server-create', state: 'refused', detail: 'no VM certificate authority' }] } };
    expect(serversAttention(refused, programmes).map(a => a.key)).toEqual(['srv.att.check', 'srv.att.noBackup', 'srv.att.refused']);
  });

  it('draws where a server lands: five networks, the three interfaces at the fixed addresses', () => {
    const rows = landing(serversView, by('nato/cistest'), 'core');
    expect(rows.map(r => [r.role, r.cidr])).toEqual([['public', '10.102.2.0/24'], ['common', '10.102.52.0/24'], ['private', '10.102.102.0/24'], ['admin', '10.102.152.0/24'], ['backup', '10.102.202.0/24']]);
    const common = rows[1];
    expect(common.core).toEqual({ key: 'srv.land.core.common', eth: 'eth0', address: '10.102.52.5', chip: 'new' });
    expect(common.backup).toEqual({ key: 'srv.land.backup.common', eth: 'eth0', address: '10.102.52.6', chip: 'planned' });
    expect(common.cluster).toBeUndefined();
    expect(common.router).toEqual({ key: 'srv.land.router.leg', chip: 'live' });
    expect(rows[4]).toMatchObject({ isolated: true, router: undefined, cluster: { key: 'srv.land.cluster.backup', chip: 'live' }, core: { eth: 'eth1', address: '10.102.202.5' }, backup: { eth: 'eth1', address: '10.102.202.6' } });
    expect(rows[3]).toMatchObject({ core: { eth: 'eth2', address: '10.102.152.5' }, backup: { eth: 'eth2', address: '10.102.152.6' } });
    expect(rows[0]).toMatchObject({ core: undefined, backup: undefined });
    // a server that exists is drawn as it is, with the addresses the host published
    expect(landing(serversView, by('nato/sirtap'), 'backup')[1].core).toMatchObject({ address: '10.102.51.5', chip: 'live' });
  });

  it('knows its pull requests and follows them in what the host did with the servers', () => {
    const body = '```json\n{"zone":"nato","program":"cistest","kind":"core"}\n```';
    const asked = pull('console/server-nato-cistest-core-mc4a1b', { body });
    expect(pullKind(asked)).toBe('New cluster server');
    expect(pullKind(pull('console/serverdel-nato-cistest-core-mc4a1b'))).toBe('Delete cluster server');
    expect(pullKind(pull('console/seg-nato-cistest-mc4a1b'))).toBe('New segregation');
    expect(isServerPull(asked) && isServerPull(pull('console/serverdel-nato-x-core-1'))).toBe(true);
    expect(isServerPull(pull('console/seg-nato-server-1'))).toBe(false);
    expect(serverPull([asked], 'nato', 'cistest', 'core')).toBe(asked);
    expect(lifecycle(asked)).toMatchObject({ label: 'Waiting for review' });
    const merged = { ...asked, merged: '2026-12-01T09:00:00Z' };
    const step = (more: Partial<ReconcileStep>) => ({ finished: '2026-12-01T09:06:00Z', clusters: [], servers: [{ file: 'nato-cistest-core.json', zone: 'nato', program: 'cistest', kind: 'core', action: 'server-create', state: 'pending', ...more }] });
    expect(lifecycle(merged, { clusters: [] })).toMatchObject({ label: 'Merged · waiting for the host' });
    expect(lifecycle(merged, step({ state: 'refused', detail: 'no VM certificate authority' }))).toEqual({ label: 'Refused by the host', tone: 'bad', detail: 'no VM certificate authority' });
    expect(lifecycle(merged, step({ state: 'ok', last: { action: 'server-create', state: 'done', at: '2026-12-01T09:05:00Z' } }))).toMatchObject({ label: 'Done', tone: 'ok' });
    expect(lifecycle(merged, step({ state: 'failed', last: { action: 'server-create', state: 'failed', detail: 'onevm: no room', at: '2026-12-01T09:05:00Z' } }))).toMatchObject({ label: 'Failed', detail: 'onevm: no room' });
    // the step of the backup server of the same programme is not the one of this request
    expect(lifecycle(merged, { finished: '2026-12-01T09:06:00Z', clusters: [], servers: [{ zone: 'nato', program: 'cistest', kind: 'backup', action: 'server-create', state: 'ok', last: { action: 'server-create', state: 'done', at: '2026-12-01T09:05:00Z' } }] })).toMatchObject({ label: 'Merged · waiting for the host' });
  });
});
