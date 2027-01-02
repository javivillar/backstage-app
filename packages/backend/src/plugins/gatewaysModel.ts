/**
 * The files of the APISIX + Coraza gateways (opennebula configuration/gateways/<zone>-<segregation>-<traffic>/<part>.json,
 * design 2026-12-29): what a proposal changes in them, whether it lowers the protection, and the text of its pull
 * request. All of it comes from comparing the files of git with the proposed ones, whatever the way they were edited.
 */
import { isDeepStrictEqual } from 'util';
import { parseDocument } from 'yaml';

export const TRAFFICS = ['u2m', 'm2m'] as const;
export type Traffic = (typeof TRAFFICS)[number];
export type WafMode = 'DetectionOnly' | 'On';
export type WafException = { rule: number; target?: string; reason?: string; until?: string };
export type GatewayRoute = {
  id: string; name?: string; hosts?: string[]; uri?: string; uris?: string[]; upstream_id?: string; plugins?: Record<string, unknown>;
  refresquito?: { waf?: { mode?: WafMode; exceptions?: WafException[] } & Record<string, unknown>; clamav?: boolean; no_auth_reason?: string };
} & Record<string, unknown>;
export type GatewaySource = { name?: string; origin?: string; cidr?: string; sftp?: boolean };
export type GatewayFile = {
  zone: string; program: string; traffic: Traffic; part: string;
  sources?: GatewaySource[]; waf?: { mode?: WafMode; paranoia?: number; body_kb?: number; max_args?: number }; routes?: GatewayRoute[];
} & Record<string, unknown>;
export type GatewayFiles = Record<string, GatewayFile>;

export const gatewayId = (zone: string, program: string, traffic: string) => `${zone}-${program}-${traffic}`;
/** the slug of its branch: console/gateway-<zone>-<segregation>-<traffic>-<time> */
export const gatewaySlug = (id: string) => `gateway-${id}`;

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter(x => !!x && typeof x === 'object') : []);
const routesOf = (f?: GatewayFile) => list<GatewayRoute>(f?.routes);
const exceptionsOf = (r?: GatewayRoute) => list<WafException>(r?.refresquito?.waf?.exceptions);
type Client = { username?: string; plugins?: Record<string, unknown> };
const clientsOf = (f?: GatewayFile) => list<Client>(f?.consumers);
/** the plugins of the whole gateway: the rules of zone.json */
const globalOf = (files: GatewayFiles): Record<string, unknown> => Object.assign({}, ...list<{ plugins?: Record<string, unknown> }>(files.zone?.global_rules).map(r => r.plugins));
const LIMITS = ['limit-count', 'limit-req', 'limit-conn'];
const GUARDS = [...LIMITS, 'uri-blocker', 'ua-restriction', 'request-validation'];
const rate = (c: Conf) => Number(c.count) / Number(c.time_window);
const some = (v: unknown) => (Array.isArray(v) ? v : []);
type Conf = Record<string, unknown>;
/** Whether a plugin that stays lets more through than it did: the changes of value that are plain to see. */
function looser(plugin: string, was: unknown, now: unknown): boolean {
  if (!was || !now || typeof was !== 'object' || typeof now !== 'object') return false;
  const [a, b] = [was as Conf, now as Conf];
  if (plugin === 'limit-count') return rate(b) > rate(a);
  if (plugin === 'uri-blocker') return some(a.block_rules).some(r => !some(b.block_rules).includes(r));
  if (plugin === 'ua-restriction') return some(a.denylist).some(r => !some(b.denylist).includes(r));
  const any = (c: Conf) => /^\*{1,2}$/.test(String(c.allow_origins ?? '*'));
  return plugin === 'cors' && any(b) && !any(a);
}
const LOOSER = ['limit-count', 'uri-blocker', 'ua-restriction', 'cors'];
const limited = (c: Client) => LIMITS.some(p => c.plugins?.[p]);
const key = (e: WafException) => `${e.rule} ${e.target ?? ''}`;
/** a route takes what it does not say from the file of its programme, and that from zone.json */
const policyOf = (files: GatewayFiles, part: string) => ({ mode: 'DetectionOnly' as WafMode, paranoia: 1, ...files.zone?.waf, ...files[part]?.waf });
export const effectiveMode = (files: GatewayFiles, part: string, r: GatewayRoute): WafMode => r.refresquito?.waf?.mode ?? policyOf(files, part).mode;

