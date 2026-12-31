import { isName, NOT_SHOWN, shown, sshKey } from './rules';
import {
  Channel,
  Edit,
  Member,
  MailboxFile,
  Problem,
  ProblemKey,
  ProgrammeFile,
  ZoneFile,
} from './types';

const own = (obj: object | undefined, name: string) =>
  obj !== undefined && Object.prototype.hasOwnProperty.call(obj, name);

/** Sets a field of any name: `obj['__proto__'] = x` would set nothing, and the rules would not see it. */
const put = (obj: object, name: string, value: unknown) =>
  Object.defineProperty(obj, name, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const CHANNEL_NUMBERS = ['quota_mb', 'max_file_mb', 'keep_hours'] as const;
const ARCHIVE_FIELDS = [
  'public_key',
  'collector_key',
  'outbox_mb',
  'keep_days',
  'limit_gb',
] as const;

/** Takes the given fields of an edit, and no other. */
function take<K extends string>(
  target: object,
  edit: Partial<Record<K, unknown>>,
  fields: readonly K[],
) {
  for (const field of fields)
    if (edit[field] !== undefined) put(target, field, edit[field]);
}

class Gone extends Error {
  constructor(readonly problem: Problem) {
    super(problem.key);
  }
}

const need = (good: boolean, key: ProblemKey, name?: string) => {
  if (!good)
    throw new Gone(
      name === undefined ? { key } : { key, vars: { name: shown(name) } },
    );
};

/** Changes `file`, that is a copy already. */
function apply(file: MailboxFile, edit: Edit) {
  need(typeof edit === 'object' && edit !== null, 'edit.unknown');
  const ofZone = edit.kind === 'space.set';
  need(ofZone === (file.part === 'zone'), 'edit.wrongFile');
  if (edit.kind === 'space.set') {
    const zone = file as ZoneFile;
    const next = {};
    const today = Object.keys(zone.limits_mb ?? {});
    // without its limit a programme is out of the mailbox: never because an edit forgot it
    for (const name of today)
      need(own(edit.limits_mb, name), 'edit.programmeMissing', name);
    // the programmes of today keep their place, so the pull request shows only what changes
    for (const name of [...today, ...Object.keys(edit.limits_mb)])
      put(next, name, edit.limits_mb[name]);
    zone.limits_mb = next;
    return;
  }

  const data = file as ProgrammeFile;
  const channelOf = (name: string): Channel => {
    need(own(data.channels, name), 'edit.noChannel', name);
    return data.channels![name];
  };
  const userOf = (name: string) => {
    need(own(data.users, name), 'edit.noUser', name);
    return data.users![name];
  };
  switch (edit.kind) {
    case 'user.add':
      need(!own(data.users, edit.name), 'edit.userExists', edit.name);
      data.users ??= {};
      put(data.users, edit.name, { keys: edit.keys });
      for (const [name, permission] of Object.entries(edit.channels ?? {}))
        put(channelOf(name).members, edit.name, permission);
      break;
    case 'user.key.add':
      userOf(edit.name).keys.push(edit.key);
      break;
    case 'user.key.remove': {
      const { keys } = userOf(edit.name);
      const there =
        Number.isInteger(edit.index) && own(keys, String(edit.index));
      const same = edit.key === undefined || keys[edit.index] === edit.key;
      need(there && same, 'edit.noKey', edit.name);
      keys.splice(edit.index, 1);
      break;
    }
    case 'user.remove':
      userOf(edit.name);
      delete data.users![edit.name];
      // a member that is not a user would be refused
      for (const { members } of Object.values(data.channels ?? {}))
        delete members[edit.name];
      break;
    case 'channel.add': {
      need(!own(data.channels, edit.name), 'edit.channelExists', edit.name);
      const channel = {};
      take(channel, edit, [...CHANNEL_NUMBERS, 'members']);
      data.channels ??= {};
      put(data.channels, edit.name, channel);
      break;
    }
    case 'channel.change':
      take(channelOf(edit.name), edit, CHANNEL_NUMBERS);
      break;
    case 'channel.remove':
      channelOf(edit.name);
      delete data.channels![edit.name];
      break;
    case 'member.set':
      userOf(edit.name);
      put(channelOf(edit.channel).members, edit.name, edit.permission);
      break;
    case 'member.remove': {
      const { members } = channelOf(edit.channel);
      need(own(members, edit.name), 'edit.noMember', edit.name);
      delete members[edit.name];
      break;
    }
    case 'archive.set': {
      const archive = data.archive ?? {};
      take(archive, edit, ARCHIVE_FIELDS);
      put(data, 'archive', archive);
      break;
    }
    default:
      need(false, 'edit.unknown');
  }
}

/**
 * The file after the edits, in their order, or the first edit that cannot be done and why. The file given does not
 * change. The file must be one that the rules accept, or a new one with only its identity; the result has to go through
 * `problems`, together with the other files: here it is only seen that what an edit names is there. An edit of the wrong
 * shape may throw: check the shape before.
 */
export function applyEdits<T extends MailboxFile>(
  file: T,
  edits: Edit[],
): { file: T } | { problem: Problem; index: number } {
  const next = copy(file);
  for (const [index, edit] of edits.entries()) {
    try {
      apply(next, copy(edit));
    } catch (e) {
      if (e instanceof Gone) return { problem: e.problem, index };
      throw e;
    }
  }
  return { file: next };
}

// ---- the title of the pull request

const DOES: Record<Member, string> = {
  r: 'takes',
  w: 'sends',
  rw: 'sends and takes',
};
/** Only a name that the rules accept: an "@somebody" in a title would call that person. */
const named = (name: string) => (isName(name) ? name : NOT_SHOWN);
const does = (permission: Member) =>
  own(DOES, permission) ? DOES[permission] : NOT_SHOWN;

/** The permissions that an edit gives. */
function given(edit: Edit): Member[] {
  if (edit.kind === 'member.set') return [edit.permission];
  if (edit.kind === 'user.add') return Object.values(edit.channels ?? {});
  return edit.kind === 'channel.add' ? Object.values(edit.members) : [];
}

function sentence(edit: Edit): string {
  switch (edit.kind) {
    case 'user.add': {
      const channels = Object.entries(edit.channels ?? {});
      const user = `Add ${named(edit.name)}`;
      if (!channels.length) return user;
      const [[channel, permission]] = channels;
      return channels.length === 1
        ? `${user}: ${does(permission)} in ${named(channel)}`
        : `${user} to ${channels.length} channels`;
    }
    case 'user.key.add':
      return `Add a key to ${named(edit.name)}`;
    case 'user.key.remove':
      return `Remove a key of ${named(edit.name)}`;
    case 'user.remove':
      return `Remove the user ${named(edit.name)}`;
    case 'channel.add':
      return `New channel ${named(edit.name)}`;
    case 'channel.change':
      return `Change the channel ${named(edit.name)}`;
    case 'channel.remove':
      return `Remove the channel ${named(edit.name)}`;
    case 'member.set':
      return `${named(edit.name)} ${does(edit.permission)} in ${named(
        edit.channel,
      )}`;
    case 'member.remove':
      return `Take ${named(edit.name)} out of ${named(edit.channel)}`;
    case 'archive.set':
      return 'Change the archive';
    case 'space.set':
      return 'Change the space of the programmes';
    default:
      return NOT_SHOWN;
  }
}

/** The same for two texts of one key: its comment does not count. */
const idOf = (key: string) => {
  const read = sshKey(key);
  return 'blob' in read ? read.blob : key;
};

/** Whether a user who stays has a key that was not there, and whether a key of the archive is another one, or the first. */
export function newKeys(before: MailboxFile | undefined, after: MailboxFile) {
  const was = (before ?? {}) as Partial<ProgrammeFile>;
  const is = after as ProgrammeFile;
  const user = Object.entries(is.users ?? {}).some(([name, { keys }]) => {
    if (!own(was.users, name)) return false;
    const old = new Set(was.users![name].keys.map(idOf));
    return keys.some(key => !old.has(idOf(key)));
  });
  const archive =
    is.archive !== undefined &&
    (was.archive?.public_key !== is.archive.public_key ||
      idOf(was.archive.collector_key) !== idOf(is.archive.collector_key));
  return { user, archive };
}

/** What a reviewer must not miss, in the order of the title. */
export type Marks = {
  /** a programme that had no space: with it, all the users of its file can sign in */
  newProgramme?: boolean;
  newUser: boolean;
  newKey: boolean;
  canSend: boolean;
  canTake: boolean;
  archiveKey: boolean;
};

/** The users of both files who have none of the keys that they had: the name may be of another person now. */
export function otherKeys(
  before: MailboxFile | undefined,
  after: MailboxFile,
): string[] {
  const was = ((before ?? {}) as Partial<ProgrammeFile>).users;
  return Object.entries((after as ProgrammeFile).users ?? {})
    .filter(([name, { keys }]) => {
      if (!own(was, name)) return false;
      const old = new Set(was![name].keys.map(idOf));
      return !keys.some(key => old.has(idOf(key)));
    })
    .map(([name]) => name);
}

/**
 * What the new file lets somebody do that the one before did not. `before` is undefined when there was none that could be
 * read. `others`: users who may not be who had the name, so all that they can do is new.
 */
export function marksBetween(
  before: MailboxFile | undefined,
  after: MailboxFile,
  others: string[] = [],
): Marks {
  const was = (before ?? {}) as Partial<ProgrammeFile & ZoneFile>;
  const is = after as Partial<ProgrammeFile & ZoneFile>;
  const gains = (letter: 'r' | 'w') =>
    Object.entries(is.channels ?? {}).some(([channel, { members }]) => {
      const old: Record<string, Member> = own(was.channels, channel)
        ? was.channels![channel].members
        : {};
      return Object.entries(members).some(
        ([name, may]) =>
          may.includes(letter) &&
          (others.includes(name) ||
            !(own(old, name) && old[name].includes(letter))),
      );
    });
  const keys = newKeys(before, after);
  return {
    newProgramme: Object.keys(is.limits_mb ?? {}).some(
      programme => !own(was.limits_mb, programme),
    ),
    newUser: Object.keys(is.users ?? {}).some(name => !own(was.users, name)),
    newKey: keys.user,
    canSend: gains('w'),
    canTake: gains('r'),
    archiveKey: keys.archive,
  };
}

/** marksBetween when the file is not known: what the edits say. */
function marksGiven(edits: Edit[]): Marks {
  const permissions = edits.flatMap(given);
  return {
    newUser: edits.some(edit => edit.kind === 'user.add'),
    newKey: edits.some(edit => edit.kind === 'user.key.add'),
    canSend: permissions.some(permission => permission !== 'r'),
    canTake: permissions.some(permission => permission !== 'w'),
    archiveKey: edits.some(
      edit =>
        edit.kind === 'archive.set' &&
        (edit.public_key !== undefined || edit.collector_key !== undefined),
    ),
  };
}

/** The start of a title: the marks, the mailbox when it is known, and the part. */
export function titleStart(
  marks: Marks,
  part: string,
  mailbox?: { zone: string; program: string },
): string {
  return [
    marks.newProgramme && '[new programme] ',
    marks.newUser && '[new user] ',
    marks.newKey && '[new key] ',
    marks.canSend && '[can send] ',
    marks.canTake && '[can take] ',
    marks.archiveKey && '[archive key] ',
    mailbox && `${named(mailbox.zone)}/${named(mailbox.program)} `,
    `${named(part)}: `,
  ]
    .filter(Boolean)
    .join('');
}

/**
 * The title of the pull request, in English. The marks say what a reviewer must not miss: a programme that gets space, a new
 * user, a new key of one who was there, who may now send or take, and another key of the archive. `file` is the file before
 * the edits, or a new one with only its identity: with it the title names the mailbox, and a key that was there already has
 * no mark.
 */
export function titleOf(
  part: string,
  edits: Edit[],
  file?: MailboxFile,
): string {
  const done = file && applyEdits(file, edits);
  // also one who was there, and is taken out and added again: it may be another person
  const added = edits.flatMap(edit =>
    edit.kind === 'user.add' ? [edit.name] : [],
  );
  const marks =
    done && 'file' in done
      ? marksBetween(file, done.file, added)
      : marksGiven(edits);
  marks.newUser ||= added.length > 0;
  const what =
    edits.length === 1 ? sentence(edits[0]) : `${edits.length} changes`;
  return `${titleStart(marks, part, file)}${what}`;
}
