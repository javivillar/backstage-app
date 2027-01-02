import { aloneIn, changedTexts, type Edit, entersIn, type Gateway, type GwClient, type GwFile, liveFiles, lost, outdated, play, pluginOf, textOf } from './gateways';
import { corsRefused, formOf, keyKind, PLUGIN_FORMS, tidyKey } from './gatewayPlugins';

const client = (username: string, more: Record<string, unknown> = {}): GwClient => ({ username, plugins: { 'jwt-auth': { key: username, algorithm: 'RS256', public_key: 'old' } }, ...more });
const api = (id: string, whitelist?: string[]) => ({ id, uri: '/api/*', plugins: { 'jwt-auth': {}, ...(whitelist ? { 'consumer-restriction': { whitelist } } : {}) } });
const file = (consumers: GwClient[], ...routes: ReturnType<typeof api>[]): GwFile => ({ zone: 'nato', program: 'landing', traffic: 'm2m', part: 'cistest', consumers, routes });
const gw = (f: GwFile, more: Record<string, GwFile> = {}) => ({ id: 'nato-landing-m2m', zone: 'nato', program: 'landing', traffic: 'm2m', programmes: [{ name: 'cistest' }], parts: Object.fromEntries(Object.entries({ cistest: f, ...more }).map(([p, x]) => [p, { rev: 'r1', text: textOf(x) }])) }) as unknown as Gateway;
const base = { part: 'cistest', rev: 'r1' };
const run = (f: GwFile, ...edits: Edit[]) => play(gw(f), liveFiles(gw(f)).files, edits).cistest;
const lists = (f: GwFile) => Object.fromEntries(f.routes!.map(r => [r.id, (r.plugins!['consumer-restriction'] as { whitelist: string[] } | undefined)?.whitelist]));

describe('the clients of a programme', () => {
  it('a new one enters the chosen routes, and the ones that were there keep entering', () => {
    const f = run(file([client('a')], api('x'), api('y')), { ...base, k: 'client', client: client('b'), enters: ['x'], leaves: ['y'] });
    expect(lists(f)).toEqual({ x: undefined, y: ['a'] });
    expect([entersIn(f, 'a'), entersIn(f, 'b')]).toEqual([['x', 'y'], ['x']]);
    // a third one does not get in where nobody said it
    expect(lists(run(f, { ...base, k: 'client', client: client('c'), enters: [], leaves: ['x', 'y'] }))).toEqual({ x: ['a', 'b'], y: ['a'] });
  });
  it('a change that only touches its limit leaves the lists and the order as they were', () => {
    const was = file([client('a'), client('b')], api('x', ['a', 'b']), api('y', ['a']));
    const f = run(was, { ...base, k: 'client', old: true, client: client('a', { desc: 'd' }), enters: [], leaves: [] });
    expect([lists(f), f.consumers!.map(c => c.username)]).toEqual([{ x: ['a', 'b'], y: ['a'] }, ['a', 'b']]);
  });
  it('removing one takes it out of every list and never opens a route', () => {
    const f = file([client('a'), client('b')], api('x', ['a']), api('y'));
    expect(lists(run(f, { ...base, k: 'client-del', name: 'b' }))).toEqual({ x: ['a'], y: undefined });
    // the host refuses an empty list: nobody else gets in meanwhile
    expect(lists(run(f, { ...base, k: 'client-del', name: 'a' }))).toEqual({ x: [], y: undefined });
    expect(aloneIn(f, 'a', [])).toEqual(['x']);
    expect(aloneIn(f, 'b', [])).toEqual([]);
    expect(aloneIn(file([client('a')], api('x')), 'a', [])).toEqual(['x']);
    expect(aloneIn(file([], api('x'), api('y')), 'new', ['x'])).toEqual(['y']);
  });
  it('a change of its limit does not touch a route that asks by its service', () => {
    const f = file([client('a'), client('b')], { id: 's', uri: '/s', service_id: 's', plugins: { 'consumer-restriction': { whitelist: ['a', 'b'] } } } as never);
    expect(entersIn(f, 'a')).toEqual(['s']);
    expect(lists(run(f, { ...base, k: 'client', old: true, client: client('a', { desc: 'd' }), enters: [], leaves: [] }))).toEqual({ s: ['a', 'b'] });
  });
  it('undoing an edit tells which later ones have lost what they change', () => {
    const g = gw(file([client('a'), client('b')], api('x')));
    const rename: Edit = { ...base, k: 'route', old: 'x', route: api('z') };
    const limit: Edit = { ...base, k: 'client', old: true, client: client('a', { desc: 'd' }), enters: [], leaves: [] };
    const rest: Edit[] = [{ ...base, k: 'plugin', id: 'z', plugin: 'gzip', conf: {} }, { ...base, k: 'client', client: client('c'), enters: ['z'], leaves: [] }, { ...base, k: 'client', old: true, client: client('c'), enters: [], leaves: [] }, { ...base, k: 'client-del', name: 'c' }];
    expect(lost(g, [rename, limit, ...rest])).toEqual([]);
    expect(lost(g, [limit, ...rest])).toEqual([rest[0], rest[1]]);
    expect(lost(g, [rename, limit, rest[2], rest[3]])).toEqual([rest[2]]);
    expect(lists(run(file([client('a'), client('b')], api('x')), limit))).toEqual({ x: undefined });
  });
  it('keeps what a restriction says besides the list', () => {
    const r = { ...api('x'), plugins: { 'jwt-auth': {}, 'consumer-restriction': { whitelist: ['a'], rejected_code: 404 } } };
    const f = run(file([client('a')], r), { ...base, k: 'client', client: client('b'), enters: ['x'], leaves: [] });
    expect(f.routes![0].plugins!['consumer-restriction']).toEqual({ whitelist: ['a', 'b'], rejected_code: 404 });
  });
  it('a new key of Keycloak goes to its clients only', () => {
    const f = run(file([client('a', { desc: 'keycloak of nato/cistest' }), client('b')]), { ...base, k: 'client-key', key: 'new' });
    expect(f.consumers!.map(c => (c.plugins!['jwt-auth'] as { public_key: string }).public_key)).toEqual(['new', 'old']);
  });
});

