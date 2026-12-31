import {
  applyEdits, COLLECTOR, DEFAULTS, type Edit, type Identity, isName, type MailboxFile, type Member, NOT_SHOWN, oversize, type Parts, type Problem, problems, type ProgrammeFile, room, shown, sizeOf, titleOf, type ZoneFile,
} from '@internal/backstage-plugin-mailbox-common';

/**
 * The changes of an SFTP mailbox, without the screens: the fields of each form and where they start, the edit that comes out,
 * its checks, and what a set of edits changes. The rules are those of mailbox-common, never repeated here: a form makes the
 * edit with whatever is typed, and the rules say what is wrong with it.
 * Sizes are typed in GB and written in MB, and 1 GB is 1000 MB. A field that nobody touched is never written.
 */

/** The archive has three forms for the same edit: its time and space, its public key, and the key of its backup server. */
export type FormKind = Edit['kind'] | 'archive.key' | 'archive.collector';
/** What the form is about: the user, the channel, or the programme that gets space. */
export type Target = { user?: string; channel?: string; programme?: string };
export type Values = Record<string, string>;
export type Vars = Record<string, string | number>;
/** A key and its values; the text is mbf.p.<key>. */
export type FormProblem = { key: string; vars?: Vars };
/** text: as it is; label: the key of a message. */
export type Option = { value: string; text?: string; label?: string };
export type Field = {
  id: string;
  /** key: one line that may be a public key; block: several lines; gb: a size in GB, written in MB */
  type: 'text' | 'key' | 'block' | 'gb' | 'whole' | 'choice';
  label: string; vars?: Vars; help?: string; start: string; options?: Option[]; optional?: boolean;
};
/** What changes, to read: + added, - removed, ~ changed, ! to look at twice. The text is mbf.l.<key>. */
export type Line = { sign: '+' | '-' | '~' | '!'; key: string; vars: Vars };
/** todo: not known yet, because something before it is missing. The text is mbf.c.<key>. */
export type Check = { key: string; vars?: Vars; state: 'ok' | 'bad' | 'warn' | 'todo' };
/** What a form looks at: the files of git, the edits already in the basket, and what it is about. */
export type FormInput = { kind: FormKind; parts: Parts; part: string; edits: Edit[]; target?: Target; identity?: Omit<Identity, 'part'>;
  /** the parts whose file is in git and cannot be read: nothing about them is known */
  unread?: string[];
  /** of the keys of git, in their order */
  fingerprints?: Record<string, string[]>;
};
export type FormModel = {
  /** the texts of the form: its kind, or archive.new when the programme has no archive yet */
  variant: string; vars: Vars; fields: Field[];
  /** what the form is about is not there, or there is nothing to start from: no form */
  gone?: FormProblem;
};
export type Checked = {
  edit: Edit; title: string; marks: string[]; lines: Line[]; checks: Check[];
  byField: Record<string, FormProblem[]>; general: FormProblem[]; blank: string[];
  /** something cannot be undone: mbf.ok.<confirm> has to be accepted */
  confirm?: string;
  /** add: nothing is worse than before; ask: the file that comes out is good */
  canAdd: boolean; canAsk: boolean;
};

// ---- sizes and keys

