import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MESSAGES } from '../i18n';
import { PORTAL } from '../messages/portal';
import { serversView } from '../serversFixture';
import { type ConsolePull, type InfraView, lifecycle, type PortalInfo, type PortalsAnswer, pullKind } from '../zone';
import { MarketplacePage } from './MarketplacePage';

// a whole Marketplace page per test: the runner of the CI needs more than the 5 s of jest
jest.setTimeout(30_000);

const IDS = ['cluster', 'core', 'openbao', 'core-secrets', 'github-token', 'ghcr-token'];
const BASE = ['nodes-oneke', 'pki-oneke', 'iam-oneke', 'segments-oneke', 'headlamp-oneke'];
const checks = (missing: Record<string, string> = {}) => IDS.map(id => ({ id, ok: !(id in missing), detail: missing[id] ?? '' }));
const portal = (more: Partial<PortalInfo> = {}): PortalInfo => ({
  state: 'none', prerequisites: checks(), apps: [], url: 'https://backstage.platform.nato.cistest.iaas.refresquito.io', phase: '', started: '', finished: '', detail: '', log: '', backupServer: true, ...more,
});
/** The host with the portal of nato/cistest as given, and the one of nato/a400m, which has no cluster. */
const viewWith = (cistest?: PortalInfo): InfraView => ({
  ...serversView,
  zones: serversView.zones.map(z => ({
    ...z,
    programs: z.programs.map(p => {
      if (p.name === 'cistest') return { ...p, portal: cistest };
      return p.name === 'a400m' ? { ...p, portal: portal() } : p;
    }),
  })),
});
const optional = (name: string, needs: string[] = []) => ({ name, mode: 'optional' as const, needs });
const answer = (more: Partial<PortalsAnswer> = {}): PortalsAnswer => ({
  services: [...BASE.map(name => ({ name, mode: 'base' as const, needs: [] })), ...['seaweedfs-oneke', 'protection-oneke', 'superset-oneke', 'wazuh-oneke', 'misp-oneke'].map(n => optional(n)), optional('dfir-iris-oneke', ['misp-oneke'])],
  files: {}, pulls: [], ...more,
});

let zoneAnswer: InfraView;
let portals: PortalsAnswer | undefined;
let allowed: boolean;
let refuse: string | undefined;
let infraError: string | undefined;
const posts: Array<{ url: string; body: unknown }> = [];
const asked: string[] = [];
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST') {
    posts.push({ url: u, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return refuse ? json({ error: refuse }, 400) : json({ ok: true, pull: { number: 9, url: 'https://github.com/x/pull/9' } });
  }
  asked.push(u);
  if (u.endsWith('/zone/vms')) return json({ policy: { images: {}, sizes: {}, limits: {} }, vms: [], allowed: true });
  if (u.endsWith('/infra/portal')) return portals ? json(portals) : json({ error: 'GitHub answered 502' }, 502);
  if (u.endsWith('/infra') && infraError) return json({ error: infraError }, 502);
  if (u.endsWith('/infra')) return json({ allowed, admins: ['nato/sirtap'], repo: 'javivillar/opennebula', clusters: [], servers: [], pulls: [], merged: [] });
  if (u.endsWith('/zone')) return json(zoneAnswer);
  if (u.includes('/pulls?repo=portal')) {
    return json({ pulls: [{ number: 31, title: 'console: install the portal of nato/other', url: 'https://github.com/x/pull/31', branch: 'console/portal-nato-other-mc4a1b', created: '2026-12-24T08:00:00Z', by: 'javi', state: 'ready', cancel: true }] });
  }
  return json({ pulls: [] });
};
const open = async (route = '/?tab=portal') => {
  await renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: { enabled: true, cluster: { id: 'nato-sirtap', kind: 'program', zone: 'nato', program: 'sirtap' } } })],
        [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }],
        [fetchApiRef, { fetch: fetchFake }],
      ]}
    >
      <MarketplacePage />
    </TestApiProvider>,
    { routeEntries: [route] },
  );
};
/** The same host with another programme with a cluster, first in the list. */
const withEarlier = (view: InfraView, more: PortalInfo): InfraView => ({
  ...view,
  zones: view.zones.map(z => ({ ...z, programs: [{ ...z.programs.find(p => p.name === 'cistest')!, name: 'alpha', id: 'nato-alpha', portal: more }, ...z.programs] })),
});
/** What the page asks again every minute or two: refresh() does it now. */
const captureRefresh = () => {
  const real = window.setInterval.bind(window);
  const timers: Array<() => void> = [];
  const spy = jest.spyOn(window, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
    if ((ms ?? 0) >= 60_000) timers.push(fn);
    return real(fn, ms);
  }) as typeof window.setInterval);
  return { refresh: () => act(async () => timers.forEach(fn => fn())), restore: () => spy.mockRestore() };
};
const service = (name: string) => screen.getByRole('checkbox', { name });
const install = () => screen.getByRole('button', { name: 'Install portal' });
const check = (id: string) => within(screen.getByTestId(`portal-check-${id}`));
const ready = () => screen.findByRole('checkbox', { name: 'superset' });

