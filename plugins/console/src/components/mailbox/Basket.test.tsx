import type { Edit } from '@internal/backstage-plugin-mailbox-common';
import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { formParts, gitParts, KEYS, pgp } from '../../mailboxFormsFixture';
import { BasketBar, BasketProvider, baskets, BasketReview, type GitParts, useBasket } from './Basket';

const PATH = '/console/infrastructure/mailboxes/nato/landing';
const KEY: Edit = { kind: 'user.key.add', name: 'edge', key: KEYS.fresh };
const HOURS_BACK: Edit = { kind: 'channel.change', name: 'orders', keep_hours: 20 };
const HOURS: Edit = { kind: 'channel.change', name: 'orders', keep_hours: 80 };
const SPACE: Edit = { kind: 'space.set', limits_mb: { sirtap: 45000, cistest: 20000 } };
const ARCHIVE: Edit = { kind: 'archive.set', keep_days: 30, limit_gb: 100, outbox_mb: 5000, public_key: pgp('new'), collector_key: KEYS.fresh };
const PULL = { number: 12, title: 'console: x', url: 'https://github.com/x/pull/12', branch: 'console/mailbox-nato-landing-sirtap-1', created: '2026-12-31T10:00:00Z', part: 'sirtap' };

let taken: boolean | undefined;
let posts: Array<{ url: string; body: any }> = [];
let answer: () => Promise<Response>;
const reload = jest.fn();
let setGit: (g: GitParts | undefined) => void;
let setPulls: (p: Array<typeof PULL>) => void;

const Tools = () => {
  const b = useBasket();
  const at = useLocation();
  return (
    <>
      <output aria-label="address">{at.pathname + at.search}</output>
      <button onClick={() => b.add('sirtap', KEY)}>add key</button>
      <button onClick={() => b.add('sirtap', HOURS)}>add hours</button>
      <button onClick={() => b.add('sirtap', { kind: 'user.remove', name: 'core' })}>add shorter</button>
      <button onClick={() => { taken = b.add('cistest', { kind: 'channel.change', name: 'exchange', keep_hours: 80 }); }}>add to cistest</button>
      <output aria-label="sending">{b.sending ?? 'nothing'}</output>
      <button onClick={() => b.ask('sirtap', KEY)}>ask key</button>
      <button onClick={() => b.ask('zone', SPACE)}>ask space</button>
      <button onClick={() => b.ask('sirtap', ARCHIVE)}>ask archive</button>
      <button onClick={() => b.review('sirtap')}>open review</button>
      <Link to={`${PATH}/users?programme=sirtap`}>Users</Link>
      <Link to={`${PATH}?programme=cistest`}>cistest</Link>
      <Link to="/console/other">Other page</Link>
      <BasketBar />
      {b.reviewing ? <BasketReview /> : <p>the page</p>}
    </>
  );
};
const Page = ({ writable, first, waiting, pullsKnown }: { pullsKnown?: boolean; writable: boolean; first: GitParts | undefined; waiting: Array<typeof PULL> }) => {
  const [git, set] = useState(first);
  const [pulls, change] = useState(waiting);
  setGit = set;
  setPulls = change;
  return (
    <BasketProvider zone="nato" program="landing" path={PATH} parts={git} pulls={pulls} pullsKnown={pullsKnown} writable={writable} reload={reload}>
      <Tools />
    </BasketProvider>
  );
};
const show = ({ writable = true, git = gitParts() as GitParts | undefined, pulls = [] as Array<typeof PULL>, pullsKnown = undefined as boolean | undefined, twice = false } = {}) =>
  renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: async (url: any, init: any) => { posts.push({ url: String(url), body: JSON.parse(init.body) }); return answer(); } }]]}>
      {(twice ? ['page 1', 'page 2'] : ['page']).map(name => (
        <section key={name} aria-label={name}>
          <Page writable={writable} first={git} waiting={pulls} pullsKnown={pullsKnown} />
        </section>
      ))}
    </TestApiProvider>,
    { routeEntries: [`${PATH}?programme=sirtap`] },
  );
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const go = (name: string) => fireEvent.click(screen.getByRole('link', { name }));
const send = () => screen.getByRole('button', { name: 'Open the pull request' });
const address = () => screen.getByLabelText('address').textContent;
/** The file of sirtap as somebody else left it. */
const other = (): GitParts => {
  const parts = formParts();
  parts.sirtap.channels!.orders.keep_hours = 24;
  return { ...gitParts(parts), sirtap: { file: parts.sirtap, rev: 'sirtap-2' } };
};

