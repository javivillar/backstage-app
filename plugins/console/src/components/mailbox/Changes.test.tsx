import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import type { Edit } from '@internal/backstage-plugin-mailbox-common';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { gitParts, KEYS } from '../../mailboxFormsFixture';
import type { ChangePull } from '../../pulls';
import { BasketBar, BasketProvider, baskets, BasketReview, useBasket } from './Basket';
import { Changes, type History, type Version } from './Changes';

const PATH = '/console/infrastructure/mailboxes/nato/landing';
const HISTORY = '/infra/mailboxes/nato/landing/history';
const KEY: Edit = { kind: 'user.key.add', name: 'edge', key: KEYS.fresh };
const sha = (c: string) => c.repeat(40);
const gh = (n: number) => ({ number: n, url: `https://github.com/x/pull/${n}` });
const versions = (): Version[] => [
  { sha: sha('c'), at: '2026-12-30T10:00:00Z', title: 'nato/landing sirtap: Remove the user edge', by: 'ana', pull: gh(249), parts: ['sirtap'], now: ['sirtap'] },
  { sha: sha('b'), at: '2026-12-29T10:00:00Z', title: '[new user] nato/landing: two files', by: 'bruno', pull: gh(240), parts: ['sirtap', 'zone'], now: ['zone'] },
  { sha: sha('a'), at: '2026-12-28T10:00:00Z', title: 'First files', parts: ['zone'], now: ['zone'] },
];
const open: ChangePull = { ...gh(250), title: '[can send] nato/landing sirtap: Let core send', branch: 'console/mailbox-nato-landing-sirtap-1', created: '2026-12-31T10:00:00Z', by: 'bruno', state: 'ready', cancel: true };
const PREVIEW = { title: '[new user] [new key] [can send] [archive key] nato/landing sirtap: Restore the file of bbbbbbb', marks: ['new user', 'new key', 'can send', 'archive key'], changes: ['- New user `edge`: SHA256:abc', '- `edge` can send in `orders`'], base: 'sirtap-1' };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let history: () => Promise<Response>;
let preview: () => Promise<Response>;
let restore: () => Promise<Response>;
let pulls: ChangePull[];
let asked: string[];
let posts: Array<{ url: string; body: any }>;
const reload = jest.fn();
const fetchFake = async (input: any, init?: RequestInit) => {
  const url = String(input).replace('http://b/api/cluster', '');
  if (init?.method === 'POST') {
    posts.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes('/cancel')) { pulls = []; return json({ ok: true }); }
    return restore();
  }
  asked.push(url);
  if (url.startsWith('/pulls')) return json({ pulls });
  return url === HISTORY ? history() : preview();
};
const Pages = ({ answer }: { answer: any }) => {
  const b = useBasket();
  return (
    <>
      <h1>Changes</h1>
      <button onClick={() => b.add('sirtap', KEY)}>add key</button>
      <BasketBar />
      {b.reviewing ? <BasketReview /> : <Changes zone="nato" program="landing" answer={answer} />}
    </>
  );
};
const show = ({ allowed = true, writable = true, pullsKnown = true, known = true, waiting = [] as string[], lang = undefined as 'es' | undefined, on = true } = {}) => {
  const answer = on ? { mailboxes: [], known, allowed, writable, pullsKnown } : undefined;
  return renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <I18nProvider forced={lang}>
        <BasketProvider zone="nato" program="landing" path={PATH} parts={gitParts()} pulls={waiting.map(part => ({ ...open, part }))} writable={on && allowed && writable} reload={reload}>
          <Pages answer={answer} />
        </BasketProvider>
      </I18nProvider>
    </TestApiProvider>,
    { routeEntries: [`${PATH}/changes`] },
  );
};
const list = async () => within(await screen.findByRole('list', { name: 'Versions in git' }));
const items = async () => (await list()).getAllByRole('listitem').filter(li => li.id.startsWith('mbv-'));
const back = (part: string, short: string) => screen.findByRole('button', { name: `Go back to this version of ${part}: ${short}` });
const panel = () => screen.findByRole('region', { name: 'Go back to a version' });
const send = () => screen.getByRole('button', { name: 'Open the pull request' });
const openPanel = async () => {
  const button = await back('sirtap.json', 'bbbbbbb');
  // as a browser does
  button.focus();
  fireEvent.click(button);
  await panel();
  await screen.findByText(PREVIEW.title);
};

