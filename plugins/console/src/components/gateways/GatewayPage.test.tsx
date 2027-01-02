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
let keys: Record<string, { issuer: string; key?: string; why?: string }> | undefined;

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
  if (u.endsWith('/keys')) return keys ? json({ keys }) : json({ error: 'down' }, 502);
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
  keys = { cistest: { issuer: 'i', key: 'KEY' } };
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

describe('the clients of the M2M gateway', () => {
  const PEM = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----';
  const api = (id: string) => ({ id, hosts: [`${id}.nato.landing.x.io`], uri: '/api/*', plugins: { 'jwt-auth': {} } });
  const client = (username: string, desc?: string, key = 'KEY') => ({ username, ...(desc ? { desc } : {}), plugins: { 'jwt-auth': { key: username, algorithm: 'RS256', public_key: key } } });
  const m2m = (more: Partial<GwFile>) => { answer.gateways[1] = gateway({ id: 'nato-landing-m2m', traffic: 'm2m', parts: { cistest: { rev: 'r1', text: textOf(file({ traffic: 'm2m', ...more })) } } }); };
  const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;
  const check = (name: RegExp) => screen.getByText(name).closest('li')!.getAttribute('data-check');
  const ask = async () => {
    await click('Review and ask');
    await type('Reason', 'a new system calls');
    await waitFor(() => expect(screen.getByRole('button', { name: /Open the pull request|Ask/ })).toBeEnabled(), { timeout: 3000 });
  };
  it('shows who they are and does not let the only one of a route go', async () => {
    m2m({ routes: [api('pets'), { ...api('shop'), plugins: { 'jwt-auth': {}, 'consumer-restriction': { whitelist: ['cistest-a'] } } }], consumers: [client('cistest-a', 'keycloak of nato/cistest'), client('cistest-b')] } as Partial<GwFile>);
    await page('/g/nato-landing-m2m?tab=clients');
    expect(await row('cistest-a')).toHaveTextContent(/Keycloak of nato\/cistest.*Every route of the programme.*No limit.*only one that enters shop/);
    expect(await row('cistest-b')).toHaveTextContent(/Own key · RS256.*pets/);
    expect(await button('Remove cistest-a')).toBeDisabled();
    await click('Remove cistest-b');
    expect(await draft()).toHaveTextContent('Remove the client cistest-b');
    expect(await screen.findByText('The same as Keycloak')).toBeVisible();
  });
  it('adds one of Keycloak with the key that the realm publishes, and says what to create there', async () => {
    m2m({ routes: [api('pets'), api('shop')], consumers: [client('cistest-a')] } as Partial<GwFile>);
    await page('/g/nato-landing-m2m?tab=clients');
    await click('Add client: nato/cistest');
    await type('Name', 'stock');
    fireEvent.click(await screen.findByLabelText('Enters shop'));
    expect(screen.getByText('key = cistest-stock')).toBeVisible();
    expect(screen.getByText(/must also trust this client/)).toBeVisible();
    await add();
    await draft();
    await ask();
    fireEvent.click(screen.getByRole('button', { name: /Open the pull request|Ask/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const sent = JSON.parse(posted[0].files.cistest);
    expect(sent.consumers[1]).toEqual({ username: 'cistest-stock', desc: 'keycloak of nato/cistest', plugins: { 'jwt-auth': { key: 'cistest-stock', algorithm: 'RS256', public_key: 'KEY' }, 'limit-count': { rejected_code: 429, key: 'consumer_name', count: 600, time_window: 60 } } });
    expect(sent.routes.map((r: { plugins: object }) => r.plugins)).toEqual([{ 'jwt-auth': {} }, { 'jwt-auth': {}, 'consumer-restriction': { whitelist: ['cistest-a'] } }]);
  });
  it('without an answer of Keycloak adds none of its clients, and says so', async () => {
    keys = undefined;
    m2m({ routes: [api('pets')], consumers: [client('cistest-a', 'keycloak of nato/cistest')] } as Partial<GwFile>);
    await page('/g/nato-landing-m2m?tab=clients');
    expect(await screen.findByText(/it cannot be compared/)).toBeVisible();
    await click('Add client: nato/cistest');
    await type('Name', 'stock');
    await waitFor(() => expect(check(/it cannot be compared/)).toBe('false'));
    expect(await button('Add to the change')).toBeDisabled();
  });
  it('sets the new key of Keycloak for its clients', async () => {
    m2m({ routes: [api('pets')], consumers: [client('cistest-a', 'keycloak of nato/cistest', 'OLD'), client('cistest-b', undefined, 'OLD')] } as Partial<GwFile>);
    await page('/g/nato-landing-m2m?tab=clients');
    await click('Set the new key of nato/cistest');
    expect(await screen.findByText('The same as Keycloak')).toBeVisible();
    expect(await draft()).toHaveTextContent('Set the new key of Keycloak');
  });
  it('refuses a private key and one of another algorithm, and keeps neither', async () => {
    m2m({ routes: [api('pets')], consumers: [client('cistest-a')] } as Partial<GwFile>);
    await page('/g/nato-landing-m2m?do=client&of=cistest');
    await click(/With its own key/);
    expect(screen.getByText(/does not accept these tokens/)).toBeVisible();
    expect(screen.queryByText(/must also trust this client/)).toBeNull();
    await type('Name', 'partner');
    await type('Public key', PEM.replace(/PUBLIC/g, 'PRIVATE'));
    expect(check(/It is a PRIVATE key/)).toBe('false');
    expect(await button('Add to the change')).toBeDisabled();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('PRIVATE');
    await type('Public key', PEM);
    expect(check(/is of the chosen algorithm/)).toBe('false');
  });
  it('in the gateway of people there are none', async () => {
    await page('/g/nato-landing-u2m?tab=clients');
    expect(await screen.findByText('This gateway is for people: it has no clients')).toBeVisible();
    await click('See the clients of M2M');
  });
});

describe('the plugins and the certificate', () => {
  it('sets a plugin by its form, changes it and takes it away', async () => {
    answer.plugins = ['limit-count', 'request-id', 'jwt-auth'];
    await page('/g/nato-landing-u2m?tab=plugins');
    expect(await screen.findByText('From http to https')).toBeVisible();
    await click('Add to a route');
    await type('Requests', '50');
    await add();
    expect(await draft()).toHaveTextContent('Set “Request limit” on petstore · nato/cistest');
    expect(screen.getByText('50 per minute, by address')).toBeVisible();
    await click('Edit Request limit on petstore');
    expect(await screen.findByLabelText('Requests')).toHaveValue('50');
    await click('Leave it');
    await click('Remove Redirect from petstore');
    expect(await draft()).toHaveTextContent('Remove “Redirect” from petstore');
    await click('Add to the whole gateway');
    expect(await screen.findByText('It affects every programme of the zone')).toBeVisible();
    await add();
    expect(await draft()).toHaveTextContent('Set “Request limit” on the whole gateway');
  });
  it('opens as JSON what the form would lose, and refuses what APISIX does', async () => {
    answer.plugins = ['cors', 'request-id'];
    const odd = { allow_origins: 'https://a.x.io', allow_origins_by_regex: ['x'], max_age: 9 };
    answer.gateways[0].parts.cistest.text = textOf(file({ routes: [{ ...file().routes![0], plugins: { cors: odd } }] }));
    await page('/g/nato-landing-u2m?do=plugin&of=cistest&id=petstore&rule=cors');
    const box = await screen.findByLabelText('Configuration (JSON)');
    expect(JSON.parse((box as HTMLTextAreaElement).value)).toEqual(odd);
    await type('Configuration (JSON)', '{"allow_credential": true}');
    expect(await screen.findByText(/no field of CORS may be/)).toBeVisible();
    expect(await button('Add to the change')).toBeDisabled();
  });
  it('never writes a CORS that would take the route away', async () => {
    answer.gateways[0].parts.cistest.text = textOf(file({ routes: [{ ...file().routes![0], plugins: { cors: { allow_origins: 'https://a.x.io', allow_methods: 'GET', allow_headers: '*' } } }] }));
    await page('/g/nato-landing-u2m?do=plugin&of=cistest&id=petstore&rule=cors');
    fireEvent.click(await screen.findByLabelText('With the session of the person'));
    expect(await screen.findByText(/no field of CORS may be/)).toBeVisible();
    expect(await button('Add to the change')).toBeDisabled();
  });
  it('says it is gone when the plugin of the address is not there, and stands odd files', async () => {
    await page('/g/nato-landing-u2m?do=plugin&of=cistest&id=petstore&rule=request-id');
    expect(await screen.findByText('It is no longer there')).toBeVisible();
  });
  it.each(['clients', 'plugins', 'certificates'])('opens %s with a file of odd shapes', async tab => {
    const odd = { ...file({ traffic: 'm2m' }), consumers: [{ username: {} }, { username: 'a', desc: 'keycloak of x', plugins: { 'jwt-auth': { public_key: 7 } } }, 'x'], routes: [{ id: 'r', plugins: 'x' }], global_rules: [{ id: 'z', plugins: 'text' }] };
    answer.gateways[1] = gateway({ id: 'nato-landing-m2m', traffic: 'm2m', parts: { cistest: { rev: 'r1', text: JSON.stringify(odd) }, zone: { rev: 'r1', text: JSON.stringify({ ...odd, part: 'zone' }) } } });
    await page(`/g/nato-landing-m2m?tab=${tab}`);
    expect(await screen.findByRole('tab', { selected: true })).toBeVisible();
    expect(screen.queryByText(/Something went wrong|Error:/)).toBeNull();
  });
  it('tells the clients that a limit of their route does not reach', async () => {
    const own = { username: 'cistest-a', plugins: { 'jwt-auth': {}, 'limit-count': { count: 600, time_window: 60 } } };
    answer.gateways[1] = gateway({ id: 'nato-landing-m2m', traffic: 'm2m', parts: { cistest: { rev: 'r1', text: textOf(file({ traffic: 'm2m', consumers: [own], routes: [{ id: 'pets', uri: '/*', plugins: { 'jwt-auth': {} } }] })) } } });
    await page('/g/nato-landing-m2m?do=plugin&of=cistest&id=pets');
    expect(await screen.findByText('It does not reach cistest-a: they have their own limit')).toBeVisible();
  });
  it('does not say the certificate has the address of a file that was refused', async () => {
    answer.gateways[0].state!.parts.cistest = { git: 'new', published: 'x', problems: ['bad'] };
    await page('/g/nato-landing-u2m?tab=certificates');
    expect((await screen.findByText('petstore.nato.landing.x.io')).closest('tr')).toHaveTextContent('It is requested when');
  });
  it('does not let a redirect go round in circles', async () => {
    answer.gateways[0].parts.cistest.text = textOf(file({ routes: [{ ...file().routes![0], plugins: {} }] }));
    await page('/g/nato-landing-u2m?do=plugin&of=cistest&id=petstore');
    fireEvent.mouseDown(await screen.findByLabelText('What it does'));
    fireEvent.click(await screen.findByRole('option', { name: 'Redirect' }));
    fireEvent.mouseDown((await screen.findAllByLabelText('What it does'))[1]);
    fireEvent.click(await screen.findByRole('option', { name: 'To another address' }));
    const loop = () => screen.getByText('It does not send people back to the same route').closest('li')!.getAttribute('data-check');
    for (const [uri, good] of [['/app/', 'false'], ['https://petstore.nato.landing.x.io/x', 'false'], ['https://docs.example.org/', 'true']]) {
      await type('Where to', uri);
      expect(loop()).toBe(good);
    }
  });
  it('says which addresses the certificate covers, and does not make up its date', async () => {
    await page('/g/nato-landing-u2m?tab=certificates');
    expect((await screen.findByText('petstore.nato.landing.x.io')).closest('tr')).toHaveTextContent('Yes');
    expect(screen.getByText('The gateway does not report it yet')).toBeVisible();
  });
  it('a reader sees everything and changes nothing', async () => {
    answer.allowed = false;
    await page('/g/nato-landing-u2m?tab=plugins');
    expect(await screen.findByText('From http to https')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Add to|Edit|Remove/ })).toBeNull();
  });
});