describe('the plugins', () => {
  const zone = (global_rules?: unknown[]): GwFile => ({ zone: 'nato', program: 'landing', traffic: 'm2m', part: 'zone', ...(global_rules ? { global_rules } : {}) });
  const all = (f: GwFile, ...edits: Edit[]) => play(gw(file([]), { zone: f }), liveFiles(gw(file([]), { zone: f })).files, edits);
  const z = { part: 'zone', rev: 'r1' };
  it('are set on a route and on the whole gateway, and leave nothing empty behind', () => {
    expect(run(file([], api('x')), { ...base, k: 'plugin', id: 'x', plugin: 'gzip', conf: {} }).routes![0].plugins).toEqual({ 'jwt-auth': {}, gzip: {} });
    const set: Edit = { ...z, k: 'plugin', plugin: 'gzip', conf: {} };
    expect(all(zone(), set).zone.global_rules).toEqual([{ id: 'zone', plugins: { gzip: {} } }]);
    expect(changedTexts(liveFiles(gw(file([]), { zone: zone() })).files, all(zone(), set, { ...z, k: 'plugin-del', plugin: 'gzip' }))).toEqual({});
  });
  it('are changed in the rule that has them', () => {
    const f = zone([{ id: 'one', plugins: { cors: {} } }, { id: 'two', plugins: { gzip: {} } }]);
    expect(all(f, { ...z, k: 'plugin', plugin: 'gzip', conf: { level: 2 } }).zone.global_rules).toEqual([{ id: 'one', plugins: { cors: {} } }, { id: 'two', plugins: { gzip: { level: 2 } } }]);
    expect(pluginOf(f, undefined, 'cors')).toEqual({});
    expect(pluginOf(f, undefined, 'redirect')).toBeUndefined();
  });
  it('and clients are outdated when somebody else set the same meanwhile', () => {
    const now = gw(file([client('a')], api('x')));
    const stale = { part: 'cistest', rev: 'r0' };
    const edits: Edit[] = [
      { ...stale, k: 'client', client: client('a'), enters: [], leaves: [] }, { ...stale, k: 'client', client: client('b'), enters: [], leaves: [] }, { ...stale, k: 'client', old: true, client: client('gone'), enters: [], leaves: [] },
      { ...stale, k: 'plugin', id: 'x', plugin: 'jwt-auth', conf: {} }, { ...stale, k: 'plugin', id: 'x', plugin: 'gzip', conf: {} }, { ...stale, k: 'plugin', id: 'x', was: true, plugin: 'gzip', conf: {} },
    ];
    expect(outdated(now, edits).map(e => edits.indexOf(e))).toEqual([0, 2, 3, 5]);
  });
});

