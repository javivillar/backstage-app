import { STALE_MIN } from './clusterServersAdmin';

/**
 * What proves how an SFTP mailbox was used: its activity, that Wazuh saw, and its archive, that the backup server of each
 * programme keeps. The answers are of the backend (mailboxActivity.ts, mailboxArchive.ts). A field that is missing is not
 * known, and null is "none" or "never".
 */
export const KINDS = ['delivered', 'notDelivered', 'waiting', 'clean', 'infected', 'notScanned', 'vanished', 'refused', 'blocked', 'login', 'error', 'warning'] as const;
export type ActivityKind = (typeof KINDS)[number];
/** Who only reads gets at, kind and programme. Without a programme it is of the whole mailbox. */
export type ActivityEvent = { at: string; kind: ActivityKind; programme?: string; user?: string; ip?: string; channel?: string; file?: string; /** file is only the start of the name */ fileCut?: boolean; detail?: string };
export type Figure = 'delivered' | 'refused' | 'infected' | 'blocked';
/**
 * A figure is 0 only when Wazuh heard the mailbox in the last 2 hours. atLeast: it did not, so there may be more than what the
 * figures say. events: missing when only the figures could be read. cut: there are more events than these.
 */
export type SeenActivity = { known: true; since: string; /** the last alert of its VM in 7 days; null: none */ heard: string | null; atLeast?: boolean; events?: ActivityEvent[]; eventsMissing?: 'too-large' | 'unreachable'; cut?: boolean } & Partial<Record<Figure, number>>;
export type Activity = { known: false; why: 'not-configured' | 'unreachable' } | SeenActivity;

/** What `refresquito-backup mailbox status` says of the archive of a programme. */
export type ServerArchive = {
  at?: string; last_contact?: string | null; last_record?: string | null; waiting?: number | null; series?: number | null; seq?: number | null;
  /** null: it goes on; {}: it stopped, and nobody knows why */
  stopped?: { reason?: string; detail?: string; since?: string } | null;
  bytes?: number | null; /** GB of 2^30 bytes */ limit_gb?: number | null; keep_days?: number | null; /** a shorter time that waits for a person */ keep_wanted?: number | null;
  /** null: no day is known (see roomOf) */ full_on?: string | null;
  collected?: boolean; /** when all of it was last checked, also when something was wrong */ verified?: string | null; /** who only reads gets "ALERT archive-<kind>", or "ALERT", and no more */ alerts?: string[]; max_limit_gb?: number | null; max_keep_days?: number | null;
};
export const RECORD_STATES = ['delivered', 'taken', 'deleted', 'infected', 'refused'] as const;
export type RecordState = (typeof RECORD_STATES)[number];
export type ArchiveRecord = {
  series: number; seq: number; at?: string; channel?: string; name?: string; user?: string; /** bytes */ size?: number; state?: RecordState;
  sha256?: string | null; copy_sha256?: string | null; events?: Array<{ at?: string; what?: string; user?: string }>; /** it had more events */ cut?: boolean;
};
export type Records = { known: false; why: 'none' | 'forbidden' | 'damaged' | 'unreachable' } | { known: true; at: string; records: ArchiveRecord[]; cut?: true; alerts?: string[]; stopped?: ServerArchive['stopped'] };

/** A time of an answer in milliseconds; undefined when it is none. */
export const timeOf = (iso?: string | null): number | undefined => {
  const at = Date.parse(iso ?? '');
  return Number.isNaN(at) ? undefined : at;
};
/** Also when nobody knows of when it is. */
export const isOld = (iso: string | undefined, now: Date) => {
  const at = timeOf(iso);
  return at === undefined || now.getTime() - at > STALE_MIN * 60_000;
};

const HEARD_MS = 2 * 3600_000;
/** Why a figure is not known: nobody counts it, Wazuh never heard the mailbox, or not in the last hours. */
export function whyNot(a: SeenActivity, figure: Figure, now: Date): 'uncounted' | 'never' | 'before' | 'missing' {
  if (a.heard === null) return 'never';
  if (now.getTime() - (timeOf(a.heard) ?? 0) > HEARD_MS) return 'before';
  return figure === 'delivered' ? 'uncounted' : 'missing';
}

const GB = 2 ** 30;
/** The space used, in the GB of the limit. */
export function spaceOf(a: ServerArchive): { used?: number; limit?: number; percent?: number } {
  const used = typeof a.bytes === 'number' ? a.bytes / GB : undefined;
  const limit = typeof a.limit_gb === 'number' ? a.limit_gb : undefined;
  return { used, limit, percent: used !== undefined && limit ? (used / limit) * 100 : undefined };
}

