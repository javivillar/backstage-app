import { mockServices, TestDatabases } from '@backstage/backend-test-utils';
import { ConfigReader } from '@backstage/config';
import express from 'express';
import request from 'supertest';
import { DEFAULT_RULES } from './accessModel';
import { AccessRequestStore, ensureRequestsTable } from './accessRequests';
import { accessRouter } from './accessRoutes';
import { AccessStore, ensureTable } from './accessStore';
import { evidenceRouter } from './evidenceRoutes';
import { ensureSnapshotsTable, EvidenceStore } from './evidenceStore';

/**
 * A Keycloak in memory behind kcAdminFetch: Superset with its administrators (luis) and its users, and the group of
 * every bucket, which only the portal administrators change. ana and luis are local; hugo signs in through the hub.
 */
const tag = (component: string) => ({ 'refresquito.component': [component], 'refresquito.kind': ['role'] });
const GROUPS = [
  { id: 'g-admin', name: 'superset-admin', attributes: tag('superset-oneke') },
  { id: 'g-users', name: 'superset-users', attributes: tag('superset-oneke') },
  { id: 'g-s3', name: 's3-admins', attributes: tag('seaweedfs-oneke') },
  { id: 'g-portal', name: 'backstage-admin', attributes: tag('cnoe-oneke') },
  { id: 'g-hand', name: 'made-by-hand' },
];
let members: Record<string, Set<string>>;
let realmSettings: { attributes?: Record<string, string> } = {};

jest.mock('./actions', () => ({
  ...jest.requireActual('./actions'),
  kcAdminFetch: async (_config: unknown, path: string, init: { method?: string } = {}) => {
    const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
    const users = ['ana', 'luis', 'hugo', 'eva', 'rosa', 'javi'].map(u => ({ id: `u-${u}`, username: u, enabled: true }));
    if (path === '') return answer({ eventsEnabled: false, ...realmSettings });
    if (path.startsWith('/users?briefRepresentation')) return answer(users);
    if (path.startsWith('/groups?')) return answer(GROUPS);
    const of = /^\/groups\/([^/]+)\/members/.exec(path);
    if (of) return answer(users.filter(u => members[of[1]].has(u.username)));
    const named = /^\/users\?username=([^&]+)/.exec(path);
    if (named) return answer(users.filter(u => u.username === named[1]));
    const linked = /^\/users\/u-([^/]+)\/federated-identity$/.exec(path);
    if (linked) return answer(linked[1] === 'hugo' ? [{ identityProvider: 'hub' }] : []);
    const membership = /^\/users\/u-([^/]+)\/groups\/([^/]+)$/.exec(path);
    if (membership && init.method === 'PUT') {
      members[membership[2]].add(membership[1]);
      return answer({}, 204);
    }
    return answer({}, 404);
  },
}));

const databases = TestDatabases.create({ ids: ['SQLITE_3'] });
const REFS: Record<string, string[]> = {
  ana: [],
  hugo: [],
  luis: ['group:default/superset-admin'],
  rosa: ['group:default/backstage-admin'],
  javi: ['group:default/backstage-admin'],
  sec: ['group:default/security-team'],
  eva: ['group:default/superset-users'],
};

async function app(key?: string, settings = {}) {
  const knex = await databases.init('SQLITE_3');
  await ensureTable(knex);
  await ensureTable(knex);
  await ensureRequestsTable(knex);
  await ensureRequestsTable(knex); // twice: the second start finds it
  await ensureSnapshotsTable(knex);
  const store = new AccessStore(knex);
  const requests = new AccessRequestStore(knex);
  const caller = async (req: express.Request) => {
    const user = String(req.headers['x-user']);
    return { credentials: {} as never, entityRef: `user:default/${user}`, ownershipEntityRefs: [`user:default/${user}`, ...REFS[user]] };
  };
  const api = express();
  api.use(
    express.json(),
    accessRouter({
      config: new ConfigReader(settings),
      logger: mockServices.logger.mock(),
      catalog: { getEntities: async () => ({ items: [] }) } as never,
      store,
      requests,
      caller,
    }),
  );
  api.use(
    '/evidence',
    evidenceRouter({ config: new ConfigReader({}), logger: mockServices.logger.mock(), rules: DEFAULT_RULES, store, requests, evidence: new EvidenceStore(knex, key), signs: Boolean(key), key, caller }).router,
  );
  return api;
}

