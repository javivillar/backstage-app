/**
 * What happened in an SFTP mailbox, as the Wazuh of its zone saw it: the alerts of the rules 100700 to 100719 of wazuh-oneke
 * (files/vm_images_rules.xml) that came from the VM of that mailbox. The figures are counted by the indexer, over all the
 * alerts, and the events are only the newest ones.
 *
 * What nobody counted is not a 0. A VM that sent nothing at all in that time (its agent is off, or lost its manager) looks the
 * same as a quiet one, so then no figure is given. `delivered` is never given: the mailbox says it (SEALED and ACCEPTED, in
 * its journal), but no rule of Wazuh takes those lines yet; the clean ones say scanned, which is before.
 */
import type { WazuhSearch } from './wazuhReader';

/**
 * clean: scanned, nothing found · infected · notScanned: refused, because it could not be scanned · vanished: the upload went
 * away before its scan · refused: a sign-in · blocked: an address · login · error: of SFTPGo · warning: of the boot of the VM
 */
export type ActivityKind = 'clean' | 'infected' | 'notScanned' | 'vanished' | 'refused' | 'blocked' | 'login' | 'error' | 'warning';
export type ActivityEvent = { at: string; kind: ActivityKind; /** none: it is of the whole mailbox */ programme?: string; /** without the programme, when that is known */ user?: string; ip?: string; channel?: string; file?: string; detail?: string };
export type Activity =
  | { known: false; why: 'not-configured' | 'unreachable' }
  | {
    known: true; since: string;
    /** the last alert of that VM in 7 days, of any rule; null: none, so Wazuh does not hear it */
    heard: string | null;
    /** a figure that is missing is not known */
    delivered?: number; refused?: number; infected?: number;
    /** addresses, not times; always of the whole mailbox */
    blocked?: number;
    events: ActivityEvent[];
  };
export type ActivityAsk = { /** the name of its VM, that is the one of its agent */ vm: string; /** all the ones of the mailbox */ programmes: string[]; /** only this one, with what is of the whole mailbox */ programme?: string; days: 1 | 7 };

const MAX_EVENTS = 200;
const DAY_MS = 86_400_000;
const HEARD_DAYS = 7;

/** The rules that alert. A burst (100708, 100709, 100715) takes the place of the alert of its last line, so it counts as one. */
const KINDS = new Map<string, ActivityKind>([
  ['100702', 'clean'],
  ['100703', 'infected'], ['100705', 'infected'], ['100708', 'infected'],
  ['100704', 'notScanned'], ['100706', 'notScanned'], ['100709', 'notScanned'],
  ['100707', 'vanished'],
  ['100712', 'refused'], ['100715', 'refused'],
  ['100713', 'blocked'],
  ['100716', 'login'],
  ['100717', 'error'],
  ['100719', 'warning'],
]);
const rulesOf = (kind: ActivityKind) => ({ terms: { 'rule.id': [...KINDS].filter(([, k]) => k === kind).map(([id]) => id) } });

/** Everything that says who: the scan has the login in dstuser, SFTPGo in username. */
const LOGINS = ['data.dstuser', 'data.username'];
const FIELDS = ['timestamp', 'agent.name', 'rule.id', 'full_log', 'data.srcip', ...LOGINS, 'data.error', 'data.message', 'data.method',
  'data.sftpscan.path', 'data.sftpscan.detail', 'data.sftpscan.quarantine'];

export function activityQuery({ vm, programme, days }: ActivityAsk, now: number): Record<string, unknown> {
  const from = (d: number) => ({ range: { timestamp: { gte: new Date(now - d * DAY_MS).toISOString(), format: 'strict_date_optional_time' } } });
  const asked = { bool: {
    filter: [
      from(days),
      { terms: { 'rule.id': [...KINDS.keys()] } },
      // the dot too: "sirtap" is not "sirtap2". What has no login is of everybody
      ...(programme ? [{ bool: { should: [...LOGINS.map(f => ({ prefix: { [f]: `${programme}.` } })), { bool: { must_not: LOGINS.map(field => ({ exists: { field } })) } }], minimum_should_match: 1 } }] : []),
    ],
    // a connection that never tried to sign in (a probe of the port) was not refused
    must_not: [{ term: { 'data.login_type': 'no_auth_tried' } }],
  } };
  return {
    size: MAX_EVENTS,
    sort: [{ timestamp: 'desc' }],
    _source: FIELDS,
    // the whole name of the VM: it has the zone and the segregation, so it is of no other mailbox
    query: { bool: { filter: [{ term: { 'agent.name': vm } }, from(HEARD_DAYS)] } },
    post_filter: asked,
    aggs: {
      heard: { max: { field: 'timestamp' } },
      asked: { filter: asked, aggs: {
        refused: { filter: rulesOf('refused') },
        infected: { filter: rulesOf('infected') },
        blocked: { filter: rulesOf('blocked'), aggs: { addresses: { cardinality: { field: 'data.srcip' } } } },
      } },
    },
  };
}

