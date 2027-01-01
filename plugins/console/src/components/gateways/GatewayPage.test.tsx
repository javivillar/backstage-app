import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import type { Detections, Gateway, GatewaysAnswer, GwFile } from '../../gateways';
import { textOf } from '../../gateways';
import { GatewayPage } from './GatewayPage';
import { GatewaysPage } from './GatewaysPage';

// whole pages with forms: slow on a busy machine
jest.setTimeout(30_000);

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const file = (more: Partial<GwFile> = {}): GwFile => ({
  zone: 'nato', program: 'landing', traffic: 'u2m', part: 'cistest', sources: [{ name: 'office', origin: 'local', cidr: '192.0.2.0/24' }], waf: { mode: 'On', paranoia: 1, body_kb: 1024, max_args: 1000 },
  routes: [{ id: 'petstore', hosts: ['petstore.nato.landing.x.io'], uri: '/*', upstream_id: 'petstore', plugins: { redirect: { http_to_https: true } }, priority: 5 }],
  upstreams: [{ id: 'petstore', upstream_host: 'petstore.platform.nato.cistest.x.io', nodes: { '10.1.1.1:443': 1 } }], ...more,
});
const gateway = (more: Partial<Gateway> = {}): Gateway => ({
  id: 'nato-landing-u2m', zone: 'nato', program: 'landing', traffic: 'u2m', programmes: [{ name: 'cistest', target: '10.1.1.1' }, { name: 'sirtap', target: '10.1.2.1' }], components: ['10.1.3.0/24'],
  vms: [{ name: 'vm-nato-landing-apisix-u2m-0', state: 'RUNNING', ip: '10.1.3.10' }], parts: { cistest: { rev: 'r1', text: textOf(file()) } }, latest: { sha: 'a'.repeat(40), title: 'Switch on', at: ago(90), pull: { number: 227, url: 'https://github.com/x/pull/227' } },
  state: { published: 'd1', withdrawn: false, parts: { cistest: { git: 'x', published: 'x', problems: [] } }, vms: [{ vm: 'vm-nato-landing-apisix-u2m-0', applied: 'd1', result: 'ok', waf: 'loaded', detail: '', at: ago(3) }] }, ...more,
});
let answer: GatewaysAnswer;
let detections: Detections;
let problems: Record<string, string[]>;
let posted: Array<{ id: string; files: Record<string, string>; base: Record<string, string>; why: string; logins: unknown }>;
let refuse: string | undefined;

const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = String(url);
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
  if (init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    if (u.endsWith('/check')) return json({ problems, weak: /DetectionOnly/.test(body.files.cistest ?? '') ? [{ kind: 'mode', part: 'cistest', route: 'petstore' }] : [], title: 'gateways: nato/landing U2M: something' });
    if (refuse) return json({ error: refuse }, 409);
    posted.push(body);
    return json({ ok: true, pull: { number: 300, url: 'https://github.com/x/pull/300' }, logins: body.logins.map((l: { app: string }) => ({ app: l.app, pull: { number: 700, url: 'https://github.com/y/pull/700' } })) });
  }
  if (u.includes('/detections')) return json(detections);
  if (u.includes('/history/')) return json({ files: { cistest: textOf(file({ routes: [] })) } });
  if (u.includes('/history')) return json({ versions: [answer.gateways[0].latest, { sha: 'b'.repeat(40), title: 'Before', at: ago(900), pull: { number: 225, url: 'https://github.com/x/pull/225' } }] });
  if (u.endsWith('/infra/gateways')) return json(answer);
  if (u.includes('/pulls')) return json({ pulls: [] });
  return json({ error: 'no' }, 404);
};
const page = (route = '/g/nato-landing-u2m') =>
  renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }], [fetchApiRef, { fetch: fetchFake as typeof fetch }]]}>
      <Routes>
        <Route path="/g" element={<GatewaysPage />} />
        <Route path="/g/:id" element={<GatewayPage />} />
      </Routes>
    </TestApiProvider>,
    { routeEntries: [route] },
  );
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const click = async (name: string | RegExp) => fireEvent.click(await button(name));
const type = async (label: string | RegExp, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const add = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add to the change' })).toBeEnabled(), { timeout: 3000 });
  await click('Add to the change');
};
const draft = () => screen.findByRole('list', { name: 'Change in preparation' });

beforeEach(() => {
  sessionStorage.clear();
  answer = { allowed: true, writable: true, domain: 'x.io', generated: ago(2), hostRun: ago(3), gateways: [gateway(), gateway({ id: 'nato-landing-m2m', traffic: 'm2m', parts: {}, vms: [], state: undefined, latest: undefined })] };
  detections = { known: false, why: 'not-configured' };
  problems = {};
  posted = [];
  refuse = undefined;
});

