import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import type { ConsolePull, ServerConfigFile, ServerConfigState } from '../../zone';
import { BackupPanel } from './BackupPanel';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const bucket = (name: string, more = {}) => ({ name, lock: 'unlocked', vault: true, identity: true, objects: 1200, bytes: 3 * 2 ** 30, lastWrite: ago(5), lastGeneration: 'gen-2026-12-30', managed: false, ...more });
const configOf = (more: Partial<ServerConfigState> = {}): ServerConfigState => ({
  digest: 'd1', result: 'ok', detail: '', at: ago(2), countedAt: ago(30), pending: [], copies: { daily: 14, weekly: 8 }, disks: [{ mount: '/srv/backup', pct: 41 }], alerts: [], lastVerify: { at: ago(60), ok: true },
  buckets: [bucket('velero'), bucket('by-hand', { objects: 0, bytes: 0, lastWrite: undefined }), bucket('reports', { managed: true, key: 'delivered', lock: 'locked(compliance,30d)' }), bucket('older', { managed: true, key: 'stopped', identity: false, lock: 'locked(compliance,9d)' })], ...more,
});
const file: ServerConfigFile = { zone: 'nato', program: 'sirtap', component: 'backup', rev: 'sha-1', digest: 'd1', readable: true, buckets: [{ name: 'reports', lock_days: 30 }] };
let posts: Array<{ url: string; body: any }> = [];
let refuse: string | undefined;
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  posts.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  return refuse ? new Response(JSON.stringify({ error: refuse }), { status: 400 }) : new Response('{"ok":true,"pull":{"number":12,"url":"https://github.com/x/pull/12"}}');
};
type Show = { config?: ServerConfigState | null; file?: ServerConfigFile | null; pulls?: ConsolePull[]; editable?: boolean };
const element = (o: Show) => (
  <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
    <BackupPanel zone="nato" program="sirtap" config={o.config === null ? undefined : o.config ?? configOf()} file={o.file === null ? undefined : o.file ?? file} pulls={o.pulls ?? []} editable={o.editable ?? true} onDone={() => undefined} />
  </TestApiProvider>
);
const show = (o: Show = {}) => renderInTestApp(element(o));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const send = () => screen.getByRole('button', { name: 'Create pull request' });
const row = (name: string) => within(screen.getByText(name).closest('tr')!);

beforeEach(() => {
  posts = [];
  refuse = undefined;
});

