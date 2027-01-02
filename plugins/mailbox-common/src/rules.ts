import {
  MailboxFile,
  Member,
  Parts,
  Problem,
  ProblemKey,
  ProgrammeFile,
} from './types';

// The rules of mailboxlib.py (load and check) again, in the same order. cases.json holds the two together: a change here
// goes with a change there. What is different on purpose is in the README.

const ZONE = 'zone';
/** The user of each programme with the `collector_key` of its archive: nobody else can have this name. */
export const COLLECTOR = 'archive-collector';
/** The limits of the numbers of a file, for the forms. */
export const LIMITS = {
  /** The bytes of a file as it is in git: the host does not read a larger one. */
  fileBytes: 1024 * 1024,
  /** The bytes of a file as the host writes it (sizeOf): it refuses a larger one. */
  partBytes: 256 * 1024,
  mb: 2 ** 43 - 1,
  gb: 2 ** 33 - 1,
  keepHours: 168,
  keepDays: 3650,
  /** The largest file of a channel: at least, and at most. */
  fileMb: 100,
  maxFileMb: 1024,
  /** What a large file needs besides its size. */
  fileRoomMb: 64,
  channels: 100,
  keys: 10,
  publicKeyLength: 64 * 1024,
  rsaMinBits: 3072,
  rsaMaxBits: 16384,
} as const;
/** What these fields are when a file does not have them. */
export const DEFAULTS = {
  keep_hours: 72,
  keep_days: 1825,
  max_file_mb: LIMITS.fileMb,
} as const;
/** In the place of a text that could be a key, or that does not look like a name. */
export const NOT_SHOWN = '(…)';

const RSA_MAX_EXPONENT = 2 ** 24 - 1;
const MAX_DEPTH = 100;
const PART = /^[a-z0-9](?:[-a-z0-9]{0,30}[a-z0-9])?$/;
const NAME = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const SHORT = /^[ -~]{0,20}$/;
const MEMBERS: readonly unknown[] = ['r', 'w', 'rw'] satisfies Member[];
const ECDSA_POINT: Record<string, number> = {
  'ecdsa-sha2-nistp256': 65,
  'ecdsa-sha2-nistp384': 97,
  'ecdsa-sha2-nistp521': 133,
};
const KEY_TYPES = ['ssh-ed25519', 'ssh-rsa', ...Object.keys(ECDSA_POINT)];
// What Python takes for a space: \s of JavaScript has the byte order mark, and not \x1c-\x1f and \x85.
const SPACE =
  '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]*';
const PGP = new RegExp(
  `^${SPACE}-----BEGIN PGP PUBLIC KEY BLOCK-----[ \\t]*\\r?\\n[\\t\\r\\n -~]+\\n-----END PGP PUBLIC KEY BLOCK-----${SPACE}$`,
);

type Obj = Record<string, unknown>;
type Vars = Problem['vars'];
type Refuse = (key: ProblemKey, vars?: Vars) => void;

// ---- objects whose fields have any name, also "constructor" or "__proto__"

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value of an own field. One that is undefined is not there, as when it is written as JSON. */
const get = (obj: Obj, field: string): unknown =>
  Object.prototype.hasOwnProperty.call(obj, field) ? obj[field] : undefined;

const has = (obj: Obj, field: string) => get(obj, field) !== undefined;

const entries = (obj: Obj) =>
  Object.entries(obj).filter(([, value]) => value !== undefined);

/** The object of a field; nothing if it is not one. */
const objectOf = (obj: Obj, field: string): Obj => {
  const value = get(obj, field);
  return isObject(value) ? value : {};
};

/** A text of the file to show it: never one that could be a key, nor with letters that change how the rest is read. */
export const shown = (text: string): string =>
  NAME.test(text) || SHORT.test(text) ? text : NOT_SHOWN;

// ---- the text of a file

