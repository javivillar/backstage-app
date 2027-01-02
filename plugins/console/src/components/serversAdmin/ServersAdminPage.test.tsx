import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import { serversView } from '../../serversFixture';
import type { ClusterServer, ConsolePull, InfraView, ServerFile } from '../../zone';
import { ServersAdminPage } from './ServersAdminPage';

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM9CNakbsu7fOC246ebGC6QNN3/aBzbJ7pIFuvrhk9/H ana@test';
let zone: InfraView | undefined;
let infra: Record<string, unknown> | undefined;
let requests: unknown[] = [];
let cancelled: string[] = [];
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST') {
    if (u.includes('/cancel')) {
      cancelled.push(u);
      requests = [];
      infra = { ...infra, pulls: [] };
      return new Response('{"ok":true}');
    }
    requests = [{ number: 12, title: 'console: change the jump server of nato/sirtap', url: 'https://github.com/x/pull/12', branch: 'console/serverset-nato-sirtap-jump-mc4a1b', created: ago(0), by: 'javi', state: 'open', cancel: true }, { number: 13, title: 'another programme', url: 'https://github.com/x/pull/13', branch: 'console/serverset-nato-sirtap-x-jump-mc4a1b', created: ago(0), state: 'open' }];
    infra = { ...infra, pulls: requests };
    return new Response('{"ok":true,"pull":{"number":12,"url":"https://github.com/x/pull/12"}}');
  }
  const no = () => new Response(JSON.stringify({ error: 'no answer' }), { status: 503 });
  if (u.endsWith('/infra')) return infra ? new Response(JSON.stringify(infra)) : no();
  if (u.endsWith('/zone')) return zone ? new Response(JSON.stringify(zone)) : no();
  if (u.includes('/pulls?repo=infra')) return new Response(JSON.stringify({ pulls: requests }));
  return no();
};
const page = (o: { cluster?: Record<string, string>; platform?: boolean; route?: string } = {}) =>
  renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: { enabled: true, cluster: o.cluster ?? { id: 'nato-a400m', kind: 'program', zone: 'nato', program: 'a400m' } } })],
        [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }],
        [fetchApiRef, { fetch: fetchFake }],
      ]}
    >
      <ServersAdminPage platform={o.platform} />
    </TestApiProvider>,
    { routeEntries: [o.route ?? '/'] },
  );
const git = (more: Record<string, unknown> = {}) => ({ allowed: true, writable: true, serversKnown: true, admins: [], repo: 'x/y', clusters: [], servers: [] as ServerFile[], pulls: [] as ConsolePull[], merged: [], ...more });
const card = (kind: string) => screen.findByTestId(`sad-card-${kind}`);
const section = (kind: string) => within(screen.getByTestId(`sad-${kind}`));

beforeEach(() => {
  zone = { ...serversView, generated: ago(2) };
  infra = git();
  requests = [];
  cancelled = [];
});