/** MB as GB, exact: 1024 is 1.024. Nothing for what is not a whole number. */
export function gbText(mb: unknown): string {
  if (!Number.isSafeInteger(mb) || (mb as number) < 0) return '';
  const rest = String((mb as number) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${Math.floor((mb as number) / 1000)}${rest && `.${rest}`}`;
}
/** The MB of a text in GB, with a point or a comma; NaN when it is not one, or has a part of a MB. */
export function mbOf(text: string): number {
  const m = /^(\d{1,12})(?:[.,](\d{1,3}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0')) : NaN;
}
export const sizeText = (mb: number) => (mb < 1000 ? `${mb} MB` : `${gbText(mb)} GB`);
const wholeOf = (text: string) => (/^\d{1,15}$/.test(text.trim()) ? Number(text) : NaN);

/** Any private key, also one that lost its first line: it is never kept nor sent. */
export const isPrivate = (text: string) => /private[\s-]*key|putty-user-key-file|b3BlbnNzaC1rZXktdjE/i.test(text);

/** A public key in a few letters: its type, its end and its comment. */
export function keyName(key: unknown): string {
  if (typeof key !== 'string' || isPrivate(key)) return NOT_SHOWN;
  const [type, base64 = '', ...comment] = key.split(' ');
  // letters that change the order of the text around them are not shown
  const said = comment.join(' ').replace(/[^ -~\u00a1-\u024f]/g, '?').slice(0, 60);
  return `${type.slice(0, 24)} …${base64.slice(-8)}${said && ` ${said}`}`;
}

// ---- the files

type Obj = Record<string, any>;
const obj = (x: unknown): Obj => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : {});
const own = (x: unknown, k: string) => (Object.prototype.hasOwnProperty.call(obj(x), k) ? obj(x)[k] : undefined);

/** The file of a part, or a new one with only its identity; nothing when no file says which mailbox this is. */
export function startFile(parts: Parts, part: string, identity?: Omit<Identity, 'part'>): MailboxFile | undefined {
  const file = own(parts, part);
  if (file) return file;
  const from = identity ?? own(parts, 'zone') ?? Object.values(parts)[0];
  if (!from) return undefined;
  const id = { part, zone: from.zone, program: from.program, name: from.name };
  return part === 'zone' ? { ...id, limits_mb: {} } : id;
}

type Found = { part: string; problem: FormProblem };
const all = (parts: Parts): Found[] => Object.entries(problems(parts)).flatMap(([part, list]) => list.map(problem => ({ part, problem })));
const same = (a: Found, b: Found) => a.part === b.part && a.problem.key === b.problem.key && ['where', 'name', 'channel', 'field'].every(v => a.problem.vars?.[v] === b.problem.vars?.[v]);
/** What was not wrong before. */
const fresh = (now: Found[], before: Found[]) => now.filter(p => !before.some(b => same(p, b)));
/** How much a programme takes, when it is more than the space it has. */
function overOf(parts: Parts, programme: string): FormProblem | undefined {
  const { limit, channels, outbox } = room(parts, programme);
  const total = channels + outbox;
  return limit !== null && total > limit ? { key: 'limits.over', vars: { programme, total, limit } } : undefined;
}
/**
 * The space never goes down for a programme that nobody knows how much it takes; and one that is over it already has to get all
 * that it takes, or stay as it is: the backend refuses anything between.
 */
function notEnough(start: MailboxFile, after: MailboxFile, parts: Parts, unread: string[]): Found[] {
  if (start.part !== 'zone') return [];
  const [was, now] = [start, after].map(f => obj((f as ZoneFile).limits_mb));
  return Object.keys(was).filter(p => own(now, p) !== was[p]).flatMap((p): Found[] => {
    if (unread.includes(p)) return own(now, p) < was[p] ? [{ part: 'zone', problem: { key: 'form.limitUnread', vars: { name: shown(p) } } }] : [];
    const over = overOf({ ...parts, zone: start }, p) && overOf({ ...parts, zone: after }, p);
    return over ? [{ part: p, problem: { key: 'form.needs', vars: { programme: p, least: over.vars!.total } } }] : [];
  });
}
/** One file has a size that the host refuses. An edit that makes it smaller can be sent, because there is no other way out; still: what it is over, then. */
function largeOf(start: MailboxFile, after: MailboxFile): { stops?: Problem; still?: string } {
  const large = oversize(after);
  if (!large) return {};
  return sizeOf(after) < sizeOf(start) ? { still: String(large.vars!.most) } : { stops: large };
}
/** What stops a pull request for one part: all that is wrong in it, and what it breaks in the others. */
function blocking(before: Parts, start: MailboxFile, file: MailboxFile, unread: string[]): Found[] {
  const { part } = start;
  const after = { ...before, [part]: file };
  const now = all(after);
  const mine = now.filter(p => p.part === part);
  const twice = mine.some(p => p.problem.key === 'key.otherProgramme');
  const found = [...mine, ...fresh(now.filter(p => p.part !== part), all(before)).filter(p => !(twice && p.problem.key === 'key.otherProgramme'))];
  const { stops } = largeOf(start, file);
  return [...found, ...(stops ? [{ part, problem: stops }] : []), ...notEnough(start, file, before, unread)];
}

// ---- what changes

const members = (channel: unknown) => Object.entries(obj(obj(channel).members)).filter(([, p]) => ['r', 'w', 'rw'].includes(p as string)) as Array<[string, Member]>;
const sendsIn = (file: MailboxFile, user: string) => Object.entries(obj((file as ProgrammeFile).channels)).filter(([, c]) => members(c).some(([m, p]) => m === user && p !== 'r')).map(([c]) => c);
const size = (mb: unknown) => (Number.isSafeInteger(mb) ? sizeText(mb as number) : '—');
const plain = (n: unknown) => (typeof n === 'number' ? n : '—');

/** One hour, one day: the text is another one. */
const one = (key: string, n: unknown) => (n === 1 ? `${key}.one` : key);

function moved(key: string, was: unknown, now: unknown, show: (x: unknown) => string | number, vars: Vars = {}): Line[] {
  return was === now ? [] : [{ sign: '~', key, vars: { ...vars, was: show(was), now: show(now) } }];
}

function userLines(before: MailboxFile, after: MailboxFile): Line[] {
  const [was, now] = [before, after].map(f => obj((f as ProgrammeFile).users));
  const keys = (users: Obj, name: string): unknown[] => { const list = obj(own(users, name)).keys; return Array.isArray(list) ? list : []; };
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((name): Line[] => {
    if (!own(now, name)) return [{ sign: '-', key: 'user.gone', vars: { name } }];
    const added = keys(now, name).filter(k => !keys(was, name).includes(k));
    const gone = keys(was, name).filter(k => !keys(now, name).includes(k));
    const channels = own(was, name) ? sendsIn(after, name) : [];
    return [
      ...(own(was, name) ? [] : [{ sign: '+', key: 'user.new', vars: { name } } as Line]),
      ...added.map((k): Line => ({ sign: '+', key: 'key.new', vars: { name, key: keyName(k) } })),
      // the title does not mark it: a new key lets somebody new do all that the user can
      ...(added.length && channels.length ? [{ sign: '!', key: 'key.canSend', vars: { name, channels: channels.join(', ') } } as Line] : []),
      ...gone.map((k): Line => ({ sign: '-', key: 'key.gone', vars: { name, key: keyName(k) } })),
    ];
  });
}

function channelLines(before: MailboxFile, after: MailboxFile): Line[] {
  const [was, now] = [before, after].map(f => obj((f as ProgrammeFile).channels));
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((channel): Line[] => {
    const [a, b] = [own(was, channel), own(now, channel)];
    if (!b) return [{ sign: '-', key: 'channel.gone', vars: { channel } }];
    const file = (c: Obj) => c.max_file_mb ?? DEFAULTS.max_file_mb;
    const hours = (c: Obj) => c.keep_hours ?? DEFAULTS.keep_hours;
    const [old, next] = [new Map(members(a)), new Map(members(b))];
    return [
      ...(a
        ? [...moved('channel.quota', a.quota_mb, b.quota_mb, size, { channel }), ...moved('channel.file', file(a), file(b), plain, { channel }), ...moved(one('channel.hours', hours(b)), hours(a), hours(b), plain, { channel })]
        : [{ sign: '+', key: one('channel.new', hours(b)), vars: { channel, size: size(b.quota_mb), file: plain(file(b)), hours: plain(hours(b)) } } as Line]),
      ...[...next].filter(([m, p]) => old.get(m) !== p).map(([name, p]): Line => ({ sign: old.has(name) ? '~' : '+', key: `member.${old.has(name) ? 'now' : 'new'}.${p}`, vars: { name, channel } })),
      ...[...old].filter(([m]) => !next.has(m)).map(([name]): Line => ({ sign: '-', key: 'member.gone', vars: { name, channel } })),
    ];
  });
}

function archiveLines(before: MailboxFile, after: MailboxFile): Line[] {
  const [a, b] = [before, after].map(f => (f as ProgrammeFile).archive);
  if (!b) return [];
  const days = (x: Obj) => x.keep_days ?? DEFAULTS.keep_days;
  if (!a) return [{ sign: '+', key: one('archive.new', days(b)), vars: { days: plain(days(b)), limit: plain(b.limit_gb), outbox: size(b.outbox_mb) } }];
  return [
    ...(a.public_key === b.public_key ? [] : [{ sign: '~', key: 'archive.key', vars: {} } as Line]),
    ...moved('archive.collector', a.collector_key, b.collector_key, keyName),
    ...moved(one('archive.days', days(b)), days(a), days(b), plain),
    ...moved('archive.limit', a.limit_gb, b.limit_gb, plain),
    ...moved('archive.outbox', a.outbox_mb, b.outbox_mb, size),
  ];
}

function spaceLines(before: MailboxFile, after: MailboxFile): Line[] {
  const [was, now] = [before, after].map(f => obj((f as ZoneFile).limits_mb));
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap(programme =>
    own(was, programme) === undefined ? [{ sign: '+', key: 'limit.new', vars: { programme, size: size(own(now, programme)) } } as Line] : moved('limit', own(was, programme), own(now, programme), size, { programme }),
  );
}

/** What is not the same in two versions of a file, by what it means: a default that is now written changes nothing. */
export const linesOf = (before: MailboxFile, after: MailboxFile): Line[] => [userLines, channelLines, archiveLines, spaceLines].flatMap(f => f(before, after));

// ---- the edits of a basket

/** What an edit does, for a heading: mbf.d.<key>. */
export function editName(edit: Edit): { key: string; vars: Vars } {
  const e = edit as Edit & { name?: string; channel?: string };
  return { key: edit.kind, vars: { name: e.name ?? '', channel: e.channel ?? '' } };
}

/** The edits again, one by one, over another file: the place of a key is looked for by the key, and what cannot be done is lost. */
function replay(file: MailboxFile, edits: Edit[]): { edits: Edit[]; lost: Edit[] } {
  const kept: Edit[] = [];
  const lost: Edit[] = [];
  let now = file;
  for (const e of edits) {
    const edit = e.kind === 'user.key.remove' && e.key !== undefined ? { ...e, index: (obj(own((now as ProgrammeFile).users, e.name)).keys ?? []).indexOf(e.key) } : e;
    const done = applyEdits(now, [edit]);
    if ('file' in done) {
      now = done.file;
      kept.push(edit);
    } else lost.push(e);
  }
  return { edits: kept, lost };
}

/** The basket without one of its edits, and without those after it that needed it. */
export function takeOut(file: MailboxFile, edits: Edit[], index: number) {
  return replay(file, edits.filter((_, i) => i !== index));
}

/**
 * The edits made over a file, over the one that git has now. Of the space, only the programmes that the person changed.
 * sooner: the channels where files would now be deleted sooner than in the file of now, to accept it again.
 */
export function rebase(old: MailboxFile, next: MailboxFile, edits: Edit[]) {
  const was = obj((old as ZoneFile).limits_mb);
  const done = replay(next, edits.map(e => {
    if (e.kind !== 'space.set') return e;
    const mine = Object.entries(e.limits_mb).filter(([p, mb]) => own(was, p) !== mb);
    return { ...e, limits_mb: { ...(next as ZoneFile).limits_mb, ...Object.fromEntries(mine) } };
  }));
  const after = applyEdits(next, done.edits);
  const hours = (file: MailboxFile, c: string) => obj(own((file as ProgrammeFile).channels, c)).keep_hours ?? DEFAULTS.keep_hours;
  const both = 'file' in after ? Object.keys(obj((after.file as ProgrammeFile).channels)).filter(c => own((next as ProgrammeFile).channels, c)) : [];
  return { ...done, sooner: 'file' in after ? both.filter(c => hours(after.file, c) < hours(next, c)) : [] };
}

/** A problem of another part says of which one. */
const said = ({ part, problem }: Found, mine: string): FormProblem => (part === mine ? problem : { key: problem.key, vars: { ...problem.vars, part } });

/** The most edits that the backend takes in one pull request. */
const MOST_EDITS = 100;

/** What a reviewer must not miss: the marks that titleOf puts before a title. */
export const MARKS = ['new programme', 'new user', 'new key', 'can send', 'can take', 'archive key'];
export const marksOf = (title: string) => MARKS.filter(m => (/^(\[[a-z ]+\] )*/.exec(title)?.[0] ?? '').includes(`[${m}]`));

/** The marks of a title, for their texts: the first key of an archive is not another key. */
const marksIn = (title: string, start?: MailboxFile) => marksOf(title).map(m => (m === 'archive key' && !(start as ProgrammeFile | undefined)?.archive ? 'archive first' : m));

/** A pull request before it is asked for: its title, what each edit changes, and what stops it. */
export type Review = { title: string; marks: string[]; items: Array<{ edit: Edit; lines: Line[] }>; problems: FormProblem[]; /** the edit that cannot be done */ failed?: number; changes: boolean; /** it gets smaller, and the host still refuses it because it is over this */ still?: string };
export function reviewOf(parts: Parts, part: string, edits: Edit[], identity?: Omit<Identity, 'part'>, unread: string[] = []): Review {
  const start = startFile(parts, part, identity);
  const title = edits.length ? titleOf(part, edits, start) : '';
  const marks = marksIn(title, start);
  if (!start) return { title, marks, items: edits.map(edit => ({ edit, lines: [] })), problems: [{ key: 'form.noIdentity' }], changes: false };
  let now = start;
  let failed: number | undefined;
  let stop: Problem | undefined;
  const items = edits.map((edit, i) => {
    if (failed !== undefined) return { edit, lines: [] };
    const done = applyEdits(now, [edit]);
    if ('problem' in done) {
      failed = i;
      stop = done.problem;
      return { edit, lines: [] };
    }
    const lines = linesOf(now, done.file);
    now = done.file;
    return { edit, lines };
  });
  const found: FormProblem[] = stop ? [stop] : blocking(parts, start, now, unread).map(p => said(p, part));
  if (edits.length > MOST_EDITS) found.push({ key: 'form.tooManyEdits', vars: { most: MOST_EDITS } });
  return { title, marks, items, problems: found, failed, changes: failed === undefined && linesOf(start, now).length > 0, still: failed === undefined ? largeOf(start, now).still : undefined };
}

// ---- the forms

const CAN: Option[] = (['r', 'w', 'rw'] as const).map(value => ({ value, label: `mbf.can.${value}` }));
const plainOptions = (names: string[]): Option[] => names.map(value => ({ value, text: value }));
const num = (n: unknown) => (typeof n === 'number' ? String(n) : '');
const numbers = (c?: Obj): Field[] => [
  { id: 'quota_mb', type: 'gb', label: 'quota_mb', help: 'quota_mb', start: gbText(c?.quota_mb) },
  { id: 'max_file_mb', type: 'whole', label: 'max_file_mb', help: 'max_file_mb', start: num(c?.max_file_mb ?? DEFAULTS.max_file_mb) },
  { id: 'keep_hours', type: 'whole', label: 'keep_hours', help: 'keep_hours', start: num(c?.keep_hours ?? DEFAULTS.keep_hours) },
];
const sshField = (id: string, help: string): Field => ({ id, type: 'key', label: id, help, start: '' });

function fieldsOf(kind: FormKind, file: MailboxFile, parts: Parts, target: Target, print: (key: string) => string, unread: string[]): Field[] {
  const data = file as ProgrammeFile;
  const users = Object.keys(obj(data.users));
  const channel = own(data.channels, target.channel ?? '');
  const who: Option[] = [{ value: '', label: 'mbf.nobody' }, ...plainOptions(users)];
  switch (kind) {
    case 'user.add':
      return [
        { id: 'name', type: 'text', label: 'user', help: 'user', start: '' },
        sshField('key', 'key'),
        { id: 'channel', type: 'choice', label: 'channel', help: 'channel', start: '', optional: true, options: [{ value: '', label: 'mbf.noChannel' }, ...plainOptions(Object.keys(obj(data.channels)))] },
        { id: 'permission', type: 'choice', label: 'permission', start: 'r', options: CAN },
      ];
    case 'user.key.add':
      return [sshField('key', 'key')];
    case 'user.key.remove': {
      const keys: string[] = obj(own(data.users, target.user ?? '')).keys ?? [];
      return [{ id: 'key', type: 'choice', label: 'oldKey', start: '', options: [{ value: '', label: 'mbf.choose' }, ...keys.map(k => ({ value: k, text: `${keyName(k)}${print(k)}` }))] }];
    }
    case 'channel.add':
      return [
        { id: 'name', type: 'text', label: 'newChannel', help: 'newChannel', start: '' },
        ...numbers(),
        { id: 'sender', type: 'choice', label: 'sender', help: 'sender', start: '', optional: true, options: who },
        { id: 'taker', type: 'choice', label: 'taker', start: '', optional: true, options: who },
      ];
    case 'channel.change':
      return numbers(channel);
    case 'member.set': {
      const now = own(obj(channel).members, target.user ?? '');
      const free = users.filter(u => own(obj(channel).members, u) === undefined);
      return [
        ...(target.user ? [] : [{ id: 'user', type: 'choice', label: 'member', help: 'member', start: '', options: [{ value: '', label: 'mbf.choose' }, ...plainOptions(free)] } as Field]),
        { id: 'permission', type: 'choice', label: 'permission', start: CAN.some(c => c.value === now) ? now : 'r', options: CAN },
      ];
    }
    case 'archive.set': {
      const a = obj(data.archive);
      return [
        ...(data.archive ? [] : [{ id: 'public_key', type: 'block', label: 'public_key', help: 'public_key', start: '' } as Field, sshField('collector_key', 'collector_key')]),
        { id: 'keep_days', type: 'whole', label: 'keep_days', help: 'keep_days', start: num(a.keep_days ?? DEFAULTS.keep_days) },
        { id: 'limit_gb', type: 'whole', label: 'limit_gb', help: 'limit_gb', start: num(a.limit_gb) },
        { id: 'outbox_mb', type: 'gb', label: 'outbox_mb', help: 'outbox_mb', start: gbText(a.outbox_mb) },
      ];
    }
    case 'archive.key':
      return [{ id: 'public_key', type: 'block', label: 'public_key', help: 'public_key', start: '' }];
    case 'archive.collector':
      return [sshField('collector_key', 'collector_key')];
    case 'space.set': {
      const limits = obj((file as ZoneFile).limits_mb);
      const given = (p: string) => { const { channels, outbox } = room(parts, p); return sizeText(channels + outbox); };
      const without = [...new Set([...Object.keys(parts), ...unread])].filter(p => p !== 'zone' && own(limits, p) === undefined);
      const asked = target.programme && own(limits, target.programme) === undefined && !without.includes(target.programme) ? target.programme : '';
      return [
        ...Object.keys(limits).map((p): Field => ({ id: `limit:${p}`, type: 'gb', label: 'limit', vars: { programme: p, given: given(p) }, help: unread.includes(p) ? 'limitUnread' : 'limit', start: gbText(limits[p]) })),
        ...without.map((p): Field => ({ id: `limit:${p}`, type: 'gb', label: 'limit', vars: { programme: p, given: given(p) }, help: unread.includes(p) ? 'limitUnread' : 'limitNone', start: '', optional: true })),
        { id: 'programme', type: 'text', label: 'programme', help: 'programme', start: asked, optional: true },
        { id: 'programme_mb', type: 'gb', label: 'programme_mb', start: '', optional: true },
      ];
    }
    default:
      return [];
  }
}

function goneOf(kind: FormKind, file: MailboxFile, target: Target): FormProblem | undefined {
  const data = file as ProgrammeFile;
  const { user = '', channel = '' } = target;
  const needsUser = ['user.key.add', 'user.key.remove', 'user.remove', 'member.remove'].includes(kind) || (kind === 'member.set' && target.user !== undefined);
  const needsChannel = ['channel.change', 'channel.remove', 'member.set', 'member.remove'].includes(kind);
  if ((kind === 'space.set') !== (file.part === 'zone')) return { key: 'edit.wrongFile' };
  if (needsUser && !own(data.users, user)) return { key: 'edit.noUser', vars: { name: shown(user) } };
  if (needsChannel && !own(data.channels, channel)) return { key: 'edit.noChannel', vars: { name: shown(channel) } };
  if (kind === 'member.remove' && !own(own(data.channels, channel).members, user)) return { key: 'edit.noMember', vars: { name: shown(user) } };
  if ((kind === 'archive.key' || kind === 'archive.collector') && !data.archive) return { key: 'form.noArchive' };
  return undefined;
}

/** The files of some parts, for a sentence. */
export const fileNames = (parts: string[]) => parts.map(p => `${p}.json`).join(', ');

type Ready = FormModel & { file?: MailboxFile; start?: MailboxFile; parts: Parts };
function open({ kind, parts, part, edits, target = {}, identity, unread = [], fingerprints }: FormInput): Ready {
  const vars: Vars = { part, name: target.user ?? '', channel: target.channel ?? '' };
  const start = startFile(parts, part, identity);
  const none = (gone: FormProblem): Ready => ({ variant: kind, vars, fields: [], gone, parts });
  const bad = unread.filter(p => p === part || p === 'zone');
  if (bad.length) return none({ key: 'form.unread', vars: { files: fileNames(bad) } });
  if (!start) return none({ key: 'form.noIdentity' });
  const done = applyEdits(start, edits);
  if ('problem' in done) return none(done.problem);
  const { file } = done;
  const gone = goneOf(kind, file, target);
  if (gone) return none(gone);
  const now = edits.length ? { ...parts, [part]: file } : parts;
  const variant = kind === 'archive.set' && !(file as ProgrammeFile).archive ? 'archive.new' : kind;
  const user = target.user ?? '';
  const print = (key: string) => {
    const found = own(fingerprints, user)?.[(obj(own((start as ProgrammeFile).users, user)).keys ?? []).indexOf(key)];
    return found ? ` · ${found}` : '';
  };
  return { variant, vars, fields: fieldsOf(kind, file, now, target, print, unread), file, start, parts: now };
}

/** The form of a change: its fields and where they start, over git and the edits of the basket. */
export function formOf(input: FormInput): FormModel {
  const { variant, vars, fields, gone } = open(input);
  return { variant, vars, fields, gone };
}

/** The edit that the form makes, right or wrong. v: every field; a number is only in it when it is not the one of the file. */
function editOf(kind: FormKind, file: MailboxFile, fields: Field[], v: Values, target: Target): Edit {
  const data = file as ProgrammeFile;
  const read = (f: Field) => (f.type === 'gb' ? mbOf(v[f.id]) : wholeOf(v[f.id]));
  const typed = (all_: boolean) => Object.fromEntries(fields.filter(f => (f.type === 'gb' || f.type === 'whole') && (all_ || v[f.id].trim() !== f.start)).map(f => [f.id, read(f)]));
  const text = (id: string) => (v[id] ?? '').trim();
  const { user = '', channel = '' } = target;
  const permission = v.permission as Member;
  switch (kind) {
    case 'user.add':
      return { kind, name: text('name'), keys: [text('key')], ...(v.channel && { channels: { [v.channel]: permission } }) };
    case 'user.key.add':
      return { kind, name: user, key: text('key') };
    case 'user.key.remove':
      return { kind, name: user, index: (obj(own(data.users, user)).keys ?? []).indexOf(v.key), key: v.key };
    case 'user.remove':
    case 'channel.remove':
      return { kind, name: kind === 'user.remove' ? user : channel };
    case 'channel.add': {
      const { sender, taker } = v;
      const who: Record<string, Member> = sender && sender === taker ? { [sender]: 'rw' } : { ...(sender && { [sender]: 'w' }), ...(taker && { [taker]: 'r' }) };
      return { kind, name: text('name'), ...(typed(true) as { quota_mb: number }), members: who };
    }
    case 'channel.change':
      return { kind, name: channel, ...typed(false) };
    case 'member.set':
      return { kind, channel, name: target.user ?? v.user, permission };
    case 'member.remove':
      return { kind, channel, name: user };
    case 'space.set': {
      const limits: Record<string, number> = { ...(file as ZoneFile).limits_mb };
      for (const f of fields) if (f.id.startsWith('limit:') && v[f.id].trim() !== f.start) limits[f.id.slice(6)] = mbOf(v[f.id]);
      const name = text('programme');
      if ((name || text('programme_mb')) && own(limits, name) === undefined) limits[name] = mbOf(v.programme_mb);
      return { kind, limits_mb: limits };
    }
    default:
      return { kind: 'archive.set', ...(v.public_key !== undefined && { public_key: text('public_key') }), ...(v.collector_key !== undefined && { collector_key: text('collector_key') }), ...typed(!data.archive) };
  }
}

/** The field that a problem is about; nothing when it is not about this form. */
function fieldOf(kind: FormKind, found: Found, input: FormInput, v: Values): string | undefined {
  const { key, vars = {} } = found.problem;
  const where = String(vars.where ?? '');
  const end = where.slice(where.lastIndexOf('.') + 1);
  if (kind === 'space.set') {
    if (key === 'limits.badName') return 'programme';
    if (key === 'form.limitUnread') return `limit:${vars.name}`;
    const programme = found.part === 'zone' ? where.replace(/^limits_mb\./, '') : found.part;
    return programme === shown(v.programme.trim()) ? 'programme_mb' : `limit:${programme}`;
  }
  if (found.part !== input.part) return undefined;
  if (kind.startsWith('user')) {
    const name = kind === 'user.add' ? v.name.trim() : input.target?.user ?? '';
    const mine = `users.${shown(name)}`;
    if (['user.badName', 'user.reserved'].includes(key) && where === mine) return 'name';
    if (key === 'edit.userExists') return 'name';
    if (key === 'edit.noChannel') return 'channel';
    const about = where === mine || [where, String(vars.other ?? '')].some(w => w.startsWith(`${mine}.keys[`)) || (key === 'key.otherProgramme' && vars.name === name);
    return about || key === 'edit.noKey' ? 'key' : undefined;
  }
  if (kind.startsWith('channel')) {
    const name = shown(kind === 'channel.add' ? v.name.trim() : input.target?.channel ?? '');
    if (key === 'edit.channelExists' || (key === 'channel.badName' && where === `channels.${name}`)) return 'name';
    if (key === 'limits.over') return 'quota_mb';
    if (key === 'outbox.tooSmall') return vars.channel === name ? 'max_file_mb' : undefined;
    return where === `channels.${name}.${end}` ? end : undefined;
  }
  if (kind.startsWith('archive')) {
    if (key === 'limits.over' || key === 'outbox.tooSmall') return 'outbox_mb';
    if (key === 'key.otherProgramme') return vars.name === COLLECTOR ? 'collector_key' : undefined;
    return where.startsWith('archive.') ? end : undefined;
  }
  return key === 'edit.noUser' ? 'user' : undefined;
}

const KEY_SHAPE = ['key.notText', 'key.private', 'key.lineBreak', 'key.badType', 'key.notBase64', 'key.truncated', 'key.typeMismatch', 'key.malformed', 'key.rsaBits', 'key.rsaExponent'];
const KEY_FREE = ['key.repeated', 'key.otherProgramme'];
/** What only shows when each file is good by itself, or says nothing of the rest. */
const TOGETHER = ['limits.over', 'limits.noLimit', 'key.otherProgramme', 'file.tooLarge'];

type Ask = { after?: MailboxFile; parts: Parts; v: Values; blank: string[]; byField: Record<string, FormProblem[]>; general: FormProblem[]; ownBad: boolean };

/** The checks beside the form: each one is good while no rule that breaks it is broken. */
function checksOf(kind: FormKind, input: FormInput, ready: Ready, a: Ask): Check[] {
  const { part, target = {}, unread = [] } = input;
  const others = unread.filter(p => p !== part);
  const before = ready.file as ProgrammeFile;
  const check = (key: string, fields: string[], breaks: string[], vars?: Vars): Check => {
    const found = [...fields.flatMap(f => a.byField[f] ?? []), ...a.general].some(p => breaks.includes(p.key));
    const state = () => {
      if (fields.some(f => a.blank.includes(f))) return 'todo';
      if (found) return 'bad';
      if (others.length && breaks.includes('key.otherProgramme')) return 'todo';
      return !a.after || (a.ownBad && breaks.some(b => TOGETHER.includes(b))) ? 'todo' : 'ok';
    };
    return { key, vars, state: state() };
  };
  const keyChecks = (id: string) => [check('keyShape', [id], KEY_SHAPE), check('keyFree', [id], KEY_FREE)];
  /** own_: what the thing that is edited takes already, so it counts as free */
  const fits = (id: string, own_: unknown): Check => {
    const { free } = room(ready.parts, part);
    const now = a.after ? room({ ...ready.parts, [part]: a.after }, part).free : null;
    if (free === null) return { key: 'noSpace', vars: { part }, state: 'bad' };
    const bad = a.byField[id]?.some(p => p.key === 'quota.notWhole' || p.key === 'number.outOfRange');
    const state = () => {
      if (a.blank.includes(id) || bad || now === null) return 'todo';
      return now >= 0 ? 'ok' : 'bad';
    };
    return { key: 'fits', vars: { part, free: sizeText(Math.max(0, free + (typeof own_ === 'number' ? own_ : 0))) }, state: state() };
  };
  const channelChecks = (own_?: number) => [
    fits('quota_mb', own_),
    check('fileRange', ['max_file_mb'], ['number.outOfRange']),
    check('twice', ['quota_mb', 'max_file_mb'], ['quota.notWhole', 'quota.tooSmall']),
    check('inOutbox', ['max_file_mb'], ['outbox.tooSmall', 'archive.missing']),
    check('hours', ['keep_hours'], ['number.outOfRange']),
  ];
  const left = (c: string, can: 'w' | 'r'): Check => {
    const some = !!a.after && members(own((a.after as ProgrammeFile).channels, c)).some(([, p]) => p.includes(can));
    return { key: `${can === 'w' ? 'sender' : 'taker'}.${some ? 'some' : 'none'}`, vars: { channel: c }, state: some ? 'ok' : 'warn' };
  };
  switch (kind) {
    case 'user.add':
      return [check('userName', ['name'], ['user.badName', 'user.reserved']), check('userFree', ['name'], ['edit.userExists']), ...keyChecks('key'), { key: 'keycloak', vars: { part }, state: 'warn' }];
    case 'user.key.add':
      return [...keyChecks('key'), check('keyRoom', ['key'], ['user.tooManyKeys'], { n: (own(before.users, target.user!).keys ?? []).length })];
    case 'user.key.remove':
      return [check('keyLeft', ['key'], ['user.noKeys'])];
    case 'user.remove': {
      const on = Object.entries(obj(before.channels)).filter(([, c]) => own(obj(c).members, target.user!)).map(([c]) => c);
      return [{ key: on.length ? 'leaves' : 'noChannel', vars: { channels: on.join(', ') }, state: on.length ? 'warn' : 'ok' }];
    }
    case 'channel.add':
      return [
        check('channelName', ['name'], ['channel.badName']), check('channelFree', ['name'], ['edit.channelExists']), ...channelChecks(),
        ...(a.after ? [left(a.v.name.trim(), 'w'), left(a.v.name.trim(), 'r')] : []),
      ];
    case 'channel.change':
      return channelChecks(own(before.channels, target.channel!).quota_mb);
    case 'channel.remove':
      return [{ key: 'untaken', state: 'warn' }];
    case 'member.remove':
      return [left(target.channel!, 'w'), left(target.channel!, 'r')];
    case 'archive.key':
      return [check('pgp', ['public_key'], ['key.private', 'archive.badPublicKey']), { key: 'oldPrivate', state: 'warn' }];
    case 'archive.collector':
      return keyChecks('collector_key');
    case 'archive.set': {
      const old = obj(before.archive);
      const inGit = !!(ready.start as ProgrammeFile).archive;
      const [days, limit] = [wholeOf(a.v.keep_days), wholeOf(a.v.limit_gb)];
      return [
        ...(before.archive ? [] : [check('pgp', ['public_key'], ['key.private', 'archive.badPublicKey']), ...keyChecks('collector_key')]),
        check('days', ['keep_days'], ['number.outOfRange']), check('limit', ['limit_gb'], ['number.outOfRange']), fits('outbox_mb', old.outbox_mb),
        // without --keep-days the backup server starts with 5 years, and a shorter time waits there for a person
        ...(!inGit && days >= 1 && days < DEFAULTS.keep_days ? [{ key: 'daysSetup', vars: { days }, state: 'warn' } as Check] : []),
        ...(inGit && days < (old.keep_days ?? DEFAULTS.keep_days) ? [{ key: 'daysLess', state: 'warn' } as Check] : []),
        ...(before.archive && limit > old.limit_gb ? [{ key: 'limitMore', state: 'warn' } as Check] : []),
      ];
    }
    case 'space.set': {
      const names = ready.fields.filter(f => f.id.startsWith('limit:') && f.help !== 'limitNone').map(f => f.id);
      const limits = Object.values(obj((a.after as ZoneFile | undefined)?.limits_mb));
      const given = check('allGiven', names, ['limits.over', 'form.needs', 'quota.notWhole']);
      const over = a.after ? Object.keys(obj((a.after as ZoneFile).limits_mb)).filter(p => overOf({ ...input.parts, zone: a.after! }, p)) : [];
      const all_ = (): Check => {
        if (given.state !== 'ok') return given;
        if (over.length) return { key: 'overStill', vars: { programmes: over.join(', ') }, state: 'warn' };
        return others.length ? { ...given, state: 'todo' } : given;
      };
      return [
        all_(),
        ...(limits.length && limits.every(n => Number.isSafeInteger(n)) ? [{ key: 'disk', vars: { total: sizeText(limits.reduce((x: number, n) => x + n, 0)) }, state: 'warn' } as Check] : []),
      ];
    }
    default:
      return [];
  }
}

/** What cannot be undone in the change, to accept it apart. */
function confirmOf(variant: string, input: FormInput, file: ProgrammeFile, v: Values): string | undefined {
  if (['user.remove', 'channel.remove', 'archive.key', 'archive.new'].includes(variant)) return variant;
  if (variant !== 'channel.change') return undefined;
  return wholeOf(v.keep_hours) < (own(file.channels, input.target?.channel ?? '')?.keep_hours ?? DEFAULTS.keep_hours) ? 'sooner' : undefined;
}

/** The form with what is typed: the edit, what it changes, what is wrong and where. Nothing when there is no form. */
export function checkForm(input: FormInput, typed: Values): Checked | undefined {
  const ready = open(input);
  const { file, start, fields } = ready;
  if (ready.gone || !file || !start) return undefined;
  const { kind, part, target = {} } = input;
  const v: Values = Object.fromEntries(fields.map(f => [f.id, typed[f.id] ?? f.start]));
  const pair = kind === 'space.set' && (v.programme.trim() || v.programme_mb.trim());
  const blank = fields.filter(f => !v[f.id].trim() && (!f.optional || (pair && f.id.startsWith('programme')))).map(f => f.id);
  const edit = editOf(kind, file, fields, v, target);

  const done = applyEdits(file, [edit]);
  const after = 'file' in done ? done.file : undefined;
  const found: Found[] = 'problem' in done ? [{ part, problem: done.problem }] : blocking(input.parts, start, done.file, input.unread ?? []);
  const worse = 'problem' in done ? found : fresh(found, all(ready.parts));
  const byField: Record<string, FormProblem[]> = {};
  const general: FormProblem[] = [];
  const at = (id: string, p: FormProblem) => { byField[id] = [...(byField[id] ?? []), p]; };
  for (const f of found) {
    const id = fieldOf(kind, f, input, v);
    if (!id || !fields.some(x => x.id === id)) general.push(said(f, part));
    // an empty field is not wrong yet: it is said apart
    else if (!blank.includes(id)) at(id, f.problem);
  }
  const twice = kind === 'space.set' && !!v.programme.trim() && fields.some(f => f.id === `limit:${v.programme.trim()}`);
  if (twice) at('programme', { key: 'form.programmeThere', vars: { name: shown(v.programme.trim()) } });

  const lines = after ? linesOf(file, after) : [];
  const ownBad = found.some(f => f.part === part && !TOGETHER.includes(f.problem.key));
  const full = !blank.length && !twice && lines.length > 0;
  const total = after ? linesOf(start, after).length > 0 : false;
  const title = titleOf(part, [edit], file);
  const still = after && largeOf(start, after).still;
  return {
    edit, lines, byField, general, blank, title,
    marks: marksIn(title, file),
    checks: [...checksOf(kind, input, ready, { after, parts: input.parts, v, blank, byField, general, ownBad }), ...(still ? [{ key: 'sizeStill', vars: { most: still }, state: 'warn' } as Check] : [])],
    confirm: confirmOf(ready.variant, input, file as ProgrammeFile, v),
    canAdd: full && !worse.length,
    canAsk: full && total && !found.length,
  };
}

/** If a programme may be called like this: a name goes into commands only when it may. */
export const isProgramme = (name: string) => isName(name) && /^[a-z0-9-]{1,32}$/.test(name) && name !== 'zone';
