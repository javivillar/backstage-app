import type { Entity } from '@backstage/catalog-model';
import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import { parse } from 'yaml';
import plugin from './managedNamespaces';
import { appPath } from './managedNamespacesModel';

/** GitHub as the plugin uses it: the files of main, the pull requests, and what is written in a new one. */
class Hub {
  files: Record<string, string> = {};
  pulls: Array<{ number: number; state: string; head: { ref: string; sha: string }; body: string; title: string; html_url: string; created_at: string; merged_at?: string; closed_at?: string }> = [];
  written: Array<{ path: string; content: string }> = [];
  down = false;
  fetch = async (input: any, init?: any) => {
    const url = new URL(String(input));
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (this.down) return answer({}, 500);
    const path = url.pathname.replace('/repos/o/r/', '');
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (path.startsWith('contents/')) {
      const text = this.files[path.slice('contents/'.length)];
      return text === undefined ? answer({}, 404) : answer({ sha: `v${text.length}`, content: Buffer.from(text).toString('base64') });
    }
    if (path === 'git/trees') this.written = body.tree;
    if (path === 'pulls' && init?.method === 'POST') {
      this.pulls.unshift({ number: this.pulls.length + 1, state: 'open', head: { ref: body.head, sha: 'c' }, body: body.body, title: body.title, html_url: 'https://github.com/o/r/pull/1', created_at: new Date().toISOString() });
      return answer({ number: this.pulls.length, html_url: 'https://github.com/o/r/pull/1' });
    }
    if (path === 'pulls') return answer(this.pulls.filter(p => url.searchParams.get('state') !== 'open' || p.state === 'open'));
    if (path.startsWith('pulls/')) return answer({ mergeable_state: 'clean' });
    if (path.includes('check-runs')) return answer({ check_runs: [] });
    return answer({ sha: 'x', object: { sha: 'x' }, tree: { sha: 'x' } });
  };
}
const group = (name: string): Entity => ({ apiVersion: 'backstage.io/v1alpha1', kind: 'Group', metadata: { name, namespace: 'default' }, spec: { type: 'team', children: [] } });
const component = (name: string, annotations: Record<string, string>): Entity => ({ apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name, namespace: 'default', description: 'Visits: Who comes', annotations }, spec: { type: 'x', owner: 'facilities-team', system: 'logistics' } });
const entities = [
  group('logistics-team'), group('facilities-team'),
  { apiVersion: 'backstage.io/v1alpha1', kind: 'System', metadata: { name: 'logistics', namespace: 'default' }, spec: { owner: 'logistics-team' } },
  component('visits-dev-oneke', { 'refresquito.io/delivery': 'managed-namespace', 'refresquito.io/application': 'visits', 'refresquito.io/stage': 'dev', 'backstage.io/kubernetes-namespace': 'nato-cistest-visits-dev-oneke' }),
  component('iam-oneke', { 'refresquito.io/url': 'https://sso.platform.example' }),
];
const good = { name: 'inventory', title: 'Inventory', description: 'Stock', system: 'logistics', owner: 'logistics-team', tier: 'silver', dataClassification: 'INTERNAL', repository: 'https://gitlab.x/apps/inventory', path: 'deploy', format: 'yaml', stages: ['dev'], size: 'S', plan: 'none', reason: 'It keeps no data' };
const real = global.fetch;
let hub: Hub;

