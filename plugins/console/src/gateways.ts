/**
 * The APISIX + Coraza gateways of a zone (Platform › Gateways): the files git has, the edits in preparation, played
 * over them in order, and what the host and the VM say. Answers of the backend: gatewaysRouter.ts of the cluster plugin.
 */
import type { Tone } from './components/ui';

export type Traffic = 'u2m' | 'm2m';
export type WafMode = 'DetectionOnly' | 'On';
export type WafException = { rule: number; target?: string; reason?: string; until?: string };
export type Policy = { mode: WafMode; paranoia: number; body_kb: number; max_args: number };
export type Own = { waf?: { mode?: WafMode; exceptions?: WafException[] } & Record<string, unknown>; clamav?: boolean; no_auth_reason?: string };
export type GwRoute = { id: string; name?: string; hosts?: string[]; uri?: string; uris?: string[]; upstream_id?: string; plugins?: Record<string, unknown>; refresquito?: Own } & Record<string, unknown>;
export type GwUpstream = { id: string; upstream_host?: string; nodes?: unknown } & Record<string, unknown>;
/** A system that calls the APIs of a programme: only its public key, never a secret. */
export type GwClient = { username: string; desc?: string; plugins?: Record<string, unknown> } & Record<string, unknown>;
export type GwSource = { name: string; origin: 'local' | 'tunnel'; cidr: string; sftp?: boolean };
export type GwFile = { zone: string; program: string; traffic: Traffic; part: string; sources?: GwSource[]; waf?: Partial<Policy>; routes?: GwRoute[]; upstreams?: GwUpstream[]; consumers?: GwClient[] } & Record<string, unknown>;
export type GwFiles = Record<string, GwFile>;

export type GatewayReport = { vm: string; applied: string; result: string; waf: string; detail: string; at?: string };
/** served: what the host gives this VM when it is not the published one as it is (it adds the source of the backup server) */
export type GatewayState = { published?: string; served?: string; withdrawn: boolean; parts: Record<string, { git?: string; published?: string; problems: string[] }>; vms: GatewayReport[] };
export type Version = { sha: string; title: string; at: string; pull?: { number: number; url: string } };
export type Gateway = {
  id: string; zone: string; program: string; traffic: Traffic;
  programmes: Array<{ name: string; target?: string }>;
  components: string[];
  vms: Array<{ name: string; state: string; ip?: string }>;
  parts: Record<string, { rev: string; text: string }>;
  state?: GatewayState;
  /** null: it could not be read */
  latest?: Version | null;
};
/** plugins: the ones the rules of the host admit; missing with an older backend */
export type GatewaysAnswer = { plugins?: string[]; allowed: boolean; writable: boolean; domain?: string; generated?: string; hostRun?: string; gateways: Gateway[] };
export type Weakening = { kind: 'mode' | 'paranoia' | 'clamav' | 'exception' | 'auth' | 'guard' | 'looser' | 'limit' | 'file'; part: string; route?: string; rule?: number; plugin?: string; client?: string };
/** title: the one its pull request would have */
export type CheckAnswer = { problems: Record<string, string[]>; weak: Weakening[]; title?: string };
export type Detection = { part: string; route: string; rule: number; target: string; message: string; count: number; blocked: number };
export type Detections = { known: false; why: 'not-configured' | 'unreachable' | 'silent' } | { known: true; since: string; rows: Detection[]; /** each request once, whatever the rules that saw it */ totals: Array<{ part: string; route: string; requests: number; blocked: number }>; /** there may be more */ atLeast?: true };

export const GATEWAYS = '/console/infrastructure/gateways';
export const DEFAULT_POLICY: Policy = { mode: 'DetectionOnly', paranoia: 1, body_kb: 1024, max_args: 1000 };
export const partsOf = (g: Gateway) => [...g.programmes.map(p => p.name), 'zone'];
export const partId = (g: Pick<Gateway, 'zone'>, part: string) => `${g.zone}/${part}`;
/** the names the gateway answers to: <label>.<zone>.<segregation>.<domain> */
export const suffixOf = (g: Pick<Gateway, 'zone' | 'program'>, domain = '') => `${g.zone}.${g.program}.${domain}`;

