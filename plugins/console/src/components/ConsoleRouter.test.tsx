import { configApiRef, discoveryApiRef, fetchApiRef, identityApiRef, storageApiRef } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { MockConfigApi, MockStorageApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { useEntity } from '@backstage/plugin-catalog-react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { ConsoleRouter } from './ConsoleRouter';

const identity = (refs: string[]) => ({
  getBackstageIdentity: async () => ({ type: 'user' as const, userEntityRef: 'user:default/ana', ownershipEntityRefs: refs }),
  getProfileInfo: async () => ({}),
  getCredentials: async () => ({}),
  signOut: async () => {},
});

const petstore = {
  kind: 'Component',
  metadata: { name: 'petstore', namespace: 'default', annotations: { 'refresquito.io/application': 'petstore' } },
  spec: { owner: 'group:default/sirtap-dev', lifecycle: 'production' },
};

const catalog = {
  getEntityByRef: async ({ name }: { name: string }) => (name === 'petstore' ? petstore : undefined),
  getEntities: async ({ filter }: { filter: { kind: string } }) => ({
    items:
      filter.kind === 'api'
        ? [{ metadata: { name: 'petstore-api' } }]
        : [
            { kind: 'Component', metadata: { name: 'petstore', annotations: { 'refresquito.io/application': 'petstore' }, labels: { 'refresquito.io/segment': 'business-support' } } },
            { kind: 'Component', metadata: { name: 'iam-oneke', labels: { 'refresquito.io/segment': 'iam' } } },
          ],
  }),
};

const Cards = () => {
  const { entity } = useEntity();
  return <a href="/catalog/default/api/petstore-api">cards of {entity.metadata.name}</a>;
};

const PAGES = [{ id: 'costs', title: 'Costs', layer: 'portal' as const, classicPath: '/costs', element: <p>costs page</p> }, { id: 'images', title: 'Images', layer: 'cluster' as const, classicPath: '/images', element: <p>images</p> }];
const down = async (_url: string) => new Response(JSON.stringify({ error: 'not in this test' }), { status: 503 });
const show = (consoleCfg: object, refs: string[], route: string, cat: object = catalog, answer = down) =>
  renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: consoleCfg })],
        [identityApiRef, identity(refs)],
        [catalogApiRef, cat],
        [storageApiRef, MockStorageApi.create()],
        [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }],
        [fetchApiRef, { fetch: async (u: any) => answer(String(u)) }],
      ]}
    >
      <Routes>
        <Route path="/console/*" element={<ConsoleRouter entityContent={<Cards />} pages={PAGES} />} />
      </Routes>
    </TestApiProvider>,
    { routeEntries: [route] },
  );
const render = (consoleCfg: object, refs: string[] = ['user:default/ana'], route = '/console') => show(consoleCfg, refs, route);
/** The console, open for Ana, at a path. */
const open = (route: string, cat?: object) =>
  show({ enabled: true, allowedGroups: ['console-beta'], cluster: { id: 'nato-sirtap', kind: 'program', zone: 'nato', program: 'sirtap' } }, ['user:default/ana', 'group:default/console-beta'], route, cat);

