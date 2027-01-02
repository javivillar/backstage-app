/**
 * The rules of a gateway file, checked before the console opens a pull request. One APISIX + Coraza gateway is shared by
 * the programmes of a zone, each with its own JSON file, plus zone.json with what is of the whole gateway.
 *
 * It is a port of `load` and `clashes` of configuration/gatewaylib.py (repository opennebula), which the host runs again
 * and which is the real gate: change a rule there first. Same verdict, same order of the checks and, except for the
 * wording of the validator of the schemas, the same texts. No problem shows the value of a field that may be a secret.
 *
 * The check runs in the event loop of the backend, so no file may hold it: its sizes are limited before anything is
 * looked at, and MAX_PROBLEMS ends the check.
 */
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';

export type GatewayPolicy = {
  allowed_plugins: string[];
  auth_plugins: string[];
  secret_fields: Record<string, string[]>;
  max_routes: number;
  max_items: number;
  max_plugins: number;
  max_values: number;
  reserved_labels: string[];
};
/** The domain and the addresses a file may name. targets: "<zone>/<part>" -> its edge proxy; components: networks. */
export type Facts = { domain: string; targets: Record<string, string>; components: string[] };
/** policy: gateway-policy.json; schema: the /v1/schema of the APISIX of the image. */
export type Rules = { policy: GatewayPolicy; schema: unknown };

type Obj = Record<string, unknown>;

// ---- the file and its names

const RESOURCES = ['routes', 'services', 'upstreams', 'stream_routes', 'consumers', 'consumer_groups', 'global_rules', 'plugin_configs', 'plugin_metadata', 'ssls', 'secrets', 'protos'];
const NOT_YET = ['ssls', 'secrets', 'stream_routes'];
const ONLY_ZONE = ['global_rules', 'plugin_metadata'];
const MAX_SOURCES = 32;
const MAX_ADDRESSES = 2 ** 28;
const MAX_EXCEPTIONS = 20;
const MAX_NAME = 63;
const MAX_DEPTH = 60;
const MAX_PROBLEMS = 50; // of one file, the last one saying that there are more
const MORE_PROBLEMS = 'more problems are not listed';
const NOT_ONE_GATEWAY = 'the files are not all of the same gateway (zone, program and traffic)';

/** Every field that names an object of the file, by resource or plugin ("[]": each item of a list) -> where the object is. */
const REFERENCES: Record<string, Record<string, string>> = {
  routes: { upstream_id: 'upstreams', service_id: 'services', plugin_config_id: 'plugin_configs' },
  services: { upstream_id: 'upstreams' },
  stream_routes: { upstream_id: 'upstreams', service_id: 'services', 'protocol.superior_id': 'stream_routes' },
  consumers: { group_id: 'consumer_groups' },
  'plugins/consumer-restriction': { 'whitelist[]': 'consumers' },
  'plugins/grpc-transcode': { proto_id: 'protos' },
  'plugins/traffic-split': { 'rules[].weighted_upstreams[].upstream_id': 'upstreams' },
};
/** The authentications that identify a consumer, and the field APISIX finds it by. */
const CREDENTIALS: Record<string, string> = { 'key-auth': 'key', 'basic-auth': 'username', 'jwt-auth': 'key', 'hmac-auth': 'key_id' };

const WAF_RANGES: Record<string, [number, number]> = { paranoia: [1, 4], body_kb: [1, 25600], max_args: [1, 10000] };
const MAX_BODY = 25 * 1024 * 1024; // client_max_body_size of config.yaml

// \s and strip() of Python: the \s of JavaScript has U+FEFF and lacks others
const SPACE = '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const IS_SPACE = new RegExp(`^[${SPACE}]$`);
/** strip() of Python. Not one pattern: that takes the square of the length with many spaces inside a text. */
function strip(text: string): string {
  let [start, end] = [0, text.length];
  while (start < end && IS_SPACE.test(text[start])) start += 1;
  while (end > start && IS_SPACE.test(text[end - 1])) end -= 1;
  return text.slice(start, end);
}
/** The whole text, as re.fullmatch. */
const full = (pattern: string) => new RegExp(`^(?:${pattern})$`, 'u');

const ID = full('[a-zA-Z0-9\\-]{1,50}');
const NAME = full('[a-z0-9]+(-[a-z0-9]+)*');
const SHOWN = full('[A-Za-z0-9_.*\\-]{1,100}');
const LABEL = '[a-z0-9]([a-z0-9\\-]{0,61}[a-z0-9])?';
const IS_LABEL = full(LABEL);
const SOURCE_NAME = full('[A-Za-z0-9][A-Za-z0-9 ._\\-]{0,63}');
const CIDR = full('[0-9a-fA-F:.]+(/[0-9]{1,3})?');
const TARGET = full('(ARGS|ARGS_NAMES|REQUEST_COOKIES|REQUEST_HEADERS):[A-Za-z0-9_.\\-]{1,64}|REQUEST_BODY');
const REFERENCE = /\$(secret|env):\/\//iu; // u: as Python, which folds the case of any letter
const VARIABLE = '${{'; // APISIX replaces it in the raw text of apisix.yaml, across fields and objects
const MERGE_KEY = '<<'; // the YAML parser of APISIX merges the map under it into the one around it
const HEALTH_PATH = '/apisix-health'; // of the platform
const FIELD_NAME = full('[ -~]{0,128}');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
const ALGORITHM = full('(RS|ES|PS)[0-9]{3}|EdDSA');
const OWN_PATH = full(`/([^/\\\\${SPACE}][^${SPACE}]*)?`);
const URL_PARTS = new RegExp(`^https://([^/:]+)(:[0-9]{1,5})?(/[^${SPACE}\\\\]*)?$`);
const HEALTH_HEADER = full('[A-Za-z0-9_\\-]+: *[^ ][^\\n]*');

// ---- what is refused in each place (the reasons are in gatewaylib.py)

const BY_THE_PLATFORM: Record<string, string> = {
  'coraza-filter': '', 'real-ip': '', prometheus: '', 'ip-restriction': ', from sources', 'clamav-scan': ', with refresquito.clamav',
};
const IN_CONSUMERS = ['limit-count', 'limit-req', 'limit-conn'];
const IN_WORKFLOW = ['limit-count', 'limit-conn'];
const NOT_GLOBAL = ['consumer-restriction', 'traffic-split', 'proxy-cache', 'graphql-proxy-cache'];
const NOT_IN_ROUTE = ['host', 'remote_addr', 'remote_addrs', 'script_id'];
const NOT_IN_UPSTREAM = ['discovery_type', 'discovery_args', 'service_name', 'tls.client_cert', 'tls.client_key', 'tls.client_cert_id', 'checks.active.port'];
const BALANCERS = ['roundrobin', 'chash', 'ewma', 'least_conn'];
const SCHEMES = ['http', 'https', 'grpc', 'grpcs'];
const NOT_IN_PLUGIN: Record<string, string[]> = {
  'consumer-restriction': ['blacklist', 'allowed_by_methods'],
  'graphql-limit-count': ['introspection_endpoint', 'introspection_headers'],
  'oas-validator': ['spec_url', 'spec_url_request_headers'],
};
const BAD_VALUES: Record<string, Record<string, boolean>> = {
  'authz-keycloak': { ssl_verify: false },
  'jwt-auth': { base64_secret: true },
  'proxy-control': { request_buffering: false },
  'proxy-rewrite': { use_real_request_uri_unsafe: true },
};
const ADDRESSES: Record<string, string[]> = {
  'authz-keycloak': ['discovery', 'token_endpoint', 'resource_registration_endpoint', 'access_denied_redirect_uri'],
};
/** Where a plugin names a request header it writes or removes. */
const HEADERS: Record<string, string[]> = {
  'attach-consumer-label': ['headers'], 'jwt-auth': ['header'], 'key-auth': ['header'],
  'proxy-rewrite': ['headers', 'headers.set', 'headers.add', 'headers.remove[]'],
  'request-id': ['header_name'], 'traffic-label': ['rules[].actions[].set_headers'],
};
const FIXED_HEADERS = ['content-type', 'content-length', 'content-encoding', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'host'];
const SECRET_HEADERS = ['authorization', 'proxy-authorization', 'cookie'];