/** The value of a text that is valid JSON, with what JSON.parse hides: throws for a field twice, and a number that is
 * written with a point or an exponent is NaN, because 1.0 is not a whole number for the library. */
function build(text: string): unknown {
  let i = 0;
  const next = () => {
    while (' \t\n\r'.includes(text[i])) i++;
    return text[i];
  };
  const string = (): string => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    return JSON.parse(text.slice(start, ++i));
  };
  const value = (depth: number): unknown => {
    if (depth > MAX_DEPTH) throw new Error('too deep');
    const first = next();
    if (first === '"') return string();
    if (first === '{' || first === '[') {
      const list: unknown[] = [];
      const fields = new Map<string, unknown>();
      const end = first === '{' ? '}' : ']';
      i++;
      while (next() !== end) {
        if (text[i] === ',') {
          i++;
        } else if (first === '[') {
          list.push(value(depth + 1));
        } else {
          const field = string();
          if (fields.has(field)) throw new Error('a repeated field');
          next();
          i++; // the colon
          fields.set(field, value(depth + 1));
        }
      }
      i++;
      // fromEntries makes an own field also of "__proto__"
      return first === '[' ? list : Object.fromEntries(fields);
    }
    const start = i;
    while (i < text.length && !' \t\n\r,]}'.includes(text[i])) i++;
    const word = text.slice(start, i);
    if (/^[tfn]/.test(word)) return JSON.parse(word);
    if (/^-?\d+$/.test(word)) return Number(word);
    if (!Number.isFinite(Number(word))) throw new Error('too large');
    return NaN;
  };
  return value(0);
}

/**
 * The content of a file, or why it cannot be read. It is not a good file until `problems` says nothing of it: with
 * bytes, also what is not UTF-8 is refused; a text that was decoded without care has already lost it.
 */
export function parseFile(
  raw: string | Uint8Array,
): { file: MailboxFile } | { problem: Problem } {
  if (raw.length > LIMITS.fileBytes)
    return {
      problem: {
        key: 'file.tooLarge',
        vars: { most: `${LIMITS.fileBytes / 2 ** 20} MB` },
      },
    };
  // outside the try: a place without TextDecoder must not look like a bad file
  const decoder =
    typeof raw === 'string'
      ? undefined
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  try {
    const text = typeof raw === 'string' ? raw : decoder!.decode(raw);
    if (/[\ud800-\udfff]/u.test(text)) throw new Error('half a character');
    JSON.parse(text);
    return { file: build(text) as MailboxFile };
  } catch {
    return { problem: { key: 'file.notJson' } };
  }
}

// ---- keys

export type SshKey = {
  type: string;
  /** The decoded key, one letter for each byte: two keys are the same when this is. */
  blob: string;
};

/** The fields of a decoded key, each one after its length in 4 bytes; null if it is cut. */
function fieldsOf(blob: string): string[] | null {
  const fields = [];
  let i = 0;
  while (i < blob.length) {
    if (i + 4 > blob.length) return null;
    let size = 0;
    for (const letter of blob.slice(i, i + 4))
      size = size * 256 + letter.charCodeAt(0);
    if (i + 4 + size > blob.length) return null;
    fields.push(blob.slice(i + 4, i + 4 + size));
    i += 4 + size;
  }
  return fields;
}

/** Positive, and with no zero too many: there is only one way to write each number. */
const isNumber = (field: string) => {
  const [first, second] = [field.charCodeAt(0), field.charCodeAt(1)];
  return field !== '' && first < 0x80 && (first !== 0 || second >= 0x80);
};

const bitsOf = (field: string) => {
  const digits = field.replace(/^\0/, '');
  return digits.length * 8 - Math.clz32(digits.charCodeAt(0)) + 24;
};

