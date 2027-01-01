import { type Problem, room, type Parts, type ProgrammeFile, type ZoneFile } from '@internal/backstage-plugin-mailbox-common';
import { STALE_MIN } from './clusterServersAdmin';
import type { ConsolePull, ZoneProgram } from './zone';

/**
 * An SFTP mailbox (design 2026-12-31): the files of git joined with what the host publishes and the last report of its VM.
 * The report is data of a VM, so any field may be missing or wrong. What nobody knows is undefined here, never 0 nor
 * "nobody". Sizes are MB; times are milliseconds here, and seconds in the report.
 */
export type MailboxPart = {
  /** missing when it cannot be used (unread). Who may not change it gets the fingerprint of each key in its place */
  file?: ZoneFile | ProgrammeFile; rev?: string; unread?: true;
  /** the one that the host makes of the file, to compare with parts[x].git of what it publishes; missing when it is not known */
  digest?: string;
  /** why it is unread, or what is wrong with it beside the other files */
  problems?: Problem[]; fingerprints?: { users: Record<string, string[]>; collector?: string };
};
export type MailboxFiles = { dir: string; zone: string; program: string; name?: string; parts: Record<string, MailboxPart> };
/** GET /api/cluster/infra/mailboxes. known false: git could not be read. allowed: this person may change; writable: the console can. */
export type MailboxesAnswer = { mailboxes: MailboxFiles[]; known: boolean; writable: boolean; allowed?: boolean; pulls?: ConsolePull[]; /** false: GitHub did not say which ones are open */ pullsKnown?: boolean };
/** Whether this person may ask for a change now: not while git cannot be read. */
export const mayChange = (a: MailboxesAnswer | undefined) => !!a?.allowed && !!a.writable && a.known !== false;

export type KeycloakState = 'ok' | 'unreachable' | 'refused' | 'unknown';
export type UserState = 'ok' | 'disabled' | 'not_in_group' | 'missing' | 'unknown';
/** outbox_* wait for the backup server, queue_* wait to be scanned; oldest, last_collected and queue_oldest in seconds since 1970, null when there is none or it is not known. */
export type ArchiveReport = { files?: number; used_mb?: number; outbox_files?: number; outbox_mb?: number; oldest?: number | null; last_collected?: number | null; seq?: number; sha256?: string | null; queue_files?: number; queue_oldest?: number | null };
export type PartReport = { result: 'ok' | 'refused' | 'removed'; problems?: string[]; keycloak?: KeycloakState; /** last_login in seconds: 0 is never, null not known */ users?: Record<string, { keycloak?: UserState; last_login?: number | null }>; archive?: ArchiveReport | null };
/** at: ISO text, when the host received it. applied: the digest of the document the VM works with, or "none". */
export type MailboxReport = { vm: string; at?: string; applied?: string; result: 'ok' | 'refused' | 'failed'; public_key?: string; disk_mb?: number; used_mb?: number; parts?: Record<string, PartReport> };
export type MailboxProgramme = { connected?: boolean; why?: string; backup?: boolean; /** false: nobody could ask */ backup_known?: boolean; address?: string; sources?: string[]; sources_known?: boolean; realm?: string };
/** A mailbox in topology.json (mailboxes.view of the host). */
export type MailboxView = {
  zone: string; program: string; name?: string | null; published?: string | null; served_m2m?: string | null;
  parts?: Record<string, { git?: string | null; published?: string | null; problems?: string[] }>;
  /** null: nobody knows who is connected */
  programmes?: Record<string, MailboxProgramme> | null;
  report?: MailboxReport | null;
  /** something was left out because it was too long */
  cut?: boolean;
};

