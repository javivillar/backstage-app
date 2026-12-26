import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import request from 'supertest';
import { parse } from 'yaml';
import cluster from './cluster';
import { classify, type RawPull } from './changesModel';
import { portalFileText, portalList, portalListsIn, type PortalService, portalServices } from './clusterPortal';
import type { GitHubFiles } from './clusterVms';
import { summariseZone } from './clusterZone';

/** The topology the host publishes, as the ConfigMap of this Backstage holds it; each test sets its own. */
const mockHost = { topology: '' };
jest.mock('@kubernetes/client-node', () => ({
  ...jest.requireActual('@kubernetes/client-node'),
  KubeConfig: class {
    loadFromCluster() {}
    makeApiClient() {
      return { readNamespacedConfigMap: async () => ({ data: { 'topology.json': mockHost.topology } }) };
    }
  },
}));

const BASE = ['nodes-oneke', 'pki-oneke', 'iam-oneke', 'segments-oneke', 'headlamp-oneke'];
const VALUES = `
apps:
  - { name: nodes-oneke, wave: "0", portal: base }
  - { name: pki-oneke, portal: base }
  - { name: iam-oneke, portal: base }
  - { name: segments-oneke, portal: base }
  - { name: console-vms-oneke, portal: never }
  - { name: seaweedfs-oneke, portal: optional }
  - { name: protection-oneke, portal: optional }
  - { name: headlamp-oneke, portal: base }
  - { name: superset-oneke, portal: optional, params: [ { name: externalSecret.enabled, value: "true" } ] }
  - { name: opsassistant-oneke, portal: optional }
  - { name: cnoe-oneke, portal: optional }
  - { name: report-oneke, portal: optional, needs: [superset-oneke] }
  - { name: chain-oneke, portal: optional, needs: [report-oneke] }
  - { name: broken-oneke, portal: optional, needs: [console-vms-oneke] }
  - { name: unmarked-oneke }
`;

describe('the services a portal may have', () => {
  const services = portalServices(VALUES);
  const names = services.map(s => s.name);

  it('are the entries of the app-of-apps with portal base or optional', () => {
    expect(names).toEqual(['nodes-oneke', 'pki-oneke', 'iam-oneke', 'segments-oneke', 'seaweedfs-oneke', 'protection-oneke', 'headlamp-oneke', 'superset-oneke', 'report-oneke', 'chain-oneke', 'broken-oneke']);
    expect(services.find(s => s.name === 'pki-oneke')).toEqual({ name: 'pki-oneke', mode: 'base', needs: [] });
    expect(services.find(s => s.name === 'report-oneke')).toEqual({ name: 'report-oneke', mode: 'optional', needs: ['superset-oneke'] });
    expect(portalServices('nothing: here')).toEqual([]);
  });

  it('make a list: the base first, then what is chosen and what that needs', () => {
    expect(portalList(services, [])).toEqual(BASE);
    expect(portalList(services, ['chain-oneke', 'iam-oneke'])).toEqual([...BASE, 'chain-oneke', 'report-oneke', 'superset-oneke']);
  });

  it('refuse an unknown name, one never offered, and a base the repository does not offer', () => {
    expect(portalList(services, ['nothing-oneke'])).toContain('nothing-oneke');
    expect(portalList(services, ['console-vms-oneke'])).toContain('console-vms-oneke');
    expect(portalList(services, ['cnoe-oneke'])).toContain('cnoe-oneke');
    expect(portalList(services, ['broken-oneke'])).toContain('console-vms-oneke');
    expect(portalList(services, ['a"\nb'])).toEqual(expect.any(String));
    expect(portalList([] as PortalService[], [])).toEqual(expect.any(String));
  });

  it('keep every service the cluster already has', () => {
    expect(portalList(services, ['superset-oneke'], ['seaweedfs-oneke', 'gone-oneke', 'nodes-oneke'])).toEqual([...BASE, 'seaweedfs-oneke', 'gone-oneke', 'superset-oneke']);
    expect(portalList(services, [], ['x y'])).toEqual(expect.any(String));
  });
});

