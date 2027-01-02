import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { I18nProvider } from '../../i18n';
import { interView } from '../../interFixture';
import type { Activity, Records, ServerArchive } from '../../mailboxEvidence';
import { activity, readerArchive, records, serverArchive } from '../../mailboxEvidenceFixture';
import { mailboxFiles, mailboxView } from '../../mailboxFixture';
import type { ZoneView } from '../../zone';
import { MailboxPage } from './MailboxPage';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
let seen: Activity | undefined;
let list: Records | undefined;
let server: ServerArchive | undefined;
let allowed: boolean | undefined;
let asked: string[];
const json = (x: unknown) => new Response(JSON.stringify(x));

function zoneOf(): ZoneView {
  const zone = JSON.parse(JSON.stringify(interView)) as ZoneView;
  const nato = zone.zones.find(z => z.name === 'nato')!;
  let sirtap = nato.programs.find(p => p.name === 'sirtap');
  if (!sirtap) nato.programs.push(sirtap = { ...nato.programs[0], name: 'sirtap', kind: 'programme' });
  sirtap.servers = { backup: { name: 'backup', archive: server } as unknown as NonNullable<NonNullable<typeof sirtap.servers>['backup']> };
  const view = mailboxView();
  view.report!.at = ago(3);
  return { ...zone, generated: ago(1), mailboxes: [view] };
}
const fetchFake = async (url: RequestInfo | URL) => {
  const u = String(url);
  asked.push(u);
  if (u.endsWith('/infra/mailboxes')) return json({ mailboxes: [mailboxFiles()], known: true, writable: true, allowed, pulls: [] });
  if (u.endsWith('/zone')) return json(zoneOf());
  if (u.includes('/activity?') && seen) return json(seen);
  if (u.includes('/records?') && list) return json(list);
  return new Response(JSON.stringify({ error: 'git does not answer' }), { status: 502 });
};
const Where = () => {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
};
const show = (at: string, lang?: 'es') =>
  renderInTestApp(
    <TestApiProvider apis={[[configApiRef, new MockConfigApi({})], [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <I18nProvider forced={lang}>
        <Where />
        <Routes>
          <Route path="/console/infrastructure/mailboxes/:zone/:program/:tab?/:record?" element={<MailboxPage />} />
        </Routes>
      </I18nProvider>
    </TestApiProvider>,
    { routeEntries: [`/console/infrastructure/mailboxes/nato/landing/${at}`] },
  );
const text = () => document.body.textContent ?? '';
const figure = async (label: string) => (await screen.findByText(label)).parentElement!;
const fact = async (label: string) => (await screen.findByText(label)).nextElementSibling!;
const rows = () => screen.getAllByRole('row').slice(1);
const ACTIVITY = 'activity?programme=sirtap';
const ARCHIVE = 'archive?programme=sirtap';

beforeEach(() => {
  seen = activity(Date.now());
  list = records(Date.now());
  server = serverArchive(Date.now());
  allowed = true;
  asked = [];
});

describe('Activity', () => {
  it('has the figures, and the events with the newest first', async () => {
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent(/sign in3.*with two keys/);
    expect(await figure('Infected files')).toHaveTextContent('1');
    expect(await figure('Addresses blocked')).toHaveTextContent('blocked0');
    expect(rows().map(r => r.textContent)).toEqual([
      expect.stringMatching(/5 minutes ago.*File scanned, clean.*orders\/order-0114.xml.*app-orders.*192.0.2.31/), expect.stringMatching(/Refused try to sign in.*does not exist.*m.lang.*192.0.2.44/),
      expect.stringMatching(/Refused try to sign in/), expect.stringMatching(/Infected file.*<img src=x>.zip.*EICAR/), expect.stringMatching(/Warning of the server.*the whole mailbox/), expect.stringMatching(/Refused try to sign in/),
    ]);
    const nav = within(screen.getByRole('navigation', { name: 'Pages of the mailbox' }));
    expect(nav.getAllByRole('link').map(l => l.textContent)).toEqual(['Overview', 'Channels', 'Users', 'Activity', 'Archive', 'Changes']);
  });
  it('says that what nobody counts is not known, and why', async () => {
    await show(ACTIVITY);
    expect(await figure('Files delivered')).toHaveTextContent(/Not known.*no rule/);
  });
  it('counts the files that were delivered, and shows each one', async () => {
    seen = { known: true, since: ago(1440), heard: ago(1), delivered: 2, refused: 0, infected: 0, blocked: 0, events: [
      { at: ago(2), kind: 'delivered', programme: 'sirtap', user: 'jperez', channel: 'orders', file: 'a.pdf' },
      { at: ago(3), kind: 'notDelivered', programme: 'sirtap', user: 'jperez', channel: 'orders', file: 'b.pdf', detail: 'name-taken' },
      { at: ago(4), kind: 'waiting', programme: 'sirtap', channel: 'orders', file: 'c.iso' }] };
    await show(ACTIVITY);
    expect(await figure('Files delivered')).toHaveTextContent('Files delivered2');
    expect(rows().map(r => r.textContent)).toEqual([expect.stringMatching(/File delivered.*a.pdf/), expect.stringMatching(/File not accepted.*b.pdf.*name-taken/), expect.stringMatching(/Large file waiting.*c.iso/)]);
  });
  it.each([[null, /has heard nothing from it in 7 days.*is quiet too/], [ago(3000), /has heard nothing from it since.*is quiet too/]])('never shows a 0 when Wazuh did not hear the mailbox (%s)', async (heard, why) => {
    seen = { known: true, since: ago(1440), heard, events: [] };
    await show(ACTIVITY);
    for (const k of ['Files delivered', 'Refused tries to sign in', 'Infected files', 'Addresses blocked']) {
      expect(await figure(k)).toHaveTextContent('Not known');
      expect(await figure(k)).toHaveTextContent(why);
    }
    expect(screen.getByText('It is not known what happened in this time')).toBeInTheDocument();
    expect(text()).not.toMatch(/Nothing happened/);
  });
  it('says that nothing happened only when Wazuh heard it', async () => {
    seen = activity(Date.now(), 'nothing');
    await show(ACTIVITY);
    expect(await screen.findByText('Nothing happened in this time that Wazuh tells')).toBeInTheDocument();
  });
  it.each([['not-configured', 'The console is not connected to the Wazuh of nato'], ['unreachable', 'The Wazuh of nato does not answer now']] as const)('has its words for %s', async (why, words) => {
    seen = { known: false, why };
    await show(ACTIVITY);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByText('Refused tries to sign in')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
  it('says when the backend fails', async () => {
    seen = undefined;
    await show(ACTIVITY);
    expect(await screen.findByText('The activity cannot be read now')).toBeInTheDocument();
    expect(screen.getByText('git does not answer')).toBeInTheDocument();
  });
  it('asks for 7 days, for a programme or for all of them', async () => {
    await show(ACTIVITY);
    await screen.findByRole('table');
    expect(asked.some(u => u.endsWith('/infra/mailboxes/nato/landing/activity?days=1&programme=sirtap'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await screen.findByRole('table');
    expect(asked.some(u => u.endsWith('/activity?days=7&programme=sirtap'))).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: 'All' }));
    await screen.findByRole('table');
    expect(asked[asked.length - 1]).toMatch(/\/activity\?days=7$/);
    expect(screen.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('columnheader', { name: 'Programme' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'cistest' }));
    await screen.findByRole('table');
    expect(asked[asked.length - 1]).toMatch(/\/activity\?days=7&programme=cistest$/);
  });
  it('never leaves the figures of one time under another', async () => {
    await show(ACTIVITY);
    await screen.findByRole('table');
    seen = undefined;
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByText('The activity cannot be read now')).toBeInTheDocument();
    expect(screen.queryByText('Infected files')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
  it('filters by kind', async () => {
    await show(ACTIVITY);
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'infected' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'login' } });
    expect(screen.getByText('No event of this kind')).toBeInTheDocument();
  });
  it('says that a kind may be among the events that are not here', async () => {
    seen = activity(Date.now(), 'many');
    await show(ACTIVITY);
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'infected' } });
    expect(screen.getByText('None among the last 200')).toBeInTheDocument();
  });
  it('gives a reader the figures and the kinds, and says why there are no names', async () => {
    allowed = false;
    seen = activity(Date.now(), 'reader');
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent('3');
    expect(screen.getByText('Only the platform administrators see the names, the files and the addresses')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['When', 'What']);
  });
  it('says at least, and why, when Wazuh did not hear the mailbox in the last hours', async () => {
    seen = activity(Date.now(), 'quiet');
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent('at least 3');
    expect(await figure('Addresses blocked')).toHaveTextContent(/Not known.*has heard nothing from it since/);
    expect(rows()).toHaveLength(6);
  });
  it('says why the figures are the least also when all of them are there', async () => {
    seen = activity(Date.now(), 'least');
    await show(ACTIVITY);
    expect((await screen.findByText('There may be more than these figures say')).parentElement).toHaveTextContent(/has heard nothing from it since.*is quiet too/);
    expect(await figure('Addresses blocked')).toHaveTextContent('at least 1');
  });
  it('does not say that there may be more when Wazuh hears it', async () => {
    await show(ACTIVITY);
    await screen.findByRole('table');
    expect(text()).not.toMatch(/There may be more/);
  });
  it('does not take events that could not be read for none', async () => {
    seen = activity(Date.now(), 'noEvents');
    await show(ACTIVITY);
    expect(await screen.findByText('The events cannot be read now')).toBeInTheDocument();
    expect(await figure('Refused tries to sign in')).toHaveTextContent('3');
    expect(text()).not.toMatch(/Nothing happened/);
  });
  it('says when the events are too many for an answer, and when a name is only its start', async () => {
    seen = activity(Date.now(), 'tooLarge');
    await show(ACTIVITY);
    expect(await screen.findByText(/too many for one answer of Wazuh/)).toBeInTheDocument();
    seen = activity(Date.now(), 'cutName');
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByText('orders/order…')).toBeInTheDocument();
  });
  it('says of when the figures are when the next answer does not come', async () => {
    const timers = jest.spyOn(window, 'setInterval');
    await show(ACTIVITY);
    await screen.findByRole('table');
    expect(text()).not.toMatch(/These figures are of/);
    const polls = timers.mock.calls.filter(c => c[1] === 60_000).map(c => c[0] as () => void);
    timers.mockRestore();
    expect(polls.length).toBeGreaterThan(0);
    seen = undefined;
    await act(async () => polls.forEach(f => f()));
    expect((await screen.findByText('The activity cannot be read now')).parentElement).toHaveTextContent(/These figures are of .*\d:\d\d/);
    expect(await figure('Infected files')).toHaveTextContent('1');
  });
  it('hides the names while it is not known who asks', async () => {
    allowed = undefined;
    await show(ACTIVITY);
    await screen.findByRole('table');
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['When', 'What']);
    expect(screen.getByText('It is not known whether you may see the names')).toBeInTheDocument();
  });
  it('says that the sign-ins of the backup server are not in the list', async () => {
    await show(ACTIVITY);
    expect(await screen.findByText(/The good sign-ins of the backup servers, that collect the copies each minute, are not here/)).toBeInTheDocument();
  });
  it('says when there are more events than the ones shown', async () => {
    seen = activity(Date.now(), 'many');
    await show(ACTIVITY);
    expect(await screen.findByText(/Only the last 200 are here/)).toBeInTheDocument();
  });
});

