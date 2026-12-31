import type { ArchiveRecord, SeenActivity, ServerArchive } from './mailboxEvidence';

/** The answers of the backend for sirtap, for the tests and the captures; now: the time of the reader. */
const at = (now: number, minutes: number) => new Date(now - minutes * 60_000).toISOString();

export const activity = (now: number, days = 1): SeenActivity => ({
  known: true, since: at(now, days * 1440), heard: at(now, 5), refused: 4, infected: 1, blocked: 0,
  events: [
    { at: at(now, 5), kind: 'clean', programme: 'sirtap', user: 'app-orders', ip: '192.0.2.18', channel: 'orders', file: 'order-0114.xml' },
    { at: at(now, 30), kind: 'refused', programme: 'sirtap', user: 'm.lang', ip: '192.0.2.44', detail: 'not in the group' },
    { at: at(now, 200), kind: 'infected', programme: 'sirtap', user: 'j.perez', ip: '192.0.2.31', channel: 'drawings', file: '<b>tool</b>.zip', detail: 'Win.Test.EICAR_HDB-1' },
    { at: at(now, 300), kind: 'warning', detail: 'the clock is not synchronised' },
  ],
});
export const serverArchive = (now: number): ServerArchive => ({
  at: at(now, 3), last_contact: at(now, 4), last_record: at(now, 5), waiting: 0, series: 1, seq: 4182, stopped: null, bytes: 31.4 * 2 ** 30, limit_gb: 100,
  keep_days: 1825, keep_wanted: null, full_on: '2027-05-01', collected: true, verified: at(now, 1500), alerts: [], max_limit_gb: 200, max_keep_days: 3650,
});
const sha = (x: string) => x.repeat(64);
export const records = (now: number): ArchiveRecord[] => [
  { series: 1, seq: 4182, at: at(now, 5), channel: 'orders', name: 'order-0114.xml', user: 'app-orders', size: 204800, state: 'delivered', sha256: sha('a'), copy_sha256: sha('b'), events: [{ at: at(now, 5), what: 'received', user: 'app-orders' }, { at: at(now, 5), what: 'delivered' }] },
  { series: 1, seq: 4171, at: at(now, 40), channel: 'drawings', name: 'wing-panel-rev7.step', user: 'j.perez', size: 612_000_000, state: 'taken', sha256: sha('c'), copy_sha256: sha('d'), events: [{ at: at(now, 40), what: 'received', user: 'j.perez' }, { at: at(now, 34), what: 'delivered' }, { at: at(now, 20), what: 'taken', user: 'app-orders' }] },
  { series: 1, seq: 4152, at: at(now, 200), channel: 'drawings', name: '<b>tool</b>.zip', user: 'j.perez', size: 44_000_000, state: 'infected', sha256: sha('e'), copy_sha256: null, events: [{ at: at(now, 200), what: 'received', user: 'j.perez' }, { at: at(now, 199), what: 'something <i>new</i>' }] },
  { series: 1, seq: 4140 },
];
