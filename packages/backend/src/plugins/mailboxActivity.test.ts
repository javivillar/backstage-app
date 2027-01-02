import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { ConfigReader } from '@backstage/config';
import { execFileSync } from 'node:child_process';
import type { ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { gitWith, mailboxFiles } from './__fixtures__/mailboxGit';
import cluster from './cluster';
import { type ActivityAsk, eventOf, mailboxActivity, withoutNames } from './mailboxActivity';
import { WazuhError, wazuhReader } from './wazuhReader';

jest.mock('./wazuhReader', () => ({ ...jest.requireActual('./wazuhReader'), wazuhReader: jest.fn() }));
const reader = wazuhReader as jest.Mock;

const NOW = Date.parse('2026-12-31T12:00:00Z');
const VM = 'vm-nato-landing-sftpgo-0';
const ask = (more: Partial<ActivityAsk> = {}): ActivityAsk => ({ vm: VM, programmes: ['sirtap', 'cistest'], days: 1, ...more });
type Alert = { timestamp: string; agent: { name: string }; rule: { id: string }; location: string; full_log?: string; data?: Record<string, any> };
/** As Wazuh writes it; ago: in hours. */
const alert = (rule: number, data?: Record<string, unknown>, { ago = 1, vm = VM, log = undefined as string | undefined, location = 'journald' } = {}): Alert => ({
  location,
  timestamp: new Date(NOW - ago * 3_600_000).toISOString().replace('Z', '+0000'), agent: { name: vm }, rule: { id: String(rule) }, ...(log ? { full_log: log } : {}), ...(data ? { data } : {}),
});
const scan = (result: string, more: Record<string, unknown> = {}, dstuser = 'sirtap.jperez') =>
  ({ dstuser, srcip: '192.0.2.31', protocol: 'SFTP', sftpscan: { result, path: '/send/orders/a.pdf', size: '68', ...more } });
const failed = (username: string, srcip = '192.0.2.44') => ({ level: 'debug', sender: 'connection_failed', client_ip: srcip, username, login_type: 'publickey', protocol: 'SSH', error: `user "${username}" does not exist`, srcip });
const ban = (srcip: string) => ({ level: 'info', sender: 'defender', client_ip: srcip, protocol: 'SSH', event: 'banned', srcip });

/** What OpenSearch does with the parts of a search that are used here. */
const valueOf = (a: unknown, field: string): any => field.split('.').reduce((o: any, k) => o?.[k], a);
function matches(a: Alert, q: any): boolean {
  const [[kind, x]] = Object.entries<any>(q);
  const [[field, v] = ['', undefined]] = Object.entries<any>(x);
  const all = (list: any) => [list ?? []].flat();
  switch (kind) {
    case 'match_all': return true;
    case 'term': return valueOf(a, field) === v;
    case 'terms': return v.includes(valueOf(a, field));
    case 'prefix': return String(valueOf(a, field) ?? '').startsWith(v);
    case 'exists': return valueOf(a, x.field) !== undefined;
    case 'range': return Date.parse(valueOf(a, field)) >= Date.parse(v.gte);
    case 'bool': return all(x.filter).every(f => matches(a, f)) && !all(x.must_not).some(f => matches(a, f)) && (!x.should || x.should.some((f: any) => matches(a, f)));
    default: throw new Error(`not known here: ${kind}`);
  }
}
function counted(alerts: Alert[], aggs: any): any {
  return Object.fromEntries(Object.entries<any>(aggs).map(([name, g]) => {
    if (g.max) return [name, { value: alerts.length ? Math.max(...alerts.map(a => Date.parse(valueOf(a, g.max.field)))) : null }];
    if (g.cardinality) return [name, { value: new Set(alerts.map(a => valueOf(a, g.cardinality.field)).filter(v => v !== undefined)).size }];
    const some = alerts.filter(a => matches(a, g.filter));
    return [name, { doc_count: some.length, ...(g.aggs ? counted(some, g.aggs) : {}) }];
  }));
}
/** Only the fields that were asked for. */
function only(a: Alert, fields: string[]): Record<string, unknown> {
  const out: any = {};
  for (const f of fields) {
    const v = valueOf(a, f);
    const path = f.split('.');
    if (v !== undefined) path.slice(0, -1).reduce((o, k) => (o[k] ??= {}), out)[path.at(-1)!] = v;
  }
  return out;
}
const indexerWith = (alerts: Alert[]) => async (q: any) => {
  const found = alerts.filter(a => matches(a, q.query)).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { hits: found.slice(0, q.size).map(a => only(a, q._source ?? [])), aggregations: counted(found, q.aggs ?? {}) };
};
const seen = async (alerts: Alert[], more: Partial<ActivityAsk> = {}) => {
  const a = await mailboxActivity(indexerWith(alerts), ask(more), NOW);
  if (!a.known) throw new Error('not known');
  return a;
};

describe('an alert as an event', () => {
  const who = { programme: 'sirtap', user: 'jperez', ip: '192.0.2.31', channel: 'orders', file: 'a.pdf' };
  const kept = '/srv/sftpgo/quarantine/sirtap/20261231T110000Z-1-x';
  it.each<[number, string, Alert, object]>([
    [100702, 'clean', alert(100702, scan('CLEAN')), who],
    [100703, 'infected', alert(100703, scan('INFECTED', { detail: 'Win.Test.EICAR_HDB-1', quarantine: kept })), { ...who, detail: 'Win.Test.EICAR_HDB-1' }],
    [100705, 'infected', alert(100705, scan('INFECTED', { detail: 'Win.Test.EICAR_HDB-1', quarantine: 'FAILED-deleted' })), { ...who, detail: 'Win.Test.EICAR_HDB-1; quarantine: FAILED-deleted' }],
    [100708, 'infected', alert(100708, scan('INFECTED', { detail: 'Win.Test.EICAR_HDB-1', quarantine: kept })), { ...who, detail: 'Win.Test.EICAR_HDB-1' }],
    [100704, 'notScanned', alert(100704, scan('NOT-SCANNED', { detail: 'rc=2 ERROR', quarantine: kept })), { ...who, detail: 'rc=2 ERROR' }],
    [100706, 'notScanned', alert(100706, scan('NOT-SCANNED', { detail: 'rc=124', quarantine: 'FAILED-deleted' })), { ...who, detail: 'rc=124; quarantine: FAILED-deleted' }],
    [100709, 'notScanned', alert(100709, scan('NOT-SCANNED', { detail: 'rc=2', quarantine: kept })), { ...who, detail: 'rc=2' }],
    [100707, 'vanished', alert(100707, { dstuser: 'sirtap.jperez', sftpscan: { path: '/send/orders/a.pdf' } }), { programme: 'sirtap', user: 'jperez', channel: 'orders', file: 'a.pdf' }],
    [100782, 'delivered', alert(100782, scan('SEALED')), who],
    [100783, 'delivered', alert(100783, scan('ACCEPTED')), who],
    [100784, 'notDelivered', alert(100784, { dstuser: 'sirtap.jperez', sftpscan: { result: 'REFUSED', event: 'upload', path: '"/send/orders/a: b.xml"', detail: 'the channel is at its limit of 500 MB' } }), { programme: 'sirtap', user: 'jperez', channel: 'orders', file: 'a: b.xml', detail: 'the channel is at its limit of 500 MB' }],
    [100784, 'notDelivered', alert(100784), {}],
    [100785, 'notDelivered', alert(100785, scan('REFUSED-virus', { detail: 'Win.Test.EICAR_HDB-1' })), { ...who, detail: 'virus: Win.Test.EICAR_HDB-1' }],
    [100785, 'notDelivered', alert(100785, scan('REFUSED-name-taken')), { ...who, detail: 'name-taken' }],
    [100786, 'notDelivered', alert(100786, scan('REFUSED-no-room', { detail: 'No space left on device' })), { ...who, detail: 'no-room: No space left on device' }],
    [100787, 'waiting', alert(100787, { mailbox: { programme: 'sirtap', since: '2026-12-30T10:00:00Z' }, sftpscan: { path: '/send/orders/a.pdf', detail: 'its turn has not come' } }), { programme: 'sirtap', channel: 'orders', file: 'a.pdf', detail: 'its turn has not come' }],
    [100787, 'waiting', alert(100787, { mailbox: { programme: 'other' }, sftpscan: { path: '/send/orders/a.pdf' } }), { channel: 'orders', file: 'a.pdf' }],
    [100712, 'refused', alert(100712, failed('cistest.ana')), { programme: 'cistest', user: 'ana', ip: '192.0.2.44', detail: 'user "cistest.ana" does not exist' }],
    [100715, 'refused', alert(100715, failed('root')), { user: 'root', ip: '192.0.2.44', detail: 'user "root" does not exist' }],
    [100713, 'blocked', alert(100713, ban('198.51.100.77')), { ip: '198.51.100.77' }],
    [100716, 'login', alert(100716, { sender: 'login', ip: '192.0.2.31', srcip: '192.0.2.31', username: 'sirtap.jperez', method: 'publickey' }), { programme: 'sirtap', user: 'jperez', ip: '192.0.2.31', detail: 'publickey' }],
    [100717, 'error', alert(100717, { level: 'error', sender: 'sftpd', message: 'failed to accept' }), { detail: 'failed to accept' }],
    [100719, 'warning', alert(100719, undefined, { log: 'Dec 31 11:00:00 vm refresquito-sftpgo[700]: WARNING no data disk: the files stay' }), { detail: 'no data disk: the files stay' }],
    [100791, 'warning', alert(100791, { mailbox: { state: 'ALIVE', result: 'failed', programmes: '2' } }), { detail: 'ALIVE: failed' }],
    [100792, 'warning', alert(100792, { mailbox: { state: 'OUTBOX WAITS', programme: 'sirtap', detail: '3 files' } }), { programme: 'sirtap', detail: 'OUTBOX WAITS: 3 files' }],
  ])('rule %i is %s', (_rule, kind, one, rest) => {
    expect(eventOf(one, ask())).toEqual({ at: '2026-12-31T11:00:00.000Z', kind, ...rest });
  });

  it.each([100700, 100701, 100710, 100711, 100714, 100718, 100720, 100780, 100781, 100788, 100790, 5710])('rule %i is no event', rule => {
    expect(eventOf(alert(rule, scan('CLEAN')), ask())).toBeUndefined();
  });

  it.each([
    ['no dot', 'admin', { user: 'admin' }],
    ['a dot and no programme of the mailbox', 'john.smith', { user: 'john.smith' }],
    ['a name with dots', 'sirtap.j.perez', { programme: 'sirtap', user: 'j.perez' }],
    ['nothing before the dot', '.x', { user: '.x' }],
    ['nothing after the dot', 'sirtap.', { programme: 'sirtap' }],
    ['the name of a programme alone', 'sirtap', { user: 'sirtap' }],
  ])('a login with %s', (_what, login, rest) => {
    const { at: _at, kind: _kind, ip: _ip, detail: _detail, ...found } = eventOf(alert(100712, failed(login)), ask())!;
    expect(found).toEqual(rest);
  });

  it('reads the name of a file that the mailbox wrote in quotes, and keeps any name as text', () => {
    const file = (path: string) => eventOf(alert(100702, scan('CLEAN', { path })), ask());
    expect(file('"/send/orders/my \\"<b>\\u202e.pdf"')).toMatchObject({ channel: 'orders', file: 'my "<b>\u202e.pdf' });
    expect(file('/report 2026.pdf')).toMatchObject({ file: '/report 2026.pdf' });
    expect(file(`/send/orders/${'x'.repeat(5000)}`)!.file!.length).toBeLessThanOrEqual(1000);
  });

  it('marks a name that the decoder cut, and does not tell what follows it as the reason', () => {
    // the name of the file has " size=": what the decoder of now takes from that line
    const cut = alert(100703, scan('INFECTED', { path: '"/send/orders/a \\"b', detail: 'clean.pdf" size=68 detail=Eicar', quarantine: '/q' }));
    expect(eventOf(cut, ask())).toEqual({ at: '2026-12-31T11:00:00.000Z', kind: 'infected', programme: 'sirtap', user: 'jperez', ip: '192.0.2.31', channel: 'orders', file: 'a "b', fileCut: true });
    const other = eventOf(alert(100703, scan('INFECTED', { path: '"/send/orders/a detail=x.pdf"', detail: 'x.pdf" size=68 detail=Eicar', quarantine: '/q' })), ask());
    expect(other).toMatchObject({ file: 'a detail=x.pdf' });
    expect(other).not.toHaveProperty('detail');
    expect(other).not.toHaveProperty('fileCut');
  });

  it('does not take the quotes of a login that somebody typed for the ones of the mailbox', () => {
    expect(eventOf(alert(100712, failed('"sirtap.jperez"')), ask())).toMatchObject({ user: '"sirtap.jperez"' });
    expect(eventOf(alert(100712, failed('"sirtap.jperez"')), ask())).not.toHaveProperty('programme');
  });

  it('is nothing without its date or with the shape of something else', () => {
    expect(eventOf({ ...alert(100702), timestamp: 'x' }, ask())).toBeUndefined();
    expect(eventOf(alert(100702, scan('CLEAN'), { vm: 'vm-occar-landing-sftpgo-0' }), ask())).toBeUndefined();
    for (const odd of [null, 'x', {}, { rule: { id: 'constructor' } }]) expect(eventOf(odd, ask())).toBeUndefined();
    expect(eventOf(alert(100702, { dstuser: 5, sftpscan: 'x' }), ask())).toEqual({ at: '2026-12-31T11:00:00.000Z', kind: 'clean' });
  });
});

describe('the figures', () => {
  const some = () => [
    alert(100712, failed('sirtap.jperez')), alert(100712, failed('cistest.ana')), alert(100712, failed('root')), alert(100715, failed('sirtap.nobody')),
    alert(100712, { ...failed(''), login_type: 'no_auth_tried' }), alert(100712, { ...failed(''), login_type: 'no_auth_tryed' }),
    alert(100703, scan('INFECTED')), alert(100705, scan('INFECTED', {}, 'sirtap2.x')), alert(100708, scan('INFECTED', {}, 'cistest.ana')),
    alert(100713, ban('198.51.100.77')), alert(100713, ban('198.51.100.77')), alert(100713, ban('198.51.100.78')),
    alert(100712, failed('sirtap.jperez'), { ago: 30 }), alert(100713, ban('198.51.100.79'), { ago: 30 }),
  ];

  it('count the files that were delivered, and not the scans', async () => {
    const files = [alert(100702, scan('CLEAN')), alert(100782, scan('SEALED')), alert(100783, scan('ACCEPTED', {}, 'cistest.ana')), alert(100784, { dstuser: 'sirtap.jperez' })];
    expect(await seen(files)).toMatchObject({ delivered: 2 });
    expect(await seen(files, { programme: 'sirtap' })).toMatchObject({ delivered: 1 });
  });

  it('do not say 0 delivered with the rules of before, that only know the scan', async () => {
    const a = await seen([alert(100702, scan('CLEAN'))]);
    expect(a).toMatchObject({ refused: 0, infected: 0 });
    expect(a).not.toHaveProperty('delivered');
    expect(await seen([alert(5501)])).toMatchObject({ delivered: 0 });
  });

  it('are 0, and not unknown, for a mailbox that nobody uses and that says every hour that it is there', async () => {
    expect(await seen([alert(100790, { mailbox: { state: 'ALIVE', result: 'ok' } })])).toMatchObject({ heard: '2026-12-31T11:00:00.000Z', delivered: 0, refused: 0, infected: 0, blocked: 0, events: [] });
  });

  it('have what the mailbox says of itself, with its text', async () => {
    const a = await seen([alert(100792, { mailbox: { state: 'NO SEAL', programme: 'sirtap', detail: 'x' } }), alert(100719, undefined, { log: 'Dec 31 11:00:00 vm refresquito-sftpgo[700]: WARNING no disk' })], { programme: 'sirtap' });
    expect(a.events!.map(e => e.detail).sort()).toEqual(['NO SEAL: x', 'no disk']);
  });

  it('show a large file that waits only to its programme', async () => {
    const waits = (programme?: string) => alert(100787, { ...(programme ? { mailbox: { programme } } : {}), sftpscan: { path: '/send/orders/secret.iso' } });
    const kinds = async (programme: string) => (await seen([waits('sirtap'), waits()], { programme })).events!.map(e => e.programme);
    expect(await kinds('sirtap')).toEqual(['sirtap', undefined]);
    expect(await kinds('cistest')).toEqual([undefined]);
  });

  it('are of the whole mailbox', async () => {
    const a = await seen(some());
    expect(a).toMatchObject({ since: '2026-12-30T12:00:00.000Z', heard: '2026-12-31T11:00:00.000Z', refused: 4, infected: 3, blocked: 2 });
    expect(a).toMatchObject({ delivered: 0 });
    expect(a.events).toHaveLength(10);
  });

  it('are of a programme, and a blocked address is of all of them', async () => {
    const a = await seen(some(), { programme: 'sirtap' });
    expect(a).toMatchObject({ refused: 2, infected: 1, blocked: 2 });
    expect(a.events!.map(e => e.programme ?? e.kind).sort()).toEqual(['blocked', 'blocked', 'blocked', 'sirtap', 'sirtap', 'sirtap']);
  });

  it('are of 7 days', async () => {
    expect(await seen(some(), { days: 7 })).toMatchObject({ since: '2026-12-24T12:00:00.000Z', refused: 5, infected: 3, blocked: 3 });
  });

  it('never have the ones of another mailbox', async () => {
    const other = ['vm-occar-landing-sftpgo-0', `${VM}0`, 'sftpgo-0'].flatMap(vm => [alert(100712, failed('sirtap.jperez'), { vm }), alert(100713, ban('203.0.113.9'), { vm })]);
    expect(await seen([...other, alert(5501)])).toMatchObject({ refused: 0, infected: 0, blocked: 0, events: [] });
  });

  it('are counted by the indexer and not from the events, that are the 200 newest', async () => {
    const a = await seen(Array.from({ length: 450 }, (_x, i) => alert(100712, failed('sirtap.jperez'), { ago: 5 - i / 100 })));
    expect(a).toMatchObject({ refused: 450, cut: true });
    expect(a.events).toHaveLength(200);
    expect(a.events![0].at > a.events![199].at).toBe(true);
    expect(a.events![0].at).toBe(a.heard);
    expect(await seen(some())).not.toHaveProperty('cut');
  });

  it('are not hidden by the collector of the backup, that signs in every minute', async () => {
    const login = (username: string, ago: number) => alert(100716, { username, srcip: '10.0.0.6', method: 'publickey' }, { ago });
    const bot = Array.from({ length: 1000 }, (_x, i) => login(`${i % 2 ? 'sirtap' : 'cistest'}.archive-collector`, i / 60));
    const a = await seen([...bot, alert(100703, scan('INFECTED'), { ago: 20 }), login('sirtap.jperez', 21), alert(100712, failed('sirtap.archive-collector'), { ago: 22 })]);
    expect(a.events!.map(e => [e.kind, e.user])).toEqual([['infected', 'jperez'], ['login', 'jperez'], ['refused', 'archive-collector']]);
    expect(a).not.toHaveProperty('cut');
    // it tells that the VM is there
    expect(a).toMatchObject({ heard: '2026-12-31T12:00:00.000Z', refused: 1, infected: 1, blocked: 0 });
  });

  it('are 0 only when Wazuh hears that VM now', async () => {
    const since = '2026-12-30T12:00:00.000Z';
    expect(await seen([alert(5501)])).toMatchObject({ refused: 0, infected: 0, blocked: 0 });
    expect(await seen([])).toEqual({ known: true, since, heard: null, events: [] });
    expect(await seen([alert(503, undefined, { ago: 2.1 })])).toEqual({ known: true, since, heard: '2026-12-31T09:54:00.000Z', events: [] });
    expect(await seen([alert(503, undefined, { ago: 48 })], { days: 7 })).toEqual({ known: true, since: '2026-12-24T12:00:00.000Z', heard: '2026-12-29T12:00:00.000Z', events: [] });
  });

  it('are the least there was when Wazuh does not hear that VM any more', async () => {
    const a = await seen([alert(100703, scan('INFECTED'), { ago: 5 }), alert(100713, ban('198.51.100.77'), { ago: 6 })]);
    expect(a).toMatchObject({ heard: '2026-12-31T07:00:00.000Z', atLeast: true, infected: 1, blocked: 1 });
    expect(a).not.toHaveProperty('refused');
    expect(await seen(some())).not.toHaveProperty('atLeast');
  });

  it.each<[string, Alert]>([
    ['504, disconnected', alert(504, undefined, { location: 'wazuh-monitord' })],
    ['505, removed', alert(505, undefined, { location: 'wazuh-monitord' })],
    ['506, stopped', alert(506, undefined, { location: 'wazuh-remoted' })],
    ['506, that the agent sends when it stops', alert(506, undefined, { location: 'wazuh-agent' })],
    ['any rule of wazuh-monitord', alert(510, undefined, { location: 'wazuh-monitord' })],
    ['a vulnerability', alert(23505, undefined, { location: 'vulnerability-detector' })],
  ])('do not take for the VM what the manager says of it: %s', async (_what, one) => {
    expect(await seen([one])).toMatchObject({ heard: null, events: [] });
    expect(await seen([one])).not.toHaveProperty('refused');
    expect(await seen([one, alert(503, undefined, { ago: 30 })])).toMatchObject({ heard: '2026-12-30T06:00:00.000Z' });
  });

  it('do not say 0 addresses when one was blocked and nobody said which', async () => {
    expect(await seen([alert(100713, { sender: 'defender' })])).not.toHaveProperty('blocked');
  });

  it('are not known when the answer does not have them', async () => {
    const search = async () => ({ hits: [], aggregations: { heard: { value: NOW }, asked: {} } });
    await expect(mailboxActivity(search, ask(), NOW)).rejects.toThrow('figures');
  });

  it('come also when the events do not fit in an answer, and that is not an empty list', async () => {
    const all = indexerWith(some());
    const search = async (q: any) => {
      if (q.size) throw new WazuhError('its answer is too large', true);
      return all(q);
    };
    const a = await mailboxActivity(search, ask(), NOW);
    expect(a).toMatchObject({ known: true, refused: 4, infected: 3, blocked: 2, eventsMissing: 'too-large' });
    expect(a).not.toHaveProperty('events');
    expect(withoutNames(a)).toEqual(a);
  });

  it('come also when the events do not come for another reason, but not without the figures', async () => {
    const all = indexerWith(some());
    const failing = (when: (q: any) => boolean) => async (q: any) => {
      if (when(q)) throw new WazuhError('no answer');
      return all(q);
    };
    expect(await mailboxActivity(failing(q => q.size), ask(), NOW)).toMatchObject({ refused: 4, eventsMissing: 'unreachable' });
    await expect(mailboxActivity(failing(q => !q.size), ask(), NOW)).rejects.toThrow('no answer');
  });

  it('are asked without any alert, and the whole line only for the warnings of the boot', async () => {
    const asked: any[] = [];
    const all = indexerWith([alert(100719, undefined, { log: 'x vm refresquito-sftpgo[7]: WARNING no data disk' }), alert(100712, failed('sirtap.x'), { log: 'long', ago: 2 })]);
    const a = await mailboxActivity(async q => {
      asked.push(q);
      return all(q);
    }, ask(), NOW);
    expect(a).toMatchObject({ events: [{ kind: 'warning', detail: 'no data disk' }, { kind: 'refused' }] });
    expect(asked.filter(q => q.aggs?.asked).map(q => q.size)).toEqual([0]);
    const lines = asked.filter(q => q._source?.includes('full_log'));
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0].query)).not.toContain('100712');
    expect(lines[0].size).toBeLessThanOrEqual(50);
  });
});

