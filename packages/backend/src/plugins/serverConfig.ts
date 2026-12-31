/**
 * The configuration of a cluster server that exists (design 2026-12-31, phase 2): configuration/server-config/
 * <zone>-<programme>/backup.json, by pull request. The host publishes it, the server asks for it, checks it again,
 * applies it and reports. The rules are those of configuration/serverconfig.py of opennebula, which decides: here they
 * are only checked before the pull request, so that nobody waits for a refusal.
 */
import { createHash } from 'node:crypto';
import { hasPull } from './clusterServers';
import type { ConsolePull } from './clusterVms';
import type { ServerConfigState, ZoneView } from './clusterZone';

export type Bucket = { name: string; lock_days?: number; vault?: boolean };
export type CopiesKept = { daily: number; weekly: number };
export type ConfigFile = { zone: string; program: string; component: 'backup'; copies?: CopiesKept; buckets?: Bucket[]; requested_by?: string; requested_at?: string };
/** A file as read from GitHub. digest: the sha256 of its bytes, what the server reports; doc: missing when it is not JSON. */
export type GitConfig = { zone: string; program: string; component: 'backup'; file: string; sha: string; digest: string; doc?: ConfigFile };
export type BackupChange = { zone: string; program: string; copies?: unknown; buckets?: unknown; base: string };

/** The two fields as the page sends them, in JSON text; missing: the file does not say it. */
export function backupAsked(b: Record<string, string | undefined>): Pick<BackupChange, 'copies' | 'buckets'> | string {
  const out: Pick<BackupChange, 'copies' | 'buckets'> = {};
  for (const k of ['copies', 'buckets'] as const) {
    if (b[k] === undefined) continue;
    try {
      out[k] = JSON.parse(b[k]!);
    } catch {
      return `${k} must be JSON.`;
    }
  }
  return out;
}

export const CONFIG_DIR = 'server-config';
/** Made by the platform, or by the server itself. */
export const RESERVED_BUCKETS = ['velero', 'core', 'secrets', 'mailbox-archive'];
const OF_THE_STORE = ['admin', 'anonymous'];
const [DAILY, WEEKLY, MAX_BUCKETS, MAX_LOCK_DAYS] = [[7, 90], [4, 52], 32, 1825];

export const configFileName = (zone: string, program: string) => `${CONFIG_DIR}/${zone}-${program}/backup.json`;
export const backupSetSlug = (zone: string, program: string) => `servercfg-${zone}-${program}-backup`;

/** undefined: not the file of a server. */
export function readConfig(file: string, text: string, sha: string): GitConfig | undefined {
  const m = file.match(/\/([a-z][a-z0-9]{1,5})-([a-z0-9][a-z0-9-]{0,30})\/backup\.json$/);
  if (!m) return undefined;
  const base = { zone: m[1], program: m[2], component: 'backup' as const, file, sha, digest: createHash('sha256').update(text).digest('hex') };
  try {
    const doc = JSON.parse(text);
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? { ...base, doc } : base;
  } catch {
    return base;
  }
}