const copy = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What was asked to be a list, as one: a file of git may be anything. */
export const listOf = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter(x => !!x && typeof x === 'object') : []);
export const parseFile = (text: string): GwFile | undefined => {
  try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined;
  } catch {
    return undefined;
  }
};
export const textOf = (f: GwFile) => `${JSON.stringify(f, null, 2)}\n`;
/** Without a policy of its own: it takes the one of the zone. */
export const emptyFile = (g: Pick<Gateway, 'zone' | 'program' | 'traffic'>, part: string): GwFile => ({ zone: g.zone, program: g.program, traffic: g.traffic, part, sources: [] });

/** The files that can be read; the ones that cannot are told apart, never taken for empty. */
export function liveFiles(g: Gateway): { files: GwFiles; broken: string[] } {
  const files: GwFiles = {};
  const broken: string[] = [];
  for (const [part, p] of Object.entries(g.parts)) {
    const f = parseFile(p.text);
    if (f) files[part] = f;
    else broken.push(part);
  }
  return { files, broken };
}

// ---- the edits in preparation

/** rev: the revision of the file the edit was made over */
type Base = { part: string; rev: string };
export type Edit = Base &
  (
    | { k: 'route'; old?: string; route: GwRoute; upstream?: GwUpstream; login?: string }
    | { k: 'route-del'; id: string }
    | { k: 'source-add'; source: GwSource }
    | { k: 'source-del'; cidr: string }
    | { k: 'waf'; waf: Partial<Policy> }
    | { k: 'mode'; id: string; mode: WafMode }
    | { k: 'exception-add'; id: string; exception: WafException }
    | { k: 'exception-del'; id: string; rule: number; target?: string }
    /** old: it was there; enters, leaves: the routes where that changes, and no other */
    | { k: 'client'; old?: boolean; client: GwClient; enters: string[]; leaves: string[] }
    | { k: 'client-del'; name: string }
    /** the public key of the Keycloak of the programme, for every client of it */
    | { k: 'client-key'; key: string }
    /** without id, for the whole gateway; was: it was there */
    | { k: 'plugin'; id?: string; plugin: string; conf: Record<string, unknown>; was?: boolean }
    | { k: 'plugin-del'; id?: string; plugin: string }
    | { k: 'file'; file: GwFile }
    | { k: 'restore'; files: GwFiles; label: string; revs: Record<string, string> }
  );
export type EditKind = Edit['k'];

const findRoute = (f: GwFile | undefined, id: string) => listOf(f?.routes).find(r => r.id === id);
const sameException = (e: WafException, rule: number, target?: string) => e.rule === rule && (e.target ?? '') === (target ?? '');

export const authOf = (r: GwRoute) => Object.keys(r.plugins ?? {}).find(p => /-auth$/.test(p));

// who enters each route: without a list, every client of the programme; the host writes the list of names
type Restriction = { whitelist?: string[] } & Record<string, unknown>;
const restrictionOf = (r: GwRoute) => r.plugins?.['consumer-restriction'] as Restriction | undefined;
const listedIn = (r: GwRoute) => { const l = restrictionOf(r)?.whitelist; return Array.isArray(l) ? l : undefined; };
/** The clients that can be shown: a file of git may be anything. */
export const clientsOf = (f: GwFile | undefined) => listOf(f?.consumers).filter(c => typeof c.username === 'string');
const namesOf = (f: GwFile | undefined) => clientsOf(f).map(c => c.username);
/** The routes that ask who calls, by themselves or with a list of clients (their service asks). */
export const asksWho = (f: GwFile | undefined) => listOf(f?.routes).filter(r => !!authOf(r) || !!listedIn(r));
/** The routes that ask who calls and let this client in. */
export const entersIn = (f: GwFile | undefined, name: string) => asksWho(f).filter(r => (listedIn(r) ?? namesOf(f)).includes(name)).map(r => r.id);
/** The routes that would be left with nobody if this client only entered `routes`: the host refuses it. */
export const aloneIn = (f: GwFile | undefined, name: string, routes: string[]) =>
  asksWho(f).filter(r => !routes.includes(r.id) && !(listedIn(r) ?? namesOf(f)).some(n => n !== name && namesOf(f).includes(n))).map(r => r.id);
export const isKeycloak = (c: GwClient) => /^keycloak of /.test(String(c.desc ?? ''));