it('who only reads gets when, what and of which programme', async () => {
  const a = await seen([alert(100703, scan('INFECTED', { detail: 'Win.Test', path: '"/send/orders/a.pdf' })), alert(100713, ban('198.51.100.77')), alert(100712, failed('john.smith'))]);
  const cut = withoutNames(a);
  expect(cut).toEqual({ ...a, events: a.events!.map(({ at, kind, programme }) => (programme ? { at, kind, programme } : { at, kind })) });
  expect(JSON.stringify(cut)).not.toMatch(/jperez|john|smith|a\.pdf|orders|192\.|198\.|Win\.Test/);
});

describe('with the real reader and a server', () => {
  const { wazuhReader: realReader } = jest.requireActual<typeof import('./wazuhReader')>('./wazuhReader');
  let pem: string;
  let server: Server;
  let onRequest: (q: any, res: ServerResponse) => void;
  const logger = { warn: jest.fn() };
  beforeAll(async () => {
    // a certificate of this run: there is no key in the repository
    pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', '-', '-out', '-', '-days', '1', '-subj', '/CN=test', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    server = createServer({ key: pem, cert: pem }, (req, res) => {
      let body = '';
      req.on('data', d => (body += d));
      req.on('end', () => onRequest(JSON.parse(body), res));
    });
    await new Promise<void>(done => {
      server.listen(0, '127.0.0.1', done);
    });
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(done => {
      server.close(done);
    });
  });
  beforeEach(() => logger.warn.mockReset());
  const real = () => realReader(new ConfigReader({ console: { wazuh: { nato: { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, user: 'u', password: 'p', ca: pem.slice(pem.indexOf('-----BEGIN CERTIFICATE')) } } } }), 'nato', logger)!;
  const bodyOf = async (alerts: Alert[], q: any) => {
    const { hits, aggregations } = await indexerWith(alerts)(q);
    return JSON.stringify({ timed_out: false, _shards: { failed: 0 }, hits: { hits: hits.map(_source => ({ _source })) }, aggregations });
  };
  const long = (size: number) => Array.from({ length: 250 }, () => alert(100712, failed(`x.${'\u0001'.repeat(size)}`)));

  it('the figures do not depend on how long the logins of a client are', async () => {
    onRequest = async (q, res) => res.end(await bodyOf([...long(6000), alert(100703, scan('INFECTED'))], q));
    const a = await mailboxActivity(real(), ask(), NOW);
    expect(a).toMatchObject({ refused: 250, infected: 1, blocked: 0, eventsMissing: 'too-large' });
    expect(a).not.toHaveProperty('events');
    expect(logger.warn.mock.calls).toEqual([['The Wazuh of nato: its answer has more than 4 MB']]);
  });

  it('a large answer that fits comes whole, also in many pieces', async () => {
    onRequest = async (q, res) => {
      const body = await bodyOf(long(500), q);
      for (let i = 0; i < body.length; i += 50_000) {
        res.write(body.slice(i, i + 50_000));
        await new Promise(done => setTimeout(done, 2));
      }
      res.end();
    };
    const a = await mailboxActivity(real(), ask(), NOW);
    expect(a).toMatchObject({ refused: 250, cut: true });
    expect(a.known && a.events).toHaveLength(200);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a body that does not end is left, and the figures are given if they came', async () => {
    const { timeout } = AbortSignal;
    const short = jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout.call(AbortSignal, 300));
    let slow = (q: any) => q.size > 0;
    onRequest = async (q, res) => {
      const body = await bodyOf([alert(100703, scan('INFECTED'))], q);
      if (slow(q)) res.write(body.slice(0, 20));
      else res.end(body);
    };
    expect(await mailboxActivity(real(), ask(), NOW)).toMatchObject({ infected: 1, eventsMissing: 'unreachable' });
    slow = () => true;
    await expect(mailboxActivity(real(), ask(), NOW)).rejects.toThrow('no answer in 10 seconds');
    short.mockRestore();
  });
});