export type Issue = { tone: 'neg' | 'warn'; key: string; /** what the host or the mailbox said, as it came */ texts?: string[]; /** what the rules say of the file in git */ problems?: Problem[]; at?: number };
export type Level = 'bad' | 'warn' | 'unknown' | 'ok';
/** ok: read; missing: git does not have it; unread: it is there and could not be read; unknown: git does not answer. */
export type GitState = 'ok' | 'missing' | 'unread' | 'unknown';
export type ChannelRow = { name: string; quota?: number; maxFile: number; keepHours: number; send: string[]; take: string[] };
export type Can = 'send' | 'take' | 'both';
export type UserRow = {
  name: string; keys: number; channels: Array<{ name: string; can: Can }>;
  /** what Keycloak says of it now; before: what it said, when it does not answer now or the report is old */
  keycloak?: UserState; before?: UserState; lastLogin?: number | 'never';
};
/** The space of a programme in MB, when every figure of it is known. */
export type Room = { limit: number; channels: number; outbox: number; free: number };
export type ProgrammeState = {
  name: string; git: GitState; limit?: number; room?: Room;
  /** what its file gives out, also without a limit */
  given: { channels?: number; outbox?: number };
  channels: ChannelRow[]; users: UserRow[];
  /** what the file asks of the archive */
  kept?: { days: number; limitGb?: number; outbox?: number };
  connected?: boolean; sources?: string[]; backup?: boolean; keycloak?: KeycloakState;
  /** what the mailbox last said of the archive, also when that is old (news) */
  archive?: ArchiveReport; collector?: UserState;
  issues: Issue[]; level: Level;
};
/** none: the host says nothing of this mailbox; silent: the host has no report of it; old: the last one is over STALE_MIN. */
export type News = { state: 'none' | 'silent' | 'old' | 'fresh'; at?: number };
export type ConfigState = { state: 'applied' | 'held' | 'unseen' | 'behind' | 'waiting' | 'failed' | 'unknown'; /** behind: whose last change the host has not read. held: whose last file is not in use; none when the mailbox does not say it. unseen: whose last file the host did not look at */ parts: string[] };
export type MailboxState = {
  name?: string; news: News; /** since when the host publishes nothing, when that is long ago */ hostOld?: number; cut: boolean;
  zoneFile: GitState; config: ConfigState;
  /** as last reported */
  disk: { total?: number; used?: number };
  /** large files waiting to be scanned, in all the programmes */
  queued?: number;
  issues: Issue[]; programmes: ProgrammeState[]; level: Level;
};

export const COLLECTOR = 'archive-collector';
const KEEP_HOURS = 72;
const KEEP_DAYS = 1825;
const FILE_MB = 100;
/** The alerts of the mailbox itself: a file that waits a day for the backup server, and the outbox at 80 %. */
const WAITS_MS = 86400_000;
const ALMOST_FULL = 80;

type Obj = Record<string, any>;
const obj = (x: unknown): Obj => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : {});
const own = (x: unknown, k: string) => (Object.prototype.hasOwnProperty.call(obj(x), k) ? obj(x)[k] : undefined);
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const texts = (x: unknown): string[] => (Array.isArray(x) ? x.filter(t => typeof t === 'string') : []);
/** Seconds of the report to milliseconds. */
export const ms = (seconds: unknown): number | undefined => (num(seconds) === undefined ? undefined : (seconds as number) * 1000);
const time = (iso?: string): number | undefined => num(Date.parse(iso ?? ''));
const old = (at: number | undefined, now: Date) => at === undefined || now.getTime() - at > STALE_MIN * 60_000;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

const permits = (permission: unknown, what: 'r' | 'w') => typeof permission === 'string' && ['r', 'w', 'rw'].includes(permission) && permission.includes(what);

function channelRows(file: unknown): ChannelRow[] {
  return Object.entries(obj(obj(file).channels)).map(([name, raw]) => {
    const c = obj(raw);
    const members = Object.entries(obj(c.members));
    const who = (what: 'r' | 'w') => members.filter(([, p]) => permits(p, what)).map(([m]) => m).sort();
    return { name, quota: num(c.quota_mb), maxFile: num(c.max_file_mb) ?? FILE_MB, keepHours: num(c.keep_hours) ?? KEEP_HOURS, send: who('w'), take: who('r') };
  }).sort(byName);
}

const canOf = (c: ChannelRow, user: string): Can | undefined => {
  const [send, take] = [c.send.includes(user), c.take.includes(user)];
  if (send && take) return 'both';
  if (send) return 'send';
  return take ? 'take' : undefined;
};

