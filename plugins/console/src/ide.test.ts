import type { Entity } from '@backstage/catalog-model';
import { hasIde, ideBase, ideLink } from './ide';

const entity = (annotations: Record<string, string>, type = 'business-application'): Entity => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'pets', annotations },
  spec: { type },
});
const service = (namespace: string, url?: string): Entity => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'che-oneke', namespace, annotations: url ? { 'refresquito.io/url': url } : {} },
});

describe('the IDE of an application', () => {
  it('links to a branch of the repository, whatever its name', () => {
    expect(ideLink('https://ide.x/', 'a/pets', 'main')).toBe('https://ide.x/#https://github.com/a/pets/tree/main');
    expect(ideLink('https://ide.x', 'a/pets', 'fix/a b#1')).toBe('https://ide.x/#https://github.com/a/pets/tree/fix/a%20b%231');
    expect(ideLink('https://ide.x', 'a/pets')).toBe('https://ide.x/#https://github.com/a/pets');
  });

  it('is for business applications with a repository', () => {
    expect(hasIde(entity({ 'refresquito.io/application': 'pets', 'github.com/project-slug': 'a/pets' }, 'application-instance'))).toBe(true);
    expect(hasIde(entity({ 'refresquito.io/application': 'pets' }, 'application-instance'))).toBe(false);
    expect(hasIde(entity({ 'github.com/project-slug': 'a/iam' }, 'platform-service'))).toBe(false);
  });

  it('finds the service in the catalogue, the one next to the application first', () => {
    expect(ideBase([service('default', 'https://ide.x/'), service('nato-sirtap', 'https://ide.y')], 'nato-sirtap')).toBe('https://ide.y');
    expect(ideBase([service('default', 'https://ide.x/')], 'nato-sirtap')).toBe('https://ide.x');
    expect(ideBase([service('default')], 'default')).toBeUndefined();
    expect(ideBase([], 'default')).toBeUndefined();
  });
});