describe('the gateways', () => {
  it('lists the two of the zone with what is known of each', async () => {
    await page('/g');
    expect(await screen.findByText('Same as git')).toBeInTheDocument();
    expect(screen.getByText('Not created')).toBeInTheDocument();
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Administer nato/landing U2M' })).toHaveAttribute('href', '/console/infrastructure/gateways/nato-landing-u2m');
  });
  it('shows a route as the path of a request, and no data instead of a zero', async () => {
    await page();
    const route = await screen.findByRole('article', { name: 'petstore' });
    for (const text of ['office', 'petstore.nato.landing.x.io', 'Coraza: blocks', 'No data', 'petstore.platform.nato.cistest.x.io']) expect(route).toHaveTextContent(text);
    expect(route).not.toHaveTextContent('No detections');
  });
  it('says the problems of a refused file, as text', async () => {
    answer.gateways[0].state!.parts.cistest = { git: 'y', published: 'x', problems: ['routes/a: <b>no</b>'] };
    await page();
    expect(await screen.findByText('routes/a: <b>no</b>')).toBeInTheDocument();
    expect(screen.getByText('A file refused')).toBeInTheDocument();
  });
  it('opens with a file that is not JSON, and shows its text', async () => {
    answer.gateways[0].parts.cistest = { rev: 'r1', text: '{ "zone": ' };
    await page('/g/nato-landing-u2m?tab=file');
    expect(await screen.findByText(/is not valid JSON/)).toBeInTheDocument();
    expect(screen.getByLabelText('The whole file, as it is in git')).toHaveValue('{ "zone": ');
  });
  it('lets the rest only look', async () => {
    answer.allowed = false;
    await page('/g/nato-landing-u2m?do=route&of=cistest&id=petstore');
    expect(await screen.findByText(/Only the platform administrators/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit|Remove|Add route/ })).toBeNull();
  });
});

