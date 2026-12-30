import { type HarborImage, ProjectReader, versionOf } from './managedNamespacesImages';

const image = (over: Partial<HarborImage> = {}): HarborImage => ({
  type: 'IMAGE', digest: 'sha256:1', size: 10, push_time: '2026-12-30T08:00:00Z', project_id: 7, tags: [{ name: '1.0' }],
  scan_overview: { report: { scan_status: 'Success', summary: { summary: { High: 2 } } } }, sbom_overview: { scan_status: 'Success' }, accessories: [{ type: 'signature.cosign' }], ...over,
});
const scan = (scan_status: string, summary: Record<string, number> = {}) => ({ report: { scan_status, summary: { summary } } });
const config = JSON.stringify({ auths: { 'harbor.x': { username: 'robot$nato', password: 'p' } } });

describe('the state of an image', () => {
  it.each([
    ['ready', {}],
    ['checking', { scan_overview: null }],
    ['checking', { scan_overview: scan('Running') }],
    ['checking', { sbom_overview: null }],
    ['failed', { sbom_overview: { scan_status: 'Error' } }],
    ['failed', { scan_overview: scan('Error') }],
    ['unsigned', { accessories: null }],
    ['unsigned', { accessories: [{ type: 'sbom.harbor' }] }],
    ['critical', { scan_overview: scan('Success', { Critical: 1 }), accessories: [] }],
    ['excepted', { scan_overview: scan('Success', { Critical: 1 }) }],
  ] as Array<[string, Partial<HarborImage>]>)('%s: %j', (state, over) => {
    expect(versionOf(image(over)).state).toBe(state);
  });
  it('gives no figures of an image that is not scanned', () => {
    expect(versionOf(image())).toMatchObject({ critical: 0, high: 2, medium: 0, tags: ['1.0'] });
    expect(versionOf(image({ scan_overview: null }))).not.toHaveProperty('critical');
    expect(versionOf(image({ tags: null })).tags).toEqual([]);
  });
});

describe('the images of a project', () => {
  const reader = (answer: (path: string) => { status?: number; body?: unknown }) => {
    const asked: Array<{ url: string; auth?: string }> = [];
    const r = new ProjectReader('harbor.x', config, (async (url: string, init: any) => {
      asked.push({ url, auth: init.headers.Authorization });
      const { status = 200, body } = answer(url.replace('https://harbor.x/api/v2.0/projects/app-inventory', ''));
      return new Response(JSON.stringify(body ?? null), { status });
    }) as unknown as typeof fetch);
    return { r, asked };
  };

  it('lists every repository with its versions, signed in as the robot, and keeps the answer', async () => {
    const { r, asked } = reader(p => ({ body: p.startsWith('/repositories?') ? [{ name: 'app-inventory/web' }, { name: 'app-inventory/tools/job' }] : [image(), image({ type: 'CHART', digest: 'sha256:2' })] }));
    const got = await r.images('inventory');
    expect(got).toMatchObject({ available: true, url: 'https://harbor.x/harbor/projects/7/repositories' });
    expect(got.repositories.map(x => [x.name, x.versions.length, x.more])).toEqual([['tools/job', 1, false], ['web', 1, false]]);
    expect(asked[0].auth).toBe(`Basic ${Buffer.from('robot$nato:p').toString('base64')}`);
    expect(asked.some(a => a.url.includes('/repositories/tools%252Fjob/artifacts?'))).toBe(true);
    await r.images('inventory');
    expect(asked).toHaveLength(3);
  });

  it('an empty project is available, with nothing', async () => {
    expect(await reader(() => ({ body: null })).r.images('inventory')).toMatchObject({ available: true, repositories: [] });
  });

  it.each([[403, 'may not list'], [401, 'may not list'], [404, 'no project app-inventory'], [500, 'answered 500']])('says why it could not read it (%s), and asks again', async (status, why) => {
    const { r, asked } = reader(() => ({ status }));
    expect(await r.images('inventory')).toEqual({ available: false, reason: expect.stringContaining(why), repositories: [] });
    await r.images('inventory');
    expect(asked).toHaveLength(2);
  });

  it('says that Harbor does not answer, and that none is configured', async () => {
    const down = new ProjectReader('harbor.x', undefined, (async () => { throw new Error('refused'); }) as unknown as typeof fetch);
    expect((await down.images('inventory')).reason).toBe('Harbor does not answer (refused)');
    expect(await new ProjectReader('', config).images('inventory')).toMatchObject({ available: false, reason: expect.stringContaining('paas.harborHost') });
  });
});
