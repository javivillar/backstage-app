import { ConfigReader } from '@backstage/config';
import type { Entity } from '@backstage/catalog-model';
import { GITHUB_READ_ONLY, githubRefusal, PLATFORM_READ_ONLY, platformRefusal } from './clusterVms';
import { changesPlatformRepository, PlatformTemplatesProcessor, writesGitHub } from './platformReadOnly';

const template = (...steps: Array<{ action: string; repoUrl?: string }>): Entity => ({
  apiVersion: 'scaffolder.backstage.io/v1beta3',
  kind: 'Template',
  metadata: { name: 't' },
  spec: { steps: steps.map((s, i) => ({ id: `s${i}`, action: s.action, input: s.repoUrl ? { repoUrl: s.repoUrl } : {} })) },
});
const pr = (repo: string) => ({ action: 'publish:github:pull-request', repoUrl: `github.com?owner=javivillar&repo=${repo}` });

describe('software templates of a portal that cannot change the platform repository', () => {
  it('knows the ones that open a pull request there', () => {
    const app = { action: 'publish:github', repoUrl: 'github.com?owner=${{ parameters.owner }}&repo=${{ parameters.name }}' };
    expect(changesPlatformRepository(template(app, pr('refresquito-services')))).toBe(true);
    expect(changesPlatformRepository(template(pr('opennebula')))).toBe(true);
    expect(changesPlatformRepository(template({ action: 'refresquito:business-model:pull-request' }))).toBe(true);
  });

  it('keeps the ones that write elsewhere', () => {
    expect(changesPlatformRepository(template(pr('orders')))).toBe(false);
    expect(changesPlatformRepository(template(pr('${{ parameters.name }}')))).toBe(false);
    expect(changesPlatformRepository(template({ action: 'github:actions:dispatch', repoUrl: 'github.com?repo=refresquito-specs&owner=javivillar' }))).toBe(false);
    expect(changesPlatformRepository(template({ action: 'keycloak:create-user' }))).toBe(false);
    // only reading the platform repository
    expect(changesPlatformRepository(template({ action: 'fetch:plain:file', repoUrl: 'github.com?owner=javivillar&repo=refresquito-services' }))).toBe(false);
    expect(changesPlatformRepository({ apiVersion: 'v1', kind: 'Component', metadata: { name: 'c' }, spec: {} })).toBe(false);
  });

  it('knows the ones that write GitHub at all', () => {
    for (const action of ['publish:github', 'publish:github:pull-request', 'github:actions:dispatch', 'github:repo:push', 'refresquito:business-model:pull-request', 'datahub:request-vocabulary']) {
      expect(writesGitHub(template({ action: 'fetch:template' }, { action }))).toBe(true);
    }
    for (const action of ['keycloak:create-user', 'fetch:plain:file', 'catalog:register', 'publish:gitlab', 'datahub:deprecate']) {
      expect(writesGitHub(template({ action }))).toBe(false);
    }
  });

  it('the catalog refuses the templates each setting is about, saying why', async () => {
    const platform = template(pr('refresquito-services'));
    const app = template(pr('orders'));
    const other = template({ action: 'keycloak:create-user' });
    const p = new PlatformTemplatesProcessor({ platform: true, github: false });
    await expect(p.preProcessEntity(platform)).rejects.toThrow(PLATFORM_READ_ONLY);
    await expect(p.preProcessEntity(app)).resolves.toBe(app);
    const both = new PlatformTemplatesProcessor({ platform: true, github: true });
    await expect(both.preProcessEntity(platform)).rejects.toThrow(PLATFORM_READ_ONLY);
    await expect(both.preProcessEntity(app)).rejects.toThrow(GITHUB_READ_ONLY);
    await expect(both.preProcessEntity(other)).resolves.toBe(other);
    const github = new PlatformTemplatesProcessor({ platform: false, github: true });
    await expect(github.preProcessEntity(platform)).rejects.toThrow(GITHUB_READ_ONLY);
  });

  it('is off unless console.platformRepoReadOnly / console.githubReadOnly, each on its own', () => {
    expect(platformRefusal(new ConfigReader({}))).toBeUndefined();
    expect(githubRefusal(new ConfigReader({}))).toBeUndefined();
    const platform = new ConfigReader({ console: { platformRepoReadOnly: true } });
    expect([platformRefusal(platform), githubRefusal(platform)]).toEqual([PLATFORM_READ_ONLY, undefined]);
    const github = new ConfigReader({ console: { githubReadOnly: true } });
    expect([platformRefusal(github), githubRefusal(github)]).toEqual([undefined, GITHUB_READ_ONLY]);
  });
});