describe('the archive on the backup server', () => {
  it('shows the space, when it fills, the ceilings and the chain', async () => {
    await show(ARCHIVE);
    expect(await screen.findByText('31.4 of 100 GB')).toBeInTheDocument();
    expect(screen.getByText(/As it grows now, there is no more room on/)).toBeInTheDocument();
    expect(await fact('Allowed by the server')).toHaveTextContent(/up to 200 GB and 3,650 days.*Only a person raises it, on the backup server/);
    expect(await fact('Chain of records')).toHaveTextContent(/^No problem found in the check of .*Gaps that a person accepted are not counted/);
    expect(await fact('The server said it')).toHaveTextContent('3 minutes ago');
    expect(text()).not.toMatch(/not here yet/);
  });
  it('says since when the data are, when they are old', async () => {
    server!.at = ago(60);
    await show(ARCHIVE);
    expect(await screen.findByText(/^There is no news from the backup server since/)).toBeInTheDocument();
  });
  it('shows its alerts as text, and does not call the chain good', async () => {
    server = serverArchive(Date.now(), 'verify');
    await show(ARCHIVE);
    expect(await screen.findByText(/2 problems, the first is missing <b>0001/)).toBeInTheDocument();
    expect(await fact('Chain of records')).toHaveTextContent(/It has a problem/);
  });
  it('shows an administrator the whole text that came with the records, and not to who only reads', async () => {
    server = readerArchive(Date.now(), 'stopped');
    list = { known: true, at: ago(3), records: [], alerts: ['ALERT archive-verify sirtap missing <b>7'], stopped: { reason: 'gap', detail: 'record 9 of 7' } };
    const { unmount } = await show(ARCHIVE);
    expect((await screen.findByText('What the backup server wrote of its alerts')).parentElement).toHaveTextContent(/record 9 of 7.*missing <b>7/);
    unmount();
    allowed = false;
    await show(ARCHIVE);
    await screen.findByText('Only the platform administrators see the text of the alerts.');
    expect(text()).not.toMatch(/missing|record 9/);
  });
  it('says why it stopped', async () => {
    server = serverArchive(Date.now(), 'gap');
    await show(ARCHIVE);
    expect(await screen.findByText(/^The backup server stopped the collection of sirtap on/)).toBeInTheDocument();
    expect(screen.getByText('record 4184, and the last one stored is 4182')).toBeInTheDocument();
    expect(await fact('Chain of records')).toHaveTextContent(/It has a problem/);
    expect(text()).not.toMatch(/does not fill|It is full/);
  });
  it('tells who only reads that the text of an alert, and the reason of a stop, are not for them', async () => {
    allowed = false;
    server = readerArchive(Date.now(), 'stopped');
    await show(ARCHIVE);
    expect((await screen.findByText('The backup server stopped the collection of sirtap')).parentElement).toHaveTextContent(/Only the platform administrators see why/);
    expect(screen.getByText('An alert of another kind')).toBeInTheDocument();
    expect(screen.getByText('Only the platform administrators see the text of the alerts.')).toBeInTheDocument();
    expect(text()).not.toMatch(/It does not say why|deleted/);
  });
  it('tells an administrator that the server does not say why it stopped', async () => {
    server = readerArchive(Date.now(), 'stopped');
    await show(ARCHIVE);
    expect(await screen.findByText(/It does not say why. Nothing is deleted in the mailbox/)).toBeInTheDocument();
  });
  it.each([
    ['good', /^31.4 of 100 GBAs it grows now, there is no more room on .*When it is full, the mailbox stops taking files$/], ['near', /^97.2 of 100 GBAs it grows now, there is no more room on/],
    ['steady', /^31.4 of 100 GBAs it grows now, it does not fill$/], ['full', /^99.9 of 100 GBIt is full: nothing more is collected.*stops taking files$/],
    ['busy', /^85 of 100 GB$/], ['new', /^0 GB used, without a limit yet$/], ['removed', /^31.4 of 100 GB$/],
  ] as const)('says of the room only what is known (%s)', async (name, words) => {
    server = serverArchive(Date.now(), name);
    await show(ARCHIVE);
    expect((await screen.findByText(/^[\d.]+ (of 100 GB|GB used)/)).parentElement).toHaveTextContent(words);
  });
  it('says that it is the disk, and not the archive, that is full', async () => {
    Object.assign(server!, { bytes: 10 * 2 ** 30, full_on: null, stopped: { reason: 'disk' }, alerts: ['ALERT archive-disk - the data disk is at 75 %: nothing more is stored'] });
    await show(ARCHIVE);
    expect((await screen.findByText('10 of 100 GB')).parentElement).toHaveTextContent(/The data disk of the backup server is full: nothing more is collected.*stops taking files$/);
    expect(text()).not.toMatch(/It is full/);
  });
  it('says that it is not here yet without the data', async () => {
    server = undefined;
    await show(ARCHIVE);
    expect(await screen.findByText(/are not here yet/)).toBeInTheDocument();
    expect(text()).not.toMatch(/No problem|\b0 of/);
  });
  it('says not known for each field that is missing', async () => {
    server = { at: ago(1) };
    await show(ARCHIVE);
    expect(await screen.findByText('The space used is not known')).toBeInTheDocument();
    expect(await fact('Allowed by the server')).toHaveTextContent('Not known');
    expect(await fact('Chain of records')).toHaveTextContent('Not known');
    expect(text()).not.toMatch(/does not fill|no more room/);
  });
  it('does not say that it never fills when the server did not say it', async () => {
    delete server!.full_on;
    await show(ARCHIVE);
    expect(await screen.findByText('31.4 of 100 GB')).toBeInTheDocument();
    expect(text()).not.toMatch(/As it grows now/);
  });
  it('says that it is not collected any more, and that a shorter time waits', async () => {
    server = { ...serverArchive(Date.now(), 'shorter'), collected: false, last_contact: null };
    await show(ARCHIVE);
    expect(await screen.findByText('The backup server does not collect sirtap any more')).toBeInTheDocument();
    expect(await fact('Last contact with the mailbox')).toHaveTextContent('Not known');
    expect(await fact('Applied by the server')).toHaveTextContent(/100 GB and 1,825 days.*365 days.*until a person accepts it/);
    expect(text()).not.toMatch(/As it grows now/);
  });
});

