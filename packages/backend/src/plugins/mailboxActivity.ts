/**
 * What happened in an SFTP mailbox, as the Wazuh of its zone saw it: the alerts of the rules 100700 to 100719 and 100782 to 100792 of wazuh-oneke
 * (files/vm_images_rules.xml) that came from the VM of that mailbox. The figures are counted by the indexer, over all the
 * alerts, and the events are only the newest ones.
 *
 * What nobody counted is not a 0. A VM that Wazuh does not hear now (its agent is off, or lost its manager) looks the same as a
 * quiet one: then what was counted is the least that there was, and a 0 is not given. `delivered` counts the files that reached their
 * channel, which is after the scan. Its rules came with wazuh-oneke 0.32.0: with clean files and none delivered it is not given,
 * because that Wazuh may not know how to count them.
 */
import { COLLECTOR } from '@internal/backstage-plugin-mailbox-common';
import { WazuhError, type WazuhSearch } from './wazuhReader';

/**
 * clean: scanned, nothing found · infected · notScanned: refused, because it could not be scanned · vanished: the upload went
 * away before its scan · delivered: it is in its channel, with its copy for the archive · notDelivered: the mailbox did not take a
 * file, or an order, and says why · waiting: a large file, for more than a day · refused: a sign-in · blocked: an address · login · error: of SFTPGo · warning: of the boot of the VM, or what the
 * mailbox needs a person for
 */
export type ActivityKind = 'clean' | 'infected' | 'notScanned' | 'vanished' | 'delivered' | 'notDelivered' | 'waiting' | 'refused' | 'blocked' | 'login' | 'error' | 'warning';
export type ActivityEvent = { at: string; kind: ActivityKind; /** none: it is of the whole mailbox */ programme?: string; /** without the programme, when that is known */ user?: string; ip?: string; channel?: string; file?: string; /** the name goes on: only its start is known */ fileCut?: true; detail?: string };
export type Activity =
  | { known: false; why: 'not-configured' | 'unreachable' }
  | {
    known: true; since: string;
    /** the last alert that came from that VM in 7 days, of any rule; null: none, so Wazuh does not hear it */
    heard: string | null;
    /** Wazuh does not hear that VM now: there may be more than the figures say */
    atLeast?: true;
    /** a figure that is missing is not known. refused: tries, one for each key that a client offers; it is not people */
    delivered?: number; refused?: number; infected?: number;
    /** addresses, not times; always of the whole mailbox */
    blocked?: number;
    /** the newest ones, 200 at most; cut: there are more */
    events?: ActivityEvent[];
    cut?: true;
    /** there is no "events": they do not fit in an answer of Wazuh, or it did not give them */
    eventsMissing?: 'too-large' | 'unreachable';
  };
export type ActivityAsk = { /** the name of its VM, that is the one of its agent */ vm: string; /** all the ones of the mailbox */ programmes: string[]; /** only this one, with what is of the whole mailbox */ programme?: string; days: 1 | 7 };

const MAX_EVENTS = 200;
const DAY_MS = 86_400_000;
const HEARD_DAYS = 7;
/** An agent that was heard later than this is there. */
const HEARD_MS = 2 * 3_600_000;
/** The answer of Wazuh is shared for this time. */
const KEEP_MS = 60_000;
/** The boot of a VM writes some lines at most. */
const MAX_WARNINGS = 50;

const WARNING = '100719';
/** The rules that alert. A burst (100708, 100709, 100715) takes the place of the alert of its last line, so it counts as one. */
const KINDS = new Map<string, ActivityKind>([
  ['100702', 'clean'],
  ['100703', 'infected'], ['100705', 'infected'], ['100708', 'infected'],
  ['100704', 'notScanned'], ['100706', 'notScanned'], ['100709', 'notScanned'],
  ['100707', 'vanished'],
  ['100782', 'delivered'], ['100783', 'delivered'],
  ['100784', 'notDelivered'], ['100785', 'notDelivered'], ['100786', 'notDelivered'],
  ['100787', 'waiting'],
  ['100712', 'refused'], ['100715', 'refused'],
  ['100713', 'blocked'],
  ['100716', 'login'],
  ['100717', 'error'],
  [WARNING, 'warning'], ['100791', 'warning'], ['100792', 'warning'],
]);
const rulesOf = (kind: ActivityKind) => ({ terms: { 'rule.id': [...KINDS].filter(([, k]) => k === kind).map(([id]) => id) } });

