import { Link } from '@backstage/core-components';
import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { I18nProvider } from '../../i18n';
import { interView } from '../../interFixture';
import { type AnswerName, answerOf } from '../../mailboxAnswersFixture';
import { activity, records } from '../../mailboxEvidenceFixture';
import { mailboxView } from '../../mailboxFixture';
import { KEYS } from '../../mailboxFormsFixture';
import type { ZoneView } from '../../zone';
import { baskets } from './Basket';
import { MailboxPage } from './MailboxPage';

/** The pages with their forms and with Changes, over what the backend really answers (mailboxAnswers.json). */
let list: AnswerName | 'broken-down';
let history: AnswerName;
let post: AnswerName | 'timeout';
let withHost: boolean;
let reads: boolean;
/** git without cistest */
let alone: boolean;
let calls: Array<{ method: string; path: string; body?: any }>;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const respond = ({ status, body }: { status: number; body: unknown }) => new Response(JSON.stringify(body), { status });
const vm = (name: string, more: object) => ({ id: name, name: `vm-nato-landing-${name}`, state: 'ACTIVE', role: 'vm', ips: [], console: true, ...more });
function zoneOf(): ZoneView {
  const zone = JSON.parse(JSON.stringify(interView)) as ZoneView;
  const landing = zone.zones[0].programs.find(p => p.name === 'landing')!;
  landing.vms.push(vm('sftpgo-0', { component: 'sftpgo', ips: ['10.102.3.8'] }) as any, vm('apisix-m2m-0', { component: 'apisix', traffic: 'm2m', ips: ['fe80::1', '10.102.0.77', '10.102.3.9'] }) as any);
  const view = mailboxView();
  view.report!.at = ago(3);
  return { ...zone, generated: ago(1), ...(withHost ? { mailboxes: [view] } : {}) };
}
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const path = String(url).replace('http://b/api/cluster', '');
  const method = init?.method ?? 'GET';
  calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (method === 'POST') return post === 'timeout' ? new Response('<html>504 Gateway Time-out</html>', { status: 504 }) : respond(answerOf(post));
  if (path === '/infra/mailboxes' && alone && list !== 'broken-down') {
    const x = JSON.parse(JSON.stringify(answerOf(list)));
    const { parts } = x.body.mailboxes[0];
    delete parts.cistest;
    delete parts.zone.file.limits_mb.cistest;
    return respond(x);
  }
  if (path === '/infra/mailboxes') return list === 'broken-down' ? new Response('', { status: 502 }) : respond(reads ? { ...answerOf(list), body: { ...answerOf(list).body, allowed: false } } : answerOf(list));
  if (path === '/zone') return respond({ status: 200, body: zoneOf() });
  if (path.startsWith('/pulls')) return respond({ status: 200, body: { pulls: [], allowed: true } });
  if (path.includes('/history/')) return respond(answerOf('brokenPreview'));
  if (path.endsWith('/history')) return respond(answerOf(history));
  if (path.includes('/activity?')) return respond({ status: 200, body: activity(Date.now()) });
  if (path.includes('/records?')) return respond({ status: 200, body: records(Date.now()) });
  return new Response('{}', { status: 503 });
};
let go: (to: string) => void;
const Where = () => {
  const { pathname, search } = useLocation();
  go = useNavigate();
  return <output data-testid="where">{pathname + search}</output>;
};
const BASE = '/console/infrastructure/mailboxes/nato/landing';
const show = async (at: string, lang?: 'es') => {
  const page = await renderInTestApp(
    <TestApiProvider apis={[[configApiRef, new MockConfigApi({})], [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <I18nProvider forced={lang}>
        <Where />
        <Link to="/elsewhere">Elsewhere</Link>
        <Routes>
          <Route path="/console/infrastructure/mailboxes/:zone/:program/:tab?/:record?" element={<MailboxPage />} />
          <Route path="*" element={<p>another page</p>} />
        </Routes>
      </I18nProvider>
    </TestApiProvider>,
    { routeEntries: [`${BASE}${at}`] },
  );
  await screen.findByRole('navigation', { name: lang ? 'Páginas del buzón' : 'Pages of the mailbox' });
  return page;
};
const where = () => screen.getByTestId('where').textContent;
const nav = () => within(screen.getByRole('navigation', { name: 'Pages of the mailbox' }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (el: HTMLElement) => { await act(async () => { el.focus(); fireEvent.click(el); }); };
/** The field, and not the row of links of the programmes, that has the same name. */
const field = (label: string) => screen.getAllByLabelText(label).find(x => x.tagName !== 'NAV')!;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const posts = () => calls.filter(c => c.method === 'POST');
const asked = (path: string) => calls.filter(c => c.path.includes(path)).length;
/** The minute goes by: git is read again. */
const minute = async () => { await act(async () => { jest.advanceTimersByTime(60_000); }); await act(async () => {}); };
const text = () => document.body.textContent ?? '';
const addAna = async () => {
  await click(button('Add a user'));
  type('User name', 'ana');
  type('Public key', KEYS.other);
  type('Channel', 'orders');
  type('What it can do', 'w');
};

beforeEach(() => {
  baskets.clear();
  list = 'good';
  history = 'history';
  post = 'sent';
  withHost = true;
  reads = false;
  alone = false;
  calls = [];
});
afterEach(() => jest.useRealTimers());

it('a form stays when the programme in view is chosen, also from an address without one', async () => {
  await show('/users');
  await click(button('Add a user'));
  type('User name', 'ana');
  const programme = (name: string) => within(screen.getByRole('navigation', { name: 'Programme' })).getByRole('link', { name });
  expect(programme('cistest')).toHaveAttribute('aria-current', 'true');
  await click(programme('cistest'));
  expect(where()).toBe(`${BASE}/users?programme=cistest`);
  expect(field('User name')).toHaveValue('ana');
  await click(programme('sirtap'));
  expect(screen.queryByLabelText('User name')).toBeNull();
});

it('the form of the space stays when a refresh brings a programme that goes first', async () => {
  jest.useFakeTimers();
  withHost = false;
  alone = true;
  await show('');
  await click(button('Share the space'));
  type('sirtap (GB)', '41');
  alone = false;
  await minute();
  expect(screen.getByRole('link', { name: 'cistest' })).toBeInTheDocument();
  expect(field('sirtap (GB)')).toHaveValue('41');
});

describe('a zone.json that is broken, and no file of a programme (W1)', () => {
  beforeEach(() => { list = 'broken'; history = 'brokenHistory'; post = 'brokenRestored'; withHost = false; });
  it('takes a person to Changes, and back to the good version', async () => {
    await show('');
    expect(screen.getByText('The file of the zone in git cannot be read')).toBeInTheDocument();
    await click(nav().getByRole('link', { name: 'Changes' }));
    expect(where()).toBe(`${BASE}/changes`);
    expect(screen.getByRole('heading', { level: 1, name: 'Changes' })).toHaveFocus();
    const old = (await screen.findByText('The mailbox of nato/landing')).closest('li')!;
    await click(within(old).getByRole('button', { name: /zone\.json/ }));
    expect(await screen.findByText(/Space of sirtap: 40000 MB/)).toBeInTheDocument();
    list = 'good';
    await click(button('Open the pull request'));
    expect(posts()).toEqual([{ method: 'POST', path: '/infra/mailboxes/restore', body: { zone: 'nato', program: 'landing', part: 'zone', commit: `${'0'.repeat(39)}1`, base: answerOf('brokenPreview').body.base } }]);
    expect(await screen.findByRole('link', { name: /See pull request #7/ })).toHaveAttribute('href', 'https://github.com/o/infra/pull/7');
    // the tabs of the programmes are there as soon as git is good again
    expect(await nav().findByRole('link', { name: 'Channels' })).toBeInTheDocument();
  });
  it('has only the pages that say something, and no button that stops at the broken file', async () => {
    await show('/channels');
    expect(nav().getAllByRole('link').map(l => l.textContent)).toEqual(['Overview', 'Changes']);
    expect(nav().getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('also with the host, which still knows the programmes', async () => {
    withHost = true;
    await show('/changes');
    expect(await screen.findByText('The mailbox of nato/landing')).toBeInTheDocument();
    expect(nav().getAllByRole('link')).toHaveLength(6);
    expect(screen.queryByRole('navigation', { name: 'Programme' })).toBeNull();
  });
  it('and with a file of a programme that is broken', async () => {
    list = 'sirtapBroken';
    withHost = true;
    await show('/users?programme=sirtap');
    expect(screen.getAllByText('The file of sirtap cannot be read').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Add a user' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Changes' })).toHaveAttribute('href', `${BASE}/changes?programme=sirtap`);
  });
});

describe('a new user, from the button to the pull request', () => {
  it('sends it, tells its number and reads git again, and only git', async () => {
    await show('/users?programme=sirtap');
    await addAna();
    expect(screen.getByRole('region', { name: 'Add a user of sirtap' })).toBeInTheDocument();
    // the page is under the form, not in sight
    expect(screen.queryByRole('table')).toBeNull();
    const before = asked('/infra/mailboxes');
    await click(button('Open the pull request'));
    expect(posts()).toEqual([{ method: 'POST', path: '/infra/mailboxes', body: { zone: 'nato', program: 'landing', part: 'sirtap', base: answerOf('good').body.mailboxes[0].parts.sirtap.rev, edits: [{ kind: 'user.add', name: 'ana', keys: [KEYS.other], channels: { orders: 'w' } }] } }]);
    expect(await screen.findByRole('link', { name: /See pull request #7/ })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(asked('/infra/mailboxes')).toBe(before + 2); // the request, and git
  });
  it('gathers edits of several pages, and reviews them', async () => {
    await show('/users?programme=sirtap');
    await addAna();
    await click(button('Add and go on editing'));
    expect(button('Add a user')).toHaveFocus();
    await click(nav().getByRole('link', { name: 'Channels' }));
    expect(where()).toBe(`${BASE}/channels?programme=sirtap`);
    expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
    await click(button('Change the channel orders'));
    type('Files stay (hours)', '72');
    await click(button('Add and review'));
    expect(posts()).toEqual([]);
    await click(button(/^Open the pull request/));
    expect(posts()[0].body.edits.map((e: any) => e.kind)).toEqual(['user.add', 'channel.change']);
  });
  it('keeps what was typed while the edits of before are reviewed', async () => {
    await show('/users?programme=sirtap');
    await addAna();
    await click(button('Add and go on editing'));
    await click(button('Add a user'));
    type('User name', 'bea');
    await click(button('Review and send'));
    expect(screen.queryByLabelText('User name')).not.toBeVisible();
    await click(button('Go on editing'));
    expect(screen.getByLabelText('User name')).toHaveValue('bea');
    expect(screen.getByLabelText('User name')).toBeVisible();
  });
  it.each<[AnswerName | 'timeout', RegExp]>([
    ['refused', /The mailbox would not accept|not accept/], ['changed', /changed/i], ['pending', /not merged yet|already|open/i], ['readerSends', /Only group:default\/backstage-admin/], ['timeout', /not known|did not/i],
  ])('keeps the edit when it is not opened (%s)', async (what, words) => {
    post = what;
    await show('/users?programme=sirtap');
    await addAna();
    await click(button('Open the pull request'));
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    expect(baskets.get(BASE).slots.sirtap.edits).toHaveLength(1);
    expect(text()).toContain('ana');
  });
});

describe('leaving with edits that are not sent', () => {
  beforeEach(async () => {
    await show('/users?programme=sirtap');
    await addAna();
    await click(button('Add and go on editing'));
  });
  it('goes to another page of the mailbox with them, and to every tab', async () => {
    for (const tab of ['Overview', 'Channels', 'Activity', 'Archive', 'Changes', 'Users']) {
      await click(nav().getByRole('link', { name: tab }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
    }
  });
  it.each(['cistest', 'Elsewhere'])('asks before %s', async name => {
    await click(screen.getByRole('link', { name }));
    const dialog = within(screen.getByRole('dialog'));
    await click(dialog.getByRole('button', { name: 'Stay' }));
    expect(where()).toBe(`${BASE}/users?programme=sirtap`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await click(screen.getByRole('link', { name }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: /Discard/ }));
    expect(where()).toBe(name === 'cistest' ? `${BASE}/users?programme=cistest` : '/elsewhere');
    expect(baskets.get(BASE).slots).toEqual({});
  });
});

describe('a form that is open', () => {
  it.each<[string, () => void]>([
    ['the backend says that git does not answer', () => { list = 'down'; }],
    ['nothing answers', () => { list = 'broken-down'; }],
  ])('stays with what was typed when %s, and goes on after it', async (_, fail) => {
    jest.useFakeTimers();
    await show('/users?programme=sirtap');
    await addAna();
    fail();
    await minute();
    expect(screen.getByLabelText('User name')).toHaveValue('ana');
    expect(button('Open the pull request')).toBeDisabled();
    list = 'good';
    await minute();
    expect(screen.getByLabelText('User name')).toHaveValue('ana');
    expect(button('Open the pull request')).toBeEnabled();
    await click(button('Cancel'));
    expect(button('Add a user')).toHaveFocus();
  });
  it('closes when another page or programme is opened, also with the button of the browser', async () => {
    await show('/users?programme=sirtap');
    await addAna();
    await act(async () => go(`${BASE}/channels?programme=sirtap`));
    expect(screen.queryByRole('region', { name: /Add a user/ })).toBeNull();
    await act(async () => go(`${BASE}/users?programme=sirtap`));
    expect(screen.queryByRole('region', { name: /Add a user/ })).toBeNull();
  });
});

describe('what git had, while it does not answer', () => {
  it('stays in the page, with no button', async () => {
    jest.useFakeTimers();
    await show('/users?programme=sirtap');
    list = 'down';
    await minute();
    expect(screen.getByText('The files in git cannot be read now')).toBeInTheDocument();
    expect(screen.getByText('m.lang', { selector: 'b' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a user' })).toBeNull();
  });
});

describe('the button of each form', () => {
  it.each([
    ['/channels', 'New channel', 'New channel of sirtap'], ['/channels', 'Change the channel orders', 'Change the channel orders'], ['/channels', 'Remove the channel orders', 'Remove the channel orders'],
    ['/channels', 'Add a member to orders', 'Add a member to orders'], ['/channels', 'What app-orders can do in orders', 'What app-orders can do in orders'], ['/channels', 'Take app-orders out of orders', 'Take app-orders out of orders'],
    ['/users', 'Add a user', 'Add a user of sirtap'], ['/users', 'Add a key to m.lang', 'Add a key to m.lang'], ['/users', 'Remove a key of j.perez', 'Remove a key of j.perez'], ['/users', 'Remove m.lang', 'Remove m.lang'],
    ['/archive', 'Change time and space', 'Change the archive of sirtap'], ['/archive', 'Change the key', 'Change the key of the archive of sirtap'], ['/archive', 'Change the key of the backup server', 'Change the key of the backup server of sirtap'],
    ['', 'Share the space', 'Share the space'], ['', 'Change the space', 'Share the space'], ['', 'Connect a programme', 'Connect a programme'],
  ])('%s: %s', async (tab, name, title) => {
    await show(`${tab}?programme=sirtap`);
    const it_ = button(name);
    expect(it_.id).not.toBe('');
    await click(it_);
    expect(screen.getByRole('region', { name: title })).toHaveFocus();
    if (title === 'Connect a programme') return;
    await click(button('Cancel'));
    expect(button(name)).toHaveFocus();
  });
  it('has one id each', async () => {
    for (const tab of ['', '/channels', '/users', '/archive']) {
      const page = await show(`${tab}?programme=sirtap`);
      const ids = screen.getAllByRole('button').map(b => b.id).filter(Boolean);
      expect(new Set(ids).size).toBe(ids.length);
      page.unmount();
    }
  });
  it('does not offer to take the only key of a user away', async () => {
    await show('/users?programme=sirtap');
    expect(screen.queryByRole('button', { name: 'Remove a key of m.lang' })).toBeNull();
  });
});

describe('who may not change it', () => {
  it.each<[AnswerName, string]>([['reader', 'Only the administrators of the platform can change the mailbox.'], ['readOnly', 'The console cannot write in git, so nobody can change the mailbox from here.']])('%s: no button of a change, and why, once', async (name, why) => {
    list = name;
    for (const tab of ['', '/channels', '/users', '/archive']) {
      const page = await show(`${tab}?programme=sirtap`);
      expect(screen.queryByRole('button', { name: /^(Add|Change|Remove|New|Share|Connect|Take|What)/ })).toBeNull();
      expect(screen.getAllByText(why)).toHaveLength(1);
      page.unmount();
    }
    await show('/changes');
    expect(await screen.findByText('The mailbox of nato/landing')).toBeInTheDocument();
    expect(screen.queryByText(why)).toBeNull();
    expect(screen.queryByRole('button', { name: /Go back/ })).toBeNull();
  });
  it('says nothing of it to who may', async () => {
    await show('/users?programme=sirtap');
    expect(text()).not.toMatch(/Only the administrators|cannot write in git/);
  });
});

describe('Changes', () => {
  it('counts what waits, and does not list it twice', async () => {
    list = 'waiting';
    await show('/users?programme=sirtap');
    expect(screen.getByText('console/mailbox-nato-landing-sirtap-mc1')).toBeInTheDocument();
    await click(nav().getByRole('link', { name: 'Changes, 1 waiting' }));
    await screen.findByText('The mailbox of nato/landing');
    expect(screen.queryByText('console/mailbox-nato-landing-sirtap-mc1')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Programme' })).toBeNull();
  });
  it('gives no number when it is not known', async () => {
    list = 'pullsDown';
    await show('/changes');
    expect(nav().getByRole('link', { name: 'Changes' })).toHaveTextContent(/^Changes$/);
  });
  it('is the way back when all the files were deleted', async () => {
    list = 'empty';
    history = 'brokenHistory';
    withHost = false;
    await show('/changes');
    const first = (await screen.findByText('The mailbox of nato/landing')).closest('li')!;
    expect(within(first).getByRole('button', { name: /zone\.json/ })).toBeEnabled();
  });
  it('is there for a mailbox without files', async () => {
    list = 'empty';
    history = 'emptyHistory';
    withHost = false;
    await show('/changes');
    expect(screen.getByRole('heading', { level: 1, name: 'Changes' })).toBeInTheDocument();
    expect(await screen.findByText('There are no files of this mailbox in git now')).toBeInTheDocument();
  });
});

describe('connecting a programme', () => {
  it('shows the steps in a mailbox that is new, with the address of the gateway, and leaves the focus alone', async () => {
    list = 'empty';
    withHost = false;
    await show('');
    expect(screen.getByRole('heading', { name: 'Nobody can use this mailbox yet' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Connect a programme' })).not.toHaveFocus();
    type('Programme', 'nuevo');
    expect(screen.getByText('sudo refresquito-backup mailbox setup nuevo --host 10.102.3.9 --user nuevo.archive-collector')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the gateway' })).toHaveAttribute('href', '/console/infrastructure/gateways/nato-landing-m2m');
    await click(button('Share the space'));
    expect(field('New programme')).toHaveValue('nuevo');
    type('Space of the new programme (GB)', '10');
    await click(button('Open the pull request'));
    expect(posts()[0].body).toEqual({ zone: 'nato', program: 'landing', part: 'zone', base: '', edits: [{ kind: 'space.set', limits_mb: { nuevo: 10000 } }] });
  });
  it('shows a reader only that nobody can use it', async () => {
    list = 'empty';
    withHost = false;
    reads = true;
    await show('');
    expect(screen.getByRole('heading', { name: 'Nobody can use this mailbox yet' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('starts the file of a programme in its own page', async () => {
    list = 'withNew';
    await show('');
    await click(button('Connect a programme'));
    expect(button('Start')).toBeDisabled();
    type('Programme', 'nuevo');
    await click(button('Start'));
    expect(where()).toBe(`${BASE}/archive?programme=nuevo`);
    expect(screen.getByRole('region', { name: 'Start the archive of nuevo' })).toHaveFocus();
    expect(nav().getByRole('link', { name: 'Users' })).toHaveAttribute('href', `${BASE}/users?programme=nuevo`);
  });
  it('asks first when another programme has edits', async () => {
    list = 'withNew';
    await show('/users?programme=sirtap');
    await addAna();
    await click(button('Add and go on editing'));
    await click(nav().getByRole('link', { name: 'Overview' }));
    await click(button('Connect a programme'));
    type('Programme', 'nuevo');
    await click(button('Start'));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: /Discard/ }));
    expect(where()).toBe(`${BASE}/archive?programme=nuevo`);
    expect(await screen.findByRole('region', { name: 'Start the archive of nuevo' })).toBeInTheDocument();
    expect(baskets.get(BASE).slots).toEqual({});
  });
});

it('is in Spanish when the console is', async () => {
  for (const tab of ['', '/channels', '/users', '/archive', '/changes']) {
    const page = await show(`${tab}?programme=sirtap`, 'es');
    expect(text()).not.toMatch(/mb[xf]\./);
    // the titles of the pull requests are in English
    expect(tab === '/changes' ? '' : text()).not.toMatch(/\b(Remove|Add|Change)\b/);
    page.unmount();
  }
});
