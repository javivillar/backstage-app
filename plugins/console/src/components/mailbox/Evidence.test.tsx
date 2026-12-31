import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { I18nProvider } from '../../i18n';
import { interView } from '../../interFixture';
import type { Activity, Records, SeenActivity, ServerArchive } from '../../mailboxEvidence';
import { activity, records, serverArchive } from '../../mailboxEvidenceFixture';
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
  list = { known: true, at: ago(3), records: records(Date.now()) };
  server = serverArchive(Date.now());
  allowed = true;
  asked = [];
});

describe('Activity', () => {
  it('has the figures, and the events with the newest first', async () => {
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent(/sign in4.*with two keys/);
    expect(await figure('Infected files')).toHaveTextContent('1');
    expect(await figure('Addresses blocked')).toHaveTextContent('blocked0');
    expect(rows().map(r => r.textContent)).toEqual([
      expect.stringMatching(/5 minutes ago.*File scanned, clean.*orders\/order-0114.xml.*app-orders.*192.0.2.18/), expect.stringMatching(/Refused try to sign in.*not in the group.*m.lang/),
      expect.stringMatching(/Infected file.*<b>tool<\/b>.zip/), expect.stringMatching(/Warning of the server/),
    ]);
    const nav = within(screen.getByRole('navigation', { name: 'Pages of the mailbox' }));
    expect(nav.getAllByRole('link').map(l => l.textContent)).toEqual(['Overview', 'Channels', 'Users', 'Activity', 'Archive']);
  });
  it('says that what nobody counts is not known, and why', async () => {
    await show(ACTIVITY);
    expect(await figure('Files delivered')).toHaveTextContent(/Not known.*no rule/);
  });
  it.each([[null, /has heard nothing from it in 7 days.*is quiet too/], [ago(3000), /has heard nothing from it since.*is quiet too/]])('never shows a 0 when Wazuh did not hear the mailbox (%s)', async (heard, why) => {
    seen = { known: true, since: ago(1440), heard, events: [] };
    await show(ACTIVITY);
    for (const k of ['Refused tries to sign in', 'Infected files', 'Addresses blocked']) {
      expect(await figure(k)).toHaveTextContent('Not known');
      expect(await figure(k)).toHaveTextContent(why);
    }
    expect(screen.getByText('It is not known what happened in this time')).toBeInTheDocument();
    expect(text()).not.toMatch(/Nothing happened/);
  });
  it('says that nothing happened only when Wazuh heard it', async () => {
    seen = { ...activity(Date.now()), refused: 0, infected: 0, events: [] };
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
  it('gives a reader the figures and the kinds, and says why there are no names', async () => {
    allowed = false;
    seen = { ...activity(Date.now()), events: activity(Date.now()).events!.map(({ at, kind, programme }) => ({ at, kind, programme })) };
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent('4');
    expect(screen.getByText('Only the platform administrators see the names, the files and the addresses')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['When', 'What']);
  });
  it('says at least when Wazuh did not hear the mailbox in the last hours', async () => {
    seen = { ...activity(Date.now()), heard: ago(300), atLeast: true, infected: undefined };
    await show(ACTIVITY);
    expect(await figure('Refused tries to sign in')).toHaveTextContent('at least 4');
    expect(await figure('Infected files')).toHaveTextContent(/Not known.*has heard nothing from it since/);
    expect(rows()).toHaveLength(4);
  });
  it('does not take events that could not be read for none', async () => {
    const { events, ...rest } = activity(Date.now()) as SeenActivity;
    expect(events).toHaveLength(4);
    seen = rest;
    await show(ACTIVITY);
    expect(await screen.findByText('The events cannot be read now')).toBeInTheDocument();
    expect(await figure('Refused tries to sign in')).toHaveTextContent('4');
    expect(text()).not.toMatch(/Nothing happened/);
  });
  it('says when the events are too many for an answer, and when a name is only its start', async () => {
    const { events, ...rest } = activity(Date.now()) as SeenActivity;
    seen = { ...rest, eventsMissing: 'too-large' };
    await show(ACTIVITY);
    expect(await screen.findByText(/too many for one answer of Wazuh/)).toBeInTheDocument();
    seen = { ...rest, events: [{ ...events![0], file: 'order', fileCut: true }] };
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByText('orders/order…')).toBeInTheDocument();
  });
  it('says that the sign-ins of the backup server are not in the list', async () => {
    await show(ACTIVITY);
    expect(await screen.findByText(/The good sign-ins of the backup servers, that collect the copies each minute, are not here/)).toBeInTheDocument();
  });
  it('says when there are more events than the ones shown', async () => {
    const one = activity(Date.now()).events![0];
    seen = { ...activity(Date.now()), cut: true, events: Array.from({ length: 200 }, () => one) };
    await show(ACTIVITY);
    expect(await screen.findByText(/Only the last 200 are here/)).toBeInTheDocument();
  });
});

describe('the archive on the backup server', () => {
  it('shows the space, when it fills, the ceilings and the chain', async () => {
    await show(ARCHIVE);
    expect(await screen.findByText('31.4 of 100 GB')).toBeInTheDocument();
    expect(screen.getByText(/As it grows now, it is full on May 1, 2027/)).toBeInTheDocument();
    expect(await fact('Allowed by the server')).toHaveTextContent(/up to 200 GB and 3,650 days.*Only a person raises it, on the backup server/);
    expect(await fact('Chain of records')).toHaveTextContent(/^Complete/);
    expect(await fact('The server said it')).toHaveTextContent('3 minutes ago');
    expect(text()).not.toMatch(/not here yet/);
  });
  it('says since when the data are, when they are old', async () => {
    server!.at = ago(60);
    await show(ARCHIVE);
    expect(await screen.findByText(/^There is no news from the backup server since/)).toBeInTheDocument();
  });
  it('shows its alerts as text, and does not call the chain complete', async () => {
    server!.alerts = ['ALERT archive-verify sirtap <b>2</b> problems'];
    server!.stopped = { reason: 'gap', detail: 'record 5 is missing', since: ago(100) };
    await show(ARCHIVE);
    expect(await screen.findByText('ALERT archive-verify sirtap <b>2</b> problems')).toBeInTheDocument();
    expect(screen.getByText(/^The backup server stopped the collection of sirtap/)).toBeInTheDocument();
    expect(screen.getByText('record 5 is missing')).toBeInTheDocument();
    expect(await fact('Chain of records')).toHaveTextContent(/problem/);
    expect(text()).not.toMatch(/Complete/);
  });
  it('says to a reader that the text of an alert is not for them', async () => {
    allowed = false;
    Object.assign(server!, { alerts: ['ALERT archive-gap', 'ALERT'], stopped: { reason: 'bad-record' } });
    await show(ARCHIVE);
    expect(await screen.findByText('ALERT archive-gap')).toBeInTheDocument();
    expect(screen.getByText('bad-record')).toBeInTheDocument();
    expect(screen.getByText('An alert of another kind')).toBeInTheDocument();
    expect(screen.getByText('Only the platform administrators see the text of the alerts.')).toBeInTheDocument();
    expect(await fact('Chain of records')).toHaveTextContent(/problem/);
  });
  it('says that it is not here yet without the data', async () => {
    server = undefined;
    await show(ARCHIVE);
    expect(await screen.findByText(/are not here yet/)).toBeInTheDocument();
    expect(text()).not.toMatch(/Complete|\b0 of/);
  });
  it('says not known for each field that is missing', async () => {
    server = { at: ago(1) };
    await show(ARCHIVE);
    expect(await screen.findByText('The space used is not known')).toBeInTheDocument();
    expect(await fact('Allowed by the server')).toHaveTextContent('Not known');
    expect(await fact('Chain of records')).toHaveTextContent('Not known');
    expect(text()).not.toMatch(/does not fill|it is full on/);
  });
  it('does not say that it never fills when the server did not say it', async () => {
    delete server!.full_on;
    await show(ARCHIVE);
    expect(await screen.findByText('31.4 of 100 GB')).toBeInTheDocument();
    expect(text()).not.toMatch(/As it grows now/);
  });
  it('says that it is not collected any more, and that a shorter time waits', async () => {
    Object.assign(server!, { collected: false, keep_wanted: 365, full_on: null });
    await show(ARCHIVE);
    expect(await screen.findByText('The backup server does not collect sirtap any more')).toBeInTheDocument();
    expect(await fact('Applied by the server')).toHaveTextContent(/100 GB and 1,825 days.*365 days.*until a person accepts it/);
    expect(screen.getByText(/As it grows now, it does not fill/)).toBeInTheDocument();
  });
});

describe('the list of records', () => {
  it('has each file with a link to its record', async () => {
    await show(ARCHIVE);
    const link = await screen.findByRole('link', { name: 'wing-panel-rev7.step' });
    expect(link).toHaveAttribute('href', '/console/infrastructure/mailboxes/nato/landing/archive/1-4171?programme=sirtap');
    expect(screen.getByRole('link', { name: '<b>tool</b>.zip' })).toBeInTheDocument();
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
    list = { known: true, at: ago(60), records: records(Date.now()), cut: true };
    await show(ARCHIVE);
    expect(await screen.findByText('Some records are not in this list')).toBeInTheDocument();
    expect(screen.getByText(/^This list is from/)).toBeInTheDocument();
  });
  it('says when there is no record', async () => {
    list = { known: true, at: ago(1), records: [] };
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
    expect(await screen.findByRole('heading', { level: 1, name: '<b>tool</b>.zip' })).toBeInTheDocument();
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
    const [, one] = records(Date.now());
    list = { known: true, at: ago(1), records: [{ ...one, cut: true }] };
    await show('archive/1-4171?programme=sirtap');
    expect(await screen.findByText('Some of its events are not here')).toBeInTheDocument();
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
