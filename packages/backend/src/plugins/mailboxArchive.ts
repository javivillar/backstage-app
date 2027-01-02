/**
 * The archive of an SFTP mailbox, that the backup server of each programme keeps. Its host brings it in two ways:
 * - how the archive is (`archive` of the backup server in topology.json), which everybody who opens the console may see, but
 *   for the text of its alerts (withoutTexts). A host of now brings only their codes there;
 * - its last files, with names and people, and the whole text of its alerts and of its stop, in a Secret of the namespace of Backstage for each programme,
 *   mailbox-records-<zone>-<programme>, key records.json: only for platform administrators.
 * Both are data of another machine: only the fields known here stay, and one of another type is left out, not known.
 */
import { fields, flag, number, oneOf, orNull, type Rule } from './mailboxView';

/** What `refresquito-backup mailbox status --json` says of a mailbox, its ceilings, and when the server said it. null: there is none. */
export type ServerArchive = {
  at?: string; last_contact?: string | null; last_record?: string | null; waiting?: number | null; series?: number | null; seq?: number | null;
  /** null: it goes on */
  stopped?: { reason?: string; detail?: string; since?: string } | null;
  bytes?: number | null; limit_gb?: number | null; keep_days?: number | null; keep_wanted?: number | null; full_on?: string | null;
  collected?: boolean; verified?: string | null; alerts?: string[]; max_limit_gb?: number | null; max_keep_days?: number | null;
};
export type RecordState = 'delivered' | 'taken' | 'deleted' | 'infected' | 'refused';
export type ArchiveRecord = {
  series: number; seq: number; at?: string; channel?: string; name?: string; user?: string; size?: number; state?: RecordState;
  sha256?: string | null; copy_sha256?: string | null; /** 50 at most */ events?: Array<{ at?: string; what: string; user?: string }>; /** some of its events were left out */ cut?: true;
};
/**
 * why: none, the host has written nothing yet · forbidden, this Backstage may not read that Secret · damaged, it cannot be used ·
 * unreachable, Kubernetes did not answer. at: up to when the list goes. cut: something was left out, because it is too much or
 * cannot be used.
 */
export type Records = { known: false; why: 'none' | 'forbidden' | 'damaged' | 'unreachable' } | { known: true; at: string; records: ArchiveRecord[]; cut?: true; /** what the backup server wrote of its alerts and its stop, whole */ alerts?: string[]; stopped?: ServerArchive['stopped'] };
export type SecretReader = (name: string) => Promise<{ data?: Record<string, string> }>;

const MAX_RECORDS = 200;
const MAX_EVENTS = 50;
const MAX_ALERTS = 50;

const upTo = (most: number): Rule => v => (typeof v === 'string' && v.length > 0 && v.length <= most ? v : undefined);
/** A long text of a person is better cut than lost: an alert that is not shown is as none. */
const cutAt = (most: number): Rule => v => {
  if (typeof v !== 'string' || !v) return undefined;
  return v.length > most ? `${v.slice(0, most - 1)}…` : v;
};
const like = (shape: RegExp): Rule => v => (typeof v === 'string' && shape.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const moment = like(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/);
const day = like(/^\d{4}-\d\d-\d\d$/);
const digest: Rule = v => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : undefined);
/** The first ones that can be used. */
const listOf = (rule: Rule, most: number): Rule => v => (Array.isArray(v) ? v.map(rule).filter(x => x !== undefined).slice(0, most) : undefined);

const stopped = orNull(fields({ reason: cutAt(100), detail: cutAt(500), since: moment }));
const alerts = listOf(cutAt(800), MAX_ALERTS);

const archive = fields({
  at: moment, last_contact: orNull(moment), last_record: orNull(moment), waiting: orNull(number), series: orNull(number), seq: orNull(number),
  stopped,
  bytes: orNull(number), limit_gb: orNull(number), keep_days: orNull(number), keep_wanted: orNull(number), full_on: orNull(day),
  collected: flag, verified: orNull(moment), alerts, max_limit_gb: orNull(number), max_keep_days: orNull(number),
});
/** The archive as a backup server reports it; undefined when it says nothing of it. */
export function serverArchive(raw: unknown): ServerArchive | undefined {
  const seen = archive(raw) as ServerArchive | undefined;
  return seen && Object.keys(seen).length ? seen : undefined;
}

/**
 * For who only reads: that there is an alert and which one, and why it stopped. Their text is of the backup server, for who
 * looks after it: it may have addresses and paths.
 */
export function withoutTexts(a: ServerArchive): ServerArchive {
  const reason = /^[a-z][a-z-]{0,39}$/.exec(a.stopped?.reason ?? '')?.[0];
  return {
    ...a,
    ...(a.stopped ? { stopped: reason ? { reason } : {} } : {}),
    ...(a.alerts ? { alerts: a.alerts.map(t => /^ALERT archive-[a-z][a-z-]{0,39}(?= |$)/.exec(t)?.[0] ?? 'ALERT') } : {}),
  };
}

const recordFields = fields({
  series: number, seq: number, at: moment, channel: upTo(64), name: upTo(255), user: upTo(100), size: number,
  state: oneOf('delivered', 'taken', 'deleted', 'infected', 'refused'), sha256: orNull(digest), copy_sha256: orNull(digest),
  events: listOf(fields({ at: moment, what: cutAt(200), user: upTo(100) }, 'what'), MAX_EVENTS),
});
const record: Rule = v => {
  const seen = recordFields(v) as ArchiveRecord | undefined;
  const sent = (v as { events?: unknown } | null)?.events;
  return seen?.events && seen.events.length < (sent as unknown[]).length ? { ...seen, cut: true } : seen;
};

/** The list of a Secret, the newest record first; undefined when it cannot be used. */
export function recordsOf(data: Record<string, string> | undefined): Extract<Records, { known: true }> | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(data!['records.json'], 'base64')));
  } catch {
    return undefined; // its reason would have a piece of the list
  }
  const { at, records: list, ...said } = (fields({ at: moment, records: v => (Array.isArray(v) ? v : undefined), alerts, stopped })(raw) ?? {}) as
    { at?: string; records?: unknown[]; alerts?: string[]; stopped?: ServerArchive['stopped'] };
  if (!at || !list) return undefined;
  // without its number a record is none: nobody could look for it
  const good = list.map(r => record(r) as ArchiveRecord | undefined).filter((r): r is ArchiveRecord => r?.series !== undefined && r.seq !== undefined);
  good.sort((a, b) => b.series - a.series || b.seq - a.seq);
  return { known: true, at, records: good.slice(0, MAX_RECORDS), ...(good.length < list.length || good.length > MAX_RECORDS ? { cut: true } : {}), ...said };
}

/** zone and programme are already known to be of a mailbox: a zone has no "-", so no two of them give the same name. */
export async function mailboxRecords(read: SecretReader | undefined, zone: string, programme: string): Promise<Records> {
  if (!read) return { known: false, why: 'unreachable' };
  try {
    const secret = await read(`mailbox-records-${zone}-${programme}`);
    return recordsOf(secret.data) ?? { known: false, why: 'damaged' };
  } catch (e) {
    // the error may have the answer of Kubernetes: only its code is looked at
    const { code } = e as { code?: unknown };
    if (code === 404) return { known: false, why: 'none' };
    return { known: false, why: code === 403 ? 'forbidden' : 'unreachable' };
  }
}
