/**
 * The administration of an SFTP mailbox (design 2026-12-31): its files are configuration/mailboxes/<zone>-landing/zone.json
 * (the space of each programme) and <programme>.json (its users, channels and archive), in the repository of the host. They
 * are read from git byte by byte, and changed by a pull request for each file. The rules are the ones of mailbox-common, that
 * answer as the library of the host; the host and the VM check again. What comes from the browser is only the edits: the
 * identity of a file, the title and the text of the pull request are made here, and no key is ever in them, only its fingerprint.
 */
import { createHash } from 'node:crypto';
import {
  applyEdits, type Edit, hostText, isMailbox, LIMITS, type MailboxFile, marksBetween, NOT_SHOWN, otherKeys, oversize, parseFile, type Problem, problems, type ProgrammeFile, shown, sizeOf, titleOf, titleStart, type ZoneFile,
} from '@internal/backstage-plugin-mailbox-common';
import { hasPull } from './clusterServers';
import { ChangedError, type ConsolePull, type GitHubFiles, PR_PREFIX, type VmRequest } from './clusterVms';
import type { ZoneView } from './clusterZone';
import { askedBy } from './consolePulls';
import { keyFingerprint } from './jumpLists';

/** Why a change is refused: `code` is for the page, `error` for a person. */
export type MailboxRefusal = {
  error: string;
  /**
   * request: not a request of the page · changed: the file is not the one the page read · pending: a pull request of that
   * file is open · unread: a file that cannot be read · edit: one edit cannot be done (`index`, `problem`) · problems: the
   * result breaks the rules (`problems`, by part) · noSpace: the programme is not in zone.json · noProgramme: it is not of
   * the zone · noMailbox: there is no such VM · noCommit: the commit does not have the file · tooLarge: the files of the
   * mailbox do not fit together in what the host serves · same: nothing changes
   */
  code: 'request' | 'changed' | 'pending' | 'unread' | 'edit' | 'problems' | 'noSpace' | 'noProgramme' | 'noMailbox' | 'noCommit' | 'tooLarge' | 'same';
  status?: number;
  problems?: Record<string, Problem[]>;
  problem?: Problem;
  index?: number;
};
/** The fingerprints of the keys of a file, in the order of its keys. */
export type Fingerprints = { users: Record<string, string[]>; collector?: string };
/**
 * A file of a mailbox in git: rev is its sha. Without `file` it cannot be used (unread), and `problems` says why. digest: the one that
 * the host makes of it, to compare with `parts[x].git` of what it publishes; missing when it is not known.
 */
export type MailboxPart = { file?: MailboxFile; rev: string; digest?: string; unread?: true; problems?: Problem[]; fingerprints?: Fingerprints };
export type MailboxFolder = { dir: string; zone: string; program: string; name?: string; parts: Record<string, MailboxPart> };

/**
 * A commit of main that touched files of a mailbox: `sha` is the one a restore takes, and `now` the parts whose content is the
 * one of git now, and `gone` the ones it deleted. `by` is who asked for it in the console.
 */
export type MailboxVersion = { sha: string; at: string; title: string; by?: string; pull?: { number: number; url: string }; parts: string[]; now: string[]; gone?: string[] };
export type MailboxHistory = { known: false } | { known: true; versions: MailboxVersion[]; cut?: true };
/** What a restore would do: its title, the marks of it, and the lines of its text. base: the rev of the file of now. */
export type RestorePreview = { title: string; marks: string[]; changes: string[]; base: string };
/** What a commit was: the sha of the content it left in each part; none in one that it took out. */
type Past = Omit<MailboxVersion, 'parts' | 'now' | 'gone'> & { left: Array<[part: string, sha: string | undefined]> };

/** parsed: also of a file that is refused, for the rules that look at all of them; file: only of one that is good by itself. */
type Part = { path: string; raw: Buffer; sha: string; digest?: string; parsed?: MailboxFile; file?: MailboxFile; own: Problem[] };
type Folder = Map<string, Part>;
/** The files of a mailbox, and the list of all that its folder has. */
type Look = { folder: Folder; list: Array<{ path: string; sha: string }> };
type Id = { zone: string; program: string; part: string };
/** The new content of a file, and what its pull request says. */
type Made = { text: string; raw?: Buffer; cut?: boolean; title: (after: MailboxFile) => string; fields?: Record<string, unknown> };

const ZONE = 'zone';
/** The names of the host: a folder is <zone>-landing, and a file <part>.json (mailboxes.py and gateways.py). */
const FOLDER = /^([a-z][a-z0-9]{1,5})-(landing)$/;
const FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
const MAX_EDITS = 100;
/** Of 50 open pull requests. */
const PAGES = 10;
/** The host serves the files of a mailbox in one document of 1 MB at most. The rest is for what it adds: the sources and the Keycloak of each programme. */
const MAX_TOGETHER = 1024 * 1024 - 64 * 1024;
/** GitHub refuses a text over 65,536 characters. */
const MAX_LINES = 50_000;
/** How long the lists of git and of the pull requests are kept for those who read. */
const KEEP_MS = 60_000;
const MAX_VERSIONS = 30;
/** The commits asked for at the same time: each one is two questions to GitHub. */
const TOGETHER = 10;
/** The commits whose past is kept, of all the mailboxes. */
const MAX_PAST = 1000;
/** After this, a commit without a pull request has none: GitHub may take a moment to say it. */
const SETTLED_MS = 3_600_000;

