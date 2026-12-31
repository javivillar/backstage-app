import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFile, clashes, type Facts, type GatewayPolicy, parseFile, type Rules } from './gatewayRules';

type Case = { name: string; file?: unknown; raw?: string; facts: Facts | null; problems: string[] };
type Doc = Record<string, any>;

// Byte copies of configuration/ of the repository opennebula (gatewaylib.lock has the same sums): when one changes there,
// copy it here again and see that the rules still agree.
const FIXTURES: Record<string, string> = {
  'gateway-cases.json': '633a672e477b3f70476743e8d920cc6a0b3f7da57c96ffeac5f0069dde7f6edf',
  'gateway-policy.json': 'f3558e89c5ae8d2f76bb9f753f08047717c74389169a1fd5d68f118adb6ccd0d',
  'apisix-schema-3.19.0.json': '69e8da20752a5bed99e1458c905a62971ad4af26b653be0c3734ceea6f3a0f01',
};
const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name));
const json = (name: string) => JSON.parse(fixture(name).toString('utf8'));

const CASES: Case[] = json('gateway-cases.json');
const policy: GatewayPolicy = json('gateway-policy.json');
const rules: Rules = { policy, schema: json('apisix-schema-3.19.0.json') };
const DOMAIN = 'nato.landing.iaas.refresquito.io';

/**
 * The cases whose expected text is not in our problems, with the reason: only the place is compared. None today: the
 * validator errors are written as those of jsonschema. What may differ is their order inside one object, so in a file
 * with more than 50 problems the list can be cut at another one.
 */
const OTHER_TEXT: Record<string, string> = {};

const textOf = (c: Case) => c.raw ?? JSON.stringify(c.file);
const check = (c: Case) => checkFile(textOf(c), rules, c.facts ?? undefined);
const place = (problem: string) => problem.split(':')[0];
const valid = (name: string) => structuredClone(CASES.find(c => c.name === name && !c.problems.length)!) as Case & { file: Doc };

describe('the fixtures', () => {
  it.each(Object.entries(FIXTURES))('%s is the copy of the host', (name, sum) => {
    expect(createHash('sha256').update(fixture(name)).digest('hex')).toBe(sum);
  });
  it('OTHER_TEXT only names cases that exist', () => {
    expect(Object.keys(OTHER_TEXT).filter(name => !CASES.some(c => c.name === name))).toEqual([]);
  });
});

describe('checkFile', () => {
  it.each(CASES.map(c => [c.name, c] as const))('%s', (name, c) => {
    const found = check(c);
    expect(found.length > 0).toBe(c.problems.length > 0);
    const told = (expected: string) => (OTHER_TEXT[name] ? found.map(place).includes(place(expected)) : found.some(p => p.includes(expected)));
    expect(c.problems.filter(expected => !told(expected))).toEqual([]);
  });

  it('never shows a secret, nor the name of an unknown field', () => {
    const secret = CASES.filter(c => c.problems.length && textOf(c).includes('hunter2'));
    expect(secret.length).toBeGreaterThan(5);
    for (const c of secret) expect(check(c).join()).not.toContain('hunter2');
    const names = CASES.filter(c => c.problems.some(p => p.includes('a field name must be')));
    expect(names).toHaveLength(6);
    for (const c of names) expect(check(c).join()).toMatch(/^[ -~]*$/);
  });

  it('exceptions that are not a list', () => {
    const c = valid('valid: an M2M route with jwt-auth');
    const many = Array(21).fill({ rule: 942100, target: 'ARGS:q', reason: 'r' });
    for (const [value, problem] of [['x', 'exceptions must be a list'], [{ a: 1 }, 'exceptions must be a list'], [many, 'exceptions must be a list of at most 20']]) {
      c.file.routes[0].refresquito = { waf: { exceptions: value } };
      expect(check(c)).toEqual([`routes/api: waf: ${problem}`]);
    }
  });

  it('a number with decimals is not an integer, as for Python', () => {
    const c = valid('valid: an M2M route with jwt-auth');
    c.file.waf = { paranoia: 2 };
    expect(check(c)).toEqual([]);
    const problem = ['waf: paranoia must be a number from 1 to 4'];
    for (const two of ['2.0', '2e0']) expect(checkFile(textOf(c).replace('"paranoia":2', `"paranoia":${two}`), rules, c.facts!)).toEqual(problem);
  });

  it('names of the prototype are plain names', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      const c = valid('valid: an M2M route with jwt-auth');
      const put = (into: string) => textOf(c).replace(into, `${into}"${name}":{},`);
      expect(checkFile(put('{'), rules, c.facts!)).toEqual(['the file: unknown field']);
      expect(checkFile(put('"plugins":{'), rules, c.facts!)[0]).toContain('a plugin is not allowed');
    }
  });

  it('any wrong type is a problem, not an exception', () => {
    const places = (value: any): (string | number)[][] =>
      value && typeof value === 'object' ? Object.keys(value).flatMap(k => [[k], ...places(value[k]).map(p => [k, ...p])]) : [];
    // one of each kind is enough here; the host tries every valid file
    for (const c of CASES.filter(x => !x.problems.length && x.file).slice(0, 12)) {
      for (const path of places(c.file)) {
        for (const wrong of [null, 7, 'text', [], [null], [{}], {}, { a: null }]) {
          const doc = structuredClone(c.file) as Doc;
          path.slice(0, -1).reduce((at, k) => at[k], doc)[path[path.length - 1]] = wrong;
          expect(() => clashes({ cistest: doc, x: doc })).not.toThrow();
          expect(() => checkFile(JSON.stringify(doc), rules, c.facts ?? undefined)).not.toThrow();
        }
      }
    }
  });
});

