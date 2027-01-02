import { describe as words, gatewayBody, gatewayTitle, type GatewayFile, type GatewayFiles, weakened, withRedirect } from './gatewaysModel';

const file = (part: string, more: Partial<GatewayFile> = {}): GatewayFile => ({ zone: 'nato', program: 'landing', traffic: 'u2m', part, sources: [], waf: { mode: 'DetectionOnly', paranoia: 1, body_kb: 1024, max_args: 1000 }, ...more });
const route = (id: string, more: Record<string, unknown> = {}) => ({ id, hosts: [`${id}.nato.landing.x.io`], uri: '/*', upstream_id: id, plugins: {}, ...more });
const live = (): GatewayFiles => ({ cistest: file('cistest', { waf: { mode: 'On', paranoia: 2 }, sources: [{ name: 'host', origin: 'local', cidr: '10.0.0.1/32' }], routes: [route('petstore')] }), zone: file('zone') });
const g = { zone: 'nato', program: 'landing', traffic: 'u2m' as const };

describe('what lowers the protection', () => {
  it('sees a route that stops blocking, said by itself or by its programme', () => {
    const own = live();
    own.cistest.routes = [route('petstore', { refresquito: { waf: { mode: 'DetectionOnly' } } })];
    expect(weakened(live(), own)).toEqual([{ kind: 'mode', part: 'cistest', route: 'petstore' }]);
    const inherited = live();
    inherited.cistest.waf = { mode: 'DetectionOnly', paranoia: 2 };
    expect(weakened(live(), inherited)).toEqual([{ kind: 'mode', part: 'cistest', route: 'petstore' }]);
    const kept = live();
    kept.cistest.waf = { mode: 'DetectionOnly', paranoia: 2 };
    kept.cistest.routes = [route('petstore', { refresquito: { waf: { mode: 'On' } } })];
    expect(weakened(live(), kept)).toEqual([]);
  });
  it('sees the zone file through a programme that says nothing', () => {
    const before = { cistest: file('cistest', { waf: undefined, routes: [route('a')] }), zone: file('zone', { waf: { mode: 'On' } }) };
    expect(weakened(before, { ...before, zone: file('zone') })).toEqual([{ kind: 'mode', part: 'cistest', route: 'a' }]);
  });
  it('sees less paranoia, ClamAV off and new exceptions, also in a new route', () => {
    const before = live();
    before.cistest.routes = [route('petstore', { refresquito: { clamav: true, waf: { exceptions: [{ rule: 942100, target: 'ARGS:q' }] } } })];
    const after = live();
    after.cistest.waf = { mode: 'On', paranoia: 1 };
    after.cistest.routes = [route('petstore', { refresquito: { waf: { exceptions: [{ rule: 942100, target: 'ARGS:q' }, { rule: 942100, target: 'ARGS:z' }] } } })];
    after.sirtap = file('sirtap', { routes: [route('new', { refresquito: { waf: { exceptions: [{ rule: 920420 }] } } })] });
    expect(weakened(before, after)).toEqual([
      { kind: 'paranoia', part: 'cistest' }, { kind: 'clamav', part: 'cistest', route: 'petstore' },
      { kind: 'exception', part: 'cistest', route: 'petstore', rule: 942100 }, { kind: 'exception', part: 'sirtap', route: 'new', rule: 920420 },
    ]);
  });
  it('sees a route that leaves its protection behind with another name, in another file or under another one', () => {
    const before = live();
    before.cistest.routes = [route('petstore', { plugins: { 'jwt-auth': {} }, refresquito: { clamav: true } })];
    const hosts = ['petstore.nato.landing.x.io'];
    const off = { refresquito: { waf: { mode: 'DetectionOnly' } } };
    const all = (part: string, id: string) => ['mode', 'clamav', 'auth'].map(kind => ({ kind, part, route: id }));
    const renamed = live();
    renamed.cistest.routes = [route('shop', { hosts, ...off })];
    expect(weakened(before, renamed)).toEqual(all('cistest', 'shop'));
    expect(weakened(before, { ...before, cistest: file('cistest', { waf: before.cistest.waf }), sirtap: file('sirtap', { waf: before.cistest.waf, routes: [route('p', { hosts, ...off })] }) })).toEqual(all('sirtap', 'p'));
    const beside = (more: object) => weakened(before, { ...before, cistest: { ...before.cistest, routes: [...before.cistest.routes!, route('b', { hosts, ...off, ...more })] } });
    expect(beside({ priority: 5 })).toEqual(all('cistest', 'b'));
    expect(beside({ uri: '/api/*' })).toEqual(all('cistest', 'b'));
    expect(beside({ hosts: ['new.nato.landing.x.io'] })).toEqual([]);
  });
  it('does not mark a wider route beside the one that blocks', () => {
    const before = live();
    before.cistest.routes = [route('petstore', { uri: '/api/*' })];
    const wide = route('wide', { hosts: ['petstore.nato.landing.x.io'], refresquito: { waf: { mode: 'DetectionOnly' } } });
    expect(weakened(before, { ...before, cistest: { ...before.cistest, routes: [...before.cistest.routes, wide] } })).toEqual([]);
  });
  describe('with two routes of one address', () => {
    const hosts = ['petstore.nato.landing.x.io'];
    const off = { hosts, refresquito: { waf: { mode: 'DetectionOnly' } } };
    const files = (...routes: object[]) => ({ ...live(), cistest: { ...live().cistest, routes: routes as never[] } });
    const all = route('all', off);
    const admin = (more = {}) => route('admin', { hosts, uri: '/admin/*', ...more });
    const mode = (id: string) => [{ kind: 'mode', part: 'cistest', route: id }];
    it.each([
      ['the one that blocks is removed', files(all, admin()), files(all), mode('all')],
      ['the one that blocks is switched off', files(all, admin()), files(all, admin({ status: 0 })), mode('all')],
      ['the one that blocks is narrowed', files(all, admin()), files(all, admin({ uri: '/admin/x/*' })), mode('all')],
      ['the one that blocks gets another name', files(all, admin()), files(all, { ...admin(), id: 'other' }), []],
      ['the one that blocks answers to more', files(all, admin()), files(all, admin({ uri: undefined, uris: ['/admin/*', '/x/*'] })), []],
      ['a narrower one has less priority', files(admin({ priority: 10 })), files(admin({ priority: 10 }), route('b', { ...off, uri: '/admin/api/*' })), mode('b')],
      ['the other takes one more method', files(admin({ methods: ['POST'] }), route('b', { ...off, uri: '/admin/*', methods: ['GET'], priority: 5 })), files(admin({ methods: ['POST'] }), route('b', { ...off, uri: '/admin/*', methods: ['GET', 'POST'], priority: 5 })), mode('b')],
      ['the other is of another method', files(admin({ methods: ['GET'] })), files(admin({ methods: ['GET'] }), route('b', { ...off, uri: '/admin/*', methods: ['OPTIONS'] })), []],
    ])('knows what happens when %s', (_what, before, after, marks) => {
      expect(weakened(before, after)).toEqual(marks);
    });
  });
  it('sees a route that goes to a programme with less paranoia, and knows its exceptions by another name', () => {
    const waf = { waf: { mode: 'On', exceptions: [{ rule: 942100, target: 'ARGS:q' }] } };
    const before = live();
    before.cistest.routes = [route('petstore', { refresquito: waf })];
    const moved = { ...before, cistest: { ...before.cistest, routes: [] }, sirtap: file('sirtap', { routes: [route('petstore', { refresquito: waf })] }) };
    expect(weakened(before, moved)).toEqual([{ kind: 'paranoia', part: 'sirtap', route: 'petstore' }]);
    expect(weakened(before, { ...before, cistest: { ...before.cistest, routes: [{ ...before.cistest.routes[0], id: 'shop' }] } })).toEqual([]);
  });
  it('sees a route, the zone or a client that loses its limits and blocks', () => {
    const limited = { plugins: { 'limit-count': { count: 5 }, 'uri-blocker': {}, gzip: {} } };
    const before = live();
    before.cistest.routes = [route('petstore', limited)];
    const renamed = live();
    renamed.cistest.routes = [route('other', { hosts: ['petstore.nato.landing.x.io'], plugins: { 'uri-blocker': {} } })];
    expect(weakened(before, renamed)).toEqual([{ kind: 'guard', part: 'cistest', route: 'other', plugin: 'limit-count' }]);
    const moved = { ...renamed, zone: { ...renamed.zone, global_rules: [{ id: 'zone', plugins: { 'limit-count': { count: 5 } } }] } };
    expect(weakened(before, moved)).toEqual([]);
    expect(weakened(moved, { ...moved, zone: file('zone') })).toEqual([{ kind: 'guard', part: 'zone', plugin: 'limit-count' }]);
    const client = (username: string, plugins: object) => ({ username, plugins: { 'jwt-auth': { key: username }, ...plugins } });
    const clients = { ...before, cistest: { ...before.cistest, consumers: [client('a', { 'limit-count': {} }), client('b', { 'limit-count': {} })] } };
    expect(weakened(clients, { ...clients, cistest: { ...clients.cistest, consumers: [client('a', {})] } })).toEqual([{ kind: 'limit', part: 'cistest', client: 'a' }]);
  });
  it('does not take another value on the whole gateway for the one a route loses', () => {
    const zone = { ...live().zone, global_rules: [{ id: 'zone', plugins: { 'uri-blocker': { block_rules: ['^/metrics'] } } }] };
    const before: GatewayFiles = { ...live(), zone };
    before.cistest.routes = [route('petstore', { plugins: { 'uri-blocker': { block_rules: ['^/admin'] } } })];
    expect(weakened(before, { ...live(), zone })).toEqual([{ kind: 'guard', part: 'cistest', route: 'petstore', plugin: 'uri-blocker' }]);
  });
  it('sees a limit that goes up, a block that goes away and a CORS for any site', () => {
    const on = (plugins: object, client: object = {}) => ({ ...live(), cistest: { ...live().cistest, routes: [route('petstore', { plugins })], consumers: [{ username: 'a', plugins: client }] } });
    const limit = (count: number, time_window = 60) => ({ 'limit-count': { count, time_window } });
    const loose = (plugin: string) => [{ kind: 'looser', part: 'cistest', route: 'petstore', plugin }];
    expect(weakened(on(limit(10)), on(limit(99)))).toEqual(loose('limit-count'));
    expect(weakened(on(limit(10)), on(limit(10, 1)))).toEqual(loose('limit-count'));
    expect(weakened(on(limit(10)), on(limit(5)))).toEqual([]);
    expect(weakened(on({ 'uri-blocker': { block_rules: ['a', 'b'] } }), on({ 'uri-blocker': { block_rules: ['a', 'c'] } }))).toEqual(loose('uri-blocker'));
    expect(weakened(on({ 'ua-restriction': { denylist: ['a'] } }), on({ 'ua-restriction': { denylist: ['a', 'b'] } }))).toEqual([]);
    expect(weakened(on({ cors: { allow_origins: 'https://a' } }), on({ cors: { allow_origins: '*' } }))).toEqual(loose('cors'));
    expect(weakened(on({}, limit(10)), on({}, limit(99)))).toEqual([{ kind: 'looser', part: 'cistest', client: 'a', plugin: 'limit-count' }]);
    const zone = (count: number) => ({ ...live(), zone: { ...live().zone, global_rules: [{ id: 'zone', plugins: limit(count) }] } });
    expect(weakened(zone(1), zone(2))).toEqual([{ kind: 'looser', part: 'zone', plugin: 'limit-count' }]);
  });
  it('marks a file that nobody could read', () => {
    const { zone } = live();
    expect(weakened({ zone }, { zone, cistest: live().cistest }, ['cistest'])).toEqual([{ kind: 'file', part: 'cistest' }]);
    expect(words('nato', { zone }, { zone, cistest: file('cistest') }, ['cistest'])).toEqual(['replace the unreadable file of nato/cistest']);
  });
  it('does not fail with a file that is not as expected', () => {
    expect(weakened({ zone: { routes: 'x' } as never }, { zone: { routes: [null, 'a', { id: 'b', refresquito: { waf: { exceptions: 'z' } } }] } as never })).toEqual([]);
  });
});