function userRows(file: unknown, channels: ChannelRow[], reported: unknown, fresh: boolean): UserRow[] {
  return Object.entries(obj(obj(file).users)).map(([name, user]) => {
    const said = obj(own(reported, name));
    const state: UserState | undefined = said.keycloak === 'unknown' ? undefined : said.keycloak;
    const login = num(said.last_login);
    return {
      name, keys: texts(obj(user).keys).length,
      channels: channels.flatMap(c => { const can = canOf(c, name); return can ? [{ name: c.name, can }] : []; }),
      keycloak: fresh ? state : undefined, before: fresh ? undefined : state,
      lastLogin: login === 0 ? ('never' as const) : ms(login),
    };
  }).sort(byName);
}

/** What a file gives out, and the space of its programme; without a figure while one of its numbers is missing. */
function roomOf(file: ZoneFile | ProgrammeFile | undefined, name: string, limit: number | undefined, channels: ChannelRow[]): Pick<ProgrammeState, 'given' | 'room'> {
  if (!file) return { given: {} };
  const archive = obj(file).archive;
  const r = room({ [name]: file } as Parts, name);
  const given = { channels: channels.some(c => c.quota === undefined) ? undefined : r.channels, outbox: archive !== undefined && num(obj(archive).outbox_mb) === undefined ? undefined : r.outbox };
  if (limit === undefined || given.channels === undefined || given.outbox === undefined) return { given };
  return { given, room: { limit, channels: given.channels, outbox: given.outbox, free: limit - given.channels - given.outbox } };
}

function gitState(parts: MailboxFiles['parts'] | undefined, name: string): GitState {
  if (!parts) return 'unknown';
  const p = own(parts, name);
  if (!p) return 'missing';
  return p.file ? 'ok' : 'unread';
}

/** What the host does with the last file of a part, when that is not to use it. */
type Unused = { tone: Issue['tone']; key: string };
/**
 * A git of null is a file that the host could not use, a removal that it does not follow, a run without time for any file,
 * or a programme without a file. Its texts tell them apart: those of a file start with `file`, <folder>/<part>.json, and those
 * of a programme or of the mailbox with <folder> alone. unsure: git has the file, and the text that says why it is not used may
 * be among the ones that were cut.
 */
function unusedBy(hosted: Obj, file: string, unsure: boolean): Unused | undefined {
  if (hosted.git && hosted.git === hosted.published) return undefined;
  if (hosted.git) return { tone: 'neg', key: hosted.published ? 'mbx.i.hostRefused' : 'mbx.i.hostLeftOut' };
  if (hosted.git !== null) return undefined;
  const ofFile = texts(hosted.problems).some(x => x.startsWith(`${file}: `));
  if (hosted.published) return ofFile ? { tone: 'neg', key: 'mbx.i.hostUnusable' } : { tone: 'warn', key: 'mbx.i.hostUnseen' };
  if (ofFile) return { tone: 'neg', key: 'mbx.i.hostNone' };
  return unsure ? { tone: 'warn', key: 'mbx.i.hostUnsure' } : undefined;
}
const fileOf = (view: MailboxView | undefined, part: string) => `${view?.zone}-${view?.program}/${part}.json`;

const unsure = (files: MailboxFiles | undefined, view: MailboxView | undefined, part: string) => !!view?.cut && !!own(files?.parts, part);

/**
 * Whether the host has read what git has now of a part. It says of each file the digest of the last one that it read; behind: that is
 * another one, or only one of the two has the file. When it read something that it could not use, unusedBy tells it.
 */
type Seen = 'read' | 'behind' | 'unknown';
function seenBy(files: MailboxFiles | undefined, view: MailboxView | undefined, part: string): Seen {
  if (!files || !view?.parts) return 'unknown';
  const mine = own(files.parts, part) as MailboxPart | undefined;
  const hosted = own(view.parts, part);
  // the cut may have left it out
  if (!hosted && view.cut) return 'unknown';
  if (!mine) return hosted?.git ? 'behind' : 'read';
  if (!hosted) return 'behind';
  if (hosted.git === null) {
    if (hosted.published || unusedBy(hosted, fileOf(view, part), false)) return 'read';
    return view.cut ? 'unknown' : 'behind';
  }
  if (!hosted.git || !mine.digest) return 'unknown';
  return hosted.git === mine.digest ? 'read' : 'behind';
}

const told = (tone: Issue['tone'], key: string, x: unknown): Issue[] => (texts(x).length ? [{ tone, key, texts: texts(x) }] : []);

