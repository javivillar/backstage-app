import type { Entity } from '@backstage/catalog-model';
import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import { DeployDev, deployDevPlugin } from './deployDev';
import { appPath, setDevTag } from './deployDevModel';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const FILE = `name: pets\nrepository: o/pets\nenvironments: [nato-cistest]\nstages:\n  dev: { tag: "${OLD}" }   # tried first\n  pro: { tag: "${OLD}" }\n`;
const ok = (name: string) => ({ name, status: 'completed', conclusion: 'success' as string | null });
const GATE = ['check', 'python-app', 'spring-app'].map(ok);

type Pull = { number: number; state: string; head: { ref: string; sha: string; repo: { full_name: string } | null }; base: { ref: string }; body: string; title: string; html_url: string; created_at: string; merged_at?: string; closed_at?: string };

/** GitHub (the services o/r and the application o/pets) and Argo CD, as the plugin uses them. */
class Hub {
  /** the files of each commit or branch of the services */
  trees: Record<string, Record<string, string>> = { main: { [appPath('pets')]: FILE, [appPath('old')]: 'name: old\nrepository: o/old\nimage: { tag: "x" }\n' } };
  pulls: Pull[] = [];
  gate: Record<string, unknown[]> = {};
  mergeable = 'clean';
  merges: Array<{ number: number; sha: string }> = [];
  mergeStatus = 200;
  head = NEW;
  version = { checks: ['backend', 'frontend', 'secrets', 'images'].map(ok), files: ['backend/src/a.py'], pull: true, status: 'ahead', base: 'main', total: 0 };
  /** the files where the branches were made, when main moved since */
  mergeBase?: Record<string, string>;
  argo: unknown = { metadata: { name: 'pets-dev-oneke' }, status: { health: { status: 'Healthy' }, sync: { status: 'Synced' }, summary: { images: [`ghcr.io/o/pets-api:${OLD}`, 'x/postgres:18'] } } };
  asked: string[] = [];

  add(app: string, text: string, extra: Record<string, string> = {}, ref = `console/deploy-${app}.dev-z1`) {
    const number = this.pulls.length + 1;
    const sha = `head${number}`;
    this.trees[sha] = { ...this.trees.main, [appPath(app)]: text, ...extra };
    this.gate[sha] = GATE;
    this.pulls.unshift({ number, state: 'open', head: { ref, sha, repo: { full_name: 'O/r' } }, base: { ref: 'main' }, body: 'Asked from the console by `user:default/ana`.', title: ref, html_url: `https://github.com/o/r/pull/${number}`, created_at: new Date().toISOString() });
    return sha;
  }

  fetch = async (input: any, init?: any) => {
    const url = new URL(String(input));
    this.asked.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    const answer = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
    if (url.hostname === 'argo') return this.argo ? answer(this.argo) : answer({}, 500);
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (url.pathname.startsWith('/repos/o/pets')) return this.app(url.pathname.slice('/repos/o/pets'.length), answer);
    const path = url.pathname.replace('/repos/o/r/', '');
    if (path.startsWith('contents/')) {
      const file = path.slice('contents/'.length);
      if (init?.method === 'PUT') {
        this.trees[body.branch][file] = Buffer.from(body.content, 'base64').toString();
        return answer({});
      }
      const text = this.trees[url.searchParams.get('ref') ?? 'main']?.[file];
      return text === undefined ? answer({}, 404) : answer({ sha: `v${text.length}`, content: Buffer.from(text).toString('base64') });
    }
    if (path === 'git/refs' && init?.method === 'POST') {
      this.trees[body.ref.replace('refs/heads/', '')] = { ...this.trees.main };
      return answer({});
    }
    if (path.startsWith('git/refs/heads/') && init?.method === 'DELETE') return answer({}, 204);
    if (path === 'pulls' && init?.method === 'POST') {
      const number = this.pulls.length + 1;
      this.pulls.unshift({ number, state: 'open', head: { ref: body.head, sha: body.head, repo: { full_name: 'o/r' } }, base: { ref: 'main' }, body: body.body, title: body.title, html_url: `https://github.com/o/r/pull/${number}`, created_at: new Date().toISOString() });
      return answer({ number, html_url: `https://github.com/o/r/pull/${number}` });
    }
    if (path === 'pulls') return answer(this.pulls.filter(p => url.searchParams.get('state') !== 'open' || p.state === 'open'));
    const merge = /^pulls\/(\d+)\/merge$/.exec(path);
    if (merge) {
      if (this.mergeStatus !== 200) return answer({ message: 'Merge commits are not allowed' }, this.mergeStatus);
      this.merges.push({ number: Number(merge[1]), sha: body.sha });
      const p = this.pulls.find(x => x.number === Number(merge[1]))!;
      Object.assign(p, { state: 'closed', merged_at: new Date().toISOString(), closed_at: new Date().toISOString() });
      return answer({ merged: true });
    }
    const one = /^pulls\/(\d+)$/.exec(path);
    if (one) {
      const p = this.pulls.find(x => x.number === Number(one[1]));
      if (!p) return answer({}, 404);
      if (init?.method === 'PATCH') Object.assign(p, { state: body.state, closed_at: new Date().toISOString() });
      return answer({ ...p, mergeable_state: this.mergeable });
    }
    const compare = /^compare\/(.+)\.\.\.(.+)$/.exec(path);
    if (compare) {
      const [a, b] = [this.mergeBase ?? this.trees.main, this.trees[decodeURIComponent(compare[2])]];
      if (this.mergeBase) this.trees.before = this.mergeBase;
      if (!b) return answer({}, 500);
      return answer({ merge_base_commit: { sha: this.mergeBase ? 'before' : 'main' }, commits: [], files: Object.keys(b).filter(f => a[f] !== b[f]).map(filename => ({ filename })) });
    }
    const checks = /^commits\/(.+)\/check-runs$/.exec(path);
    if (checks) return answer({ check_runs: this.gate[checks[1]] ?? [] });
    return answer({ object: { sha: 'main' } });
  };

