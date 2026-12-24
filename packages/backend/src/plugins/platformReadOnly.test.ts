import { ConfigReader } from '@backstage/config';
import type { Entity } from '@backstage/catalog-model';
import { PLATFORM_READ_ONLY, platformReadOnly } from './clusterVms';
import { changesPlatformRepository, PlatformTemplatesProcessor } from './platformReadOnly';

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

  it('the catalog refuses those templates, saying why', async () => {
    const p = new PlatformTemplatesProcessor();
    await expect(p.preProcessEntity(template(pr('refresquito-services')))).rejects.toThrow(PLATFORM_READ_ONLY);
    const other = template(pr('orders'));
    await expect(p.preProcessEntity(other)).resolves.toBe(other);
  });

  it('is off unless console.platformRepoReadOnly', () => {
    expect(platformReadOnly(new ConfigReader({}))).toBe(false);
    expect(platformReadOnly(new ConfigReader({ console: { platformRepoReadOnly: true } }))).toBe(true);
  });
});