/** The check stops: no more problems fit. */
class Enough extends Error {}
/** A text that is not a gateway file at all. */
class NotAFile extends Error {}

/** Adds to an ordered set. False: it is full. */
function add(problems: Set<string>, problem: string): boolean {
  if (problems.has(problem)) return true;
  if (problems.size >= MAX_PROBLEMS - 1) {
    problems.add(MORE_PROBLEMS);
    return false;
  }
  problems.add(problem);
  return true;
}

// ---- helpers: none of them trusts the type of what it gets, nor finds a field in the prototype ("constructor")

const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (value: unknown, key: string): value is Obj => isObj(value) && Object.prototype.hasOwnProperty.call(value, key);
const get = (value: unknown, key: string): unknown => (has(value, key) ? value[key] : undefined);
const NOTHING: Obj = Object.freeze({}); // one object, as the compiled schemas are kept by identity
const dict = (value: unknown): Obj => (isObj(value) ? value : NOTHING);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const inner = (value: unknown): unknown[] => (isObj(value) ? Object.values(value) : list(value));
const isEmptyObj = (value: unknown) => isObj(value) && Object.keys(value).length === 0;
const unknownFields = (value: Obj, known: string[]) => Object.keys(value).some(k => !known.includes(k));

/** A name for a problem; anything that does not look like one is not repeated. */
const show = (value: unknown) => (typeof value === 'string' && SHOWN.test(value) ? value : '(not shown)');

/**
 * The fields whose number was written with a point or an exponent and has no decimals (443.0). For Python that is not an
 * integer, while JavaScript does not tell it from 443.
 */
const writtenAsFloat = new WeakMap<object, Set<string>>();

/** Whether a field is an integer of a range; `fallback` when it is missing. */
function isInt(obj: Obj, key: string, low: number, high: number, fallback?: number): boolean {
  const value = has(obj, key) ? obj[key] : fallback;
  return typeof value === 'number' && Number.isInteger(value) && !writtenAsFloat.get(obj)?.has(key) && low <= value && value <= high;
}

/** The values of `obj` at `path` ("a.b", "a[].b"). */
function valuesAt(obj: unknown, path: string): unknown[] {
  const dot = path.indexOf('.');
  const head = dot < 0 ? path : path.slice(0, dot);
  const name = head.replace(/\[\]$/, '');
  if (!has(obj, name)) return [];
  const found = head === name ? [obj[name]] : list(obj[name]);
  return dot < 0 ? found : found.flatMap(v => valuesAt(v, path.slice(dot + 1)));
}

/** Every text inside `value`, the names of the fields included. */
function strings(value: unknown, names: boolean, found: string[] = []): string[] {
  if (typeof value === 'string' && !names) found.push(value);
  if (isObj(value)) for (const k of Object.keys(value)) found.push(k);
  for (const v of inner(value)) strings(v, names, found);
  return found;
}

const hasKey = (value: unknown, key: string): boolean => has(value, key) || inner(value).some(v => hasKey(v, key));

/** How many values `value` holds, itself included, and the entries of its longest list or object. */
function sizes(value: unknown): { count: number; longest: number } {
  let [count, longest] = [0, 0];
  const todo = [value];
  while (todo.length) {
    const inside = inner(todo.pop());
    count += 1;
    longest = Math.max(longest, inside.length);
    for (const v of inside) todo.push(v); // not push(...inside): a long list does not fit in the stack
  }
  return { count, longest };
}

type Plugin = { name: string; conf: unknown; inside?: 'multi-auth' | 'workflow' };

/** Each plugin, nested ones included with the plugin they are written in. */
function pluginsOf(plugins: unknown): Plugin[] {
  const found: Plugin[] = [];
  for (const [name, conf] of Object.entries(dict(plugins))) {
    found.push({ name, conf });
    if (name === 'multi-auth') {
      for (const entry of list(get(conf, 'auth_plugins'))) {
        for (const [n, c] of Object.entries(dict(entry))) found.push({ name: n, conf: c, inside: name });
      }
    } else if (name === 'workflow') {
      for (const action of valuesAt(conf, 'rules[].actions[]')) {
        if (Array.isArray(action) && action.length === 2 && typeof action[0] === 'string') found.push({ name: action[0], conf: action[1], inside: name });
      }
    }
  }
  return found;
}

/** What APISIX finds each consumer by. */
function credentialsOf(consumers: unknown): { consumer: unknown; plugin: string; value: string }[] {
  return list(consumers).flatMap(consumer =>
    Object.entries(CREDENTIALS).flatMap(([plugin, field]) => {
      const value = get(get(get(consumer, 'plugins'), plugin), field);
      return typeof value === 'string' ? [{ consumer: get(consumer, 'username'), plugin, value }] : [];
    }));
}

const hostsOf = (route: unknown) => list(get(route, 'hosts')).filter((h): h is string => typeof h === 'string');
const urisOf = (route: Obj) => [get(route, 'uri'), ...list(get(route, 'uris'))].filter((u): u is string => typeof u === 'string');

