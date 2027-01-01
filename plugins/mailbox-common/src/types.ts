/** What a member of a channel may do: take (`r`), send (`w`) or both. */
export type Member = 'r' | 'w' | 'rw';

/** Which mailbox a file belongs to, and which part of it it is: `zone` or the name of a programme. */
export type Identity = {
  part: string;
  zone: string;
  program: string;
  name: string;
};

/** `zone.json`: the space of each programme. */
export type ZoneFile = Identity & { limits_mb: Record<string, number> };

export type User = { keys: string[] };

export type Channel = {
  quota_mb: number;
  max_file_mb?: number;
  keep_hours?: number;
  members: Record<string, Member>;
};

export type Archive = {
  public_key: string;
  collector_key: string;
  outbox_mb: number;
  limit_gb: number;
  keep_days?: number;
};

/** `<programme>.json`: its users, its channels and its archive. */
export type ProgrammeFile = Identity & {
  users?: Record<string, User>;
  channels?: Record<string, Channel>;
  archive?: Archive;
};

export type MailboxFile = ZoneFile | ProgrammeFile;

/** The files of one mailbox: `zone` and one for each programme. */
export type Parts = Record<string, MailboxFile>;

/** Every reason to refuse a file or an edit. The pages have a text for each one. */
export const PROBLEM_KEYS = [
  // the file
  'file.notJson',
  'file.tooLarge',
  'file.notObject',
  'file.wrongPart',
  'identity.badName',
  'identity.differs',
  'identity.nameFixed',
  'field.unknown',
  'field.notObject',
  'field.onlyInZone',
  'field.onlyInProgramme',
  'quota.notForUsers',
  // numbers
  'quota.notWhole',
  'quota.tooSmall',
  'number.outOfRange',
  // zone.json
  'limits.missing',
  'limits.badName',
  'limits.noLimit',
  'limits.over',
  // users and keys
  'user.badName',
  'user.reserved',
  'user.noKeys',
  'user.keysNotList',
  'user.tooManyKeys',
  'key.notText',
  'key.private',
  'key.lineBreak',
  'key.badType',
  'key.notBase64',
  'key.truncated',
  'key.typeMismatch',
  'key.malformed',
  'key.rsaBits',
  'key.rsaExponent',
  'key.repeated',
  'key.otherProgramme',
  // the archive
  'archive.missing',
  'archive.badPublicKey',
  'outbox.tooSmall',
  // channels
  'channel.badName',
  'channel.tooMany',
  'channel.noMembers',
  'member.notUser',
  'member.badPermission',
  // an edit that cannot be done
  'edit.unknown',
  'edit.wrongFile',
  'edit.noUser',
  'edit.userExists',
  'edit.noKey',
  'edit.noChannel',
  'edit.channelExists',
  'edit.noMember',
  'edit.programmeMissing',
] as const;

export type ProblemKey = (typeof PROBLEM_KEYS)[number];

/**
 * A reason to refuse. `vars.where`, when it is there, is the place in the file (`users.jperez.keys[0]`). A text of the
 * file that could be a key is never in `vars`: `NOT_SHOWN` goes in its place.
 */
export type Problem = {
  key: ProblemKey;
  vars?: Record<string, string | number>;
};

/**
 * One change of a file. `space.set` is for `zone.json`, with the limits of all its programmes: one that is missing is
 * refused. The others are for the file of a programme. The `index` of `user.key.remove` counts after the earlier edits;
 * `key` is the key that the person saw there, and with another one in its place nothing is removed.
 */
export type Edit =
  | {
      kind: 'user.add';
      name: string;
      keys: string[];
      channels?: Record<string, Member>;
    }
  | { kind: 'user.key.add'; name: string; key: string }
  | { kind: 'user.key.remove'; name: string; index: number; key?: string }
  | { kind: 'user.remove'; name: string }
  | ({ kind: 'channel.add'; name: string } & Channel)
  | {
      kind: 'channel.change';
      name: string;
      quota_mb?: number;
      max_file_mb?: number;
      keep_hours?: number;
    }
  | { kind: 'channel.remove'; name: string }
  | { kind: 'member.set'; channel: string; name: string; permission: Member }
  | { kind: 'member.remove'; channel: string; name: string }
  | ({ kind: 'archive.set' } & Partial<Archive>)
  | { kind: 'space.set'; limits_mb: Record<string, number> };
