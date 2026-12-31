import type { ClusterServer, ZoneProgram, ZoneView } from './clusterZone';
import { summariseZone } from './clusterZone';
import { backupAsked, backupErrors, backupMessage, backupPullText, type BackupChange, changeBackup, type GitConfig, readConfig } from './serverConfig';

const NOW = '2026-12-31T10:00:00.000Z';
const row = (name: string, more: object = {}) => ({ name, lock: 'unlocked', vault: true, identity: true, objects: 3, bytes: 900, lastWrite: undefined, lastGeneration: undefined, managed: false, key: undefined, ...more });
const backup = {
  name: 'vm-nato-sirtap-backup-0', kind: 'backup', state: 'RUNNING', disks: [], addresses: { common: '10.102.0.6' }, aliases: [], checks: [],
  config: { digest: 'none', result: 'ok', detail: '', at: NOW, pending: [], copies: { daily: 14, weekly: 8 }, buckets: [row('velero'), row('by-hand'), row('reports', { managed: true, key: 'delivered', lock: 'locked(compliance,30d)' })], alerts: [], disks: [] },
} as unknown as ClusterServer;
const viewOf = (server?: ClusterServer, more: object = {}) =>
  ({ warnings: [], drift: [], catalog: [], zones: [{ name: 'nato', status: 'complete', block: '', programs: [{ name: 'sirtap', servers: server ? { backup: server } : {} } as unknown as ZoneProgram] }], ...more }) as unknown as ZoneView;
const doc = { zone: 'nato', program: 'sirtap', component: 'backup', copies: { daily: 14, weekly: 8 }, buckets: [{ name: 'reports', lock_days: 30 }], requested_by: 'user:default/javi', requested_at: '2026-12-30T08:00:00Z' };
const git = readConfig('configuration/server-config/nato-sirtap/backup.json', JSON.stringify(doc), 'sha-1')!;
const change = (more: Partial<BackupChange> = {}, o: { view?: ZoneView; files?: GitConfig[]; pulls?: Array<{ branch: string }> } = {}) =>
  changeBackup(o.view ?? viewOf(backup), o.files ?? [git], o.pulls ?? [], { zone: 'nato', program: 'sirtap', copies: doc.copies, buckets: doc.buckets, base: 'sha-1', ...more }, 'user:default/ana');

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(NOW)));
afterEach(() => jest.useRealTimers());

describe('the rules of the file, as in serverconfig.py of the host', () => {
  const bucket = (more: object) => ({ buckets: [{ name: 'reports', ...more }] });
  const many = (n: number) => ({ buckets: [...Array(n)].map((_, i) => ({ name: `b-${i}0` })) });
  it('takes the good ones', () => {
    for (const good of [{}, bucket({}), bucket({ lock_days: 1825 }), bucket({ lock_days: 1, vault: false }), many(32), { copies: { daily: 7, weekly: 4 } }, { copies: { daily: 90, weekly: 52 } }]) expect(backupErrors(good)).toEqual([]);
  });
  it.each([
    ['name', bucket({ name: 'Ab' })], ['name', bucket({ name: 'ab' })], ['name', bucket({ name: 'reports\n' })], ['name', bucket({ name: 'admin' })], ['platform', bucket({ name: 'velero' })],
    ['platform', bucket({ name: 'mailbox-archive' })], ['twice', { buckets: [{ name: 'reports' }, { name: 'reports' }] }], ['32', many(33)], ['list', { buckets: {} }], ['days', bucket({ lock_days: 0 })],
    ['days', bucket({ lock_days: 1826 })], ['days', bucket({ lock_days: true })], ['days', bucket({ lock_days: '30' })], ['days', bucket({ lock_days: null })], ['lock', bucket({ vault: false })],
    ['true or false', bucket({ vault: 'no', lock_days: 3 })], ['daily', { copies: { daily: 6, weekly: 8 } }], ['daily', { copies: { daily: 91, weekly: 8 } }], ['weekly', { copies: { daily: 14, weekly: 3 } }],
    ['weekly', { copies: { daily: 14 } }], ['weekly', { copies: { daily: 14, weekly: 53 } }], ['not known', bucket({ actions: 'Admin' })],
  ])('refuses: %s', (why, bad) => {
    const found = backupErrors(bad as never);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(why);
  });
});

