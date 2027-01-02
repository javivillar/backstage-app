import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import request from 'supertest';
import { gitWith, mailboxFiles } from './__fixtures__/mailboxGit';
import cluster from './cluster';
import { summariseZone } from './clusterZone';
import { mailboxRecords, recordsOf } from './mailboxArchive';

const mockSecrets = { asked: [] as object[], read: async (): Promise<unknown> => ({}), topology: '' };
jest.mock('@kubernetes/client-node', () => ({
  ...jest.requireActual('@kubernetes/client-node'),
  KubeConfig: class {
    loadFromCluster() {}
    makeApiClient() {
      return {
        readNamespacedConfigMap: async () => ({ data: { 'topology.json': mockSecrets.topology } }),
        readNamespacedSecret: async (which: object) => {
          mockSecrets.asked.push(which);
          return mockSecrets.read();
        },
      };
    }
  },
}));

const AT = '2026-12-31T10:00:00Z';
const SHA = 'a'.repeat(64);
const one = (seq = 7, more: object = {}) => ({
  series: 1, seq, at: AT, channel: 'orders', name: 'order <b>\u202e.xml', user: 'jperez', size: 10, state: 'delivered', sha256: SHA, copy_sha256: SHA, events: [{ at: AT, what: 'received', user: 'jperez' }, { at: AT, what: 'collected' }], ...more,
});
const secretOf = (x: unknown) => ({ data: { 'records.json': Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64') } });
const read = (x: unknown) => recordsOf(secretOf(x).data);
const failsWith = (code: number | undefined) => async () => {
  throw Object.assign(new Error('order.xml of jperez'), { code });
};

describe('the records of a Secret', () => {
  it('come with their names as they are, the newest first', () => {
    expect(read({ at: AT, records: [one(7), one(9), one(1, { series: 2 }), one(8)] })).toEqual({ known: true, at: AT, records: [one(1, { series: 2 }), one(9), one(8), one(7)] });
    expect(read({ at: AT, records: [] })).toEqual({ known: true, at: AT, records: [] });
  });

  it('bring what the backup server wrote of its alerts and its stop, when it is there', () => {
    const stopped = { reason: 'gap', detail: 'record 7 of <b>', since: AT };
    expect(read({ at: AT, records: [], alerts: ['ALERT archive-verify sirtap x', 5], stopped: { ...stopped, secret: 1 }, gaps: [{ by: 'x' }] })).toEqual({ known: true, at: AT, records: [], alerts: ['ALERT archive-verify sirtap x'], stopped });
    expect(read({ at: AT, records: [], alerts: 'x', stopped: null })).toEqual({ known: true, at: AT, records: [], stopped: null });
  });

  it('keep the time of old data', () => {
    expect(read({ at: '2026-01-01T00:00:00+00:00', records: [one()] })).toMatchObject({ known: true, at: '2026-01-01T00:00:00+00:00' });
  });

  it('lose the fields that are not known here, and the ones of another type or too long', () => {
    expect(read({ at: AT, secret: 'x', records: [{ ...one(), ip: '192.0.2.1' }] })).toEqual({ known: true, at: AT, records: [one()] });
    const odd = { series: 1, seq: 7, at: 'yesterday', channel: 5, name: 'x'.repeat(256), user: {}, size: -1, state: 'lost', sha256: 'x', copy_sha256: null, events: [{ at: 1, what: 'w'.repeat(500), ip: 'x' }, 'x', ...Array(80).fill({ what: 'taken' })] };
    const got = read({ at: AT, records: [odd] })!.records[0];
    expect(got).toEqual({ series: 1, seq: 7, copy_sha256: null, events: expect.any(Array), cut: true });
    expect(got.events).toHaveLength(50);
    expect(got.events![0]).toEqual({ what: `${'w'.repeat(199)}…` });
  });

  it('say in a record that some of its events were left out', () => {
    const with_ = (events: unknown[]) => read({ at: AT, records: [one(7, { events })] })!;
    const event = { at: AT, what: 'taken' };
    expect(with_(Array(50).fill(event)).records[0]).not.toHaveProperty('cut');
    expect(with_(Array(51).fill(event)).records[0]).toMatchObject({ cut: true });
    for (const bad of ['x', null, {}, { at: AT }]) expect(with_([event, bad]).records[0]).toMatchObject({ cut: true, events: [event] });
    expect(with_([event, 'x'])).not.toHaveProperty('cut');
  });

  it('say that something was left out', () => {
    expect(read({ at: AT, records: [one(), one(-1), { name: 'a' }, null, 'x'] })).toEqual({ known: true, at: AT, records: [one()], cut: true });
    const many = read({ at: AT, records: Array.from({ length: 201 }, (_x, i) => one(i)) })!;
    expect(many).toMatchObject({ cut: true });
    expect(many.records.map(r => r.seq)).toEqual(Array.from({ length: 200 }, (_x, i) => 200 - i));
  });

  it.each<[string, unknown]>([
    ['no JSON', '{"at"'], ['a list', []], ['nothing', 'null'], ['no time', { records: [] }], ['a time that is none', { at: '2026-99-99T10:00:00Z', records: [] }], ['no list', { at: AT }], ['a list of another type', { at: AT, records: { a: 1 } }],
  ])('are damaged with %s', async (_what, x) => {
    expect(await mailboxRecords(async () => secretOf(x), 'nato', 'sirtap')).toEqual({ known: false, why: 'damaged' });
  });

  it('are damaged with another key, no data, or bytes that are no text', async () => {
    for (const data of [undefined, {}, { other: 'e30=' }, { 'records.json': Buffer.concat([Buffer.from(`{"at":"${AT}","records":[],"x":"`), Buffer.from([0xff]), Buffer.from('"}')]).toString('base64') }]) {
      expect(await mailboxRecords(async () => ({ data }) as never, 'nato', 'sirtap')).toEqual({ known: false, why: 'damaged' });
    }
  });

  it.each([[404, 'none'], [403, 'forbidden'], [500, 'unreachable'], [undefined, 'unreachable']])('with the code %s of Kubernetes are %s', async (code, why) => {
    expect(await mailboxRecords(failsWith(code), 'nato', 'sirtap')).toEqual({ known: false, why });
  });

  it('are not known outside a cluster', async () => {
    expect(await mailboxRecords(undefined, 'nato', 'sirtap')).toEqual({ known: false, why: 'unreachable' });
  });
});

describe('GET /api/cluster/infra/mailboxes/:zone/:program/records', () => {
  const realFetch = global.fetch;
  const host = process.env.KUBERNETES_SERVICE_HOST;
  beforeAll(() => {
    process.env.KUBERNETES_SERVICE_HOST = 'test';
  });
  afterAll(() => {
    if (host === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
    else process.env.KUBERNETES_SERVICE_HOST = host;
  });
  beforeEach(() => {
    global.fetch = gitWith(mailboxFiles()) as unknown as typeof fetch;
    mockSecrets.asked = [];
    mockSecrets.read = async () => secretOf({ at: AT, records: [one()] });
  });
  afterEach(() => {
    global.fetch = realFetch;
  });
  const start = async (admin = true) => {
    const logger = mockServices.logger.mock();
    logger.child.mockReturnValue(logger);
    const { server } = await startTestBackend({ features: [cluster, logger.factory, mockServices.rootConfig.factory({ data: { console: {
      zone: { namespace: 'cnoe' }, infra: { repo: 'o/infra' }, vms: { repo: 'o/vms' }, actions: { groups: [admin ? 'user:default/mock' : 'group:default/backstage-admin'] },
    } } })] });
    return { logger, get: (path: string) => request(server).get(`/api/cluster/infra/mailboxes/${path}`) };
  };

  it('gives an administrator the list, from the Secret of that programme in the namespace of Backstage', async () => {
    const res = await (await start()).get('nato/landing/records?programme=sirtap');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ known: true, at: AT, records: [one()] });
    expect(mockSecrets.asked).toEqual([{ name: 'mailbox-records-nato-sirtap', namespace: 'cnoe' }]);
  });

  it.each(['nato/landing/records?programme=sirtap', 'nato/landing/records', 'occar/landing/records?programme=other'])('refuses who only reads, whatever is asked: %s', async path => {
    const res = await (await start(false)).get(path);
    expect(res.status).toBe(403);
    expect(Object.keys(res.body)).toEqual(['error']);
    expect(mockSecrets.asked).toEqual([]);
  });

  it('asks who is not signed in to do it', async () => {
    const res = await (await start()).get('nato/landing/records?programme=sirtap').set('Authorization', mockCredentials.none.header());
    expect(res.status).toBe(401);
    expect(mockSecrets.asked).toEqual([]);
  });

  it.each([
    ['nato/landing/records', 400], ['nato/landing/records?programme=', 400], ['nato/landing/records?programme=../x', 400], ['nato/landing/records?programme=sirtap&programme=x', 400], ['nato/landing/records?programme=zone', 400],
    ['nato-x/landing/records?programme=sirtap', 400], ['nato/landing/records?programme=other', 404], ['nato/landing/records?programme=stray', 404], ['occar/landing/records?programme=sirtap', 404],
  ])('%s is answered with %i, and no Secret is read', async (path, status) => {
    expect((await (await start()).get(path)).status).toBe(status);
    expect(mockSecrets.asked).toEqual([]);
  });

  it('says why nothing is known, and nothing of the Secret goes to the log', async () => {
    const { get, logger } = await start();
    const ask = async () => (await get('nato/landing/records?programme=sirtap')).body;
    mockSecrets.read = failsWith(403);
    expect(await ask()).toEqual({ known: false, why: 'forbidden' });
    mockSecrets.read = async () => secretOf('{"at": order.xml of jperez');
    expect(await ask()).toEqual({ known: false, why: 'damaged' });
    mockSecrets.read = failsWith(404);
    expect(await ask()).toEqual({ known: false, why: 'none' });
    const said = JSON.stringify([logger.info, logger.warn, logger.error, logger.debug].flatMap(l => l.mock.calls));
    expect(said).toContain('nato/sirtap: forbidden');
    expect(said).toContain('nato/sirtap: damaged');
    expect(said).not.toMatch(/order\.xml|jperez/);
  });
});

describe('the archive that a backup server reports', () => {
  const archive = {
    at: AT, last_contact: AT, last_record: null, waiting: 0, series: 1, seq: 4182, stopped: null, bytes: 5, limit_gb: null, keep_days: 365, keep_wanted: null, full_on: '2027-05-01',
    collected: true, verified: null, alerts: ['ALERT archive-contact x'], max_limit_gb: 200, max_keep_days: 3650,
  };
  const seen = (x?: object, kind = 'backup') => summariseZone({ zones: [{ name: 'nato', enabled: true, programs: [{ name: 'sirtap', servers: { [kind]: { name: 's', kind, ...x } } }] }] })
    .zones[0].programs[0].servers![kind as 'backup']!;

  it('comes with the shape of the server', () => {
    expect(seen({ archive }).archive).toEqual(archive);
    const stopped = { reason: 'gap', detail: 'record 7 is missing', since: AT };
    expect(seen({ archive: { ...archive, stopped } }).archive).toEqual({ ...archive, stopped });
  });

  it.each<[string, object]>([['is older', {}], ['has none', { archive: null }], ['says nothing', { archive: {} }], ['says something else', { archive: 'ok' }]])('is not there when the server %s', (_what, x) => {
    expect(seen(x)).not.toHaveProperty('archive');
  });

  it('loses what is not known here, the list of files above all', () => {
    const got = seen({ archive: { ...archive, records: [one()], hidden: 1, stopped: { reason: 5, file: 'a.xml' }, bytes: '5', seq: 1.5, waiting: -1, collected: 'yes', full_on: 'soon', verified: 'x', alerts: ['a', 5, 'b'.repeat(900), 'c'.repeat(800)] } }).archive!;
    const { bytes: _b, seq: _s, waiting: _w, collected: _c, full_on: _f, verified: _v, ...rest } = archive;
    // stopped for a reason that is not known is still stopped
    expect(got).toEqual({ ...rest, stopped: {}, alerts: ['a', `${'b'.repeat(799)}…`, 'c'.repeat(800)] });
  });

  it('is only of a backup server', () => {
    expect(seen({ archive }, 'core')).not.toHaveProperty('archive');
  });
});

describe('GET /api/cluster/zone', () => {
  const host = process.env.KUBERNETES_SERVICE_HOST;
  beforeAll(() => {
    process.env.KUBERNETES_SERVICE_HOST = 'test';
  });
  afterAll(() => {
    if (host === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
    else process.env.KUBERNETES_SERVICE_HOST = host;
  });
  const alerts = ['ALERT archive-contact nato-landing the last one was at 10:00: 10.0.0.9', 'ALERT archive-disk - the data disk is at 80 %', 'something of 10.0.0.9'];
  const stopped = { reason: 'gap', detail: 'record 7 of 10.0.0.9', since: AT };
  const backup = { name: 's', kind: 'backup', archive: { at: AT, seq: 7, stopped, alerts } };
  const zones = [{ name: 'nato', enabled: true, programs: [{ name: 'sirtap', servers: { backup } }, { name: 'cistest' }] }];

  it('gives the text of the alerts of an archive only to administrators, whoever asks first', async () => {
    mockSecrets.topology = JSON.stringify({ zones });
    let who = 'user:default/reader';
    const { server } = await startTestBackend({ features: [cluster, mockServices.userInfo.factory(), mockServices.rootConfig.factory({ data: { console: { zone: { namespace: 'cnoe' }, actions: { groups: ['user:default/mock'] } } } })] });
    const get = async () => (await request(server).get('/api/cluster/zone').set('Authorization', mockCredentials.user.header(who))).body;
    const archiveOf = (body: any) => body.zones[0].programs[0].servers.backup.archive;
    const cut = { at: AT, seq: 7, stopped: { reason: 'gap' }, alerts: ['ALERT archive-contact', 'ALERT archive-disk', 'ALERT'] };
    const seen = await get();
    expect(archiveOf(seen)).toEqual(cut);
    expect(JSON.stringify(seen)).not.toContain('10.0.0.9');
    who = 'user:default/mock';
    const whole = await get();
    expect(archiveOf(whole)).toEqual({ at: AT, seq: 7, stopped, alerts });
    who = 'user:default/reader';
    expect(archiveOf(await get())).toEqual(cut);
    // the rest is the same for all
    expect({ ...seen, zones: [] }).toEqual({ ...whole, zones: [] });
  });
});