const isShape = (type: string, fields: string[]) => {
  if (type === 'ssh-ed25519')
    return fields.length === 2 && fields[1].length === 32;
  if (type === 'ssh-rsa')
    return fields.length === 3 && fields.slice(1).every(isNumber);
  return (
    fields.length === 3 &&
    fields[1] === type.slice(type.lastIndexOf('-') + 1) &&
    fields[2].length === ECDSA_POINT[type] &&
    fields[2][0] === '\x04'
  );
};

/** An SSH public key "type base64 [comment]", decoded, or why it is refused. */
export function sshKey(key: unknown): SshKey | { problem: Problem } {
  const no = (reason: ProblemKey, vars?: Vars) => ({
    problem: vars ? { key: reason, vars } : { key: reason },
  });
  if (typeof key !== 'string') return no('key.notText');
  if (/private key|putty-user-key-file/.test(key.toLowerCase()))
    return no('key.private');
  if (/[\n\r\0]/.test(key)) return no('key.lineBreak');
  const [type, base64] = key.split(' ');
  if (base64 === undefined || !KEY_TYPES.includes(type))
    return no('key.badType');
  if (base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64))
    return no('key.notBase64');
  const blob = atob(base64);
  const fields = fieldsOf(blob);
  if (!fields) return no('key.truncated');
  if (fields[0] !== type) return no('key.typeMismatch');
  if (!isShape(type, fields)) return no('key.malformed');
  if (type === 'ssh-rsa') {
    const [, exponent, modulus] = fields;
    const { rsaMinBits: least, rsaMaxBits: most } = LIMITS;
    const bits = bitsOf(modulus);
    if (bits < least || bits > most) return no('key.rsaBits', { least, most });
    let e = 0;
    for (const letter of exponent) e = e * 256 + letter.charCodeAt(0);
    const odd = exponent.charCodeAt(exponent.length - 1) % 2 === 1;
    if (e < 3 || e > RSA_MAX_EXPONENT || !odd) return no('key.rsaExponent');
  }
  return { type, blob };
}

/** Why a text is not one armored OpenPGP public key, or null. What is inside is not looked at: that is for gpg. */
export function publicKeyProblem(text: unknown): Problem | null {
  if (typeof text === 'string' && text.toLowerCase().includes('private key'))
    return { key: 'key.private' };
  const most = LIMITS.publicKeyLength;
  if (
    typeof text !== 'string' ||
    text.length > most ||
    text.split('-----BEGIN ').length !== 2 ||
    !PGP.test(text)
  )
    return { key: 'archive.badPublicKey', vars: { most: most / 1024 } };
  return null;
}

// ---- one file

const isWhole = (value: unknown): value is number => Number.isInteger(value);
const isPart = (value: unknown) =>
  typeof value === 'string' && PART.test(value);
/** If a user or a channel may be called like this. */
export const isName = (value: string) =>
  NAME.test(value) && !value.includes('..');

function known(obj: Obj, fields: string[], where: string, refuse: Refuse) {
  for (const [field] of entries(obj))
    if (!fields.includes(field))
      refuse('field.unknown', { where, field: shown(field) });
}

function mapping(obj: Obj, field: string, refuse: Refuse): Obj {
  if (has(obj, field) && !isObject(get(obj, field)))
    refuse('field.notObject', { where: field });
  return objectOf(obj, field);
}

function quota(value: unknown, where: string, refuse: Refuse) {
  if (!isWhole(value) || value < 1 || value > LIMITS.mb)
    refuse('quota.notWhole', { where });
}

function whole(value: unknown, most: number, where: string, refuse: Refuse) {
  if (!isWhole(value) || value < 1 || value > most)
    refuse('number.outOfRange', { where, least: 1, most });
}

function zoneFile(data: Obj, refuse: Refuse) {
  if (!has(data, 'limits_mb')) refuse('limits.missing');
  for (const [name, limit] of entries(mapping(data, 'limits_mb', refuse))) {
    if (!isPart(name) || name === ZONE)
      refuse('limits.badName', { name: shown(name) });
    quota(limit, `limits_mb.${shown(name)}`, refuse);
  }
}