describe('a change', () => {
  it('gathers the edits and leaves in one pull request, with the address for Keycloak', async () => {
    await page();
    await click('Add route');
    fireEvent.mouseDown(await screen.findByLabelText('Programme'));
    fireEvent.click(await screen.findByRole('option', { name: 'nato/sirtap' }));
    await type('Application', 'support');
    expect(screen.getByLabelText('Address')).toHaveValue('support.nato.landing.x.io');
    await add();
    expect(await draft()).toHaveTextContent('Add the route support · nato/sirtap');
    fireEvent.click(screen.getByRole('tab', { name: 'Coraza' }));
    await click('Go to only detecting on petstore');
    expect(await screen.findByText('Lowers the protection')).toBeInTheDocument();
    await click('Review and ask');
    expect(await screen.findByText(/This change lowers the protection/)).toBeInTheDocument();
    expect(await button('Open the pull request')).toBeDisabled();
    await type('Reason', 'support for sirtap');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled(), { timeout: 3000 });
    await click('Open the pull request');
    expect(await screen.findByText(/Pull request #300 opened/)).toBeInTheDocument();
    expect(screen.getByText(/Keycloak, support: pull request #700/)).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ id: 'nato-landing-u2m', base: { cistest: 'r1', sirtap: '' }, why: 'support for sirtap', logins: [{ app: 'support', host: 'support.nato.landing.x.io' }] });
    expect(JSON.parse(posted[0].files.sirtap)).toMatchObject({ part: 'sirtap', routes: [{ id: 'support', upstream_id: 'support', refresquito: { waf: { mode: 'DetectionOnly' } } }], upstreams: [{ pass_host: 'rewrite', upstream_host: 'support.platform.nato.sirtap.x.io', nodes: { '10.1.2.1:443': 1 } }] });
    expect(JSON.parse(posted[0].files.cistest).routes[0].refresquito).toEqual({ waf: { mode: 'DetectionOnly' } });
    expect(screen.queryByRole('list', { name: 'Change in preparation' })).toBeNull();
  });
  it('keeps what the form does not know of a route', async () => {
    await page('/g/nato-landing-u2m?do=route&of=cistest&id=petstore');
    await type('Path', '/shop/*');
    await add();
    await click('Review and ask');
    await type('Reason', 'only the shop');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled(), { timeout: 3000 });
    await click('Open the pull request');
    await screen.findByText(/Pull request #300/);
    const { routes } = JSON.parse(posted[0].files.cistest);
    expect(routes).toEqual([{ ...file().routes![0], uri: '/shop/*' }]);
    expect(posted[0].logins).toEqual([]);
  });
  it('stops a form over files that changed in git while it was open', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'], advanceTimers: true });
    try {
      await page('/g/nato-landing-u2m?do=route&of=cistest&id=petstore');
      await type('Path', '/shop/*');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add to the change' })).toBeEnabled(), { timeout: 3000 });
      answer.gateways[0] = gateway({ parts: { cistest: { rev: 'r2', text: textOf(file({ waf: { mode: 'DetectionOnly' } })) } } });
      await act(async () => { jest.advanceTimersByTime(61_000); });
      expect(await screen.findByText(/changed in git while this form was open/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add to the change' })).toBeDisabled();
    } finally {
      jest.useRealTimers();
    }
  });
  it('writes in a policy only what changes', async () => {
    answer.gateways[0].parts.zone = { rev: 'z1', text: textOf(file({ part: 'zone', routes: [], upstreams: [], waf: { mode: 'On', paranoia: 3 } })) };
    await page('/g/nato-landing-u2m?do=waf&of=sirtap');
    expect(await button('Add to the change')).toBeDisabled();
    await type(/Arguments/, '500');
    await add();
    await click('Review and ask');
    await type('Reason', 'fewer arguments');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled(), { timeout: 3000 });
    await click('Open the pull request');
    await screen.findByText(/Pull request #300/);
    expect(JSON.parse(posted[0].files.sirtap).waf).toEqual({ max_args: 500 });
  });
  it('does not add what the rules of the gateway refuse, and says why', async () => {
    problems = { cistest: ['routes/petstore: nope'] };
    await page('/g/nato-landing-u2m?do=route&of=cistest&id=petstore');
    await type('Path', '/x/*');
    expect(await screen.findByText('cistest: routes/petstore: nope', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to the change' })).toBeDisabled();
  });
  it('is kept when the page is opened again, can be undone, and says when git moved under it', async () => {
    const first = await page('/g/nato-landing-u2m?do=waf&of=cistest');
    await type('Inspected body (KB)', '2048');
    await add();
    await draft();
    first.unmount();
    answer.gateways[0].parts.cistest.rev = 'r2';
    await page();
    expect(await draft()).toHaveTextContent('The file changed in git since you edited it');
    await click('Edit petstore');
    expect(await screen.findByText(/undo it before making another/)).toBeInTheDocument();
    expect(await button('Add to the change')).toBeDisabled();
    await click('Leave it');
    await click('Undo: Coraza policy of nato/cistest');
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Change in preparation' })).toBeNull());
  });
  it('says the reason when it cannot be asked for, and keeps the edits', async () => {
    refuse = 'The file of cistest changed in git while you were editing';
    await page('/g/nato-landing-u2m?do=source&of=cistest');
    await type('Name', 'home');
    await type('Addresses', '192.168.1.0/24');
    await add();
    await click('Review and ask');
    await type('Reason', 'work from home');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open the pull request' })).toBeEnabled(), { timeout: 3000 });
    await click('Open the pull request');
    expect(await screen.findByText(refuse)).toBeInTheDocument();
    await click('Keep editing');
    expect(await draft()).toHaveTextContent('Let home in (192.168.1.0/24)');
  });
  it('refuses a network with a mistake', async () => {
    await page('/g/nato-landing-u2m?do=source&of=cistest');
    await type('Name', 'home');
    await type('Addresses', '192.168.1.7/24');
    expect(screen.getByText('It is a well written network').closest('li')).toHaveAttribute('data-check', 'false');
    expect(screen.getByRole('button', { name: 'Add to the change' })).toBeDisabled();
  });
});

describe('Coraza and the versions', () => {
  it('shows what would be blocked before blocking, and makes an exception from it', async () => {
    answer.gateways[0].parts.cistest.text = textOf(file({ waf: { mode: 'DetectionOnly' } }));
    detections = { known: true, since: ago(1440), rows: [{ part: 'cistest', route: 'petstore', rule: 942100, target: 'ARGS:q', message: 'SQL Injection Attack', count: 14, blocked: 0 }], totals: [{ part: 'cistest', route: 'petstore', requests: 14, blocked: 0 }] };
    await page('/g/nato-landing-u2m?tab=coraza');
    await click('Start blocking on petstore');
    expect(await screen.findByText('14 request(s) would have been blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to the change' })).toBeDisabled();
    await click('Create exception');
    expect(await screen.findByLabelText('Rule')).toHaveValue('942100');
    await type('Reason', 'the search box');
    await add();
    expect(await draft()).toHaveTextContent('Exception to rule 942100 on petstore · nato/cistest');
  });
  it('without data says it is not known what would be blocked', async () => {
    answer.gateways[0].parts.cistest.text = textOf(file({ waf: { mode: 'DetectionOnly' } }));
    await page('/g/nato-landing-u2m?do=block&of=cistest&id=petstore');
    expect(await screen.findByText(/It is not known what would be blocked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have checked it' }));
    await add();
    expect(await draft()).toHaveTextContent('Coraza blocks on petstore');
  });
  it('goes back to a version as one more edit', async () => {
    await page('/g/nato-landing-u2m?tab=history');
    await click('Go back to the version of #225');
    expect(await draft()).toHaveTextContent('Go back to the version of #225');
  });
  it('edits the whole file', async () => {
    await page('/g/nato-landing-u2m?tab=file');
    const area = await screen.findByLabelText('The whole file, as it is in git');
    fireEvent.change(area, { target: { value: '{' } });
    expect(screen.getByRole('button', { name: 'Add to the change' })).toBeDisabled();
    fireEvent.change(area, { target: { value: textOf(file({ consumers: [{ username: 'a' }] })) } });
    await add();
    expect(await draft()).toHaveTextContent('Edit the file of nato/cistest');
    expect(within(await draft()).getAllByRole('listitem')).toHaveLength(1);
  });
});