describe('the list file', () => {
  it('is exactly the four keys, one per line, with onlyApps on one line', () => {
    const apps = [...BASE, ...Array.from({ length: 20 }, (_, i) => `service${i}-oneke`)];
    expect(portalFileText(apps, 'user:default/javi', '2026-12-24T10:00:00.000Z')).toBe(
      `clusterList: true\nonlyApps: "${apps.join(' ')}"\nrequested_by: "user:default/javi"\nrequested_at: "2026-12-24T10:00:00.000Z"\n`,
    );
  });

  it('cannot be broken by the name of the user', () => {
    const text = portalFileText(BASE, 'a"b: c\\', 'now');
    expect(text.split('\n')).toHaveLength(5);
    expect(parse(text)).toEqual({ clusterList: true, onlyApps: BASE.join(' '), requested_by: 'a"b: c\\', requested_at: 'now' });
    expect(parse(portalFileText(BASE, 'x\ny\u2028z', 'now')).requested_by).toBe('x?y?z');
  });

  it('is where one function says', () => {
    const repo = {} as GitHubFiles;
    expect(portalListsIn(repo)('nato', 'nuevo')).toEqual({ repo, dir: 'bootstrap/app-of-apps/clusters', path: 'bootstrap/app-of-apps/clusters/nato-nuevo.yaml' });
  });
});

const PREREQUISITES = ['cluster', 'core', 'openbao', 'core-secrets', 'github-token', 'ghcr-token'];
const published = (more: Record<string, unknown> = {}) => ({
  state: 'none', prerequisites: PREREQUISITES.map(id => ({ id, ok: true, detail: '' })), apps: [] as string[], url: 'https://backstage.platform.nato.nuevo.example.io',
  phase: '', started: '', finished: '', detail: '', log: '', backup_server: false, ...more,
});
const topologyOf = (portal?: Record<string, unknown>) =>
  JSON.stringify({ zones: [{ name: 'nato', enabled: true, programs: [
    { name: 'nuevo', id: 'nato-nuevo', kind: 'programme', ...(portal ? { portal } : {}) },
    { name: 'sirtap', id: 'nato-sirtap', kind: 'programme' },
    { name: 'landing', id: 'nato-landing', kind: 'landing' },
  ] }] });

describe('what the host says of a portal', () => {
  it('reaches the console', () => {
    const view = summariseZone(JSON.parse(topologyOf(published({ state: 'installed', apps: BASE, backup_server: true }))));
    expect(view.zones[0].programs[0].portal).toEqual({
      state: 'installed', prerequisites: PREREQUISITES.map(id => ({ id, ok: true, detail: '' })), apps: BASE, url: 'https://backstage.platform.nato.nuevo.example.io',
      phase: '', started: '', finished: '', detail: '', log: '', backupServer: true,
    });
    expect(view.zones[0].programs[1]).not.toHaveProperty('portal');
  });
});

describe('the register of changes', () => {
  it('knows the pull request of a portal', () => {
    const pull = { headRefName: 'console/portal-nato-nuevo-mwi5qihm', files: { nodes: [{ path: 'bootstrap/app-of-apps/clusters/nato-nuevo.yaml', additions: 4, deletions: 0 }] }, changedFiles: 1 } as unknown as RawPull;
    expect(classify('services', pull)).toEqual({ scopes: ['platform'], kind: 'cluster', via: 'console', affects: ['nato/nuevo'] });
    expect(classify('services', pull, 'nato-nuevo')?.scopes).toEqual(['platform', 'cluster']);
  });
});

/** GitHub as the two routes use it: the files of main, the open pull requests, and what is written. */
const github = (files: Record<string, string>, open: string[] = [], fails = '') => {
  const written: Array<{ path: string; text: string; branch: string }> = [];
  const pulls: Array<{ title: string; head: string; body: string }> = [];
  const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as Response;
  const fetched = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/repos/javivillar/refresquito-services/', '');
    if (fails && path === fails) return answer({ message: 'Server Error' }, 500);
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path.startsWith('contents/')) {
      const file = path.slice('contents/'.length);
      if (init?.method === 'PUT') {
        written.push({ path: file, text: Buffer.from(sent.content, 'base64').toString(), branch: sent.branch });
        return answer({});
      }
      if (file in files) return answer({ content: Buffer.from(files[file]).toString('base64'), sha: 's' });
      const inside = Object.keys(files).filter(f => f.startsWith(`${file}/`));
      if (inside.length) return answer(inside.map(f => ({ name: f.slice(file.length + 1), path: f, sha: 's', type: 'file' })));
      return answer({}, 404);
    }
    if (path === 'git/ref/heads/main') return answer({ object: { sha: 'base' } });
    if (path === 'git/refs') return answer({});
    if (path === 'pulls' && init?.method === 'POST') {
      pulls.push(sent);
      return answer({ number: 7, html_url: 'https://github.com/o/r/pull/7' });
    }
    if (path === 'pulls') return answer(open.map((ref, i) => ({ number: i + 1, title: ref, html_url: 'u', created_at: 'c', state: 'open', head: { ref, sha: 's' } })));
    return answer({}, 404);
  });
  return { fetched, written, pulls };
};

