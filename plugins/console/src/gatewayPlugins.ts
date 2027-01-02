/**
 * The forms of the plugins of a gateway (Platform › Gateways › Plugins): what each one writes, and whether it can show
 * what is there. What the schema of APISIX does not tell is decided here: a rule is a regular expression, and CORS with
 * the session of a person admits no "*" in any field.
 */
export type Conf = Record<string, unknown>;
export type Values = Record<string, string | boolean>;
export type PluginForm = {
  start: Values;
  /** the values in the configuration; anything for what it cannot show: formOf compares */
  read: (c: Conf) => Values;
  /** old: what was there; its other fields stay */
  write: (v: Values, old?: Conf) => Conf;
};

export const WINDOWS = ['1', '60', '3600', '86400'];
export const LIMIT_KEYS = ['remote_addr', 'consumer_name'];
export const partsOfText = (v: string | boolean) => String(v).split(',').map(x => x.trim());
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plain = (s: string) => s.replace(/\\([.*+?^${}()|[\]\\])/g, '$1');
/** what people write for an address and what hangs from it: /admin, /admin/, /admin/* and /admin* are the same */
export const addressOf = (x: string) => x.replace(/\*$/, '').replace(/\/+$/, '');
/** the address, and what hangs from it */
const BELOW = '(?:[/?]|$)';
const without = (c: Conf | undefined, ...fields: string[]): Conf => Object.fromEntries(Object.entries(c ?? {}).filter(([k]) => !fields.includes(k)));

export const PLUGIN_FORMS: Record<string, PluginForm> = {
  'limit-count': {
    start: { count: '100', win: '60', key: 'remote_addr' },
    read: c => ({ count: String(c.count), win: WINDOWS.includes(String(c.time_window)) ? String(c.time_window) : '', key: LIMIT_KEYS.includes(text(c.key)) ? text(c.key) : '' }),
    write: (v, old = { rejected_code: 429 }) => ({ ...old, count: Number(v.count), time_window: Number(v.win), key: v.key }),
  },
  cors: {
    start: { org: 'https://', met: 'GET,POST', cred: false },
    read: c => ({ org: text(c.allow_origins), met: text(c.allow_methods), cred: c.allow_credential === true }),
    write: (v, old) => ({
      ...without(old, 'allow_credential'), allow_origins: partsOfText(v.org).join(','), allow_methods: partsOfText(v.met).join(','),
      ...(v.cred ? { allow_credential: true, allow_headers: old?.allow_headers ?? 'content-type,authorization' } : {}),
    }),
  },
  redirect: {
    start: { how: 'https', uri: '' },
    read: c => ({ how: c.http_to_https ? 'https' : 'uri', uri: text(c.uri) }),
    write: (v, old) => (v.how === 'https' ? { ...without(old, 'uri', 'ret_code'), http_to_https: true } : { ret_code: 302, ...without(old, 'http_to_https'), uri: String(v.uri).trim() }),
  },
  'response-rewrite': {
    start: { hn: 'X-Frame-Options', hv: 'SAMEORIGIN' },
    read: c => {
      const [hn = '', hv = ''] = Object.entries((c.headers as { set?: Conf } | undefined)?.set ?? {})[0] ?? [];
      return { hn, hv: text(hv) };
    },
    write: (v, old) => ({ ...old, headers: { ...(old?.headers as Conf | undefined), set: { [String(v.hn).trim()]: String(v.hv).trim() } } }),
  },
  'ua-restriction': {
    start: { ls: '' },
    read: c => ({ ls: texts(c.denylist).map(plain).join(', ') }),
    write: (v, old) => ({ ...old, denylist: partsOfText(v.ls).map(escaped) }),
  },
  'uri-blocker': {
    start: { ls: '/admin' },
    read: c => ({ ls: texts(c.block_rules).map(r => plain(r.slice(1, -BELOW.length))).join(', ') }),
    write: (v, old = { rejected_code: 403 }) => ({ ...old, block_rules: partsOfText(v.ls).map(x => `^${escaped(addressOf(x))}${BELOW}`) }),
  },
  gzip: {
    start: {},
    read: () => ({}),
    write: (_v, old = { types: ['text/html', 'text/css', 'application/javascript', 'application/json'] }) => ({ ...old }),
  },
};

const sorted = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sorted);
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
};
/** What the form of a plugin shows of this configuration; undefined when it would lose something: then it is JSON. */
export function formOf(plugin: string, conf: Conf): Values | undefined {
  const form = PLUGIN_FORMS[plugin];
  if (!form) return undefined;
  const values = form.read(conf);
  return JSON.stringify(sorted(form.write(values, conf))) === JSON.stringify(sorted(conf)) ? values : undefined;
}

/** A public key as the file needs it: lines of 64, whatever way it was pasted. */
export const tidyKey = (pem: string) => `-----BEGIN PUBLIC KEY-----\n${(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s/g, '').match(/.{1,64}/g) ?? []).join('\n')}\n-----END PUBLIC KEY-----\n`;

/** The algorithm a public key is for, by what its DER says it is; undefined when the text is not one whole public key. */
export function keyKind(pem: string): 'RS256' | 'ES256' | 'EdDSA' | undefined {
  const m = /^-----BEGIN PUBLIC KEY-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END PUBLIC KEY-----$/.exec(pem.trim());
  if (!m) return undefined;
  let hex: string;
  try {
    hex = [...atob(m[1].replace(/\s/g, ''))].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
  // the identifiers of the algorithm, at the start of the key
  const head = hex.slice(0, 64);
  // one of RSA under 2048 bits is not safe: its DER has 294 bytes or more
  if (head.includes('06092a864886f70d010101')) return hex.length >= 2 * 290 ? 'RS256' : undefined;
  if (head.includes('06082a8648ce3d030107')) return 'ES256';
  return head.includes('06032b6570') ? 'EdDSA' : undefined;
}

/** What APISIX refuses in CORS and its schema does not say: with the session of a person, no field may be "*". */
export const corsRefused = (c: Conf) =>
  c.allow_credential === true &&
  // the first three are "*" when they are not said
  (['allow_origins', 'allow_methods', 'allow_headers'].some(k => (c[k] ?? '*') === '*') || c.expose_headers === '*' || c.timing_allow_origins === '*');