beforeEach(() => {
  posts = [];
  baskets.clear();
  reload.mockReset();
  answer = async () => new Response(JSON.stringify({ message: 'ok', pull: { number: 12, url: PULL.url } }));
});

it('keeps the edits while the tab changes, and sends them in one pull request', async () => {
  await show();
  click('add key');
  expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
  click('add hours');
  go('Users');
  expect(address()).toBe(`${PATH}/users?programme=sirtap`);
  expect(screen.getByText('2 edits of sirtap not sent yet.')).toBeInTheDocument();
  click('Review and send');
  expect(screen.getByText('[new key] nato/landing sirtap: 2 changes')).toBeInTheDocument();
  expect(screen.getByText('Whoever has the new key of edge can send in orders')).toBeInTheDocument();
  fireEvent.click(send());
  expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /^See pull request #12/ })).toHaveAttribute('href', PULL.url);
  expect(posts).toEqual([{ url: 'http://b/api/cluster/infra/mailboxes', body: { zone: 'nato', program: 'landing', part: 'sirtap', base: 'sirtap-1', edits: [KEY, HOURS] } }]);
  expect(screen.queryByText(/not sent yet/)).toBeNull();
  expect(screen.getByText('the page')).toBeInTheDocument();
  expect(reload).toHaveBeenCalled();
});

it('sends one edit at once', async () => {
  await show();
  click('ask key');
  expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
  expect(posts.map(p => p.body)).toEqual([{ zone: 'nato', program: 'landing', part: 'sirtap', base: 'sirtap-1', edits: [KEY] }]);
});

it('with edits before it, it goes to the review and sends nothing', async () => {
  await show();
  click('add hours');
  click('ask key');
  expect(screen.getByRole('region', { name: 'Review and send' })).toBeInTheDocument();
  expect(posts).toEqual([]);
});

it('sends the space alone, with the basket of a programme untouched', async () => {
  await show();
  click('add key');
  click('ask space');
  expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
  expect(posts.map(p => p.body)).toEqual([{ zone: 'nato', program: 'landing', part: 'zone', base: 'zone-1', edits: [SPACE] }]);
  expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
});

it('the base of a new file is empty', async () => {
  const git = gitParts();
  delete git.sirtap;
  await show({ git });
  click('ask key');
  // the user is not there: nothing is sent, and it is said
  expect(screen.getByRole('alert')).toHaveTextContent('The user edge is not there');
  expect(send()).toBeDisabled();
  expect(posts).toEqual([]);
  expect(baskets.get(PATH).slots.sirtap.base).toBe('');
});

describe('taking out', () => {
  it('takes one out, and the last one closes the review', async () => {
    await show();
    click('add key');
    click('add hours');
    click('Review and send');
    click('Take out: Add a key to edge');
    expect(screen.queryByText('Add a key to edge')).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.edits).toEqual([HOURS]);
  });
  it('asks before it takes out also what needs it', async () => {
    baskets.update(PATH, { slots: { sirtap: { base: 'sirtap-1', file: formParts().sirtap, edits: [{ kind: 'user.add', name: 'ana', keys: [KEYS.fresh] }, { kind: 'member.set', channel: 'orders', name: 'ana', permission: 'r' }] } } });
    await show();
    click('Review and send');
    click('Take out: Add ana');
    expect(screen.getByText('These need it and are taken out too: ana in orders')).toBeInTheDocument();
    click('Keep them');
    expect(screen.getByText('Add ana')).toBeInTheDocument();
    click('Take out: Add ana');
    click('Take them all out');
    expect(screen.getByText('the page')).toBeInTheDocument();
    expect(screen.queryByText(/not sent yet/)).toBeNull();
  });
});

