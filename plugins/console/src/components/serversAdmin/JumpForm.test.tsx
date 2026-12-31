import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { jumpServer } from '../../serversFixture';
import type { ClusterServer, ConsolePull, ServerFile } from '../../zone';
import { JumpForm } from './JumpForm';

const ANA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM9CNakbsu7fOC246ebGC6QNN3/aBzbJ7pIFuvrhk9/H ana@test';
const LUIS = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK3qot3yDERdkgBsqq2s3eXcDsbsS1CgUBPi9V2EoBBo luis@test';
const EVA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ2FpGyZuZmgyNCU0nPBsj5HRN5EGqIrAbbjK8zHTFS9 eva@test';
const file: ServerFile = {
  zone: 'nato', program: 'sirtap', kind: 'jump', admin_cidrs: ['192.168.10.0/24'], requested_at: '2026-12-30T08:00:00Z', rev: 'sha-1',
  operators: [{ name: 'ana', ssh_key: ANA, fingerprint: 'SHA256:ana' }, { name: 'luis', ssh_key: LUIS, fingerprint: 'SHA256:luis' }],
};
const live: ClusterServer = { ...jumpServer, operatorKeys: [{ name: 'ana', fingerprint: 'SHA256:ana' }, { name: 'luis', fingerprint: 'SHA256:luis' }] };
let posts: Array<{ url: string; body: any }> = [];
let refuse: string | undefined;
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  posts.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  return refuse ? new Response(JSON.stringify({ error: refuse }), { status: 400 }) : new Response('{"ok":true,"pull":{"number":12,"url":"https://github.com/x/pull/12"}}');
};
const element = (o: { file?: ServerFile; server?: ClusterServer; pulls?: ConsolePull[] }) => (
  <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
    <JumpForm zone="nato" program="sirtap" file={o.file} server={o.server ?? live} pulls={o.pulls ?? []} onDone={() => undefined} />
  </TestApiProvider>
);
const show = (o: Parameters<typeof element>[0] = { file }) => renderInTestApp(element(o));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const send = () => screen.getByRole('button', { name: 'Create pull request' });

beforeEach(() => {
  posts = [];
  refuse = undefined;
});