async function start(refs: string[], paas: object = { repositoryHosts: ['gitlab.x'] }) {
  const { server } = await startTestBackend({
    features: [
      plugin,
      mockServices.rootConfig.factory({ data: { app: { baseUrl: 'https://backstage.platform.example' }, backend: { baseUrl: 'http://localhost' }, console: { cluster: { zone: 'nato', program: 'cistest' }, manage: { repo: 'o/r' } }, paas } }),
      mockServices.userInfo.mock({ getUserInfo: async () => ({ userEntityRef: 'user:default/mock', ownershipEntityRefs: ['user:default/mock', ...refs] }) }).factory,
      catalogServiceMock.factory({ entities }),
    ],
  });
  const base = `http://localhost:${(server.address() as { port: number }).port}/api/managed-namespaces`;
  return async (method: string, path: string, body?: unknown, signed = true) => {
    const res = await real(`${base}${path}`, { method, headers: { Authorization: signed ? mockCredentials.user.header() : mockCredentials.none.header(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
const TEAM = ['group:default/logistics-team'];
const ADMIN = ['group:default/backstage-admin'];

beforeEach(() => {
  hub = new Hub();
  global.fetch = hub.fetch as typeof fetch;
});
afterAll(() => {
  global.fetch = real;
});

describe('asking for a managed namespace', () => {
  it('opens one pull request with its file, for the team that owns it', async () => {
    const call = await start(TEAM);
    const r = await call('POST', '/', good);
    expect(r).toMatchObject({ status: 200, body: { name: 'inventory', pull: { number: 1 } } });
    expect(hub.written).toHaveLength(1);
    expect(hub.written[0].path).toBe(appPath('inventory'));
    expect(parse(hub.written[0].content)).toMatchObject({ name: 'inventory', environments: ['nato-cistest'] });
    expect(parse(hub.written[0].content)).not.toHaveProperty('systemInSpecs');
    // and it can be followed
    expect((await call('GET', '/app/inventory/state')).body.steps.map((s: any) => s.state)).toEqual(['done', 'now', 'waiting', 'waiting', 'waiting']);
    // a second one for the same name waits for the first
    expect(await call('POST', '/', good)).toMatchObject({ status: 409, body: { fields: { name: 'inventory is already asked for in #1.' } } });
  });

  it('refuses who is not of the team, who has not signed in, and a team that does not exist', async () => {
    const call = await start(TEAM);
    expect((await call('POST', '/', { ...good, owner: 'facilities-team' })).status).toBe(403);
    expect((await call('POST', '/', good, false)).status).toBe(401);
    const admin = await start(ADMIN);
    expect(await admin('POST', '/', { ...good, owner: 'nobody-team' })).toMatchObject({ status: 400, body: { fields: { owner: expect.stringContaining('not a team') } } });
    expect(hub.written).toHaveLength(0);
  });

  it.each([
    ['a file of main', 'inventory', 'already exists'],
    ['an application of the catalogue', 'visits', 'visits-dev-oneke'],
    ['the address of a service of the platform', 'sso', 'iam-oneke'],
    ['a service of the platform', 'iam', 'of the platform'],
    ['a service that is not deployed here', 'gravitee', 'of the platform'],
  ])('refuses the name of %s', async (_what, name, why) => {
    hub.files[appPath('inventory')] = 'name: inventory';
    const call = await start(ADMIN);
    expect(await call('POST', '/', { ...good, name })).toMatchObject({ status: 409, body: { fields: { name: expect.stringContaining(why) } } });
    expect(hub.written).toHaveLength(0);
  });

  it('makes a business service only when it says that it is new', async () => {
    const call = await start(TEAM);
    expect(await call('POST', '/', { ...good, system: 'spares' })).toMatchObject({ status: 400, body: { fields: { system: expect.any(String) } } });
    expect((await call('POST', '/', { ...good, system: 'spares', newSystem: true })).status).toBe(200);
    expect(parse(hub.written[0].content).systemInSpecs).toBe(false);
  });

  it('opens nothing when GitHub cannot say that the name is free', async () => {
    hub.down = true;
    const call = await start(TEAM);
    expect((await call('POST', '/', good)).status).toBe(502);
    expect(hub.written).toHaveLength(0);
  });

  it('asks for nothing while no repository host is configured', async () => {
    const call = await start(TEAM, {});
    expect(await call('POST', '/', good)).toMatchObject({ status: 400, body: { fields: { repository: expect.stringContaining('no repository host') } } });
  });
});

describe('changing one', () => {
  const file = (owner: string, cluster = 'nato-cistest') => `# by hand\nname: inventory\ntitle: Inventory\ndescription: Stock\nsystem: logistics\nowner: ${owner}\nenvironments: [${cluster}]\ntier: silver\ndataClassification: INTERNAL\nnamespace:\n  size: S\n  repository: https://gitlab.x/apps/inventory\n  path: deploy\n  format: yaml\n  stages: [dev]\nbackup: { plan: none, reason: It keeps no data }\n`;

  it('keeps the rest of the file', async () => {
    hub.files[appPath('inventory')] = file('logistics-team');
    const call = await start(TEAM);
    expect(await call('GET', '/app/inventory')).toMatchObject({ status: 200, body: { may: true, form: { size: 'S' } } });
    const { version } = (await call('GET', '/app/inventory')).body;
    expect(await call('PUT', '/app/inventory', { ...good, size: 'M', version })).toMatchObject({ status: 200, body: { changes: ['size: S -> M'] } });
    expect(hub.written[0].content).toContain('# by hand');
  });

  it('does not undo what changed after the form was opened', async () => {
    hub.files[appPath('inventory')] = file('logistics-team');
    const call = await start(TEAM);
    const { version } = (await call('GET', '/app/inventory')).body;
    hub.files[appPath('inventory')] = file('logistics-team').replace('size: S', 'size: L # more');
    expect(await call('PUT', '/app/inventory', { ...good, title: 'Stock', version })).toMatchObject({ status: 409, body: { error: expect.stringContaining('open it again') } });
    expect((await call('PUT', '/app/inventory', { ...good, title: 'Stock' })).status).toBe(409);
    expect(hub.written).toHaveLength(0);
  });

  it('gives it to another team only when who asks is in both', async () => {
    hub.files[appPath('inventory')] = file('logistics-team');
    const change = async (refs: string[]) => {
      const call = await start(refs);
      const { version } = (await call('GET', '/app/inventory')).body;
      return (await call('PUT', '/app/inventory', { ...good, owner: 'facilities-team', version })).status;
    };
    expect(await change(TEAM)).toBe(403);
    expect(await change([...TEAM, 'group:default/facilities-team'])).toBe(200);
  });

  it('is not for an application of a framework', async () => {
    hub.files[appPath('petstore')] = 'name: petstore\nplatform: {}\n';
    const call = await start(ADMIN);
    expect((await call('GET', '/app/petstore')).status).toBe(404);
  });

  it('asks the owner of the file, not the one the form sends', async () => {
    hub.files[appPath('inventory')] = file('facilities-team');
    const call = await start(TEAM);
    expect((await call('GET', '/app/inventory')).body.may).toBe(false);
    expect((await call('PUT', '/app/inventory', { ...good, size: 'M', owner: 'logistics-team' })).status).toBe(403);
    expect(hub.written).toHaveLength(0);
  });

  it('refuses the one of another cluster, and one that does not exist', async () => {
    hub.files[appPath('inventory')] = file('logistics-team', 'nato-sirtap');
    const call = await start(TEAM);
    expect(await call('PUT', '/app/inventory', { ...good, size: 'M' })).toMatchObject({ status: 409, body: { error: expect.stringContaining('nato-sirtap') } });
    expect((await call('PUT', '/app/nothing', good)).status).toBe(404);
    expect((await call('GET', '/app/..%2Fx')).status).toBe(400);
  });
});

describe('the list', () => {
  it('shows the teams of who asks, and says what it could not read', async () => {
    const call = await start(TEAM);
    const { status, body } = await call('GET', '/');
    expect(status).toBe(200);
    expect(body).toMatchObject({ available: true, cluster: 'nato-cistest', domain: 'platform.example', admin: false, teams: [{ name: 'logistics-team' }], systems: [{ name: 'logistics' }], hosts: ['gitlab.x'] });
    expect(body.apps).toEqual([expect.objectContaining({ name: 'visits', title: 'Visits' })]);
    expect(body.apps[0].stages[0]).not.toHaveProperty('closed');
    expect(body.warnings).toHaveLength(1);
  });

  it('gives no image it does not know, and none of an application that is not managed', async () => {
    const call = await start(TEAM);
    expect((await call('GET', '/images?entity=component:default/visits-dev-oneke')).body).toMatchObject({ available: false, images: [] });
    expect((await call('GET', '/images?entity=component:default/iam-oneke')).status).toBe(404);
  });
});

describe('the images of its project of Harbor', () => {
  it('reads only the project of an application of the catalogue, and only for who has signed in', async () => {
    const asked: string[] = [];
    global.fetch = (async (url: any) => {
      asked.push(String(url));
      return new Response('[]', { status: 200 });
    }) as typeof fetch;
    const call = await start(TEAM, { repositoryHosts: ['gitlab.x'], harborHost: 'harbor.x' });
    expect(await call('GET', '/app/visits/images')).toMatchObject({ status: 200, body: { available: true, repositories: [] } });
    expect(asked).toEqual([expect.stringContaining('https://harbor.x/api/v2.0/projects/app-visits/repositories')]);
    expect((await call('GET', '/app/another/images')).status).toBe(404);
    expect((await call('GET', '/app/visits/images', undefined, false)).status).toBe(401);
    expect(asked).toHaveLength(1);
  });
});

describe('looking at the repository of a team', () => {
  const at = (url: string, path = 'deploy') => `/repository?${new URLSearchParams({ url, path, format: 'yaml', stages: 'dev' })}`;

  it('answers who can ask for a managed namespace, and only about the hosts of the teams', async () => {
    const call = await start(TEAM);
    expect((await call('GET', at('https://gitlab.x/apps/inventory'))).body).toEqual({ checked: false, why: 'host' });
    for (const bad of [at('https://github.com/o/r'), at('https://gitlab.x/apps/inventory', '../x'), at('http://gitlab.x/a'), '/repository']) expect((await call('GET', bad)).status).toBe(400);
    expect((await call('GET', at('https://gitlab.x/apps/inventory'), undefined, false)).status).toBe(401);
  });

  it('refuses who has no team', async () => {
    const call = await start([]);
    expect((await call('GET', at('https://gitlab.x/apps/inventory'))).status).toBe(403);
  });
});
