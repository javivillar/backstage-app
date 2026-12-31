import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import request from 'supertest';
import { gitWith, mailboxFiles } from './__fixtures__/mailboxGit';
import cluster from './cluster';
import { type ActivityAsk, activityQuery, eventOf, mailboxActivity, withoutNames } from './mailboxActivity';
import { wazuhReader } from './wazuhReader';

jest.mock('./wazuhReader', () => ({ wazuhReader: jest.fn() }));
const reader = wazuhReader as jest.Mock;

const NOW = Date.parse('2026-12-31T12:00:00Z');
const VM = 'vm-nato-landing-sftpgo-0';
const ask = (more: Partial<ActivityAsk> = {}): ActivityAsk => ({ vm: VM, programmes: ['sirtap', 'cistest'], days: 1, ...more });
type Alert = { timestamp: string; agent: { name: string }; rule: { id: string }; full_log?: string; data?: Record<string, any> };
/** As Wazuh writes it; ago: in hours. */
const alert = (rule: number, data?: Record<string, unknown>, { ago = 1, vm = VM, log = undefined as string | undefined } = {}): Alert => ({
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
  const [[field, v]] = Object.entries<any>(x);
  const all = (list: any) => [list ?? []].flat();
  switch (kind) {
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
const indexerWith = (alerts: Alert[]) => async (q: any) => {
  const found = alerts.filter(a => matches(a, q.query)).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { hits: found.filter(a => matches(a, q.post_filter)).slice(0, q.size) as Array<Record<string, unknown>>, aggregations: counted(found, q.aggs) };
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
    [100712, 'refused', alert(100712, failed('cistest.ana')), { programme: 'cistest', user: 'ana', ip: '192.0.2.44', detail: 'user "cistest.ana" does not exist' }],
    [100715, 'refused', alert(100715, failed('root')), { user: 'root', ip: '192.0.2.44', detail: 'user "root" does not exist' }],
    [100713, 'blocked', alert(100713, ban('198.51.100.77')), { ip: '198.51.100.77' }],
    [100716, 'login', alert(100716, { sender: 'login', ip: '192.0.2.31', srcip: '192.0.2.31', username: 'sirtap.jperez', method: 'publickey' }), { programme: 'sirtap', user: 'jperez', ip: '192.0.2.31', detail: 'publickey' }],
    [100717, 'error', alert(100717, { level: 'error', sender: 'sftpd', message: 'failed to accept' }), { detail: 'failed to accept' }],
    [100719, 'warning', alert(100719, undefined, { log: 'Dec 31 11:00:00 vm refresquito-sftpgo[700]: WARNING no data disk: the files stay' }), { detail: 'no data disk: the files stay' }],
  ])('rule %i is %s', (_rule, kind, one, rest) => {
    expect(eventOf(one, ask())).toEqual({ at: '2026-12-31T11:00:00.000Z', kind, ...rest });
  });

  it.each([100700, 100701, 100710, 100711, 100714, 100718, 100720, 5710])('rule %i is no event', rule => {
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
    expect(file('"/send/orders/cut')).toMatchObject({ file: '"/send/orders/cut' });
    expect(file('/report 2026.pdf')).toMatchObject({ file: '/report 2026.pdf' });
    expect(file(`/send/orders/${'x'.repeat(5000)}`)!.file!.length).toBeLessThanOrEqual(1000);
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
    alert(100712, { ...failed(''), login_type: 'no_auth_tried' }),
    alert(100703, scan('INFECTED')), alert(100705, scan('INFECTED', {}, 'sirtap2.x')), alert(100708, scan('INFECTED', {}, 'cistest.ana')),
    alert(100713, ban('198.51.100.77')), alert(100713, ban('198.51.100.77')), alert(100713, ban('198.51.100.78')),
    alert(100712, failed('sirtap.jperez'), { ago: 30 }), alert(100713, ban('198.51.100.79'), { ago: 30 }),
  ];

  it('are of the whole mailbox, without what nobody can count', async () => {
    const a = await seen(some());
    expect(a).toMatchObject({ since: '2026-12-30T12:00:00.000Z', heard: '2026-12-31T11:00:00.000Z', refused: 4, infected: 3, blocked: 2 });
    expect(a).not.toHaveProperty('delivered');
    expect(a.events).toHaveLength(10);
  });

  it('are of a programme, and a blocked address is of all of them', async () => {
    const a = await seen(some(), { programme: 'sirtap' });
    expect(a).toMatchObject({ refused: 2, infected: 1, blocked: 2 });
    expect(a.events.map(e => e.programme ?? e.kind).sort()).toEqual(['blocked', 'blocked', 'blocked', 'sirtap', 'sirtap', 'sirtap']);
  });

  it('are of 7 days', async () => {
    expect(await seen(some(), { days: 7 })).toMatchObject({ since: '2026-12-24T12:00:00.000Z', refused: 5, infected: 3, blocked: 3 });
  });

  it('never have the ones of another mailbox', async () => {
    const other = ['vm-occar-landing-sftpgo-0', `${VM}0`, 'sftpgo-0'].flatMap(vm => [alert(100712, failed('sirtap.jperez'), { vm }), alert(100713, ban('203.0.113.9'), { vm })]);
    expect(await seen([...other, alert(502)])).toMatchObject({ refused: 0, infected: 0, blocked: 0, events: [] });
  });

  it('are counted by the indexer and not from the events, that are the 200 newest', async () => {
    const a = await seen(Array.from({ length: 450 }, (_x, i) => alert(100712, failed('sirtap.jperez'), { ago: 20 - i / 100 })));
    expect(a.refused).toBe(450);
    expect(a.events).toHaveLength(200);
    expect(a.events[0].at > a.events[199].at).toBe(true);
    expect(a.events[0].at).toBe(a.heard);
  });

  it('are 0 only when Wazuh heard that VM in that time', async () => {
    expect(await seen([alert(502)])).toMatchObject({ refused: 0, infected: 0, blocked: 0 });
    const since = '2026-12-30T12:00:00.000Z';
    expect(await seen([])).toEqual({ known: true, since, heard: null, events: [] });
    expect(await seen([alert(502, undefined, { ago: 48 })])).toEqual({ known: true, since, heard: '2026-12-29T12:00:00.000Z', events: [] });
    expect(await seen([alert(502, undefined, { ago: 48 })], { days: 7 })).toMatchObject({ refused: 0 });
  });

  it('do not say 0 addresses when one was blocked and nobody said which', async () => {
    expect(await seen([alert(100713, { sender: 'defender' })])).not.toHaveProperty('blocked');
  });

  it('are not known when the answer does not have them', async () => {
    const search = async () => ({ hits: [], aggregations: { heard: { value: NOW }, asked: {} } });
    await expect(mailboxActivity(search, ask(), NOW)).rejects.toThrow('figures');
  });

  it('come with the fields that are used and no more', () => {
    expect(activityQuery(ask(), NOW)).toMatchObject({ size: 200, _source: expect.not.arrayContaining(['*']) });
  });
});

it('who only reads gets when, what and of which programme', async () => {
  const a = await seen([alert(100703, scan('INFECTED', { detail: 'Win.Test' })), alert(100713, ban('198.51.100.77')), alert(100712, failed('john.smith'))]);
  const cut = withoutNames(a);
  expect(cut).toEqual({ ...a, events: a.events.map(({ at, kind, programme }) => (programme ? { at, kind, programme } : { at, kind })) });
  expect(JSON.stringify(cut)).not.toMatch(/jperez|john|smith|a\.pdf|orders|192\.|198\.|Win\.Test/);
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