describe('the servers of a cluster', () => {
  it('says what is missing when nothing is created, with no invented figure', async () => {
    await page();
    for (const kind of ['jump', 'backup', 'core']) {
      const c = await card(kind);
      expect(c).toHaveTextContent('Not created');
      expect(c.textContent).not.toMatch(/\b0\b/);
      expect(c).not.toHaveTextContent('Running');
    }
    expect(screen.getByText('This cluster has no jump server')).toBeInTheDocument();
    expect(screen.getByText('This cluster has no core server')).toBeInTheDocument();
    expect(screen.getByText(/Keycloak, the certificates and the secrets of this cluster are inside it and are not administered from here/)).toBeInTheDocument();
    expect(section('jump').getByRole('link', { name: 'Create it in Platform' })).toHaveAttribute('href', '/console/infrastructure/marketplace?tab=servers&zone=nato&programme=a400m');
  });
  it('offers to create only where it can be done', async () => {
    infra = git({ writable: false });
    await page();
    await card('jump');
    expect(screen.queryByRole('link', { name: 'Create it in Platform' })).toBeNull();
    expect(screen.getAllByText('Ask a platform administrator to create it.')).toHaveLength(3);
  });
  it('does not call running what the host said long ago', async () => {
    zone = { ...serversView, generated: ago(40) };
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    expect(await card('jump')).toHaveTextContent('Unknown');
    expect(screen.getByText(/State unknown/)).toBeInTheDocument();
    expect(screen.getByText(/has published nothing new since/)).toHaveTextContent(new Date(zone.generated!).toLocaleString());
    // the date is in sight, not behind a click
    expect(screen.getByText(/State unknown/).closest('[aria-expanded]')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText('Running')).toBeNull();
    expect(section('jump').getByText('192.168.10.0/24')).toBeInTheDocument();
  });
  it('shows the state of the ones that run and the steps left', async () => {
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    expect(await card('jump')).toHaveTextContent('Running');
    expect(await card('core')).toHaveTextContent('Steps left');
    expect(section('core').getByText('Steps left, on the host')).toBeInTheDocument();
    expect(section('core').getByText('Secret store · sealed')).toBeInTheDocument();
    expect(section('backup').getByText(/It does not say what it has/)).toBeInTheDocument();
    expect(section('backup').queryByRole('button')).toBeNull();
    expect(section('jump').getByText(/Made by hand/)).toBeInTheDocument();
    // it is taken over with the fingerprints of the host, which this one does not publish
    expect(section('jump').getByText(/Update the tooling of the host/)).toBeInTheDocument();
  });
  it('stays up when the host or GitHub do not answer', async () => {
    zone = undefined;
    await page();
    expect(await card('jump')).toHaveTextContent('Unknown');
    expect(screen.queryByText('This cluster has no jump server')).toBeNull();
  });
  it('does not take a silent GitHub for "not created"', async () => {
    infra = undefined;
    await page();
    expect(await card('jump')).toHaveTextContent('Unknown');
    expect(screen.getByText(/GitHub does not answer/)).toBeInTheDocument();
  });
  it('says when the portal does not know its cluster', async () => {
    await page({ cluster: { id: 'x' } });
    expect(await screen.findByText('This portal does not say which cluster it belongs to')).toBeInTheDocument();
  });
  it('says where changes are asked for', async () => {
    infra = git({ writable: false });
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    await card('jump');
    expect(section('jump').getByText('Changes are asked for in the platform portal.')).toBeInTheDocument();
    expect(section('jump').queryByRole('button')).toBeNull();
  });
  it('changes the jump server only with a file, a portal that writes and an administrator', async () => {
    const jump = { zone: 'nato', program: 'sirtap', kind: 'jump', admin_cidrs: ['192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: 'k', fingerprint: 'f' }, { name: 'luis', ssh_key: 'k', fingerprint: 'f' }] };
    infra = git({ servers: [jump] });
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    expect(await screen.findByRole('button', { name: 'Create pull request' })).toBeInTheDocument();
    expect(section('jump').getByText('Cannot be checked: the host is older')).toBeInTheDocument();
  });
  it('shows the pull request it has just created, and opens the form again when it is cancelled', async () => {
    infra = git({ servers: [{ zone: 'nato', program: 'sirtap', kind: 'jump', rev: 's', admin_cidrs: ['192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: KEY, fingerprint: 'f' }] }] });
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a network' }));
    fireEvent.change(screen.getByLabelText('Address or network 2'), { target: { value: '192.168.20.0/24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create pull request' }));
    expect(await screen.findByText(/console: change the jump server of nato\/sirtap/)).toBeInTheDocument();
    expect(screen.queryByText(/another programme/)).toBeNull();
    expect(await screen.findByText('A change is waiting')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /cancel/i })[0]);
    const yes = screen.queryAllByRole('button', { name: /cancel|yes/i });
    if (!cancelled.length && yes.length) fireEvent.click(yes[0]);
    expect(await screen.findByRole('button', { name: 'Create pull request' })).toBeInTheDocument();
    expect(cancelled).toHaveLength(1);
  });
  it('says that OpenNebula does not answer, not that there is no server', async () => {
    zone = { ...zone!, opennebula: false };
    await page();
    expect(await card('jump')).toHaveTextContent('Unknown');
    expect(screen.getByText(/OpenNebula did not answer the host/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create it in Platform' })).toBeNull();
  });
  it('does not offer the change to who cannot ask', async () => {
    infra = git({ allowed: false });
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    await card('jump');
    expect(section('jump').getByText('Only a platform administrator can ask for changes.')).toBeInTheDocument();
    expect(section('jump').queryByRole('button')).toBeNull();
  });
  it('follows a server that is asked, being created or failed', async () => {
    infra = git({ pulls: [{ number: 9, title: '', url: 'https://github.com/x/pull/9', branch: 'console/server-nato-a400m-jump-mc4a1b', created: ago(9) }], servers: [{ zone: 'nato', program: 'a400m', kind: 'backup' }, { zone: 'nato', program: 'a400m', kind: 'core' }] });
    zone = { ...zone!, reconcile: { finished: '', error: null, segregation: null, clusters: [], servers: [{ zone: 'nato', program: 'a400m', kind: 'core', state: 'failed', detail: 'no such image' }] } as unknown as InfraView['reconcile'] };
    await page();
    expect(await card('jump')).toHaveTextContent('Asked for');
    expect(section('jump').getByRole('link', { name: /See pull request #9/ })).toHaveAttribute('href', 'https://github.com/x/pull/9');
    expect(await card('backup')).toHaveTextContent('Being created');
    expect(section('core').getByText('The host says: no such image')).toBeInTheDocument();
  });
  it('shows the last data of one that is off', async () => {
    const p = (z: InfraView['zones'][number]) => z.programs.map(x => (x.name === 'sirtap' ? { ...x, servers: { ...x.servers, jump: { ...(x.servers!.jump as ClusterServer), state: 'POWEROFF' } } } : x));
    zone = { ...zone!, zones: zone!.zones.map(z => ({ ...z, programs: p(z) })) };
    await page({ cluster: { id: 'nato-sirtap', zone: 'nato', program: 'sirtap' } });
    expect(await card('jump')).toHaveTextContent('Switched off');
    expect(section('jump').getByText(/nothing can be changed/)).toBeInTheDocument();
  });
});

describe('from the platform', () => {
  it('chooses the cluster and keeps it in the address', async () => {
    await page({ platform: true, route: '/?zone=nato&programme=sirtap' });
    expect(await card('jump')).toHaveTextContent('Running');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Cluster' }));
    fireEvent.click(await screen.findByRole('option', { name: 'nato/cistest' }));
    expect(await screen.findByText('This cluster has no jump server')).toBeInTheDocument();
  });
  it('asks to choose when nothing is chosen, or what is chosen does not exist', async () => {
    await page({ platform: true, route: '/?zone=nato&programme=nowhere' });
    expect(await screen.findByText('Choose a cluster to see its servers.')).toBeInTheDocument();
  });
});

describe('the CA and OpenBao of the core server', () => {
  const ca = { digest: 'none', result: 'ok', detail: '', at: ago(1), settings: { defaultDays: 30, maxDays: 90, extraNames: [] }, total: 3, ending: 0, certificates: [] };
  const core = (more: object) => ({ name: 'vm-nato-sirtap-core-0', kind: 'core', state: 'RUNNING', disks: [], addresses: {}, aliases: [], checks: [], ...more }) as unknown as ClusterServer;
  const withCore = (more: object) => {
    zone = { ...zone!, zones: zone!.zones.map(z => (z.name === 'nato' ? { ...z, programs: z.programs.map(p => (p.name === 'sirtap' ? { ...p, servers: { ...p.servers, core: core(more) } } : p)) } : z)) };
  };
  const platform = { platform: true, route: '/?zone=nato&programme=sirtap' };
  it('has the two parts, and the form only in the portal that writes', async () => {
    withCore({ ca, openbao: { state: 'sealed', at: ago(1) } });
    infra = git({ serverConfigs: [] });
    await page(platform);
    await card('core');
    expect(within(screen.getByTestId('sad-certificates')).getByRole('button', { name: 'Create pull request' })).toBeDisabled();
    expect(within(screen.getByTestId('sad-openbao')).getByText('Sealed')).toBeInTheDocument();
    expect(within(screen.getByTestId('sad-openbao')).queryByRole('button')).toBeNull();
  });
  it('where it cannot be written, it says where', async () => {
    withCore({ ca });
    infra = git({ serverConfigs: [], writable: false });
    await page(platform);
    await card('core');
    expect(within(screen.getByTestId('sad-certificates')).queryByRole('button')).toBeNull();
    expect(section('core').getByText('Changes are asked for in the platform portal.')).toBeInTheDocument();
  });
  it('no form when the files of git could not be read', async () => {
    withCore({ ca });
    infra = git();
    await page(platform);
    await card('core');
    expect(within(screen.getByTestId('sad-certificates')).queryByRole('button')).toBeNull();
  });
});