describe('the change of a jump server', () => {
  it('posts the lists as they stay, over the file it was read from', async () => {
    await show();
    expect(send()).toBeDisabled();
    click('Add a network');
    type('Address or network 2', '192.168.20.0/24');
    expect(screen.getByText('192.168.20.0/24 is added')).toBeInTheDocument();
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #12 created/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe('http://b/api/cluster/infra/servers/jump');
    expect(Object.keys(posts[0].body).sort()).toEqual(['admin_cidrs', 'base', 'operators', 'program', 'zone']);
    expect(posts[0].body).toMatchObject({ zone: 'nato', program: 'sirtap', base: 'sha-1', admin_cidrs: '["192.168.10.0/24","192.168.20.0/24"]' });
    expect(JSON.parse(posts[0].body.operators)).toEqual([{ name: 'ana', ssh_key: ANA }, { name: 'luis', ssh_key: LUIS }]);
  });
  it('shows the keys as fingerprints', async () => {
    const { container } = await show();
    expect(screen.getByText('SHA256:ana')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('AAAAC3');
  });
  it('adds, replaces and removes, and says it', async () => {
    await show();
    click('Remove luis');
    expect(screen.getByText('luis is removed')).toBeInTheDocument();
    expect(screen.getByText(/Their open sessions end/)).toBeInTheDocument();
    click('Replace the key of ana');
    expect(send()).toBeDisabled();
    type('New key of ana', LUIS);
    expect(screen.getByText('The key of ana changes')).toBeInTheDocument();
    click('Add an operator');
    type('New operator', 'eva');
    type('Key of eva', EVA);
    expect(screen.getByText('eva is added')).toBeInTheDocument();
    fireEvent.click(send());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(JSON.parse(posts[0].body.operators)).toEqual([{ name: 'ana', ssh_key: LUIS }, { name: 'eva', ssh_key: EVA }]);
  });
  it('never leaves nobody in', async () => {
    await show();
    expect(screen.getByRole('button', { name: 'Remove 192.168.10.0/24' })).toBeDisabled();
    expect(screen.getByText(/The last network cannot be removed/)).toBeInTheDocument();
    click('Remove luis');
    expect(screen.getByRole('button', { name: 'Remove ana' })).toBeDisabled();
    expect(screen.getByText(/The last operator cannot be removed/)).toBeInTheDocument();
  });
  it('does not send what is wrong', async () => {
    await show();
    click('Add a network');
    type('Address or network 2', '10.0.0.0/8');
    expect(send()).toBeDisabled();
    type('Address or network 2', '');
    expect(send()).toBeDisabled();
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
  });
  it('keeps what was typed when the server refuses', async () => {
    refuse = 'Somebody changed the jump server of nato/sirtap meanwhile: reload the page.';
    await show();
    click('Add a network');
    type('Address or network 2', '192.168.20.0/24');
    fireEvent.click(send());
    expect(await screen.findByText(refuse)).toBeInTheDocument();
    expect(screen.getByLabelText('Address or network 2')).toHaveValue('192.168.20.0/24');
  });
  it('says when the file moves under the form, and starts again only when told', async () => {
    const { rerender } = await show();
    click('Add a network');
    type('Address or network 2', '192.168.20.0/24');
    rerender(element({ file: { ...file, admin_cidrs: ['192.168.77.0/24'], rev: 'sha-2' } }));
    expect(await screen.findByText(/Somebody changed this server/)).toBeInTheDocument();
    expect(screen.getByLabelText('Address or network 2')).toHaveValue('192.168.20.0/24');
    expect(send()).toBeDisabled();
    click('Start again from what it has now');
    expect(screen.getByLabelText('Address or network 1')).toHaveValue('192.168.77.0/24');
    expect(screen.queryByLabelText('Address or network 2')).toBeNull();
  });
  it('warns before taking a network away', async () => {
    await show({ file: { ...file, admin_cidrs: ['192.168.10.0/24', '192.168.20.0/24'] } });
    expect(screen.queryByText(/you will be left out/)).toBeNull();
    click('Remove 192.168.20.0/24');
    expect(screen.getByText(/you will be left out/)).toBeInTheDocument();
  });
  it('starts again by itself once its own change is accepted', async () => {
    const { rerender } = await show();
    click('Add a network');
    type('Address or network 2', '192.168.20.0/24');
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    const pulls = [{ number: 12, title: '', url: 'https://github.com/x/pull/12', branch: 'console/serverset-nato-sirtap-jump-mc4a1b', created: '' }];
    rerender(element({ file, pulls }));
    expect(await screen.findByText('A change is waiting')).toBeInTheDocument();
    rerender(element({ file: { ...file, admin_cidrs: ['192.168.10.0/24', '192.168.20.0/24'], rev: 'sha-2' } }));
    expect(await screen.findByText('Nothing yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Somebody changed this server/)).toBeNull();
    expect(screen.queryByText(/Pull request #12 created/)).toBeNull();
    expect(screen.getByLabelText('Address or network 2')).toHaveValue('192.168.20.0/24');
  });
  it('waits for the open change', async () => {
    await show({ file, pulls: [{ number: 11, title: '', url: 'https://github.com/x/pull/11', branch: 'console/serverset-nato-sirtap-jump-mc4a1b', created: '' }] });
    expect(screen.getByText('A change is waiting')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /#11/ })).toHaveAttribute('href', 'https://github.com/x/pull/11');
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
});

describe('taking over a jump server made by hand', () => {
  it('asks for the key of each operator and for nothing else', async () => {
    await show({ file: undefined });
    expect(screen.getByText('Take over')).toBeInTheDocument();
    expect(screen.getByText(/SHA256:ana/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove|Add/ })).toBeNull();
    type('Key of ana', ANA);
    expect(send()).toBeDisabled();
    type('Key of luis', LUIS);
    fireEvent.click(send());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ base: '', admin_cidrs: '["192.168.10.0/24"]' });
    expect(JSON.parse(posts[0].body.operators)).toEqual([{ name: 'ana', ssh_key: ANA }, { name: 'luis', ssh_key: LUIS }]);
  });
  it('needs a host that publishes the fingerprints', async () => {
    await show({ file: undefined, server: jumpServer });
    expect(screen.getByText(/Update the tooling of the host/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