describe('parseFile', () => {
  it('reads JSON as JSON.parse', () => {
    const text = ' {"a": [1, -2.5e1, true, false, null, {}], "b\\u00e9\\n\\"": "\\ud83d\\ude00/\\/"}\n';
    expect(parseFile(text)).toEqual(JSON.parse(text));
    expect(parseFile(textOf(CASES[0]))).toEqual(CASES[0].file);
  });
  it.each([
    ['', 'not JSON (line 1)'], ['{"a": 1,\n}', 'not JSON (line 2)'], ['[1] 2', 'not JSON (line 1)'], ['[01]', 'not JSON (line 1)'], ['"a\nb"', 'not JSON (line 1)'],
    ['\ufeff{}', 'not JSON (line 1)'], ['"\\x"', 'not JSON (line 1)'], ['{"a": {"b": 1, "b": 1}}', 'a key is repeated'], ['{"__proto__": 1, "__proto__": 2}', 'a key is repeated'],
    ['[-Infinity]', 'NaN and Infinity are not JSON'], ['1e999', 'a number is too large'], ['1234567890123456', 'a number is too large'],
    ['"\\ud800"', 'not UTF-8'], ['"\ud800"', 'not UTF-8'], [`${'['.repeat(61)}${']'.repeat(61)}`, 'too deep'], ['['.repeat(200000), 'too deep'],
  ])('%j is refused', (text, problem) => {
    expect(parseFile(text)).toBeUndefined();
    expect(checkFile(text, rules)).toEqual([`not a gateway file: ${problem}`]);
  });
});

describe('the bounds: a file must not hold the backend', () => {
  const BASE = { zone: 'nato', program: 'landing', traffic: 'u2m', part: 'cistest' };
  const problems = (fields: Doc, facts?: Facts) => checkFile(JSON.stringify({ ...BASE, ...fields }), rules, facts);
  const fill = (n: number, value: unknown) => Array(n).fill(value);
  const wide = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 1]));

  it('over a limit nothing is looked at', () => {
    expect(problems({ routes: fill(31, {}) })).toEqual(['routes: at most 30 in a gateway']);
    expect(problems({ consumers: fill(201, {}) })).toEqual(['consumers: at most 200 items']);
    expect(problems({ protos: fill(201, 7) })).toEqual(['protos: at most 200 items']);
    expect(problems({ sources: fill(33, {}) })).toEqual(['sources: at most 32 networks']);
    expect(problems({ waf: wide(201) })).toEqual(['waf: a list or object holds at most 200 entries']);
    expect(problems(wide(201))).toEqual(['the file: a list or object holds at most 200 entries']);
    const many = { 'multi-auth': { auth_plugins: fill(200, { 'key-auth': {} }) } };
    expect(problems({ services: Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, plugins: many })) })).toEqual(['the file: at most 2000 plugin configurations']);
    expect(problems({ protos: [{ x: fill(101, fill(200, 0)) }] })).toEqual(['the file: at most 20000 values']);
  });

  it('at most 50 problems', () => {
    const found = problems({ routes: Array.from({ length: 30 }, (_, i) => ({ id: `r${i}` })) });
    expect(found).toHaveLength(50);
    expect(found.indexOf('more problems are not listed')).toBe(49);
    expect(place(found[0])).toBe('routes/r0');
  });

  it('a name has 63 characters at most', () => {
    for (const field of ['zone', 'program', 'part']) {
      expect(problems({ [field]: 'a'.repeat(64) })).toEqual([`not a gateway file: ${field} must be a name in lower case, 63 at most`]);
    }
  });

  it('very long texts end soon, and none fills the stack of a pattern', () => {
    const list = (n: number, of: (i: number) => string) => Array.from({ length: n }, (_, i) => of(i));
    const long = 'a.'.repeat(2_000_000);
    const shapes: Doc[] = [
      { routes: fill(20000, {}) },
      { services: [{ id: 's', plugins: { 'authz-keycloak': { discovery: `https://${long}!` } } }] },
      { routes: [{ id: 'a', uri: '/', hosts: [`a.nato.landing.${long}!`] }] },
      { traffic: 'm2m', routes: [{ id: 'a', refresquito: { no_auth_reason: `x${' '.repeat(1_000_000)}x` } }] },
      { routes: list(30, i => `r${i}`).map(id => ({ id, hosts: list(200, i => `h${i}.${DOMAIN}`), uris: list(200, i => `/${id}/${i}`) })) },
    ];
    const start = Date.now();
    for (const shape of shapes) expect(problems(shape).length).toBeGreaterThan(0);
    expect(Date.now() - start).toBeLessThan(20000); // about 2 s: generous for a busy machine
  });
});