beforeEach(() => {
  localStorage.clear();
  zoneAnswer = viewWith(portal());
  portals = answer();
  allowed = true;
  refuse = undefined;
  infraError = undefined;
  posts.length = 0;
  asked.length = 0;
});

describe('Marketplace › Portal', () => {
  it('is the last tab and lists only programmes with a cluster, never an admin one', async () => {
    await open();
    await ready();
    expect(screen.getAllByRole('tab').map(x => x.textContent)).toEqual(['1 · Segregations', '2 · Cluster servers', '3 · Kubernetes clusters', '4 · Interconnection components', '5 · Portal']);
    fireEvent.mouseDown(screen.getByLabelText('Cluster of'));
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([expect.stringContaining('nato/cistest')]);
  });

  it('installs: the base is checked and fixed, and the chosen services go in the request', async () => {
    await open();
    await ready();
    for (const name of ['nodes', 'pki', 'iam', 'segments', 'headlamp']) {
      expect(service(name)).toBeChecked();
      expect(service(name)).toBeDisabled();
    }
    expect(service('superset')).not.toBeChecked();
    expect(install()).toBeEnabled();
    fireEvent.click(service('superset'));
    fireEvent.click(install());
    await waitFor(() => expect(posts).toEqual([{ url: 'http://b/api/cluster/infra/portal', body: { zone: 'nato', program: 'cistest', apps: 'superset-oneke' } }]));
    expect(await screen.findByText(/Pull request #9 opened/)).toBeInTheDocument();
    expect(service('superset')).not.toBeChecked();
  });

  it('shows the reason when the backend refuses, and keeps what was chosen', async () => {
    refuse = 'There is already a pull request for the portal of nato/cistest.';
    await open();
    await ready();
    fireEvent.click(service('superset'));
    fireEvent.click(install());
    expect(await screen.findByText(refuse)).toBeInTheDocument();
    expect(service('superset')).toBeChecked();
  });

  it('marks what a service needs, fixed while it is needed, and says so', async () => {
    await open();
    await ready();
    fireEvent.click(service('dfir-iris'));
    expect(service('misp')).toBeChecked();
    expect(service('misp')).toBeDisabled();
    expect(screen.getByTestId('portal-service-misp-oneke')).toHaveTextContent('Marked because it is needed by: dfir-iris');
    fireEvent.click(service('dfir-iris'));
    expect(service('misp')).not.toBeChecked();
    expect(service('misp')).toBeEnabled();
  });

  it('is closed while something is missing, with each prerequisite, its mark and the command to copy', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    zoneAnswer = viewWith(portal({ state: 'waiting', detail: 'openbao: sealed', prerequisites: checks({ openbao: 'sealed', 'core-secrets': 'missing: run it', 'github-token': 'missing', 'ghcr-token': 'missing' }) }));
    await open();
    await ready();
    expect(check('cluster').getByText('Ready')).toBeInTheDocument();
    expect(check('openbao').getByText('Missing')).toBeInTheDocument();
    for (const c of ['ssh refresquito@CORE_ADDRESS', 'bao operator init -key-shares=5 -key-threshold=3', 'bao operator unseal', 'bao status']) expect(check('openbao').getByText(c)).toBeInTheDocument();
    const command = 'sudo ./configuration.py core-secrets nato cistest --out-dir /etc/one-red/portal/nato-cistest';
    expect(check('core-secrets').getByText(command)).toBeInTheDocument();
    fireEvent.click(check('core-secrets').getByRole('button', { name: `Copy: ${command}` }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(command));
    expect(await check('core-secrets').findByText('Copied')).toBeInTheDocument();
    // a token: where its file goes and what it may do; the page asks for none
    expect(check('github-token').getByText('/etc/one-red/portal/nato-cistest/github-token')).toBeInTheDocument();
    expect(check('github-token').getByText(/Contents: Read-only/)).toHaveTextContent(/600/);
    expect(check('ghcr-token').getByText('/etc/one-red/portal/nato-cistest/ghcr-token')).toBeInTheDocument();
    expect(check('ghcr-token').getByText(/read:packages/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /token/i })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('portal-state')).getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByTestId('portal-state')).toHaveTextContent('openbao: sealed');
    expect(install()).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('Still missing: OpenBao unsealed, Credential of the secret store, GitHub token, Image token');
  });

  it('fills the address of the core server when the host knows it', async () => {
    const view = viewWith(portal({ prerequisites: checks({ openbao: 'sealed' }) }));
    const cistest = view.zones[0].programs.find(p => p.name === 'cistest')!;
    cistest.servers = { core: { name: 'vm-nato-cistest-core-0', kind: 'core', state: 'RUNNING', disks: [], addresses: { common: '10.102.52.5' }, aliases: [], checks: [] } };
    zoneAnswer = view;
    await open();
    await ready();
    expect(check('openbao').getByText('ssh refresquito@10.102.52.5')).toBeInTheDocument();
  });

  it('is closed until the host has checked what is needed', async () => {
    zoneAnswer = viewWith(portal({ prerequisites: [] }));
    await open();
    await ready();
    expect(install()).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('The host has not checked what it needs yet');
  });

  it('is closed while a pull request of exactly that cluster is open', async () => {
    const pull = (branch: string, number: number): ConsolePull => ({ number, title: 't', url: 'u', branch, created: '2026-12-24T08:00:00Z' });
    portals = answer({ pulls: [pull('console/portal-nato-cistest-two-mc4a1b', 40), pull('console/portal-nato-cistest-mc4a1b', 41)] });
    await open();
    await ready();
    expect(install()).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('#41');
  });

  it('installed: links the portal, fixes its services and adds others', async () => {
    zoneAnswer = viewWith(portal({ state: 'installed', apps: [...BASE, 'superset-oneke'], finished: '2026-12-24T12:40:00+00:00' }));
    portals = answer({ files: { 'nato-cistest': [...BASE, 'superset-oneke', 'seaweedfs-oneke'] } });
    await open();
    await ready();
    expect(within(screen.getByTestId('portal-state')).getByRole('link', { name: /backstage\.platform\.nato\.cistest/ })).toHaveAttribute('href', 'https://backstage.platform.nato.cistest.iaas.refresquito.io');
    expect(service('superset')).toBeChecked();
    expect(service('superset')).toBeDisabled();
    expect(screen.getByTestId('portal-service-superset-oneke')).toHaveTextContent('Installed');
    // in the list of git, and the host has not installed it yet
    expect(service('seaweedfs')).toBeDisabled();
    expect(screen.getByTestId('portal-service-seaweedfs-oneke')).toHaveTextContent('Asked for');
    expect(screen.queryByRole('button', { name: 'Install portal' })).not.toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add services' });
    expect(add).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('Choose at least one service');
    fireEvent.click(service('misp'));
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(posts[0].body).toEqual({ zone: 'nato', program: 'cistest', apps: 'misp-oneke' }));
  });

  it('restores the list when the file has lost a service the portal has', async () => {
    zoneAnswer = viewWith(portal({ state: 'installed', apps: [...BASE, 'superset-oneke'] }));
    portals = answer({ files: { 'nato-cistest': BASE } });
    await open();
    await ready();
    expect(screen.getByTestId('portal-lost')).toHaveTextContent('The list in git lacks services this portal has: superset.');
    const restore = screen.getByRole('button', { name: 'Restore the list' });
    expect(restore).toBeEnabled();
    expect(screen.queryByTestId('portal-block')).not.toBeInTheDocument();
    fireEvent.click(restore);
    await waitFor(() => expect(posts[0].body).toEqual({ zone: 'nato', program: 'cistest', apps: '' }));
    expect(await screen.findByText('Pull request #9 opened: once merged, the list of nato/cistest has again every service of its portal.')).toBeInTheDocument();
  });

  it('restores the list when there is no file at all; with a new service it is an addition', async () => {
    zoneAnswer = viewWith(portal({ state: 'installed', apps: BASE }));
    await open();
    await ready();
    expect(screen.getByTestId('portal-lost')).toHaveTextContent('nodes, pki, iam, segments, headlamp');
    expect(screen.getByRole('button', { name: 'Restore the list' })).toBeEnabled();
    fireEvent.click(service('superset'));
    expect(screen.getByRole('button', { name: 'Add services' })).toBeEnabled();
    expect(screen.getByTestId('portal-lost')).toBeInTheDocument();
  });

  it('has nothing to restore when the file has everything', async () => {
    zoneAnswer = viewWith(portal({ state: 'installed', apps: BASE }));
    portals = answer({ files: { 'nato-cistest': [...BASE, 'superset-oneke'] } });
    await open();
    await ready();
    expect(screen.queryByTestId('portal-lost')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add services' })).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('Choose at least one service');
  });

  it('is closed when one of the five base services is not offered', async () => {
    portals = answer({ services: answer().services.filter(s => s.name !== 'iam-oneke') });
    await open();
    await ready();
    expect(install()).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('does not offer the whole base of a portal (missing: iam)');
  });

  it('changing the cluster forgets what was chosen for the other one', async () => {
    zoneAnswer = withEarlier(viewWith(portal()), portal());
    await open('/?tab=portal&zone=nato&programme=cistest');
    await ready();
    fireEvent.click(service('superset'));
    fireEvent.mouseDown(screen.getByLabelText('Cluster of'));
    fireEvent.click(screen.getByRole('option', { name: /nato\/alpha/ }));
    expect(screen.getByRole('heading', { name: 'Portal of nato/alpha' })).toBeInTheDocument();
    expect(service('superset')).not.toBeChecked();
    fireEvent.click(service('misp'));
    fireEvent.click(install());
    await waitFor(() => expect(posts[0].body).toEqual({ zone: 'nato', program: 'alpha', apps: 'misp-oneke' }));
  });

  it('a refresh with an earlier programme does not change the one on the page', async () => {
    const timers = captureRefresh();
    try {
      await open();
      await ready();
      fireEvent.click(service('superset'));
      zoneAnswer = withEarlier(viewWith(portal()), portal());
      await timers.refresh();
      fireEvent.mouseDown(screen.getByLabelText('Cluster of'));
      await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));   // the refresh has arrived
      // hidden: the open menu hides the rest of the page from the roles
      expect(screen.getByRole('heading', { name: 'Portal of nato/cistest', hidden: true })).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'superset', hidden: true })).toBeChecked();
    } finally {
      timers.restore();
    }
  });

  it('a chosen service that is no longer offered leaves the selection, and does not come back marked', async () => {
    const timers = captureRefresh();
    try {
      await open();
      await ready();
      fireEvent.click(service('superset'));
      fireEvent.click(service('dfir-iris'));
      portals = answer({ services: answer().services.filter(s => s.name !== 'dfir-iris-oneke') });
      await timers.refresh();
      await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'dfir-iris' })).not.toBeInTheDocument());
      expect(service('misp')).not.toBeChecked();
      portals = answer();
      await timers.refresh();
      expect(await screen.findByRole('checkbox', { name: 'dfir-iris' })).not.toBeChecked();
      fireEvent.click(install());
      await waitFor(() => expect(posts[0].body).toMatchObject({ apps: 'superset-oneke' }));
    } finally {
      timers.restore();
    }
  });

  it.each([
    ['there is no clipboard', undefined],
    ['the browser refuses', { writeText: jest.fn().mockRejectedValue(new Error('denied')) }],
  ])('says that it could not copy when %s', async (_, clipboard) => {
    Object.assign(navigator, { clipboard });
    zoneAnswer = viewWith(portal({ prerequisites: checks({ 'core-secrets': 'missing' }) }));
    await open();
    await ready();
    fireEvent.click(check('core-secrets').getByRole('button', { name: /^Copy:/ }));
    expect(await check('core-secrets').findByText('It could not be copied: select the text and copy it by hand.')).toBeInTheDocument();
    expect(check('core-secrets').queryByText('Copied')).not.toBeInTheDocument();
  });

  it('GET /infra fails: the reason, and no cluster is offered', async () => {
    infraError = 'the groups cannot be read';
    await open();
    expect(await screen.findByText('the groups cannot be read')).toBeInTheDocument();
    expect(screen.queryByLabelText('Cluster of')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('installed with a detail: a warning', async () => {
    zoneAnswer = viewWith(portal({ state: 'installed', apps: BASE, detail: 'services are never removed' }));
    portals = answer({ files: { 'nato-cistest': BASE } });
    await open();
    await ready();
    expect(within(screen.getByTestId('portal-state')).getByRole('alert')).toHaveTextContent('services are never removed');
  });

  it('installing: the phase, and the button closed', async () => {
    zoneAnswer = viewWith(portal({ state: 'installing', phase: '3/6 · cnoe-oneke', started: '2026-12-24T12:00:00+00:00' }));
    portals = answer({ files: { 'nato-cistest': BASE } });
    await open();
    await ready();
    expect(screen.getByTestId('portal-state')).toHaveTextContent('Installing');
    expect(screen.getByText('3/6 · cnoe-oneke')).toBeInTheDocument();
    fireEvent.click(service('superset'));
    expect(screen.getByRole('button', { name: 'Add services' })).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('wait until it ends');
  });

  it('failed: the reason, the log on the host and what can be done', async () => {
    zoneAnswer = viewWith(portal({ state: 'failed', apps: BASE, detail: 'the portal does not answer', log: '/var/log/one-red/portal-nato-cistest.log' }));
    portals = answer({ files: { 'nato-cistest': BASE } });
    await open();
    await ready();
    const state = within(screen.getByTestId('portal-state'));
    expect(state.getByText('Failed')).toBeInTheDocument();
    expect(state.getByText(/the portal does not answer/)).toBeInTheDocument();
    expect(state.getByText('/var/log/one-red/portal-nato-cistest.log')).toBeInTheDocument();
    expect(state.getByText(/tries again by itself after an hour/)).toBeInTheDocument();
    expect(state.getByText('sudo ./configuration.py portal-install nato cistest')).toBeInTheDocument();
    // it had a portal before: that one is still there
    expect(state.getByText(/The portal it already had is still there/)).toBeInTheDocument();
  });

  it('protection needs a place for its copies: a backup server or seaweedfs', async () => {
    zoneAnswer = viewWith(portal({ backupServer: false }));
    await open();
    await ready();
    expect(screen.getByTestId('portal-service-protection-oneke')).toHaveTextContent('needs a backup server in the programme, or seaweedfs');
    expect(screen.getByTestId('portal-service-protection-oneke')).toHaveTextContent('created after this service was installed is not used by itself');
    fireEvent.click(service('protection'));
    expect(install()).toBeDisabled();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('protection has nowhere to keep its copies');
    fireEvent.click(service('seaweedfs'));
    expect(install()).toBeEnabled();
  });

  it('says what to know before asking: no backup server, Wazuh, and a portal that only reads GitHub', async () => {
    zoneAnswer = viewWith(portal({ backupServer: false }));
    await open();
    await ready();
    const notes = screen.getByTestId('portal-notes');
    expect(notes).toHaveTextContent('nato/cistest has no backup server');
    expect(notes).toHaveTextContent('It cannot create applications, open pull requests or change the platform repository');
    const wazuh = screen.getByTestId('portal-service-wazuh-oneke');
    expect(wazuh).toHaveTextContent('without its GitHub collector');
    expect(wazuh).toHaveTextContent('may restart Kubernetes on its control plane nodes, one by one');
  });

  it('does not mention a missing backup server when there is one', async () => {
    await open();
    await ready();
    expect(screen.getByTestId('portal-notes')).not.toHaveTextContent('has no backup server');
  });

  it('a host that does not have this function: a notice, and no form', async () => {
    zoneAnswer = serversView;
    await open();
    expect(await screen.findByText('The host does not install portals yet')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install portal' })).not.toBeInTheDocument();
  });

  it('no cluster to install on: says so and sends to the tab of the clusters', async () => {
    const view = viewWith(portal());
    zoneAnswer = { ...view, zones: view.zones.map(z => ({ ...z, programs: z.programs.filter(p => p.name !== 'cistest') })) };
    await open();
    expect(await screen.findByText('There is no cluster to install a portal on')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create a cluster' }));
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('3 · Kubernetes clusters');
    // the shared card of requests, only on the other tabs, has read GitHub
    expect(await screen.findByText('No request in the last 7 days.')).toBeInTheDocument();
    await waitFor(() => expect(asked.some(u => u.includes('repo=vms'))).toBe(true));
  });

  it('the list in git cannot be read: no request goes out', async () => {
    portals = answer({ files: { 'nato-cistest': [] } });
    await open();
    await ready();
    expect(screen.getByTestId('portal-block')).toHaveTextContent('bootstrap/app-of-apps/clusters/nato-cistest.yaml');
    expect(install()).toBeDisabled();
  });

  it('GitHub does not answer: the state stays, the reason is said and there is no form', async () => {
    portals = undefined;
    await open();
    expect(await screen.findByText('GitHub answered 502')).toBeInTheDocument();
    expect(screen.getByTestId('portal-state')).toHaveTextContent('Not installed');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('who is not allowed sees the state and not the buttons', async () => {
    allowed = false;
    await open();
    await ready();
    expect(screen.getByTestId('portal-state')).toHaveTextContent('Not installed');
    expect(screen.getByText('Only backstage-admin can install portals for now.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install portal' })).not.toBeInTheDocument();
    expect(service('superset')).toBeDisabled();
  });

  it('lists the requests of portals, with Refresh and Cancel in their repository', async () => {
    await open();
    const row = (await screen.findByText('console: install the portal of nato/other')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(posts.map(p => p.url)).toEqual(['http://b/api/cluster/pulls/31/cancel?repo=portal']));
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(asked.some(u => u.includes('repo=portal&fresh=1'))).toBe(true));
  });
});

describe('a pull request of a portal', () => {
  it('is not read as the creation of the cluster itself', () => {
    const p: ConsolePull = { number: 1, title: 't', url: 'u', created: '2026-12-24T08:00:00Z', branch: 'console/portal-nato-cistest-mc4a1b', body: '```json\n{"zone":"nato","program":"cistest","apps":["nodes-oneke"]}\n```' };
    expect(pullKind(p)).toBe('Cluster portal');
    expect(lifecycle(p).label).toBe('Waiting for review');
    // the cluster of that programme is as asked: it says nothing of its portal
    const done = { finished: '2026-12-24T09:06:00Z', clusters: [{ zone: 'nato', program: 'cistest', action: 'cluster-create', state: 'ok', last: { action: 'cluster-create', state: 'done', at: '2026-12-24T09:05:00Z' } }] };
    expect(lifecycle({ ...p, merged: '2026-12-24T09:00:00Z' }, done)).toMatchObject({ label: 'Merged', tone: 'info' });
    expect(lifecycle({ ...p, merged: '2026-12-24T09:00:00Z' }, done).detail).toMatch(/Marketplace › Portal/);
  });
});

describe('the texts', () => {
  it('are all in English and Spanish, with the same variables', () => {
    const vars = (s = '') => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const [key, m] of Object.entries(PORTAL)) {
      expect({ key, en: !!m.en, es: !!m.es }).toEqual({ key, en: true, es: true });
      expect({ key, vars: vars(m.es) }).toEqual({ key, vars: vars(m.en) });
      // no other file of texts has the same key
      expect(MESSAGES[key]).toBe(m);
    }
  });
});