/**
 * auth: a route that asked who calls and no longer does; guard: a route, or the whole zone, without a plugin that limited
 * or refused calls; looser: one that now lets more through; limit: a client without its limit; file: one that could not be read is replaced, so nobody can compare
 */
export type Weakening = { kind: 'mode' | 'paranoia' | 'clamav' | 'exception' | 'auth' | 'guard' | 'looser' | 'limit' | 'file'; part: string; route?: string; rule?: number; plugin?: string; client?: string };

const strings = (...v: unknown[]) => v.flat().filter((x): x is string => typeof x === 'string');
export const matchOf = (r: GatewayRoute) => ({ on: r.status !== 0, hosts: strings(r.host, r.hosts), paths: strings(r.uri, r.uris), methods: strings(r.methods), priority: Number(r.priority) || 0 });
type Match = ReturnType<typeof matchOf>;
export const hostMeets = (a: string, b: string) => a === b || (a.startsWith('*.') && b.endsWith(a.slice(1))) || (b.startsWith('*.') && a.endsWith(b.slice(1)));
/** every request of path b is of path a too; a path that ends in * is a prefix */
export const covers = (a: string, b: string) => (a.endsWith('*') ? b.replace(/\*$/, '').startsWith(a.slice(0, -1)) : a === b);
/** no hosts or no methods are all of them */
const meets = (a: Match, b: Match) =>
  a.on && b.on &&
  (!a.hosts.length || !b.hosts.length || a.hosts.some(x => b.hosts.some(y => hostMeets(x, y)))) &&
  (!a.methods.length || !b.methods.length || a.methods.some(m => b.methods.includes(m)));
/**
 * Whether `now` takes requests that git gives to `was`. When `was` is gone, any they share; when it stays, only the ones
 * APISIX gives to `now` first: it tries the longer path, and the priority only orders the routes of one path.
 */
function takesFrom(now: Match, was: Match, stays: boolean): boolean {
  if (!meets(now, was)) return false;
  return now.paths.some(x => was.paths.some(y => (stays ? covers(y, x) && (x !== y || now.priority >= was.priority) : covers(y, x) || covers(x, y))));
}
/** the same requests as before, or more */
const keeps = (now: Match, was: Match) =>
  now.on && now.priority >= was.priority &&
  (!now.hosts.length || (was.hosts.length > 0 && was.hosts.every(h => now.hosts.includes(h)))) &&
  (!now.methods.length || (was.methods.length > 0 && was.methods.every(m => now.methods.includes(m)))) &&
  was.paths.every(p => now.paths.includes(p));
const hasAuth = (r: GatewayRoute) => Object.entries(r.plugins ?? {}).some(([p, conf]) => /-auth$/.test(p) && (conf as { _meta?: { disable?: boolean } } | null)?._meta?.disable !== true);

/**
 * What the proposal protects less than git does. A route is compared with itself and with the ones of git whose requests
 * it takes, whatever their name and file: because it is new or answers to something else, or because they are gone. A route for an address
 * nobody had weakens nothing; its exceptions do. unreadable: the files of git that are not JSON.
 */