  private app(path: string, answer: (b: unknown, s?: number) => Response) {
    if (path === '') return answer({ default_branch: 'main' });
    if (path.startsWith('/compare/')) {
      return answer({ status: this.version.status, files: this.version.files.map(filename => ({ filename })), commits: [{ sha: 'c1'.repeat(20), parents: [{}], commit: { message: 'fix the weight\n\nlong by user:default/bob @bob' } }, { sha: NEW, parents: [{}, {}], commit: { message: 'Merge pull request #4' } }] });
    }
    if (path.endsWith('/check-runs')) return answer({ total_count: this.version.total || this.version.checks.length, check_runs: this.version.checks });
    if (path.endsWith('/pulls')) return answer(this.version.pull ? [{ number: 4, title: 'Fix the weight of a pet', html_url: 'https://github.com/o/pets/pull/4', merged_at: '2027-01-01T00:00:00Z', merge_commit_sha: path.split('/')[2], base: { ref: this.version.base } }] : []);
    const sha = path.replace('/commits/', '');
    return answer({ sha: sha === 'main' ? this.head : sha, commit: { message: 'a commit\n\nlong' } });
  }
}

const component = (name: string, annotations: Record<string, string>): Entity => ({ apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name, namespace: 'default', annotations }, spec: { type: 'service', owner: 'pets-team' } });
const entities = [
  ...['pets', 'old'].map(n => component(`${n}-dev-oneke`, { 'refresquito.io/application': n, 'refresquito.io/stage': 'dev' })),
  { ...component('two-dev-oneke', { 'refresquito.io/application': 'two', 'refresquito.io/stage': 'dev' }), spec: { owner: 'other-team' } },
  component('two-oneke', { 'refresquito.io/application': 'two' }),
  // as the real catalogue: the developers own the application, and the support its instances
  component('shop-dev-oneke', { 'refresquito.io/application': 'shop', 'refresquito.io/stage': 'dev' }),
  component('shop-oneke', { 'refresquito.io/application': 'shop' }),
  { ...component('shop', {}), spec: { type: 'business-application', owner: 'group:default/developers' } },
  // a component with the name of an application is not that application
  { ...component('pets', {}), spec: { type: 'library', owner: 'other-team' } },
];
const real = global.fetch;
let hub: Hub;
const tasks: string[] = [];