const as = (api: express.Express, user: string) => ({
  get: (path: string) => request(api).get(path).set('x-user', user),
  post: (path: string, body?: object) => request(api).post(path).set('x-user', user).send(body),
  put: (path: string) => request(api).put(path).set('x-user', user),
  delete: (path: string) => request(api).delete(path).set('x-user', user),
});
const ask = (api: express.Express, user: string, group = 'superset-users', reason = 'I build the dashboards of SIRTAP') => as(api, user).post('/requests', { group, reason });

describe('requests of access to a product', () => {
  beforeEach(() => {
    members = { 'g-admin': new Set(['luis']), 'g-users': new Set(['eva']), 'g-s3': new Set(), 'g-portal': new Set(['rosa']), 'g-hand': new Set() };
  });

  it('shows what a person may ask for: never a group only the portal administrators change', async () => {
    const api = await app();
    const body = (await as(api, 'eva').get('/requests')).body;
    expect(body.products.map((p: { component: string }) => p.component)).toEqual(['superset-oneke']);
    expect(body.products[0].groups).toEqual([
      expect.objectContaining({ name: 'superset-admin', admin: true, member: false, pending: false }),
      expect.objectContaining({ name: 'superset-users', admin: false, member: true, pending: false }),
    ]);
    expect(body.decides).toBe(false);
  });

  it('lets a person ask once, with a reason, for a group they are not in', async () => {
    const api = await app();
    expect((await ask(api, 'ana', 'superset-users', '  ')).status).toBe(400);
    expect((await ask(api, 'ana', 's3-admins')).status).toBe(404);
    expect((await ask(api, 'ana', 'nothing')).status).toBe(404);
    expect((await ask(api, 'eva')).status).toBe(409);
    const filed = await ask(api, 'ana');
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ requester: 'ana', group: 'superset-users', component: 'superset-oneke', state: 'pending' });
    expect((await ask(api, 'ana')).status).toBe(409);
    const mine = (await as(api, 'ana').get('/requests')).body;
    expect(mine.mine).toHaveLength(1);
    expect(mine.products[0].groups[1]).toMatchObject({ name: 'superset-users', pending: true });
    expect(mine.pending).toEqual([]);
  });

  it('lets an administrator of the product approve it: the person is in the group and it is recorded', async () => {
    const api = await app();
    const { id } = (await ask(api, 'ana')).body;
    // nobody else decides it
    expect((await as(api, 'eva').post(`/requests/${id}/approval`)).status).toBe(403);
    expect((await as(api, 'ana').post(`/requests/${id}/approval`)).status).toBe(403);
    const waiting = (await as(api, 'luis').get('/requests')).body;
    expect(waiting.decides).toBe(true);
    expect(waiting.pending).toEqual([expect.objectContaining({ id, requester: 'ana', reason: 'I build the dashboards of SIRTAP' })]);
    expect((await as(api, 'luis').post(`/requests/${id}/approval`)).status).toBe(200);
    expect(members['g-users'].has('ana')).toBe(true);
    const after = (await as(api, 'luis').get('/requests')).body;
    expect(after.pending).toEqual([]);
    expect(after.decided).toEqual([expect.objectContaining({ id, state: 'approved', decidedBy: 'user:default/luis' })]);
    expect((await as(api, 'luis').get('/products/superset-oneke')).body.changes).toEqual([
      expect.objectContaining({ actor: 'user:default/luis', action: 'add', username: 'ana', group: 'superset-users' }),
    ]);
    // decided once
    expect((await as(api, 'rosa').post(`/requests/${id}/approval`)).status).toBe(409);
  });

  it('keeps the request waiting when the person cannot be added', async () => {
    const api = await app();
    const { id } = (await ask(api, 'hugo')).body;
    const refused = await as(api, 'luis').post(`/requests/${id}/approval`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('signs in through hub');
    expect(members['g-users'].has('hugo')).toBe(false);
    expect((await as(api, 'luis').get('/requests')).body.pending).toHaveLength(1);
  });

  it('rejects with a reason the person reads', async () => {
    const api = await app();
    const { id } = (await ask(api, 'ana', 'superset-admin')).body;
    expect((await as(api, 'luis').post(`/requests/${id}/rejection`, {})).status).toBe(400);
    expect((await as(api, 'eva').post(`/requests/${id}/rejection`, { reason: 'no' })).status).toBe(403);
    expect((await as(api, 'rosa').post(`/requests/${id}/rejection`, { reason: 'Two administrators are enough' })).status).toBe(200);
    expect(members['g-admin'].has('ana')).toBe(false);
    expect((await as(api, 'ana').get('/requests')).body.mine).toEqual([
      expect.objectContaining({ id, state: 'rejected', answer: 'Two administrators are enough', decidedBy: 'user:default/rosa' }),
    ]);
    // and may ask again
    expect((await ask(api, 'ana', 'superset-admin')).status).toBe(201);
  });

  it('lets only who asked withdraw a request that waits', async () => {
    const api = await app();
    const { id } = (await ask(api, 'ana')).body;
    expect((await as(api, 'luis').delete(`/requests/${id}`)).status).toBe(403);
    expect((await as(api, 'ana').delete(`/requests/${id}`)).status).toBe(200);
    expect((await as(api, 'ana').delete(`/requests/${id}`)).status).toBe(409);
    expect((await as(api, 'luis').post(`/requests/${id}/approval`)).status).toBe(409);
    expect((await as(api, 'ana').delete('/requests/999')).status).toBe(404);
  });
});