/** What the host and the mailbox say of the file of one part. */
function fileIssues(files: MailboxFiles | undefined, view: MailboxView | undefined, part: string, reported: PartReport | undefined, seen: Seen): Issue[] {
  const hosted = obj(own(view?.parts, part));
  // what the host did with the file before this one says nothing of this one
  const unused = seen === 'behind' ? undefined : unusedBy(hosted, fileOf(view, part), unsure(files, view, part));
  return [
    ...(seen === 'behind' ? [{ tone: 'warn' as const, key: 'mbx.i.hostBehind', texts: [] }] : []),
    ...(unused ? [{ ...unused, texts: texts(hosted.problems) }] : told('warn', 'mbx.i.hostSays', hosted.problems)),
    ...(reported?.result === 'refused' ? [{ tone: 'neg' as const, key: 'mbx.i.vmRefused', texts: texts(reported.problems) }] : told('warn', 'mbx.i.vmSays', reported?.problems)),
  ];
}

/** What the console sees in the file of git; not what the host refused already for the same. */
function gitIssues(part: MailboxPart | undefined, zone: boolean, refused: boolean): Issue[] {
  if (!part) return [];
  if (!part.file) return [{ tone: 'warn', key: zone ? 'mbx.i.gitZoneUnread' : 'mbx.i.gitUnread', problems: part.problems }];
  // without a space it is told apart
  const found = (part.problems ?? []).filter(p => p.key !== 'limits.noLimit');
  return found.length && !refused ? [{ tone: 'warn', key: 'mbx.i.gitProblems', problems: found }] : [];
}

function outboxIssue(a: ArchiveReport | undefined, limit: number | undefined, now: Date): Issue[] {
  const oldest = ms(a?.oldest);
  if (a?.outbox_files && oldest !== undefined && now.getTime() - oldest >= WAITS_MS) return [{ tone: 'neg', key: 'mbx.i.outboxOld', at: oldest }];
  if (limit && (num(a?.outbox_mb) ?? 0) * 100 >= limit * ALMOST_FULL) return [{ tone: 'neg', key: 'mbx.i.outboxFull' }];
  return [];
}

function levelOf(issues: Issue[], known: boolean): Level {
  if (issues.some(i => i.tone === 'neg')) return 'bad';
  if (issues.length) return 'warn';
  return known ? 'ok' : 'unknown';
}

function programmeState(name: string, files: MailboxFiles | undefined, view: MailboxView | undefined, seen: Seen, fresh: boolean, hostOld: boolean, now: Date): ProgrammeState {
  const git = gitState(files?.parts, name);
  const zoneFile = gitState(files?.parts, 'zone');
  const file = own(files?.parts, name)?.file;
  const limit = num(own(obj(files?.parts.zone?.file).limits_mb, name));
  const channels = channelRows(file);
  const reported = own(view?.report?.parts, name) as PartReport | undefined;
  const now_ = fresh ? reported : undefined;
  const keycloak = now_?.keycloak === 'unknown' ? undefined : now_?.keycloak;
  // while it lets nobody in, what it said of each one is from before
  const down = keycloak === 'unreachable' || keycloak === 'refused';
  const users = userRows(file, channels, reported?.users, fresh && !down);
  const archive = file && (file as ProgrammeFile).archive ? obj((file as ProgrammeFile).archive) : undefined;
  const p = obj(own(view?.programmes, name));
  // a field that is false because nobody could ask is not an answer
  const connected = hostOld || p.sources_known === false || typeof p.connected !== 'boolean' ? undefined : p.connected;
  const backup = hostOld || p.backup_known === false || typeof p.backup !== 'boolean' ? undefined : p.backup;

  const issues = hostOld ? [] : fileIssues(files, view, name, now_, seen);
  issues.push(...gitIssues(own(files?.parts, name), false, issues.some(i => i.key === 'mbx.i.hostRefused' || i.key === 'mbx.i.hostLeftOut')));
  const noFile = git === 'missing' && limit !== undefined;
  const noSpace = git === 'ok' && zoneFile !== 'unread' && limit === undefined;
  if (noFile) issues.push({ tone: 'warn', key: 'mbx.i.noFile' });
  if (noSpace) issues.push({ tone: 'warn', key: 'mbx.i.noSpace' });
  if (down) issues.push({ tone: 'neg', key: `mbx.i.kc.${keycloak}` });
  else if (users.length && users.every(u => u.keycloak && u.keycloak !== 'ok')) issues.push({ tone: 'warn', key: 'mbx.i.nobody' });
  const collector = now_ && !down && own(now_.users, COLLECTOR)?.keycloak !== 'unknown' ? own(now_.users, COLLECTOR)?.keycloak : undefined;
  if (collector && collector !== 'ok') issues.push({ tone: 'neg', key: 'mbx.i.collector' });
  issues.push(...outboxIssue(now_?.archive ?? undefined, num(archive?.outbox_mb), now));
  if (connected === false && !noFile && !noSpace) issues.push({ tone: 'warn', key: 'mbx.i.notConnected', texts: typeof p.why === 'string' && p.why ? [p.why] : [] });
  if (backup === false && archive) issues.push({ tone: 'warn', key: 'mbx.i.noBackup' });

  const known = git === 'ok' && zoneFile === 'ok' && seen === 'read' && !!now_ && connected !== undefined && (keycloak !== undefined || !users.length) && (!archive || !!now_.archive);
  return {
    name, git, limit, channels, users, connected, backup, keycloak, issues,
    ...roomOf(file, name, limit, channels),
    kept: archive && { days: num(archive.keep_days) ?? KEEP_DAYS, limitGb: num(archive.limit_gb), outbox: num(archive.outbox_mb) },
    sources: p.sources_known === false || !Array.isArray(p.sources) ? undefined : texts(p.sources),
    archive: reported?.archive ?? undefined,
    collector,
    level: levelOf(issues, known),
  };
}