beforeEach(() => {
  baskets.clear();
  reload.mockReset();
  asked = [];
  posts = [];
  pulls = [];
  history = async () => json({ known: true, versions: versions() });
  preview = async () => json(PREVIEW);
  restore = async () => json({ message: 'ok', pull: gh(251) });
});

describe('the list', () => {
  it('has the open pull requests before the versions, and only of this mailbox', async () => {
    pulls = [open, { ...open, number: 9, title: 'of another mailbox', branch: 'console/mailbox-occar-landing-sirtap-1' }];
    await show();
    const first = await screen.findByText(open.title);
    expect(first.compareDocumentPosition(await screen.findByText('First files'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByText('of another mailbox')).toBeNull();
    expect(asked).toContain('/pulls?repo=infra');
  });
  it('cancels one, and reads the mailbox again', async () => {
    pulls = [open];
    await show();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(posts.map(p => p.url)).toEqual(['/pulls/250/cancel?repo=infra']);
  });
  it('says what, who, when, which files and the pull request, newest first', async () => {
    await show();
    const [c, b, a] = await items();
    expect(c).toHaveTextContent('nato/landing sirtap: Remove the user edge');
    expect(c).toHaveTextContent('Asked by ana');
    expect(c).toHaveTextContent('Dec 30, 2026');
    expect(within(c).getByRole('link', { name: /^See pull request #249/ })).toHaveAttribute('href', gh(249).url);
    expect(b).toHaveTextContent('sirtap.json');
    expect(b).toHaveTextContent('zone.json');
    // nobody is made up for one that was made by hand
    expect(a.textContent).not.toMatch(/Asked by/);
    expect(a).toHaveTextContent('Commit aaaaaaa, not of a pull request');
    expect(within(a).queryByRole('link')).toBeNull();
  });
  it('says which ones are the same as now, also two with the same, and offers nothing for them', async () => {
    await show();
    const [c, b, a] = await items();
    expect(c).toHaveTextContent('sirtap.jsonSame as now');
    expect(b).toHaveTextContent('zone.jsonSame as now');
    expect(a).toHaveTextContent('zone.jsonSame as now');
    expect(screen.getAllByRole('button', { name: /^Go back to this version/ })).toHaveLength(1);
    expect(within(b).getByRole('button', { name: 'Go back to this version of sirtap.json: bbbbbbb' })).toBeInTheDocument();
  });
  it('writes names as text', async () => {
    history = async () => json({ known: true, versions: [{ ...versions()[0], title: '<img src=x> [a](http://x)', by: '<b>x</b>' }] });
    await show();
    expect(await screen.findByText('<img src=x> [a](http://x)')).toBeInTheDocument();
    expect(document.querySelector('img[src=x]')).toBeNull();
  });
  it('without any version says so, and it is not an error', async () => {
    history = async () => json({ known: true, versions: [] });
    await show();
    expect(await screen.findByText('No version yet')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/not known/i)).toBeNull();
  });
  it('says that a version removed a file, and does not offer to go back to it', async () => {
    history = async () => json({ known: true, versions: [{ ...versions()[1], now: [], gone: ['sirtap'] }] });
    await show();
    const [b] = await items();
    expect(b).toHaveTextContent('sirtap.jsonThis change removed the file');
    expect(within(b).getAllByRole('button').map(x => x.getAttribute('aria-label'))).toEqual(['Go back to this version of zone.json: bbbbbbb']);
  });
  it('a mailbox without a folder in git (404) has no version, and it is not an error', async () => {
    history = async () => json({ error: 'There is no such mailbox' }, 404);
    await show();
    expect(await screen.findByText('There are no files of this mailbox in git now')).toBeInTheDocument();
    expect(screen.queryByText(/not known/)).toBeNull();
  });
  it('tells apart two commits of one pull request', async () => {
    history = async () => json({ known: true, versions: ['c', 'b'].map(x => ({ ...versions()[0], sha: sha(x), now: x === 'c' ? ['sirtap'] : [] })) });
    await show();
    const [c, b] = await items();
    expect(c).toHaveTextContent('Commit ccccccc');
    expect(b).toHaveTextContent('Commit bbbbbbb');
    expect(within(b).getByRole('button')).toBeInTheDocument();
  });
  it.each<[string, () => Promise<Response>]>([
    ['known: false', async () => json({ known: false })], ['an error', async () => json({ error: 'x' }, 502)], ['no answer', async () => { throw new TypeError('x'); }], ['a 404 of Backstage', async () => json({ error: { name: 'NotFoundError', message: 'x' } }, 404)], ['a 404 of somebody in the middle', async () => new Response('<html>', { status: 404 })], ['an answer that is not a history', async () => json({ known: true })],
  ])('%s: the versions are not known, and can be asked for again', async (_, what) => {
    history = what;
    await show();
    expect(await screen.findByText('The versions are not known now')).toBeInTheDocument();
    expect(screen.queryByText('No version yet')).toBeNull();
    history = async () => json({ known: true, versions: versions() });
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    expect(await screen.findByText('First files')).toBeInTheDocument();
  });
  it('says when there are older ones that are not here, and only then', async () => {
    history = async () => json({ known: true, versions: versions(), cut: true } as History);
    const { unmount } = await show();
    expect(await screen.findByText(/There are older versions/)).toBeInTheDocument();
    unmount();
    history = async () => json({ known: true, versions: versions() });
    await show();
    await items();
    expect(screen.queryByText(/There are older versions/)).toBeNull();
  });
  it.each([[{ pullsKnown: false }], [{ known: false }], [{ on: false }]])('says that the open pull requests are not known: %j', async o => {
    await show(o);
    expect(await screen.findByText(/not known now which pull requests are open/)).toBeInTheDocument();
  });
  it.each<[object, RegExp]>([
    [{ allowed: false }, /Only the administrators of the platform/], [{ writable: false }, /The console cannot write in git/], [{ on: false }, /not known now whether you may/],
  ])('without the button says why: %j', async (o, why) => {
    await show(o);
    expect(await screen.findByText('First files')).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Go back/ })).toBeNull();
  });
  it('git that cannot be read says nothing of what this person may do', async () => {
    const { unmount } = await show({ known: false });
    expect(await back('sirtap.json', 'bbbbbbb')).toBeInTheDocument();
    expect(screen.queryByText(/whether you may/)).toBeNull();
    unmount();
    await show({ known: false, allowed: false });
    expect(await screen.findByText(/Only the administrators of the platform/)).toBeInTheDocument();
  });
  it.each<[string, () => Response]>([['versions', () => json({ known: true, versions: [versions()[2]] })], ['an error', () => json({ error: 'x' }, 502)]])('an answer that comes late does not take the place of a newer one: %s', async (_, late) => {
    pulls = [open];
    let first: (x: Response) => void = () => {};
    history = () => new Promise(done => { first = done; });
    await show();
    await waitFor(() => expect(asked).toContain(HISTORY));
    history = async () => json({ known: true, versions: versions() });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText(versions()[0].title)).toBeInTheDocument();
    await act(async () => { first(late()); await new Promise(done => { setTimeout(done, 20); }); });
    expect(screen.getByText(versions()[0].title)).toBeInTheDocument();
    expect(screen.queryByText(/read some time ago/)).toBeNull();
  });
  it('speaks Spanish', async () => {
    await show({ lang: 'es', allowed: false });
    expect(await screen.findByRole('list', { name: 'Versiones en git' })).toBeInTheDocument();
    expect(screen.getByText(/Solo los administradores de la plataforma/)).toBeInTheDocument();
  });
});

