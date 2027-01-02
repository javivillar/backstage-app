import { generateKeyPairSync } from 'crypto';
import { readFileSync } from 'fs';
import express from 'express';
import { join } from 'path';
import request from 'supertest';
import { GitHubFiles } from './clusterVms';
import { summariseZone } from './clusterZone';
import { gatewaysRouter, type GatewaysOptions } from './gatewaysRouter';

const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');
const D = 'configuration';
const FILE = {
  zone: 'nato', program: 'landing', traffic: 'u2m', part: 'cistest', sources: [{ name: 'office', origin: 'local', cidr: '192.0.2.0/24' }], waf: { mode: 'On', paranoia: 1, body_kb: 1024, max_args: 1000 },
  routes: [{ id: 'petstore', hosts: ['petstore.nato.landing.iaas.refresquito.io'], uri: '/*', upstream_id: 'petstore', plugins: { redirect: { http_to_https: true } } }],
  upstreams: [{ id: 'petstore', type: 'roundrobin', scheme: 'https', pass_host: 'rewrite', upstream_host: 'petstore.platform.nato.cistest.iaas.refresquito.io', nodes: { '10.1.2.200:443': 1 } }],
};
const text = (o: unknown) => `${JSON.stringify(o, null, 2)}\n`;
const zone = summariseZone({
  generated: '2026-12-31T10:00:00Z', domain: 'iaas.refresquito.io', reconcile: { started: '2026-12-31T09:59:00Z', actions: [] },
  gateways: [{ zone: 'nato', program: 'landing', traffic: 'u2m', published: 'd', withdrawn: false, parts: { cistest: { git: 'x', published: 'x', problems: [] } }, vms: [] }],
  zones: [{ name: 'nato', enabled: true, programs: [
    { name: 'landing', kind: 'landing', networks: [{ name: 'nato-landing-pub', role: 'public', cidr: '10.1.3.0/24', exists: true }], vms: [{ id: 1, name: 'vm-nato-landing-apisix-u2m-0', state: 'RUNNING', component: 'apisix', traffic: 'u2m', nics: [{ network: 'nato-landing-pub', ip: '10.1.3.10' }] }] },
    { name: 'cistest', kind: 'programme', cluster: { name: 'c', state: 'RUNNING', vip: '10.1.2.200' }, networks: [], vms: [] },
    { name: 'common', kind: 'common', networks: [], vms: [] },
  ] }],
});

/** The repositories as a map of path → text; the sha of a file is its length and first letters. */
class Repo {
  files: Record<string, string> = {};
  pulls: Array<{ branch: string; title: string; body: string; changes: Array<{ path: string; text: string | null }> }> = [];
  writable = true;
  shaOf = (t: string) => `s${t.length}${t.slice(0, 3)}`;
  get = async (path: string) => {
    if (!(path in this.files)) throw new Error(`${path}: 404`);
    return { text: this.files[path], sha: this.shaOf(this.files[path]) };
  };
  list = async (dir: string) => Object.keys(this.files).filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(path => ({ name: path.split('/').pop()!, path, sha: '' }));
  head = async () => 'h'.repeat(40);
  read: string[] = [];
  at = (sha: string) => {
    this.read.push(sha);
    return this;
  };
  from?: string;
  commits = async () => [{ sha: 'a'.repeat(40), title: 'commit 2', at: '2026-12-31T08:00:00Z' }, { sha: 'b'.repeat(40), title: 'commit 1', at: '2026-12-31T07:59:00Z' }];
  pullOfCommit = async () => ({ number: 227, title: 'Switch on', url: 'u', merged: '2026-12-31T08:00:01Z', commit: 'd'.repeat(40) } as { number: number; title: string; url: string; merged: string; commit?: string });
  assertWritable = () => {
    if (!this.writable) throw Object.assign(new Error('read only'), { status: 403 });
  };
  pullRequestInOneCommit = async (branch: string, title: string, body: string, changes: Repo['pulls'][number]['changes'], from?: string) => {
    this.from = from;
    this.pulls.push({ branch, title, body, changes });
    return { number: 300, url: 'https://github.com/x/pull/300', branch };
  };
  pullRequest = (slug: string, title: string, body: string, changes: Repo['pulls'][number]['changes']) => this.pullRequestInOneCommit(`console/${slug}-x`, title, body, changes);
}
let infra: Repo;
let services: Repo;
let admin: boolean;
const app = (more: Partial<GatewaysOptions> = {}) =>
  express().use('/g', gatewaysRouter({ infra: infra as unknown as GitHubFiles, services: services as unknown as GitHubFiles, dir: D, writable: true, groups: ['backstage-admin'], readZone: async () => zone, who: async () => ({ user: 'user:default/ana', admin }), ...more }));