/** Checks a public key, and that nobody else of the file has it. owners: decoded key -> where it is. */
function claim(
  key: unknown,
  where: string,
  owners: Map<string, string>,
  refuse: Refuse,
) {
  const read = sshKey(key);
  if ('problem' in read) {
    refuse(read.problem.key, { where, ...read.problem.vars });
    return;
  }
  const other = owners.get(read.blob);
  if (other === undefined) owners.set(read.blob, where);
  else refuse('key.repeated', { where, other });
}

function archiveFile(data: Obj, owners: Map<string, string>, refuse: Refuse) {
  if (!has(data, 'archive')) {
    if (Object.keys(objectOf(data, 'channels')).length)
      refuse('archive.missing');
    return;
  }
  const archive = get(data, 'archive');
  if (!isObject(archive)) {
    refuse('field.notObject', { where: 'archive' });
    return;
  }
  known(
    archive,
    ['public_key', 'keep_days', 'outbox_mb', 'limit_gb', 'collector_key'],
    'archive',
    refuse,
  );
  const bad = publicKeyProblem(get(archive, 'public_key'));
  if (bad) refuse(bad.key, { where: 'archive.public_key', ...bad.vars });
  claim(get(archive, 'collector_key'), 'archive.collector_key', owners, refuse);
  if (has(archive, 'keep_days'))
    whole(
      get(archive, 'keep_days'),
      LIMITS.keepDays,
      'archive.keep_days',
      refuse,
    );
  whole(get(archive, 'outbox_mb'), LIMITS.mb, 'archive.outbox_mb', refuse);
  whole(get(archive, 'limit_gb'), LIMITS.gb, 'archive.limit_gb', refuse);
}

/** A large file needs its space before it comes, and its sealed copy is a little larger. */
function largeFiles(channel: Obj, archive: Obj, name: string, refuse: Refuse) {
  if (!has(channel, 'max_file_mb')) return;
  const largest = get(channel, 'max_file_mb');
  const { fileMb: least, maxFileMb: most, fileRoomMb: more } = LIMITS;
  if (!isWhole(largest) || largest < least || largest > most) {
    const where = `channels.${name}.max_file_mb`;
    refuse('number.outOfRange', { where, least, most });
    return;
  }
  if (largest === least) return;
  const tooSmall = (value: unknown, needed: number) =>
    isWhole(value) && value > 0 && value < needed; // another value has its own problem already
  const vars = { channel: name, max_file_mb: largest };
  if (tooSmall(get(channel, 'quota_mb'), 2 * largest + more))
    refuse('quota.tooSmall', {
      ...vars,
      where: `channels.${name}.quota_mb`,
      least: 2 * largest + more,
    });
  if (tooSmall(get(archive, 'outbox_mb'), largest + more))
    refuse('outbox.tooSmall', {
      ...vars,
      where: 'archive.outbox_mb',
      least: largest + more,
    });
}

function userOf(
  name: string,
  user: unknown,
  owners: Map<string, string>,
  refuse: Refuse,
) {
  const where = `users.${shown(name)}`;
  if (!isName(name)) refuse('user.badName', { where, name: shown(name) });
  if (name === COLLECTOR) refuse('user.reserved', { where, name });
  if (!isObject(user)) {
    refuse('field.notObject', { where });
    return;
  }
  known(user, ['keys', 'quota_mb'], where, refuse);
  if (has(user, 'quota_mb'))
    refuse('quota.notForUsers', { where: `${where}.quota_mb` });
  const keys = has(user, 'keys') ? get(user, 'keys') : [];
  if (!Array.isArray(keys)) {
    refuse('user.keysNotList', { where });
    return;
  }
  if (!keys.length) refuse('user.noKeys', { where, name: shown(name) });
  if (keys.length > LIMITS.keys) {
    refuse('user.tooManyKeys', { where, most: LIMITS.keys });
    return;
  }
  // not forEach, that jumps over the holes of a list
  for (let i = 0; i < keys.length; i++)
    claim(keys[i], `${where}.keys[${i}]`, owners, refuse);
}