export function weakened(before: GatewayFiles, after: GatewayFiles, unreadable: string[] = []): Weakening[] {
  const out: Weakening[] = unreadable.filter(p => after[p]).map(part => ({ kind: 'file', part }));
  const next = Object.values(after).flatMap(f => routesOf(f).map(matchOf));
  const was = Object.keys(before).flatMap(part => routesOf(before[part]).map(route => ({ part, route, match: matchOf(route), stays: next.some(m => keeps(m, matchOf(route))) })));
  const [wasGlobal, global] = [globalOf(before), globalOf(after)];
  for (const plugin of GUARDS) if (wasGlobal[plugin] && !global[plugin]) out.push({ kind: 'guard', part: 'zone', plugin });
  for (const plugin of LOOSER) if (looser(plugin, wasGlobal[plugin], global[plugin])) out.push({ kind: 'looser', part: 'zone', plugin });
  for (const part of Object.keys(after)) {
    for (const c of clientsOf(after[part])) {
      const old = clientsOf(before[part]).find(x => x.username === c.username);
      if (old && limited(old) && !limited(c)) out.push({ kind: 'limit', part, client: c.username });
      if (looser('limit-count', old?.plugins?.['limit-count'], c.plugins?.['limit-count'])) out.push({ kind: 'looser', part, client: c.username, plugin: 'limit-count' });
    }
    if (before[part] && policyOf(after, part).paranoia < policyOf(before, part).paranoia) out.push({ kind: 'paranoia', part });
    for (const r of routesOf(after[part])) {
      const old = routesOf(before[part]).find(x => x.id === r.id);
      const match = matchOf(r);
      const same = !!old && isDeepStrictEqual(matchOf(old), match);
      const from = was.filter(w => (w.part === part && w.route.id === r.id) || (!(same && w.stays) && takesFrom(match, w.match, w.stays)));
      if (effectiveMode(after, part, r) !== 'On' && from.some(w => effectiveMode(before, w.part, w.route) === 'On')) out.push({ kind: 'mode', part, route: r.id });
      if (!r.refresquito?.clamav && from.some(w => w.route.refresquito?.clamav)) out.push({ kind: 'clamav', part, route: r.id });
      if (!hasAuth(r) && from.some(w => hasAuth(w.route))) out.push({ kind: 'auth', part, route: r.id });
      for (const plugin of GUARDS) if (!r.plugins?.[plugin] && from.some(w => w.route.plugins?.[plugin] && !isDeepStrictEqual(w.route.plugins[plugin], global[plugin]))) out.push({ kind: 'guard', part, route: r.id, plugin });
      for (const plugin of LOOSER) if (from.some(w => looser(plugin, w.route.plugins?.[plugin], r.plugins?.[plugin]))) out.push({ kind: 'looser', part, route: r.id, plugin });
      if (from.some(w => w.part !== part && policyOf(before, w.part).paranoia > policyOf(after, part).paranoia)) out.push({ kind: 'paranoia', part, route: r.id });
      const had = new Set(from.flatMap(w => exceptionsOf(w.route)).map(key));
      for (const e of exceptionsOf(r)) if (!had.has(key(e))) out.push({ kind: 'exception', part, route: r.id, rule: e.rule });
    }
  }
  return out;
}

const listOfRoute = (r: GatewayRoute) => r.plugins?.['consumer-restriction'];
const withoutList = ({ plugins = {}, ...r }: GatewayRoute) => ({ ...r, plugins: Object.fromEntries(Object.entries(plugins).filter(([p]) => p !== 'consumer-restriction')) });
const entersText = (r: GatewayRoute, at: string) => {
  const names = strings((listOfRoute(r) as { whitelist?: unknown } | undefined)?.whitelist);
  return names.length ? `only ${names.join(', ')} enter(s) the route ${r.id} of ${at}` : `every client enters the route ${r.id} of ${at}`;
};

/** A client whose only change is its public key: with a new key of Keycloak it happens to many at once. */
function clientChanges(was: Client[], now: Client[], at: string): string[] {
  const out: string[] = [];
  const keys: string[] = [];
  const bare = (c: Client) => ({ ...c, plugins: { ...c.plugins, 'jwt-auth': { ...(c.plugins?.['jwt-auth'] as object), public_key: '' } } });
  for (const c of now) {
    const old = was.find(x => x.username === c.username);
    if (!old) out.push(`add the client ${c.username} of ${at}`);
    else if (!isDeepStrictEqual(old, c)) {
      if (isDeepStrictEqual(bare(old), bare(c))) keys.push(String(c.username));
      else out.push(`change the client ${c.username} of ${at}`);
    }
  }
  for (const c of was) if (!now.some(x => x.username === c.username)) out.push(`remove the client ${c.username} of ${at}`);
  if (keys.length) out.push(`change the key of ${keys.length > 1 ? `${keys.length} clients` : `the client ${keys[0]}`} of ${at}`);
  return out;
}