/** The same with the permissions of a person; gives the addresses that were asked for. */
const openAs = async (permissions: object, route: string) => {
  const asked: string[] = [];
  const answer = async (url: string) => {
    asked.push(url);
    return url.includes('/permissions') ? new Response(JSON.stringify(permissions)) : down(url);
  };
  await show({ enabled: true, allowedGroups: ['console-beta'], cluster: { id: 'nato-sirtap', kind: 'program' } }, ['group:default/console-beta'], route, catalog, answer);
  return asked;
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('ConsoleRouter', () => {
  it('is off by default: the portal works as always', async () => {
    await render({});
    expect(await screen.findByText('The console is not enabled in this portal')).toBeInTheDocument();
  });

  it('keeps out users outside allowedGroups', async () => {
    await render({ enabled: true, allowedGroups: ['console-beta'] });
    expect(await screen.findByText('The console is in beta')).toBeInTheDocument();
  });

  it('shows business applications apart from Refresquito services', async () => {
    await render(
      { enabled: true, allowedGroups: ['console-beta'], cluster: { id: 'nato-sirtap', kind: 'program', zone: 'nato', program: 'sirtap' } },
      ['user:default/ana', 'group:default/console-beta'],
    );
    expect(await screen.findByRole('heading', { name: 'Catalogue' })).toBeInTheDocument();
    expect(screen.getByText('petstore').closest('a')).toHaveAttribute('href', '/console/entity/default/component/petstore');
    expect(screen.getByText('iam-oneke')).toBeInTheDocument();
    // a programme cluster has no infrastructure layer
    expect(screen.queryByText('Infrastructure')).not.toBeInTheDocument();
  });

  it('shows the classic entity cards under the console header', async () => {
    await render(
      { enabled: true, allowedGroups: ['console-beta'], cluster: { id: 'nato-sirtap', kind: 'program' } },
      ['user:default/ana', 'group:default/console-beta'],
      '/console/entity/default/component/petstore',
    );
    expect(await screen.findByText('cards of petstore')).toBeInTheDocument();
    expect(screen.getByText('Business application')).toBeInTheDocument();
    // the classic view of the entity: the header link only (the entity header has no link of its own)
    expect(screen.getByRole('link', { name: 'Classic view' })).toHaveAttribute('href', '/catalog/default/component/petstore');
  });

  it('shows classic pages in the console menu and under its header', async () => {
    await render(
      { enabled: true, allowedGroups: ['console-beta'], cluster: { id: 'nato-sirtap', kind: 'program' } },
      ['user:default/ana', 'group:default/console-beta'],
      '/console/costs',
    );
    expect(await screen.findByText('costs page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Costs' })).toBeInTheDocument();
    expect(screen.getByText('Open in the classic portal')).toHaveAttribute('href', '/costs');
  });

  const tabs = async () => within(await screen.findByRole('navigation', { name: 'Consoles' })).getAllByRole('link');

  it('says which console one is in, in words and in colour', async () => {
    const { container } = await open('/console/cluster');
    expect((await tabs()).map(l => [l.textContent, l.getAttribute('aria-current')])).toEqual([['Platform', null], ['Cluster', 'page'], ['Portal', null]]);
    expect(container.querySelector('.rq-console-root')).toHaveAttribute('data-console', 'cluster');
    expect(document.head.querySelector<HTMLLinkElement>('link[data-rq-console]')?.dataset.rqConsole).toBe('cluster');
    expect(screen.queryByRole('link', { name: 'Virtual machines' })).not.toBeInTheDocument();
  });

  it('puts the icon of the browser tab back when one leaves', async () => {
    const own = document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon', href: '/favicon.ico' }));
    const { unmount } = await open('/console/cluster');
    await tabs();
    expect(own.rel).not.toBe('icon');
    unmount();
    expect(own.rel).toBe('icon');
    expect(document.head.querySelector('link[data-rq-console]')).toBeNull();
    own.remove();
  });

  it('opens the services of this console, stars one and closes with Escape', async () => {
    await open('/console/cluster');
    const button = await screen.findByRole('button', { name: 'Services' });
    fireEvent.click(button);
    const panel = within(screen.getByRole('dialog', { name: 'Services of Cluster' }));
    expect(panel.getByRole('heading', { name: 'Workloads' })).toBeInTheDocument();
    expect(panel.queryByText('Virtual machines')).not.toBeInTheDocument();
    const strip = within(screen.getByRole('navigation', { name: 'Favourites' }));
    expect(strip.queryByText('CIS compliance')).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'CIS compliance in favourites' }));
    expect(await strip.findByText('CIS compliance')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('keeps the pages the app passes in the console of their service', async () => {
    const { container } = await open('/console/images');
    expect((await tabs())[1]).toHaveAttribute('aria-current', 'page');
    expect(container.querySelector('.rq-console-root')).toHaveAttribute('data-console', 'cluster');
  });

  it('takes the message of the change of console away, even after a click on the tab', async () => {
    await open('/console/cluster');
    const box = await screen.findByRole('combobox', { name: 'Search the console' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'catalogue' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('You are now in')).toBeInTheDocument();
    fireEvent.click((await tabs())[2]);
    await waitFor(() => expect(screen.queryByText('You are now in')).not.toBeInTheDocument(), { timeout: 4800 });
  }, 12000);

  it('closes the help with Escape and gives the focus back', async () => {
    await open('/console/network');
    const button = await screen.findByRole('button', { name: 'Help' });
    fireEvent.click(button);
    expect(await screen.findByRole('complementary', { name: 'Help' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Help' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('does not ask for the costs for who may not see them', async () => {
    const asked = await openAs({ areas: [{ id: 'costs', access: 'hidden' }] }, '/console/home/portal');
    expect(await screen.findByRole('heading', { level: 1, name: 'Portal' })).toBeInTheDocument();
    await waitFor(() => expect(asked.some(u => u.includes('/permissions'))).toBe(true));
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(asked.filter(u => u.includes('opencost'))).toEqual([]);
    expect(screen.queryByText('cost of the last 7 days')).not.toBeInTheDocument();
    // nothing is read twice when the permissions arrive
    expect(asked.filter(u => u.includes('/changes'))).toHaveLength(1);
  });

  it('says so when a result of the search is in another console', async () => {
    await open('/console/cluster');
    const box = await screen.findByRole('combobox', { name: 'Search the console' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'catalogue' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('You are now in')).toBeInTheDocument();
    expect((await tabs())[2]).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the frame of another console thin, and without Platform', async () => {
    await open('/console/cluster?embed=1&rq-lang=es&rq-theme=dark');
    expect(within(await screen.findByRole('navigation', { name: 'Consolas' })).getAllByRole('link').map(l => l.textContent)).toEqual(['Clúster', 'Portal']);
    expect(screen.queryByRole('link', { name: 'Vista clásica' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ayuda' })).not.toBeInTheDocument();
    // the language of the outer console is not kept as the person's own
    expect(localStorage.getItem('rq-console-lang')).toBeNull();
  });

  it('shows the help of the service and closes it', async () => {
    await open('/console/network');
    fireEvent.click(await screen.findByRole('button', { name: 'Help' }));
    const help = within(await screen.findByRole('complementary', { name: 'Help' }));
    expect(help.getByRole('heading', { name: 'Cluster network' })).toBeInTheDocument();
    fireEvent.click(help.getByRole('button', { name: 'Close the help' }));
    expect(screen.queryByRole('complementary', { name: 'Help' })).not.toBeInTheDocument();
  });

  it.each([['platform', 'Platform'], ['cluster', 'Cluster'], ['portal', 'Portal']])('has a home for %s that draws when nothing answers', async (id, name) => {
    await open(`/console/home/${id}`);
    expect(await screen.findByRole('heading', { level: 1, name })).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(await screen.findByText(/The changes cannot be read now/)).toBeInTheDocument();
    expect(await screen.findByText(/Part of this cannot be read now/)).toBeInTheDocument();
    expect(screen.getAllByRole('navigation').map(n => n.getAttribute('aria-label'))).toEqual(['Consoles', 'Favourites']);
  });

  it('offers on the home of the platform what one creates by programme', async () => {
    await open('/console/home/platform');
    const make = within(await screen.findByRole('region', { name: 'Create' }));
    expect(make.getAllByRole('link').map(l => l.getAttribute('href'))).toEqual(['segregations', 'servers', 'clusters', 'components'].map(x => `/console/infrastructure/marketplace?tab=${x}`));
  });

  it.each(['', '/channels', '/activity', '/archive/1-4171'])('opens the pages of a mailbox (%s)', async tab => {
    await open(`/console/infrastructure/mailboxes/nato/landing${tab}`);
    expect(await screen.findByText('It is not known which programmes use this mailbox')).toBeInTheDocument();
  });

  // the panel is the only menu: a page that is not in it looks lost
  it.each([
    ['platform', 'Platform', 'infrastructure/overview infrastructure/marketplace infrastructure/platform infrastructure/servers infrastructure/programmes clusters infrastructure/interconnection infrastructure/changes infrastructure infrastructure/vms infrastructure/networks infrastructure/security-groups infrastructure/templates infrastructure/storage'],
    ['cluster', 'Cluster', 'cluster applications network cluster/scale storage images cis-cluster cluster/changes your-clusters'],
    ['portal', 'Portal', 'costs prices business-map data-continuity continuity-navigator frameworks heatmap development/python-framework-app development/spring-framework-app new-framework changes monitoring resolution-groups manage access-administration access-requests control-evidence roles-permissions'],
  ])('has every page of %s in the panel of services', async (id, name, paths) => {
    await open(`/console/home/${id}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Services' }));
    const panel = within(screen.getByRole('dialog', { name: `Services of ${name}` }));
    const links = panel.getAllByRole('link').map(l => l.getAttribute('href'));
    expect(paths.split(' ').filter(p => !links.includes(`/console/${p}`))).toEqual([]);
  });
});
