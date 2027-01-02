/**
 * What Coraza saw in a gateway, as the Wazuh of its zone keeps it: the alerts of the rules 100682 to 100687 of wazuh-oneke
 * (files/vm_images_rules.xml) that came from its VMs. Only the requests that reached the limit of the CRS count: they are
 * the ones that were refused, or would be if the route blocked. Each one is given to its route by its host and its path.
 *
 * Nobody looking is not "no attacks": a VM that Wazuh did not hear is said so. The lines carry text of the client, which may
 * send one that names another host or argument: it can only move its own request to another route of the gateway.
 */
import { covers, type GatewayFiles, hostMeets, matchOf, type Traffic } from './gatewaysModel';

export type Detection = { part: string; route: string; rule: number; target: string; message: string; /** requests */ count: number; blocked: number };
/** why there is no data: no Wazuh configured for the zone, it does not answer, or it heard nothing of the VM */
export type Detections =
  | { known: false; why: 'not-configured' | 'unreachable' | 'silent' }
  | { known: true; since: string; rows: Detection[]; /** each request once, whatever the rules that saw it */ totals: Array<{ part: string; route: string; requests: number; blocked: number }>; /** there may be more */ atLeast?: true };
/** A _search over wazuh-alerts-* (wazuhReader.ts); it throws when there is no whole answer. */
export type AlertSearch = (query: Record<string, unknown>) => Promise<{ hits: Array<Record<string, unknown>>; aggregations: Record<string, unknown> }>;
export type DetectionAsk = { id: string; zone: string; program: string; traffic: Traffic; vms: Array<{ name: string }> };
export type DetectionReader = (g: DetectionAsk, days: 1 | 7, files: GatewayFiles) => Promise<Detections>;

const RULES = ['100682', '100684', '100685', '100686', '100687'];
/** the rules of the CRS that add up the others: they say that the request reached the limit */
const VERDICT = new Set([949110, 949111, 959100, 959101]);
/** what the manager says of an agent under its name is not the agent */
const OF_THE_MANAGER = [{ terms: { 'rule.id': ['504', '505', '506'] } }, { terms: { location: ['wazuh-monitord', 'wazuh-remoted', 'vulnerability-detector'] } }];
/** A line has the address of the request two or three times, and a client may send a long one: fewer when they do not fit. */
const SIZES = [2000, 400, 80];
const DAY_MS = 86_400_000;
const HEARD_MS = 2 * 3_600_000;
const KEEP_MS = 60_000;

type Line = { request: string; denied: boolean; rule: number; message: string; target: string; host: string; path: string };

/** The place in the words of an exception: ARGS_GET:id is ARGS:id. Empty when an exception cannot name it. */
function targetOf(data: string): string {
  const m = / found within ([A-Z_]+)(?::([\w.-]{1,64}))?: /.exec(data);
  if (!m) return '';
  if (m[1] === 'REQUEST_BODY') return m[1];
  const collection = m[1].replace(/^ARGS_(GET|POST)/, 'ARGS');
  return m[2] && ['ARGS', 'ARGS_NAMES', 'REQUEST_COOKIES', 'REQUEST_HEADERS'].includes(collection) ? `${collection}:${m[2]}` : '';
}

/** A line of Coraza in the error log of nginx; undefined when it is not one, or it does not say its request. */
export function lineOf(log: unknown): Line | undefined {
  if (typeof log !== 'string') return undefined;
  const what = /Coraza: (Warning|Access denied)[^.]*\. (.*?) ?\[file "[^"]*"\] \[line "\d*"\] \[id "(\d{1,9})"\]/.exec(log);
  // the address may have quotes and brackets of the client: it only has to say its path, and never makes the line be left out
  const uri = /\[ver "[^"]*"\](?: \[(?:maturity|accuracy|tag) "[^"]*"\])* \[hostname "[^"]*"\] \[uri "([^"?\s]*)/.exec(log);
  const tail = log.lastIndexOf(', host: "');
  const host = tail < 0 ? undefined : /^, host: "([^"]*)"/.exec(log.slice(tail));
  const id = /, request_id: "([0-9a-f]{16,64})"\s*$/.exec(log)?.[1] ?? [...log.matchAll(/\[unique_id "([^"]+)"\]/g)].pop()?.[1];
  if (!what || !uri || !host || !id) return undefined;
  const data = log.indexOf('[data "');
  return {
    request: id, denied: what[1] !== 'Warning', rule: Number(what[3]), message: what[2].slice(0, 200), target: data < 0 ? '' : targetOf(log.slice(data, uri.index)),
    host: host[1].toLowerCase().replace(/:\d+$/, ''), path: uri[1],
  };
}