function channelOf(name: string, channel: unknown, data: Obj, refuse: Refuse) {
  const where = `channels.${shown(name)}`;
  if (!isName(name)) refuse('channel.badName', { where, name: shown(name) });
  if (!isObject(channel)) {
    refuse('field.notObject', { where });
    return;
  }
  known(
    channel,
    ['quota_mb', 'max_file_mb', 'keep_hours', 'members'],
    where,
    refuse,
  );
  quota(get(channel, 'quota_mb'), `${where}.quota_mb`, refuse);
  largeFiles(channel, objectOf(data, 'archive'), shown(name), refuse);
  if (has(channel, 'keep_hours'))
    whole(
      get(channel, 'keep_hours'),
      LIMITS.keepHours,
      `${where}.keep_hours`,
      refuse,
    );
  const members = get(channel, 'members');
  if (!isObject(members)) {
    refuse('channel.noMembers', { where });
    return;
  }
  for (const [member, permission] of entries(members)) {
    const vars = { where: `${where}.members`, name: shown(member) };
    if (!has(objectOf(data, 'users'), member)) refuse('member.notUser', vars);
    if (!MEMBERS.includes(permission)) refuse('member.badPermission', vars);
  }
}

function programmeFile(data: Obj, refuse: Refuse) {
  const owners = new Map<string, string>();
  for (const [name, user] of entries(mapping(data, 'users', refuse)))
    userOf(name, user, owners, refuse);
  archiveFile(data, owners, refuse);
  const channels = entries(mapping(data, 'channels', refuse));
  if (channels.length > LIMITS.channels)
    refuse('channel.tooMany', { where: 'channels', most: LIMITS.channels });
  for (const [name, channel] of channels)
    channelOf(name, channel, data, refuse);
}

/** Every problem of one file by itself. */
function load(data: unknown): Problem[] {
  const found: Problem[] = [];
  const refuse: Refuse = (key, vars) =>
    found.push(vars ? { key, vars } : { key });
  const part = isObject(data) ? get(data, 'part') : undefined;
  if (!isObject(data) || typeof part !== 'string')
    return [{ key: 'file.notObject' }];
  for (const field of ['part', 'zone', 'program', 'name'])
    if (!isPart(get(data, field))) refuse('identity.badName', { where: field });
  if (has(data, 'default_quota_mb'))
    refuse('quota.notForUsers', { where: 'default_quota_mb' });
  const ofZone = ['limits_mb'];
  const ofProgramme = ['archive', 'users', 'channels'];
  for (const [field] of entries(data))
    if ((part === ZONE ? ofProgramme : ofZone).includes(field))
      refuse(part === ZONE ? 'field.onlyInProgramme' : 'field.onlyInZone', {
        where: field,
      });
  known(
    data,
    [
      ...['part', 'zone', 'program', 'name', 'default_quota_mb'],
      ...ofZone,
      ...ofProgramme,
    ],
    '',
    refuse,
  );
  if (part === ZONE) zoneFile(data, refuse);
  else programmeFile(data, refuse);
  return found;
}

// ---- all the files

/** What the channels of a programme may hold, in MB, and its outbox. A number that is not one yet counts nothing. */
function used(data: Obj) {
  const mb = (value: unknown) => (isWhole(value) ? value : 0);
  return {
    channels: entries(objectOf(data, 'channels')).reduce(
      (sum, [, channel]) =>
        sum + (isObject(channel) ? mb(get(channel, 'quota_mb')) : 0),
      0,
    ),
    outbox: mb(get(objectOf(data, 'archive'), 'outbox_mb')),
  };
}