describe('the forms of the plugins', () => {
  const ROUND: Array<[string, Record<string, string | boolean>, Record<string, unknown>]> = [
    ['limit-count', { count: '100', win: '60', key: 'remote_addr' }, { count: 100, time_window: 60, key: 'remote_addr', rejected_code: 429 }],
    ['cors', { org: 'https://a.x.io, https://b.x.io', met: 'GET,POST', cred: true }, { allow_origins: 'https://a.x.io,https://b.x.io', allow_methods: 'GET,POST', allow_credential: true, allow_headers: 'content-type,authorization' }],
    ['cors', { org: '*', met: 'GET', cred: false }, { allow_origins: '*', allow_methods: 'GET' }],
    ['redirect', { how: 'https', uri: '' }, { http_to_https: true }],
    ['redirect', { how: 'uri', uri: '/app/' }, { uri: '/app/', ret_code: 302 }],
    ['response-rewrite', { hn: 'X-Frame-Options', hv: 'SAMEORIGIN' }, { headers: { set: { 'X-Frame-Options': 'SAMEORIGIN' } } }],
    ['ua-restriction', { ls: 'curl, Go-http-client/1.1' }, { denylist: ['curl', 'Go-http-client/1\\.1'] }],
    ['uri-blocker', { ls: '/admin, /a.b/' }, { block_rules: ['^/admin(?:[/?]|$)', '^/a\\.b(?:[/?]|$)'], rejected_code: 403 }],
    ['gzip', {}, { types: ['text/html', 'text/css', 'application/javascript', 'application/json'] }],
  ];
  it.each(ROUND)('%s writes %j and opens it again', (plugin, values, conf) => {
    const form = PLUGIN_FORMS[plugin];
    expect(form.write(values)).toEqual(conf);
    const read = formOf(plugin, conf)!;
    expect(form.write(read, conf)).toEqual(conf);
  });
  it('keep the fields they do not know', () => {
    const conf = { allow_origins: 'https://a.x.io', allow_methods: 'GET', max_age: 5 };
    expect(PLUGIN_FORMS.cors.write({ ...formOf('cors', conf)!, met: 'POST' }, conf)).toEqual({ ...conf, allow_methods: 'POST' });
    const gzip = { types: ['text/html'], comp_level: 3 };
    expect(PLUGIN_FORMS.gzip.write(formOf('gzip', gzip)!, gzip)).toEqual(gzip);
  });
  it.each([
    ['limit-count', { count: 1, time_window: 7, key: 'remote_addr' }], ['limit-count', { rules: [] }], ['uri-blocker', { block_rules: ['admin'] }], ['ua-restriction', { allowlist: ['x'] }], ['ua-restriction', { denylist: ['a.*'] }],
    ['response-rewrite', { headers: { set: { a: '1', b: '2' } } }], ['response-rewrite', { status_code: 200 }], ['redirect', { regex_uri: ['a', 'b'] }], ['cors', {}], ['request-id', {}],
  ])('%s %j is not shown in a form that would lose it', (plugin, conf) => {
    expect(formOf(plugin, conf)).toBeUndefined();
  });
  it('never write what APISIX refuses in CORS', () => {
    expect(corsRefused(PLUGIN_FORMS.cors.write({ org: 'https://a.x.io', met: 'GET', cred: true }))).toBe(false);
    expect([{}, { allow_credential: true }, { allow_credential: true, allow_origins: 'https://a', allow_methods: 'GET' }, { allow_credential: true, allow_origins: 'https://a', allow_methods: 'GET', allow_headers: 'x', expose_headers: '*' }].map(corsRefused)).toEqual([false, true, true, true]);
  });
  it.each(['/admin', '/admin/', '/admin/*', '/admin*'])('%s blocks the address and what hangs from it', ls => {
    expect(PLUGIN_FORMS['uri-blocker'].write({ ls }).block_rules).toEqual(['^/admin(?:[/?]|$)']);
  });
  it('a block takes the address and what hangs from it, nothing that only starts alike', () => {
    const [rule] = PLUGIN_FORMS['uri-blocker'].write({ ls: '/admin' }).block_rules as string[];
    expect(['/admin', '/admin/x', '/admin?a', '/administrators', '/api/admin'].map(u => new RegExp(rule).test(u))).toEqual([true, true, true, false, false]);
  });
});

it('tells what a public key is for, and refuses what is not one', () => {
  const pem = (body: string, kind = 'PUBLIC') => `-----BEGIN ${kind} KEY-----\n${body}\n-----END ${kind} KEY-----`;
  const ec = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEdMBTowL7mcSkpuRyCPpaNeLlERqumS+ZoaQhgxQWPfPQ4lfUtvN2Di8x2KsSHlfmJVyRxhBjk6xDPmUwn6vfmg==';
  expect(keyKind(pem(ec))).toBe('ES256');
  expect(keyKind(`\n${pem(ec)}\n`)).toBe('ES256');
  expect(keyKind(pem('MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE='))).toBe('EdDSA');
  expect(keyKind(pem(`MIIBIjANBgkqhkiG9w0BAQEFAAOC${'A'.repeat(364)}`))).toBe('RS256');
  for (const bad of ['', 'x', pem(ec, 'PRIVATE'), pem('????'), `${pem(ec)}\n${pem(ec, 'PRIVATE')}`]) expect(keyKind(bad)).toBeUndefined();
  const short = `MIGfMA0GCSqGSIb3DQEBAQUAA4GN${'A'.repeat(188)}`;
  expect(keyKind(pem(short))).toBeUndefined();
  for (const way of [`-----BEGIN PUBLIC KEY----- ${ec} -----END PUBLIC KEY-----`, `  -----BEGIN PUBLIC KEY-----  \n  ${ec.slice(0, 50)} \r\n ${ec.slice(50)}\n  -----END PUBLIC KEY-----`]) {
    expect(keyKind(way)).toBe('ES256');
    expect(tidyKey(way)).toBe(`-----BEGIN PUBLIC KEY-----\n${ec.slice(0, 64)}\n${ec.slice(64)}\n-----END PUBLIC KEY-----\n`);
  }
});