class Refused extends Error {
  constructor(readonly refusal: MailboxRefusal) {
    super(refusal.error);
  }
}
const refuse = (code: MailboxRefusal['code'], error: string, more: Partial<MailboxRefusal> = {}): never => {
  throw new Refused({ code, error, ...more });
};

// ---- the shape of what the browser sends

type Check = (v: unknown) => boolean;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (most: number): Check => v => typeof v === 'string' && v.length > 0 && v.length <= most;
const name = text(64);
/** An RSA key of 16384 bits has 2.8 KB. */
const key = text(8192);
const number: Check = v => typeof v === 'number' && Number.isFinite(v);
const index: Check = v => Number.isSafeInteger(v) && (v as number) >= 0;
const permission: Check = v => v === 'r' || v === 'w' || v === 'rw';
const listOf = (check: Check, most: number): Check => v => Array.isArray(v) && v.length <= most && v.every(check);
const mapOf = (check: Check, most: number): Check => v => isObject(v) && Object.keys(v).length <= most && Object.entries(v).every(([k, x]) => name(k) && check(x));
type Shape = { must: Record<string, Check>; may?: Record<string, Check> };
/** The fields of each edit, and no other. */
const KINDS: Record<Edit['kind'], Shape> = {
  'user.add': { must: { name, keys: listOf(key, 10) }, may: { channels: mapOf(permission, 100) } },
  'user.key.add': { must: { name, key } },
  // the key too: an index alone could take out another one
  'user.key.remove': { must: { name, index, key } },
  'user.remove': { must: { name } },
  'channel.add': { must: { name, quota_mb: number, members: mapOf(permission, 1000) }, may: { max_file_mb: number, keep_hours: number } },
  'channel.change': { must: { name }, may: { quota_mb: number, max_file_mb: number, keep_hours: number } },
  'channel.remove': { must: { name } },
  'member.set': { must: { channel: name, name, permission } },
  'member.remove': { must: { channel: name, name } },
  'archive.set': { must: {}, may: { public_key: text(64 * 1024), collector_key: key, outbox_mb: number, limit_gb: number, keep_days: number } },
  'space.set': { must: { limits_mb: mapOf(number, 200) } },
};
/** A map: "constructor" is not a kind. */
const SHAPES = new Map<unknown, Shape>(Object.entries(KINDS));

/** The edits, when each one has the fields of its kind and nothing else. The values are never repeated in the refusal. */
function editsOf(raw: unknown): Edit[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_EDITS) return refuse('request', `The edits are a list, of 1 to ${MAX_EDITS}.`);
  raw.forEach((edit, i) => {
    const shape = isObject(edit) ? SHAPES.get(edit.kind) : undefined;
    if (!shape) return refuse('request', `Edit ${i + 1} is of no known kind.`);
    const { must, may = {} } = shape;
    const fields = new Map(Object.entries({ ...may, ...must }));
    const has = (f: string) => Object.prototype.hasOwnProperty.call(edit, f);
    if (Object.keys(edit).some(f => f !== 'kind' && !fields.has(f))) refuse('request', `Edit ${i + 1} has a field that is not known.`);
    for (const [f, check] of fields) if (has(f) ? !check(edit[f]) : f in must) refuse('request', `Edit ${i + 1} does not have a good "${f}".`);
    return undefined;
  });
  return raw as Edit[];
}

function requestOf(raw: Record<string, unknown>): Id & { base: string } {
  const { zone, program, part, base = '' } = raw;
  if (typeof zone !== 'string' || typeof program !== 'string' || !isMailbox(zone, program)) return refuse('request', 'There is no such mailbox.');
  if (typeof part !== 'string' || part.length > 32 || !FILE.test(`${part}.json`)) return refuse('request', 'The part is "zone" or the name of a programme.');
  if (typeof base !== 'string' || !/^([0-9a-f]{40})?$/.test(base)) return refuse('request', 'The base is the rev of the file, or empty when there was none.');
  return { zone, program, part, base };
}

// ---- the files

/** A file judged alone, with the names that its folder and its own name say. */
function judge(id: Id, raw: Buffer, cut = false): Pick<Part, 'parsed' | 'file' | 'own'> {
  if (cut) return { own: [{ key: 'file.tooLarge', vars: { most: `${LIMITS.fileBytes / 2 ** 20} MB` } }] };
  const read = parseFile(raw);
  if ('problem' in read) return { own: [read.problem] };
  const parsed = read.file;
  // alone, a programme has no limit: that is seen with zone.json
  const own = (problems({ [id.part]: parsed })[id.part] ?? []).filter(p => p.key !== 'limits.noLimit');
  if (!own.length) for (const where of ['zone', 'program'] as const) if (parsed[where] !== id[where]) own.push({ key: 'identity.differs', vars: { where } });
  return own.length ? { parsed, own } : { parsed, file: parsed, own };
}

/** The digest of a file as the host makes it. */
function digestOf(raw: Buffer, cut?: boolean): string | undefined {
  const written = cut ? undefined : hostText(raw);
  return written === undefined ? undefined : createHash('sha256').update(written).digest('hex');
}