/** The route APISIX gives a request to: the whole path first, then the longest one, then the priority. */
function routeFinder(files: GatewayFiles) {
  const all = Object.entries(files).flatMap(([part, f]) => (Array.isArray(f.routes) ? f.routes : []).filter(r => !!r && typeof r === 'object').map(r => ({ part, route: String(r.id), ...matchOf(r) }))).filter(r => r.on);
  return (host: string, path: string) =>
    all
      .filter(r => !r.hosts.length || r.hosts.some(h => hostMeets(h, host)))
      .flatMap(r => r.paths.filter(p => covers(p, path)).map(p => ({ r, whole: !p.endsWith('*'), long: p.length })))
      .sort((a, b) => Number(b.whole) - Number(a.whole) || b.long - a.long || b.r.priority - a.r.priority)[0]?.r;
}

/** Counts requests, not lines: one that several rules saw is one in the totals, and one in each rule. */
export function countLines(lines: Line[], files: GatewayFiles): Pick<Extract<Detections, { known: true }>, 'rows' | 'totals'> {
  const reached = new Set(lines.filter(l => VERDICT.has(l.rule)).map(l => l.request));
  const denied = new Set(lines.filter(l => l.denied).map(l => l.request));
  const find = routeFinder(files);
  const rows = new Map<string, Omit<Detection, 'count' | 'blocked'> & { requests: Set<string> }>();
  const totals = new Map<string, { part: string; route: string; requests: Set<string> }>();
  for (const l of lines) {
    if (!reached.has(l.request) && !denied.has(l.request)) continue;
    const at = find(l.host, l.path);
    if (!at) continue;
    const { part, route } = at;
    const whole = JSON.stringify([part, route]);
    totals.set(whole, totals.get(whole) ?? { part, route, requests: new Set() });
    totals.get(whole)!.requests.add(l.request);
    // 980xxx only repeats the others
    if (VERDICT.has(l.rule) || Math.floor(l.rule / 1000) === 980) continue;
    const one = JSON.stringify([part, route, l.rule, l.target]);
    rows.set(one, rows.get(one) ?? { part, route, rule: l.rule, target: l.target, message: l.message, requests: new Set() });
    rows.get(one)!.requests.add(l.request);
  }
  const blocked = (s: Set<string>) => [...s].filter(r => denied.has(r)).length;
  return {
    rows: [...rows.values()].map(({ requests, ...r }) => ({ ...r, count: requests.size, blocked: blocked(requests) })).sort((a, b) => b.count - a.count).slice(0, 200),
    totals: [...totals.values()].map(({ requests, ...r }) => ({ ...r, requests: requests.size, blocked: blocked(requests) })),
  };
}

export async function readDetections(search: AlertSearch, g: DetectionAsk, days: 1 | 7, files: GatewayFiles, now = Date.now()): Promise<Detections> {
  const since = new Date(now - days * DAY_MS).toISOString();
  const ofVms = [{ terms: { 'agent.name': g.vms.map(v => v.name) } }, { range: { timestamp: { gte: since, format: 'strict_date_optional_time' } } }];
  const heard = await search({ size: 0, query: { bool: { filter: ofVms, must_not: OF_THE_MANAGER } }, aggs: { last: { max: { field: 'timestamp' } } } });
  const last = (heard.aggregations.last as { value?: number | null } | undefined)?.value;
  if (typeof last !== 'number') return { known: false, why: 'silent' };
  const ask = async (sizes: number[]): Promise<{ hits: Array<Record<string, unknown>>; full: boolean }> => {
    const [size, ...less] = sizes;
    try {
      const { hits } = await search({ size, sort: [{ timestamp: 'desc' }], _source: ['full_log'], query: { bool: { filter: [...ofVms, { terms: { 'rule.id': RULES } }] } } });
      return { hits, full: hits.length >= size };
    } catch (e) {
      if (!less.length || !(e as { tooLarge?: boolean }).tooLarge) throw e;
      return ask(less);
    }
  };
  const { hits, full } = await ask(SIZES);
  const lines = hits.flatMap(h => lineOf(h.full_log) ?? []);
  return { known: true, since, ...countLines(lines, files), ...(full || now - last > HEARD_MS ? { atLeast: true as const } : {}) };
}

/** The reader of the router: the answer of Wazuh is shared for a minute. searchOf: undefined when the zone has no Wazuh. */
export function detectionReader(searchOf: (zone: string) => AlertSearch | undefined): DetectionReader {
  const kept = new Map<string, { at: number; answer: Promise<Detections> }>();
  return async (g, days, files) => {
    const search = searchOf(g.zone);
    if (!search) return { known: false, why: 'not-configured' };
    if (!g.vms.length) return { known: false, why: 'silent' };
    const key = `${g.id} ${days}`;
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) return hit.answer;
    const answer = readDetections(search, g, days, files);
    kept.set(key, { at: Date.now(), answer });
    answer.catch(() => kept.delete(key));
    return answer;
  };
}