/** json.dumps of Python, for the rule of a schema in a problem. */
function dumps(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(dumps).join(', ')}]`;
  if (isObj(value)) return `{${Object.entries(value).map(([k, v]) => `${dumps(k)}: ${dumps(v)}`).join(', ')}}`;
  return (JSON.stringify(value) ?? 'null').replace(/[\x7f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

// ---- strict JSON

const LONE_SURROGATE = /[\ud800-\udfff]/u; // with the u flag, only a half without its pair
const NUMBER = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/y;
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const MAX_RECURSION = 1000; // far over MAX_DEPTH, and far under the stack

/** JSON.parse takes a repeated key, and 1e999 as Infinity: what another parser could read in another way is refused. */
class Parser {
  private at = 0;
  private deepest = 0;
  private lone = false;

  constructor(private readonly text: string) {}

  parse(): unknown {
    if (LONE_SURROGATE.test(this.text)) throw new NotAFile('not UTF-8');
    this.blank();
    const value = this.value(0).value;
    this.blank();
    if (this.at < this.text.length) this.fail();
    if (this.lone) throw new NotAFile('not UTF-8');
    if (this.deepest >= MAX_DEPTH) throw new NotAFile('too deep');
    return value;
  }

  private fail(at = this.at): never {
    let line = 1;
    for (let i = this.text.indexOf('\n'); i >= 0 && i < at; i = this.text.indexOf('\n', i + 1)) line += 1;
    throw new NotAFile(`not JSON (line ${line})`);
  }

  private blank() {
    while (this.at < this.text.length && ' \t\n\r'.includes(this.text[this.at])) this.at += 1;
  }

  private take(char: string): boolean {
    if (this.text[this.at] !== char) return false;
    this.at += 1;
    return true;
  }

  private value(depth: number): { value: unknown; float?: boolean } {
    if (depth > MAX_RECURSION) throw new NotAFile('too deep');
    this.deepest = Math.max(this.deepest, depth);
    const char = this.text[this.at];
    if (char === '{') return { value: this.object(depth) };
    if (char === '[') return { value: this.array(depth) };
    if (char === '"') return { value: this.string() };
    for (const [word, value] of [['null', null], ['true', true], ['false', false]] as const) {
      if (this.text.startsWith(word, this.at)) {
        this.at += word.length;
        return { value };
      }
    }
    if (['NaN', 'Infinity', '-Infinity'].some(word => this.text.startsWith(word, this.at))) throw new NotAFile('NaN and Infinity are not JSON');
    NUMBER.lastIndex = this.at;
    const found = NUMBER.exec(this.text);
    if (!found) return this.fail();
    const number = Number(found[0]);
    if (found[0].length > 15 || !Number.isFinite(number)) throw new NotAFile('a number is too large');
    this.at += found[0].length;
    const float = found[1] !== undefined || found[2] !== undefined;
    return { value: float ? number : number + 0, float }; // + 0: the integer -0 is 0
  }

  private object(depth: number): Obj {
    const entries: [string, unknown][] = [];
    const floats = new Set<string>();
    this.at += 1;
    this.blank();
    if (!this.take('}')) {
      do {
        this.blank();
        if (this.text[this.at] !== '"') this.fail();
        const key = this.string();
        this.blank();
        if (!this.take(':')) this.fail();
        this.blank();
        const { value, float } = this.value(depth + 1);
        entries.push([key, value]);
        if (float) floats.add(key);
        this.blank();
      } while (this.take(','));
      if (!this.take('}')) this.fail();
    }
    const obj: Obj = Object.fromEntries(entries); // which takes "__proto__" as any other name
    if (Object.keys(obj).length !== entries.length) throw new NotAFile('a key is repeated');
    if (floats.size) writtenAsFloat.set(obj, floats);
    return obj;
  }

  private array(depth: number): unknown[] {
    const items: unknown[] = [];
    this.at += 1;
    this.blank();
    if (this.take(']')) return items;
    do {
      this.blank();
      items.push(this.value(depth + 1).value);
      this.blank();
    } while (this.take(','));
    if (!this.take(']')) this.fail();
    return items;
  }

  private string(): string {
    const start = this.at;
    const pieces: string[] = [];
    this.at += 1;
    for (let from = this.at; ; from = this.at) {
      while (this.at < this.text.length && this.text[this.at] !== '"' && this.text[this.at] !== '\\' && this.text[this.at] >= ' ') this.at += 1;
      pieces.push(this.text.slice(from, this.at));
      if (this.at >= this.text.length) this.fail(start);
      if (this.take('"')) break;
      if (!this.take('\\')) this.fail(); // a control character
      const char = this.text[this.at];
      if (char === undefined) this.fail(start);
      const hex = this.text.slice(this.at + 1, this.at + 5);
      if (char === 'u' && /^[0-9a-fA-F]{4}$/.test(hex)) {
        pieces.push(String.fromCharCode(parseInt(hex, 16)));
        this.at += 5;
      } else if (has(ESCAPES, char)) {
        pieces.push(ESCAPES[char]);
        this.at += 1;
      } else this.fail();
    }
    const text = pieces.join('');
    if (LONE_SURROGATE.test(text)) this.lone = true;
    return text;
  }
}

/** The value of a gateway file, read as strictly as the host does; undefined when the host would not read it. */
export function parseFile(text: string): unknown | undefined {
  try {
    return new Parser(text).parse();
  } catch (e) {
    if (e instanceof NotAFile) return undefined;
    throw e;
  }
}

// ---- addresses, as the module ipaddress of Python reads them

type Address = { version: 4 | 6; value: bigint };
type Network = Address & { prefix: number };

const bitsOf = (a: Address) => (a.version === 4 ? 32 : 128);

function parseIpv4(text: string): bigint | undefined {
  const parts = text.split('.');
  if (parts.length !== 4 || !parts.every(p => /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) < 256)) return undefined;
  return parts.reduce((sum, p) => sum * 256n + BigInt(p), 0n);
}

function parseIpv6(text: string): bigint | undefined {
  let groups = text;
  const last = text.slice(text.lastIndexOf(':') + 1);
  if (last.includes('.')) {
    const v4 = parseIpv4(last);
    if (v4 === undefined) return undefined;
    groups = `${text.slice(0, text.length - last.length)}${(v4 / 65536n).toString(16)}:${(v4 % 65536n).toString(16)}`;
  }
  const halves = groups.split('::');
  if (halves.length > 2) return undefined;
  const [head, tail] = halves.map(half => (half ? half.split(':') : []));
  const known = [...head, ...(tail ?? [])];
  if (!known.every(g => /^[0-9a-fA-F]{1,4}$/.test(g)) || (tail ? known.length > 7 : known.length !== 8)) return undefined;
  const all = tail ? [...head, ...Array<string>(8 - known.length).fill('0'), ...tail] : head;
  return all.reduce((sum, g) => sum * 65536n + BigInt(`0x${g}`), 0n);
}

function parseAddress(text: string): Address | undefined {
  const version = text.includes(':') ? 6 : 4;
  const value = version === 6 ? parseIpv6(text) : parseIpv4(text);
  return value === undefined ? undefined : { version, value };
}

/** A network without bits outside its mask. */
function parseNetwork(text: string): Network | undefined {
  const [ip, length, ...rest] = text.split('/');
  const address = parseAddress(ip);
  if (!address || rest.length || (length !== undefined && !/^[0-9]+$/.test(length))) return undefined;
  const prefix = length === undefined ? bitsOf(address) : Number(length);
  if (prefix > bitsOf(address) || address.value % 2n ** BigInt(bitsOf(address) - prefix) !== 0n) return undefined;
  return { ...address, prefix };
}

const sizeOf = (net: Network) => 2n ** BigInt(bitsOf(net) - net.prefix);
const contains = (net: Network, a: Address) => net.version === a.version && a.value >= net.value && a.value < net.value + sizeOf(net);
const IPV4_MAPPED: Network = { version: 6, value: 0xffff00000000n, prefix: 96 };

/** How many addresses the networks hold together, each one counted once. */
function countAddresses(nets: Network[]): bigint {
  let [total, end] = [0n, 0n];
  for (const net of [...nets].sort((a, b) => Number(a.value - b.value))) {
    const last = net.value + sizeOf(net);
    if (last > end) total += last - (net.value > end ? net.value : end);
    if (last > end) end = last;
  }
  return total;
}

function addressText({ version, value }: Address): string {
  const size = version === 4 ? 8n : 16n;
  const groups = Array.from({ length: version === 4 ? 4 : 8 }, (_, i) => (value >> (size * BigInt((version === 4 ? 3 : 7) - i))) % 2n ** size);
  if (version === 4) return groups.join('.');
  let best = { start: 0, length: 1 }; // the longest run of two zeros or more, the first one
  for (let i = 0; i < 8; i++) {
    let length = 0;
    while (i + length < 8 && groups[i + length] === 0n) length += 1;
    if (length > best.length) best = { start: i, length };
  }
  const hex = groups.map(g => g.toString(16));
  if (best.length < 2) return hex.join(':');
  return `${hex.slice(0, best.start).join(':')}::${hex.slice(best.start + best.length).join(':')}`;
}

// ---- the schemas of APISIX

/**
 * A copy of `value` with the empty objects where the schema asks for a list as lists (Lua writes both as {}), and with
 * the defaults of the schema, which APISIX fills in before it looks at the conditions of the schema.
 */
function arrays(value: unknown, schema: Obj, defaults = false): unknown {
  if (isEmptyObj(value) && get(schema, 'type') === 'array') return [];
  if (isObj(value)) {
    const fields = dict(get(schema, 'properties'));
    const filled = defaults ? { ...Object.fromEntries(Object.entries(fields).filter(([, f]) => has(f, 'default')).map(([k, f]) => [k, get(f, 'default')])), ...value } : value;
    const copy: Obj = Object.fromEntries(Object.entries(filled).map(([k, v]) => [k, arrays(v, dict(get(fields, k)), defaults)]));
    const floats = writtenAsFloat.get(value);
    if (floats) writtenAsFloat.set(copy, floats);
    return copy;
  }
  if (Array.isArray(value)) return value.map(v => arrays(v, dict(get(schema, 'items')), defaults));
  return value;
}

/** Every name of a field a schema writes, at any depth: the only ones of a file that a problem repeats. */
function namesIn(schema: unknown, found = new Set<string>()): Set<string> {
  for (const name of Object.keys(dict(get(schema, 'properties')))) found.add(name);
  for (const value of inner(schema)) namesIn(value, found);
  return found;
}

/** The names of the fields a schema knows at its first level. */
function fieldsOf(schema: Obj): string[] {
  const parts = [
    ...['if', 'then', 'else'].map(k => get(schema, k)),
    ...Object.values(dict(get(schema, 'dependencies'))),
    ...['allOf', 'anyOf', 'oneOf'].flatMap(k => list(get(schema, k))),
  ];
  return [...Object.keys(dict(get(schema, 'properties'))), ...parts.filter(isObj).flatMap(fieldsOf)];
}

/** A pattern of Python: there "$" also matches before a last line feed, and \d and \w take the digits and letters of any script. */
function pythonPattern(pattern: string): string {
  let inClass = false;
  return pattern.replace(/\\[\s\S]|[[\].$]/g, token => {
    if (token === '\\d') return '\\p{Nd}';
    if (token === '\\w') return inClass ? '\\p{L}\\p{N}_' : '[\\p{L}\\p{N}_]';
    if (token === '\\s' && !inClass) return `[${SPACE}]`;
    if (token === '\\S' && !inClass) return `[^${SPACE}]`;
    if (token === '[' && inClass) return '\\[';
    if (token === '[') inClass = true;
    else if (token === ']') inClass = false;
    else if (token === '.' && !inClass) return '[^\\n]';
    else if (token === '$' && !inClass) return '(?=\\n?$)';
    return token;
  });
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  if (isObj(a) && isObj(b)) return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => has(b, k) && sameValue(a[k], b[k]));
  return a === b;
}

function newAjv(): Ajv {
  const ajv = new Ajv({
    allErrors: true, // the problems are listed together; the sizes are limited before
    verbose: true, // each error with its schema, to write the rule
    strict: false, // the schemas have fields of APISIX (encrypt_fields)
    validateSchema: false,
    validateFormats: false, // as the host, whose validator takes `format` as a comment
    logger: false,
    code: { regExp: Object.assign((pattern: string) => new RegExp(pythonPattern(pattern), 'u'), { code: 'pythonPattern' }) },
  });
  // the one of ajv calls valueOf of what it compares, which a file may have as a field
  ajv.removeKeyword('uniqueItems');
  ajv.addKeyword({
    keyword: 'uniqueItems',
    type: 'array',
    validate: (unique: boolean, items: unknown[]) => !unique || items.every((v, i) => !items.slice(0, i).some(w => sameValue(v, w))),
  });
  return ajv;
}

type Compiled = { ajv: Ajv; parts: Map<Obj, { validate: ValidateFunction; names: Set<string>; fields: Set<string> }> };
/** By the schema of `Rules`: compiling is slow, and a new schema must not keep the old one in memory. */
const compiled = new WeakMap<object, Compiled>();

function compile(root: object, schema: Obj) {
  const cache = compiled.get(root) ?? { ajv: newAjv(), parts: new Map() };
  compiled.set(root, cache);
  const part = cache.parts.get(schema) ?? { validate: cache.ajv.compile(schema), names: namesIn(schema), fields: new Set(fieldsOf(schema)) };
  cache.parts.set(schema, part);
  return part;
}

/** The errors the validator of the host gives: a failed anyOf or oneOf is one error, not also those of its branches; `if` is none. */
function ownErrors(errors: ErrorObject[]): ErrorObject[] {
  const choices = new Map<string, Set<string>>();
  for (const e of errors) {
    if (e.keyword === 'anyOf' || e.keyword === 'oneOf') choices.set(e.schemaPath, (choices.get(e.schemaPath) ?? new Set()).add(e.instancePath));
  }
  const inBranch = (e: ErrorObject) => [...choices].some(([path, places]) => {
    if (!e.schemaPath.startsWith(`${path}/`)) return false;
    for (let place = e.instancePath; ; place = place.slice(0, place.lastIndexOf('/'))) {
      if (places.has(place)) return true;
      if (!place) return false;
    }
  });
  return errors.filter(e => e.keyword !== 'if' && !inBranch(e));
}

// ---- the checks of one file

type Resource = Obj[];

class Check {
  readonly problems = new Set<string>();
  private readonly ids = new Map<string, Set<string>>();
  private readonly zone: string;
  private readonly part: string;
  private readonly program: string;
  private readonly policy: GatewayPolicy;
  private readonly root: Obj;

  constructor(private readonly doc: Obj, rules: Rules, private readonly facts?: Facts) {
    [this.zone, this.part, this.program] = [String(doc.zone), String(doc.part), String(doc.program)];
    this.policy = rules.policy;
    this.root = dict(rules.schema);
  }

  /** `where` is the resource and its id, the start of every problem. */
  private bad(where: string, problem: string) {
    if (!add(this.problems, `${where}: ${problem}`)) throw new Enough();
  }

  private items(name: string): Resource {
    return this.doc[name] as Resource; // run() leaves only the objects
  }

  private pluginSchema(plugin: string): Obj {
    return dict(get(get(this.root, 'plugins'), plugin));
  }

  private valid(where: string, value: unknown, schema: Obj, prefix = '') {
    const { validate, names } = compile(this.root, schema);
    const data = arrays(value, schema, true);
    if (validate(data)) return;
    for (const e of ownErrors(validate.errors ?? [])) {
      const keys = prefix ? [prefix] : [];
      let at: unknown = data;
      for (const step of e.instancePath.split('/').slice(1)) {
        const key = step.replace(/~1/g, '/').replace(/~0/g, '~');
        // a name the schema does not write may be a secret in the wrong place
        keys.push(Array.isArray(at) || names.has(key) ? key : '(not shown)');
        at = Array.isArray(at) ? at[Number(key)] : get(at, key);
      }
      // the rule of these is a whole schema
      const long = ['anyOf', 'oneOf', 'allOf', 'not', 'additionalProperties'].includes(e.keyword);
      const rule = long ? '' : dumps(get(e.parentSchema, e.keyword));
      this.bad(where, `${keys.join('.') || 'the object'}: not valid (${e.keyword}: ${long || rule.length > 120 ? 'see the schema' : rule})`);
    }
  }

  /** What is over a limit, found without looking inside: a file with any of it is refused as it is. */
  private tooBig(): boolean {
    const { max_items: most, max_values: maxValues, max_plugins: maxPlugins, max_routes: maxRoutes } = this.policy;
    const limits = new Map<string, [number, string]>(RESOURCES.map(name => [name, [most, 'items']]));
    limits.set('routes', [maxRoutes, 'in a gateway']);
    limits.set('sources', [MAX_SOURCES, 'networks']);
    let values = 0;
    for (const [name, value] of Object.entries(this.doc)) {
      const limit = limits.get(name);
      if (limit && Array.isArray(value) && value.length > limit[0]) {
        this.bad(name, `at most ${limit[0]} ${limit[1]}`);
        continue;
      }
      const whole = limit || name === 'waf' ? name : 'the file';
      const entries: [string, unknown][] = limit && Array.isArray(value) ? value.map((item, i) => [`${name}[${i}]`, item]) : [[whole, value]];
      for (const [where, item] of entries) {
        const { count, longest } = sizes(item);
        values += count;
        if (longest > most) {
          const id = get(item, name === 'consumers' ? 'username' : 'id');
          this.bad(typeof id === 'string' && ID.test(id) ? `${name}/${id}` : where, `a list or object holds at most ${most} entries`);
        }
      }
    }
    if (Object.keys(this.doc).length > most) this.bad('the file', `a list or object holds at most ${most} entries`);
    if (values > maxValues) this.bad('the file', `at most ${maxValues} values`);
    if (!this.problems.size) { // every list is short now: the plugins can be counted
      let plugins = 0;
      for (const name of RESOURCES) for (const obj of list(get(this.doc, name))) plugins += pluginsOf(get(obj, 'plugins')).length;
      if (plugins > maxPlugins) this.bad('the file', `at most ${maxPlugins} plugin configurations`);
    }
    return this.problems.size > 0;
  }

  run() {
    if (this.tooBig()) return;
    for (const name of Object.keys(this.doc)) {
      if (![...RESOURCES, 'zone', 'program', 'traffic', 'part', 'sources', 'waf'].includes(name)) {
        this.bad('the file', 'unknown field');
        this.texts('an unknown field', Object.fromEntries([[name, this.doc[name]]]));
      }
    }
    for (const name of [...RESOURCES, 'sources']) {
      const value = has(this.doc, name) ? this.doc[name] : [];
      if (!Array.isArray(value) && !isEmptyObj(value)) this.bad(name, 'must be a list');
      const objects = list(value).filter(isObj);
      this.doc[name] = objects;
      if (objects.length !== list(value).length) {
        this.bad(name, 'every item must be an object');
        this.texts(name, value);
      }
    }
    this.programme();
    this.sources();
    for (const name of ['sources', 'waf']) this.texts(name, get(this.doc, name));
    this.waf('waf', has(this.doc, 'waf') ? this.doc.waf : {});
    for (const name of RESOURCES) {
      if (!this.items(name).length) continue;
      if (NOT_YET.includes(name)) {
        this.bad(name, 'not available yet');
        this.texts(name, this.doc[name]);
      } else if (ONLY_ZONE.includes(name) && this.part !== 'zone') this.bad(name, 'only in zone.json');
    }
    const items = RESOURCES.filter(name => !NOT_YET.includes(name)).flatMap(name => this.items(name).map((_, i) => ({ name, i })));
    const places = items.map(({ name, i }) => this.identify(name, i)); // every id is known before a reference is checked
    items.forEach(({ name, i }, n) => this.item(name, places[n], i));
    this.sameRoutes();
    const seen = new Map<string, unknown>();
    for (const { consumer, plugin, value } of credentialsOf(this.doc.consumers)) {
      const key = `${plugin} ${value}`;
      if (!seen.has(key)) seen.set(key, consumer);
      const first = seen.get(key);
      if (!sameValue(first, consumer)) this.bad(`consumers/${show(consumer)}`, `same ${plugin} ${CREDENTIALS[plugin]} as consumer ${show(first)}`);
    }
  }

  /** What no text of the file may hold, wherever it is. */
  private texts(where: string, value: unknown) {
    const texts = strings(value, false);
    if (!strings(value, true).every(name => FIELD_NAME.test(name))) this.bad(where, 'a field name must be printable ASCII, 128 characters at most');
    if (hasKey(value, MERGE_KEY)) this.bad(where, `${MERGE_KEY} is not allowed as the name of a field`);
    if (texts.some(t => t.includes(VARIABLE))) this.bad(where, `${VARIABLE} is not allowed`);
    if (texts.some(t => CONTROL.test(t))) this.bad(where, 'a control character is not allowed (a line break only in a PEM public key)');
    if (texts.some(t => t.includes('PRIVATE KEY'))) this.bad(where, 'a private key is not allowed');
    if (texts.some(t => REFERENCE.test(t))) this.bad(where, 'a reference to a secret ($ENV://, $secret://) is not available yet');
  }

  private programme() {
    if (!this.facts) return;
    if (has(this.facts.targets, `${this.zone}/zone`)) this.bad('part', 'a programme cannot be called zone');
    if (this.part !== 'zone' && !has(this.facts.targets, `${this.zone}/${this.part}`)) this.bad('part', `${this.part} is not a programme of ${this.zone}`);
  }

  private sources() {
    const nets: Network[] = [];
    this.items('sources').forEach((s, i) => {
      const where = `sources[${i}]`;
      const [name, origin, cidr] = ['name', 'origin', 'cidr'].map(k => get(s, k));
      const sftp = has(s, 'sftp') ? s.sftp : false;
      if (unknownFields(s, ['name', 'origin', 'cidr', 'sftp'])) this.bad(where, 'unknown field');
      if (typeof name !== 'string' || !SOURCE_NAME.test(name)) this.bad(where, "name must be letters, digits, spaces, '.', '_' or '-'");
      if (origin !== 'local' && origin !== 'tunnel') this.bad(where, 'origin must be local or tunnel');
      if (typeof sftp !== 'boolean') this.bad(where, 'sftp must be true or false');
      else if (sftp && this.doc.traffic !== 'm2m') this.bad(where, 'sftp only enters by m2m');
      const net = typeof cidr === 'string' && CIDR.test(cidr) ? parseNetwork(cidr) : undefined;
      // IPv4 written as IPv6 would not be counted by the limits below
      if (!net || contains(net, IPV4_MAPPED) || contains(IPV4_MAPPED, net)) {
        this.bad(where, 'cidr must be a network, without bits outside its mask (IPv4 not written as IPv6)');
        return;
      }
      if (net.prefix < (net.version === 4 ? 8 : 16)) this.bad(where, 'cidr is too wide: at least /8, or /16 in IPv6');
      if (net.version === 4) nets.push(net);
    });
    if (countAddresses(nets) > MAX_ADDRESSES) this.bad('sources', `too many addresses, at most ${MAX_ADDRESSES} in total`);
  }

  private waf(place: string, waf: unknown, route = false) {
    if (!isObj(waf)) {
      this.bad(place, 'waf must be an object');
      return;
    }
    const where = place === 'waf' ? 'waf' : `${place}: waf`;
    for (const [field, value] of Object.entries(waf)) {
      if (field === 'mode') {
        if (value !== 'DetectionOnly' && value !== 'On') this.bad(where, 'mode must be DetectionOnly or On');
      } else if (has(WAF_RANGES, field)) {
        const [low, high] = WAF_RANGES[field];
        if (!isInt(waf, field, low, high)) this.bad(where, `${field} must be a number from ${low} to ${high}`);
      } else if (field === 'exceptions' && route) {
        if (!Array.isArray(value) && !isEmptyObj(value)) this.bad(where, 'exceptions must be a list');
        else if (list(value).length > MAX_EXCEPTIONS) this.bad(where, `exceptions must be a list of at most ${MAX_EXCEPTIONS}`);
        list(value).forEach((e, i) => this.exception(`${where}: exception ${i + 1}`, dict(e)));
      } else this.bad(where, 'unknown field');
    }
  }

  private exception(where: string, e: Obj) {
    const [target, reason, until] = ['target', 'reason', 'until'].map(k => get(e, k));
    if (!isInt(e, 'rule', 900000, 999999)) this.bad(where, 'rule must be the number of one CRS rule (9xxxxx)');
    // the target ends up in a directive of Coraza, where a comma adds actions: matched on the whole text
    if (typeof target !== 'string' || !TARGET.test(target)) this.bad(where, "target must be like ARGS:name, with letters, digits, '_', '.' or '-'");
    if (typeof reason !== 'string' || !strip(reason) || Array.from(reason).length > 200 || CONTROL.test(reason)) {
      this.bad(where, 'reason must be a text of 1 to 200 characters, without control characters');
    }
    if (has(e, 'until') && !isDate(until)) this.bad(where, 'until must be a date, YYYY-MM-DD');
    if (unknownFields(e, ['rule', 'target', 'reason', 'until'])) this.bad(where, 'unknown field');
  }

  /** The `where` of an object, its id noted. */
  private identify(name: string, i: number): string {
    const id = get(this.items(name)[i], name === 'consumers' ? 'username' : 'id');
    if (typeof id !== 'string' || !ID.test(id)) {
      this.bad(`${name}[${i}]`, "id must be letters, digits and '-', 50 at most");
      return `${name}[${i}]`;
    }
    const ids = this.ids.get(name) ?? new Set<string>();
    if (ids.has(id)) this.bad(`${name}/${id}`, 'the id is repeated');
    this.ids.set(name, ids.add(id));
    return `${name}/${id}`;
  }

  private item(name: string, where: string, i: number) {
    const written = this.items(name)[i];
    this.texts(where, name === 'consumers' ? withoutPublicKey(written) : written);
    if (name === 'plugin_metadata') {
      this.metadata(where, written);
      return;
    }
    const schema = dict(get(get(this.root, 'main'), name.replace(/s$/, '')));
    const own = name === 'routes' && has(written, 'refresquito') ? written.refresquito : {};
    if (name === 'routes') delete written.refresquito; // ours, not of APISIX
    const obj = arrays(written, schema) as Obj;
    this.items(name)[i] = obj;
    // checked with the name it will have in APISIX
    const key = name === 'consumers' ? 'username' : 'id';
    const id = get(obj, key);
    this.valid(where, typeof id === 'string' ? { ...obj, [key]: `${this.part}_${id}` } : obj, schema);
    this.references(where, name, obj);
    for (const field of ['script', 'filter_func']) if (has(obj, field)) this.bad(where, `${field}: code is not allowed`);
    if (has(obj, 'upstream')) this.bad(where, 'use upstream_id');
    if (name === 'consumers' && has(obj, 'id')) this.bad(where, 'id is not allowed in a consumer');
    if (name === 'services' && has(obj, 'hosts')) this.bad(where, 'hosts is not allowed in a service');
    if (isObj(get(obj, 'plugins'))) {
      obj.plugins = Object.fromEntries(Object.entries(dict(obj.plugins)).map(([plugin, conf]) => {
        const kind = name === 'consumers' && has(CREDENTIALS, plugin) ? 'consumer_schema' : 'schema';
        return [plugin, arrays(conf, dict(get(this.pluginSchema(plugin), kind)))];
      }));
      for (const plugin of pluginsOf(obj.plugins)) this.plugin(where, name, plugin);
    }
    if (name === 'upstreams') this.upstream(where, obj);
    else if (name === 'routes') this.route(where, obj, own);
  }

  private references(where: string, kind: string, obj: Obj) {
    for (const [path, target] of Object.entries(REFERENCES[kind] ?? {})) {
      for (const value of valuesAt(obj, path)) {
        if (typeof value === 'string' && this.ids.get(target)?.has(value)) continue;
        const field = path.slice(path.lastIndexOf('.') + 1);
        this.bad(where, `${kind.startsWith('plugins/') ? `${kind.slice('plugins/'.length)}: ` : ''}${field} ${show(value)} is not in this file`);
      }
    }
  }

  private metadata(where: string, obj: Obj) {
    const plugin = get(obj, 'id');
    if (typeof plugin !== 'string' || !this.allowed(where, plugin)) return;
    const schema = get(this.pluginSchema(plugin), 'metadata_schema');
    if (!isObj(schema) || isEmptyObj(schema)) {
      this.bad(where, `${plugin} has no metadata`);
      return;
    }
    this.common(where, plugin, Object.fromEntries(Object.entries(obj).filter(([k]) => k !== 'id')), schema);
  }

  private allowed(where: string, plugin: string): boolean {
    if (has(BY_THE_PLATFORM, plugin)) this.bad(where, `${plugin} is set by the platform${BY_THE_PLATFORM[plugin]}`);
    else if (!this.policy.allowed_plugins.includes(plugin)) this.bad(where, `${has(get(this.root, 'plugins'), plugin) ? plugin : 'a plugin'} is not allowed`);
    else return true;
    return false;
  }

  /** What holds for the configuration of a plugin wherever it is. */
  private common(where: string, plugin: string, conf: Obj, schema: Obj) {
    if (hasKey(conf, '_meta')) this.bad(where, `_meta is not allowed (${plugin})`); // Lua, another priority or a condition
    const { fields } = compile(this.root, schema);
    if (Object.keys(conf).some(f => f !== '_meta' && !fields.has(f))) this.bad(where, `${plugin}: unknown field`);
    this.valid(where, conf, schema, plugin);
    for (const path of list(get(this.policy.secret_fields, plugin)).map(String)) {
      // a reference is refused in `texts`
      if (valuesAt(conf, path).some(v => typeof v !== 'string' || v.search(REFERENCE) !== 0)) this.bad(where, `${path} must be a reference (${plugin})`);
    }
  }

  private plugin(where: string, place: string, { name: plugin, conf, inside }: Plugin) {
    if (inside === 'workflow' && plugin === 'return') {
      if (!isObj(conf) || !isInt(conf, 'code', 100, 599) || Object.keys(conf).length !== 1) this.bad(where, 'workflow: return only takes a code, from 100 to 599');
      return;
    }
    if (!this.allowed(where, plugin)) return;
    const auth = this.policy.auth_plugins.includes(plugin);
    const identifies = has(CREDENTIALS, plugin);
    if (place === 'consumers' && !identifies && !IN_CONSUMERS.includes(plugin)) this.bad(where, `${plugin} is not allowed in a consumer`);
    else if (place === 'consumer_groups' && !IN_CONSUMERS.includes(plugin)) this.bad(where, `${plugin} is not allowed in a consumer group`);
    else if (place === 'global_rules' && (auth || NOT_GLOBAL.includes(plugin))) this.bad(where, `${plugin} is not allowed in a global rule`);
    if ((inside === 'multi-auth' && !identifies) || (inside === 'workflow' && !IN_WORKFLOW.includes(plugin))) this.bad(where, `${plugin} is not allowed in ${inside}`);
    if (!isObj(conf)) {
      this.bad(where, `${plugin}: must be an object`);
      return;
    }
    const credential = place === 'consumers' && identifies;
    this.common(where, plugin, conf, dict(get(this.pluginSchema(plugin), credential ? 'consumer_schema' : 'schema')));
    this.references(where, `plugins/${plugin}`, conf);
    for (const path of NOT_IN_PLUGIN[plugin] ?? []) if (valuesAt(conf, path).length) this.bad(where, `${plugin}: ${path} is not allowed`);
    for (const [path, value] of Object.entries(BAD_VALUES[plugin] ?? {})) {
      // Number: for Python 0 is False
      if (valuesAt(conf, path).some(v => v === value || v === Number(value))) this.bad(where, `${plugin}: ${path} cannot be ${value}`);
    }
    if (auth && has(conf, 'anonymous_consumer')) this.bad(where, `${plugin}: anonymous_consumer is not allowed`);
    const algorithm = get(conf, 'algorithm');
    // a symmetric secret would have to be in the file
    if (credential && plugin === 'jwt-auth' && (typeof algorithm !== 'string' || !ALGORITHM.test(algorithm) || typeof get(conf, 'public_key') !== 'string')) {
      this.bad(where, 'jwt-auth needs an asymmetric algorithm and its public_key');
    }
    // an empty one lets anybody in
    if (plugin === 'multi-auth' && list(get(conf, 'auth_plugins')).some(e => Object.keys(dict(e)).length !== 1)) this.bad(where, 'multi-auth: one authentication in each entry');
    if (plugin === 'consumer-restriction' && ((has(conf, 'type') && conf.type !== 'consumer_name') || !list(get(conf, 'whitelist')).length)) {
      this.bad(where, 'consumer-restriction: only a whitelist of consumers (type consumer_name)');
    }
    if (plugin.includes('limit-') && has(conf, 'policy') && conf.policy !== 'local') this.bad(where, `${plugin}: only the local policy`);
    if (inside === 'workflow' && has(conf, 'group')) this.bad(where, `workflow: ${plugin}: group is not allowed`);
    if (plugin === 'traffic-split' && valuesAt(conf, 'rules[].weighted_upstreams[].upstream').length) this.bad(where, 'traffic-split: use upstream_id');
    // 0: no limit
    if (plugin === 'client-control' && !isInt(conf, 'max_body_size', 1, MAX_BODY, 1)) this.bad(where, `client-control: max_body_size must be from 1 to ${MAX_BODY}`);
    for (const path of ADDRESSES[plugin] ?? []) for (const value of valuesAt(conf, path)) this.address(where, `${plugin}: ${path}`, value, path.includes('redirect'));
    for (const value of (HEADERS[plugin] ?? []).flatMap(path => valuesAt(conf, path))) {
      for (const name of isObj(value) ? Object.keys(value) : [value]) {
        const header = typeof name === 'string' ? strip(name).toLowerCase() : '';
        if (FIXED_HEADERS.includes(header) || (SECRET_HEADERS.includes(header) && !plugin.includes('auth'))) this.bad(where, `${plugin}: header ${header} is not allowed`);
      }
    }
  }

  private address(where: string, field: string, value: unknown, redirect: boolean) {
    if (redirect && typeof value === 'string' && OWN_PATH.test(value)) return; // a path of the same host
    const host = typeof value === 'string' ? URL_PARTS.exec(value)?.[1] ?? '' : '';
    const domain = this.facts ? `.${this.facts.domain}` : '';
    if (!host.endsWith(domain) || !areLabels(host.slice(0, host.length - domain.length), domain ? 1 : 2)) this.bad(where, `${field} is outside the platform (https://<name>.<domain>)`);
  }

  private upstream(where: string, obj: Obj) {
    for (const path of NOT_IN_UPSTREAM) if (valuesAt(obj, path).length) this.bad(where, `${path} is not allowed in an upstream`);
    if (has(obj, 'scheme') && !SCHEMES.some(s => s === obj.scheme)) this.bad(where, `scheme must be one of ${SCHEMES.join(', ')}`);
    if (has(obj, 'type') && !BALANCERS.some(b => b === obj.type)) this.bad(where, `type must be one of ${BALANCERS.join(', ')}`);
    for (const value of valuesAt(obj, 'checks.active.host')) {
      if (!this.items('routes').some(r => hostsOf(r).some(h => h === value))) this.bad(where, 'checks.active.host must be one of the hosts of this file');
    }
    for (const value of valuesAt(obj, 'checks.active.req_headers[]')) {
      const entry = typeof value === 'string' ? value : '';
      const header = strip(entry.split(':', 1)[0]).toLowerCase();
      if (SECRET_HEADERS.includes(header)) this.bad(where, 'checks.active.req_headers: a credential is not allowed');
      else if (FIXED_HEADERS.includes(header)) this.bad(where, `checks.active.req_headers: header ${header} is not allowed`);
      else if (!HEALTH_HEADER.test(entry)) this.bad(where, 'checks.active.req_headers: every entry must be Name: value');
    }
    const nodes = get(obj, 'nodes');
    const found: { host: unknown; port?: number }[] = [];
    if (isObj(nodes)) {
      for (const node of Object.keys(nodes)) {
        const colon = node.lastIndexOf(':');
        const port = node.slice(colon + 1);
        found.push({ host: node.slice(0, Math.max(colon, 0)).replace(/^\[/, '').replace(/\]$/, ''), port: /^[0-9]{1,5}$/.test(port) ? Number(port) : undefined });
      }
    }
    for (const node of list(nodes).map(dict)) {
      if (unknownFields(node, ['host', 'port', 'weight', 'priority', 'metadata'])) this.bad(where, 'unknown field in a node');
      found.push({ host: get(node, 'host'), port: isInt(node, 'port', 1, 65535) ? Number(node.port) : undefined });
    }
    if (!found.length) this.bad(where, 'nodes: at least one node');
    for (const { host, port } of found) {
      const address = typeof host === 'string' ? parseAddress(host) : undefined;
      if (!address || !port || port > 65535 || !this.target(where, address, port)) this.bad(where, 'nodes: a node must be an address and port');
    }
  }

  /** Whether the destination may be of this file. False: a fact cannot be read, so nothing can be said of the node. */
  private target(where: string, address: Address, port: number): boolean {
    if (!this.facts) return true;
    if (this.part === 'zone') {
      for (const component of this.facts.components) {
        const net = parseNetwork(component);
        if (!net) return false;
        if (contains(net, address)) return true;
      }
      this.bad(where, `nodes: ${addressText(address)} is not a component`);
      return true;
    }
    const own = get(this.facts.targets, `${this.zone}/${this.part}`);
    const proxy = typeof own === 'string' ? parseAddress(own) : undefined;
    if (own !== undefined && !proxy) return false;
    if (!proxy || address.version !== proxy.version || address.value !== proxy.value || port !== 443) {
      this.bad(where, `nodes: ${addressText(address)}:${port} is not the edge proxy of ${this.zone}/${this.part} (port 443)`);
    }
    return true;
  }

  private route(where: string, obj: Obj, refresquito: unknown) {
    for (const field of NOT_IN_ROUTE) if (has(obj, field)) this.bad(where, `${field} is not allowed in a route`);
    this.hosts(where, obj);
    // "/*" stays valid: what counts is a route that names the path
    if (urisOf(obj).some(uri => uri.startsWith(`${HEALTH_PATH}/`) || (uri.startsWith(HEALTH_PATH) && /^\**$/.test(uri.slice(HEALTH_PATH.length))))) {
      this.bad(where, `the path ${HEALTH_PATH} is reserved`);
    }
    if (!isObj(refresquito)) this.bad(where, 'refresquito must be an object');
    const own = dict(refresquito);
    if (unknownFields(own, ['waf', 'clamav', 'no_auth_reason'])) this.bad(where, 'refresquito: unknown field');
    if (has(own, 'waf')) this.waf(where, own.waf, true);
    if (has(own, 'clamav') && typeof own.clamav !== 'boolean') this.bad(where, 'refresquito: clamav must be true or false');
    const reason = has(own, 'no_auth_reason') ? own.no_auth_reason : '';
    if (typeof reason !== 'string') this.bad(where, 'refresquito: no_auth_reason must be a text');
    const plugins = this.effective(obj);
    if (this.doc.traffic === 'm2m' && !(typeof reason === 'string' && strip(reason)) && !plugins.some(p => this.policy.auth_plugins.includes(p))) {
      this.bad(`route ${show(get(obj, 'id'))}`, 'name how the client identifies itself, or no_auth_reason');
    }
    if (plugins.some(p => has(CREDENTIALS, p) || p === 'multi-auth') && !this.items('consumers').length) this.bad(where, 'no consumer can enter: there are none in this file');
  }

  /** The names of the plugins a route runs: its own, and those of its service and its plugin_config. */
  private effective(route: Obj): string[] {
    const joined = [['services', 'service_id'], ['plugin_configs', 'plugin_config_id']].flatMap(([resource, field]) => {
      const id = get(route, field);
      return id === undefined || id === null ? [] : this.items(resource).filter(o => sameValue(get(o, 'id'), id));
    });
    return [...joined, route].flatMap(o => Object.keys(dict(get(o, 'plugins'))));
  }

  private hosts(where: string, obj: Obj) {
    const hosts = list(get(obj, 'hosts'));
    if (!hosts.length) this.bad(where, 'hosts: name at least one host');
    const middle = `.${this.zone}.${this.program}.`;
    const isDomain = (text: string) => (this.facts ? text === this.facts.domain : areLabels(text, 2)); // unknown: any name of two labels or more
    for (const host of hosts) {
      const label = typeof host === 'string' ? host.split('.', 1)[0] : '';
      if (typeof host !== 'string' || !IS_LABEL.test(label) || !host.startsWith(middle, label.length) || !isDomain(host.slice(label.length + middle.length))) this.bad(where, `host ${show(host)} is not <label>.${this.zone}.${this.program}.<domain>`);
      else if (this.policy.reserved_labels.includes(label)) this.bad(where, `host ${host}: the label is reserved`);
    }
  }

  private sameRoutes() {
    // methods and priority -> host -> uri -> the first route with them: one text for each would take too much memory
    const seen = new Map<string, Map<string, Map<string, Obj>>>();
    for (const r of this.items('routes')) {
      const methods = [...new Set(list(get(r, 'methods')).filter(m => typeof m === 'string'))].sort();
      const priority = has(r, 'priority') ? r.priority : 0;
      const group = JSON.stringify([methods, priority, Object.is(priority, -0), writtenAsFloat.get(r)?.has('priority') ?? false]);
      const byHost = seen.get(group) ?? new Map<string, Map<string, Obj>>();
      seen.set(group, byHost);
      const uris = urisOf(r);
      const told = new Set<Obj>();
      for (const host of hostsOf(r)) {
        const byUri = byHost.get(host) ?? new Map<string, Obj>();
        byHost.set(host, byUri);
        for (const uri of uris) {
          const first = byUri.get(uri);
          if (!first) byUri.set(uri, r);
          else if (first !== r && !told.has(first)) {
            told.add(first);
            this.bad(`routes/${show(get(r, 'id'))}`, `same as route ${show(get(first, 'id'))} (host, uri, methods and priority)`);
          }
        }
      }
    }
  }
}