/** What the rules say of all the files; a part without problems is not there. */
function together(files: Iterable<[string, MailboxFile | undefined]>): Record<string, Problem[]> {
  return problems(Object.fromEntries([...files].flatMap(([part, file]) => (file ? [[part, file]] : []))));
}

const own = <T>(obj: Record<string, T> | undefined, k: string): T | undefined => (obj && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined);
const limitsOf = (file: MailboxFile | undefined) => (file as ZoneFile | undefined)?.limits_mb ?? {};

function fingerprints(file: ProgrammeFile): Fingerprints {
  return {
    users: Object.fromEntries(Object.entries(file.users ?? {}).map(([u, { keys }]) => [u, keys.map(keyFingerprint)])),
    ...(file.archive ? { collector: keyFingerprint(file.archive.collector_key) } : {}),
  };
}

/**
 * The file for who only reads: each key is its fingerprint. A key is public, but its comment often names a person and a
 * computer, and an OpenPGP key has a name and an address: nobody needs them to see who may enter. Who may change the file
 * gets it whole, because the page checks a change with the same rules, and those need the keys.
 */
function withoutKeys(file: MailboxFile): MailboxFile {
  if (file.part === ZONE) return file;
  const f = file as ProgrammeFile;
  const prints = fingerprints(f);
  return {
    ...f,
    ...(f.users ? { users: Object.fromEntries(Object.keys(f.users).map(u => [u, { keys: own(prints.users, u)! }])) } : {}),
    ...(f.archive ? { archive: { ...f.archive, public_key: NOT_SHOWN, collector_key: prints.collector! } } : {}),
  };
}

function folderView(dir: string, zone: string, program: string, folder: Folder, whole: boolean): MailboxFolder {
  const found = together([...folder].map(([part, p]) => [part, p.parsed]));
  const blind = folder.has(ZONE) && !folder.get(ZONE)!.file;
  const parts = [...folder].map(([part, p]): [string, MailboxPart] => {
    const digest = p.digest ? { digest: p.digest } : {};
    if (!p.file) return [part, { rev: p.sha, ...digest, unread: true, problems: p.own }];
    // with a zone.json that cannot be read, nobody knows whether the programme has a limit
    const large = oversize(p.file);
    const list = [...(own(found, part) ?? []).filter(x => !(blind && x.key === 'limits.noLimit')), ...(large ? [large] : [])];
    return [part, {
      file: whole ? p.file : withoutKeys(p.file), rev: p.sha, ...digest,
      ...(list.length ? { problems: list } : {}),
      ...(part === ZONE ? {} : { fingerprints: fingerprints(p.file as ProgrammeFile) }),
    }];
  });
  const named = folder.get(ZONE)?.file ?? [...folder.values()].find(p => p.file)?.file;
  return { dir, zone, program, ...(named ? { name: named.name } : {}), parts: Object.fromEntries(parts) };
}

// ---- the text of the pull request: only of files that the rules accept, so their names are good

const DOES = { r: 'takes', w: 'sends', rw: 'sends and takes' };
const NUMBERS: Array<[string, string]> = [['quota_mb', 'space (MB)'], ['max_file_mb', 'largest file (MB)'], ['keep_hours', 'hours kept'], ['outbox_mb', 'outbox (MB)'], ['limit_gb', 'archive (GB)'], ['keep_days', 'days kept']];
const numbers = (what: string, before: object | undefined, after: object) =>
  NUMBERS.flatMap(([f, label]) => {
    const [was, is] = [own(before as Record<string, number>, f), own(after as Record<string, number>, f)];
    return was === is ? [] : [`- ${what}, ${label}: ${was ?? 'not set'} → ${is ?? 'not set'}`];
  });

/** What changes, line by line: first who can enter, the users and all the keys. */
function changesOf(before: MailboxFile | undefined, after: MailboxFile): string[] {
  const lines: string[] = [];
  if (before && before.name !== after.name) lines.push(`- Name of the VM: \`${before.name}\` → \`${after.name}\``);
  if (after.part === ZONE) {
    const [was, is] = [limitsOf(before), limitsOf(after)];
    for (const [p, mb] of Object.entries(is)) {
      const old = own(was, p);
      if (old === undefined) lines.push(`- Space of \`${p}\`: ${mb} MB (new)`);
      else if (old !== mb) lines.push(`- Space of \`${p}\`: ${old} MB → ${mb} MB`);
    }
    return lines;
  }
  const [was, is] = [(before ?? {}) as Partial<ProgrammeFile>, after as ProgrammeFile];
  for (const [u, { keys }] of Object.entries(is.users ?? {})) {
    const old = own(was.users, u);
    if (!old) lines.push(`- New user \`${u}\`: ${keys.map(keyFingerprint).join(', ')}`);
    else {
      for (const k of keys) if (!old.keys.includes(k)) lines.push(`- Key of \`${u}\` added: ${keyFingerprint(k)}`);
      for (const k of old.keys) if (!keys.includes(k)) lines.push(`- Key of \`${u}\` removed: ${keyFingerprint(k)}`);
    }
  }
  for (const [u, { keys }] of Object.entries(was.users ?? {})) if (!own(is.users, u)) lines.push(`- User \`${u}\` removed: ${keys.map(keyFingerprint).join(', ')}`);
  if (is.archive) {
    const digest = (armored: string | undefined) => (armored === undefined ? 'none' : createHash('sha256').update(armored).digest('hex'));
    if (was.archive?.public_key !== is.archive.public_key) lines.push(`- Archive, SHA256 of the text of the OpenPGP key: ${digest(was.archive?.public_key)} → ${digest(is.archive.public_key)}`);
    if (was.archive?.collector_key !== is.archive.collector_key) lines.push(`- Archive, key of the backup server: ${was.archive ? keyFingerprint(was.archive.collector_key) : 'none'} → ${keyFingerprint(is.archive.collector_key)}`);
  }
  for (const [c, channel] of Object.entries(is.channels ?? {})) {
    const old = own(was.channels, c);
    if (!old) lines.push(`- New channel \`${c}\``);
    lines.push(...numbers(`Channel \`${c}\``, old, channel));
    for (const [m, may] of Object.entries(channel.members)) if (own(old?.members, m) !== may) lines.push(`- \`${m}\` ${DOES[may]} in \`${c}\``);
    for (const m of Object.keys(old?.members ?? {})) if (!own(channel.members, m)) lines.push(`- \`${m}\` is not in \`${c}\` any more`);
  }
  for (const c of Object.keys(was.channels ?? {})) if (!own(is.channels, c)) lines.push(`- Channel \`${c}\` removed`);
  if (is.archive) lines.push(...numbers('Archive', was.archive, is.archive));
  else if (was.archive) lines.push('- Archive removed');
  return lines;
}