describe('the change of a backup server', () => {
  it('writes the file whole, without what is only of the console', () => {
    expect(change({ buckets: [...doc.buckets, { name: 'journal-a', lock_days: 1825, vault: true }] })).toEqual({ ...doc, buckets: [{ name: 'reports', lock_days: 30 }, { name: 'journal-a', lock_days: 1825 }], requested_by: 'user:default/ana', requested_at: NOW });
  });
  it('writes the first one only with what is asked', () => {
    const first = change({ base: '', copies: undefined, buckets: [{ name: 'new-one' }] }, { files: [] });
    expect(first).toEqual({ zone: 'nato', program: 'sirtap', component: 'backup', buckets: [{ name: 'new-one' }], requested_by: 'user:default/ana', requested_at: NOW });
  });
  it('needs a server that is there and reports', () => {
    expect(change({}, { view: viewOf() })).toBe('There is no backup server in nato/sirtap: create it first.');
    expect(change({}, { view: viewOf(undefined, { opennebula: false }) })).toBe('OpenNebula does not answer the host: try again when it does.');
    expect(change({}, { view: viewOf({ ...backup, config: undefined }) })).toBe('The backup server of nato/sirtap has not reported yet: its image is older than 0.1.3, or it has just started.');
  });
  it('takes one change at a time, over the file that was read', () => {
    const buckets = [{ name: 'other' }];
    expect(change({ buckets }, { pulls: [{ branch: 'console/servercfg-nato-sirtap-backup-mc4a1b' }] })).toBe('There is already a change of the backup server of nato/sirtap waiting: finish or cancel it first.');
    expect(change({ buckets, base: 'sha-0' })).toBe('Somebody changed the backup server of nato/sirtap meanwhile: reload the page.');
    expect(change()).toBe('Nothing changes in the backup server of nato/sirtap.');
    expect(change({}, { files: [readConfig(git.file, '{', 'sha-1')!] })).toBe('The file of the backup server of nato/sirtap in git cannot be read: correct it there first.');
  });
  it('refuses what the server would refuse', () => {
    expect(change({ buckets: [{ name: 'by-hand' }] })).toContain('by-hand is on the server and was not made from git');
    expect(change({ buckets: [{ name: 'reports', lock_days: 31 }] })).toContain('reports: its lock and its place in the vault are chosen when it is made');
    expect(change({ buckets: [{ name: 'reports' }] })).toContain('chosen when it is made');
    expect(change({ buckets: [{ name: 'reports', lock_days: 30, vault: false }] })).toContain('chosen when it is made');
    expect(change({ copies: { daily: 3, weekly: 8 } })).toContain('daily');
    expect(change({ buckets: 'x' })).toContain('list');
  });
  it('changes nothing of a server that does not say what it has', () => {
    for (const more of [{ missing: { backup: 'the store is down' } }, { running: false }, { copies: undefined }]) {
      const view = viewOf({ ...backup, config: { ...backup.config!, ...more } });
      expect(change({ copies: { daily: 30, weekly: 8 } }, { view })).toBe('The backup server of nato/sirtap does not say what it has now: try again when it does.');
    }
  });
  it('knows what was made from git when git has no list any more', () => {
    const state = backup.config!;
    const first = change({ base: '', copies: undefined, buckets: [{ name: 'extra' }] }, { files: [] }) as never;
    expect(backupMessage(undefined, first, state)).toBe('console: change the backup server of nato/sirtap (stops the key of reports)');
    expect(backupPullText(undefined, first, state)).toContain('- Bucket `reports` leaves the file: its key stops working.');
    const whole = change({ base: '', copies: undefined, buckets: [{ name: 'reports', lock_days: 30 }, { name: 'extra' }] }, { files: [] }) as never;
    expect(backupMessage(undefined, whole, state)).toBe('console: change the backup server of nato/sirtap');
    expect(backupPullText(undefined, whole, state)).toContain('- Bucket `reports` is in the file again, as it is.');
    const stopped = { ...state, buckets: [row('reports', { managed: true, key: 'stopped', identity: false, lock: 'locked(compliance,30d)' })] };
    expect(backupMessage(undefined, first, stopped)).toBe('console: change the backup server of nato/sirtap');
    expect(backupPullText(undefined, whole, stopped)).toContain('- Bucket `reports` gets a new key, with the data and the lock it has.');
  });
  it('says in the title what is lost', () => {
    const title = (more: Partial<BackupChange>) => backupMessage(git, change(more) as never, backup.config!);
    expect(title({ copies: { daily: 30, weekly: 8 } })).toBe('console: change the backup server of nato/sirtap');
    expect(title({ copies: { daily: 7, weekly: 8 } })).toBe('console: change the backup server of nato/sirtap (keeps fewer copies)');
    expect(title({ buckets: [], copies: { daily: 7, weekly: 8 } })).toBe('console: change the backup server of nato/sirtap (keeps fewer copies, stops the key of reports)');
  });
  it('explains each line in the pull request', () => {
    const text = (more: Partial<BackupChange>) => backupPullText(git, change(more) as never, backup.config!);
    expect(text({ copies: { daily: 7, weekly: 9 } })).toContain('- Copies: 14 daily and 8 weekly → 7 daily and 9 weekly. Fewer copies apply 7 days after the merge, and then the old ones are deleted.');
    expect(text({ buckets: [] })).toContain('- Bucket `reports` leaves the file: its key stops working. Its data stays.');
    expect(text({ buckets: [...doc.buckets, { name: 'scratch', lock_days: 3, vault: false }] })).toContain('- Bucket `scratch` is made: nobody can delete a version for 3 days, without a second copy in the vault. Its key goes to OpenBao, `platform/backup-clients/scratch`.');
  });
});

