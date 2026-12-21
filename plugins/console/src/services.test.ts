import { ALIASES, buildMenu, buildServices, DEFAULT_FAVOURITES, entryOf, serviceOf, type ServiceInput } from './services';
import { MESSAGES, translate } from './i18n';
import type { ConsoleClassicPage } from './pages';
import { DEFAULT_PORTAL_APPS } from './portalApps';

const page = (id: string, layer: ConsoleClassicPage['layer']): ConsoleClassicPage => ({ id, title: id, layer, classicPath: `/${id}`, element: null });
// the pages packages/app/src/App.tsx passes in
const PAGES = [
  ...['create', 'apis', 'dependencies', 'docs', 'quality', 'costs', 'continuity'].map(i => page(i, 'portal')),
  ...['cis-nodes', 'images'].map(i => page(i, 'cluster')),
  ...['assistants', 'ops-assistant', 'sec-assistant', 'functional-assistant', 'architect-assistant', 'developer-assistant'].map(i => page(i, 'assistants')),
  ...['keycloak', 'gravitee', 'datahub', 'superset', 'grafana', 'camunda', 'seaweedfs', 'alfresco', 'activepieces'].map(i => page(i, 'managers')),
];
const input = (over: Partial<ServiceInput> = {}): ServiceInput => ({
  pages: PAGES,
  apps: DEFAULT_PORTAL_APPS,
  links: DEFAULT_PORTAL_APPS.filter(a => !a.group).map(a => ({ application: a.application, label: a.label, url: 'https://x' })),
  canOpen: () => true,
  t: k => translate('en', k),
  has: k => k in MESSAGES,
  ...over,
});
const all = buildServices(input());

/** Every entry of the menus before the services (ConsoleShell of 2026-12-16), written by hand: none may be lost. */
const OLD_MENU = `
infrastructure/overview infrastructure/marketplace infrastructure/platform infrastructure/servers infrastructure/programmes clusters
infrastructure/interconnection infrastructure/changes infrastructure infrastructure/vms infrastructure/networks
infrastructure/security-groups infrastructure/templates infrastructure/storage
cluster applications network cluster/scale storage cis-nodes images cis-cluster cluster/changes your-clusters
create apis dependencies docs business-map data-continuity continuity continuity-navigator app/portfolio
costs quality prices frameworks heatmap development/python-framework-app development/spring-framework-app new-framework
app/support app/personnelsecurity changes monitoring resolution-groups app/compliance
assistants ops-assistant sec-assistant functional-assistant architect-assistant developer-assistant
manage manage/keycloak manage/gravitee manage/datahub manage/superset manage/grafana manage/camunda manage/seaweedfs manage/alfresco manage/activepieces
access-administration access-requests control-evidence roles-permissions`
  .trim()
  .split(/\s+/)
  .map(p => `/console/${p}`)
  .concat('/console');

const ORDER = {
  infra: [
    ['Platform', 'infrastructure/overview infrastructure/marketplace infrastructure/platform infrastructure/servers infrastructure/programmes clusters infrastructure/interconnection infrastructure/changes'],
    ['Zone nato', 'infrastructure infrastructure/vms infrastructure/networks infrastructure/security-groups infrastructure/templates infrastructure/storage'],
  ],
  cluster: [
    ['Cluster nato-sirtap', 'cluster applications network cluster/scale storage cis-nodes images cis-cluster cluster/changes'],
    ['Your clusters', 'your-clusters'],
  ],
};
const scope = { cluster: 'nato-sirtap', zone: 'nato' };
const t = (k: string, v?: Record<string, string | number>) => translate('en', k, v);

describe('the menu of a console', () => {
  it.each(['infra', 'cluster'] as const)('has the groups and the order people know: %s', layer => {
    expect(buildMenu(layer, all, scope, t).map(g => [g.title, g.entries.map(e => e.to.replace('/console/', '')).join(' ')])).toEqual(ORDER[layer]);
  });

  it('has the nine groups of the portal', () => {
    expect(buildMenu('portal', all, scope, t).map(g => g.title)).toEqual(['Portal', 'Business management', 'FinOps', 'Development', 'Support', 'Compliance', 'Assistants', 'Manage', 'Administration']);
  });

  it('lists every page of its console once, also one that nobody names', () => {
    const more = buildServices(input({ pages: [...PAGES, page('new-a', 'portal'), page('new-b', 'cluster')] }));
    for (const layer of ['infra', 'cluster', 'portal'] as const) {
      const shown = buildMenu(layer, more, scope, t).flatMap(g => g.entries.map(e => e.to));
      expect([...shown].sort()).toEqual(more.filter(s => s.console === layer).flatMap(s => s.entries.map(e => e.to)).sort());
    }
  });

  it('has no empty group', () => {
    const some = buildServices(input({ canOpen: p => p === '/console' }));
    expect(buildMenu('portal', some, scope, t).map(g => g.title)).toEqual(['Portal']);
  });
});