/** The changes in words, for the title and the body of the pull request. unreadable: the files of git that are not JSON. */
export function describe(zone: string, before: GatewayFiles, after: GatewayFiles, unreadable: string[] = []): string[] {
  const out: string[] = [];
  for (const part of Object.keys(after)) {
    const [a, b] = [before[part], after[part]];
    if (isDeepStrictEqual(a, b)) continue;
    const at = part === 'zone' ? `the whole zone ${zone}` : `${zone}/${part}`;
    if (unreadable.includes(part)) out.push(`replace the unreadable file of ${at}`);
    const start = out.length;
    out.push(...clientChanges(clientsOf(a), clientsOf(b), at));
    const [ra, rb] = [routesOf(a), routesOf(b)];
    for (const r of rb) {
      const old = ra.find(x => x.id === r.id);
      if (!old) out.push(`add the route ${r.id} of ${at}`);
      else if (!isDeepStrictEqual(listOfRoute(old), listOfRoute(r))) out.push(entersText(r, at));
      if (old && !isDeepStrictEqual(withoutList(old), withoutList(r))) {
        const [was, is] = [effectiveMode(before, part, old), effectiveMode(after, part, r)];
        out.push(was === is ? `change the route ${r.id} of ${at}` : `Coraza ${is === 'On' ? 'blocks' : 'only detects'} on the route ${r.id} of ${at}`);
      }
    }
    for (const r of ra) if (!rb.some(x => x.id === r.id)) out.push(`remove the route ${r.id} of ${at}`);
    const [ua, ub] = [list<{ id?: string }>(a?.upstreams), list<{ id?: string }>(b?.upstreams)];
    for (const u of ub) {
      const old = ua.find(x => x.id === u.id);
      if (old && !isDeepStrictEqual(old, u)) out.push(`change the destination ${u.id} of ${at}`);
    }
    const [sa, sb] = [list<GatewaySource>(a?.sources), list<GatewaySource>(b?.sources)];
    for (const s of sb) if (!sa.some(x => isDeepStrictEqual(x, s))) out.push(`let ${s.cidr} in to ${at}`);
    for (const s of sa) if (!sb.some(x => x.cidr === s.cidr)) out.push(`stop admitting ${s.cidr} to ${at}`);
    if (a && !isDeepStrictEqual(a.waf, b.waf)) out.push(`Coraza policy of ${at}`);
    if (!isDeepStrictEqual(a?.global_rules ?? [], b.global_rules ?? [])) out.push(`change the plugins of ${at}`);
    const rest = ({ routes: _r, sources: _s, waf: _w, upstreams: _u, consumers: _c, global_rules: _g, ...x }: GatewayFile) => x;
    if ((out.length === start && !unreadable.includes(part)) || (a && !isDeepStrictEqual(rest(a), rest(b)))) out.push(`${a ? 'edit' : 'create'} the file of ${at}`);
  }
  return out;
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/[\p{C}\s]+/gu, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function gatewayTitle(g: { zone: string; program: string; traffic: Traffic }, changes: string[], weak: Weakening[]): string {
  const more = changes.length > 1 ? ` and ${changes.length - 1} more` : '';
  return `gateways: ${g.zone}/${g.program} ${g.traffic.toUpperCase()}: ${oneLine(changes[0] ?? 'no change', 110)}${more}${weak.length ? ' [lowers the protection]' : ''}`;
}

const weakText = (zone: string, w: Weakening): string => {
  const at = w.part === 'zone' ? 'the whole zone' : `${zone}/${w.part}`;
  if (w.kind === 'paranoia') return `less paranoia ${w.route ? `for the route ${w.route} of` : 'in'} ${at}`;
  if (w.kind === 'mode') return `the route ${w.route} of ${at} stops blocking`;
  if (w.kind === 'auth') return `the route ${w.route} of ${at} stops asking who calls`;
  if (w.kind === 'file') return `the file of ${at} could not be read: what it protected is not known`;
  if (w.kind === 'clamav') return `the route ${w.route} of ${at} stops scanning files`;
  if (w.kind === 'guard') return `${w.route ? `the route ${w.route} of ${at}` : at} loses ${w.plugin}`;
  if (w.kind === 'looser') {
    const route = w.route ? `the route ${w.route} of ${at}` : at;
    return `${w.client ? `the client ${w.client} of ${at}` : route} has a looser ${w.plugin}`;
  }
  if (w.kind === 'limit') return `the client ${w.client} of ${at} has no limit any more`;
  return `exception to rule ${w.rule} on the route ${w.route} of ${at}`;
};

/** user text goes in a fenced block: no mention, link or heading of it is GitHub's */
const quoted = (text: string) => `\`\`\`text\n${text.replace(/`{3,}/g, "'''").replace(/[^\P{C}\n]/gu, ' ').trim()}\n\`\`\``;