const VALUES_PATH = 'bootstrap/app-of-apps/values.yaml';
const LIST_PATH = 'bootstrap/app-of-apps/clusters/nato-nuevo.yaml';
const listOf = (...extra: string[]) => portalFileText([...BASE, ...extra], 'user:default/ana', '2026-12-24T10:00:00Z');

describe('GET and POST /api/cluster/infra/portal', () => {
  const realFetch = global.fetch;
  const host = process.env.KUBERNETES_SERVICE_HOST;
  beforeAll(() => {
    process.env.KUBERNETES_SERVICE_HOST = 'test';
  });
  afterAll(() => {
    if (host === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
    else process.env.KUBERNETES_SERVICE_HOST = host;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  const start = async (
    { portal = published() as Record<string, unknown> | null, files = {} as Record<string, string>, open = [] as string[], fails = '', console = {} as Record<string, unknown> } = {},
  ) => {
    mockHost.topology = topologyOf(portal ?? undefined);
    const git = github({ [VALUES_PATH]: VALUES, ...files }, open, fails);
    global.fetch = git.fetched as unknown as typeof fetch;
    const { server } = await startTestBackend({
      features: [
        cluster,
        mockServices.rootConfig.factory({ data: { console: { zone: { namespace: 'cnoe' }, cluster: { zone: 'nato', program: 'sirtap' }, actions: { groups: ['user:default/mock'] }, ...console } } }),
      ],
    });
    const post = (body: object) => request(server).post('/api/cluster/infra/portal').send({ zone: 'nato', program: 'nuevo', apps: '', ...body });
    const get = () => request(server).get('/api/cluster/infra/portal');
    return { ...git, server, post, get };
  };

  it('gives the services, the lists of the clusters and the open pull requests', async () => {
    const { get } = await start({ files: { [LIST_PATH]: listOf('superset-oneke') }, open: ['console/portal-nato-nuevo-abc', 'console/vm-new-nato-nuevo-a-abc'] });
    const res = await get();
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['services', 'files', 'pulls']);
    expect(res.body.services).toEqual(portalServices(VALUES));
    expect(res.body.files).toEqual({ 'nato-nuevo': [...BASE, 'superset-oneke'] });
    expect(res.body.pulls.map((p: { branch: string }) => p.branch)).toEqual(['console/portal-nato-nuevo-abc']);
  });

  it('lists those pull requests for the card that refreshes and cancels them', async () => {
    const { server } = await start({ open: ['console/portal-nato-nuevo-abc', 'console/vm-new-nato-nuevo-a-abc'] });
    const res = await request(server).get('/api/cluster/pulls?repo=portal');
    expect(res.body.pulls.map((p: { branch: string }) => p.branch)).toEqual(['console/portal-nato-nuevo-abc']);
  });

  it('opens a pull request with one file, the list of the cluster', async () => {
    const { post, written, pulls } = await start();
    const res = await post({ apps: 'superset-oneke' });
    expect(res.body).toEqual({ ok: true, message: 'console: install the portal of nato/nuevo (6 services)', pull: { number: 7, url: 'https://github.com/o/r/pull/7' } });
    expect(written).toHaveLength(1);
    expect(written[0].path).toBe(LIST_PATH);
    expect(written[0].branch).toMatch(/^console\/portal-nato-nuevo-[0-9a-z]+$/);
    expect(parse(written[0].text)).toMatchObject({ clusterList: true, onlyApps: [...BASE, 'superset-oneke'].join(' '), requested_by: 'user:default/mock' });
    expect(pulls).toHaveLength(1);
    expect(pulls[0].head).toBe(written[0].branch);
    expect(pulls[0].body).toContain('"program": "nuevo"');
  });

  it('adds to what is installed and to what the file of main has', async () => {
    const { post, written } = await start({ portal: published({ state: 'failed', apps: [...BASE, 'seaweedfs-oneke'] }), files: { [LIST_PATH]: listOf('superset-oneke') } });
    const res = await post({ apps: 'protection-oneke' });
    expect(res.body.message).toBe('console: add protection-oneke to the portal of nato/nuevo');
    expect(parse(written[0].text).onlyApps).toBe([...BASE, 'superset-oneke', 'seaweedfs-oneke', 'protection-oneke'].join(' '));
  });

  it('restores a list that lost a service the cluster has', async () => {
    const { post, written, pulls } = await start({ portal: published({ state: 'installed', apps: [...BASE, 'superset-oneke'] }), files: { [LIST_PATH]: listOf() } });
    const res = await post({ apps: '' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('console: restore the list of the portal of nato/nuevo');
    expect(written).toHaveLength(1);
    expect(parse(written[0].text).onlyApps).toBe([...BASE, 'superset-oneke'].join(' '));
    expect(pulls[0].title).toBe('console: restore the list of the portal of nato/nuevo');
  });

  it.each([
    ['the open pull requests', 'pulls'],
    ['the services', `contents/${VALUES_PATH}`],
    ['the folder of the lists', 'contents/bootstrap/app-of-apps/clusters'],
    ['the list of the cluster', `contents/${LIST_PATH}`],
  ])('writes nothing when GitHub does not give %s', async (_what, fails) => {
    const { post, fetched, written, pulls } = await start({ files: { [LIST_PATH]: listOf() }, fails });
    const res = await post({ apps: 'superset-oneke' });
    expect(res.status).toBe(502);
    expect(res.body.error).toBeTruthy();
    expect(written).toHaveLength(0);
    expect(pulls).toHaveLength(0);
    expect(fetched.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toHaveLength(0);
  });

  it('takes protection-oneke with a backup server or with seaweedfs', async () => {
    expect((await (await start({ portal: published({ backup_server: true }) })).post({ apps: 'protection-oneke' })).status).toBe(200);
    expect((await (await start()).post({ apps: 'protection-oneke seaweedfs-oneke' })).status).toBe(200);
  });

  const refused: Array<[string, Parameters<typeof start>[0], object, string]> = [
    ['an unknown programme', {}, { program: 'otro' }, 'There is no programme nato/otro'],
    ['a zone that is not there', {}, { zone: 'eu' }, 'There is no programme eu/nuevo'],
    ['an admin programme', {}, { program: 'sirtap' }, 'admin programme'],
    ['a segregation that is not a programme', {}, { program: 'landing' }, 'only a programme'],
    ['a host without this function', { portal: null }, {}, 'does not have this function on'],
    ['a prerequisite that is false', { portal: published({ prerequisites: PREREQUISITES.map(id => ({ id, ok: id !== 'openbao' && id !== 'ghcr-token', detail: '' })) }) }, {}, 'missing: openbao, ghcr-token'],
    ['prerequisites not looked at yet', { portal: published({ prerequisites: [] }) }, {}, 'not checked'],
    ['a pass that is running', { portal: published({ state: 'installing' }) }, {}, 'being installed'],
    ['an open pull request for that cluster', { open: ['console/portal-nato-nuevo-abc'] }, {}, 'already a pull request'],
    ['nothing new', { files: { [LIST_PATH]: listOf('superset-oneke') } }, { apps: 'superset-oneke' }, 'nothing to add'],
    ['protection-oneke with nowhere to keep its copies', {}, { apps: 'protection-oneke' }, 'backup server'],
    ['a service that is not offered', {}, { apps: 'opsassistant-oneke' }, 'opsassistant-oneke'],
    ['a file of main it cannot read', { files: { [LIST_PATH]: 'onlyApps: [a' } }, { apps: 'superset-oneke' }, 'cannot be read'],
    ['apps that is not a text', {}, { apps: ['superset-oneke'] }, 'apps is a text'],
    ['apps that is too long', {}, { apps: 'a'.repeat(3000) }, 'apps is a text'],
  ];
  it.each(refused)('refuses %s', async (_what, setup, body, why) => {
    const { post, written, pulls } = await start(setup);
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(why);
    expect(written).toHaveLength(0);
    expect(pulls).toHaveLength(0);
  });

  it('refuses whoever is not in the admin groups', async () => {
    const { post, written } = await start({ console: { actions: { groups: ['backstage-admin'] } } });
    const res = await post({});
    expect(res.status).toBe(403);
    expect(written).toHaveLength(0);
  });

  it('writes nothing in a portal that cannot change the platform repository', async () => {
    const { post, written, pulls } = await start({ console: { platformRepoReadOnly: true } });
    expect((await post({})).status).toBe(403);
    expect(written).toHaveLength(0);
    expect(pulls).toHaveLength(0);
  });
});