/** The alerts that say that the archive is not what it has to be. "verify-old" only says that it was long ago. */
const BROKEN = ['verify', 'expire', 'missing', 'unlocked', 'overdue', 'strange', 'unreadable', 'gap', 'changed', 'repeated', 'bad-record'];
/** The ones that say nothing of the records. One that is not known here may say anything: a reader gets "ALERT" alone for it. */
const ASIDE = ['clock', 'contact', 'disk', 'full-soon', 'keep-days', 'limit-near', 'raised', 'silent', 'verify-old'];
const wordsOf = (a: ServerArchive) => (a.alerts ?? []).map(x => /^ALERT archive-(\S+)/.exec(x)?.[1]);

export type Chain = { state: 'clean' | 'problems' | 'alerts' | 'checked' | 'never' | 'unknown'; at?: number };
/**
 * What the last check of all of it found. clean: nothing wrong, but for the gaps that a person accepted, that the server does not
 * tell here. alerts: something else is wrong, and it is said beside. checked: what it found is not known.
 */
export function chainOf(a: ServerArchive): Chain {
  const at = timeOf(a.verified);
  const words = wordsOf(a);
  if ([...words, a.stopped?.reason].some(w => w && BROKEN.includes(w))) return { state: 'problems', at };
  if (a.verified === null) return { state: 'never' };
  if (at === undefined) return { state: 'unknown' };
  if (a.stopped || words.some(w => !w || !ASIDE.includes(w))) return { state: 'alerts', at };
  return { state: a.alerts && a.stopped === null ? 'clean' : 'checked', at };
}

/**
 * Whether there is room for what comes. The server says null for its day also when it is full, when it is new and when what ends
 * its time makes the room, so it is "does not fill" only when nothing says another thing. full: at its limit; disk: the disk that it shares is.
 * undefined: nothing can be said.
 */
export function roomOf(a: ServerArchive, now: Date): 'full' | 'disk' | 'by' | 'past' | 'notFull' | undefined {
  if (a.collected === false) return undefined;
  const { used, percent } = spaceOf(a);
  const words = wordsOf(a);
  if ((percent !== undefined && percent >= 100) || a.stopped?.reason === 'limit') return 'full';
  if (a.stopped?.reason === 'disk' || words.includes('disk')) return 'disk';
  if (a.full_on) return a.full_on < now.toISOString().slice(0, 10) ? 'past' : 'by';
  const tight = words.some(w => !w || ['limit', 'limit-near', 'full-soon'].includes(w));
  return a.full_on === null && a.stopped === null && a.alerts && !tight && used && percent !== undefined && percent < 80 ? 'notFull' : undefined;
}

/** A name with what it hides: the characters that are not seen or that turn the text around as their code, only blanks in quotes. */
export function visible(name: string): string {
  const said = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, c => {
    const code = c.codePointAt(0)!.toString(16).toUpperCase();
    return code.length > 4 ? `\\u{${code}}` : `\\u${code.padStart(4, '0')}`;
  });
  // the last ones are letters and signs that are drawn as nothing
  return /^[\s\u115F\u1160\u2800\u3164\uFFA0]+$/.test(said) ? `"${said}"` : said;
}

/** The address of a record: <series>-<number>. */
export const recordId = (r: ArchiveRecord) => `${r.series}-${r.seq}`;
export const idParts = (id: string) => {
  const m = /^(\d{1,9})-(\d{1,12})$/.exec(id);
  return m ? { series: Number(m[1]), seq: Number(m[2]) } : undefined;
};

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** The records with that text in the file, the user or the channel, and in that state. */
export function matching(records: ArchiveRecord[], text: string, state: string): ArchiveRecord[] {
  const wanted = plain(text.trim());
  return records.filter(r => (!state || r.state === state) && [r.name, r.user, r.channel].some(x => plain(x ?? '').includes(wanted)));
}

/** false: there is no copy of the file to bring back; undefined: not known. */
export function hasCopy(r: ArchiveRecord): boolean | undefined {
  if (r.copy_sha256) return true;
  return r.copy_sha256 === null || r.state === 'infected' || r.state === 'refused' ? false : undefined;
}

/** The commands of docs/backup.md and docs/sftpgo.md of the images. Nothing of a record but its number is in them. */
const nameOf = (programme: string) => (/^[a-z0-9][a-z0-9-]{2,40}$/.test(programme) ? programme : '<mailbox>');
const fileOf = (seq: number) => String(seq).padStart(12, '0');
export const getCommand = (programme: string, { series, seq }: { series: number; seq: number }) =>
  `jssh backup\nsudo mkdir -m 700 /root/out\nsudo refresquito-backup mailbox get ${nameOf(programme)} ${seq} /root/out --series ${series}`;
export const listCommand = (programme: string) => `jssh backup\nsudo refresquito-backup mailbox list ${nameOf(programme)} --from <date> --user '${nameOf(programme)}.<user>' --name '*.zip'`;
export const verifyCommand = (programme: string) => `sudo refresquito-backup mailbox verify ${nameOf(programme)}`;
export const openCommand = (seq: number) => `sha256sum ${fileOf(seq)}.gpg\ngpg --output file --decrypt ${fileOf(seq)}.gpg\nsha256sum file`;
