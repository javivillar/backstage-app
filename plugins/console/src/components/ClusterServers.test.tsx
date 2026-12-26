import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { olderView, sensorServer, serverFiles, serversView, withSensor } from '../serversFixture';
import type { ConsolePull, InfraView, ServerFile } from '../zone';
import { memoryShort } from '../servers';
import { ClusterServersPage } from './ClusterServersPage';
import { MarketplacePage } from './MarketplacePage';
import { PlatformOverviewPage } from './PlatformOverviewPage';

/** What the backend answers; a test may change the zone view, the files in git or the open pull requests before rendering. */
let zoneAnswer: InfraView = serversView;
let filesAnswer: ServerFile[] = serverFiles;
let pullsAnswer: ConsolePull[] = [];
let allowed = true;
const posts: Array<{ url: string; body: unknown }> = [];
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST') {
    posts.push({ url: u, body: JSON.parse(String(init.body)) });
    return new Response('{"ok":true,"pull":{"number":9,"url":"https://github.com/x/pull/9"}}');
  }
  if (u.endsWith('/zone/vms')) return new Response(JSON.stringify({ policy: { images: {}, sizes: {}, limits: {} }, vms: [], allowed: true }));
  if (u.endsWith('/infra')) return new Response(JSON.stringify({ allowed, admins: [], repo: 'javivillar/opennebula', clusters: [], servers: filesAnswer, pulls: pullsAnswer, merged: [] }));
  if (u.endsWith('/zone')) return new Response(JSON.stringify(zoneAnswer));
  if (u.includes('/pulls?repo=infra')) {
    return new Response(JSON.stringify({ pulls: [
      { number: 77, title: 'console: new core server of nato/cistest', url: 'https://github.com/x/pull/77', branch: 'console/server-nato-cistest-core-mc4a1b', created: '2026-12-01T08:00:00Z', by: 'javi', state: 'ready', cancel: true },
      { number: 70, title: 'console: new cluster in nato/a400m', url: 'https://github.com/x/pull/70', branch: 'console/cluster-nato-a400m-mc4a1b', created: '2026-12-01T07:00:00Z', by: 'javi', state: 'open' },
    ] }));
  }
  return new Response(JSON.stringify({ error: 'not in this test' }), { status: 503 });
};
const wrap = (children: ReactNode, route?: string) =>
  renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: { enabled: true, cluster: { id: 'nato-sirtap', kind: 'program', zone: 'nato', program: 'sirtap' } } })],
        [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }],
        [fetchApiRef, { fetch: fetchFake }],
      ]}
    >
      {children}
    </TestApiProvider>,
    route ? { routeEntries: [route] } : undefined,
  );
const posted = (path: string) => posts.find(p => p.url.endsWith(path))?.body;
const card = (kind: string) => within(screen.getByTestId(`server-card-${kind}`));
const pull = (branch: string, number: number): ConsolePull => ({ number, title: 'console: new server', url: `https://github.com/x/pull/${number}`, branch, created: '2026-12-01T08:00:00Z', body: '```json\n{"zone":"nato","program":"cistest","kind":"core"}\n```' });
const CISTEST = '/?tab=servers&zone=nato&programme=cistest';
const ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGLVE67JFtqiJDFYNlp7FAqgvon3fdYTDzEhkslIKgRj ana@laptop';

beforeEach(() => {
  zoneAnswer = serversView;
  filesAnswer = serverFiles;
  pullsAnswer = [];
  allowed = true;
  posts.length = 0;
});