const whole = (v: unknown, [low, high]: number[]) => Number.isInteger(v) && (v as number) >= low && (v as number) <= high;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What is wrong in the copies and the buckets; [] when they are good. */
export function backupErrors(doc: { copies?: unknown; buckets?: unknown }): string[] {
  const out: string[] = [];
  const { copies, buckets } = doc;
  if (copies !== undefined && !isObject(copies)) out.push('the copies are not an object');
  else if (isObject(copies)) {
    if (!whole(copies.daily, DAILY)) out.push(`daily copies: a whole number from ${DAILY[0]} to ${DAILY[1]}`);
    if (!whole(copies.weekly, WEEKLY)) out.push(`weekly copies: a whole number from ${WEEKLY[0]} to ${WEEKLY[1]}`);
    if (Object.keys(copies).some(k => k !== 'daily' && k !== 'weekly')) out.push('the copies have a field that is not known');
  }
  if (buckets === undefined) return out;
  if (!Array.isArray(buckets)) return [...out, 'the buckets are not a list'];
  if (buckets.length > MAX_BUCKETS) return [...out, `${MAX_BUCKETS} buckets at most`];
  const seen = new Set<string>();
  buckets.forEach((b, i) => {
    if (!isObject(b)) {
      out.push(`bucket ${i + 1} is not an object`);
      return;
    }
    const name = typeof b.name === 'string' && /^[a-z0-9][a-z0-9-]{2,40}$/.test(b.name) ? b.name : undefined;
    const who = name ?? `bucket ${i + 1}`;
    if (!name || OF_THE_STORE.includes(name)) out.push(`${who}: the name takes 3 to 41 lower case letters, digits and hyphens, and is not admin nor anonymous`);
    else if (RESERVED_BUCKETS.includes(name)) out.push(`${who} is of the platform`);
    else if (seen.has(name)) out.push(`${who} is there twice`);
    else seen.add(name);
    if ('lock_days' in b && !whole(b.lock_days, [1, MAX_LOCK_DAYS])) out.push(`${who}: the lock takes 1 to ${MAX_LOCK_DAYS} days`);
    if ('vault' in b && typeof b.vault !== 'boolean') out.push(`${who}: the vault is true or false`);
    else if (b.vault === false && !('lock_days' in b)) out.push(`${who}: only a bucket with a lock may stay out of the vault`);
    if (Object.keys(b).some(k => !['name', 'lock_days', 'vault'].includes(k))) out.push(`${who} has a field that is not known`);
  });
  return out;
}

/** As it is written in git: true is what a bucket has when it says nothing. */
const clean = (b: Bucket): Bucket => ({ name: b.name, ...(b.lock_days !== undefined ? { lock_days: b.lock_days } : {}), ...(b.vault === false ? { vault: false } : {}) });
const sameBucket = (a: Bucket, b: Bucket) => a.lock_days === b.lock_days && (a.vault ?? true) === (b.vault ?? true);
const sameBuckets = (a?: Bucket[], b?: Bucket[]) => !!a === !!b && (a ?? []).length === (b ?? []).length && (a ?? []).every(x => (b ?? []).some(y => y.name === x.name && sameBucket(x, y)));
const sameCopies = (a?: CopiesKept, b?: CopiesKept) => a?.daily === b?.daily && a?.weekly === b?.weekly;
/** "locked(compliance,30d)" → 30 */
const lockDays = (lock: string) => Number(lock.match(/,(\d+)d\)$/)?.[1]) || undefined;

/** The new file of the backup server, or why it cannot be changed. */
export function changeBackup(view: ZoneView, files: GitConfig[], pulls: Array<Pick<ConsolePull, 'branch'>>, req: BackupChange, user: string): ConfigFile | string {
  const { zone, program } = req;
  const id = `${zone}/${program}`;
  const server = view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program)?.servers?.backup;
  if (!server && view.opennebula === false) return 'OpenNebula does not answer the host: try again when it does.';
  if (!server) return `There is no backup server in ${id}: create it first.`;
  if (!server.config) return `The backup server of ${id} has not reported yet: its image is older than 0.1.3, or it has just started.`;
  if (hasPull(pulls, backupSetSlug(zone, program))) return `There is already a change of the backup server of ${id} waiting: finish or cancel it first.`;
  const now = files.find(f => f.zone === zone && f.program === program);
  if ((now?.sha ?? '') !== req.base) return `Somebody changed the backup server of ${id} meanwhile: reload the page.`;
  if (now && !now.doc) return `The file of the backup server of ${id} in git cannot be read: correct it there first.`;
  // what it has decides what a change takes away: without it, nobody can say it in the pull request
  if (server.config.missing?.backup || server.config.running === false || !server.config.copies) return `The backup server of ${id} does not say what it has now: try again when it does.`;
  const errors = backupErrors(req);
  if (errors.length) return `The backup server: ${errors.join('; ')}.`;
  const copies = req.copies as CopiesKept | undefined;
  const buckets = (req.buckets as Bucket[] | undefined)?.map(clean);
  for (const b of buckets ?? []) {
    const has = server.config.buckets.find(x => x.name === b.name);
    const before = now?.doc?.buckets?.find(x => x.name === b.name);
    if (has && !has.managed) return `${b.name} is on the server and was not made from git: choose another name.`;
    if ((before && !sameBucket(before, b)) || (has && !sameBucket({ name: b.name, lock_days: lockDays(has.lock), vault: has.vault }, b))) return `${b.name}: its lock and its place in the vault are chosen when it is made.`;
  }
  if (sameCopies(copies, now?.doc?.copies) && sameBuckets(buckets, now?.doc?.buckets)) return `Nothing changes in the backup server of ${id}.`;
  return { zone, program, component: 'backup', ...(copies ? { copies: { daily: copies.daily, weekly: copies.weekly } } : {}), ...(buckets ? { buckets } : {}), requested_by: user, requested_at: new Date().toISOString() };
}