/** was: the clients before the change, the ones a route without a list let in. */
function admit(f: GwFile, was: string[], name: string, enters: string[], leaves: string[]) {
  const names = namesOf(f);
  for (const r of asksWho(f)) {
    const list = (listedIn(r) ?? was).filter(n => names.includes(n) && (n !== name || !leaves.includes(r.id)));
    if (enters.includes(r.id) && names.includes(name) && !list.includes(name)) list.push(name);
    if (same(list, listedIn(r))) continue;
    const { whitelist: _, type: _t, ...rest } = restrictionOf(r) ?? {};
    const everybody = names.every(n => list.includes(n));
    if (everybody && !Object.keys(rest).length && authOf(r)) delete r.plugins!['consumer-restriction'];
    else r.plugins = { ...r.plugins, 'consumer-restriction': { ...restrictionOf(r), whitelist: list } };
  }
}

/** The rules of the whole gateway, in zone.json. */
type GlobalRule = { id: string; plugins?: Record<string, unknown> };
export const globalRules = (f: GwFile | undefined) => listOf(f?.global_rules as GlobalRule[] | undefined);
/** The plugins of a route or of a rule, when they are what they should be. */
export const pluginsOf = (o?: { plugins?: unknown }) => (o?.plugins && typeof o.plugins === 'object' && !Array.isArray(o.plugins) ? (o.plugins as Record<string, unknown>) : {});
/** What a plugin says on a route or, without id, on the whole gateway; undefined when it is not there. */
export const pluginOf = (f: GwFile | undefined, id: string | undefined, plugin: string) =>
  pluginsOf(id ? findRoute(f, id) : globalRules(f).find(r => plugin in pluginsOf(r)))[plugin] as Record<string, unknown> | undefined;

function setPlugin(f: GwFile, id: string | undefined, plugin: string, conf?: Record<string, unknown>) {
  const change = <T extends { plugins?: Record<string, unknown> }>(o: T): T => {
    const { [plugin]: _, ...rest } = pluginsOf(o);
    // one that was there keeps its place
    return { ...o, plugins: conf ? { ...o.plugins, [plugin]: copy(conf) } : rest };
  };
  if (id) {
    f.routes = listOf(f.routes).map(r => (r.id === id ? change(r) : r));
    return;
  }
  const rules = globalRules(f);
  const at = Math.max(0, rules.findIndex(r => plugin in pluginsOf(r)));
  if (!rules.length) rules.push({ id: 'zone' });
  const left = rules.map((r, i) => (i === at ? change(r) : r)).filter(r => Object.keys(pluginsOf(r)).length);
  if (left.length) f.global_rules = left;
  else delete f.global_rules;
}

function withWaf(r: GwRoute | undefined, change: (waf: NonNullable<Own['waf']>) => void) {
  if (!r) return;
  const own: Own = { ...r.refresquito };
  const waf = { ...own.waf };
  change(waf);
  if (Object.keys(waf).length) own.waf = waf;
  else delete own.waf;
  if (Object.keys(own).length) r.refresquito = own;
  else delete r.refresquito;
}

function dropRoute(f: GwFile, id: string) {
  const r = findRoute(f, id);
  if (!r) return;
  f.routes = listOf(f.routes).filter(x => x.id !== id);
  // its destination goes with it when nothing else in the file names it
  if (r.upstream_id && !JSON.stringify({ ...f, upstreams: [] }).includes(JSON.stringify(r.upstream_id))) f.upstreams = listOf(f.upstreams).filter(u => u.id !== r.upstream_id);
}

