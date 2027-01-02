import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import type { KeycloakServer } from '../../keycloakAdmin';
import type { KeycloakNumbers } from '../../zone';
import { KeycloakPanel } from './KeycloakPanel';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const group = (name: string, more = {}) => ({ name, state: 'ok' as const, component: 'superset-oneke', members: ['ana', 'luis'], missing: [], extra: [], unknown: [], ...more });
const server = (more: Partial<KeycloakServer> = {}, rep: object = {}): KeycloakServer => ({
  mode: 'git', host: true, requests: [], files: { 'superset-admin': { approval: 'product', list: 'full' } },
  report: { digest: 'd', result: 'ok', applies: true, taken_over: true, at: ago(2), locked: 0, failed_sign_ins: 7, sign_in: { max_failures: 10, session_hours: 10 }, groups: [group('superset-admin'), group('by-hand', { state: 'unmanaged', component: undefined })], ...rep },
  ...more,
});
let answer: unknown;
let status = 200;
let gets: string[] = [];
let posts: Array<[string, any]> = [];
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === 'POST') {
    posts.push([String(url).split('/access/')[1], JSON.parse(String(init.body))]);
    return new Response('{"ok":true,"id":"x"}', { status: 202 });
  }
  gets.push(String(url));
  return new Response(JSON.stringify(answer), { status });
};
const numbers: KeycloakNumbers = { result: 'ok', detail: '', at: ago(3), applies: true, takenOver: true, groups: 12, differences: 1, failedSignIns: 4 };
const show = (d?: KeycloakServer, props: { own?: boolean; numbers?: KeycloakNumbers } = {}) => {
  answer = d;
  return renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <KeycloakPanel own={props.own ?? true} numbers={props.numbers} />
    </TestApiProvider>,
  );
};
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  status = 200;
  gets = [];
  posts = [];
});

describe('the Keycloak of the core server', () => {
  it('shows the people, the figures and the policy; what nobody said is not a zero', async () => {
    await show(server());
    expect(await screen.findByText('By pull request')).toBeInTheDocument();
    expect(screen.getByText('superset: 1 groups, 2 people')).toBeInTheDocument();
    expect(screen.getAllByText('ana, luis')).toHaveLength(2);
    expect(screen.getByText('not in git')).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Failures before the lock: 10 · Longest session, hours: 10')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /IAM/ })).toHaveAttribute('href', '/console/manage/keycloak');
  });

  it('says why nothing can be asked, and offers nothing then', async () => {
    const cases: Array<[KeycloakServer, RegExp]> = [
      [server({ host: false, mode: 'direct', report: null }), /has no key to ask the host/],
      [server({ error: 'The host is down.', report: null }), /The host is down\. What is asked now is not taken/],
      [server({ report: null }), /has said nothing of its Keycloak/],
      [server({}, { at: ago(60) }), /What it has now is not known/],
      [server({ mode: 'direct' }, { applies: false, detail: 'no realm yet', groups: [] }), /no account in its Keycloak yet: no realm yet/],
    ];
    for (const [d, text] of cases) {
      const { unmount } = await show(d);
      expect(await screen.findByText(text)).toBeInTheDocument();
      for (const name of ['Ask for the first files', 'Change the policy', /^Settle/]) expect(button(name)).toBeNull();
      expect(screen.queryAllByText('0')).toHaveLength(d.report ? 1 : 0); // the locked ones, when the server said so
      unmount();
    }
  });

  it('asks for the first files once', async () => {
    const { unmount } = await show(server({ mode: 'direct', files: {} }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for the first files' }));
    expect(await screen.findByText(/one pull request with the people of today/)).toBeInTheDocument();
    expect(posts).toEqual([['first', {}]]);
    unmount();
    await show(server({ mode: 'direct', files: {}, requests: [{ id: '1', action: 'first', asked_by: 'javi', at: ago(3), state: 'person', pull: 31, product_admin: true }] }));
    expect(await screen.findByText('Waiting for the platform team')).toBeInTheDocument();
    expect(screen.getByText('#31')).toBeInTheDocument();
    expect(button('Ask for the first files')).toBeNull();
  });

  it('settles a group with a reason', async () => {
    await show(server({}, { groups: [group('superset-admin', { state: 'waiting', extra: ['zoe'], missing: ['eva'], detail: 'settle it first' })] }));
    const row = within(await screen.findByTestId('kc-diff-superset-admin'));
    expect(row.getByText('In the group and not in git: zoe')).toBeInTheDocument();
    expect(row.getByText('Not in the group: eva')).toBeInTheDocument();
    fireEvent.click(row.getByRole('button', { name: 'Settle superset-admin' }));
    expect(row.getByRole('button', { name: 'Ask for it' })).toBeDisabled();
    type('Why (who approves it reads it)', 'zoe came by hand');
    fireEvent.click(row.getByRole('button', { name: 'Ask for it' }));
    expect(await screen.findByText('Asked: superset-admin as it is in Keycloak.')).toBeInTheDocument();
    expect(posts).toEqual([['settle', { group: 'superset-admin', reason: 'zoe came by hand' }]]);
  });

  it('asks for a policy with what changes, before and after', async () => {
    await show(server());
    fireEvent.click(await screen.findByRole('button', { name: 'Change the policy' }));
    type('Longest session, hours', '8');
    type('Why (who approves it reads it)', 'audit');
    expect(screen.getByText('Longest session, hours: 10 → 8')).toBeInTheDocument();
    expect(screen.getByText(/those people sign in again/)).toBeInTheDocument();
    type('Failures before the lock', '2');
    expect(screen.getByRole('button', { name: 'Ask for it' })).toBeDisabled();
    type('Failures before the lock', '10');
    fireEvent.click(screen.getByRole('button', { name: 'Ask for it' }));
    expect(await screen.findByText(/nothing changes until then/)).toBeInTheDocument();
    expect(posts).toEqual([['sign-in', { sign_in: { session_hours: 8 }, reason: 'audit' }]]);
  });

  it('on hold says until when', async () => {
    await show(server({}, { held_until: new Date(Date.now() + 3_600_000).toISOString() }));
    expect(await screen.findByText('On hold')).toBeInTheDocument();
    expect(screen.getByText(/stopped the changes on the server itself until/)).toBeInTheDocument();
  });

  it('who is not an administrator, and who looks at another cluster, see only figures', async () => {
    status = 403;
    const { unmount } = await show({ error: 'Only the administrators of the portal.' } as never, { numbers });
    expect(await screen.findByText(/Only the administrators of the portal see the people/)).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.queryByText('ana, luis')).toBeNull();
    unmount();
    gets = [];
    await show(undefined, { own: false, numbers });
    expect(screen.getByText(/seen and changed in its own portal/)).toBeInTheDocument();
    expect(gets).toEqual([]);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0); // the locked ones, that it did not say
  });
});