describe('double approval of the groups only the portal administrators change', () => {
  beforeEach(() => {
    members = { 'g-admin': new Set(['luis']), 'g-users': new Set(['eva']), 'g-s3': new Set(), 'g-portal': new Set(['rosa', 'javi']), 'g-hand': new Set() };
  });

  it('adds at once while the portal has a single administrator', async () => {
    members['g-portal'] = new Set(['rosa']);
    const api = await app();
    expect((await as(api, 'rosa').put('/groups/s3-admins/members/ana')).status).toBe(200);
    expect(members['g-s3'].has('ana')).toBe(true);
  });

  it('needs a second administrator, never who proposed it nor the person added', async () => {
    const api = await app();
    const proposed = await as(api, 'rosa').put('/groups/s3-admins/members/ana');
    expect(proposed.status).toBe(202);
    expect(proposed.body).toMatchObject({ pending: true });
    expect(members['g-s3'].has('ana')).toBe(false);
    // once
    expect((await as(api, 'rosa').put('/groups/s3-admins/members/ana')).status).toBe(409);
    const { id } = proposed.body;
    expect((await as(api, 'rosa').post(`/requests/${id}/approval`)).status).toBe(403);
    expect((await as(api, 'luis').post(`/requests/${id}/approval`)).status).toBe(403);
    // the person does not see it among their requests, the administrators do
    expect((await as(api, 'ana').get('/requests')).body.mine).toEqual([]);
    expect((await as(api, 'javi').get('/requests')).body.pending).toEqual([expect.objectContaining({ id, requester: 'ana', proposedBy: 'user:default/rosa' })]);
    expect((await as(api, 'javi').post(`/requests/${id}/approval`)).status).toBe(200);
    expect(members['g-s3'].has('ana')).toBe(true);
    const approvals = (await as(api, 'sec').get('/evidence/approvals')).body;
    expect(approvals).toMatchObject({ decides: false, pending: [] });
    expect(approvals.decided).toEqual([expect.objectContaining({ id, state: 'approved', decidedBy: 'user:default/javi', proposedBy: 'user:default/rosa' })]);
  });

  it('adds at once when no other administrator could approve it', async () => {
    const api = await app();
    // javi is the only other administrator and it is about him: nobody is left to approve
    expect((await as(api, 'rosa').put('/groups/s3-admins/members/javi')).status).toBe(200);
    expect(members['g-s3'].has('javi')).toBe(true);
  });

  it('lets another administrator reject a proposal, and who proposed it withdraw it', async () => {
    const api = await app();
    const first = (await as(api, 'rosa').put('/groups/s3-admins/members/ana')).body.id;
    expect((await as(api, 'luis').post(`/requests/${first}/rejection`, { reason: 'no' })).status).toBe(403);
    expect((await as(api, 'javi').post(`/requests/${first}/rejection`, { reason: 'Not needed for her work' })).status).toBe(200);
    const second = (await as(api, 'rosa').put('/groups/s3-admins/members/ana')).body.id;
    expect((await as(api, 'ana').delete(`/requests/${second}`)).status).toBe(403);
    expect((await as(api, 'javi').delete(`/requests/${second}`)).status).toBe(403);
    expect((await as(api, 'rosa').delete(`/requests/${second}`)).status).toBe(200);
    expect(members['g-s3'].size).toBe(0);
  });
});