export function gatewayBody(g: { zone: string; program: string; traffic: Traffic }, changes: string[], weak: Weakening[], why: string, user: string): string {
  return [
    `Asked from the Refresquito console by \`${user}\`.`,
    '',
    ...changes.map(c => `- ${oneLine(c, 200).replace(/@/g, '@\u200b')}`),
    '',
    ...(weak.length ? ['**It lowers the protection:**', '', ...weak.map(w => `- ${weakText(g.zone, w)}`), ''] : []),
    'Reason:',
    '',
    quoted(why),
    '',
    `Once merged, the host checks and publishes the files within 5 minutes, and the ${g.traffic.toUpperCase()} gateway of ${g.zone}/${g.program} takes them within 5 more, without closing connections. A file that is refused leaves the gateway as it was.`,
    '',
  ].join('\n');
}

/**
 * The file of an application of the app-of-apps with `url` among platform.sso.extraRedirectUris, changing only that
 * line; undefined when it cannot be done safely (no sso block, or a list written in another way). The same text when it is there already.
 */
export function withRedirect(text: string, url: string): string | undefined {
  const read = (t: string) => {
    const doc = parseDocument(t);
    return doc.errors.length ? undefined : (doc.toJS() as { platform?: { sso?: { enabled?: boolean; extraRedirectUris?: unknown } } } | null) ?? undefined;
  };
  const before = read(text);
  const sso = before?.platform?.sso;
  if (!before || !sso?.enabled) return undefined;
  const uris = sso.extraRedirectUris ?? [];
  if (!Array.isArray(uris)) return undefined;
  if (uris.includes(url)) return text;
  const lines = text.split('\n');
  const from = lines.findIndex(l => /^platform:\s*(#.*)?$/.test(l));
  const at = lines.findIndex((l, i) => i > from && /^ {2}sso:\s*(#.*)?$/.test(l));
  if (from < 0 || at < 0) return undefined;
  let end = lines.findIndex((l, i) => i > at && /^ {0,2}[^\s#]/.test(l));
  if (end < 0) end = lines.length;
  const own = lines.findIndex((l, i) => i > at && i < end && /^ {4}extraRedirectUris:/.test(l));
  if (own >= 0) {
    const m = lines[own].match(/^( {4}extraRedirectUris:\s*\[)([^\]#]*)(\].*)$/);
    if (!m) return undefined;
    lines[own] = `${m[1]}${m[2].trim() ? `${m[2].trimEnd()}, ` : ''}${JSON.stringify(url)}${m[3]}`;
  } else {
    const on = lines.findIndex((l, i) => i > at && i < end && /^ {4}enabled:/.test(l));
    if (on < 0) return undefined;
    lines.splice(on + 1, 0, `    extraRedirectUris: [${JSON.stringify(url)}]`);
  }
  const out = lines.join('\n');
  // nothing else changed
  const wanted = JSON.parse(JSON.stringify(before));
  wanted.platform.sso.extraRedirectUris = [...uris, url];
  return isDeepStrictEqual(JSON.parse(JSON.stringify(read(out) ?? null)), wanted) ? out : undefined;
}