/** Everything that says who: the scan has the login in dstuser, SFTPGo in username. */
const LOGINS = ['data.dstuser', 'data.username'];
/** The line of a large file that waits has no login, only its programme. */
const OWNER = 'data.mailbox.programme';
const ALWAYS = ['timestamp', 'agent.name', 'rule.id'];
const FIELDS = [...ALWAYS, 'data.srcip', ...LOGINS, OWNER, 'data.mailbox.state', 'data.mailbox.result', 'data.mailbox.detail', 'data.error', 'data.message', 'data.method', 'data.sftpscan.result', 'data.sftpscan.path', 'data.sftpscan.detail', 'data.sftpscan.quarantine'];
/** What the manager itself says of an agent, under its name: that it is gone, or what is known of its packages. */
const OF_THE_MANAGER = [{ terms: { 'rule.id': ['504', '505', '506'] } }, { terms: { location: ['wazuh-monitord', 'wazuh-remoted', 'vulnerability-detector'] } }];

/**
 * The three searches. The figures have no alert in them, so nothing that a client writes makes them too large; the whole line is
 * long, and it is asked only for the warnings of the boot, that nobody from outside writes.
 */
export function activityQueries({ vm, programmes, programme, days }: ActivityAsk, now: number): Record<'figures' | 'events' | 'warnings', Record<string, unknown>> {
  const from = (d: number) => ({ range: { timestamp: { gte: new Date(now - d * DAY_MS).toISOString(), format: 'strict_date_optional_time' } } });
  // the whole name of the VM: it has the zone and the segregation, so it is of no other mailbox
  const ofVm = { term: { 'agent.name': vm } };
  const asked = (ids: string[]) => ({ bool: {
    filter: [
      ofVm,
      from(days),
      { terms: { 'rule.id': ids } },
      // the dot too: "sirtap" is not "sirtap2". What has no login is of everybody
      ...(programme ? [{ bool: { should: [...LOGINS.map(f => ({ prefix: { [f]: `${programme}.` } })), { term: { [OWNER]: programme } }, { bool: { must_not: [...LOGINS, OWNER].map(field => ({ exists: { field } })) } }], minimum_should_match: 1 } }] : []),
    ],
    must_not: [
      // a connection that never tried to sign in (a probe of the port) was not refused; SFTPGo has written it in two ways
      { terms: { 'data.login_type': ['no_auth_tried', 'no_auth_tryed'] } },
      // the backup server signs in every minute: it would leave no place for anything else
      { bool: { filter: [{ term: { 'rule.id': '100716' } }, { terms: { 'data.username': programmes.map(p => `${p}.${COLLECTOR}`) } }] } },
    ],
  } });
  const alerts = (ids: string[], size: number, fields: string[]) => ({
    size, sort: [{ timestamp: 'desc' }], _source: fields, query: asked(ids), aggs: { matched: { filter: { match_all: {} } } },
  });
  return {
    figures: {
      size: 0,
      query: { bool: { filter: [ofVm, from(HEARD_DAYS)] } },
      aggs: {
        heard: { filter: { bool: { must_not: OF_THE_MANAGER } }, aggs: { last: { max: { field: 'timestamp' } } } },
        asked: { filter: asked([...KINDS.keys()]), aggs: {
          refused: { filter: rulesOf('refused') },
          infected: { filter: rulesOf('infected') },
          delivered: { filter: rulesOf('delivered') },
          clean: { filter: rulesOf('clean') },
          blocked: { filter: rulesOf('blocked'), aggs: { addresses: { cardinality: { field: 'data.srcip' } } } },
        } },
      },
    },
    events: alerts([...KINDS.keys()].filter(id => id !== WARNING), MAX_EVENTS, FIELDS),
    warnings: alerts([WARNING], MAX_WARNINGS, [...ALWAYS, 'full_log']),
  };
}