describe('Marketplace › Cluster servers', () => {
  it('is the second tab; the others keep their order', async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-core');
    expect(screen.getAllByRole('tab').map(x => x.textContent)).toEqual(['1 · Segregations', '2 · Cluster servers', '3 · Kubernetes clusters', '4 · Interconnection components', '5 · Portal']);
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('2 · Cluster servers');
  });

  it('offers the two servers of a programme, says where the chosen one lands and opens the pull request', async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-core');
    expect(card('core').getByRole('heading', { name: 'Core server' })).toBeInTheDocument();
    expect(card('core').getByText('refresquito-core-ubuntu2404-0.1.0')).toBeInTheDocument();
    expect(card('backup').getByRole('heading', { name: 'Backup server' })).toBeInTheDocument();
    expect(card('backup').getByRole('button', { name: 'Choose' })).toBeInTheDocument();
    // what each one is for, never that the cluster depends on it already
    expect(screen.queryByText(/needs it to start|create first/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New core server in nato/cistest' })).toBeInTheDocument();
    expect(screen.getByLabelText('Image (fixed)')).toHaveValue('refresquito-core-ubuntu2404-0.1.0');
    // the five networks of nato/cistest, with the fixed addresses .5 (core) and .6 (backup)
    expect(screen.getByTestId('land-common-core')).toHaveTextContent('eth0 · 10.102.52.5 · 8443 9443 8200');
    expect(screen.getByTestId('land-common-backup')).toHaveTextContent('eth0 · 10.102.52.6 · outbound only');
    expect(screen.getByTestId('land-backup-core')).toHaveTextContent('eth1 · 10.102.202.5 · sends copies');
    expect(screen.getByTestId('land-backup-backup')).toHaveTextContent('eth1 · 10.102.202.6 · S3 8333');
    expect(screen.getByTestId('land-admin-core')).toHaveTextContent('eth2 · 10.102.152.5 · SSH');
    expect(screen.getByTestId('land-public-core')).toHaveTextContent('');
    expect(screen.getByTestId('land-common-core').querySelector('[data-chip]')).toHaveAttribute('data-chip', 'new');
    expect(screen.getByTestId('land-common-backup').querySelector('[data-chip]')).toHaveAttribute('data-chip', 'planned');
    expect(screen.getByText('10.102.102.0/24')).toBeInTheDocument();
    // what the pull request creates, who reaches it, the steps by hand, the fit
    expect(screen.getAllByText('vm-nato-cistest-core-0').length).toBeGreaterThan(0);
    expect(screen.getByText('keycloak.nato.cistest.iaas.refresquito.io · ca.nato.cistest.iaas.refresquito.io · secrets.nato.cistest.iaas.refresquito.io')).toBeInTheDocument();
    expect(screen.getByText('system + 40 GB data (core-data)')).toBeInTheDocument();
    expect(screen.getByText(/The data disk vm-nato-cistest-core-0-data \(40 GB\) is kept from an earlier server/)).toBeInTheDocument();
    expect(screen.getByText('SSH from the admin network 10.102.152.0/24 only')).toBeInTheDocument();
    // the command of the host, with the zone and the programme chosen
    expect(screen.getByText(/sudo \.\/configuration\.py core-pki nato cistest\./)).toBeInTheDocument();
    expect(screen.getByText(/replace the temporary Keycloak administrator/)).toBeInTheDocument();
    expect(screen.getByText(/initialise OpenBao once \(bao operator init\)/)).toBeInTheDocument();
    expect(screen.getByTestId('server-fit')).toHaveTextContent('Name vm-nato-cistest-core-0 · fits: 6 GiB asked, 30 GB free on the host');
    fireEvent.click(screen.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers')).toEqual({ zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40 }));
    expect(await screen.findByText(/Pull request #9 opened for vm-nato-cistest-core-0/)).toBeInTheDocument();
  });

  it('asks a backup server with its size and where the protected copies go', async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-backup');
    fireEvent.click(card('backup').getByRole('button', { name: 'Choose' }));
    expect(screen.getByRole('heading', { name: 'New backup server in nato/cistest' })).toBeInTheDocument();
    // one place offered by the host: said, not asked
    expect(screen.getByTestId('server-vault')).toHaveTextContent('go to a folder of the data disk');
    expect(screen.queryByLabelText(/Protected copies/)).not.toBeInTheDocument();
    expect(screen.getByText('Hand each client key to the secret store.')).toBeInTheDocument();
    expect(screen.getByText('S3 8333 from the backup network 10.102.202.0/24 only')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Data disk (persistent)'));
    fireEvent.click(screen.getByRole('option', { name: '200 GB' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers')).toEqual({ zone: 'nato', program: 'cistest', kind: 'backup', cpu: 2, memory_mb: 2048, data_gb: 200, vault: 'folder' }));
  });

  it('lets the place of the protected copies be chosen when the host offers two', async () => {
    zoneAnswer = { ...serversView, servers: { policy: { ...serversView.servers!.policy, backup: { ...serversView.servers!.policy.backup!, vault: ['disk', 'folder'] } } } };
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-backup');
    fireEvent.click(card('backup').getByRole('button', { name: 'Choose' }));
    expect(screen.getByLabelText(/Protected copies/)).toHaveTextContent('Second disk on another datastore (recommended)');
    expect(screen.getByText('system + 100 GB data (backup-data) + protected disk of 100 GB')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers')).toMatchObject({ kind: 'backup', vault: 'disk' }));
  });

  it('disables a card with its reason: the programme has that server', async () => {
    await wrap(<MarketplacePage />, '/?tab=servers');
    await screen.findByTestId('server-card-core');
    // nato/sirtap is the first programme: it has the three
    expect(card('core').getByText('nato/sirtap already has one: vm-nato-sirtap-core-0')).toBeInTheDocument();
    expect(card('backup').getByText('nato/sirtap already has one: vm-nato-sirtap-backup-0')).toBeInTheDocument();
    expect(card('jump').getByText('nato/sirtap already has one: vm-nato-sirtap-jump-0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose/ })).not.toBeInTheDocument();
    expect(screen.getByText('No server can be asked for nato/sirtap now: each card says why.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open the pull request' })).not.toBeInTheDocument();
    // another programme is picked from the list; one whose networks are not created cannot be
    fireEvent.mouseDown(screen.getByLabelText('Create for the cluster of'));
    expect(screen.getByRole('option', { name: /nato\/half/ })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('option', { name: /nato\/cistest/ }));
    expect(await screen.findByRole('heading', { name: 'New core server in nato/cistest' })).toBeInTheDocument();
  });

  it('disables a card with its reason: asked in git, or by an open pull request', async () => {
    filesAnswer = [...serverFiles, { zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40 }];
    pullsAnswer = [pull('console/server-nato-cistest-backup-mc4a1b', 77)];
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-core');
    expect(await card('core').findByText('Already asked for nato/cistest: its file is in git and the host creates it within minutes')).toBeInTheDocument();
    expect(card('backup').getByText('Already asked: pull request #77 is open')).toBeInTheDocument();
    // the shared Requests table of the Marketplace lists it
    expect(await screen.findByText('New cluster server')).toBeInTheDocument();
  });

  it('disables a card with its reason: its image is not registered', async () => {
    zoneAnswer = { ...serversView, servers: { policy: { ...serversView.servers!.policy, backup: { ...serversView.servers!.policy.backup!, registered: false } } } };
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-backup');
    expect(card('backup').getByText('Its image refresquito-backup-ubuntu2404-0.1.0 is not registered in OpenNebula yet')).toBeInTheDocument();
    expect(card('core').getByRole('button', { name: 'Chosen: fill the form below' })).toBeInTheDocument();
  });

  it('disables both cards with the host command when the programme has no VM certificate authority', async () => {
    await wrap(<MarketplacePage />, '/?tab=servers&zone=nato&programme=a400m');
    await screen.findByTestId('server-card-core');
    const why = 'nato/a400m has no VM certificate authority on the host yet. Run there: sudo ./configuration.py vm-pki nato a400m';
    expect(card('core').getByText(why)).toBeInTheDocument();
    expect(card('backup').getByText(why)).toBeInTheDocument();
  });

  it('asks a jump server with its administrator networks and operators, checking them as they are typed', async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-jump');
    expect(card('jump').getByRole('heading', { name: 'Jump server' })).toBeInTheDocument();
    fireEvent.click(card('jump').getByRole('button', { name: 'Choose' }));
    expect(screen.getByRole('heading', { name: 'New jump server in nato/cistest' })).toBeInTheDocument();
    // two interfaces at .7: public (where the operators arrive) and admin; nothing on common or backup
    expect(screen.getByTestId('land-public-jump')).toHaveTextContent('eth0 · 10.102.2.7 · SSH 22 in');
    expect(screen.getByTestId('land-admin-jump')).toHaveTextContent('eth1 · 10.102.152.7 · SSH to the nodes');
    expect(screen.getByTestId('land-common-jump')).toHaveTextContent('');
    expect(screen.getByTestId('land-backup-jump')).toHaveTextContent('');
    expect(screen.getByText('system + 10 GB data (jump-data)')).toBeInTheDocument();
    expect(screen.getByText('Operators log in with ssh <name>@10.102.2.7 from an administrator network.')).toBeInTheDocument();
    // empty lists: nothing to send yet
    const open = screen.getByRole('button', { name: 'Open the pull request' });
    expect(open).toBeDisabled();
    expect(screen.getByTestId('jump-lists')).toHaveTextContent('At least one administrator network');
    fireEvent.change(screen.getByLabelText('Address or network 1'), { target: { value: '10.0.0.0/8' } });
    expect(screen.getByText("10.0.0.0/8 is wider than a /24: name the administrators' addresses, not a whole network")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Address or network 1'), { target: { value: '192.168.10.0/24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a network' }));
    fireEvent.change(screen.getByLabelText('Address or network 2'), { target: { value: '203.0.113.7' } });
    fireEvent.change(screen.getByLabelText('User name 1'), { target: { value: 'root' } });
    expect(screen.getByText('root is a reserved name')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('User name 1'), { target: { value: 'ana' } });
    fireEvent.change(screen.getByLabelText('Public key 1'), { target: { value: 'ssh-dss AAAA' } });
    expect(screen.getByText(/One line that starts with its type/)).toBeInTheDocument();
    expect(open).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Public key 1'), { target: { value: ED25519 } });
    // a blank row is left out
    fireEvent.click(screen.getByRole('button', { name: 'Add an operator' }));
    expect(open).toBeEnabled();
    fireEvent.click(open);
    await waitFor(() =>
      expect(posted('/infra/servers')).toEqual({ zone: 'nato', program: 'cistest', kind: 'jump', cpu: 2, memory_mb: 2048, data_gb: 10, admin_cidrs: '["192.168.10.0/24","203.0.113.7"]', operators: JSON.stringify([{ name: 'ana', ssh_key: ED25519 }]) }),
    );
  });

  it('says so, without crashing, when the host is older than the cluster servers', async () => {
    zoneAnswer = olderView;
    filesAnswer = [];
    await wrap(<MarketplacePage />, '/?tab=servers');
    expect(await screen.findByText('The host does not publish cluster servers yet')).toBeInTheDocument();
    expect(screen.queryByTestId('server-card-core')).not.toBeInTheDocument();
  });
});

describe('Platform › Cluster servers', () => {
  it('lists the servers of each programme and raises attention only for a check that fails', async () => {
    await wrap(<ClusterServersPage />);
    const core = within(await screen.findByTestId('server-nato/sirtap-core'));
    expect(screen.getAllByRole('link', { name: 'Create in the Marketplace' })[0]).toHaveAttribute('href', '/console/infrastructure/marketplace?tab=servers');
    expect(core.getByText('vm-nato-sirtap-core-0')).toBeInTheDocument();
    expect(core.getByText('Running')).toBeInTheDocument();
    expect(core.getByText('1 step(s) open')).toBeInTheDocument();
    expect(core.getByText('2 vCPU · 6 GiB · 40 GB data')).toBeInTheDocument();
    expect(core.getByText('10.102.51.5')).toBeInTheDocument();
    expect(core.getByText('10.102.201.5')).toBeInTheDocument();
    expect(core.getByText('10.102.151.5')).toBeInTheDocument();
    expect(core.getByText('vm-nato-sirtap-core-0-data (40 GB)')).toBeInTheDocument();
    expect(core.getByText(/keycloak\.nato\.sirtap\.iaas\.refresquito\.io/)).toBeInTheDocument();
    // the three checks: one answers, one is not known (neutral), one fails
    expect(screen.getByTestId('check-nato/sirtap-core-ca')).toHaveTextContent('Certificate authorityAnswersintermediate installed');
    expect(screen.getByTestId('check-nato/sirtap-core-keycloak')).toHaveTextContent('IdentityNot known');
    expect(screen.getByTestId('check-nato/sirtap-core-openbao')).toHaveTextContent('Secret storeNot readysealed');
    expect(screen.getByTestId('step-nato/sirtap-core-ca')).toHaveTextContent('Done');
    expect(screen.getByTestId('step-nato/sirtap-core-ca')).toHaveTextContent('core-pki nato sirtap');
    expect(screen.getByTestId('step-nato/sirtap-core-openbao')).toHaveTextContent(/It is sealed again after every restart\. Open$/);
    // the administrator of Keycloak: an instruction with no state (the host cannot see it)
    expect(screen.getByTestId('step-nato/sirtap-core-plain')).toHaveTextContent(/that file\.\s*$/);
    // a step with no check behind it is a plain instruction
    expect(screen.getByTestId('step-nato/sirtap-backup-plain')).toHaveTextContent(/^Hand each client key to the secret store\.\s*$/);
    const attention = within(document.getElementById('servers-attention')!);
    expect(attention.getAllByRole('listitem')).toHaveLength(2);
    expect(attention.getByText('nato/sirtap · Core server: Secret store — sealed')).toBeInTheDocument();
    expect(attention.getByText('nato/cistest: Kubernetes cluster oneke-nato-cistest and no backup server')).toBeInTheDocument();
    expect(attention.queryByText(/Identity/)).not.toBeInTheDocument();
    // a programme with a kept disk and no server says so; a segregation that is not a programme has no block
    const none = within(screen.getByTestId('server-nato/cistest-core'));
    expect(none.getByText(/Not created\./)).toBeInTheDocument();
    expect(none.getByText('Its data disk vm-nato-cistest-core-0-data (40 GB) is kept from a deleted server: it is reused as it is if the server is created again.')).toBeInTheDocument();
    expect(none.getByRole('link', { name: 'Create in the Marketplace' })).toHaveAttribute('href', '/console/infrastructure/marketplace?tab=servers&zone=nato&programme=cistest');
    expect(screen.queryByTestId('server-nato/landing-core')).not.toBeInTheDocument();
    // the changes asked for from this page: only the ones of cluster servers
    expect(await screen.findByText('console: new core server of nato/cistest')).toBeInTheDocument();
    expect(screen.queryByText('console: new cluster in nato/a400m')).not.toBeInTheDocument();
  });

  it('deletes a backup server by pull request after typing the name of the VM, keeping its data disk', async () => {
    await wrap(<ClusterServersPage />);
    await screen.findByTestId('server-nato/sirtap-backup');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete vm-nato-sirtap-backup-0' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete vm-nato-sirtap-backup-0' }));
    const dialog = within(screen.getByRole('alertdialog', { name: 'Delete vm-nato-sirtap-backup-0' }));
    expect(dialog.getByText(/Its data disk vm-nato-sirtap-backup-0-data is kept/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Open the pull request' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Type vm-nato-sirtap-backup-0 to confirm'), { target: { value: 'vm-nato-sirtap-backup' } });
    expect(dialog.getByRole('button', { name: 'Open the pull request' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Type vm-nato-sirtap-backup-0 to confirm'), { target: { value: 'vm-nato-sirtap-backup-0' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers/delete')).toEqual({ zone: 'nato', program: 'sirtap', kind: 'backup' }));
    expect(await screen.findByText(/Pull request #9 opened: once merged, the host terminates vm-nato-sirtap-backup-0 and keeps its data disk/)).toBeInTheDocument();
  });

  it('shows the jump server with its two interfaces, its lists and how the operators log in', async () => {
    await wrap(<ClusterServersPage />);
    const jump = within(await screen.findByTestId('server-nato/sirtap-jump'));
    expect(jump.getByRole('heading', { name: 'Jump server' })).toBeInTheDocument();
    expect(jump.getByText('10.102.1.7')).toBeInTheDocument();
    expect(jump.getByText('10.102.151.7')).toBeInTheDocument();
    expect(jump.queryByText(/eth2/)).not.toBeInTheDocument();
    expect(jump.getByText('192.168.10.0/24')).toBeInTheDocument();
    expect(jump.getByText('ana · luis')).toBeInTheDocument();
    expect(jump.getAllByText('SHA256:q1w2e3').length).toBeGreaterThan(0);
    expect(screen.getByTestId('step-nato/sirtap-jump-plain')).toHaveTextContent('Operators log in with ssh <name>@10.102.1.7 from an administrator network.');
    // it can go with a cluster, like a backup server
    await waitFor(() => expect(jump.getByRole('button', { name: 'Delete vm-nato-sirtap-jump-0' })).toBeEnabled());
  });

  it('never offers Delete for the core server of a programme with a cluster, and says why', async () => {
    await wrap(<ClusterServersPage />);
    const core = within(await screen.findByTestId('server-nato/sirtap-core'));
    expect(core.getByRole('button', { name: 'Delete vm-nato-sirtap-core-0' })).toBeDisabled();
    expect(core.getByText('nato/sirtap has the Kubernetes cluster oneke-nato-sirtap: its core server is not deleted while the programme has a cluster')).toBeInTheDocument();
  });

  it('shows a deletion that is already asked, and keeps Delete for backstage-admin', async () => {
    filesAnswer = [serverFiles[0], { ...serverFiles[1], delete: true }];
    allowed = false;
    await wrap(<ClusterServersPage />);
    const backup = within(await screen.findByTestId('server-nato/sirtap-backup'));
    expect(await backup.findByText('Deletion asked')).toBeInTheDocument();
    expect(backup.getByText('Its deletion is already asked in git')).toBeInTheDocument();
    expect(backup.getByRole('button', { name: 'Delete vm-nato-sirtap-backup-0' })).toBeDisabled();
  });

  it('says so, without crashing, when the host is older than the cluster servers', async () => {
    zoneAnswer = olderView;
    filesAnswer = [];
    await wrap(<ClusterServersPage />);
    expect(await screen.findByText('The host does not publish cluster servers yet')).toBeInTheDocument();
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });
});

describe('Marketplace › the network sensor', () => {
  const choose = async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    fireEvent.click(card('ids').getByRole('button', { name: 'Choose' }));
  };

  it('the card is there and closed, with the reason', async () => {
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByRole('heading', { name: 'Network sensor (Suricata)' })).toBeInTheDocument();
    expect(card('ids').getByText(/The network sensor is off on this host/)).toBeInTheDocument();
    expect(card('ids').queryByRole('button', { name: 'Choose' })).not.toBeInTheDocument();
    // the drawing of another server does not change: no column for a sensor that does not exist
    expect(screen.queryByTestId('land-common-ids')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New core server in nato/cistest' })).toBeInTheDocument();
  });

  it('is closed with what the host says while the traffic cannot be copied', async () => {
    zoneAnswer = withSensor({ spanReady: false, spanWhy: 'another KVM host is enabled: kvm-b' });
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByText('The host cannot copy the traffic to a sensor yet: another KVM host is enabled: kvm-b')).toBeInTheDocument();
  });

  it('is closed without its image, without memory for the smallest size, and on a host that does not know the kind', async () => {
    zoneAnswer = withSensor({ registered: false });
    const first = await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByText('Its image refresquito-ids-ubuntu2404-0.1.1 is not registered in OpenNebula yet')).toBeInTheDocument();
    first.unmount();
    zoneAnswer = { ...withSensor(), capacity: { freeMemoryMb: 3072 } };
    const second = await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByText('No room now: it takes 4 GiB of memory and the host has 3 GiB free')).toBeInTheDocument();
    second.unmount();
    // what is free is never rounded up to what is asked
    zoneAnswer = { ...withSensor(), capacity: { freeMemoryMb: 4095 } };
    const third = await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByText('No room now: it takes 4 GiB of memory and the host has 3.9 GiB free')).toBeInTheDocument();
    third.unmount();
    expect(memoryShort(4100, 4098)).toEqual({ need: '4100 MB', free: '4098 MB' });
    const { ids: _ids, ...policy } = serversView.servers!.policy;
    zoneAnswer = { ...serversView, servers: { policy } };
    await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    expect(card('ids').getByText('The host has no policy for this server')).toBeInTheDocument();
    expect(card('core').getByRole('button', { name: 'Chosen: fill the form below' })).toBeInTheDocument();
  });

  it('open when ready: where it lands, with the copy apart from its two networks, and the pull request', async () => {
    zoneAnswer = withSensor();
    await choose();
    expect(screen.getByRole('heading', { name: 'New network sensor in nato/cistest' })).toBeInTheDocument();
    expect(screen.getByTestId('land-common-ids')).toHaveTextContent('eth0 · 10.102.52.9 · outbound only');
    expect(screen.getByTestId('land-public-ids')).toHaveTextContent('eth1 · a copy of the traffic: it only listens');
    expect(screen.getByTestId('land-admin-ids')).toHaveTextContent('eth2 · 10.102.152.9 · SSH');
    expect(screen.getByTestId('land-private-ids')).toHaveTextContent('');
    expect(screen.getByTestId('land-backup-ids')).toHaveTextContent('');
    expect(screen.getByText('no address: it only listens')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers')).toEqual({ zone: 'nato', program: 'cistest', kind: 'ids', cpu: 2, memory_mb: 4096, data_gb: 30 }));
  });

  it('says it does not block', async () => {
    zoneAnswer = withSensor();
    await choose();
    expect(card('ids').getByText(/It watches a copy of the traffic\. It does not block, and if it stops the applications do not notice\./)).toBeInTheDocument();
  });

  it('the missing Wazuh is only a notice', async () => {
    zoneAnswer = withSensor();
    await choose();
    // nato/cistest has a cluster: the console does not know whether Wazuh runs there
    expect(screen.getByTestId('ids-wazuh')).toHaveTextContent('Its alerts are read in the Wazuh of oneke-nato-cistest.');
    expect(screen.getByTestId('ids-wazuh')).toHaveTextContent('its alerts stay on it for 7 days');
    expect(screen.getByTestId('ids-wazuh')).toHaveTextContent('Wazuh may not receive the ones from before.');
    expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled();
  });

  it('says that a programme without a cluster has no Wazuh, and nothing when the host says it has one', async () => {
    const sensor = withSensor();
    const cistest = (more: object): InfraView => ({ ...sensor, zones: sensor.zones.map(z => ({ ...z, programs: z.programs.map(p => (p.name === 'cistest' ? { ...p, ...more } : p)) })) });
    zoneAnswer = cistest({ cluster: undefined });
    const first = await wrap(<MarketplacePage />, CISTEST);
    await screen.findByTestId('server-card-ids');
    fireEvent.click(card('ids').getByRole('button', { name: 'Choose' }));
    expect(screen.getByTestId('ids-wazuh')).toHaveTextContent('nato/cistest has no Kubernetes cluster yet, so it has no Wazuh. The sensor can be created all the same: its alerts stay on it for 7 days');
    expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled();
    first.unmount();
    zoneAnswer = cistest({ portal: { state: 'installed', prerequisites: [], apps: ['wazuh-oneke'], url: '', phase: '', started: '', finished: '', detail: '', log: '', backupServer: false } });
    await choose();
    expect(screen.queryByTestId('ids-wazuh')).not.toBeInTheDocument();
  });

  it('the size is the one of the system disk, and one that does not fit in the memory is not asked', async () => {
    zoneAnswer = { ...withSensor(), capacity: { freeMemoryMb: 8150 } };
    await choose();
    expect(screen.queryByLabelText('Data disk (persistent)')).not.toBeInTheDocument();
    expect(screen.getByLabelText('System disk')).toHaveTextContent('30 GB');
    expect(screen.getByText('system of 30 GB, no data disk')).toBeInTheDocument();
    const open = screen.getByRole('button', { name: 'Open the pull request' });
    expect(open).toBeEnabled();
    fireEvent.mouseDown(screen.getByLabelText('Memory'));
    fireEvent.click(screen.getByRole('option', { name: '8 GiB' }));
    expect(open).toBeDisabled();
    expect(screen.getByTestId('server-fit')).toHaveTextContent('no room now: 8 GiB asked, 7.9 GiB free on the host');
  });
});

describe('Platform › Cluster servers › the network sensor', () => {
  it('shows the checks; unknown is not a fault', async () => {
    zoneAnswer = withSensor({}, sensorServer);
    await wrap(<ClusterServersPage />);
    const sensor = within(await screen.findByTestId('server-nato/sirtap-ids'));
    expect(sensor.getByRole('heading', { name: 'Network sensor (Suricata)' })).toBeInTheDocument();
    expect(sensor.getByText('10.102.51.9')).toBeInTheDocument();
    expect(sensor.getByText('no address: it only listens')).toBeInTheDocument();
    expect(screen.getByTestId('check-nato/sirtap-ids-suricata')).toHaveTextContent('SuricataWorking');
    expect(screen.getByTestId('check-nato/sirtap-ids-copy')).toHaveTextContent('Copy of the trafficNot workingnothing for 12 minutes');
    // the date of the rules is information: no verdict
    expect(screen.getByTestId('check-nato/sirtap-ids-rules')).toHaveTextContent(/^Date of the rules2026-12-20$/);
    expect(screen.getByTestId('check-nato/sirtap-ids-wazuh')).toHaveTextContent('Connection with WazuhNot known');
    const attention = within(document.getElementById('servers-attention')!);
    expect(attention.getByText('nato/sirtap · Network sensor (Suricata): Copy of the traffic — nothing for 12 minutes')).toBeInTheDocument();
    expect(attention.queryByText(/Connection with Wazuh|Date of the rules/)).not.toBeInTheDocument();
  });

  it('reads its size from its system disk, and shows it as the disk that is lost with the sensor', async () => {
    zoneAnswer = withSensor({}, sensorServer);
    await wrap(<ClusterServersPage />);
    const sensor = within(await screen.findByTestId('server-nato/sirtap-ids'));
    expect(sensor.getByText('2 vCPU · 4 GiB · 60 GB system disk')).toBeInTheDocument();
    expect(sensor.getByText('vm-nato-sirtap-ids-0-system (60 GB) · lost with the sensor')).toBeInTheDocument();
    // the disks of the others as before
    expect(within(screen.getByTestId('server-nato/sirtap-jump')).getByText('vm-nato-sirtap-jump-0-data (10 GB)')).toBeInTheDocument();
    await waitFor(() => expect(sensor.getByRole('button', { name: 'Delete vm-nato-sirtap-ids-0' })).toBeEnabled());
    fireEvent.click(sensor.getByRole('button', { name: 'Delete vm-nato-sirtap-ids-0' }));
    expect(within(screen.getByRole('alertdialog')).getByText(/its only disk, the one of the system \(60 GB\), goes with it/)).toBeInTheDocument();
  });

  it('a sensor the host knows nothing about raises nothing', async () => {
    zoneAnswer = withSensor({}, { ...sensorServer, checks: sensorServer.checks.map(c => ({ ...c, ok: null, detail: '' })) });
    await wrap(<ClusterServersPage />);
    await screen.findByTestId('server-nato/sirtap-ids');
    for (const id of ['suricata', 'copy', 'rules', 'wazuh']) expect(screen.getByTestId(`check-nato/sirtap-ids-${id}`)).toHaveTextContent('Not known');
    expect(within(document.getElementById('servers-attention')!).queryByText(/Network sensor/)).not.toBeInTheDocument();
  });

  it('has no place on the page while the host has the function off; on, it is offered', async () => {
    const first = await wrap(<ClusterServersPage />);
    await screen.findByTestId('server-nato/cistest-jump');
    expect(screen.queryByTestId('server-nato/cistest-ids')).not.toBeInTheDocument();
    first.unmount();
    zoneAnswer = withSensor();
    await wrap(<ClusterServersPage />);
    const none = within(await screen.findByTestId('server-nato/cistest-ids'));
    expect(none.getByText(/Not created\. It watches a copy of the traffic\./)).toBeInTheDocument();
    expect(none.getByRole('link', { name: 'Create in the Marketplace' })).toBeInTheDocument();
  });

  it('deleting says that the history of the sensor is lost', async () => {
    zoneAnswer = withSensor({}, sensorServer);
    await wrap(<ClusterServersPage />);
    await screen.findByTestId('server-nato/sirtap-ids');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete vm-nato-sirtap-ids-0' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete vm-nato-sirtap-ids-0' }));
    const dialog = within(screen.getByRole('alertdialog', { name: 'Delete vm-nato-sirtap-ids-0' }));
    expect(dialog.getByText(/the history of the sensor is lost/)).toBeInTheDocument();
    expect(dialog.queryByText(/data disk .* is kept/)).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Type vm-nato-sirtap-ids-0 to confirm'), { target: { value: 'vm-nato-sirtap-ids-0' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Open the pull request' }));
    await waitFor(() => expect(posted('/infra/servers/delete')).toEqual({ zone: 'nato', program: 'sirtap', kind: 'ids' }));
    expect(await screen.findByText('Pull request #9 opened: once merged, the host terminates vm-nato-sirtap-ids-0 and removes the copy of the traffic. The history of the sensor is lost.')).toBeInTheDocument();
  });
});