describe('the services of the console', () => {
  it.each(OLD_MENU)('keeps %s, once', path => {
    expect(all.filter(s => s.entries.some(e => e.to === path)).map(s => s.id)).toHaveLength(1);
  });

  it('has nothing the old menu did not have', () => {
    expect(all.flatMap(s => s.entries.map(e => e.to)).filter(p => !OLD_MENU.includes(p))).toEqual([]);
  });

  it.each([
    ['/console', 'catalogue'],
    ['/console/entity/default/component/x', 'catalogue'],
    ['/console/namespaces/x', 'applications'],
    ['/console/infrastructure', 'platform-status'],
    ['/console/infrastructure/vm/x', 'vms'],
    ['/console/infrastructure/clusters/a/b', 'clusters'],
    ['/console/infrastructure/platform/nato/sirtap', 'zones'],
    ['/console/clusters', 'clusters'],
    ['/console/clusters/x', 'cluster-status'],
    ['/console/cluster/scale', 'scaling'],
    ['/console/create/templates/default/x', 'development'],
    ['/console/manage/keycloak', 'service-management'],
  ])('%s belongs to %s', (path, id) => {
    expect(serviceOf(path, all)?.id).toBe(id);
  });

  it('gives no service to a home page or an unknown path', () => {
    expect(serviceOf('/console/home/portal', all)).toBeUndefined();
    expect(serviceOf('/console/nothing-here', all)).toBeUndefined();
  });

  it('marks the longest entry of a path', () => {
    const zones = all.find(s => s.id === 'zones')!;
    expect(entryOf('/console/infrastructure/platform/nato/sirtap', zones)?.to).toBe('/console/infrastructure/platform');
    const status = all.find(s => s.id === 'platform-status')!;
    expect(entryOf('/console/infrastructure', status)?.to).toBe('/console/infrastructure');
    // an "also" path marks no entry
    expect(entryOf('/console/infrastructure/vm/x', all.find(s => s.id === 'vms')!)).toBeUndefined();
  });

  it('puts a page nobody names in the default service of its layer', () => {
    const more = buildServices(input({ pages: [...PAGES, page('new-a', 'portal'), page('new-b', 'cluster'), page('new-c', 'assistants'), page('new-d', 'managers')] }));
    expect(serviceOf('/console/new-a', more)?.id).toBe('catalogue');
    expect(serviceOf('/console/new-b', more)?.id).toBe('cluster-status');
    expect(serviceOf('/console/new-c', more)?.id).toBe('assistants');
    expect(serviceOf('/console/manage/new-d', more)?.id).toBe('service-management');
  });

  it('leaves out what the person cannot open, and a service left empty', () => {
    const some = buildServices(input({ canOpen: p => !p.startsWith('/console/access-') && p !== '/console/control-evidence' && p !== '/console/roles-permissions' && p !== '/console/costs' }));
    expect(some.find(s => s.id === 'administration')).toBeUndefined();
    expect(some.find(s => s.id === 'finops')!.entries.map(e => e.to)).toEqual(['/console/quality', '/console/prices']);
  });

  it('has no Platform inside the frame of another console', () => {
    expect(new Set(buildServices(input({ embedded: true })).map(s => s.console))).toEqual(new Set(['cluster', 'portal']));
  });

  it('has every text in both languages, and ids that exist in the defaults and the aliases', () => {
    const ids = all.map(s => s.id);
    for (const id of ids) for (const k of [`svc.${id}`, `svc.${id}.what`]) expect([k, MESSAGES[k]?.en, MESSAGES[k]?.es]).toEqual([k, expect.any(String), expect.any(String)]);
    for (const id of [...ids, 'home-infra', 'home-cluster', 'home-portal']) expect([id, MESSAGES[`help.${id}.what`]?.en, MESSAGES[`help.${id}.what`]?.es]).toEqual([id, expect.any(String), expect.any(String)]);
    expect([...DEFAULT_FAVOURITES, ...Object.keys(ALIASES)].filter(i => !ids.includes(i))).toEqual([]);
  });
});