function newsOf(view: MailboxView | undefined, now: Date): News {
  if (!view) return { state: 'none' };
  if (!view.report) return { state: 'silent' };
  const at = time(view.report.at);
  return { state: old(at, now) ? 'old' : 'fresh', at };
}

/** Applied only when the host has read what git has now, and the mailbox says that it works with the digest that the host published. */
function configOf(files: MailboxFiles | undefined, view: MailboxView | undefined, fresh: boolean, names: string[], seen: (part: string) => Seen): ConfigState {
  const report = view?.report;
  if (fresh && report?.result === 'failed') return { state: 'failed', parts: [] };
  const behind = names.filter(n => seen(n) === 'behind').sort();
  if (behind.length) return { state: 'behind', parts: behind };
  if (!fresh || !report) return { state: 'unknown', parts: [] };
  if (!view.published || !report.applied) return { state: 'unknown', parts: [] };
  if (report.applied !== view.published) return { state: 'waiting', parts: [] };
  const which = (tone: Issue['tone']) => names.filter(n => unusedBy(obj(own(view.parts, n)), fileOf(view, n), unsure(files, view, n))?.tone === tone || (tone === 'neg' && own(report.parts, n)?.result === 'refused')).sort();
  const [parts, unseen] = [which('neg'), which('warn')];
  if (parts.length || report.result === 'refused') return { state: 'held', parts };
  if (unseen.length) return { state: 'unseen', parts: unseen };
  return { state: files && names.every(n => seen(n) === 'read') ? 'applied' : 'unknown', parts: [] };
}

/**
 * The state of a mailbox. files: what git has, undefined when git does not answer; view: what the host publishes,
 * undefined when it says nothing of this mailbox; generated: when the host published it, if that is known; gitNow: false when
 * the files are the ones that git had before it stopped answering.
 */