describe('the pull request', () => {
  it('says each change and marks the ones that lower the protection', () => {
    const after = live();
    after.cistest.routes = [];
    after.cistest.sources = [{ name: 'office', origin: 'local', cidr: '192.0.2.0/24' }];
    after.sirtap = file('sirtap', { routes: [route('petstore')] });
    const said = words('nato', live(), after);
    expect(said).toEqual(['remove the route petstore of nato/cistest', 'let 192.0.2.0/24 in to nato/cistest', 'stop admitting 10.0.0.1/32 to nato/cistest', 'add the route petstore of nato/sirtap']);
    expect(gatewayTitle(g, said, [])).toBe('gateways: nato/landing U2M: remove the route petstore of nato/cistest and 3 more');
    expect(gatewayTitle(g, said, [{ kind: 'paranoia', part: 'zone' }])).toMatch(/\[lowers the protection\]$/);
  });
  it('says a change of mode, one elsewhere in the file and nothing when there is none', () => {
    const after = live();
    after.cistest.routes = [route('petstore', { refresquito: { waf: { mode: 'DetectionOnly' } } })];
    expect(words('nato', live(), after)).toEqual(['Coraza only detects on the route petstore of nato/cistest']);
    expect(words('nato', live(), { ...live(), cistest: { ...live().cistest, plugin_metadata: [{ id: 'x' }] } })).toEqual(['edit the file of nato/cistest']);
    expect(words('nato', live(), live())).toEqual([]);
  });
  it('says the clients and the plugins of the zone', () => {
    const client = (username: string, key: string, more = {}) => ({ username, plugins: { 'jwt-auth': { key: username, public_key: key }, ...more } });
    const before: GatewayFiles = { ...live(), cistest: { ...live().cistest, consumers: [client('a', 'k'), client('b', 'k'), client('c', 'k'), client('d', 'k')] } };
    const after = { cistest: { ...before.cistest, consumers: [client('a', 'k2'), client('b', 'k2'), client('c', 'k', { 'limit-count': {} }), client('e', 'k')] }, zone: { ...before.zone, global_rules: [{ id: 'zone', plugins: { gzip: {} } }] } };
    expect(words('nato', before, after)).toEqual(['change the client c of nato/cistest', 'add the client e of nato/cistest', 'remove the client d of nato/cistest', 'change the key of 2 clients of nato/cistest', 'change the plugins of the whole zone nato']);
    expect(gatewayBody(g, ['x'], [{ kind: 'guard', part: 'zone', plugin: 'limit-count' }, { kind: 'guard', part: 'cistest', route: 'r', plugin: 'uri-blocker' }, { kind: 'limit', part: 'cistest', client: 'a' }], 'because', 'u'))
      .toContain('- the whole zone loses limit-count\n- the route r of nato/cistest loses uri-blocker\n- the client a of nato/cistest has no limit any more');
  });
  it('says the client first and who enters each route', () => {
    const on = (names: string[], whitelist?: string[]) => ({ ...live(), cistest: { ...live().cistest, consumers: names.map(username => ({ username })), routes: [route('shop', { plugins: whitelist ? { 'consumer-restriction': { whitelist } } : {} })] } });
    expect(words('nato', on(['a']), on(['a', 'b'], ['a']))).toEqual(['add the client b of nato/cistest', 'only a enter(s) the route shop of nato/cistest']);
    expect(words('nato', on(['a', 'b'], ['a']), on(['a', 'b']))).toEqual(['every client enters the route shop of nato/cistest']);
    expect(gatewayBody(g, ['x'], [{ kind: 'looser', part: 'cistest', route: 'r', plugin: 'limit-count' }, { kind: 'looser', part: 'cistest', client: 'a', plugin: 'limit-count' }], 'because', 'u'))
      .toContain('- the route r of nato/cistest has a looser limit-count\n- the client a of nato/cistest has a looser limit-count');
  });
  it('says a destination that changes', () => {
    const at = (node: string) => ({ ...live(), cistest: { ...live().cistest, upstreams: [{ id: 'petstore', nodes: { [node]: 1 } }] } });
    expect(words('nato', at('10.0.0.1:443'), at('10.0.0.2:443'))).toEqual(['change the destination petstore of nato/cistest']);
  });
  it('keeps the reason of the user as plain text and names who asks', () => {
    const body = gatewayBody(g, ['x @team'], [], 'hello\n``` \n@everyone [a](b)', 'user:default/javi');
    expect(body).toContain('by `user:default/javi`');
    expect(body.match(/```/g)).toHaveLength(2);
    expect(body).not.toContain('- x @team');
  });
});

describe('the address in the login of the application', () => {
  const url = 'https://new.nato.landing.x.io/*';
  const app = (sso: string) => `name: petstore\nplatform:\n  sso:\n${sso}    roles:\n      - { name: viewer }\n    # a note\n  processes:\n    enabled: true\n`;
  it('adds it to the list and leaves the rest as it was', () => {
    const text = app('    enabled: true\n    extraRedirectUris: ["http://localhost:4200/*"] # the dev server\n');
    expect(withRedirect(text, url)).toBe(text.replace('4200/*"]', `4200/*", "${url}"]`));
    expect(withRedirect(withRedirect(text, url)!, url)).toBe(withRedirect(text, url));
  });
  it('makes the list when there is none', () => {
    expect(withRedirect(app('    enabled: true\n'), url)).toContain(`    enabled: true\n    extraRedirectUris: ["${url}"]\n    roles:`);
  });
  it('does nothing when it is not sure', () => {
    expect(withRedirect(app('    enabled: false\n'), url)).toBeUndefined();
    expect(withRedirect(app('    enabled: true\n    extraRedirectUris:\n      - "http://a/*"\n'), url)).toBeUndefined();
    expect(withRedirect('name: x\n', url)).toBeUndefined();
    expect(withRedirect('a: [', url)).toBeUndefined();
  });
});
