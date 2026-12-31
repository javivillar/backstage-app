import type { BucketAsk, BucketState, ConsolePull, CopiesKept, ServerConfigFile, ServerConfigState } from './zone';

/**
 * What the page says of the backup server (design 2026-12-31, phase 2). Unlike the jump server, this one says what it
 * applied: "applied" is its own word, about exactly the file that is in git.
 */
export type BackupDelivery = 'applied' | 'waiting' | 'pending' | 'refused' | 'failed' | 'unknown';
/** It reports every 5 minutes: after this long, nobody knows. */
export const REPORT_OLD_MIN = 20;
/** The rules of configuration/serverconfig.py of opennebula; the backend checks them again. */
export const DAILY = [7, 90];
export const WEEKLY = [4, 52];
export const MAX_LOCK_DAYS = 1825;
export const MAX_BUCKETS = 32;
export const PLATFORM_BUCKETS = ['velero', 'core', 'secrets', 'mailbox-archive'];
/** Days until fewer copies apply. */
export const FEWER_DAYS = 7;

const old = (at: string | undefined, now: Date) => !(now.getTime() - Date.parse(at ?? '') <= REPORT_OLD_MIN * 60_000);

/** Where the file of git is on the server; undefined: git says nothing and nothing was ever taken from it. */
export function backupDelivery(config: ServerConfigState | undefined, file: ServerConfigFile | undefined, now: Date): BackupDelivery | undefined {
  if (!config || old(config.at, now)) return 'unknown';
  if ((file?.digest ?? 'none') !== config.digest) return 'pending';
  if (config.result === 'failed') return 'failed';
  if (!file) return undefined;
  if (config.result === 'ok') return 'applied';
  return config.result === 'waiting' || config.result === 'refused' ? config.result : 'unknown';
}

/** The open pull request that changes the backup server of exactly that cluster (a programme name may hold "-"). */
export function backupChangePull(pulls: ConsolePull[], zone: string, program: string): ConsolePull | undefined {
  const prefix = `console/servercfg-${zone}-${program}-backup-`;
  return pulls.find(p => !p.merged && p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
}

/** "locked(compliance,30d)" → 30; undefined without a lock. */
export const lockDays = (lock: string) => Number(lock.match(/,(\d+)d\)$/)?.[1]) || undefined;

/** Whether the server says what it has. If not, a missing figure is not a zero, and nothing can be changed. */
export const known = (config: ServerConfigState) => !config.missing?.backup && config.running !== false && !!config.copies;
/** What the file says, or would say: without a list in git the server keeps the buckets that it made from it. */
export const askedBuckets = (config: ServerConfigState | undefined, file: ServerConfigFile | undefined): BucketAsk[] =>
  file?.buckets ??
  (config?.buckets ?? []).filter(b => b.managed && b.key !== 'stopped').map(b => ({ name: b.name, ...(lockDays(b.lock) ? { lock_days: lockDays(b.lock) } : {}), ...(b.vault ? {} : { vault: false }) }));

export type BucketKind = 'platform' | 'hand' | 'delivered' | 'missing' | 'stopped' | 'halted' | 'asked' | 'unknown';
export type BucketRow = BucketState & { kind: BucketKind; /** it is in the file of git */ inFile: boolean };
/** The buckets the server has, and the ones of git that it does not have yet. */
export function bucketRows(config: ServerConfigState | undefined, file: ServerConfigFile | undefined): BucketRow[] {
  const asked = askedBuckets(config, file);
  const kind: BucketKind = config && !known(config) ? 'unknown' : 'asked';
  const kindOf = (b: BucketState): BucketKind => {
    if (b.managed && b.key === 'stopped-there') return 'halted';
    if (b.managed) return b.key === 'delivered' || b.key === 'stopped' ? b.key : 'missing';
    return PLATFORM_BUCKETS.includes(b.name) ? 'platform' : 'hand';
  };
  const has = (config?.buckets ?? []).map(b => ({ ...b, kind: kindOf(b), inFile: asked.some(a => a.name === b.name) }));
  const coming = asked.filter(a => !has.some(b => b.name === a.name));
  return [...has, ...coming.map(a => ({ name: a.name, lock: a.lock_days ? `locked(compliance,${a.lock_days}d)` : 'unlocked', vault: a.vault !== false, identity: false, managed: true, kind, inFile: true }))];
}

export type NewBucket = { id: number; name: string; days: string; vault: boolean };
export type Problem = { key: string; vars?: Record<string, string | number> };
const between = (text: string, [low, high]: number[]) => /^\d{1,4}$/.test(text.trim()) && Number(text) >= low && Number(text) <= high;

export function nameProblem(name: string, taken: string[]): Problem | undefined {
  const n = name.trim();
  if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(n) || n === 'admin' || n === 'anonymous') return { key: 'sad.bk.e.name' };
  if (PLATFORM_BUCKETS.includes(n)) return { key: 'sad.bk.e.platform' };
  return taken.includes(n) ? { key: 'sad.bk.e.taken' } : undefined;
}
export const daysProblem = (days: string): Problem | undefined => (!days.trim() || between(days, [1, MAX_LOCK_DAYS]) ? undefined : { key: 'sad.bk.e.days', vars: { low: 1, high: MAX_LOCK_DAYS } });
export const copiesProblem = (text: string, range: number[]): Problem | undefined => (between(text, range) ? undefined : { key: 'sad.bk.e.copies', vars: { low: range[0], high: range[1] } });

/** As it goes to git. A bucket without a lock is always in the vault. */
export const askOf = (b: NewBucket): BucketAsk => ({ name: b.name.trim(), ...(b.days.trim() ? { lock_days: Number(b.days), ...(b.vault ? {} : { vault: false }) } : {}) });
export const isFewer = (from: CopiesKept | undefined, to: CopiesKept) => !!from && (to.daily < from.daily || to.weekly < from.weekly);