/** One edit over the files (changes them). */
function apply(g: Gateway, files: GwFiles, e: Edit) {
  if (e.k === 'file') {
    files[e.part] = copy(e.file);
    return;
  }
  if (e.k === 'restore') {
    for (const part of new Set([...Object.keys(g.parts), ...Object.keys(files), ...Object.keys(e.files)])) files[part] = copy(e.files[part] ?? emptyFile(g, part));
    return;
  }
  // a file that is there and cannot be read is only replaced whole, never taken for empty
  if (!files[e.part] && g.parts[e.part]) return;
  files[e.part] ??= emptyFile(g, e.part);
  const f = files[e.part];
  switch (e.k) {
    case 'route': {
      const routes = listOf(f.routes);
      const at = routes.findIndex(r => r.id === (e.old ?? e.route.id));
      f.routes = at < 0 ? [...routes, copy(e.route)] : routes.map((r, i) => (i === at ? copy(e.route) : r));
      if (e.upstream && !listOf(f.upstreams).some(u => u.id === e.upstream!.id)) f.upstreams = [...listOf(f.upstreams), copy(e.upstream)];
      break;
    }
    case 'route-del':
      dropRoute(f, e.id);
      break;
    case 'source-add':
      f.sources = [...listOf(f.sources).filter(s => s.cidr !== e.source.cidr), { ...e.source }];
      break;
    case 'source-del':
      f.sources = listOf(f.sources).filter(s => s.cidr !== e.cidr);
      break;
    case 'waf':
      f.waf = { ...e.waf };
      break;
    case 'mode':
      withWaf(findRoute(f, e.id), waf => { waf.mode = e.mode; });
      break;
    case 'client': {
      const was = namesOf(f);
      const { client } = e;
      f.consumers = was.includes(client.username) ? listOf(f.consumers).map(c => (c.username === client.username ? copy(client) : c)) : [...listOf(f.consumers), copy(client)];
      admit(f, was, client.username, e.enters, e.leaves);
      break;
    }
    case 'client-del': {
      const was = namesOf(f);
      f.consumers = listOf(f.consumers).filter(c => c.username !== e.name);
      admit(f, was, e.name, [], []);
      break;
    }
    case 'client-key':
      f.consumers = listOf(f.consumers).map(c => (isKeycloak(c) ? { ...c, plugins: { ...c.plugins, 'jwt-auth': { ...(c.plugins?.['jwt-auth'] as object), public_key: e.key } } } : c));
      break;
    case 'plugin':
      setPlugin(f, e.id, e.plugin, e.conf);
      break;
    case 'plugin-del':
      setPlugin(f, e.id, e.plugin);
      break;
    case 'exception-add':
      withWaf(findRoute(f, e.id), waf => { waf.exceptions = [...listOf(waf.exceptions).filter(x => !sameException(x, e.exception.rule, e.exception.target)), { ...e.exception }]; });
      break;
    default:
      withWaf(findRoute(f, e.id), waf => {
        const left = listOf(waf.exceptions).filter(x => !sameException(x, e.rule, e.target));
        if (left.length) waf.exceptions = left;
        else delete waf.exceptions;
      });
  }
}

export function play(g: Gateway, live: GwFiles, edits: Edit[]): GwFiles {
  const files = copy(live);
  for (const e of edits) apply(g, files, e);
  return files;
}

/** The parts the edits leave different, each as its text for git. */
export function changedTexts(live: GwFiles, next: GwFiles): Record<string, string> {
  return Object.fromEntries(Object.keys(next).filter(p => !same(live[p], next[p])).map(p => [p, textOf(next[p])]));
}

/**
 * Edits made over a file that changed in git since, that would undo the change of somebody else: the ones that write
 * something whole (a file, a version, a policy, a route), and the ones that add what somebody else added meanwhile. Also
 * any edit within a file that cannot be read now. The rest are played over the new file.
 */
export function outdated(g: Gateway, edits: Edit[]): Edit[] {
  const rev = (part: string) => g.parts[part]?.rev ?? '';
  const { files, broken } = liveFiles(g);
  const there = (e: Edit): boolean => {
    const f = files[e.part];
    switch (e.k) {
      case 'route':
        return !!e.old || !!findRoute(f, e.route.id) || (!!e.upstream && listOf(f?.upstreams).some(u => u.id === e.upstream!.id));
      case 'source-add':
        return listOf(f?.sources).some(s => s.cidr === e.source.cidr);
      case 'exception-add':
        return listOf(findRoute(f, e.id)?.refresquito?.waf?.exceptions).some(x => sameException(x, e.exception.rule, e.exception.target));
      case 'client':
        return !!e.old || namesOf(f).includes(e.client.username);
      case 'plugin':
        return !!e.was || !!pluginOf(f, e.id, e.plugin);
      default:
        return e.k === 'file' || e.k === 'waf';
    }
  };
  return edits.filter(e => {
    if (e.k === 'restore') return Object.entries(e.revs).some(([p, r]) => rev(p) !== r) || Object.keys(g.parts).some(p => !(p in e.revs));
    return (e.k !== 'file' && broken.includes(e.part)) || (rev(e.part) !== e.rev && there(e));
  });
}