describe('when it cannot be sent', () => {
  it('keeps the edits when the network fails', async () => {
    answer = async () => { throw new TypeError('Failed to fetch'); };
    await show();
    click('ask key');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The console did not get an answer');
    expect(alert).toHaveTextContent('Your edits are still here.');
    expect(reload).toHaveBeenCalled();
    answer = async () => new Response('{"message":"ok","pull":{"number":13,"url":"https://github.com/x/pull/13"}}');
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #13 opened/)).toBeInTheDocument();
    expect(posts.map(p => p.body.edits)).toEqual([[KEY], [KEY]]);
  });
  it('says what the backend answers', async () => {
    answer = async () => new Response('{"error":"The file has problems."}', { status: 400 });
    await show();
    click('ask key');
    expect(await screen.findByRole('alert')).toHaveTextContent('The file has problems.');
    expect(screen.getByText('Add a key to edge')).toBeInTheDocument();
  });
  it.each<[string, object, RegExp]>([
    ['changed', {}, /Look at your edits again and send them/], ['pending', {}, /When it is accepted or cancelled, send yours/], ['noSpace', {}, /Share the space first/], ['noProgramme', {}, /is not in this zone/], ['noMailbox', {}, /Create it first in the Marketplace/],
    ['request', {}, /Reload the page/], ['tooLarge', {}, /would be too large together/], ['unread', {}, /Go back to a good version/], ['same', {}, /Git already has this/],
    ['edit', { index: 0, problem: { key: 'edit.noUser', vars: { name: 'edge' } } }, /Take it out.*Add a key to edge: The user edge is not there/],
    ['problems', { problems: { sirtap: [{ key: 'limits.over', vars: { programme: 'sirtap', total: 95000, limit: 40000 } }] } }, /would not accept.*take 95 GB, and it has 40 GB/],
    ['of the future', {}, /in the words of the backend/],
  ])('words the refusal "%s", and keeps the edits', async (code, more, text) => {
    answer = async () => new Response(JSON.stringify({ code, error: 'in the words of the backend', ...more }), { status: 400 });
    await show();
    click('ask key');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveTextContent('Your edits are still here.');
    expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
    expect(send()).toBeEnabled();
  });
  it.each(['sirtap', 'zone'])('sends nothing while the file of %s cannot be read', async part => {
    await show({ git: { ...gitParts(), [part]: { rev: 'x', unread: true } } });
    click('ask key');
    expect(screen.getByText(/cannot be read. Go back to a good version/)).toBeInTheDocument();
    expect(send()).toBeDisabled();
    expect(posts).toEqual([]);
  });
  it('does not take a file that cannot be read for a new one', async () => {
    await show({ git: { ...gitParts(), sirtap: { rev: 'x', unread: true } } });
    click('ask archive');
    expect(send()).toBeDisabled();
    expect(posts).toEqual([]);
  });
  it('gives no cause for what the backend cannot know now', async () => {
    answer = async () => new Response('{"error":"some cause"}', { status: 502 });
    await show();
    click('ask key');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Try again later. Your edits are still here.');
    expect(alert).not.toHaveTextContent('some cause');
    expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
  });
  it('can look again after a refusal', async () => {
    answer = async () => new Response('{"code":"changed","error":"x"}', { status: 409 });
    await show();
    click('ask key');
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody changed the files of the mailbox at the same time');
    expect(screen.getByRole('alert')).not.toHaveTextContent('minute');
    reload.mockReset();
    click('Look again');
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it.each<[string, () => Response]>([
    ['a 200 without a pull request', () => new Response('{"message":"ok"}')],
    ['a 200 with a pull request without its number', () => new Response('{"pull":{}}')],
    ['a 200 that is not of the backend', () => new Response('<html>')],
    ['a 502 of somebody in the middle', () => new Response('<html>', { status: 502 })],
    ['a 500 with an error of Backstage', () => new Response('{"error":{"name":"Error","message":"socket hang up"}}', { status: 500 })],
  ])('%s: it is not known whether it was opened', async (_, what) => {
    answer = async () => what();
    await show();
    click('ask key');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('It may have been opened or not');
    expect(alert).not.toHaveTextContent('was not opened');
    expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
    expect(screen.queryByText(/Pull request #/)).toBeNull();
  });
  it.each<[string, () => Response, string]>([
    ['a refusal', () => new Response('{"code":"noSpace","error":"x"}', { status: 400 }), 'It was not opened.'],
    ['something that cannot be known now', () => new Response('{"error":"x"}', { status: 502 }), 'It was not opened.'],
    ['a 504', () => new Response('<html>', { status: 504 }), 'It may have been opened or not: review it.'],
  ])('with the review closed, the bar tells how it ended: %s', async (_, what, said) => {
    answer = async () => what();
    await show();
    click('ask key');
    await screen.findByRole('alert');
    click('Go on editing');
    const bar = () => screen.getByRole('region', { name: 'Edits not sent: sirtap' });
    expect(bar()).toHaveTextContent(said);
    expect(bar()).not.toHaveTextContent('Nothing changes until');
    // the bar of another programme does not say it, and does not make it forgotten
    click('add to cistest');
    expect(screen.getByRole('region', { name: 'Edits not sent: cistest' })).toHaveTextContent('Nothing changes until you ask for it.');
    expect(bar()).toHaveTextContent(said);
  });
  it('one more edit does not make forgotten that the last request may have been opened', async () => {
    answer = async () => new Response('<html>', { status: 504 });
    await show();
    click('ask key');
    await screen.findByRole('alert');
    click('add hours');
    click('Go on editing');
    expect(screen.getByRole('region', { name: 'Edits not sent: sirtap' })).toHaveTextContent('It may have been opened or not');
  });
  it.each<[string, unknown]>([['a text', 'bad'], ['nothing', null], ['a list of nothing', [null]], ['a list of texts', ['bad']]])('problems that are %s do not leave it sending', async (_, bad) => {
    answer = async () => new Response(JSON.stringify({ code: 'problems', error: 'x', problems: { sirtap: bad } }), { status: 400 });
    await show();
    click('ask key');
    expect(await screen.findByRole('alert')).toHaveTextContent('The pull request was not opened');
    expect(screen.getByLabelText('sending')).toHaveTextContent('nothing');
    expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
    expect(send()).toBeEnabled();
  });
  it('has words for edits that are too large to send', async () => {
    answer = async () => new Response('{"error":{"name":"PayloadTooLargeError","message":"request entity too large"}}', { status: 413 });
    await show();
    click('ask key');
    expect(await screen.findByRole('alert')).toHaveTextContent('These edits are too large to send together. Take some out');
  });
  it('names the file that cannot be read', async () => {
    answer = async () => new Response('{"code":"unread","error":"x"}', { status: 400 });
    reload.mockImplementation(() => setGit({ ...gitParts(), cistest: { rev: 'x', unread: true } }));
    await show();
    click('ask space');
    expect(await screen.findByText('Cannot be read: cistest.json')).toBeInTheDocument();
  });
  it('takes no edit while another one is being sent, and says it', async () => {
    let done: (r: Response) => void = () => undefined;
    answer = () => new Promise(r => { done = r; });
    baskets.update(PATH, { slots: { cistest: { base: 'cistest-1', file: formParts().cistest, edits: [{ kind: 'channel.change', name: 'exchange', keep_hours: 90 }] } } });
    await show();
    click('ask key');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(screen.getByLabelText('sending')).toHaveTextContent('sirtap');
    click('add to cistest');
    expect(taken).toBe(false);
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(screen.getByText('The change of sirtap is being sent.')).toBeInTheDocument();
    for (const b of screen.getAllByRole('button', { name: 'Discard' })) expect(b).toBeDisabled();
    go('Other page');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard them' })).toBeDisabled();
    expect(screen.getByRole('dialog')).toHaveTextContent('The change of sirtap is being sent.');
    done(new Response('{"pull":{"number":12,"url":"https://github.com/x/pull/12"}}'));
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect(screen.getByLabelText('sending')).toHaveTextContent('nothing');
    click('Stay');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    click('add to cistest');
    expect(taken).toBe(true);
  });
  it('says that it is not known whether another change waits, and lets send', async () => {
    await show({ pullsKnown: false });
    click('add key');
    click('Review and send');
    expect(screen.getByText(/It is not known whether another change of this file waits/)).toBeInTheDocument();
    expect(send()).toBeEnabled();
  });
  it('says nothing of that when it is known', async () => {
    await show({ pullsKnown: true });
    click('add key');
    click('Review and send');
    expect(screen.queryByText(/It is not known whether/)).toBeNull();
    expect(screen.getByText('A user who was there gets a new key')).toBeInTheDocument();
  });
  it('does not send twice', async () => {
    let done: (r: Response) => void = () => undefined;
    answer = () => new Promise(r => { done = r; });
    await show();
    click('ask key');
    await waitFor(() => expect(posts).toHaveLength(1));
    const busy = screen.getByRole('button', { name: 'Opening the pull request…' });
    expect(busy).toBeDisabled();
    expect(screen.getByRole('button', { name: /Take out/ })).toBeDisabled();
    fireEvent.click(busy);
    done(new Response('{"pull":{"number":12,"url":"https://github.com/x/pull/12"}}'));
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
  });
  it('waits while another change of the file is open, and keeps the edits', async () => {
    await show({ pulls: [PULL] });
    click('ask key');
    expect(screen.getByRole('alert')).toHaveTextContent('Another change of this file waits for approval');
    expect(within(screen.getByRole('alert')).getByRole('link', { name: /^See pull request #12/ })).toBeInTheDocument();
    expect(send()).toBeDisabled();
    expect(posts).toEqual([]);
    await waitFor(() => setPulls([]));
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
  });
  it('the pull request of the space stops only the space', async () => {
    await show({ pulls: [{ ...PULL, part: 'zone' }] });
    click('ask key');
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
  });
});

describe('when the file changed meanwhile', () => {
  it('says it, puts the edits on the file of now, and sends only when told', async () => {
    answer = async () => new Response('{"error":"Somebody changed this file."}', { status: 409 });
    reload.mockImplementation(() => setGit(other()));
    await show();
    click('ask key');
    expect(await screen.findByText('Somebody changed this file while you were editing')).toBeInTheDocument();
    expect(send()).toBeDisabled();
    click('Put my edits on the file of now');
    expect(screen.getByText(/Your edits are now on the file of today/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    answer = async () => new Response('{"pull":{"number":14,"url":"https://github.com/x/pull/14"}}');
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #14 opened/)).toBeInTheDocument();
    expect(posts[1].body).toMatchObject({ base: 'sirtap-2', edits: [KEY] });
  });
  it('says which edits could not stay', async () => {
    await show();
    click('add key');
    click('add hours');
    const next = other();
    delete (next.sirtap.file as any).users.edge;
    delete (next.sirtap.file as any).channels.orders.members.edge;
    await waitFor(() => setGit(next));
    click('Review and send');
    click('Put my edits on the file of now');
    expect(screen.getByText('These could not be done any more and are out: Add a key to edge')).toBeInTheDocument();
    expect(screen.getByText('Files stay in orders: from 24 to 80 hours')).toBeInTheDocument();
  });
  it('shows what was lost also when nothing is left', async () => {
    await show();
    click('add key');
    const next = other();
    delete (next.sirtap.file as any).users.edge;
    delete (next.sirtap.file as any).channels.orders.members.edge;
    await waitFor(() => setGit(next));
    click('Review and send');
    click('Put my edits on the file of now');
    expect(screen.getByText('the page')).toBeInTheDocument();
    expect(screen.getByText('These could not be done any more and are out: Add a key to edge')).toBeInTheDocument();
    click('Understood');
    expect(screen.queryByText(/could not be done any more/)).toBeNull();
  });
  it('asks again when the files would now go sooner than in the new file', async () => {
    baskets.update(PATH, { slots: { sirtap: { base: 'sirtap-1', file: formParts().sirtap, edits: [HOURS_BACK] } } });
    await show();
    await waitFor(() => setGit(other()));
    click('Review and send');
    click('Put my edits on the file of now');
    expect(send()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I understand that files already in orders are deleted sooner' }));
    expect(send()).toBeEnabled();
  });
  it('asks nothing of an edit that was taken out after it was accepted', async () => {
    await show();
    click('add key');
    click('add hours');
    const next = other();
    (next.sirtap.file as any).channels.orders.keep_hours = 100;
    await waitFor(() => setGit(next));
    click('Review and send');
    click('Put my edits on the file of now');
    fireEvent.click(screen.getByRole('checkbox', { name: /deleted sooner/ }));
    click('Take out: Change the channel orders');
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect(posts[0].body.edits).toEqual([KEY]);
  });
  it('leaves the focus in the review', async () => {
    await show();
    click('add key');
    await waitFor(() => setGit(other()));
    click('Review and send');
    screen.getByRole('button', { name: 'Put my edits on the file of now' }).focus();
    click('Put my edits on the file of now');
    expect(screen.getByRole('region', { name: 'Review and send' })).toHaveFocus();
  });
  it('is not a change that git does not answer', async () => {
    await show();
    click('add key');
    await waitFor(() => setGit(undefined));
    click('Review and send');
    expect(screen.queryByText(/Somebody changed this file/)).toBeNull();
    expect(screen.queryByText(/has no space|cannot be sent as it is/)).toBeNull();
    expect(screen.getByText('Add a key to edge')).toBeInTheDocument();
    expect(send()).toBeDisabled();
  });
});

describe('a request that is on its way', () => {
  let done: (r: Response) => void;
  const opened = () => new Response('{"pull":{"number":12,"url":"https://github.com/x/pull/12"}}');
  const start = async (page: Awaited<ReturnType<typeof show>>) => {
    answer = () => new Promise(r => { done = r; });
    click('ask key');
    await waitFor(() => expect(posts).toHaveLength(1));
    return page;
  };
  it('is still on its way when the page is left and opened again, and loses nothing', async () => {
    const { unmount } = await start(await show());
    unmount();
    await show();
    expect(screen.getByLabelText('sending')).toHaveTextContent('sirtap');
    expect(screen.getByText('The change of sirtap is being sent.')).toBeInTheDocument();
    click('add to cistest');
    expect(taken).toBe(false);
    reload.mockReset();
    done(opened());
    expect(await screen.findByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/not sent yet/)).toBeNull();
    click('add to cistest');
    expect(taken).toBe(true);
    answer = async () => new Response('{"pull":{"number":13,"url":"https://github.com/x/pull/13"}}');
    click('ask space');
    expect(await screen.findByText(/Pull request #13 opened/)).toBeInTheDocument();
    expect(posts.map(p => p.body.part)).toEqual(['sirtap', 'zone']);
    expect(screen.getByText('1 edit of cistest not sent yet.')).toBeInTheDocument();
  });
  it('that is refused says so in the page that was opened again', async () => {
    const { unmount } = await start(await show());
    unmount();
    await show();
    done(new Response('{"code":"noSpace","error":"x"}', { status: 400 }));
    await waitFor(() => expect(screen.getByLabelText('sending')).toHaveTextContent('nothing'));
    click('Review and send');
    expect(screen.getByRole('alert')).toHaveTextContent('Share the space first');
  });
  it('that ends while no page is open is told by the next one, once', async () => {
    const { unmount } = await start(await show());
    unmount();
    done(opened());
    await waitFor(() => expect(baskets.get(PATH).sending).toBeUndefined());
    const again = await show();
    expect(screen.getByText(/Pull request #12 opened/)).toBeInTheDocument();
    again.unmount();
    await show();
    expect(screen.queryByText(/Pull request #12 opened/)).toBeNull();
  });
  it('is the same for two pages of the mailbox', async () => {
    answer = () => new Promise(r => { done = r; });
    await show({ twice: true });
    const [one, two] = ['page 1', 'page 2'].map(name => within(screen.getByRole('region', { name })));
    fireEvent.click(one.getByRole('button', { name: 'add to cistest' }));
    expect(two.getByText('1 edit of cistest not sent yet.')).toBeInTheDocument();
    fireEvent.click(two.getByRole('button', { name: 'ask key' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(one.getByLabelText('sending')).toHaveTextContent('sirtap');
    fireEvent.click(one.getByRole('button', { name: 'ask space' }));
    expect(posts).toHaveLength(1);
    // a review of the same edits closes in both when they leave
    fireEvent.click(one.getByRole('button', { name: 'open review' }));
    expect(one.getByRole('region', { name: 'Review and send' })).toBeInTheDocument();
    done(opened());
    expect(await one.findByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect(two.getByText(/Pull request #12 opened/)).toBeInTheDocument();
    expect([one, two].map(p => p.getByText('the page'))).toHaveLength(2);
    expect(one.getByText('1 edit of cistest not sent yet.')).toBeInTheDocument();
  });
  it('that was forgotten changes nothing when it ends', async () => {
    const { unmount } = await start(await show());
    unmount();
    baskets.clear();
    done(opened());
    await new Promise(r => { setTimeout(r, 20); });
    expect(baskets.get(PATH)).toEqual({ slots: {} });
  });
});

describe('leaving with edits', () => {
  it.each([['cistest', `${PATH}?programme=cistest`], ['Other page', '/console/other']])('to %s asks first', async (link, to) => {
    await show();
    click('add key');
    go(link);
    expect(address()).toBe(`${PATH}?programme=sirtap`);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
    go(link);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard them' }));
    await waitFor(() => expect(address()).toBe(to));
    expect(baskets.get(PATH).slots.sirtap).toBeUndefined();
  });
  it('asks nothing without edits', async () => {
    await show();
    go('Other page');
    expect(address()).toBe('/console/other');
  });
  it('discards only when told', async () => {
    await show();
    click('add key');
    click('Discard');
    click('Discard them');
    await waitFor(() => expect(screen.queryByText(/not sent yet/)).toBeNull());
  });
  it('the browser asks before the page is closed', async () => {
    const closes = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    await show();
    expect(closes()).toBe(false);
    click('add key');
    expect(closes()).toBe(true);
  });
  it('has them again after Back and forth', async () => {
    const { unmount } = await show();
    click('add key');
    unmount();
    await show();
    expect(screen.getByText('1 edit of sirtap not sent yet.')).toBeInTheDocument();
  });
  it('closes the review when a tab is chosen', async () => {
    await show();
    click('add key');
    click('Review and send');
    go('Users');
    expect(screen.getByText('the page')).toBeInTheDocument();
  });
});

it('a reader has no basket', async () => {
  baskets.update(PATH, { slots: { sirtap: { base: 'sirtap-1', file: formParts().sirtap, edits: [KEY] } } });
  await show({ writable: false });
  click('ask key');
  click('open review');
  expect(screen.queryByText(/not sent yet/)).toBeNull();
  expect(screen.queryByRole('region', { name: 'Review and send' })).toBeNull();
  expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
  expect(posts).toEqual([]);
});

it('a file that is smaller and still too large can be sent, and the review says that the host refuses it', async () => {
  const parts = formParts();
  parts.sirtap.users!.edge.keys.push(`${KEYS.other} ${'x'.repeat(300_000)}`);
  await show({ git: gitParts(parts) });
  click('add shorter');
  click('open review');
  expect(screen.getByText('The file is still over 256 KB: the host refuses it, and goes on with its last good one, until it is smaller')).toBeInTheDocument();
  expect(send()).toBeEnabled();
});
