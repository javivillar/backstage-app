/**
 * The SFTP mailboxes as the host publishes them in topology.json (mailboxes.view of configuration/mailboxes.py): what
 * it published, who is connected and the last report of each VM. The report is data of a VM, so only the fields known
 * here stay, and one of another type is left out: it is not known, which is never 0 nor "nobody". The names are those
 * of the host.
 */
export type MailboxProgramme = { connected?: boolean; why?: string; backup?: boolean; /** false: nobody could ask */ backup_known?: boolean; address?: string; sources?: string[]; sources_known?: boolean; realm?: string };
/** outbox_* wait for the backup server, queue_* wait to be scanned; the times in seconds since 1970, null when there is none or it is not known. */
export type MailboxArchive = { files?: number; used_mb?: number; outbox_files?: number; outbox_mb?: number; oldest?: number | null; last_collected?: number | null; seq?: number; sha256?: string | null; queue_files?: number; queue_oldest?: number | null };
export type MailboxPartReport = { result: 'ok' | 'refused' | 'removed'; problems?: string[]; keycloak?: string; users?: Record<string, { keycloak?: string; last_login?: number | null }>; archive?: MailboxArchive | null };
export type MailboxReport = { vm?: string; /** when the host received it (ISO) */ at?: string; /** the digest of the document the VM works with, or "none" */ applied?: string; result: 'ok' | 'refused' | 'failed'; public_key?: string; disk_mb?: number; used_mb?: number; parts?: Record<string, MailboxPartReport> };
export type MailboxView = {
  zone: string; program: string; name?: string | null; published?: string | null; served_m2m?: string | null;
  parts?: Record<string, { git?: string | null; published?: string | null; problems?: string[] }>;
  /** null: nobody knows who is connected */
  programmes?: Record<string, MailboxProgramme> | null;
  /** null: there is no good one */
  report?: MailboxReport | null;
  /** something was left out because it was too long */
  cut?: boolean;
};

type Raw = Record<string, unknown>;
// ---- the rules, also for the other data that comes from a machine (mailboxArchive.ts)
/** What stays of a value; undefined: nothing. */
export type Rule = (v: unknown) => unknown;
export const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
export const text: Rule = v => (typeof v === 'string' ? v : undefined);
export const flag: Rule = v => (typeof v === 'boolean' ? v : undefined);
export const number: Rule = v => (Number.isSafeInteger(v) && (v as number) >= 0 ? v : undefined);
const texts: Rule = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : undefined);
export const orNull = (rule: Rule): Rule => v => (v === null ? null : rule(v));
export const oneOf = (...words: string[]): Rule => v => (words.includes(v as string) ? v : undefined);
/** The fields with a rule; without the needed one, nothing. */
export const fields = (rules: Record<string, Rule>, needed?: string): Rule => v => {
  if (!isObject(v)) return undefined;
  const found = Object.fromEntries(Object.entries(rules).flatMap(([k, rule]) => {
    const kept = Object.prototype.hasOwnProperty.call(v, k) ? rule(v[k]) : undefined;
    return kept === undefined ? [] : [[k, kept]];
  }));
  return needed && found[needed] === undefined ? undefined : found;
};
/** An object whose keys are names, of any kind. */
const named = (rule: Rule): Rule => v =>
  isObject(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (rule(x) === undefined ? [] : [[k, rule(x)]]))) : undefined;

const report = fields({
  vm: text, at: text, applied: text, result: oneOf('ok', 'refused', 'failed'), public_key: text, disk_mb: number, used_mb: number,
  parts: named(fields({
    result: oneOf('ok', 'refused', 'removed'), problems: texts, keycloak: oneOf('ok', 'unreachable', 'refused', 'unknown'),
    users: named(fields({ keycloak: oneOf('ok', 'disabled', 'not_in_group', 'missing', 'unknown'), last_login: orNull(number) })),
    archive: orNull(fields({
      files: number, used_mb: number, outbox_files: number, outbox_mb: number, oldest: orNull(number), last_collected: orNull(number), seq: number,
      sha256: orNull(text), queue_files: number, queue_oldest: orNull(number),
    })),
  }, 'result')),
}, 'result');
const mailbox = fields({
  zone: text, program: text, name: orNull(text), published: orNull(text), served_m2m: orNull(text),
  parts: named(fields({ git: orNull(text), published: orNull(text), problems: texts })),
  programmes: orNull(named(fields({ connected: flag, why: text, backup: flag, backup_known: flag, address: text, sources: texts, sources_known: flag, realm: text }))),
  // one that cannot be used is as none
  report: v => report(v) ?? null,
  cut: flag,
}, 'zone');

export const mailboxViews = (raw: unknown[]): MailboxView[] => raw.map(m => mailbox(m) as MailboxView | undefined).filter((m): m is MailboxView => !!m?.program);