describe('what a backup server has', () => {
  it('shows each bucket, whose it is and what can be done', async () => {
    await show();
    expect(row('velero').getByText('Of the platform')).toBeInTheDocument();
    expect(row('velero').getByText(/1,200 objects · 3 GiB/)).toBeInTheDocument();
    expect(row('velero').getByText('2026-12-30')).toBeInTheDocument();
    expect(row('by-hand').getByText('Empty')).toBeInTheDocument();
    expect(row('by-hand').getByText('Never')).toBeInTheDocument();
    expect(row('reports').getByText('30 days')).toBeInTheDocument();
    expect(row('older').getByText('Key stopped')).toBeInTheDocument();
    for (const name of ['velero', 'by-hand', 'older']) expect(row(name).queryByRole('button')).toBeNull();
    expect(row('reports').getByRole('button', { name: 'Stop the key of reports' })).toBeInTheDocument();
    expect(screen.getByText('Applied')).toBeInTheDocument();
    expect(screen.getByText('14 daily and 8 weekly')).toBeInTheDocument();
  });
  it('says what the server says of the change', async () => {
    await show({ config: configOf({ result: 'waiting', detail: 'OpenBao is sealed', buckets: [] }), file: { ...file, buckets: [{ name: 'fresh-1' }] } });
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText(/The server says: OpenBao is sealed/)).toBeInTheDocument();
    expect(row('fresh-1').getByText('On its way')).toBeInTheDocument();
  });
  it('does not call applied what is old, nor what is another file', async () => {
    const { rerender } = await show({ config: configOf({ at: ago(40) }) });
    expect(screen.getByText('Unknown: the server does not report')).toBeInTheDocument();
    rerender(element({ file: { ...file, digest: 'd2' } }));
    expect(screen.queryByText('Applied')).toBeNull();
  });
  it('gives the date of a reduction', async () => {
    await show({ config: configOf({ pending: [{ what: 'copies', daily: 7, weekly: 4, at: '2027-01-07T10:00:00Z' }] }) });
    expect(screen.getByText(/From 1\/7\/2027: 7 daily and 4 weekly\. The older copies are deleted then/)).toBeInTheDocument();
  });
  it('gives no all-clear when the server does not know', async () => {
    await show({ config: configOf({ missing: { backup: 'too slow' }, buckets: [], alerts: [], disks: [], copies: undefined, lastVerify: undefined, countedAt: undefined }) });
    expect(screen.getAllByText('Not known: too slow').length).toBeGreaterThanOrEqual(3);
    for (const text of ['None', 'None yet', 'It has no buckets.', 'On its way']) expect(screen.queryByText(text)).toBeNull();
    expect(row('reports').getByText('Not known')).toBeInTheDocument();
    expect(screen.getByText(/cannot be changed until the server says what it has/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('says that its store is down', async () => {
    await show({ config: configOf({ running: false, buckets: [], alerts: ['ALERT store-down'] }), file: null });
    expect(screen.getByText('Not known: its store is down')).toBeInTheDocument();
    expect(screen.queryByText('It has no buckets.')).toBeNull();
    expect(screen.getByText('store-down')).toBeInTheDocument();
  });
  it('says that a key was stopped on the server', async () => {
    await show({ config: configOf({ buckets: [bucket('reports', { managed: true, key: 'stopped-there', identity: false, lock: 'locked(compliance,30d)' })] }) });
    expect(row('reports').getByText('Key stopped on the server')).toBeInTheDocument();
  });
  it('keeps the buckets of before when git has no file any more', async () => {
    await show({ file: null });
    click('Add a bucket');
    type(/^Name/, 'extra');
    expect(screen.queryByText(/reports: its key stops/)).toBeNull();
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(JSON.parse(posts[0].body.buckets)).toEqual([{ name: 'reports', lock_days: 30 }, { name: 'extra' }]);
    expect(posts[0].body.copies).toBeUndefined();
  });
  it('says what more copies cost', async () => {
    await show();
    type('Daily copies', '60');
    expect(screen.getByText(/More copies take more room\. Now: \/srv\/backup 41 %/)).toBeInTheDocument();
    type('Daily copies', '14');
    expect(screen.queryByText(/take more room/)).toBeNull();
  });
  it('is only read where nothing can be changed', async () => {
    await show({ editable: false });
    expect(screen.getByText('velero')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('invents nothing of a server that does not report', async () => {
    await show({ config: null });
    expect(screen.getByText(/older than 0\.1\.3/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('waits for the change that is asked, and does not touch a file it cannot read', async () => {
    const { rerender } = await show({ pulls: [{ number: 9, title: '', url: 'https://github.com/x/pull/9', branch: 'console/servercfg-nato-sirtap-backup-mc4a1b', created: '' }] });
    expect(screen.getByRole('link', { name: /pull request #9/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
    rerender(element({ file: { ...file, readable: false } }));
    expect(screen.getByText(/cannot be read/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
});

describe('the change of a backup server', () => {
  it('makes a bucket, and says where its key will be', async () => {
    await show();
    expect(send()).toBeDisabled();
    click('Add a bucket');
    expect(send()).toBeDisabled();
    type('Name', 'journal-a');
    expect(screen.getByText('Its key will be in OpenBao: platform/backup-clients/journal-a')).toBeInTheDocument();
    expect(screen.getByLabelText('Second copy in the vault')).toBeDisabled();
    type('Lock, in days', '365');
    fireEvent.click(screen.getByLabelText('Second copy in the vault'));
    expect(screen.getByText('Bucket journal-a is made')).toBeInTheDocument();
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #12 created/)).toBeInTheDocument();
    expect(posts[0].url).toBe('http://b/api/cluster/infra/servers/backup');
    expect(posts[0].body).toEqual({ zone: 'nato', program: 'sirtap', base: 'sha-1', buckets: JSON.stringify([{ name: 'reports', lock_days: 30 }, { name: 'journal-a', lock_days: 365, vault: false }]) });
  });
  it('stops a key without hiding that the data stays', async () => {
    await show();
    click('Stop the key of reports');
    expect(screen.getByText('reports: its key stops working. Its data stays.')).toBeInTheDocument();
    click('Keep the key of reports');
    expect(send()).toBeDisabled();
    click('Stop the key of reports');
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(posts[0].body.buckets).toBe('[]');
  });
  it('offers not to make one that is not made yet', async () => {
    await show({ file: { ...file, buckets: [...file.buckets!, { name: 'fresh-1' }] } });
    click('Do not make fresh-1');
    expect(screen.getByText('Bucket fresh-1 is not made')).toBeInTheDocument();
    expect(screen.queryByText(/fresh-1: its key stops/)).toBeNull();
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(JSON.parse(posts[0].body.buckets)).toEqual([{ name: 'reports', lock_days: 30 }]);
  });
  it('gives the key back to one that was here, with what was chosen for it', async () => {
    await show();
    click('Add a bucket');
    type('Name', 'older');
    expect(screen.getByText(/It was here before/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Lock, in days')).toBeNull();
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(JSON.parse(posts[0].body.buckets)).toEqual([{ name: 'reports', lock_days: 30 }, { name: 'older', lock_days: 9 }]);
  });
  it('warns before it asks for fewer copies, and not for more', async () => {
    await show();
    type('Daily copies', '30');
    expect(screen.queryByText(/Fewer copies/)).toBeNull();
    type('Daily copies', '7');
    expect(screen.getByRole('alert')).toHaveTextContent(/Fewer copies: 7 days after it is accepted/);
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(posts[0].body.copies).toBe('{"daily":7,"weekly":8}');
  });
  it('does not send what is wrong', async () => {
    await show();
    type('Weekly copies', '3');
    expect(screen.getByText('A whole number from 4 to 52')).toBeInTheDocument();
    expect(send()).toBeDisabled();
    type('Weekly copies', '8');
    click('Add a bucket');
    for (const [name, why] of [['Ab', /3 to 41/], ['velero', /of the platform/], ['by-hand', /There is one/], ['reports', /There is one/]] as Array<[string, RegExp]>) {
      type('Name', name);
      expect(screen.getByText(why)).toBeInTheDocument();
      expect(send()).toBeDisabled();
    }
    type('Name', 'good-one');
    type('Lock, in days', '1826');
    expect(send()).toBeDisabled();
  });
  it('writes the first file only with what is asked', async () => {
    await show({ file: null, config: configOf({ digest: 'none' }) });
    expect(screen.getByText('Nothing has been asked for from here')).toBeInTheDocument();
    type('Daily copies', '20');
    fireEvent.click(send());
    await screen.findByText(/Pull request #12 created/);
    expect(posts[0].body).toEqual({ zone: 'nato', program: 'sirtap', base: '', copies: '{"daily":20,"weekly":8}' });
  });
  it('keeps what was typed when it is refused or the file moves', async () => {
    refuse = 'There is already a change of the backup server of nato/sirtap waiting: finish or cancel it first.';
    const { rerender } = await show();
    type('Daily copies', '20');
    fireEvent.click(send());
    expect(await screen.findByText(refuse)).toBeInTheDocument();
    rerender(element({ file: { ...file, rev: 'sha-2' } }));
    expect(screen.getByLabelText('Daily copies')).toHaveValue('20');
    expect(send()).toBeDisabled();
    click('Start again from what it has now');
    expect(screen.getByLabelText('Daily copies')).toHaveValue('14');
  });
});