/** What the server keeps now: git may not say it. */
const kept = (before: GitConfig | undefined, state: ServerConfigState) => state.copies ?? before?.doc?.copies;
const isFewer = (from: CopiesKept | undefined, to: CopiesKept | undefined) => !!from && !!to && (to.daily < from.daily || to.weekly < from.weekly);
/** The buckets with a key because of git. Without a list there (its file was withdrawn) the server keeps the ones it made. */
const inForce = (before: GitConfig | undefined, state: ServerConfigState): Array<{ name: string }> => before?.doc?.buckets ?? state.buckets.filter(b => b.managed && b.key !== 'stopped');
const goneOf = (before: GitConfig | undefined, after: ConfigFile, state: ServerConfigState) => (after.buckets ? inForce(before, state).filter(b => !after.buckets!.some(x => x.name === b.name)) : []);

export function backupMessage(before: GitConfig | undefined, after: ConfigFile, state: ServerConfigState): string {
  const gone = goneOf(before, after, state).map(b => b.name);
  const names = gone.length > 3 ? `${gone.slice(0, 3).join(', ')} and ${gone.length - 3} more` : gone.join(', ');
  const lost = [...(isFewer(kept(before, state), after.copies) ? ['keeps fewer copies'] : []), ...(gone.length ? [`stops the key of ${names}`] : [])];
  return `console: change the backup server of ${after.zone}/${after.program}${lost.length ? ` (${lost.join(', ')})` : ''}`;
}

/** What changes, line by line, and what happens after the merge. */
export function backupPullText(before: GitConfig | undefined, after: ConfigFile, state: ServerConfigState): string {
  const from = kept(before, state);
  const say = (c?: CopiesKept) => (c ? `${c.daily} daily and ${c.weekly} weekly` : 'unknown');
  const lines: string[] = [];
  if (after.copies && !sameCopies(from, after.copies)) {
    lines.push(`- Copies: ${say(from)} → ${say(after.copies)}.${isFewer(from, after.copies) ? ' Fewer copies apply 7 days after the merge, and then the old ones are deleted.' : ''}`);
  }
  for (const b of after.buckets ?? []) {
    if (before?.doc?.buckets?.some(x => x.name === b.name)) continue;
    const has = state.buckets.find(x => x.managed && x.name === b.name);
    if (has) {
      lines.push(`- Bucket \`${b.name}\` ${has.key === 'stopped' ? 'gets a new key, with the data and the lock it has' : 'is in the file again, as it is'}.`);
      continue;
    }
    const lock = b.lock_days ? `nobody can delete a version for ${b.lock_days} days` : 'without a lock';
    lines.push(`- Bucket \`${b.name}\` is made: ${lock}, ${b.vault === false ? 'without' : 'with'} a second copy in the vault. Its key goes to OpenBao, \`platform/backup-clients/${b.name}\`.`);
  }
  for (const b of goneOf(before, after, state)) lines.push(`- Bucket \`${b.name}\` leaves the file: its key stops working. Its data stays.`);
  return `${lines.join('\n') || '- The file says what the server has now.'}\n\nOnce merged, the host publishes it within 5 minutes, and the server applies it within 5 more and says so. A new bucket waits while OpenBao is sealed.\n`;
}