/** decoded key -> its user, in a programme file that is good by itself. */
function blobsOf(data: Obj): Map<string, string> {
  const { users = {}, archive } = data as unknown as ProgrammeFile;
  const blobs = new Map<string, string>();
  const add = (name: string, keys: string[]) => {
    for (const key of keys) {
      const read = sshKey(key);
      if ('blob' in read) blobs.set(read.blob, name);
    }
  };
  for (const [name, user] of entries(users))
    add(name, (user as { keys: string[] }).keys);
  if (archive) add(COLLECTOR, [archive.collector_key]);
  return blobs;
}

/** What shows only with all the files; each one is good by itself. */
function check(
  parts: Map<string, Obj>,
  refuse: (part: string, key: ProblemKey, vars: Vars) => void,
) {
  const zone = parts.get(ZONE);
  for (const [part, data] of parts)
    if (data.part !== part)
      refuse(part, 'file.wrongPart', {
        part: shown(part),
        other: String(data.part),
      });
  for (const field of ['zone', 'program', 'name']) {
    const values = new Set([...parts.values()].map(data => data[field]));
    for (const [part, data] of parts)
      if (zone ? data[field] !== zone[field] : values.size > 1)
        refuse(part, 'identity.differs', { where: field });
  }

  const limits = objectOf(zone ?? {}, 'limits_mb');
  const claims = new Map<string, [string, string][]>();
  for (const [part, data] of parts) {
    if (part === ZONE) continue;
    const limit = get(limits, part) as number | undefined;
    const { channels, outbox } = used(data);
    const total = channels + outbox;
    if (limit === undefined)
      refuse(part, 'limits.noLimit', { programme: shown(part) });
    else if (total > limit)
      refuse(part, 'limits.over', { programme: shown(part), total, limit });
    for (const [blob, name] of blobsOf(data))
      claims.set(blob, [...(claims.get(blob) ?? []), [part, name]]);
  }
  // Who had the key before keeps it, but only the host knows who: here all of them are refused.
  for (const claimants of claims.values())
    if (claimants.length > 1)
      for (const [part, name] of claimants)
        refuse(part, 'key.otherProgramme', { name });
}

/**
 * Every problem of the files of a mailbox; a part without problems is not in the result. Each file is checked by itself,
 * and then the good ones together, as `load` and `check` of mailboxlib.py.
 */
export function problems(parts: Parts): Record<string, Problem[]> {
  const found = new Map<string, Problem[]>();
  const good = new Map<string, Obj>();
  for (const [part, data] of Object.entries(parts)) {
    const list = load(data);
    if (list.length) found.set(part, list);
    else good.set(part, data as unknown as Obj);
  }
  check(good, (part, key, vars) =>
    found.set(part, [...(found.get(part) ?? []), { key, vars }]),
  );
  return Object.fromEntries(found);
}

/** The same for the files as they are in git: here also a text that is not JSON, a field twice or a 1.0 is refused. */
export function problemsOfTexts(
  texts: Record<string, string | Uint8Array>,
): Record<string, Problem[]> {
  const read = Object.entries(texts).map(
    ([part, raw]) => [part, parseFile(raw)] as const,
  );
  const files = read.flatMap(([part, r]) =>
    'file' in r ? [[part, r.file] as const] : [],
  );
  const unread = read.flatMap(([part, r]) =>
    'problem' in r ? [[part, [r.problem]] as const] : [],
  );
  return Object.fromEntries([
    ...unread,
    ...Object.entries(problems(Object.fromEntries(files))),
  ]);
}

/** The space of a programme in MB; `limit` and `free` are null when zone.json does not have it. */
export function room(parts: Parts, programme: string) {
  const files = parts as unknown as Obj;
  const value = get(objectOf(objectOf(files, ZONE), 'limits_mb'), programme);
  const limit = isWhole(value) ? value : null;
  const { channels, outbox } = used(objectOf(files, programme));
  const free = limit === null ? null : limit - channels - outbox;
  return { limit, channels, outbox, free };
}