/**
 * Edits about something that is not there when their turn comes: an edit before them was undone, or git no longer has it.
 * They would do nothing, or bring back what was there: they are to be undone and made again.
 */
export function lost(g: Gateway, edits: Edit[]): Edit[] {
  const files = copy(liveFiles(g).files);
  return edits.filter(e => {
    const f = files[e.part];
    const noRoute = (...ids: string[]) => ids.some(id => !findRoute(f, id));
    const gone = (): boolean => {
      switch (e.k) {
        case 'route':
          return !!e.old && noRoute(e.old);
        case 'route-del':
        case 'mode':
        case 'exception-add':
        case 'exception-del':
          return noRoute(e.id);
        case 'client':
          return noRoute(...e.enters, ...e.leaves) || (!!e.old && !namesOf(f).includes(e.client.username));
        case 'client-del':
          return !namesOf(f).includes(e.name);
        case 'plugin':
          return (!!e.id && noRoute(e.id)) || (!!e.was && !pluginOf(f, e.id, e.plugin));
        case 'plugin-del':
          return !pluginOf(f, e.id, e.plugin);
        default:
          return false;
      }
    };
    const is = gone();
    apply(g, files, e);
    return is;
  });
}

// ---- reading a file

export const policyOf = (files: GwFiles, part: string): Policy => ({ ...DEFAULT_POLICY, ...files.zone?.waf, ...files[part]?.waf });
export const modeOf = (files: GwFiles, part: string, r: GwRoute): WafMode => r.refresquito?.waf?.mode ?? policyOf(files, part).mode;
export const exceptionsOf = (r: GwRoute) => listOf(r.refresquito?.waf?.exceptions);
export const pathsOf = (r: GwRoute) => [r.uri, ...(Array.isArray(r.uris) ? r.uris : [])].filter((u): u is string => typeof u === 'string');
export const hostsOf = (r: GwRoute) => (Array.isArray(r.hosts) ? r.hosts : []).filter(h => typeof h === 'string');
export type RouteRow = { part: string; file: GwFile; route: GwRoute };
export const routesOf = (files: GwFiles, parts: string[]): RouteRow[] => parts.flatMap(part => (files[part] ? listOf(files[part].routes).map(route => ({ part, file: files[part], route })) : []));

/** Where a route ends: the name its upstream asks for, or its address. */
export function destination(file: GwFile, r: GwRoute): string | undefined {
  const u = listOf(file.upstreams).find(x => x.id === r.upstream_id);
  return u && placeOf(u);
}
export function placeOf(u: GwUpstream): string | undefined {
  if (typeof u.upstream_host === 'string') return u.upstream_host;
  if (Array.isArray(u.nodes)) return u.nodes.map(n => `${n?.host}:${n?.port}`).join(', ');
  return Object.keys((u.nodes as Record<string, number>) ?? {}).join(', ') || undefined;
}

// ---- what the host and the VM say

export type Step = 'ok' | 'wait' | 'bad' | 'unknown';
export type Sync = { published: Step; applied: Step; refused: Array<{ part: string; problems: string[] }>; report?: GatewayReport };
const HOST_OLD = 15 * 60_000;
/** a VM asks every 5 minutes; three missed are silence */
const VM_OLD = 20 * 60_000;

export function syncOf(g: Gateway, a: Pick<GatewaysAnswer, 'generated' | 'hostRun'>, now = Date.now()): Sync {
  const s = g.state;
  const refused = Object.entries(s?.parts ?? {}).filter(([, p]) => p.problems.length).map(([part, p]) => ({ part, problems: p.problems }));
  const report = [...(s?.vms ?? [])].sort((x, y) => (y.at ?? '').localeCompare(x.at ?? ''))[0];
  const hostAt = Date.parse(a.generated ?? '');
  if (!s || !(now - hostAt < HOST_OLD)) return { published: 'unknown', applied: 'unknown', refused, report };
  const parts = Object.values(s.parts);
  const behind = parts.some(p => p.git !== p.published) || Object.keys(g.parts).some(p => !s.parts[p]) || !!(g.latest && a.hostRun && Date.parse(g.latest.at) > Date.parse(a.hostRun));
  // without the last change of git nobody can say that the host has it
  const known: Step = g.latest === null ? 'unknown' : 'ok';
  const wait: Step = behind ? 'wait' : known;
  const published: Step = refused.length ? 'bad' : wait;
  const applied = (): Step => {
    if (!report || !s.published || !(now - Date.parse(report.at ?? '') < VM_OLD)) return 'unknown';
    if (report.result !== 'ok' || report.waf !== 'loaded') return 'bad';
    if (report.applied !== (s.served ?? s.published)) return 'wait';
    return published === 'bad' ? 'ok' : published;
  };
  return { published, applied: applied(), refused, report };
}