describe('Platform › Overview › Architecture: the network sensor', () => {
  const draw = async () => {
    await wrap(<PlatformOverviewPage />, '/?tab=architecture');
    const arch = await screen.findByRole('group', { name: 'Architecture of the platform' });
    return arch.querySelector('[data-seg="nato/sirtap"]') as HTMLElement;
  };

  it('the sensor beside the public network, joined by a copy', async () => {
    zoneAnswer = withSensor({}, sensorServer);
    const sirtap = await draw();
    const copy = sirtap.querySelector('[data-net="public"] [data-copy]') as HTMLElement;
    expect(copy).toHaveTextContent('copy: Not workingNetwork sensor10.102.51.9');
    expect(copy).toHaveAttribute('title', 'It watches a copy of the traffic. It does not block, and if it stops the applications do not notice.');
    expect(copy.querySelector('[data-server="ids"]')).toHaveAttribute('data-state', 'RUNNING');
    // the copy does not arrive: its line is still
    expect(copy).toHaveAttribute('data-copy', 'stopped');
    expect(copy.querySelector('[data-flow="still"]')).not.toBeNull();
    // drawn once: not on common, where its address is
    expect(sirtap.querySelectorAll('[data-server="ids"]')).toHaveLength(1);
  });

  it('the line of the copy moves only while the host says it arrives', async () => {
    zoneAnswer = withSensor({}, { ...sensorServer, checks: [{ id: 'copy', label: 'Copy', ok: true }] });
    const sirtap = await draw();
    expect(sirtap.querySelector('[data-copy="arriving"] [data-flow="moving"]')).not.toBeNull();
    expect(sirtap.querySelector('[data-copy]')).toHaveTextContent('copy: Working');
  });

  it('a copy the host cannot tell about says so, with a still line', async () => {
    zoneAnswer = withSensor({}, { ...sensorServer, checks: [] });
    const sirtap = await draw();
    expect(sirtap.querySelector('[data-copy]')).toHaveTextContent('copy: Not known');
    expect(sirtap.querySelector('[data-copy="unknown"] [data-flow="still"]')).not.toBeNull();
  });

  it('with no sensor it is the same as before, also with the function on', async () => {
    const first = await wrap(<PlatformOverviewPage />, '/?tab=architecture');
    const html = () => (document.querySelector('[data-seg="nato/sirtap"]') as HTMLElement).innerHTML;
    await screen.findByRole('group', { name: 'Architecture of the platform' });
    const off = html();
    expect(off).not.toMatch(/data-copy|data-server="ids"|Network sensor/);
    first.unmount();
    zoneAnswer = withSensor();
    await wrap(<PlatformOverviewPage />, '/?tab=architecture');
    await screen.findByRole('group', { name: 'Architecture of the platform' });
    expect(html()).toBe(off);
    expect(screen.queryByText('Network sensor')).not.toBeInTheDocument();
  });
});