describe('control and evidence', () => {
  beforeEach(() => {
    members = { 'g-admin': new Set(['luis']), 'g-users': new Set(['eva']), 'g-s3': new Set(['rosa']), 'g-portal': new Set(['rosa', 'javi']), 'g-hand': new Set() };
  });

  it('is for the administrators of the portal, the security team and the auditors', async () => {
    const api = await app();
    for (const path of ['/evidence/overview', '/evidence/activity', '/evidence/report', '/evidence/approvals']) {
      expect((await as(api, 'luis').get(path)).status).toBe(403);
      expect((await as(api, 'sec').get(path)).status).toBe(200);
    }
    expect((await as(api, 'sec').post('/evidence/snapshots')).status).toBe(403);
  });

  it('says what needs a decision', async () => {
    const api = await app();
    const body = (await as(api, 'rosa').get('/evidence/overview')).body;
    expect(body.findings.map((f: { kind: string; subject?: string }) => [f.kind, f.subject])).toEqual([
      ['single-admin', 'superset-oneke'],
      ['sensitive', 'backstage-admin'],
      ['sensitive', 's3-admins'],
      ['no-owner', undefined],
    ]);
    expect(body).toMatchObject({ signIns: false, kpis: { atRisk: 1, inactive: 0, approvals: 0 } });
  });

  it('records the changes, the decisions and the refused attempts in one activity', async () => {
    const api = await app();
    await as(api, 'luis').put('/groups/superset-users/members/ana');
    expect((await as(api, 'luis').put('/groups/s3-admins/members/ana')).status).toBe(403);
    expect((await as(api, 'eva').put('/groups/superset-users/members/hugo')).status).toBe(403);
    const { id } = (await ask(api, 'ana', 'superset-admin')).body;
    await as(api, 'luis').post(`/requests/${id}/rejection`, { reason: 'One is enough' });
    const { activity, recorded } = (await as(api, 'sec').get('/evidence/activity')).body;
    expect(recorded).toBe(true);
    expect(activity.map((a: { who: string; kind: string; action: string; group: string }) => [a.who, a.kind, a.action, a.group]).sort()).toEqual([
      ['eva', 'refused', 'refused', 'superset-users'],
      ['luis', 'access', 'add', 'superset-users'],
      ['luis', 'approval', 'rejected', 'superset-admin'],
      ['luis', 'refused', 'refused', 's3-admins'],
    ]);
    // a refused attempt is not a change of the product
    expect((await as(api, 'luis').get('/products/superset-oneke')).body.changes).toHaveLength(1);
  });

  it('keeps the report of access as it was, signed', async () => {
    const api = await app('key-of-the-platform');
    const live = (await as(api, 'sec').get('/evidence/report')).body;
    expect(live).toMatchObject({ of: { live: true }, signs: true, snapshots: [] });
    expect(live.rows.find((r: { group: string }) => r.group === 's3-admins').members).toEqual(['rosa']);
    expect(live.people.find((p: { username: string }) => p.username === 'rosa').groups).toEqual(['backstage-admin', 's3-admins']);
    expect((await as(api, 'rosa').post('/evidence/snapshots')).status).toBe(201);
    // the realm changes afterwards; the snapshot does not
    members['g-s3'].add('ana');
    const [taken] = (await as(api, 'sec').get('/evidence/report')).body.snapshots;
    const kept = (await as(api, 'sec').get(`/evidence/report?snapshot=${taken.id}`)).body;
    expect(kept.of).toMatchObject({ live: false, takenBy: 'user:default/rosa', state: 'ok' });
    expect(kept.rows.find((r: { group: string }) => r.group === 's3-admins').members).toEqual(['rosa']);
    expect((await as(api, 'sec').get('/evidence/report?snapshot=999')).status).toBe(404);
  });
});