/** The lines that fit in the text of a pull request, and how many more there are. */
function fitting(lines: string[]): string[] {
  let size = 0;
  const fit = lines.findIndex(l => (size += l.length + 1) > MAX_LINES);
  if (fit < 0) return lines;
  return [...lines.slice(0, fit), '', `This list is cut: ${lines.length - fit} more changes are in the file of this pull request.`];
}

/** The content of a file without the order of its fields and lists, to compare two. */
const sorted = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(x => JSON.stringify(sorted(x))).sort();
  return isObject(v) ? Object.entries(v).map(([k, x]) => JSON.stringify([k, sorted(x)])).sort() : v;
};

/** When two files differ and there is no line for it: nobody must take it for nothing. */
const unlisted = (before: MailboxFile | undefined, after: MailboxFile) =>
  before && JSON.stringify(sorted(before)) === JSON.stringify(sorted(after)) ? 'Only the order of the file changes.' : 'The file differs in something that is not listed here.';

/** What the pull request says that changes, line by line; a preview says the same. */
function told(now: Part | undefined, after: MailboxFile): string[] {
  const why = now && !now.file ? ['The file of now cannot be read, so all of the new one is listed.', ''] : [];
  const large = oversize(after);
  if (large) why.push(`The file is still over ${large.vars!.most} as the host writes it, so the host will refuse it and go on with its last good one: it has to be made smaller.`, '');
  const lines = changesOf(now?.file, after);
  return [...why, ...(lines.length ? fitting(lines) : [unlisted(now?.file, after)])];
}

/** The marks that titleStart puts before a title. */
const marksOf = (title: string) => [...(/^(?:\[[a-z ]+\] )*/.exec(title)?.[0] ?? '').matchAll(/\[([a-z ]+)\]/g)].map(m => m[1]);

/** The title of a file that comes back, with the marks of titleOf: what somebody can do again. */
function restoreTitle(commit: string, before: MailboxFile | undefined, after: MailboxFile): string {
  return `${titleStart(marksBetween(before, after, otherKeys(before, after)), after.part, after)}Restore the file of ${commit.slice(0, 7)}`;
}

/** The other open pull requests of the mailbox: each one was checked without them. */
function otherPulls(pulls: ConsolePull[], id: Id): string {
  const prefix = `${PR_PREFIX}mailbox-${id.zone}-${id.program}-`;
  const others = pulls.flatMap(p => {
    const part = p.branch.startsWith(prefix) ? p.branch.slice(prefix.length).replace(/-[0-9a-z]+$/, '') : '';
    return FILE.test(`${part}.json`) ? [`#${p.number} (${part})`] : [];
  });
  if (!others.length) return '';
  return `\nOther changes of this mailbox are open: ${others.slice(0, 20).join(', ')}${others.length > 20 ? ` and ${others.length - 20} more` : ''}. Each one is good alone, and together the host may refuse them.\n`;
}

/** Which mailbox a page asks for, and which programme and days: undefined when it is not one that can exist. */
export function askedMailbox(params: Record<string, unknown>, query: Record<string, unknown>): { zone: string; program: string; programme?: string; days: 1 | 7 } | undefined {
  const { zone, program } = params;
  const { programme, days = '1' } = query;
  if (typeof zone !== 'string' || typeof program !== 'string' || !isMailbox(zone, program)) return undefined;
  if (programme !== undefined && (typeof programme !== 'string' || programme.length > 32 || programme === ZONE || !FILE.test(`${programme}.json`))) return undefined;
  if (days !== '1' && days !== '7') return undefined;
  return { zone, program, ...(programme === undefined ? {} : { programme }), days: days === '7' ? 7 : 1 };
}