describe('what is read', () => {
  it('takes the fields of the page in JSON', () => {
    expect(backupAsked({ copies: '{"daily":7,"weekly":4}', buckets: '[]' })).toEqual({ copies: { daily: 7, weekly: 4 }, buckets: [] });
    expect(backupAsked({ zone: 'nato' })).toEqual({});
    expect(backupAsked({ buckets: 'x' })).toBe('buckets must be JSON.');
  });
  it('keeps the digest of the bytes of git, to compare with the report', () => {
    expect(readConfig('configuration/server-config/nato-sirtap/backup.json', '{}', 's')).toMatchObject({ zone: 'nato', program: 'sirtap', component: 'backup', digest: '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a' });
    expect(readConfig('configuration/server-config/nato-a400m-2/backup.json', '{}', 's')).toMatchObject({ zone: 'nato', program: 'a400m-2' });
    expect(readConfig('configuration/server-config/README.md', '', 's')).toBeUndefined();
    expect(readConfig('configuration/server-config/nato-sirtap/other.json', '{}', 's')).toBeUndefined();
  });
  it('takes the report of topology.json', () => {
    const config = { digest: 'abc', result: 'waiting', detail: 'OpenBao is sealed', at: NOW, counted_at: NOW, pending: [{ what: 'bucket', name: 'x-1', why: 'OpenBao is sealed' }, { what: 'copies', daily: 7, weekly: 4, at: NOW }], copies: { daily: 14, weekly: 8 },
      buckets: [{ name: 'velero', lock: 'unlocked', vault: true, identity: true, objects: null, bytes: 5, last_write: null, last_generation: 'gen-2026-12-30', managed: false, key: null }], disks: [{ mount: '/srv/backup', pct: 41 }], alerts: ['ALERT x'], last_verify: { at: NOW, ok: true }, running: false, missing: { backup: 'why', other: 4 } };
    const view = summariseZone({ zones: [{ name: 'nato', programs: [{ name: 'sirtap', servers: { backup: { name: 'v', kind: 'backup', state: 'RUNNING', config } } }] }] } as never);
    const got = view.zones[0].programs[0].servers!.backup!.config!;
    expect(got).toMatchObject({ digest: 'abc', result: 'waiting', countedAt: NOW, copies: { daily: 14, weekly: 8 }, lastVerify: { at: NOW, ok: true }, disks: [{ mount: '/srv/backup', pct: 41 }] });
    expect(got.buckets).toEqual([{ name: 'velero', lock: 'unlocked', vault: true, identity: true, bytes: 5, lastGeneration: 'gen-2026-12-30', managed: false }]);
    expect(got.pending).toEqual(config.pending);
    expect([got.running, got.missing]).toEqual([false, { backup: 'why' }]);
  });
});
