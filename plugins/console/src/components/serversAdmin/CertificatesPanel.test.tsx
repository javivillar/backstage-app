import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import type { CaCertificate, CaState, ConsolePull, ServerConfigFile } from '../../zone';
import { CertificatesPanel } from './CertificatesPanel';

const UNDER = 'nato.sirtap.iaas.refresquito.io';
const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const cert = (name: string, from: number, to: number, more: Partial<CaCertificate> = {}): CaCertificate => ({ name, others: 0, by: 'cert-manager', from: at(from), to: at(to), ...more });
const stateOf = (more: Partial<CaState> = {}): CaState => ({
  digest: 'd1', result: 'ok', detail: '', at: at(0), settings: { defaultDays: 30, maxDays: 90, extraNames: [`web.${UNDER}`] }, since: '2026-06-01T10:00:00Z', total: 2, ending: 1, intermediateEnd: '2031-01-01T10:00:00Z',
  certificates: [cert(`long.platform.${UNDER}`, 0, 90, { others: 2 }), cert(`late.platform.${UNDER}`, -80, 10)], ...more,
});
const file: ServerConfigFile = { zone: 'nato', program: 'sirtap', component: 'ca', rev: 'sha-1', digest: 'd1', readable: true, defaultDays: 30, maxDays: 90, extraNames: [`web.${UNDER}`] };
let posts: Array<{ url: string; body: any }> = [];
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  posts.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  return new Response('{"ok":true,"pull":{"number":12,"url":"https://github.com/x/pull/12"}}');
};
type Show = { state?: CaState | null; file?: ServerConfigFile | null; pulls?: ConsolePull[]; editable?: boolean };
const show = (o: Show = {}) =>
  renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake }]]}>
      <CertificatesPanel zone="nato" program="sirtap" fqdn={UNDER} state={o.state === null ? undefined : o.state ?? stateOf()} file={o.file === null ? undefined : o.file ?? file} pulls={o.pulls ?? []} editable={o.editable ?? true} onDone={() => undefined} />
    </TestApiProvider>,
  );
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => screen.getByRole('button', { name: 'Create pull request' });

beforeEach(() => {
  posts = [];
});

describe('the certificates of a cluster', () => {
  it('shows first what ends soon, who asked for it and since when the list counts', async () => {
    await show();
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(r => r.textContent ?? '');
    expect(rows[0]).toContain(`late.platform.${UNDER}`);
    expect(rows[0]).toContain('Ends soon');
    expect(rows[1]).toContain('and 2 more');
    expect(rows[1]).toContain('Valid');
    expect(screen.getByText(/signed since 6\/1\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Applied')).toBeInTheDocument();
    expect(screen.getByText(`web.${UNDER}`, { selector: 'span,code,div,li' })).toBeInTheDocument();
  });
  it('says how many there are when not all are shown', async () => {
    await show({ state: stateOf({ total: 640 }) });
    expect(screen.getByText(/2 of 640/)).toBeInTheDocument();
  });
  it('only figures when the names did not come', async () => {
    await show({ state: stateOf({ certificates: undefined, total: 7, ending: 0 }) });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(/names are only in the portal of that cluster/)).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });
  it('what is not known is not zero nor green', async () => {
    await show({ state: { digest: 'd1', result: 'ok', detail: '', at: at(-1), certificates: [cert('a.x', 0, 90)] } });
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('Applied')).toBeNull();
    expect(screen.queryByText('Valid')).toBeNull();                 // an old report
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
  it('a file that the host does not publish says why', async () => {
    await show({ state: stateOf({ digest: 'd0', hostProblems: ['extra_names[0]: it has an address in the internal DNS'] }) });
    expect(screen.getByText('Refused by the server').parentElement).toHaveTextContent('The host does not publish it: extra_names[0]: it has an address');
    expect(screen.queryByText('On its way')).toBeNull();
  });
  it('one that ended and was not renewed stays in sight', async () => {
    await show({ state: stateOf({ ended: 1, certificates: [cert('dead.x', -31, -1)] }) });
    expect(within(screen.getByRole('table')).getByText('Ended, not renewed')).toBeInTheDocument();
  });
  it('the extra names of another cluster are not "None"', async () => {
    await show({ state: stateOf({ settings: { defaultDays: 30, maxDays: 90 }, certificates: undefined }), editable: false });
    expect(screen.queryByText('None')).toBeNull();
    expect(screen.getByText(/They are only in the portal of that cluster/)).toBeInTheDocument();
  });
  it('an image that does not report it', async () => {
    await show({ state: null });
    expect(screen.getByText(/older than 0\.1\.9/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('a CA that does not sign for the cluster yet says so, with no form', async () => {
    await show({ state: stateOf({ settings: undefined, result: 'waiting', detail: 'run core-ca on the host', digest: 'none', certificates: [] }), file: null });
    expect(screen.getByText(/run core-ca on the host/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
  it('a maximum that waits names what it waits for', async () => {
    await show({ state: stateOf({ result: 'waiting', detail: 'the shorter maximum waits', waitsUntil: '2027-03-04T10:00:00Z', certificates: [cert('a.x', 0, 90, { blocks: true })] }) });
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText('The maximum waits for it')).toBeInTheDocument();
    expect(screen.getByText(/3\/4\/2027/)).toBeInTheDocument();
  });
});

describe('the form', () => {
  it('is only where it can be written', async () => {
    await show({ editable: false });
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
  it('sends the whole file over the one that was read', async () => {
    await show();
    expect(send()).toBeDisabled();
    type(/Default life/, '20');
    type(/More names/, `web.${UNDER}\napi.${UNDER}`);
    expect(screen.getByText(`api.${UNDER} can be signed`)).toBeInTheDocument();
    expect(screen.queryByText(/waits while/)).toBeNull();
    fireEvent.click(send());
    expect(await screen.findByText(/Pull request #12 created/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toContain('/infra/servers/ca');
    expect(posts[0].body).toEqual({ zone: 'nato', program: 'sirtap', base: 'sha-1', default_days: 20, max_days: 90, extra_names: JSON.stringify([`web.${UNDER}`, `api.${UNDER}`]) });
  });
  it('a shorter maximum says before sending what it waits for', async () => {
    await show();
    type(/Longest life/, '60');
    expect(screen.getByText(/waits while/)).toHaveTextContent('now 2');
    expect(send()).toBeEnabled();
  });
  it('a name that goes says what happens with its certificate', async () => {
    await show();
    type(/More names/, '');
    expect(screen.getByText(/works until it ends, and is not renewed/)).toBeInTheDocument();
  });
  it('does not send what the host would refuse', async () => {
    await show();
    for (const [label, value] of [[/Longest life/, '91'], [/Longest life/, '20'], [/Default life/, '0'], [/Default life/, 'x'], [/More names/, `iam.${UNDER}`], [/More names/, `a.${UNDER}\na.${UNDER}`]] as Array<[RegExp, string]>) {
      const was = (screen.getByLabelText(label) as HTMLInputElement).value;
      type(label, value);
      expect(send()).toBeDisabled();
      type(label, was);
    }
  });
  it('waits for the change that is open', async () => {
    await show({ pulls: [{ number: 9, title: '', url: 'https://github.com/x/pull/9', branch: 'console/servercfg-nato-sirtap-ca-mc1' } as unknown as ConsolePull] });
    expect(screen.getByText('A change is waiting')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
  it('a file that cannot be read is corrected in git', async () => {
    await show({ file: { ...file, readable: false } });
    expect(screen.getByText(/cannot be read/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
});
