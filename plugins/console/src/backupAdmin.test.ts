import { askOf, backupChangePull, backupDelivery, bucketRows, daysProblem, isFewer, lockDays, nameProblem } from './backupAdmin';
import type { ConsolePull, ServerConfigFile, ServerConfigState } from './zone';

const NOW = new Date('2026-12-31T10:00:00Z');
const config = (more: Partial<ServerConfigState> = {}): ServerConfigState => ({ digest: 'a', result: 'ok', detail: '', at: '2026-12-31T09:56:00Z', pending: [], buckets: [], disks: [], alerts: [], ...more });
const file = (more: Partial<ServerConfigFile> = {}): ServerConfigFile => ({ zone: 'nato', program: 'sirtap', component: 'backup', rev: 's', digest: 'a', readable: true, ...more });
const bucket = (name: string, more = {}) => ({ name, lock: 'unlocked', vault: true, identity: true, managed: false, ...more });

describe('what the backup server says', () => {
  it('says applied only about the file that is in git', () => {
    expect(backupDelivery(config(), file(), NOW)).toBe('applied');
    expect(backupDelivery(config(), file({ digest: 'b' }), NOW)).toBe('pending');
    expect(backupDelivery(config({ digest: 'none' }), file(), NOW)).toBe('pending');
    expect(backupDelivery(config(), undefined, NOW)).toBe('pending');
    expect(backupDelivery(config({ digest: 'none' }), undefined, NOW)).toBeUndefined();
    for (const result of ['waiting', 'refused', 'failed']) expect(backupDelivery(config({ result }), file(), NOW)).toBe(result);
    expect(backupDelivery(config({ digest: 'none', result: 'failed' }), undefined, NOW)).toBe('failed');
  });
  it('does not know when it does not report, or stopped', () => {
    expect(backupDelivery(undefined, file(), NOW)).toBe('unknown');
    expect(backupDelivery(config({ at: '2026-12-31T09:39:00Z' }), file(), NOW)).toBe('unknown');
    expect(backupDelivery(config({ at: undefined }), file(), NOW)).toBe('unknown');
    expect(backupDelivery(config({ result: 'new-word' }), file(), NOW)).toBe('unknown');
  });
  it('tells whose each bucket is, and the ones on their way', () => {
    const rows = bucketRows(config({ buckets: [bucket('velero'), bucket('old'), bucket('a-1', { managed: true, key: 'delivered' }), bucket('b-1', { managed: true, key: 'stopped' }), bucket('c-1', { managed: true, key: 'missing' })] }), file({ buckets: [{ name: 'a-1' }, { name: 'c-1' }, { name: 'd-1', lock_days: 9 }] }));
    expect(rows.map(r => [r.name, r.kind, r.inFile])).toEqual([['velero', 'platform', false], ['old', 'hand', false], ['a-1', 'delivered', true], ['b-1', 'stopped', false], ['c-1', 'missing', true], ['d-1', 'asked', true]]);
    expect(rows[5].objects).toBeUndefined();
    expect(lockDays(rows[5].lock)).toBe(9);
  });
  it('finds its pull request and no other', () => {
    const pull = (branch: string) => [{ number: 1, title: '', url: '', branch, created: '' }] as ConsolePull[];
    expect(backupChangePull(pull('console/servercfg-nato-sirtap-backup-mc4'), 'nato', 'sirtap')).toBeDefined();
    expect(backupChangePull(pull('console/servercfg-nato-sirtap-backup-backup-mc4'), 'nato', 'sirtap')).toBeUndefined();
    expect(backupChangePull(pull('console/serverset-nato-sirtap-jump-mc4'), 'nato', 'sirtap')).toBeUndefined();
  });
  it('checks what is typed and writes the least', () => {
    expect(nameProblem('Ab', [])?.key).toBe('sad.bk.e.name');
    expect(nameProblem('velero', [])?.key).toBe('sad.bk.e.platform');
    expect(nameProblem('reports', ['reports'])?.key).toBe('sad.bk.e.taken');
    expect(nameProblem(' reports ', [])).toBeUndefined();
    expect([daysProblem(''), daysProblem('30')]).toEqual([undefined, undefined]);
    expect(['0', '1826', '1.5', 'x'].every(d => daysProblem(d))).toBe(true);
    expect(askOf({ id: 1, name: ' reports ', days: '', vault: false })).toEqual({ name: 'reports' });
    expect(askOf({ id: 1, name: 'reports', days: '30', vault: false })).toEqual({ name: 'reports', lock_days: 30, vault: false });
    expect([isFewer({ daily: 14, weekly: 8 }, { daily: 30, weekly: 7 }), isFewer({ daily: 14, weekly: 8 }, { daily: 14, weekly: 8 }), isFewer(undefined, { daily: 7, weekly: 4 })]).toEqual([true, false, false]);
  });
});