/** The branch of the change of a file, without its start and its end. */
const slugOf = (id: Id) => `mailbox-${id.zone}-${id.program}-${id.part}`;
const waiting = (id: Id) => `There is already a change of ${id.part} in the mailbox of ${id.zone}/${id.program} waiting: finish or cancel it first.`;

// ---- reading and changing

export class MailboxAdmin {
  /** The content of each file by its sha, which never changes: a page that reads every minute asks only for the lists. */
  private kept = new Map<string, Buffer>();
  /** The files with a request being answered now: two together would both see no pull request open. */
  private busy = new Set<string>();
  /** What the readers share: the files and the open pull requests, each one with when it was asked. A failure is not kept. */
  private shared = new Map<string, { at: number; value: Promise<unknown> }>();
  /** What each commit was, by folder and sha: it does not change. */
  private past = new Map<string, Past>();

  constructor(
    private readonly repo: GitHubFiles,
    private readonly dir: string,
    private readonly readZone: () => Promise<ZoneView | undefined>,
    private readonly readVms: () => Promise<VmRequest[]>,
    private readonly body: (fields: Record<string, unknown>, user: string) => string,
  ) {}

  /** What is asked once a minute for all the readers. */
  private once<T>(what: string, ask: () => Promise<T>): Promise<T> {
    const hit = this.shared.get(what);
    if (hit && Date.now() - hit.at < KEEP_MS) return hit.value as Promise<T>;
    const mine = { at: Date.now(), value: ask() };
    this.shared.set(what, mine);
    mine.value.catch(() => {
      if (this.shared.get(what) === mine) this.shared.delete(what);
    });
    return mine.value;
  }

  /** The next reader asks GitHub again: after a change, done or refused, or a cancel. What is on its way now is not kept. */
  forget() {
    this.shared.clear();
  }

  private async look(zone: string, program: string): Promise<Look> {
    const list = await this.repo.list(`${this.dir}/${zone}-${program}`);
    const files = list.filter(f => FILE.test(f.name));
    const read = await Promise.all(files.map(async (f): Promise<[string, Part] | undefined> => {
      const kept = this.kept.get(f.sha);
      const got = kept ? { raw: kept, sha: f.sha, cut: false } : await this.repo.read(f.path);
      if (!got) return undefined; // deleted since the list was read
      if (!got.cut) this.kept.set(got.sha, got.raw);
      const part = f.name.slice(0, -'.json'.length);
      return [part, { path: f.path, raw: got.raw, sha: got.sha, digest: digestOf(got.raw, got.cut), ...judge({ zone, program, part }, got.raw, got.cut) }];
    }));
    // with the sha of what was read: when it is not the one of the list, it is the newer
    return { folder: new Map(read.filter((x): x is [string, Part] => !!x)), list };
  }

  /** The open pull requests of the mailboxes, at most a minute old. */
  async pulls(): Promise<ConsolePull[]> {
    return (await this.once('pulls', () => this.repo.openPulls(PAGES))).filter(p => p.branch.startsWith(`${PR_PREFIX}mailbox-`));
  }

  /** Every mailbox with files in git, at most a minute old. whole: with its keys, for who may change them. */
  async read(whole: boolean): Promise<MailboxFolder[]> {
    return (await this.once('folders', () => this.folders())).map(f => folderView(f.dir, f.zone, f.program, f.files, whole));
  }

  /**
   * A mailbox of git, at most a minute old: its VM, and its programmes, that are the ones with space and the ones with a good
   * file. undefined: there is none. vm: as the console names a component, which is its host name and the one of its agent of
   * Wazuh; missing while no file can be read.
   */
  async box(zone: string, program: string): Promise<{ vm?: string; programmes: string[] } | undefined> {
    const files = (await this.once('folders', () => this.folders())).find(f => f.zone === zone && f.program === program)?.files;
    if (!files) return undefined;
    const good = [...files].filter(([, p]) => p.file);
    const named = files.get(ZONE)?.file?.name ?? good[0]?.[1].file?.name;
    const programmes = new Set([...Object.keys(limitsOf(files.get(ZONE)?.file)), ...good.map(([part]) => part).filter(part => part !== ZONE)]);
    return { ...(named ? { vm: `vm-${zone}-${program}-${named}` } : {}), programmes: [...programmes] };
  }

  private async folders() {
    const dirs = await this.repo.list(this.dir, 'dir');
    // no folder at all: only with the one it goes in is it known that there are no mailboxes
    if (!dirs.length && !(await this.repo.exists(this.dir.split('/').slice(0, -1).join('/')))) throw new Error('the repository of the host cannot be seen (is the token of Backstage still good?)');
    const names = dirs.flatMap(d => {
      const m = FOLDER.exec(d.name);
      return m ? [{ dir: d.name, zone: m[1], program: m[2] }] : [];
    });
    const folders = await Promise.all(names.map(async n => ({ ...n, files: (await this.look(n.zone, n.program)).folder })));
    const now = new Set(folders.flatMap(f => [...f.files.values()].map(p => p.sha)));
    for (const sha of this.kept.keys()) if (!now.has(sha)) this.kept.delete(sha);
    return folders;
  }