describe('clashes', () => {
  /** A file of a programme: the same ids in every programme. */
  const part = (name: string): Doc => ({
    zone: 'nato', program: 'landing', traffic: 'm2m', part: name,
    routes: [{ id: 'api', hosts: [`${name}.${DOMAIN}`], uri: '/*', upstream_id: 'api', plugins: { 'jwt-auth': {} } }],
    consumers: [{ username: 'app', plugins: { 'jwt-auth': { key: `${name}-app`, algorithm: 'ES256', public_key: 'public' } } }],
  });
  const routes = (name: string, count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, hosts: [`${name}${i}.${DOMAIN}`], uri: '/*' }));
  let parts: Record<string, Doc>;
  beforeEach(() => {
    parts = { zone: part('zone'), cistest: part('cistest'), sirtap: part('sirtap') };
  });

  it('none', () => {
    expect(clashes(parts)).toEqual([]);
    expect(clashes({})).toEqual([]);
  });

  it('the same host in two parts', () => {
    parts.sirtap.routes[0].hosts = [`cistest.${DOMAIN}`];
    expect(clashes(parts)).toEqual([
      `cistest: routes/api: host cistest.${DOMAIN} as in sirtap`,
      `sirtap: routes/api: host cistest.${DOMAIN} as in cistest`,
    ]);
  });

  it.each([['jwt-auth', 'key'], ['basic-auth', 'username'], ['hmac-auth', 'key_id'], ['key-auth', 'key']])('the same credential of %s in two parts, never shown', (plugin, field) => {
    for (const name of ['cistest', 'sirtap']) parts[name].consumers[0].plugins = { [plugin]: { [field]: 'the-same' } };
    expect(clashes(parts)).toEqual([`cistest: consumers/app: same ${plugin} ${field} as in sirtap`, `sirtap: consumers/app: same ${plugin} ${field} as in cistest`]);
  });

  it('too many routes in total', () => {
    parts.cistest.routes = routes('cistest', 15);
    parts.sirtap.routes = routes('sirtap', 14);
    expect(clashes(parts)).toEqual([]);
    parts.sirtap.routes = routes('sirtap', 15);
    expect(clashes(parts)).toEqual(['zone', 'cistest', 'sirtap'].map(p => `${p}: 31 routes in the gateway, at most 30`));
    expect(clashes(parts, 31)).toEqual([]);
  });

  it('a part of another gateway or name', () => {
    parts.sirtap.traffic = 'u2m';
    expect(clashes(parts)).toContain('sirtap: the files are not all of the same gateway (zone, program and traffic)');
    expect(clashes({ sirtap: parts.cistest })).toEqual(['sirtap: it is the file of cistest']);
  });

  it('at most 50 of each part', () => {
    const hosts = Array.from({ length: 60 }, (_, i) => `h${i}.${DOMAIN}`);
    for (const name of ['zone', 'cistest']) parts[name].routes[0].hosts = hosts;
    const found = clashes(parts).filter(p => p.startsWith('zone: '));
    expect(found).toHaveLength(50);
    expect(found[49]).toBe('zone: more problems are not listed');
  });

  it('a file that is not one does not stop it', () => {
    expect(clashes({ a: undefined, b: 7, c: { routes: 7, consumers: [null] } }).length).toBeGreaterThan(0);
  });
});