/** One word for a gateway: the worst of what is known. */
export function gatewayState(g: Gateway, s: Sync): { key: string; tone: Tone } {
  if (!g.vms.length) return { key: 'gw.st.none', tone: 'neu' };
  if (!g.vms.some(v => /running/i.test(v.state))) return { key: 'gw.st.off', tone: 'warn' };
  if (s.applied === 'bad') return { key: 'gw.st.bad', tone: 'neg' };
  if (s.published === 'bad') return { key: 'gw.st.refused', tone: 'neg' };
  if (s.applied === 'unknown') return { key: 'gw.st.unknown', tone: 'warn' };
  return s.applied === 'wait' ? { key: 'gw.st.wait', tone: 'info' } : { key: 'gw.st.ok', tone: 'pos' };
}

// ---- differences

export type DiffLine = { sign: ' ' | '+' | '-' | '…'; text: string };
/** The lines that change, with two of context. */
export function lineDiff(a: string, b: string): DiffLine[] {
  const [x, y] = [a ? a.trimEnd().split('\n') : [], b.trimEnd().split('\n')];
  // the common start and end are left out of the table: files are long and edits short
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const [m, n] = [x.slice(head, x.length - tail), y.slice(head, y.length - tail)];
  const out: DiffLine[] = x.slice(0, head).map(text => ({ sign: ' ', text }));
  if (m.length * n.length > 4_000_000) out.push(...m.map((text): DiffLine => ({ sign: '-', text })), ...n.map((text): DiffLine => ({ sign: '+', text })));
  else {
    const len = Array.from({ length: m.length + 1 }, () => new Uint32Array(n.length + 1));
    for (let i = m.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) len[i][j] = m[i] === n[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    let [i, j] = [0, 0];
    while (i < m.length || j < n.length) {
      if (i < m.length && j < n.length && m[i] === n[j]) { out.push({ sign: ' ', text: m[i++] }); j++; }
      else if (i < m.length && (j >= n.length || len[i + 1][j] >= len[i][j + 1])) out.push({ sign: '-', text: m[i++] });
      else out.push({ sign: '+', text: n[j++] });
    }
  }
  out.push(...x.slice(x.length - tail).map((text): DiffLine => ({ sign: ' ', text })));
  const near = out.map((_, q) => out.slice(Math.max(0, q - 2), q + 3).some(l => l.sign !== ' '));
  return out.reduce<DiffLine[]>((r, l, q) => {
    if (near[q]) r.push(l);
    else if (r.length && r[r.length - 1].sign !== '…') r.push({ sign: '…', text: '' });
    return r;
  }, []);
}

// ---- the checks of the forms: the backend and the host check the whole file again

/** The size of an IPv4 or IPv6 network, or undefined when it is not one (or has bits of a host in it). */
export function prefixOf(cidr: string): { bits: number; v6: boolean } | undefined {
  const m = /^([0-9a-fA-F:.]+)\/(\d{1,3})$/.exec(cidr);
  if (!m) return undefined;
  const bits = Number(m[2]);
  if (m[1].includes(':')) return bits <= 128 ? { bits, v6: true } : undefined;
  const p = m[1].split('.');
  if (p.length !== 4 || bits > 32 || p.some(x => !/^(0|[1-9]\d{0,2})$/.test(x) || Number(x) > 255)) return undefined;
  const n = p.reduce((s, x) => s * 256 + Number(x), 0);
  return n % 2 ** (32 - bits) === 0 ? { bits, v6: false } : undefined;
}
export const validHost = (host: string, suffix: string) => host.endsWith(`.${suffix}`) && /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(host.slice(0, -suffix.length - 1));
export const validTarget = (t: string) => /^((ARGS|ARGS_NAMES|REQUEST_COOKIES|REQUEST_HEADERS):[\w.\-]{1,64}|REQUEST_BODY)$/.test(t);