  /** The last commits of main that touched the files of a mailbox, newest first, at most a minute old. Throws when GitHub fails. */
  history(zone: string, program: string): Promise<MailboxHistory> {
    const dir = `${this.dir}/${zone}-${program}`;
    return this.once(`history ${dir}`, async () => {
      const [commits, files] = await Promise.all([this.repo.commits(dir, MAX_VERSIONS + 1), this.repo.list(dir)]);
      const now = new Map(files.map(f => [f.path, f.sha]));
      const some = commits.slice(0, MAX_VERSIONS);
      const all: Past[] = [];
      for (let i = 0; i < some.length; i += TOGETHER) all.push(...(await Promise.all(some.slice(i, i + TOGETHER).map(c => this.pastOf(dir, c)))));
      const versions = all.filter(p => p.left.length).map(({ left, ...p }): MailboxVersion => {
        const gone = left.filter(([, sha]) => !sha).map(([part]) => part);
        return {
          ...p, parts: left.map(([part]) => part), now: left.filter(([part, sha]) => sha && now.get(`${dir}/${part}.json`) === sha).map(([part]) => part),
          ...(gone.length ? { gone } : {}),
        };
      });
      const when = (v: MailboxVersion) => Date.parse(v.at) || 0;
      versions.sort((a, b) => when(b) - when(a));
      return { known: true, versions, ...(commits.length > MAX_VERSIONS ? { cut: true as const } : {}) };
    });
  }

  /** The sha stays the one of the commit, not of the merge: only the commit touched the file, and a restore looks at that. */
  private async pastOf(dir: string, c: { sha: string; title: string; at: string }): Promise<Past> {
    const id = `${dir} ${c.sha}`;
    const hit = this.past.get(id);
    if (hit) return hit;
    const [pull, files] = await Promise.all([this.repo.pullOfCommit(c.sha), this.repo.filesOfCommit(c.sha)]);
    const left = new Map<string, string | undefined>();
    const add = (path: string, sha?: string) => {
      const file = path.startsWith(`${dir}/`) ? FILE.exec(path.slice(dir.length + 1)) : null;
      if (file) left.set(file[1], sha ?? left.get(file[1]));
    };
    for (const f of files) {
      if (f.from) add(f.from);
      add(f.path, f.removed ? undefined : f.sha);
    }
    // in another pull request the text may name anybody
    const by = pull?.branch?.startsWith(`${PR_PREFIX}mailbox-`) ? askedBy(pull.body) : undefined;
    const past: Past = {
      sha: c.sha, at: pull?.merged ?? c.at, title: pull?.title ?? c.title,
      ...(by ? { by } : {}), ...(pull ? { pull: { number: pull.number, url: pull.url } } : {}),
      left: [...left].sort(([a], [b]) => (a < b ? -1 : 1)),
    };
    if (pull || Date.now() - Date.parse(c.at) > SETTLED_MS) this.past.set(id, past);
    if (this.past.size > MAX_PAST) this.past.delete(this.past.keys().next().value!);
    return past;
  }

  change(raw: Record<string, unknown>, user: string) {
    return this.ask(raw, () => editsOf(raw.edits), async (id, edits, folder) => {
      const now = folder.get(id.part);
      if (now && !now.file) return refuse('unread', `The file of ${id.part} in git cannot be read, so it cannot be changed here: restore an earlier version, or correct it in git.`);
      const from = now?.file ?? (await this.newFile(id, folder));
      const done = applyEdits(from, edits);
      if ('problem' in done) return refuse('edit', `Edit ${done.index + 1} cannot be done on the file of ${id.part}: ${done.problem.key}.`, done);
      return { text: `${JSON.stringify(done.file, null, 2)}\n`, title: () => titleOf(id.part, edits, from) };
    }, user);
  }

  restore(raw: Record<string, unknown>, user: string) {
    return this.ask(raw, () => this.commitOf(raw), this.fileOf, user);
  }

  /**
   * What `restore` would do with { zone, program, part, commit }, or why it would be refused. It opens nothing, takes no turn and
   * empties nothing that is kept. All is asked anew, the open pull requests too, and the restore looks at it again.
   */
  async preview(raw: Record<string, unknown>): Promise<RestorePreview | MailboxRefusal> {
    try {
      this.repo.assertWritable();
      const { zone, program, part } = requestOf({ ...raw, base: '' });
      const id = { zone, program, part };
      const commit = this.commitOf(raw);
      this.isFree(id, await this.repo.openPulls(PAGES));
      const { folder } = await this.look(zone, program);
      const { title, after } = await this.made(id, commit, folder, this.fileOf);
      const now = folder.get(part);
      return { title, marks: marksOf(title), changes: told(now, after).filter(Boolean), base: now?.sha ?? '' };
    } catch (e) {
      if (e instanceof Refused) return e.refusal;
      throw e;
    }
  }