async function start(refs: string[], settings: object = {}) {
  tasks.length = 0;
  const { server } = await startTestBackend({
    features: [
      deployDevPlugin,
      mockServices.rootConfig.factory({
        data: {
          backend: { baseUrl: 'http://localhost' },
          console: { manage: { repo: 'o/r' }, ...settings },
          argocd: { appLocatorMethods: [{ type: 'config', instances: [{ name: 'main', url: 'http://argo', token: 't' }] }] },
        },
      }),
      mockServices.scheduler.mock({ scheduleTask: async (t: { id: string }) => void tasks.push(t.id) } as never).factory,
      mockServices.userInfo.mock({ getUserInfo: async () => ({ userEntityRef: 'user:default/ana', ownershipEntityRefs: ['user:default/ana', ...refs] }) }).factory,
      catalogServiceMock.factory({ entities }),
    ],
  });
  const base = `http://localhost:${(server.address() as { port: number }).port}/api/deploy-dev`;
  return async (method: string, path: string, body?: unknown, signed = true) => {
    const res = await real(`${base}${path}`, { method, headers: { Authorization: signed ? mockCredentials.user.header() : mockCredentials.none.header(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
const TEAM = ['group:default/pets-team'];
const ADMIN = ['group:default/backstage-admin'];

beforeEach(() => {
  hub = new Hub();
  global.fetch = hub.fetch as typeof fetch;
});
afterAll(() => {
  global.fetch = real;
});

describe('what may be deployed', () => {
  it('says both versions, what goes in and where', async () => {
    const call = await start(TEAM);
    expect(await call('GET', '/pets')).toEqual({
      status: 200,
      body: {
        stage: true, canWrite: true, readOnly: false, merges: true, environments: ['nato-cistest'], same: false, blockers: [], database: false, live: true,
        dev: { sha: OLD, title: 'Fix the weight of a pet' },
        main: { sha: NEW, title: 'Fix the weight of a pet', pull: { number: 4, url: 'https://github.com/o/pets/pull/4' } },
        commits: [{ sha: 'c1'.repeat(20), title: 'fix the weight' }],
      },
    });
  });
  it('says that the database changes, and what blocks a version', async () => {
    hub.version = { ...hub.version, files: ['backend/migrations/versions/2.py', 'vendor/x.whl'], pull: false };
    const call = await start(TEAM);
    expect((await call('GET', '/pets')).body).toMatchObject({ database: true, blockers: ['noPull', 'framework'] });
  });
  it('is not live while Argo CD is not healthy or has another version, and says nothing when it does not answer', async () => {
    const call = await start(TEAM);
    hub.argo = { metadata: { name: 'x' }, status: { health: { status: 'Progressing' }, sync: { status: 'Synced' }, summary: { images: [`ghcr.io/o/pets-api:${OLD}`] } } };
    expect((await call('GET', '/pets')).body.live).toBe(false);
    hub.argo = { metadata: { name: 'x' }, status: { health: { status: 'Healthy' }, sync: { status: 'Synced' }, summary: { images: ['ghcr.io/o/pets-api:other'] } } };
    expect((await call('GET', '/pets')).body.live).toBe(false);
    hub.argo = undefined;
    const r = await call('GET', '/pets');
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('live');
  });
  it('does not take a merge into another branch, nor checks that it cannot see, for good', async () => {
    const call = await start(TEAM);
    hub.version.base = 'develop';
    expect((await call('GET', '/pets')).body.blockers).toEqual(['noPull']);
    hub.version.base = 'main';
    hub.version.total = 101;
    expect((await call('GET', '/pets')).body.blockers).toEqual(['checksRunning']);
  });
  it('says when dev has the last version', async () => {
    hub.head = OLD;
    const call = await start(TEAM);
    expect((await call('GET', '/pets')).body).toMatchObject({ same: true, commits: [], blockers: [] });
  });
  it('has nothing to say of an application without dev, and reads only for who signed in', async () => {
    const call = await start(TEAM);
    expect(await call('GET', '/old')).toEqual({ status: 200, body: { stage: false } });
    expect((await call('GET', '/nothing')).status).toBe(404);
    expect((await call('GET', '/Bad..name')).status).toBe(400);
    expect((await call('GET', '/pets', undefined, false)).status).toBe(401);
  });
});

describe('the button', () => {
  it('opens a pull request with only the version in dev, and who asked', async () => {
    const call = await start(TEAM);
    expect(await call('POST', '/pets', { sha: NEW })).toEqual({ status: 200, body: { pull: { number: 1, url: 'https://github.com/o/r/pull/1' } } });
    const p = hub.pulls[0];
    expect(hub.trees[p.head.ref]).toEqual({ ...hub.trees.main, [appPath('pets')]: setDevTag(FILE, NEW) });
    expect(p.body).not.toContain('@bob');
    expect(p.head.ref).toMatch(/^console\/deploy-pets\.dev-/);
    const { pulls } = (await call('GET', '/pulls?app=pets')).body;
    expect(pulls).toEqual([expect.objectContaining({ number: 1, by: 'ana', cancel: true })]);
    expect((await call('GET', '/pulls')).status).toBe(400);
  });
  it('is for the team and the administrators', async () => {
    const other = await start(['group:default/other-team']);
    expect((await other('GET', '/pets')).body.canWrite).toBe(false);
    expect((await other('POST', '/pets', { sha: NEW })).status).toBe(403);
    expect((await (await start(ADMIN))('POST', '/pets', { sha: NEW })).status).toBe(200);
  });
  it('belongs to the team of production, when the stages have two', async () => {
    hub.trees.main[appPath('two')] = FILE.replace('pets', 'two');
    expect((await (await start(TEAM))('GET', '/two')).body.canWrite).toBe(true);
    expect((await (await start(['group:default/other-team']))('GET', '/two')).body.canWrite).toBe(false);
  });
  it('belongs to who owns the business application, not to who owns its instances', async () => {
    hub.trees.main[appPath('shop')] = FILE.replace('pets', 'shop');
    expect((await (await start(['group:default/developers']))('GET', '/shop')).body.canWrite).toBe(true);
    const support = await start(TEAM);
    expect((await support('GET', '/shop')).body.canWrite).toBe(false);
    expect((await support('POST', '/shop', { sha: NEW })).status).toBe(403);
    expect((await (await start(['group:default/other-team']))('GET', '/pets')).body.canWrite).toBe(false);
  });
  it('is not stopped by a pull request of a fork', async () => {
    hub.add('pets', setDevTag(FILE, NEW));
    hub.pulls[0].head.repo = { full_name: 'mallory/r' };
    expect((await (await start(TEAM))('POST', '/pets', { sha: NEW })).status).toBe(200);
  });
  it('writes nothing in a portal that only reads', async () => {
    const call = await start(ADMIN, { platformRepoReadOnly: true });
    expect((await call('GET', '/pets')).body).toMatchObject({ readOnly: true, merges: false });
    expect((await call('POST', '/pets', { sha: NEW })).status).toBe(403);
    expect(hub.pulls).toHaveLength(0);
  });
  it.each<[string, () => void, string, string]>([
    ['a version that is no longer the last one', () => undefined, 'c'.repeat(40), 'last version'],
    ['a version with a blocker', () => { hub.version.pull = false; }, NEW, 'noPull'],
    ['the version that dev has', () => { hub.head = OLD; }, OLD, 'already'],
    ['a second one', () => { hub.add('pets', setDevTag(FILE, NEW)); }, NEW, '#1'],
  ])('refuses %s', async (_what, prepare, sha, why) => {
    prepare();
    const before = hub.pulls.length;
    const call = await start(TEAM);
    expect(await call('POST', '/pets', { sha })).toMatchObject({ status: 409, body: { error: expect.stringContaining(why) } });
    expect(hub.pulls).toHaveLength(before);
  });
  it('is not stopped by the deployment of an application with a longer name', async () => {
    hub.add('pets-two', 'name: pets-two\n');
    expect((await (await start(TEAM))('POST', '/pets', { sha: NEW })).status).toBe(200);
  });
  it('refuses an application without dev and a body without version', async () => {
    const call = await start(TEAM);
    expect((await call('POST', '/old', { sha: NEW })).status).toBe(404);
    expect((await call('POST', '/pets', {})).status).toBe(400);
  });
  it('opens one when it is pressed twice', async () => {
    const call = await start(TEAM);
    const both = await Promise.all([call('POST', '/pets', { sha: NEW }), call('POST', '/pets', { sha: NEW })]);
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
    expect(hub.pulls).toHaveLength(1);
  });
  it('can be cancelled by who asked', async () => {
    const call = await start(TEAM);
    await call('POST', '/pets', { sha: NEW });
    expect((await call('POST', '/pulls/1/cancel?app=pets')).status).toBe(200);
    expect(hub.pulls[0].state).toBe('closed');
  });
});

describe('the merge by the console', () => {
  const sweep = () => new DeployDev({ repo: 'o/r', branch: 'main', fetchFn: hub.fetch as typeof fetch }).sweep();
  const good = setDevTag(FILE, NEW);

  it('merges the change whose checks passed, at the commit it read', async () => {
    const sha = hub.add('pets', good);
    expect(await sweep()).toEqual([{ number: 1, app: 'pets', tag: NEW, by: 'ana', result: 'merged' }]);
    expect(hub.merges).toEqual([{ number: 1, sha }]);
    expect(hub.asked).toContain('DELETE /repos/o/r/git/refs/heads/console/deploy-pets.dev-z1');
  });
  it.each<[string, () => void, string]>([
    ['its checks are not there', () => { hub.gate[hub.add('pets', good)] = []; }, 'wait'],
    ['a check failed', () => { hub.gate[hub.add('pets', good)] = [...GATE.slice(1), { ...ok('check'), conclusion: 'failure' }]; }, 'stop'],
    ['it has a second file', () => { hub.add('pets', good, { 'bootstrap/lib.sh': 'x' }); }, 'stop'],
    ['it changes pro', () => { hub.add('pets', good.replace(`pro: { tag: "${OLD}"`, `pro: { tag: "${NEW}"`)); }, 'stop'],
    ['its version did not come from a pull request', () => { hub.add('pets', good); hub.version.pull = false; }, 'stop'],
    ['its version is older than the one in dev', () => { hub.add('pets', good); hub.version = { ...hub.version, status: 'behind', files: [] }; }, 'stop'],
    ['its version is not a commit', () => { hub.add('pets', setDevTag(FILE, 'latest')); }, 'stop'],
    ['the branch moved meanwhile', () => { hub.add('pets', good); hub.mergeStatus = 409; }, 'wait'],
  ])('leaves it open when %s', async (_what, prepare, result) => {
    prepare();
    expect(await sweep()).toEqual([expect.objectContaining({ number: 1, result, why: expect.any(String) })]);
    expect(hub.merges).toEqual([]);
    expect(hub.pulls[0].state).toBe('open');
  });
  it('says why, for the tab', async () => {
    hub.add('pets', good);
    hub.mergeStatus = 405;
    const d = new DeployDev({ repo: 'o/r', branch: 'main', fetchFn: hub.fetch as typeof fetch });
    const open = async () => (await d.state('pets') as { open?: unknown }).open;
    expect(await open()).toEqual({ number: 1 });
    await d.sweep();
    expect(await open()).toEqual({ number: 1, why: 'notTaken', detail: 'Merge commits are not allowed' });
    hub.mergeStatus = 200;
    await d.sweep();
    expect(await open()).toBeUndefined();
  });
  it.each([['of a fork', { full_name: 'mallory/r' }], ['of a fork that was deleted', null]])('does not even read one %s', async (_what, from) => {
    hub.add('pets', good);
    hub.pulls[0].head.repo = from;
    expect(await sweep()).toEqual([]);
    expect(hub.merges).toEqual([]);
  });
  it('merges one made before main changed the rest of the file', async () => {
    hub.add('pets', good);
    hub.mergeBase = { ...hub.trees.main };
    hub.trees.main = { ...hub.trees.main, [appPath('pets')]: FILE.replace('name: pets', 'name: pets\ntier: gold') };
    expect((await sweep())[0].result).toBe('merged');
  });
  it('accepts a version that is no longer the last one of main', async () => {
    hub.add('pets', good);
    hub.head = 'd'.repeat(40);
    expect((await sweep())[0].result).toBe('merged');
  });
  it('reads no other change, and one that fails does not stop the next', async () => {
    hub.add('pets', good, {}, 'console/manage-iam-role-x-z1');
    hub.add('pets', good);
    hub.add('old', 'x');
    delete hub.trees.head3;
    expect((await sweep()).map(r => [r.number, r.result])).toEqual([[3, 'wait'], [2, 'merged']]);
  });
  it('runs only where the console may merge', async () => {
    await start(TEAM);
    expect(tasks).toEqual(['deploy-dev-merge']);
    const call = await start(TEAM, { deployDev: { merge: false } });
    expect(tasks).toEqual([]);
    expect((await call('GET', '/pets')).body.merges).toBe(false);
    await start(TEAM, { platformRepoReadOnly: true });
    expect(tasks).toEqual([]);
  });
});