describe('GET /api/cluster/infra/mailboxes/:zone/:program/activity', () => {
  const realFetch = global.fetch;
  let search: jest.Mock;
  beforeEach(() => {
    global.fetch = gitWith(mailboxFiles()) as unknown as typeof fetch;
    const recent = { ...alert(100703, scan('INFECTED')), timestamp: new Date(Date.now() - 60_000).toISOString() };
    search = jest.fn(indexerWith([recent]));
    reader.mockReset().mockReturnValue(search);
  });
  afterEach(() => {
    global.fetch = realFetch;
  });
  const start = async (admin = true) => {
    const { server } = await startTestBackend({ features: [cluster, mockServices.rootConfig.factory({ data: { console: {
      zone: { namespace: 'cnoe' }, infra: { repo: 'o/infra' }, vms: { repo: 'o/vms' }, actions: { groups: [admin ? 'user:default/mock' : 'group:default/backstage-admin'] },
    } } })] });
    return (path: string) => request(server).get(`/api/cluster/infra/mailboxes/${path}`);
  };

  it('gives an administrator the figures and the events of the VM of that mailbox', async () => {
    const res = await (await start())('nato/landing/activity?programme=sirtap&days=7');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ known: true, refused: 0, infected: 1, blocked: 0, events: [{ kind: 'infected', programme: 'sirtap', user: 'jperez', file: 'a.pdf' }] });
    expect(reader.mock.calls[0][1]).toBe('nato');
    expect(JSON.stringify(search.mock.calls[0][0].query)).toContain(`"agent.name":"${VM}"`);
  });

  it('gives a reader no name, file nor address', async () => {
    const res = await (await start(false))('nato/landing/activity');
    expect(res.body).toMatchObject({ known: true, infected: 1 });
    expect(res.body.events).toEqual([{ at: expect.any(String), kind: 'infected', programme: 'sirtap' }]);
  });

  it('is asked once a minute for all, and a reader gets no name from the answer of an administrator', async () => {
    let who = 'user:default/mock';
    const { server } = await startTestBackend({ features: [cluster, mockServices.userInfo.factory(), mockServices.rootConfig.factory({ data: { console: {
      zone: { namespace: 'cnoe' }, infra: { repo: 'o/infra' }, vms: { repo: 'o/vms' }, actions: { groups: ['user:default/mock'] },
    } } })] });
    const get = (query = '') => request(server).get(`/api/cluster/infra/mailboxes/nato/landing/activity${query}`).set('Authorization', mockCredentials.user.header(who));
    const first = (await get()).body;
    const times = search.mock.calls.length;
    expect(first.events[0]).toMatchObject({ user: 'jperez', file: 'a.pdf' });
    who = 'user:default/reader';
    const second = (await get()).body;
    expect(second.events).toEqual([{ at: expect.any(String), kind: 'infected', programme: 'sirtap' }]);
    who = 'user:default/mock';
    expect((await get()).body).toEqual(first);
    expect(search).toHaveBeenCalledTimes(times);
    await get('?days=7');
    await get('?programme=sirtap');
    expect(search).toHaveBeenCalledTimes(3 * times);
    const later = Date.now() + 61_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    await get();
    clock.mockRestore();
    expect(search).toHaveBeenCalledTimes(4 * times);
  });

  it('does not keep a failure', async () => {
    const get = await start();
    search.mockRejectedValueOnce(new Error('x'));
    expect((await get('nato/landing/activity')).body).toEqual({ known: false, why: 'unreachable' });
    expect((await get('nato/landing/activity')).body).toMatchObject({ known: true });
  });

  it.each<[string, boolean, boolean]>([['did not come', false, true], ['are too large', true, false]])('when the events %s, the next one gets the answer of then or a new one', async (_what, tooLarge, again) => {
    const get = await start();
    const all = search.getMockImplementation()!;
    search.mockImplementation(async q => {
      if (q.size) throw new WazuhError('x', tooLarge);
      return all(q);
    });
    expect((await get('nato/landing/activity')).body).toMatchObject({ infected: 1, eventsMissing: tooLarge ? 'too-large' : 'unreachable' });
    search.mockImplementation(all);
    const { body } = await get('nato/landing/activity');
    expect('events' in body).toBe(again);
  });

  it('asks who is not signed in to do it', async () => {
    const res = await (await start())('nato/landing/activity').set('Authorization', mockCredentials.none.header());
    expect(res.status).toBe(401);
    expect(search).not.toHaveBeenCalled();
  });

  it('says why nothing is known', async () => {
    const get = await start();
    reader.mockReturnValue(undefined);
    expect((await get('nato/landing/activity')).body).toEqual({ known: false, why: 'not-configured' });
    reader.mockReturnValue(async () => {
      throw new Error('x');
    });
    expect((await get('nato/landing/activity')).body).toEqual({ known: false, why: 'unreachable' });
  });

  it.each([
    ['NATO/landing/activity', 400], ['nato/integration/activity', 400], ['nato/landing/activity?days=30', 400], ['nato/landing/activity?days=1&days=7', 400],
    ['nato/landing/activity?programme=', 400], ['nato/landing/activity?programme=zone', 400], ['nato/landing/activity?programme=a&programme=b', 400], ['nato/landing/activity?programme=*', 400],
    ['occar/landing/activity', 404], ['nato/landing/activity?programme=other', 404], ['nato/landing/activity?programme=stray', 404], ['nato/landing/activity?programme=constructor', 404],
  ])('%s is answered with %i, and nothing is asked to Wazuh', async (path, status) => {
    expect((await (await start())(path)).status).toBe(status);
    expect(reader).not.toHaveBeenCalled();
  });

  it('takes a programme that has space and no file yet', async () => {
    expect((await (await start())('nato/landing/activity?programme=cistest')).body).toMatchObject({ known: true, infected: 0 });
  });

  it('says that git is not known, which is not that there is no mailbox', async () => {
    global.fetch = gitWith() as unknown as typeof fetch;
    expect((await (await start())('nato/landing/activity')).status).toBe(502);
  });
});
