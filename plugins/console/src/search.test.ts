import type { Entity } from '@backstage/catalog-model';
import { actionDocs, entityDocs, pageDocs, search, vmDocs, type SearchDoc } from './search';
import { buildServices } from './services';
import { MESSAGES, translate, type Lang } from './i18n';
import type { ZoneView } from './zone';

const services = (lang: Lang, canOpen: (p: string) => boolean = () => true) =>
  buildServices({
    pages: [{ id: 'keycloak', title: 'IAM', product: 'Keycloak', layer: 'managers', classicPath: '/k', element: null }, { id: 'costs', title: 'Costs', layer: 'portal', classicPath: '/costs', element: null }],
    apps: [], links: [], canOpen, t: k => translate(lang, k), has: k => k in MESSAGES,
  });
const pages = (lang: Lang) => pageDocs(services(lang));
const titles = (docs: SearchDoc[], q: string) => search(docs, q).map(h => h.title);
const doc = (title: string): SearchDoc => ({ kind: 'resource', console: 'portal', title, to: `/${title}`, words: [] });

describe('the search of the console', () => {
  it('ranks exact, starts with, a word starts with, contains', () => {
    const docs = ['my-carpets', 'big pets', 'pets-app', 'pets'].map(doc);
    expect(titles(docs, 'pets')).toEqual(['pets', 'pets-app', 'big pets', 'my-carpets']);
    expect(titles(docs, '  ')).toEqual([]);
  });

  it('ignores accents and capitals, and survives any character', () => {
    expect(titles(pages('es'), 'MAQUINAS')).toContain('Máquinas virtuales');
    expect(titles(pages('es'), 'c(')).toEqual([]);
    expect(titles([doc('a+b (c)')], 'B (C')).toEqual(['a+b (c)']);
  });

  it.each(['en', 'es'] as const)('finds a page by its name in the other language (%s)', lang => {
    const net = lang === 'es' ? 'Red del clúster' : 'Cluster network';
    for (const q of ['red', 'network']) expect(search(pages(lang), q, 20).map(h => h.title)).toContain(net);
  });

  it('finds a service by its product, and names a page with its service once', () => {
    expect(search(pages('en'), 'keycloak')[0]).toMatchObject({ to: '/console/manage/keycloak', title: 'IAM', sub: 'Service management' });
    // a service of one page is one result, not the service and the page
    expect(search(pages('en'), 'interconnection').filter(h => h.to === '/console/infrastructure/interconnection')).toHaveLength(1);
  });

  it('finds the mailboxes of SFTP in Interconnection', () => {
    for (const q of ['mailbox', 'buzón', 'buzon']) expect(search(pages('en'), q).map(h => h.to)).toContain('/console/infrastructure/interconnection');
  });

  it('gives pages, then actions, then resources, five of each', () => {
    const docs = [...Array.from({ length: 9 }, (_, i) => doc(`x${i}`)), ...Array.from({ length: 9 }, (_, i) => ({ ...doc(`xa${i}`), kind: 'action' as const })), { ...doc('xp'), kind: 'page' as const }];
    expect(search(docs, 'x').map(h => h.kind)).toEqual(['page', ...Array(5).fill('action'), ...Array(5).fill('resource')]);
  });

  it('only offers actions the person can do, of the consoles shown', () => {
    const all = actionDocs(() => true, services('en'), 'en');
    expect(all.map(a => a.to)).toContain('/console/access-requests');
    const no = (p: string) => !p.startsWith('/console/access-requests');
    expect(actionDocs(no, services('en', no), 'en').map(a => a.to)).not.toContain('/console/access-requests');
    const framed = services('en').filter(s => s.console !== 'infra');
    expect(actionDocs(() => true, framed, 'en').some(a => a.to.includes('/infrastructure/'))).toBe(false);
  });

  it('does not offer to open an incident where the support application is not deployed', () => {
    expect(actionDocs(() => true, services('en'), 'en').map(a => a.to)).not.toContain('/console/app/support');
  });

  it('lists the entities and each VM once', () => {
    const e = { apiVersion: 'v1', kind: 'Component', metadata: { name: 'petstore-oneke', title: 'Petstore', annotations: { 'refresquito.io/application': 'petstore' } } } as Entity;
    expect(entityDocs([e], k => translate('es', k))[0]).toMatchObject({ title: 'Petstore', sub: 'Aplicación de negocio', to: '/console/entity/default/component/petstore-oneke', console: 'portal' });
    const vm = { id: '7', name: 'vm-core-0', state: 'RUNNING', role: '', ips: ['10.0.0.5'] };
    const zone = { name: 'nato', status: '', programs: [{ name: 'a', vms: [vm] }, { name: 'b', vms: [vm] }] };
    const docs = vmDocs({ zones: [zone] } as unknown as ZoneView);
    expect(docs).toHaveLength(1);
    expect(search(docs, '10.0.0.5')[0]).toMatchObject({ title: 'vm-core-0', sub: 'nato/a', console: 'infra', to: '/console/infrastructure/vm/vm-core-0' });
    expect(vmDocs(undefined)).toEqual([]);
  });
});