const CISTEST = `${D}/gateways/nato-landing-u2m/cistest.json`;
const change = (file: unknown, more: object = {}) => ({ id: 'nato-landing-u2m', files: { cistest: text(file) }, base: { cistest: infra.shaOf(infra.files[CISTEST]) }, why: 'because it is needed', ...more });

beforeEach(() => {
  admin = true;
  infra = new Repo();
  services = new Repo();
  infra.files = { [CISTEST]: text(FILE), [`${D}/gateway-policy.json`]: fixture('gateway-policy.json'), [`${D}/apisix-schema-3.19.0.json`]: fixture('apisix-schema-3.19.0.json') };
});

describe('/infra/gateways', () => {
  it('gives the two gateways of the landing zone with their files, programmes and state', async () => {
    const res = await request(app()).get('/g');
    expect(res.status).toBe(200);
    expect(res.body.gateways.map((g: { id: string }) => g.id)).toEqual(['nato-landing-u2m', 'nato-landing-m2m']);
    expect(res.body.gateways[0]).toMatchObject({ programmes: [{ name: 'cistest', target: '10.1.2.200' }], components: ['10.1.3.0/24'], vms: [{ name: 'vm-nato-landing-apisix-u2m-0', ip: '10.1.3.10' }], parts: { cistest: { text: text(FILE) } }, state: { published: 'd' }, latest: { pull: { number: 227 } } });
    expect(res.body.gateways[1].parts).toEqual({});
  });
  it('leaves out what was deleted, and keeps what is declared or still has servers', async () => {
    const none = { networks: [], vms: [] };
    const view = summariseZone({ domain: 'x.io', zones: [
      { name: 'occar', enabled: false, programs: [{ name: 'boxer', kind: 'programme', declared: false, ok: false, ...none }, { name: 'landing', kind: 'landing', declared: false, ok: false, ...none }] },
      { name: 'nato', enabled: true, programs: [
        { name: 'landing', kind: 'landing', declared: true, ok: false, ...none },
        { name: 'cistest', kind: 'programme', declared: true, ok: true, ...none },
        { name: 'old', kind: 'programme', declared: false, ok: false, ...none },
        { name: 'integration', kind: 'integration', declared: false, ok: false, networks: [], vms: [{ id: 1, name: 'vm-nato-integration-apisix-u2m-0', state: 'RUNNING' }] },
      ] },
    ] });
    const { gateways } = (await request(app({ readZone: async () => view })).get('/g')).body;
    expect(gateways.map((g: { id: string }) => g.id)).toEqual(['nato-landing-u2m', 'nato-landing-m2m', 'nato-integration-u2m', 'nato-integration-m2m']);
    expect(gateways[0].programmes).toEqual([{ name: 'cistest' }]);
  });
  describe('the keys of the realms', () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const der = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const pem = publicKey.export({ type: 'spki', format: 'pem' });
    const issuer = 'https://iam.nato.cistest.iaas.refresquito.io/realms/RefresquitoTime';
    const keys = async (fetch: () => Promise<Response>, id = 'nato-landing-m2m') => {
      const spy = jest.fn(fetch);
      const api = app({ fetch: spy as unknown as typeof globalThis.fetch });
      const res = await request(api).get(`/g/${id}/keys`);
      await request(api).get(`/g/${id}/keys`);
      return { status: res.status, keys: res.body.keys, calls: spy.mock.calls as unknown[][] };
    };
    const says = (o: unknown, init?: ResponseInit) => async () => new Response(JSON.stringify(o), init);
    it('gives the public key each realm publishes, asked once', async () => {
      const a = await keys(says({ public_key: der }));
      expect(a.keys).toEqual({ cistest: { issuer, key: pem } });
      expect(a.calls).toEqual([[issuer, expect.objectContaining({ redirect: 'error' })]]);
    });
    it('says when there is none, and never makes one up', async () => {
      const small = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      expect((await keys(async () => { throw new Error('down'); })).keys).toEqual({ cistest: { issuer, why: 'unreachable' } });
      expect((await keys(says({}, { status: 503 }))).keys).toEqual({ cistest: { issuer, why: 'unreachable' } });
      for (const public_key of [small, 'x', undefined, 7]) expect((await keys(says({ public_key }))).keys).toEqual({ cistest: { issuer, why: 'invalid' } });
      expect((await keys(says({ public_key: der, more: 'x'.repeat(70_000) }))).keys).toEqual({ cistest: { issuer, why: 'invalid' } });
    });
    it('one realm that does not answer does not hide another', async () => {
      const two = { ...zone, zones: zone.zones.map(z => ({ ...z, programs: [...z.programs, { ...z.programs.find(p => p.name === 'cistest')!, name: 'sirtap' }] })) };
      const fetch = (async (url: string) => { if (url.includes('sirtap')) throw new Error('down'); return says({ public_key: der })(); }) as unknown as typeof globalThis.fetch;
      expect((await request(app({ fetch, readZone: async () => two })).get('/g/nato-landing-m2m/keys')).body.keys).toMatchObject({ cistest: { key: pem }, sirtap: { why: 'unreachable' } });
    });
    it('asks nobody for a gateway of people or one that is not there', async () => {
      expect(await keys(says({}), 'nato-landing-u2m')).toEqual({ status: 200, keys: {}, calls: [] });
      expect((await keys(says({}), 'nato-x-m2m')).status).toBe(404);
    });
  });
  it('lists the plugins that the rules admit, and works without them', async () => {
    expect((await request(app()).get('/g')).body.plugins).toContain('limit-count');
    delete infra.files[`${D}/gateway-policy.json`];
    const res = await request(app()).get('/g');
    expect([res.status, res.body.plugins]).toEqual([200, []]);
  });
  it('needs a session', async () => {
    const who = async () => { throw new Error('nobody'); };
    expect((await request(app({ who })).get('/g')).status).toBe(401);
    expect((await request(app({ who })).post('/g').send(change(FILE))).status).toBe(401);
  });
  it('checks a proposal against the real rules', async () => {
    const good = await request(app()).post('/g/check').send(change({ ...FILE, routes: [{ ...FILE.routes[0], refresquito: { waf: { mode: 'DetectionOnly' } } }] }));
    expect(good.body).toEqual({ problems: {}, weak: [{ kind: 'mode', part: 'cistest', route: 'petstore' }], title: 'gateways: nato/landing U2M: Coraza only detects on the route petstore of nato/cistest [lowers the protection]' });
    const bad = await request(app()).post('/g/check').send(change({ ...FILE, upstreams: [{ ...FILE.upstreams[0], nodes: { '10.9.9.9:443': 1 } }] }));
    expect(JSON.stringify(bad.body.problems.cistest)).toContain('is not the edge proxy of nato/cistest');
    const other = await request(app()).post('/g/check').send(change({ ...FILE, zone: 'occar' }));
    expect(other.body.problems.cistest[0]).toMatch(/must be the ones of this gateway/);
  });
  it('sees a host that another programme already has, and lets a broken file of git be corrected', async () => {
    const zoneFile = `${D}/gateways/nato-landing-u2m/zone.json`;
    infra.files[zoneFile] = text({ ...FILE, part: 'zone', routes: [{ ...FILE.routes[0], id: 'z' }], upstreams: [{ ...FILE.upstreams[0], pass_host: 'pass', upstream_host: undefined, nodes: { '10.1.3.20:443': 1 } }] });
    const taken = await request(app()).post('/g/check').send(change({ ...FILE, sources: [] }));
    expect(taken.body.problems.cistest.join()).toContain('petstore.nato.landing');
    infra.files[zoneFile] = '{ broken';
    expect((await request(app()).post('/g/check').send(change({ ...FILE, sources: [] }))).body.problems).toEqual({});
  });
  it('sees a host that the other gateway already has', async () => {
    infra.files[`${D}/gateways/nato-landing-m2m/cistest.json`] = text({ ...FILE, traffic: 'm2m' });
    const res = await request(app()).post('/g/check').send(change({ ...FILE, routes: [{ ...FILE.routes[0], uri: '/x/*' }] }));
    expect(res.body.problems.cistest).toEqual(['the host petstore.nato.landing.iaas.refresquito.io is already of nato-landing m2m']);
  });
  it('opens one pull request with the changed files', async () => {
    const res = await request(app()).post('/g').send(change({ ...FILE, sources: [] }));
    expect(res.body).toMatchObject({ pull: { number: 300 }, logins: [] });
    expect(infra.pulls).toHaveLength(1);
    expect(infra.pulls[0]).toMatchObject({ title: 'gateways: nato/landing U2M: stop admitting 192.0.2.0/24 to nato/cistest', changes: [{ path: CISTEST, text: text({ ...FILE, sources: [] }) }] });
    expect(infra.pulls[0].branch).toMatch(/^console\/gateway-nato-landing-u2m-/);
    expect(infra.pulls[0].body).toContain('user:default/ana');
    // read and written over the same commit
    expect([infra.read[0], infra.from]).toEqual(['h'.repeat(40), 'h'.repeat(40)]);
  });
  it.each([
    ['someone who may not', () => { admin = false; }, {}, 403],
    ['a read-only portal', () => { infra.writable = false; }, {}, 502],
    ['a file that changed meanwhile', () => undefined, { base: { cistest: 'older' } }, 409],
    ['a change without a reason', () => undefined, { why: ' ' }, 400],
    ['a part that is not of the gateway', () => undefined, { files: { '../../network': '{}' } }, 400],
    ['a gateway that does not exist', () => undefined, { id: '../x' }, 404],
    ['nothing', () => undefined, { files: { cistest: text(FILE) } }, 400],
    ['a file that is not JSON', () => undefined, { files: { cistest: '{' } }, 400],
  ])('refuses %s', async (_what, prepare, more, status) => {
    prepare();
    const res = await request(app()).post('/g').send(change({ ...FILE, sources: [] }, more));
    expect([res.status, infra.pulls.length]).toEqual([status, 0]);
  });
  it('asks for the address in the login, or says it has to be done by hand', async () => {
    services.files['bootstrap/app-of-apps/apps/support.yaml'] = 'name: support\nplatform:\n  sso:\n    enabled: true\n';
    const host = 'support.nato.landing.iaas.refresquito.io';
    const file = { ...FILE, routes: [...FILE.routes, { ...FILE.routes[0], id: 'support', hosts: [host] }] };
    const res = await request(app()).post('/g').send(change(file, { logins: [{ app: 'support', host }, { app: 'gone', host }, { app: '../x', host }, { app: 'support', host: 'evil.example' }] }));
    expect(res.body.logins).toEqual([{ app: 'support', pull: expect.objectContaining({ number: 300 }) }, { app: 'gone', why: expect.any(String) }]);
    expect(services.pulls[0].changes[0].text).toContain(`extraRedirectUris: ["https://${host}/*"]`);
  });
  it('asks once for the login of an application with two addresses', async () => {
    services.files['bootstrap/app-of-apps/apps/support.yaml'] = 'name: support\nplatform:\n  sso:\n    enabled: true\n';
    const names = ['support', 'support2'].map(n => `${n}.nato.landing.iaas.refresquito.io`);
    const file = { ...FILE, routes: [...FILE.routes, ...names.map((h, i) => ({ ...FILE.routes[0], id: `s${i}`, hosts: [h] }))] };
    const res = await request(app()).post('/g').send(change(file, { logins: names.map(host => ({ app: 'support', host })) }));
    expect(res.body.logins).toHaveLength(1);
    expect(services.pulls[0].changes[0].text).toContain(`["https://${names[0]}/*", "https://${names[1]}/*"]`);
  });
  it('gives one version for each pull request, and only versions of the gateway', async () => {
    expect((await request(app()).get('/g/nato-landing-u2m/history')).body.versions).toHaveLength(1);
    expect((await request(app()).get(`/g/nato-landing-u2m/history/${'d'.repeat(40)}`)).body.files).toEqual({ cistest: text(FILE) });
    expect(infra.read).toEqual(['d'.repeat(40)]);
    expect((await request(app()).get(`/g/nato-landing-u2m/history/${'a'.repeat(40)}`)).status).toBe(404);
    expect((await request(app()).get(`/g/nato-landing-u2m/history/${'c'.repeat(40)}`)).status).toBe(404);
  });
  it('orders the versions by when they were merged, whatever the order of their commits', async () => {
    infra.pullOfCommit = async (sha?: string) => (sha === 'a'.repeat(40) ? { number: 1, title: 'one', url: 'u', merged: '2026-12-31T08:00:00Z' } : { number: 2, title: 'two', url: 'u', merged: '2026-12-31T09:00:00Z' });
    expect((await request(app()).get('/g/nato-landing-u2m/history')).body.versions.map((v: { pull: { number: number } }) => v.pull.number)).toEqual([2, 1]);
    expect((await request(app()).get('/g')).body.gateways[0].latest.pull.number).toBe(2);
  });
  it('says that the last change is not known when it cannot be read', async () => {
    infra.pullOfCommit = async () => { throw new Error('down'); };
    expect((await request(app()).get('/g')).body.gateways[0].latest).toBeNull();
    expect((await request(app()).get('/g/nato-landing-u2m/history')).status).toBe(502);
  });
  it('never says "none" when there is no Wazuh to ask', async () => {
    expect((await request(app()).get('/g/nato-landing-u2m/detections')).body).toEqual({ known: false, why: 'not-configured' });
    const detections = async () => { throw new Error('down'); };
    expect((await request(app({ detections })).get('/g/nato-landing-u2m/detections')).body).toEqual({ known: false, why: 'unreachable' });
  });
});