  private commitOf({ commit }: Record<string, unknown>): string {
    return typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) ? commit : refuse('request', 'The commit is a full sha.');
  }

  /** The file as a commit left it. */
  private fileOf = async (id: Id, commit: string, folder: Folder): Promise<Made> => {
    const path = this.path(id);
    const then = (await this.repo.touched(path, commit)) ? await this.repo.read(path, commit) : undefined;
    if (!then) return refuse('noCommit', `That commit is not one of the main branch that left a file of ${id.part}.`);
    return { text: then.raw.toString('utf8'), raw: then.raw, cut: then.cut, title: after => restoreTitle(commit, folder.get(id.part)?.file, after), fields: { commit } };
  };

  /** One change of a file at a time: none being asked for now, and no pull request open. */
  private isFree(id: Id, pulls: ConsolePull[] = []) {
    const slug = slugOf(id);
    if (this.busy.has(slug) || hasPull(pulls, slug)) refuse('pending', waiting(id), { status: 409 });
  }

  /** The new file, that the rules accept with the ones of now, and the title of its pull request. */
  private async made<T>(id: Id, asked: T, folder: Folder, make: (id: Id, asked: T, folder: Folder) => Promise<Made>) {
    if (id.part !== ZONE) this.needSpace(id, folder);
    const made = await make(id, asked, folder);
    const after = await this.checked(id, folder, made.raw ?? Buffer.from(made.text, 'utf8'), made.cut);
    return { made, after, title: made.title(after) };
  }

  private path = (id: Id) => `${this.dir}/${id.zone}-${id.program}/${id.part}.json`;

  /**
   * What an edit and a restore have in common: the request, one pull request for each file, the file that the page read, the
   * rules, and the pull request. `make` gives the new content.
   */
  private async ask<T>(
    raw: Record<string, unknown>,
    read: () => T,
    make: (id: Id, asked: T, folder: Folder) => Promise<Made>,
    user: string,
  ): Promise<{ message: string; pull: { number: number; url: string } } | MailboxRefusal> {
    let lock: string | undefined;
    try {
      this.repo.assertWritable();
      const { base, ...id } = requestOf(raw);
      const asked = read();
      const slug = slugOf(id);
      this.isFree(id);
      this.busy.add(slug);
      lock = slug;
      const pulls = await this.repo.openPulls(PAGES);
      if (hasPull(pulls, slug)) return refuse('pending', waiting(id), { status: 409 });
      const { folder, list } = await this.look(id.zone, id.program);
      const now = folder.get(id.part);
      if ((now?.sha ?? '') !== base) return refuse('changed', `Somebody changed the file of ${id.part} meanwhile: reload the page.`, { status: 409 });

      const { made, after, title } = await this.made(id, asked, folder, make);
      const fields = { zone: id.zone, program: id.program, part: id.part, ...made.fields };
      const path = this.path(id);
      const shas = new Map([...folder.values()].map(p => [p.path, p.sha]));
      const files = list.map(f => ({ path: f.path, sha: shas.get(f.path) ?? f.sha }));
      const pull = await this.repo.pullRequest(
        slug, title,
        `${this.body(fields, user)}\n${told(now, after).join('\n')}\n${otherPulls(pulls, id)}\nOnce merged, the host checks it and publishes it, and the mailbox takes it from there. It is applied when the mailbox says so, in its page.\n`,
        [{ path, text: made.text }],
        { dir: `${this.dir}/${id.zone}-${id.program}`, files },
      );
      return { message: title, pull };
    } catch (e) {
      if (e instanceof Refused) return e.refusal;
      if (e instanceof ChangedError) return { code: 'changed', status: 409, error: 'Somebody changed the files of the mailbox meanwhile: reload the page.' };
      throw e;
    } finally {
      if (lock) {
        this.busy.delete(lock);
        // also when it was refused: who is told to reload the page must get the files of now
        this.forget();
      }
    }
  }

  /** A programme changes only while zone.json gives it space. */
  private needSpace(id: Id, folder: Folder) {
    const zone = folder.get(ZONE);
    if (zone && !zone.file) refuse('unread', 'The file with the space of the programmes (zone.json) cannot be read in git: correct it first.');
    if (own(limitsOf(zone?.file), id.part) === undefined) refuse('noSpace', `${id.part} has no space in the mailbox of ${id.zone}/${id.program} yet: change the space of the programmes first.`);
  }

  /** The new file, if the rules accept it with all the files of now. */
  private async checked(id: Id, folder: Folder, raw: Buffer, cut?: boolean): Promise<MailboxFile> {
    const now = folder.get(id.part);
    const bad = (found: Record<string, Problem[]>) => {
      const list = Object.entries(found).flatMap(([part, ps]) => ps.map(p => `${part}: ${p.key}${p.vars?.where ? ` (${p.vars.where})` : ''}`));
      return refuse('problems', `The mailbox would not accept the file of ${id.part}: ${list.slice(0, 5).join('; ')}${list.length > 5 ? `; and ${list.length - 5} more` : ''}.`, { problems: found });
    };
    const { file, own: alone } = judge(id, raw, cut);
    if (!file) return bad({ [id.part]: alone });
    if (now?.file && JSON.stringify(now.file) === JSON.stringify(file)) return refuse('same', `Nothing changes in the file of ${id.part}.`);
    // one that is too large already can still be made smaller: that is the way out
    const large = oversize(file);
    if (large && !(now?.file && sizeOf(file) < sizeOf(now.file))) return bad({ [id.part]: [large] });
    if (id.part === ZONE) {
      const fixed = await this.publishedName(id);
      if (fixed !== undefined && fixed !== file.name) return bad({ [ZONE]: [{ key: 'identity.nameFixed', vars: { name: shown(fixed) } }] });
      this.nobodyOut(folder, file);
    }
    await this.ofTheZone(id, folder, file);

    // a file of another part that was bad before does not stop this one, as in the host; one that gets worse does
    const files = [...folder].map(([part, p]): [string, MailboxFile | undefined] => [part, p.parsed]);
    const before = together(files);
    const after = together([...files.filter(([part]) => part !== id.part), [id.part, file]]);
    const said = (part: string) => new Set((own(before, part) ?? []).map(p => JSON.stringify(p)));
    const worse = Object.entries(after).filter(([part, list]) => part === id.part || list.some(p => !said(part).has(JSON.stringify(p))));
    if (worse.length) return bad(Object.fromEntries(worse));

    // in the place of one that is too large the host serves its last good one
    const size = (some: Array<[string, MailboxFile | undefined]>) => some.reduce((sum, [, f]) => sum + (f ? Math.min(sizeOf(f), LIMITS.partBytes) : 0), 0);
    const total = size([...files.filter(([part]) => part !== id.part), [id.part, file]]);
    // one that is too large already can still be made smaller
    if (total > MAX_TOGETHER && total > size(files)) refuse('tooLarge', `The files of the mailbox of ${id.zone}/${id.program} would be too large together: the host serves 1 MB at most.`);
    return file;
  }

  /** The name of the mailbox for the host, which does not let it change while a file of it is published; undefined when none is, or it is not known. */
  private async publishedName({ zone, program }: Id): Promise<string | undefined> {
    const view = await this.readZone().catch(() => undefined);
    const box = view?.mailboxes?.find(m => m.zone === zone && m.program === program);
    return Object.values(box?.parts ?? {}).some(p => p.published) ? box?.name ?? undefined : undefined;
  }

  /** zone.json never puts out a programme of today, and takes no space from one whose use of it is not known. */
  private nobodyOut(folder: Folder, file: MailboxFile) {
    const zone = folder.get(ZONE);
    const [was, is] = [limitsOf(zone?.file), limitsOf(file)];
    // without a zone.json that can be read, the programmes are the ones with a file
    const today = zone?.file ? Object.keys(was) : [...folder.keys()].filter(p => p !== ZONE);
    const out = today.filter(p => own(is, p) === undefined);
    if (out.length) refuse('problems', `The space of ${out.map(shown).join(', ')} is missing: no programme is taken out of a mailbox from the console.`, { problems: { [ZONE]: out.map(p => ({ key: 'edit.programmeMissing', vars: { name: shown(p) } })) } });
    for (const [part, p] of folder) {
      if (part === ZONE || p.file) continue;
      if ((own(is, part) ?? 0) < (own(was, part) ?? 0)) refuse('unread', `The file of ${part} in git cannot be read, so it is not known how much space it uses: do not lower it.`);
    }
  }

  /** A programme that is new here must be one of the zone. While the host has not published the zone nobody knows: the host checks it. */
  private async ofTheZone(id: Id, folder: Folder, file: MailboxFile) {
    const had = limitsOf(folder.get(ZONE)?.file);
    let added = folder.has(id.part) ? [] : [id.part];
    if (id.part === ZONE) added = Object.keys(limitsOf(file)).filter(p => own(had, p) === undefined);
    if (!added.length) return;
    const zone = (await this.readZone().catch(() => undefined))?.catalog?.find(z => z.name === id.zone);
    if (!zone) return;
    const wrong = added.filter(a => !zone.programs.some(p => p.name === a && p.declared && (p.kind ?? 'programme') === 'programme'));
    if (wrong.length) refuse('noProgramme', `${wrong.map(shown).join(', ')} is not a programme of ${id.zone}.`);
  }

  /** The first file of a part, with nothing but its identity: from zone.json, or for zone.json itself from the VM of the mailbox. */
  private async newFile(id: Id, folder: Folder): Promise<MailboxFile> {
    const { part, zone, program } = id;
    if (part !== ZONE) return { part, zone, program, name: folder.get(ZONE)!.file!.name };
    return { part, zone, program, name: await this.vmName(id), limits_mb: {} };
  }

  /**
   * The name of the only SFTPGo VM there: as it was asked in the console, or else as the host sees it. That there is none,
   * or more than one, is said only when both answered: who reads it would make another one.
   */
  private async vmName({ zone, program }: Id): Promise<string> {
    const asked = await this.readVms().then(vms => vms.filter(v => v.component === 'sftpgo' && v.zone === zone && v.program === program).map(v => v.name)).catch(() => undefined);
    const view = await this.readZone().catch(() => undefined);
    const prefix = `vm-${zone}-${program}-`;
    // while OpenNebula does not answer the host, what is missing may exist
    const seen = view && view.opennebula !== false
      ? (view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program)?.vms ?? []).filter(v => v.component === 'sftpgo').map(v => (v.name.startsWith(prefix) ? v.name.slice(prefix.length) : v.name))
      : undefined;
    const names = asked?.length ? asked : seen ?? [];
    if (names.length === 1) return names[0];
    if (!asked || !seen) throw new Error(`It cannot be known now which VM is the mailbox of ${zone}/${program}: try again later.`);
    return refuse('noMailbox', names.length ? `${zone}/${program} has more than one SFTPGo VM: write its first zone.json in git.` : `There is no SFTPGo VM in ${zone}/${program}: create it in Interconnection first.`);
  }
}