const at = (v: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((o, k) => (typeof o === 'object' && o !== null && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, unknown>)[k] : undefined), v);
const text = (v: unknown, most = 300) => (typeof v === 'string' && v ? v.slice(0, most) : undefined);
const timeOf = (v: unknown) => {
  const ms = typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : NaN;
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
};
/**
 * The path of a file: the mailbox writes one with a space or a strange character as JSON, in quotes. The decoder of wazuh-oneke
 * ends it at the first " size=", that may be in the name: then the quotes do not close, and only the start is known.
 */
function pathOf(v: unknown): { path?: string; cut?: true } {
  if (typeof v !== 'string' || !v.startsWith('"')) return { path: text(v, 1000) };
  for (const [json, cut] of [[v, undefined], [`${v}"`, true]] as const) {
    try {
      return { path: text(JSON.parse(json), 1000), ...(cut ? { cut } : {}) };
    } catch {
      // the next one
    }
  }
  return { path: text(v.slice(1), 1000), cut: true };
}

function detailOf(kind: ActivityKind, alert: unknown): string | undefined {
  if (kind === 'infected' || kind === 'notScanned') {
    // the decoder takes the reason from the first " detail=", that may be in the name of the file too: who sends it would write it
    const raw = at(alert, 'data', 'sftpscan', 'path');
    if (pathOf(raw).cut || (typeof raw === 'string' && raw.includes(' detail='))) return undefined;
    const quarantine = at(alert, 'data', 'sftpscan', 'quarantine');
    // a path when it was kept, and a word when it was not
    const lost = typeof quarantine === 'string' && !quarantine.startsWith('/') ? `quarantine: ${quarantine}` : undefined;
    return text([text(at(alert, 'data', 'sftpscan', 'detail')), lost].filter(Boolean).join('; '), 400);
  }
  if (kind === 'notDelivered' || kind === 'waiting') {
    // its decoder ends the name at its quotes, so the reason is the one of the mailbox. A large file may have only the word
    const word = /^REFUSED-([a-z-]{1,40})$/.exec(text(at(alert, 'data', 'sftpscan', 'result')) ?? '')?.[1];
    return text([word, text(at(alert, 'data', 'sftpscan', 'detail'))].filter(Boolean).join(': '), 400);
  }
  if (kind === 'refused') return text(at(alert, 'data', 'error'));
  if (kind === 'login') return text(at(alert, 'data', 'method'));
  if (kind === 'error') return text(at(alert, 'data', 'message'));
  const state = text(at(alert, 'data', 'mailbox', 'state'));
  if (kind === 'warning' && state) return text([state, text(at(alert, 'data', 'mailbox', 'result')) ?? text(at(alert, 'data', 'mailbox', 'detail'))].filter(Boolean).join(': '), 400);
  // "<date> <vm> refresquito-sftpgo[<pid>]: WARNING <text>": no decoder takes it apart
  if (kind === 'warning') return text(text(at(alert, 'full_log'), 2000)?.replace(/^.*?\]: WARNING /, ''));
  return undefined;
}