describe('the list of records', () => {
  it('has each file with a link to its record', async () => {
    await show(ARCHIVE);
    const link = await screen.findByRole('link', { name: 'wing-panel-rev7.step' });
    expect(link).toHaveAttribute('href', '/console/infrastructure/mailboxes/nato/landing/archive/1-4171?programme=sirtap');
    expect(screen.getByRole('link', { name: '<img src=x>.zip' })).toBeInTheDocument();
    expect(rows()).toHaveLength(4);
    expect(within(rows()[3]).getAllByText('Not known')).toHaveLength(5);
    expect(screen.getByText(/mailbox list sirtap --from <date>/)).toBeInTheDocument();
  });
  it('is searched, and keeps the search on the way back', async () => {
    await show(ARCHIVE);
    fireEvent.change(await screen.findByLabelText('File, user or channel'), { target: { value: 'j.perez' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'taken' } });
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('link', { name: 'wing-panel-rev7.step' }));
    await screen.findByText('Sum of the file');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('wing-panel-rev7.step');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByRole('link', { name: 'Archive' }));
    expect(await screen.findByLabelText('File, user or channel')).toHaveValue('j.perez');
    expect(screen.getByLabelText('State')).toHaveValue('taken');
    fireEvent.change(screen.getByLabelText('File, user or channel'), { target: { value: 'nothing' } });
    expect(screen.getByText('No record has that')).toBeInTheDocument();
  });
  it.each([
    ['none', 'The list of the last files is not here yet'], ['forbidden', 'The console has no right to read the list of the last files'],
    ['damaged', 'The list of the last files is damaged'], ['unreachable', 'The list of the last files cannot be reached now'],
  ] as const)('has its words for %s', async (why, words) => {
    list = { known: false, why };
    await show(ARCHIVE);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
  it('says when it was cut, and when it is old', async () => {
    list = { ...records(Date.now(), 'odd'), at: ago(60) };
    await show(ARCHIVE);
    expect(await screen.findByText('Some records are not in this list')).toBeInTheDocument();
    expect(screen.getByText(/^This list is from/)).toBeInTheDocument();
  });
  it('shows what the names hide', async () => {
    list = records(Date.now(), 'odd');
    await show(ARCHIVE);
    expect(await screen.findByRole('link', { name: 'plan\\u202Ezip.exe' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '" "' })).toBeInTheDocument();
  });
  it('does not say that there are none when none could be read', async () => {
    list = records(Date.now(), 'emptyCut');
    await show(ARCHIVE);
    expect(await screen.findByText('No record of this list could be read')).toBeInTheDocument();
    expect(screen.getByText(/Look for them on the backup server/)).toBeInTheDocument();
    expect(text()).not.toMatch(/There are no records yet/);
  });
  it('says when there is no record', async () => {
    list = records(Date.now(), 'empty');
    await show(ARCHIVE);
    expect(await screen.findByText('There are no records yet')).toBeInTheDocument();
  });
  it.each([[ARCHIVE, false], ['archive/1-4171?programme=sirtap', false], [ARCHIVE, undefined]] as const)('is not asked for a reader (%s, %s)', async (at, may) => {
    allowed = may;
    await show(at);
    expect(await screen.findByText(may === false ? 'Only the platform administrators see the records' : 'It is not known whether you may see the records')).toBeInTheDocument();
    expect(asked.some(u => u.includes('/records'))).toBe(false);
  });
});