/** Whether a name is of `least` labels or more. Label by label: one pattern for a long name fills the stack. */
function areLabels(name: string, least: number): boolean {
  const labels = name.split('.');
  return labels.length >= least && labels.every(label => IS_LABEL.test(label));
}

function isDate(value: unknown): boolean {
  const found = typeof value === 'string' && /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  if (!found) return false;
  const [year, month, day] = found.slice(1).map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/** The only text that may have more than one line. Read by lines: one pattern for a long text could fill the stack. */
function isPublicKey(text: string): boolean {
  const lines = text.replace(/\n$/, '').split('\n');
  return lines.length > 2 && lines[0] === '-----BEGIN PUBLIC KEY-----' && lines[lines.length - 1] === '-----END PUBLIC KEY-----'
    && lines.slice(1, -1).every(line => /^[A-Za-z0-9+/=]{1,76}$/.test(line));
}

/** A copy without the public key of jwt-auth, for the check of control characters. */
function withoutPublicKey(consumer: Obj): Obj {
  const plugins = get(consumer, 'plugins');
  const jwt = get(plugins, 'jwt-auth');
  const key = get(jwt, 'public_key');
  if (typeof key !== 'string' || !isPublicKey(key)) return consumer;
  return { ...consumer, plugins: { ...dict(plugins), 'jwt-auth': { ...dict(jwt), public_key: '' } } };
}

// ---- what the console uses

/** Every problem of one gateway file, [] when it is valid. Without `facts` the addresses of the destinations are not checked. */
export function checkFile(text: string, rules: Rules, facts?: Facts): string[] {
  let doc: unknown;
  try {
    doc = new Parser(text).parse();
  } catch (e) {
    if (e instanceof NotAFile) return [`not a gateway file: ${e.message}`];
    throw e;
  }
  if (!isObj(doc)) return ['not a gateway file: not an object'];
  const file = doc;
  const problems = ['zone', 'program', 'part'].filter(k => {
    const name = get(file, k);
    return typeof name !== 'string' || name.length > MAX_NAME || !NAME.test(name);
  }).map(k => `not a gateway file: ${k} must be a name in lower case, ${MAX_NAME} at most`);
  if (!['u2m', 'm2m'].some(t => t === get(file, 'traffic'))) problems.push('not a gateway file: traffic must be u2m or m2m');
  if (problems.length) return problems;
  const check = new Check(file, rules, facts);
  try {
    check.run();
  } catch (e) {
    if (!(e instanceof Enough)) throw e; // the problems say it
  }
  return [...check.problems];
}

/**
 * The problems that only show with every file together, each as "<part>: <problem>". `files` are parsed files by part;
 * one that is not valid is looked at as far as it can be read. `maxRoutes` is the max_routes of the policy.
 */
export function clashes(files: Record<string, unknown>, maxRoutes = 30): string[] {
  const found = new Map<string, Set<string>>();
  const bad = (part: string, problem: string) => {
    const problems = found.get(part) ?? new Set<string>();
    found.set(part, problems);
    add(problems, problem);
  };
  const parts = Object.entries(files);
  const gateways = new Set(parts.map(([, doc]) => JSON.stringify(['zone', 'program', 'traffic'].map(k => get(doc, k)))));
  type Uses = Map<string, { part: string; text: string }[]>;
  const [hosts, credentials]: Uses[] = [new Map(), new Map()];
  const use = (uses: Uses, key: string, part: string, text: string) => {
    const known = uses.get(key);
    if (known) known.push({ part, text });
    else uses.set(key, [{ part, text }]);
  };
  for (const [part, doc] of parts) {
    if (get(doc, 'part') !== part) bad(part, `it is the file of ${show(get(doc, 'part'))}`);
    if (gateways.size > 1) bad(part, NOT_ONE_GATEWAY);
    for (const route of list(get(doc, 'routes'))) {
      // a host may be longer than what `show` takes
      for (const host of hostsOf(route)) use(hosts, host, part, `routes/${show(get(route, 'id'))}: host ${/^[a-z0-9.-]{1,1000}$/.test(host) ? host : show(host)}`);
    }
    for (const { consumer, plugin, value } of credentialsOf(get(doc, 'consumers'))) {
      use(credentials, `${plugin} ${value}`, part, `consumers/${show(consumer)}: same ${plugin} ${CREDENTIALS[plugin]}`);
    }
  }
  for (const uses of [...hosts.values(), ...credentials.values()]) {
    const owners = [...new Set(uses.map(u => u.part))].sort(); // once: a name of every part has thousands of uses
    if (owners.length > 1) for (const { part, text } of uses) bad(part, `${text} as in ${owners.filter(p => p !== part).join(', ')}`);
  }
  const count = (doc: unknown) => list(get(doc, 'routes')).length;
  const total = parts.reduce((sum, [, doc]) => sum + count(doc), 0);
  if (total > maxRoutes) for (const [part, doc] of parts) if (count(doc)) bad(part, `${total} routes in the gateway, at most ${maxRoutes}`);
  return [...found].flatMap(([part, problems]) => [...problems].map(problem => `${part}: ${problem}`));
}
