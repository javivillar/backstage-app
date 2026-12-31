import { configApiRef, discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import type { ProgrammeFile, ZoneFile } from '@internal/backstage-plugin-mailbox-common';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { I18nProvider } from '../../i18n';
import { interView } from '../../interFixture';
import type { MailboxesAnswer, MailboxFiles, MailboxView } from '../../mailbox';
import { DIGESTS, hostFiles, hostView, mailboxFiles, mailboxView } from '../../mailboxFixture';
import { MAILBOX } from '../../messages/mailbox';
import { MailboxPage } from './MailboxPage';

let files: MailboxFiles | undefined;
let view: MailboxView | undefined;
let answer: Partial<MailboxesAnswer> | undefined;
let zoneOk = true;
let generated = 1;
let asked: string[] = [];
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const seconds = (min: number) => Math.floor(Date.now() / 1000) - min * 60;
const no = () => new Response(JSON.stringify({ error: 'no answer' }), { status: 503 });
const fetchFake = async (url: RequestInfo | URL) => {
  const u = String(url);
  asked.push(u);
  if (u.endsWith('/infra/mailboxes')) return answer ? new Response(JSON.stringify({ mailboxes: files ? [files] : [], known: true, writable: false, allowed: false, pulls: [], ...answer })) : no();
  if (u.endsWith('/zone')) return zoneOk ? new Response(JSON.stringify({ ...interView, generated: ago(generated), ...(view ? { mailboxes: [view] } : {}) })) : no();
  return no();
};
const show = (at: string, o: { lang?: 'es' } = {}) =>
  renderInTestApp(
    <TestApiProvider apis={[[configApiRef, new MockConfigApi({})], [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <I18nProvider forced={o.lang}>
        <Routes>
          <Route path="/console/infrastructure/mailboxes/:zone/:program/:tab?" element={<MailboxPage />} />
        </Routes>
      </I18nProvider>
    </TestApiProvider>,
    { routeEntries: [`/console/infrastructure/mailboxes/${at}`] },
  );
const lane = async (p: string) => within(await screen.findByTestId(`mbx-lane-${p}`));
const text = () => document.body.textContent ?? '';
const headings = () => screen.getAllByRole('heading').map(h => Number(h.tagName[1]));

beforeEach(() => {
  files = mailboxFiles();
  view = mailboxView();
  answer = {};
  zoneOk = true;
  generated = 1;
  asked = [];
  const parts = view.report!.parts!;
  view.report!.at = ago(3);
  for (const p of ['sirtap', 'cistest']) parts[p].archive!.last_collected = seconds(2);
});

describe('Overview', () => {
  it('draws the way of a file of each programme, in order', async () => {
    await show('nato/landing');
    expect(await screen.findByRole('heading', { level: 1, name: 'sftpgo-0' })).toBeInTheDocument();
    const steps = within(await screen.findByRole('list', { name: 'The way of a file of sirtap' })).getAllByRole('listitem');
    expect(steps.map(s => s.textContent)).toEqual([
      expect.stringContaining('192.0.2.0/24'), expect.stringContaining('M2M gateway'), expect.stringContaining('3 users'), expect.stringContaining('2 channels'), expect.stringContaining('1,825 days'),
    ]);
    expect(steps[2]).toHaveTextContent('1 of them cannot enter');
    expect(steps[3]).toHaveTextContent('files leave after 72 hours at most');
    expect(steps[4]).toHaveTextContent('Collected 2 minutes ago');
    expect((await lane('sirtap')).getByText('Working')).toBeInTheDocument();
    // a programme of the zone that does not use the mailbox has no lane
    expect(screen.queryByTestId('mbx-lane-a400m')).toBeNull();
  });
  it('shows what is given out of the disk, and the server', async () => {
    await show('nato/landing');
    const space = within((await screen.findByRole('heading', { name: 'Space' })).closest('section')!);
    expect(space.getByText('sirtap: channels').closest('li')).toHaveTextContent('18 GB');
    expect(space.getByText('cistest: not given out').closest('li')).toHaveTextContent('11 GB');
    expect(space.getByText('given to no programme').closest('li')).toHaveTextContent('40 GB');
    expect(space.getByText(/6.7 GB are taken now/)).toBeInTheDocument();
    const server = within(screen.getByRole('heading', { name: 'Server' }).closest('section')!);
    expect(server.getByText('sftp.nato.landing.iaas.refresquito.io')).toBeInTheDocument();
    expect(server.getByText(/^Applied: /)).toBeInTheDocument();
    expect(server.getByText('None waiting to be scanned')).toBeInTheDocument();
  });
  it('works with git alone and says that the host has not reported', async () => {
    view = undefined;
    await show('nato/landing');
    expect(await screen.findByText('The host has not reported on this mailbox')).toBeInTheDocument();
    const l = await lane('sirtap');
    expect(l.getAllByText('Not known').length).toBeGreaterThan(3);
    expect(l.queryByText('Working')).toBeNull();
    expect(l.getByText('its networks are not known')).toBeInTheDocument();
    expect(text()).not.toMatch(/None waiting|none can reach|Applied/);
    expect(screen.getByText(/How much is taken is not known/)).toBeInTheDocument();
  });
  it('paints only the programme that has the problem', async () => {
    const c = view!.report!.parts!.cistest;
    c.keycloak = 'unreachable';
    Object.assign(c.archive!, { outbox_files: 6, outbox_mb: 3100, oldest: seconds(2000), last_collected: seconds(2000) });
    await show('nato/landing');
    expect((await lane('cistest')).getByText('Has a problem')).toBeInTheDocument();
    expect((await lane('sirtap')).getByText('Working')).toBeInTheDocument();
    expect(screen.getByText('2 problems')).toBeInTheDocument();
    expect(screen.getByText('The Keycloak of cistest does not answer: nobody of cistest can sign in')).toBeInTheDocument();
    expect(screen.getByText(/3.1 GB of 5 GB are taken/)).toBeInTheDocument();
    expect(screen.getByText(/refresquito-backup mailbox status/)).toBeInTheDocument();
  });
  it('says since when there is no news', async () => {
    view!.report!.at = ago(200);
    await show('nato/landing');
    expect(await screen.findByText(/There is no news from the mailbox since/)).toHaveTextContent(String(new Date(view!.report!.at).getFullYear()));
    expect(screen.queryByText('Working')).toBeNull();
    expect(screen.getByText(/6.7 GB were taken when it last reported/)).toBeInTheDocument();
  });
  it('says that there is no report, that it is not known who is connected, and that a part was cut', async () => {
    view = { ...view!, report: null, programmes: null, cut: true };
    await show('nato/landing');
    expect(await screen.findByText('The mailbox has not reported to the host')).toBeInTheDocument();
    expect(screen.getByText('The report was too long and part of it was left out')).toBeInTheDocument();
    expect(text()).not.toMatch(/Not connected|none can reach/);
  });
  it('shows why a part was refused, as text', async () => {
    view!.parts!.cistest = { git: DIGESTS.cistest, published: '0', problems: ['users.<img src=x>: not a valid user name'] };
    await show('nato/landing');
    expect(await screen.findByText('users.<img src=x>: not a valid user name')).toBeInTheDocument();
    expect(screen.getByText('cistest: its last file was refused. It goes on with the one before')).toBeInTheDocument();
    expect(screen.getByText('Applied, but not the last file of cistest')).toBeInTheDocument();
  });
  it('after the merge that takes a user out, waits for the host to read it', async () => {
    delete (files!.parts.sirtap.file as ProgrammeFile).users!['m.lang'];
    files!.parts.sirtap.digest = 'b'.repeat(64);
    await show('nato/landing');
    expect(await screen.findByText(/^sirtap: the host has not read the last change of its file yet.*can still sign in$/)).toBeInTheDocument();
    expect(screen.getByText('Waiting: the host has not read the last change of sirtap')).toBeInTheDocument();
    expect((await lane('sirtap')).queryByText('Working')).toBeNull();
    expect((await lane('cistest')).getByText('Working')).toBeInTheDocument();
    expect(text()).not.toMatch(/Applied/);
  });
  it('tells a programme without its file and one without space', async () => {
    delete files!.parts.cistest;
    delete (files!.parts.zone.file as ZoneFile).limits_mb.sirtap;
    await show('nato/landing');
    expect(await screen.findByText(/^cistest has space but no file yet/)).toBeInTheDocument();
    expect(screen.getByText(/^sirtap has a file but no space/)).toBeInTheDocument();
  });
  it('does not say that no network can reach it when the list was cut', async () => {
    view!.cut = true;
    view!.programmes!.sirtap.sources = [];
    await show('nato/landing');
    expect((await lane('sirtap')).getByText('its networks are not known')).toBeInTheDocument();
    expect((await lane('cistest')).getByText('there may be more')).toBeInTheDocument();
    expect(text()).not.toMatch(/none can reach/);
  });
  it('says that none can reach it when the list is whole and empty', async () => {
    view!.programmes!.sirtap.sources = [];
    await show('nato/landing');
    expect((await lane('sirtap')).getByText('none can reach it')).toBeInTheDocument();
    expect(text()).not.toMatch(/there may be more/);
  });
  it('says when more is given out than the disk has', async () => {
    view!.report!.disk_mb = 50000;
    const first = await show('nato/landing');
    expect(await screen.findByText('The programmes have 60 GB between them, and the disk has 50 GB.')).toBeInTheDocument();
    first.unmount();
    view!.report!.disk_mb = 60000;
    await show('nato/landing');
    await lane('sirtap');
    expect(text()).not.toMatch(/between them/);
  });
  it('says that the mailbox could not apply its configuration', async () => {
    view!.report!.result = 'failed';
    await show('nato/landing');
    expect(await screen.findByText(/^The mailbox could not apply its configuration/)).toBeInTheDocument();
    expect(screen.getByText('The mailbox could not apply it')).toBeInTheDocument();
    expect(text()).not.toMatch(/Applied/);
  });
  it('does not say applied when the host had no time to look at the files', async () => {
    for (const p of ['zone', 'sirtap', 'cistest']) view!.parts![p].git = null;
    await show('nato/landing');
    expect((await lane('sirtap')).getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('The host has not looked at the last file of cistest, sirtap, and the zone')).toBeInTheDocument();
    expect(text()).not.toMatch(/Applied|could not be used/);
  });
  it('says that the mailbox refused something without a name', async () => {
    Object.assign(view!.report!, { result: 'refused', parts: {} });
    await show('nato/landing');
    expect(await screen.findByText('The mailbox did not accept a part of its configuration, and does not say which one')).toBeInTheDocument();
    expect(screen.getByText('Not all of it is applied')).toBeInTheDocument();
  });
  it('draws what the real host makes', async () => {
    files = hostFiles();
    view = hostView();
    view.report!.at = ago(3);
    await show('nato/landing');
    expect((await lane('cistest')).getByText('Has a problem')).toBeInTheDocument();
    expect((await lane('sirtap')).getByText('Working')).toBeInTheDocument();
    expect(screen.getByText(/cistest is over its limit/)).toBeInTheDocument();
    expect(screen.getByText(/notes\.txt: the name is not/)).toBeInTheDocument();
    expect(screen.queryByTestId('mbx-lane-notes.txt')).toBeNull();
  });
  it('shows a change that is on its way', async () => {
    answer = { pulls: [{ number: 250, title: '[can send] m.lang <b>', url: 'https://github.com/x/pull/250', branch: 'console/mailbox-nato-landing-sirtap-mc1', created: '' }] };
    await show('nato/landing');
    expect(await screen.findByText('[can send] m.lang <b>')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /See pull request #250/ })).toHaveAttribute('href', 'https://github.com/x/pull/250');
  });
});

describe('a mailbox that is new, or is not there', () => {
  it('says that nobody can use it yet', async () => {
    files = undefined;
    view = undefined;
    await show('nato/landing');
    expect(await screen.findByRole('heading', { name: 'Nobody can use this mailbox yet' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('says that there is none in another place', async () => {
    await show('nato/sirtap');
    expect(await screen.findByText('There is no mailbox in nato/sirtap')).toBeInTheDocument();
  });
  it.each(['nato%20%3B%20id/landing', 'nato/landing%3Bid', 'nato/m2m', '%24(id)/landing', 'NATO/landing'])('draws and asks nothing for an address that is not of a mailbox (%s)', async at => {
    answer = undefined;
    zoneOk = false;
    await show(at);
    expect(await screen.findByText(/^There is no mailbox in /)).toBeInTheDocument();
    expect(asked).toEqual([]);
    expect(document.querySelector('code, pre')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Pages of the mailbox' })).toBeNull();
  });
  it('does not take a silent git for a new mailbox', async () => {
    answer = undefined;
    await show('nato/landing');
    expect(await screen.findByText('The files in git cannot be read now')).toBeInTheDocument();
    expect(screen.queryByText('Nobody can use this mailbox yet')).toBeNull();
    expect((await lane('sirtap')).getAllByText('Not known').length).toBeGreaterThan(0);
    expect(text()).not.toMatch(/no channels|\b0 users/);
  });
  it('stays up when nothing answers', async () => {
    answer = undefined;
    zoneOk = false;
    await show('nato/landing');
    expect(await screen.findByText('It is not known which programmes use this mailbox')).toBeInTheDocument();
    expect(screen.getByText('The state of the platform cannot be read now')).toBeInTheDocument();
  });
  it('does not say that nobody can use it when the file of the zone cannot be read', async () => {
    files!.parts = { zone: { unread: true, rev: 'z', problems: [{ key: 'file.notJson' }] } };
    view = undefined;
    await show('nato/landing');
    expect(await screen.findByText('The file of the zone in git cannot be read')).toBeInTheDocument();
    expect(screen.getByText(/file\.notJson|not valid JSON/)).toBeInTheDocument();
    expect(text()).not.toMatch(/Nobody can use/);
  });
  it('says that nobody can use it when the file of the zone gives no space', async () => {
    files!.parts = { zone: { file: { ...(files!.parts.zone.file as ZoneFile), limits_mb: {} }, rev: 'z' } };
    view = undefined;
    await show('nato/landing');
    expect(await screen.findByRole('heading', { name: 'Nobody can use this mailbox yet' })).toBeInTheDocument();
  });
});

describe('Channels', () => {
  it('shows who sends and who takes, with the space', async () => {
    await show('nato/landing/channels?programme=sirtap');
    expect(await screen.findByRole('heading', { level: 1, name: 'Channels' })).toBeInTheDocument();
    const orders = within(screen.getByRole('heading', { level: 2, name: 'orders' }).closest('section')!);
    expect(within(orders.getByRole('list', { name: 'Send' })).getByText('j.perez')).toBeInTheDocument();
    expect(within(orders.getByRole('list', { name: 'Take' })).getByText('app-orders')).toBeInTheDocument();
    expect(orders.getByText('files up to 100 MB')).toBeInTheDocument();
    expect(orders.getByText('kept 48 hours')).toBeInTheDocument();
    expect(screen.getByText('Still to give').parentElement).toHaveTextContent('7 GB');
  });
  it('shows what is given out also without a space, and that there is no archive', async () => {
    delete (files!.parts.zone.file as ZoneFile).limits_mb.sirtap;
    delete (files!.parts.sirtap.file as ProgrammeFile).archive;
    await show('nato/landing/channels?programme=sirtap');
    expect((await screen.findByText('Given to its channels')).parentElement).toHaveTextContent('18 GB');
    expect(screen.getByText('Outbox of the archive').parentElement).toHaveTextContent('No archive');
    expect(screen.getByText('Still to give').parentElement).toHaveTextContent('Not known');
  });
  it('says nobody only when the file says so', async () => {
    (files!.parts.sirtap.file as ProgrammeFile).channels!.orders.members = { 'j.perez': 'w' };
    await show('nato/landing/channels?programme=sirtap');
    const orders = within((await screen.findByRole('heading', { name: 'orders' })).closest('section')!);
    expect(orders.getByRole('list', { name: 'Take' })).toHaveTextContent('nobody');
  });
  it('tells a missing file from one that cannot be read', async () => {
    delete files!.parts.sirtap;
    const first = await show('nato/landing/channels?programme=sirtap');
    expect(await screen.findByText('sirtap has no file in git')).toBeInTheDocument();
    expect(screen.getByText('Still to give').parentElement).toHaveTextContent('Not known');
    first.unmount();
    files!.parts.sirtap = { unread: true };
    await show('nato/landing/channels?programme=sirtap');
    expect(await screen.findByText('The file of sirtap cannot be read')).toBeInTheDocument();
  });
});

describe('Users', () => {
  const row = async (name: string) => within((await screen.findByText(name, { selector: 'b' })).closest('tr')!);
  it('shows what Keycloak says and the last sign-in', async () => {
    await show('nato/landing/users?programme=sirtap');
    expect((await row('m.lang')).getByText('Not in the group')).toBeInTheDocument();
    expect((await row('m.lang')).getByText('Not known')).toBeInTheDocument(); // its last sign-in
    expect((await row('j.perez')).getByText('never')).toBeInTheDocument();
    // what it signs in as goes in the cell of its name
    expect((await row('j.perez')).getByText('sirtap.j.perez').closest('td')).toHaveTextContent(/^j\.perez/);
    expect(screen.getByText('Cannot sign in: m.lang')).toBeInTheDocument();
    expect(screen.getByText(/sftp-nato-landing-sftpgo-0/)).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['User', 'Keycloak', 'Channels', 'Last sign-in', 'Keys']);
  });
  it('does not repeat an old answer as the one of now', async () => {
    view!.report!.at = ago(60);
    await show('nato/landing/users?programme=sirtap');
    expect((await row('m.lang')).getByText('Before: Not in the group')).toBeInTheDocument();
    expect(screen.queryByText('Lets it in')).toBeNull();
    expect(screen.queryByText(/Cannot sign in/)).toBeNull();
  });
});

describe('Archive', () => {
  it('shows what the mailbox reports and says what is not here yet', async () => {
    await show('nato/landing/archive?programme=sirtap');
    expect(await screen.findByText('Last collected')).toBeInTheDocument();
    expect(screen.getByText('4,182')).toBeInTheDocument();
    expect(screen.getByText('2 minutes ago')).toBeInTheDocument();
    expect(screen.getByText('1,825 days')).toBeInTheDocument();
    expect(screen.getByText('Nothing waits')).toBeInTheDocument();
    expect(screen.getByText(/are not here yet/)).toBeInTheDocument();
    expect(text()).not.toMatch(/Complete/);
  });
  it('does not say 0 for what nobody reported', async () => {
    view = undefined;
    await show('nato/landing/archive?programme=sirtap');
    for (const k of ['Last record', 'Waiting in the mailbox', 'Last collected', 'Oldest that waits']) expect((await screen.findByText(k)).parentElement).toHaveTextContent('Not known');
    expect(text()).not.toMatch(/\b0 MB|Nothing waits/);
  });
  it('dates the figures of an old report', async () => {
    view!.report!.at = ago(60);
    await show('nato/landing/archive?programme=sirtap');
    for (const k of ['Last record', 'Waiting in the mailbox', 'Last collected', 'Oldest that waits']) expect((await screen.findByText(k)).parentElement).toHaveTextContent(/as of/);
  });
});

describe('a Keycloak that does not answer', () => {
  beforeEach(() => { view!.report!.parts!.sirtap.keycloak = 'unreachable'; });
  it('lets nobody in, the collector neither', async () => {
    await show('nato/landing/archive?programme=sirtap');
    expect((await screen.findByText('Collector in Keycloak')).nextElementSibling).toHaveTextContent('Not known');
    expect(text()).not.toMatch(/Lets it in/);
  });
  it('says of each user only what it said before', async () => {
    await show('nato/landing/users?programme=sirtap');
    expect((await screen.findByText('m.lang')).closest('tr')).toHaveTextContent('Before: Not in the group');
    expect(screen.queryByText('Lets it in')).toBeNull();
    expect(screen.queryByText(/Cannot sign in/)).toBeNull();
  });
});

describe('where the copies are kept', () => {
  const where = async () => (await screen.findByText('Kept on')).nextElementSibling;
  it('is known while the host publishes', async () => {
    await show('nato/landing/archive?programme=sirtap');
    expect(await where()).toHaveTextContent('the backup server of nato/sirtap');
  });
  it('is not known when it stopped', async () => {
    generated = 40;
    await show('nato/landing/archive?programme=sirtap');
    expect(await where()).toHaveTextContent('Not known');
  });
});

describe('a change that is not applied yet', () => {
  it.each(['', '/channels', '/users', '/archive'])('is told on every page (%s)', async tab => {
    view!.report!.applied = 'none';
    await show(`nato/landing${tab}?programme=sirtap`);
    const title = await screen.findByText('The last change is not applied yet');
    expect(title.parentElement).toHaveAttribute('data-tone', 'info');
  });
  it('is not told when all is applied', async () => {
    await show('nato/landing');
    await lane('sirtap');
    expect(text()).not.toMatch(/not applied yet/);
  });
});

describe('moving around', () => {
  it('keeps the programme from one page to another', async () => {
    await show('nato/landing/channels?programme=sirtap');
    await screen.findByRole('heading', { level: 1, name: 'Channels' });
    const nav = within(screen.getByRole('navigation', { name: 'Pages of the mailbox' }));
    expect(nav.getByRole('link', { name: 'Channels' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/console/infrastructure/mailboxes/nato/landing/users?programme=sirtap');
    fireEvent.click(screen.getByRole('link', { name: 'cistest' }));
    expect(await screen.findByRole('heading', { name: 'exchange' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'orders' })).toBeNull();
  });
  it('says when the programme of the address is not in the mailbox', async () => {
    await show('nato/landing/channels?programme=nowhere');
    expect(await screen.findByText('nowhere is not in this mailbox. This is cistest.')).toBeInTheDocument();
  });
  it.each(['', '/channels', '/users', '/archive'])('has its headings in order and no button (%s)', async tab => {
    await show(`nato/landing${tab}?programme=sirtap`);
    await screen.findByRole('navigation', { name: 'Pages of the mailbox' });
    const levels = headings();
    expect(levels[0]).toBe(1);
    expect(levels.filter(l => l === 1)).toHaveLength(1);
    levels.forEach((l, i) => expect(l - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the texts', () => {
  it('says "fichero" for a file in Spanish, and "archivado" for the archive', () => {
    for (const [k, m] of Object.entries(MAILBOX)) expect([k, m.es]).toEqual([k, expect.not.stringMatching(/\barchivos?\b/i)]);
    expect(MAILBOX['mbx.tab.archive'].es).toBe('Archivado');
  });
  it('has the singular and the plural in Spanish', async () => {
    const first = await show('nato/landing/users?programme=sirtap', { lang: 'es' });
    expect(await screen.findByText('No puede entrar: m.lang')).toBeInTheDocument();
    first.unmount();
    view!.report!.parts!.sirtap.users!['j.perez'].keycloak = 'missing';
    const second = await show('nato/landing/users?programme=sirtap', { lang: 'es' });
    expect(await screen.findByText('No pueden entrar: j.perez y m.lang')).toBeInTheDocument();
    second.unmount();
    const third = await show('nato/landing', { lang: 'es' });
    expect((await lane('sirtap')).getByText('2 de ellos no pueden entrar')).toBeInTheDocument();
    third.unmount();
    view!.report!.parts!.sirtap.users!['j.perez'].keycloak = 'ok';
    const f = files!.parts.cistest.file as ProgrammeFile;
    f.channels!.exchange.keep_hours = 1;
    f.archive!.keep_days = 1;
    view!.report!.parts!.cistest.users!.trial.keycloak = 'missing';
    await show('nato/landing', { lang: 'es' });
    expect((await lane('sirtap')).getByText('1 de ellos no puede entrar')).toBeInTheDocument();
    const l = await lane('cistest');
    expect(l.getByText('no puede entrar')).toBeInTheDocument();
    expect(l.getByText('los ficheros se van en 1 hora como mucho')).toBeInTheDocument();
    expect(l.getByText('copias cifradas, 1 día')).toBeInTheDocument();
  });
  it('has all of them in both languages', () => {
    for (const [k, m] of Object.entries(MAILBOX)) {
      expect([k, m.es]).toEqual([k, expect.stringMatching(/./)]);
      expect([k, (m.es!.match(/\{\w+\}/g) ?? []).sort()]).toEqual([k, (m.en.match(/\{\w+\}/g) ?? []).sort()]);
    }
  });
  it('is in Spanish when the console is', async () => {
    await show('nato/landing', { lang: 'es' });
    expect(await screen.findByText('El camino de un fichero')).toBeInTheDocument();
    expect(screen.getAllByText('Funciona').length).toBeGreaterThan(0);
    expect(text()).not.toMatch(/mbx\./);
  });
});