const at = (v: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((o, k) => (typeof o === 'object' && o !== null && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, unknown>)[k] : undefined), v);
const text = (v: unknown, most = 300) => (typeof v === 'string' && v ? v.slice(0, most) : undefined);
const timeOf = (v: unknown) => {
  const ms = typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : NaN;
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
};
/** The mailbox writes a name with a space or a strange character as JSON, in quotes. */
const unquoted = (v: unknown) => {
  if (typeof v !== 'string' || !v.startsWith('"')) return v;
  try {
    return JSON.parse(v) as unknown;
  } catch {
    return v;
  }
};

function detailOf(kind: ActivityKind, alert: unknown): string | undefined {
  if (kind === 'infected' || kind === 'notScanned') {
    const quarantine = at(alert, 'data', 'sftpscan', 'quarantine');
    // a path when it was kept, and a word when it was not
    const lost = typeof quarantine === 'string' && !quarantine.startsWith('/') ? `quarantine: ${quarantine}` : undefined;
    return text([text(at(alert, 'data', 'sftpscan', 'detail')), lost].filter(Boolean).join('; '), 400);
  }
  if (kind === 'refused') return text(at(alert, 'data', 'error'));
  if (kind === 'login') return text(at(alert, 'data', 'method'));
  if (kind === 'error') return text(at(alert, 'data', 'message'));
  // "<date> <vm> refresquito-sftpgo[<pid>]: WARNING <text>": no decoder takes it apart
  if (kind === 'warning') return text(text(at(alert, 'full_log'), 2000)?.replace(/^.*?\]: WARNING /, ''));
  return undefined;
}

/** An alert as an event; undefined: it is not one of this mailbox, or it does not say when. */
export function eventOf(alert: unknown, { vm, programmes }: Pick<ActivityAsk, 'vm' | 'programmes'>): ActivityEvent | undefined {
  const kind = KINDS.get(String(at(alert, 'rule', 'id')));
  const when = timeOf(at(alert, 'timestamp'));
  if (!kind || !when || at(alert, 'agent', 'name') !== vm) return undefined;
  const login = text(unquoted(at(alert, 'data', 'dstuser') ?? at(alert, 'data', 'username')), 100);
  const dot = login?.indexOf('.') ?? -1;
  // only one that is there: "john.smith", tried by somebody, is not the programme "john"
  const programme = login && programmes.includes(login.slice(0, Math.max(dot, 0))) ? login.slice(0, dot) : undefined;
  const path = text(unquoted(at(alert, 'data', 'sftpscan', 'path')), 1000);
  const [, channel, name] = /^\/(?:send|receive)\/([^/]+)\/([^/]+)$/.exec(path ?? '') ?? [];
  const found = {
    at: when, kind, programme,
    user: login && programme ? login.slice(dot + 1) || undefined : login,
    ip: text(at(alert, 'data', 'srcip'), 64),
    channel, file: name ?? path,
    detail: detailOf(kind, alert),
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as ActivityEvent;
}

const count = (v: unknown) => {
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Error('its answer does not have the figures');
  return v as number;
};

export async function mailboxActivity(search: WazuhSearch, ask: ActivityAsk, now = Date.now()): Promise<Activity> {
  const { hits, aggregations } = await search(activityQuery(ask, now));
  const since = new Date(now - ask.days * DAY_MS).toISOString();
  const last = at(aggregations, 'heard', 'value');
  const heard = typeof last === 'number' ? timeOf(last) ?? null : null;
  const events = hits.map(h => eventOf(h, ask)).filter((e): e is ActivityEvent => !!e).slice(0, MAX_EVENTS);
  if (!heard || heard < since) return { known: true, since, heard, events };
  const figure = (name: string, ...path: string[]) => count(at(aggregations, 'asked', name, ...path));
  const [bans, addresses] = [figure('blocked', 'doc_count'), figure('blocked', 'addresses', 'value')];
  return {
    known: true, since, heard, refused: figure('refused', 'doc_count'), infected: figure('infected', 'doc_count'),
    // blocked, but no alert says which address: how many is not known
    ...(bans && !addresses ? {} : { blocked: addresses }),
    events,
  };
}

/** For who only reads: the figures, and of each event when, what and of which programme. No name, file, address or text. */
export const withoutNames = (a: Activity): Activity =>
  a.known ? { ...a, events: a.events.map(e => ({ at: e.at, kind: e.kind, ...(e.programme ? { programme: e.programme } : {}) })) } : a;