describe('going back', () => {
  it('asks what it would do, says it in plain words, and only then sends', async () => {
    await show();
    await openPanel();
    expect(asked).toContain(`${HISTORY}/${sha('b')}?part=sirtap`);
    expect(posts).toEqual([]);
    const p = await panel();
    expect(p).toHaveFocus();
    expect(p).toHaveTextContent('Somebody gets access back');
    expect(p).toHaveTextContent('Somebody who was taken out can sign in to the mailbox again');
    expect(p).toHaveTextContent('A key that was taken out opens the mailbox again');
    expect(p).toHaveTextContent('Somebody can send again in a channel where they cannot now');
    expect(p).toHaveTextContent('The archive goes back to the keys of that version');
    expect(p).toHaveTextContent('New user edge: SHA256:abc');
    expect(p).toHaveTextContent('edge can send in orders');
    expect(p).toHaveTextContent('configuration/mailboxes/nato-landing/sirtap.json');
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #251 opened/)).toBeInTheDocument();
    expect(posts).toEqual([{ url: '/infra/mailboxes/restore', body: { zone: 'nato', program: 'landing', part: 'sirtap', base: 'sirtap-1', commit: sha('b') } }]);
    expect(screen.queryByRole('region', { name: 'Go back to a version' })).toBeNull();
    expect(reload).toHaveBeenCalled();
    expect(await back('sirtap.json', 'bbbbbbb')).toHaveFocus();
  });
  it('reads the open pull requests again after it opened one', async () => {
    await show();
    await openPanel();
    pulls = [{ ...open, title: 'the new one' }];
    fireEvent.click(send());
    // in two steps: the effects of the list that is drawn again run when the first wait ends
    await screen.findByText(/Pull request #251 opened/);
    expect(await screen.findByText('the new one')).toBeInTheDocument();
  });
  it('without marks gives no warning', async () => {
    preview = async () => json({ ...PREVIEW, marks: [] });
    await show();
    await openPanel();
    expect(screen.queryByText(/gets access back/)).toBeNull();
  });
  it('a key of the archive alone is not somebody who enters', async () => {
    preview = async () => json({ ...PREVIEW, marks: ['archive key'] });
    await show();
    await openPanel();
    expect(screen.queryByText(/gets access back/)).toBeNull();
    expect(screen.getByText(/The archive goes back to the keys/)).toBeInTheDocument();
  });
  it.each([['can take', 'Somebody can take files again from a channel where they cannot now'], ['new programme', 'A programme gets its space back: the users of its file can sign in again']])('asks to look at who gets access back for %s', async (mark, line) => {
    preview = async () => json({ ...PREVIEW, marks: [mark] });
    await show();
    await openPanel();
    expect(screen.getByText('Somebody gets access back. Make sure that they should have it.')).toBeInTheDocument();
    expect(screen.getByText(line)).toBeInTheDocument();
  });
  it('a mark that it does not know is shown as it came', async () => {
    preview = async () => json({ ...PREVIEW, marks: ['[new thing]'] });
    await show();
    await openPanel();
    expect(screen.getByText('[new thing]')).toBeInTheDocument();
  });
  it('shows the lines as text, also the ones that are not of a list', async () => {
    preview = async () => json({ ...PREVIEW, changes: ['The file of now cannot be read, so all of the new one is listed.', '- New user `<img src=y>`: x', 'This list is cut: 9 more changes are in the file of this pull request.'] });
    await show();
    await openPanel();
    const p = await panel();
    expect(p).toHaveTextContent('The file of now cannot be read, so all');
    expect(p).toHaveTextContent('New user <img src=y>: x');
    expect(p).toHaveTextContent('This list is cut: 9 more');
    expect(document.querySelector('img[src=y]')).toBeNull();
  });
  it('without lines never says that nothing changes, and links the two versions', async () => {
    preview = async () => json({ ...PREVIEW, changes: [] });
    await show();
    await openPanel();
    const p = within(await panel());
    expect(p.getByText(/The differences are not listed here/)).toBeInTheDocument();
    expect(p.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual([gh(240).url, gh(249).url]);
    expect(send()).toBeEnabled();
  });
  it('goes back to the list without sending, with the focus where it was', async () => {
    await show();
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(await back('sirtap.json', 'bbbbbbb')).toHaveFocus();
    expect(posts).toEqual([]);
  });
  it('sends nothing before it is known what it does', async () => {
    preview = () => new Promise(() => {});
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    expect(await panel()).toHaveTextContent('Looking at what would change');
    expect(send()).toBeDisabled();
  });
  it('a preview that comes late is not shown for another version', async () => {
    history = async () => json({ known: true, versions: [...versions(), { ...versions()[1], sha: sha('d'), parts: ['sirtap'], now: [] }] });
    let late: (x: Response) => void = () => {};
    preview = () => new Promise(done => { late = done; });
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    await waitFor(() => expect(asked).toContain(`${HISTORY}/${sha('b')}?part=sirtap`));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    preview = async () => json({ ...PREVIEW, title: 'the one of d', base: 'sirtap-d' });
    fireEvent.click(await back('sirtap.json', 'ddddddd'));
    await screen.findByText('the one of d');
    await act(async () => { late(json(PREVIEW)); await new Promise(done => { setTimeout(done, 20); }); });
    expect(screen.getByText('the one of d')).toBeInTheDocument();
    expect(screen.queryByText(PREVIEW.title)).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(posts.map(p => p.body)).toEqual([expect.objectContaining({ commit: sha('d'), base: 'sirtap-d' })]));
  });
  it('a preview that comes late does not take the place of the one of "Look again"', async () => {
    let late: (x: Response) => void = () => {};
    preview = () => new Promise(done => { late = done; });
    await show({ waiting: ['sirtap'] });
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    await waitFor(() => expect(asked).toContain(`${HISTORY}/${sha('b')}?part=sirtap`));
    preview = async () => json({ ...PREVIEW, title: 'the one of now' });
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await screen.findByText('the one of now');
    await act(async () => { late(json(PREVIEW)); await new Promise(done => { setTimeout(done, 20); }); });
    expect(screen.getByText('the one of now')).toBeInTheDocument();
  });
  it('is not sent twice when the page was left and opened again meanwhile', async () => {
    let done: (x: Response) => void = () => {};
    restore = () => new Promise(ok => { done = ok; });
    const { unmount } = await show();
    await openPanel();
    fireEvent.click(send());
    await waitFor(() => expect(posts).toHaveLength(1));
    unmount();
    await show();
    await openPanel();
    expect(screen.getByRole('button', { name: 'Opening the pull request…' })).toBeDisabled();
    done(json({ pull: gh(251) }));
    // it closes, as in the page that sent it
    expect(await screen.findByText(/Pull request #251 opened/)).toBeInTheDocument();
    await openPanel();
    expect(send()).toBeDisabled();
    expect(screen.getByText(/Pull request #251 opened/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
  });
  it('can be sent again when its pull request was cancelled', async () => {
    await show();
    await openPanel();
    pulls = [open];
    fireEvent.click(send());
    await screen.findByText(/Pull request #251 opened/);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(screen.queryByText(/Pull request #251 opened/)).toBeNull());
    await openPanel();
    expect(send()).toBeEnabled();
  });
  it('says what happens with the edits that are not sent, and keeps them', async () => {
    await show();
    await openPanel();
    expect(screen.queryByText(/do not go in this pull request/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'add key' }));
    expect(await panel()).toHaveTextContent(/1 edit of sirtap not sent yet\. .*do not go in this pull request/);
    fireEvent.click(send());
    await screen.findByText(/Pull request #251 opened/);
    expect(baskets.get(PATH).slots.sirtap.edits).toEqual([KEY]);
  });
  it('waits while another change of the file is open', async () => {
    await show({ waiting: ['sirtap'] });
    await openPanel();
    expect(await panel()).toHaveTextContent('Another change of this file waits for approval');
    expect(send()).toBeDisabled();
  });
  it('is not stopped by a change of another file', async () => {
    await show({ waiting: ['zone'] });
    await openPanel();
    expect(send()).toBeEnabled();
  });
});

const CODES: Array<[string, RegExp]> = [
  ['changed', /changed the files of the mailbox at the same time/], ['pending', /waits for approval, or is being opened now/], ['request', /Reload the page/], ['problems', /would not accept that version/], ['unread', /file with the space/],
  ['noSpace', /has no space in the mailbox/], ['noProgramme', /is not in this zone/], ['noMailbox', /Marketplace/], ['noCommit', /not one of this file/], ['tooLarge', /too large together/], ['same', /has the same as now/], ['of the future', /in the words of the backend/],
];
describe('a refusal', () => {
  it.each(CODES)('before sending, "%s", with its text and nothing sent', async (code, text) => {
    preview = async () => json({ code, error: 'in the words of the backend' }, 400);
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('It cannot go back to this version');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/edits/);
    expect(send()).toBeDisabled();
  });
  it.each(CODES)('when it was sent, "%s"', async (code, text) => {
    restore = async () => json({ code, error: 'in the words of the backend' }, 409);
    await show();
    await openPanel();
    fireEvent.click(send());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The pull request was not opened');
    expect(alert).toHaveTextContent(text);
    // what it would do may be another thing now
    expect(send()).toBeDisabled();
    const before = asked.filter(u => u.includes('?part=')).length;
    fireEvent.click(within(alert).getByRole('button', { name: 'Look again' }));
    await waitFor(() => expect(send()).toBeEnabled());
    expect(asked.filter(u => u.includes('?part='))).toHaveLength(before + 1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('without a code, of a console that only reads, is told in its words', async () => {
    preview = async () => json({ error: 'This console only reads.' }, 409);
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    expect(await screen.findByRole('alert')).toHaveTextContent('It cannot go back to this versionThis console only reads.');
  });
  it('shows the problems of the file', async () => {
    preview = async () => json({ code: 'problems', error: 'x', problems: { sirtap: [{ key: 'limits.over', vars: { programme: 'sirtap', total: 95000, limit: 40000 } }] } }, 400);
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/take 95 GB, and it has 40 GB/);
  });
  it.each<[string, () => Promise<Response>]>([
    ['a 502 without code', async () => json({ error: 'x' }, 502)], ['a 504', async () => new Response('<html>', { status: 504 })], ['no answer', async () => { throw new TypeError('x'); }], ['an answer that is not one', async () => json({ title: 'x' })],
  ])('%s before sending: it is not known what would change', async (_, what) => {
    preview = what;
    await show();
    fireEvent.click(await back('sirtap.json', 'bbbbbbb'));
    expect(await screen.findByRole('alert')).toHaveTextContent('It is not known now what would change');
    expect(send()).toBeDisabled();
  });
  it.each<[string, () => Promise<Response>]>([
    ['a 504', async () => new Response('<html>', { status: 504 })], ['a 200 without a pull request', async () => json({ message: 'ok' })],
  ])('%s when it was sent: it may have been opened or not', async (_, what) => {
    restore = what;
    await show();
    await openPanel();
    fireEvent.click(send());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('It may have been opened or not');
    expect(alert).not.toHaveTextContent('was not opened');
    expect(screen.queryByText(/Pull request #/)).toBeNull();
  });
  it.each<[string, () => Response, boolean]>([['an unknown end', () => new Response('<html>', { status: 504 }), true], ['a refusal', () => json({ code: 'same', error: 'x' }, 400), false]])('%s: one more edit makes forgotten only the refusal', async (_, what, stays) => {
    restore = async () => what();
    await show();
    await openPanel();
    fireEvent.click(send());
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    fireEvent.click(screen.getByRole('button', { name: 'add key' }));
    expect(screen.queryAllByText(/It may have been opened or not/)).toHaveLength(stays ? 1 : 0);
    // nor does sending the edits
    restore = async () => json({ pull: gh(252) });
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }));
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #252 opened/)).toBeInTheDocument();
    expect(screen.queryAllByText(/It may have been opened or not/)).toHaveLength(stays ? 1 : 0);
  });
  it('is told by the bar when the panel is not there any more, and is not of the edits', async () => {
    let done: (r: Response) => void = () => {};
    restore = () => new Promise(r => { done = r; });
    await show();
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'add key' }));
    fireEvent.click(send());
    expect(await screen.findByText('The change of sirtap is being sent.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    done(json({ code: 'same', error: 'x' }, 400));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Go back to bbbbbbb of sirtap.json: The pull request was not opened');
    expect(alert).toHaveTextContent(/has the same as now/);
    expect(screen.getByRole('region', { name: 'Edits not sent: sirtap' })).toHaveTextContent('Nothing changes until you ask for it.');
    // the review of the edits does not take it for its own
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Understood' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