describe('a record', () => {
  it('tells what happened, its sums and how to bring the copy back', async () => {
    await show('archive/1-4171?programme=sirtap');
    expect(await screen.findByRole('heading', { level: 1, name: 'wing-panel-rev7.step' })).toBeInTheDocument();
    const steps = within(screen.getByRole('list', { name: 'What happened' })).getAllByRole('listitem');
    expect(steps.map(s => s.textContent)).toEqual([expect.stringMatching(/^Received.*j\.perez/), expect.stringMatching(/^Delivered/), expect.stringMatching(/^Taken.*app-orders/)]);
    expect(await fact('Size')).toHaveTextContent('612 MB');
    expect(await fact('Sum of the file')).toHaveTextContent(`sha256 ${'c'.repeat(64)}`);
    expect(await fact('Sum of the copy')).toHaveTextContent(`sha256 ${'d'.repeat(64)}`);
    expect(screen.getByText(/sudo refresquito-backup mailbox get sirtap 4171 \/root\/out --series 1/)).toBeInTheDocument();
    expect(screen.getByText(/gpg --output file --decrypt 000000004171.gpg/)).toBeInTheDocument();
    expect(screen.getByText('sudo refresquito-backup mailbox verify sirtap')).toBeInTheDocument();
  });
  it('has no copy to bring back when the file was infected, and shows strange words as text', async () => {
    await show('archive/1-4152?programme=sirtap');
    expect(await screen.findByRole('heading', { level: 1, name: '<img src=x>.zip' })).toBeInTheDocument();
    expect(screen.getByText('something <i>new</i>')).toBeInTheDocument();
    expect(await fact('Sum of the copy')).toHaveTextContent('There is no copy');
    expect(text()).not.toMatch(/mailbox get/);
  });
  it('says not known for what is missing', async () => {
    await show('archive/1-4140?programme=sirtap');
    expect(await screen.findByRole('heading', { level: 1, name: 'Record 1/4140' })).toBeInTheDocument();
    for (const k of ['Size', 'Sum of the file', 'Sum of the copy', 'Sent by']) expect(await fact(k)).toHaveTextContent('Not known');
    expect(screen.getByText('It is not known what happened with it')).toBeInTheDocument();
  });
  it('says when it had more events', async () => {
    list = records(Date.now(), 'odd');
    await show('archive/1-4102?programme=sirtap');
    expect(await screen.findByText('Some of its events are not here')).toBeInTheDocument();
  });
  it('that leaves the list takes its name with it', async () => {
    const timers = jest.spyOn(window, 'setInterval');
    await show('archive/1-4171?programme=sirtap');
    expect(await screen.findByRole('heading', { level: 1, name: 'wing-panel-rev7.step' })).toBeInTheDocument();
    const polls = timers.mock.calls.filter(c => c[1] === 60_000).map(c => c[0] as () => void);
    timers.mockRestore();
    list = records(Date.now(), 'empty');
    await act(async () => polls.forEach(f => f()));
    expect(await screen.findByText('Record 1/4171 is not in the list of the last files')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Record 1/4171');
    expect(text()).not.toMatch(/wing-panel|Taken/);
  });
  it('shows what a name hides', async () => {
    list = records(Date.now(), 'odd');
    await show('archive/1-4102?programme=sirtap');
    await screen.findByText('Sum of the file');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('plan\\u202Ezip.exe');
  });
  it('that is not in the list says how to look for it', async () => {
    await show('archive/1-7?programme=sirtap');
    expect(await screen.findByText('Record 1/7 is not in the list of the last files')).toBeInTheDocument();
    expect(screen.getByText(/mailbox get sirtap 7 \/root\/out --series 1/)).toBeInTheDocument();
  });
  it('of an address that is wrong is none', async () => {
    await show('archive/x%3Brm?programme=sirtap');
    expect(await screen.findByText('This address is not of a record')).toBeInTheDocument();
    expect(text()).not.toMatch(/mailbox get/);
  });
  it.each(['archive/1-4171?programme=other', 'archive/1-4171'])('is never one of another programme (%s)', async at => {
    await show(at);
    expect(await screen.findByText('This address does not say a programme of this mailbox')).toBeInTheDocument();
    expect(asked.some(u => u.includes('/records'))).toBe(false);
  });
});

it.each([ACTIVITY, ARCHIVE, 'archive/1-4171?programme=sirtap'])('has its headings in order, in Spanish too (%s)', async at => {
  await show(at, 'es');
  await screen.findAllByText(/j\.perez/);
  const levels = screen.getAllByRole('heading').map(h => Number(h.tagName[1]));
  levels.forEach((l, i) => expect(l - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  expect(levels.filter(l => l === 1)).toHaveLength(1);
  expect(text()).not.toMatch(/mbx\./);
});