export function mailboxState(files: MailboxFiles | undefined, view: MailboxView | undefined, now: Date, generated?: string, gitNow = true): MailboxState {
  const published = time(generated);
  const hostOld = view && published !== undefined && old(published, now) ? published : undefined;
  const news = newsOf(view, now);
  const fresh = news.state === 'fresh' && hostOld === undefined;
  const report = view?.report;
  // the host also notes problems of the whole mailbox, under the name of its folder
  const folder = `${view?.zone}-${view?.program}`;
  const named = new Set([...Object.keys(obj(files?.parts)), ...Object.keys(obj(obj(files?.parts.zone?.file).limits_mb)), ...Object.keys(obj(report?.parts))]);
  // and those of what is no part of a mailbox, as notes.txt, under its own name
  const hosted = Object.keys(obj(view?.parts));
  const strays = hosted.filter(n => n !== 'zone' && (n === folder || (!named.has(n) && !own(view?.parts, n)?.git && !own(view?.parts, n)?.published)));
  const names = [...new Set([...named, ...hosted])].filter(n => n !== 'zone' && n !== folder && !strays.includes(n));
  const seen = (part: string) => (gitNow && hostOld === undefined ? seenBy(files, view, part) : 'unknown');
  const programmes = names.map(n => programmeState(n, files, view, seen(n), fresh, hostOld !== undefined, now)).sort(byName);

  const zoneFile = gitState(files?.parts, 'zone');
  // a stray has no file that anybody could use: what is said of it is only told
  const issues = hostOld !== undefined ? [] : [
    ...fileIssues(files, view, 'zone', fresh ? own(report?.parts, 'zone') : undefined, seen('zone')),
    ...strays.flatMap(n => told('warn', 'mbx.i.hostSays', own(own(view?.parts, n), 'problems'))),
  ];
  issues.push(...gitIssues(own(files?.parts, 'zone'), true, issues.some(i => i.key === 'mbx.i.hostRefused' || i.key === 'mbx.i.hostLeftOut')));
  if (fresh && report?.result === 'failed') issues.push({ tone: 'neg', key: 'mbx.i.failed' });
  if (fresh && report?.result === 'refused' && !Object.values(obj(report.parts)).some(p => p?.result === 'refused')) issues.push({ tone: 'neg', key: 'mbx.i.refused' });
  const config = configOf(files, view, fresh, ['zone', ...names], seen);
  const waiting = programmes.filter(p => p.archive || p.kept).map(p => num(p.archive?.queue_files));
  const queued = fresh && waiting.length && waiting.every(n => n !== undefined) ? waiting.reduce<number>((a, n) => a + n!, 0) : undefined;
  const levels = programmes.map(p => p.level);
  let level = levelOf(issues, fresh && config.state !== 'unknown');
  for (const l of ['unknown', 'warn', 'bad'] as const) if (levels.includes(l) && !(l === 'unknown' && level === 'warn') && level !== 'bad') level = l;
  return {
    name: files?.name ?? view?.name ?? undefined, news, hostOld, cut: !!view?.cut, zoneFile, config,
    // 0 is what a mailbox says when it cannot measure its disk
    disk: num(report?.disk_mb) ? { total: num(report?.disk_mb), used: num(report?.used_mb) } : {},
    queued, issues, programmes, level,
  };
}

/** The open pull requests of a mailbox with the part each one changes: branch console/mailbox-<zone>-<segregation>-<part>-<time>. */
export function mailboxPulls(pulls: ConsolePull[] | undefined, zone: string, program: string): Array<ConsolePull & { part: string }> {
  const prefix = `console/mailbox-${zone}-${program}-`;
  return (pulls ?? []).filter(p => !p.merged && p.branch?.startsWith(prefix)).map(p => ({ ...p, part: p.branch.slice(prefix.length).replace(/-[^-]*$/, '') }));
}

/** The address of a page of a mailbox in the console. */
export const mailboxPath = (zone: string, program: string, tab?: string) => `/console/infrastructure/mailboxes/${encodeURIComponent(zone)}/${encodeURIComponent(program)}${tab && tab !== 'overview' ? `/${tab}` : ''}`;

const ip4 = (x: string) => (/^(\d{1,3}\.){3}\d{1,3}$/.test(x) ? x.split('.').reduce((a, b) => a * 256 + Number(b), 0) : undefined);
/** The IPv4 address of the M2M gateway in the public network of its segregation, where the backup servers reach it; undefined when it is not known. */
export function gatewayAddress(seg: ZoneProgram | undefined): string | undefined {
  const inside = (ip: string, cidr: string) => {
    const [net, bits] = cidr.split('/');
    const [a, b, size] = [ip4(ip), ip4(net), 2 ** (32 - Number(bits))];
    return a !== undefined && b !== undefined && Math.floor(a / size) === Math.floor(b / size);
  };
  const nets = (seg?.networks ?? []).filter(n => n.role === 'public' && n.cidr);
  const ips = (seg?.vms ?? []).filter(v => v.component === 'apisix' && v.traffic === 'm2m').flatMap(v => v.ips ?? []);
  return ips.find(ip => nets.some(n => inside(ip, n.cidr)));
}