/** An alert as an event; undefined: it is not one of this mailbox, or it does not say when. */
export function eventOf(alert: unknown, { vm, programmes }: Pick<ActivityAsk, 'vm' | 'programmes'>): ActivityEvent | undefined {
  const kind = KINDS.get(String(at(alert, 'rule', 'id')));
  const when = timeOf(at(alert, 'timestamp'));
  if (!kind || !when || at(alert, 'agent', 'name') !== vm) return undefined;
  const login = text(at(alert, 'data', 'dstuser') ?? at(alert, 'data', 'username'), 100);
  const dot = login?.indexOf('.') ?? -1;
  // only one that is there: "john.smith", tried by somebody, is not the programme "john"
  const owner = at(alert, 'data', 'mailbox', 'programme');
  const programme = login && programmes.includes(login.slice(0, Math.max(dot, 0))) ? login.slice(0, dot) : programmes.find(p => !login && p === owner);
  const { path, cut } = pathOf(at(alert, 'data', 'sftpscan', 'path'));
  const [, channel, name] = /^\/(?:send|receive)\/([^/]+)\/([^/]+)$/.exec(path ?? '') ?? [];
  const found = {
    at: when, kind, programme,
    user: login && programme ? login.slice(dot + 1) || undefined : login,
    ip: text(at(alert, 'data', 'srcip'), 64),
    channel, file: name ?? path, fileCut: cut,
    detail: detailOf(kind, alert),
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as ActivityEvent;
}

const count = (v: unknown) => {
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Error('its answer does not have the figures');
  return v as number;
};

type Figures = { heard: string | null; atLeast?: true; delivered?: number; refused?: number; infected?: number; blocked?: number };
function figuresOf(aggregations: Record<string, unknown>, now: number): Figures {
  const last = at(aggregations, 'heard', 'last', 'value');
  const heard = typeof last === 'number' ? timeOf(last) ?? null : null;
  const listening = typeof last === 'number' && now - last <= HEARD_MS;
  const figure = (name: string, ...path: string[]) => count(at(aggregations, 'asked', name, ...path));
  const [refused, infected, bans, addresses] = [figure('refused', 'doc_count'), figure('infected', 'doc_count'), figure('blocked', 'doc_count'), figure('blocked', 'addresses', 'value')];
  const [done, clean] = [figure('delivered', 'doc_count'), figure('clean', 'doc_count')];
  const delivered = done || !clean ? done : undefined;
  // blocked, but no alert says which address: how many is not known
  const counted = Object.entries({ delivered, refused, infected, blocked: bans && !addresses ? undefined : addresses }).filter(([, n]) => n !== undefined && (listening || n > 0));
  return { heard, ...(!listening && counted.length ? { atLeast: true } : {}), ...Object.fromEntries(counted) };
}

type Listed = Pick<Extract<Activity, { known: true }>, 'events' | 'cut' | 'eventsMissing'>;
async function eventsOf(answers: Array<ReturnType<WazuhSearch>>, ask: ActivityAsk): Promise<Listed> {
  try {
    const all = await Promise.all(answers);
    const events = all.flatMap(a => a.hits).map(h => eventOf(h, ask)).filter((e): e is ActivityEvent => !!e)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MAX_EVENTS);
    const matched = all.reduce((sum, a) => sum + count(at(a.aggregations, 'matched', 'doc_count')), 0);
    return { events, ...(matched > events.length ? { cut: true } : {}) };
  } catch (e) {
    return { eventsMissing: e instanceof WazuhError && e.tooLarge ? 'too-large' : 'unreachable' };
  }
}

/** It throws when there are no figures; without the events it still gives them. */
export async function mailboxActivity(search: WazuhSearch, ask: ActivityAsk, now = Date.now()): Promise<Activity> {
  const { figures, events, warnings } = activityQueries(ask, now);
  const [{ aggregations }, listed] = await Promise.all([search(figures), eventsOf([search(events), search(warnings)], ask)]);
  return { known: true, since: new Date(now - ask.days * DAY_MS).toISOString(), ...figuresOf(aggregations, now), ...listed };
}

/**
 * The same answer for all who ask in a minute, whole: with the names. What a reader must not see is cut by who gives it, after
 * this. What did not come is asked again by the next one: a failure is not kept, nor an answer whose events were unreachable.
 * One whose events are too large is kept: they would be so again.
 */
export function sharedActivity() {
  const kept = new Map<string, { at: number; value: Promise<Activity> }>();
  return (search: WazuhSearch, ask: ActivityAsk): Promise<Activity> => {
    const now = Date.now();
    for (const [k, { at: then }] of kept) if (now - then >= KEEP_MS) kept.delete(k);
    const key = JSON.stringify([ask.vm, ask.programme ?? null, ask.days]);
    const hit = kept.get(key);
    if (hit) return hit.value;
    const mine = { at: now, value: mailboxActivity(search, ask, now) };
    kept.set(key, mine);
    const drop = () => {
      if (kept.get(key) === mine) kept.delete(key);
    };
    mine.value.then(a => {
      if (a.known && a.eventsMissing === 'unreachable') drop();
    }, drop);
    return mine.value;
  };
}

/** For who only reads: the figures, and of each event when, what and of which programme. No name, file, address or text. */
export const withoutNames = (a: Activity): Activity =>
  a.known && a.events ? { ...a, events: a.events.map(e => ({ at: e.at, kind: e.kind, ...(e.programme ? { programme: e.programme } : {}) })) } : a;
