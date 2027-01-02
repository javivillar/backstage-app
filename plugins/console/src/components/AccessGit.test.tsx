import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AccessAdminPage } from './AccessAdminPage';
import { AccessRequestsPage } from './AccessRequestsPage';

const group = (name: string, more = {}) => ({ name, stages: [], admin: false, portalOnly: false, canChange: true, members: [{ username: 'eva', name: '' }], pending: [], firstTime: false, server: { state: 'ok', missing: [], extra: [], unknown: [] }, ...more });
let product: Record<string, unknown>;
let changes: Array<[string, string, any]>;
let approval: object;
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const path = String(url).split('/access')[1];
  if (init?.method) {
    changes.push([init.method, path, init.body ? JSON.parse(String(init.body)) : undefined]);
    return new Response(JSON.stringify(path.startsWith('/requests') ? approval : { ok: true, asked: product.mode === 'git' }), { status: 202 });
  }
  if (path === '/products') return new Response(JSON.stringify({ portalAdmin: true, products: [{ component: 'superset-oneke', kind: 'service', groups: 2, adminGroups: [] }] }));
  if (path === '/requests')
    return new Response(
      JSON.stringify({
        products: [], decides: true, decided: [],
        mine: [{ id: 1, at: '2027-01-02T10:00:00Z', requester: 'ana', group: 'superset-users', component: 'superset-oneke', reason: 'x', state: 'approved', decidedBy: 'user:default/luis', decidedAt: '2027-01-02T10:05:00Z', progress: { state: 'merged', pull: 4 } }],
        pending: [{ id: 2, at: '2027-01-02T10:00:00Z', requester: 'eva', group: 'superset-users', component: 'superset-oneke', reason: 'y', state: 'pending' }],
      }),
    );
  return new Response(JSON.stringify(product));
};
const show = (page: JSX.Element) =>
  renderInTestApp(<TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async () => 'http://b/api' }], [fetchApiRef, { fetch: fetchFake }]]}>{page}</TestApiProvider>);
const open = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: `Show the members of ${name}` }));

beforeEach(() => {
  changes = [];
  approval = { ok: true, asked: true };
  product = { component: 'superset-oneke', kind: 'service', adminGroups: [], recorded: true, changes: [], mode: 'git', groups: [group('superset-users'), group('s3-admins', { portalOnly: true })] };
});

describe('access administration with the people in git', () => {
  it('asks why, and says asked, never done', async () => {
    await show(<AccessAdminPage />);
    await open('superset-users');
    fireEvent.click(screen.getByRole('button', { name: 'Remove eva from superset-users' }));
    expect(changes).toEqual([]);
    const dialog = within(screen.getByRole('dialog', { name: 'Ask to remove eva from superset-users' }));
    fireEvent.click(dialog.getByRole('checkbox'));
    expect(dialog.getByRole('button', { name: 'Ask for it' })).toBeDisabled(); // urgent needs a reason
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'left the team' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Ask for it' }));
    expect(await screen.findByText(/It is not done yet/)).toBeInTheDocument();
    expect(screen.queryByText(/is no longer in/)).toBeNull();
    expect(changes).toEqual([['DELETE', '/groups/superset-users/members/eva', { reason: 'left the team', urgent: true }]]);
  });

  it('a sensitive group needs a reason', async () => {
    await show(<AccessAdminPage />);
    await open('s3-admins');
    fireEvent.click(screen.getByRole('button', { name: 'Remove eva from s3-admins' }));
    expect(screen.getByRole('button', { name: 'Ask for it' })).toBeDisabled();
  });

  it('shows what is on its way, the first time and a difference', async () => {
    product = {
      ...product,
      hostError: 'The host is down.',
      changes: [{ at: '2027-01-02T10:00:00Z', actor: 'user:default/luis', action: 'add', username: 'ana', group: 'superset-users', component: 'superset-oneke', state: 'refused', pull: 9 }],
      groups: [group('superset-users', { firstTime: true, pending: [{ id: 'a', action: 'add', username: 'ana', askedBy: 'luis', at: 'x', state: 'person', pull: 12 }], server: { state: 'waiting', missing: [], extra: ['zoe'], unknown: [] } })],
    };
    await show(<AccessAdminPage />);
    await open('superset-users');
    const item = screen.getByText(/Adding ana/);
    expect(item).toHaveTextContent('asked by luis');
    expect(item).toHaveTextContent('Waiting for the platform team');
    expect(item).toHaveTextContent('#12');
    expect(screen.getByText(/it waits once for the platform team/)).toBeInTheDocument();
    expect(screen.getByText(/this group is not as in git/)).toBeInTheDocument();
    expect(screen.getByText(/The host is down/)).toBeInTheDocument();
    expect(screen.getByText('Refused')).toBeInTheDocument();
  });

  it('in a cluster without it, changes at once as always', async () => {
    product = { ...product, mode: 'direct', groups: [group('superset-users', { pending: undefined, firstTime: undefined, server: undefined })] };
    await show(<AccessAdminPage />);
    await open('superset-users');
    fireEvent.click(screen.getByRole('button', { name: 'Remove eva from superset-users' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText(/eva is no longer in superset-users/)).toBeInTheDocument();
    expect(changes).toEqual([['DELETE', '/groups/superset-users/members/eva', undefined]]);
  });

  it('an approved request says how it goes, and approving does not say that the person is in', async () => {
    await show(<AccessRequestsPage />);
    expect(await screen.findByText(/in the group: Merged, the server has not applied it yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Approved: eva in superset-users is on its way')).toBeInTheDocument();
    approval = { ok: true };
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.getByText('eva is in superset-users')).toBeInTheDocument());
  });
});