describe('people from git', () => {
  const real = global.fetch;
  const git = { attributes: { 'refresquito.people': 'git' } };
  let asked: Array<Record<string, unknown>>;
  let hostState: { requests: unknown[]; report: unknown; files: Record<string, unknown>; at: string };
  let down: boolean;
  const withHost = { keycloakAdmin: { access: { requests: { url: 'https://config.test:8445', key: 'k' } } } };
  const live = () => JSON.stringify(Object.values(members).map(m => [...m]));

  beforeEach(() => {
    members = { 'g-admin': new Set(['luis']), 'g-users': new Set(['eva']), 'g-s3': new Set(), 'g-portal': new Set(['rosa', 'javi']), 'g-hand': new Set() };
    realmSettings = git;
    asked = [];
    down = false;
    hostState = { requests: [], report: null, files: { 'superset-users': { approval: 'product', list: 'full' } }, at: '2027-01-02T10:00:00+00:00' };
    global.fetch = (async (url: string, init: RequestInit = {}) => {
      if (down) throw new Error('down');
      if (url.endsWith('/access/state')) return { ok: true, status: 200, json: async () => hostState };
      asked.push(JSON.parse(String(init.body)));
      return { ok: true, status: 202, json: async () => ({}) };
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = real;
    realmSettings = {};
  });

  it('asks the host and never writes in Keycloak', async () => {
    const api = await app(undefined, withHost);
    const before = live();
    const add = await as(api, 'luis').put('/groups/superset-users/members/ana').send({ reason: 'new in the team' });
    expect([add.status, add.body.asked]).toEqual([202, true]);
    expect((await as(api, 'luis').delete('/groups/superset-users/members/eva')).status).toBe(202);
    expect(asked).toEqual([
      expect.objectContaining({ action: 'add', group: 'superset-users', username: 'ana', asked_by: 'luis', reason: 'new in the team', urgent: false, product_admin: true }),
      expect.objectContaining({ action: 'remove', username: 'eva', reason: '' }),
    ]);
    expect(live()).toBe(before);
  });

  it('shows what is under way, also before the host has read it, and its pull request in the history', async () => {
    const api = await app(undefined, withHost);
    const { id } = (await as(api, 'luis').put('/groups/superset-users/members/ana')).body;
    const users = async () => (await as(api, 'luis').get('/products/superset-oneke')).body;
    let body = await users();
    expect(body.mode).toBe('git');
    const group = (name: string) => body.groups.find((g: { name: string }) => g.name === name);
    expect(group('superset-users')).toMatchObject({ firstTime: false, pending: [{ id, action: 'add', username: 'ana', state: 'asked' }] });
    expect(group('superset-admin')).toMatchObject({ firstTime: true, pending: [] });
    hostState.requests = [{ id, action: 'add', group: 'superset-users', username: 'ana', asked_by: 'luis', state: 'merged', pull: 12, at: 'x' }];
    body = await users();
    expect(group('superset-users').pending).toEqual([expect.objectContaining({ id, state: 'merged', pull: 12 })]);
    hostState.requests = [{ id, action: 'add', group: 'superset-users', username: 'ana', asked_by: 'luis', state: 'refused', detail: 'closed', pull: 12, at: 'x' }];
    body = await users();
    expect(group('superset-users').pending).toEqual([]);
    expect(body.changes).toEqual([expect.objectContaining({ action: 'add', username: 'ana', state: 'refused', pull: 12 })]);
    hostState.requests = []; // the host forgets it after a month; the history does not
    expect((await users()).changes).toEqual([expect.objectContaining({ state: 'refused', pull: 12 })]);
    // what was refused is not a change: control and evidence do not count it
    expect((await as(api, 'sec').get('/evidence/activity')).body.activity).toEqual([]);
  });

  it('who does not administer the product asks nothing', async () => {
    const api = await app(undefined, withHost);
    expect((await as(api, 'eva').put('/groups/superset-users/members/ana')).status).toBe(403);
    expect((await as(api, 'luis').put('/groups/s3-admins/members/ana').send({ reason: 'x' })).status).toBe(403);
    expect(asked).toEqual([]);
  });

  it('a sensitive group or an urgent change needs a reason, and no second administrator of the portal', async () => {
    const api = await app(undefined, withHost);
    expect((await as(api, 'rosa').put('/groups/s3-admins/members/ana')).status).toBe(400);
    expect((await as(api, 'luis').put('/groups/superset-users/members/ana').send({ urgent: true })).status).toBe(400);
    expect((await as(api, 'rosa').put('/groups/s3-admins/members/ana').send({ reason: 'x'.repeat(201) })).status).toBe(400);
    const ok = await as(api, 'rosa').put('/groups/s3-admins/members/ana').send({ reason: 'backup drill', urgent: true });
    expect([ok.status, ok.body.pending]).toEqual([202, undefined]);
    expect(asked).toEqual([expect.objectContaining({ group: 's3-admins', urgent: true, reason: 'backup drill' })]);
  });

  it('approving an access request sends it, and the person sees how it goes', async () => {
    const api = await app(undefined, withHost);
    const { id } = (await ask(api, 'ana')).body;
    expect((await as(api, 'luis').post(`/requests/${id}/approval`)).status).toBe(200);
    expect(asked).toEqual([expect.objectContaining({ action: 'add', username: 'ana', asked_by: 'luis' })]);
    expect((await as(api, 'ana').get('/requests')).body.mine).toEqual([expect.objectContaining({ id, state: 'approved', progress: { state: 'asked' } })]);
  });

  it('with the host down nothing is written and the request goes on waiting', async () => {
    const api = await app(undefined, withHost);
    const { id } = (await ask(api, 'ana')).body;
    down = true;
    const before = live();
    const refused = await as(api, 'luis').put('/groups/superset-users/members/ana');
    expect(refused.status).toBe(503);
    expect(refused.body.error).toContain('does not answer');
    expect((await as(api, 'luis').post(`/requests/${id}/approval`)).status).toBe(503);
    expect((await as(api, 'luis').get('/requests')).body.pending).toHaveLength(1);
    const page = await as(api, 'luis').get('/products/superset-oneke');
    expect([page.status, page.body.mode, page.body.changes]).toEqual([200, 'git', []]);
    expect(page.body.hostError).toContain('does not answer');
    expect(live()).toBe(before);
  });

  it('a realm from git without a key of the host is never written', async () => {
    const api = await app();
    const before = live();
    expect((await as(api, 'luis').put('/groups/superset-users/members/ana')).status).toBe(503);
    expect(live()).toBe(before);
  });

  it('with a host, but not taken over yet, as before', async () => {
    realmSettings = { attributes: {} };
    const api = await app(undefined, withHost);
    expect((await as(api, 'luis').put('/groups/superset-users/members/ana')).status).toBe(200);
    expect(members['g-users'].has('ana')).toBe(true);
    expect(asked).toEqual([]);
    expect((await as(api, 'luis').get('/products/superset-oneke')).body.mode).toBe('direct');
  });

  it('the server of Keycloak is for the administrators of the portal', async () => {
    const api = await app(undefined, withHost);
    hostState.report = { applies: true, groups: [{ name: 'superset-users', members: ['eva'] }] };
    for (const who of ['luis', 'sec', 'ana']) {
      expect((await as(api, who).get('/server')).status).toBe(403);
      for (const path of ['/first', '/settle', '/sign-in']) expect((await as(api, who).post(path, { reason: 'x', group: 'superset-users', sign_in: { max_failures: 5 } })).status).toBe(403);
    }
    expect(asked).toEqual([]);
    expect((await as(api, 'rosa').get('/server')).body).toMatchObject({ mode: 'git', host: true, report: { applies: true }, files: { 'superset-users': {} } });
    down = true;
    expect((await as(api, 'rosa').get('/server')).body).toMatchObject({ mode: 'git', host: true, report: null, error: expect.stringContaining('does not answer') });
    expect((await as(await app(), 'rosa').get('/server')).body).toMatchObject({ host: false });
  });

  it('asks for the first files, for settling a group and for the policy', async () => {
    const api = await app(undefined, withHost);
    expect((await as(api, 'rosa').post('/first', {})).status).toBe(202);
    expect((await as(api, 'rosa').post('/settle', { group: 'superset-users' })).status).toBe(400); // why
    expect((await as(api, 'rosa').post('/settle', { group: 'superset-users', reason: 'somebody left by hand' })).status).toBe(202);
    for (const sign_in of [{}, { max_failures: 2 }, { max_failures: 11 }, { lock_minutes: 4 }, { session_hours: 1.5 }, { password_length: 11 }, { other: 5 }, 'x', undefined, { max_failures: '5' }]) {
      expect((await as(api, 'rosa').post('/sign-in', { sign_in, reason: 'x' })).status).toBe(400);
    }
    expect((await as(api, 'rosa').post('/sign-in', { sign_in: { max_failures: 5 }, reason: ' ' })).status).toBe(400);
    expect((await as(api, 'rosa').post('/sign-in', { sign_in: { max_failures: 5, idle_minutes: 30 }, reason: 'audit' })).status).toBe(202);
    expect(asked.map(a => [a.action, a.group, a.sign_in])).toEqual([
      ['first', undefined, undefined],
      ['settle', 'superset-users', undefined],
      ['sign-in', undefined, { max_failures: 5, idle_minutes: 30 }],
    ]);
  });
});
