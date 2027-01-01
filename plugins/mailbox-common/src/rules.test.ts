import { TextDecoder, TextEncoder } from 'util';
import cases from './cases.json';
import {
  DEFAULTS,
  NOT_SHOWN,
  parseFile,
  problems,
  problemsOfTexts,
  room,
  sshKey,
} from './rules';
import { Parts, PROBLEM_KEYS, ProgrammeFile, ZoneFile } from './types';

// jsdom does not have it; the browsers and Node do
Object.assign(globalThis, { TextDecoder });

type Case = {
  name: string;
  texts: Record<string, string>;
  refused: string[];
  fill?: number;
};

const all = cases.cases as unknown as Case[];
const textsOf = (c: Case) =>
  Object.fromEntries(
    Object.entries(c.texts).map(([part, text]) => [
      part,
      text.replace('@FILL@', 'A'.repeat(c.fill ?? 0)),
    ]),
  );
const example = (): { zone: ZoneFile; sirtap: ProgrammeFile } =>
  JSON.parse(
    `{"zone":${all.find(c => c.name === 'the example')!.texts.zone},"sirtap":${
      all.find(c => c.name === 'the example')!.texts.sirtap
    }}`,
  );
const caseProblems = (name: string) =>
  problemsOfTexts(textsOf(all.find(c => c.name === name)!));

describe('the same answer as mailboxlib.py', () => {
  it.each(all.map(c => [c.name, c] as const))('%s', (_, c) => {
    expect(Object.keys(problemsOfTexts(textsOf(c))).sort()).toEqual(c.refused);
  });

  it('has the same defaults', () => {
    expect(DEFAULTS).toEqual(cases.defaults);
  });

  it('the cases reach every reason to refuse a file', () => {
    const seen = new Set(
      all.flatMap(c =>
        Object.values(problemsOfTexts(textsOf(c))).flatMap(list =>
          list.map(p => p.key),
        ),
      ),
    );
    expect(
      PROBLEM_KEYS.filter(key => !key.startsWith('edit.') && !seen.has(key)),
      // the host tells these ones: its limit of size, and the name that it published
    ).toEqual(['file.tooLarge', 'identity.nameFixed']);
    expect(new Set(PROBLEM_KEYS).size).toBe(PROBLEM_KEYS.length);
  });
});

describe('a file that is too large', () => {
  const most = 1024 * 1024;
  it('is refused as that, and one of just that size is not', () => {
    const file = JSON.stringify({ part: 'x' });
    const large = file + ' '.repeat(most - file.length);
    expect(parseFile(large)).toEqual({ file: { part: 'x' } });
    const problem = { key: 'file.tooLarge', vars: { most: '1 MB' } };
    expect(parseFile(`${large} `)).toEqual({ problem });
    expect(parseFile(new TextEncoder().encode(`${large} `))).toEqual({
      problem,
    });
  });
});

describe('what a problem says', () => {
  it.each([
    [
      'large files: quota one short',
      'quota.tooSmall',
      { where: 'channels.orders.quota_mb', least: 2112, max_file_mb: 1024 },
    ],
    [
      'large files: outbox one short',
      'outbox.tooSmall',
      { where: 'archive.outbox_mb', least: 1088, channel: 'orders' },
    ],
    ['11 keys', 'user.tooManyKeys', { where: 'users.jperez', most: 10 }],
    [
      'the same key in two users',
      'key.repeated',
      { where: 'users.app-orders.keys[0]', other: 'users.jperez.keys[0]' },
    ],
    [
      "permission 'wr'",
      'member.badPermission',
      { where: 'channels.orders.members', name: 'jperez' },
    ],
    [
      '30000 MB in a limit of 29999',
      'limits.over',
      { programme: 'sirtap', total: 30000, limit: 29999 },
    ],
  ])('%s', (name, key, vars) => {
    expect(caseProblems(name)).toEqual({
      sirtap: [{ key, vars: expect.objectContaining(vars) }],
    });
  });

  it('gives every problem of a file at once', () => {
    const { zone, sirtap } = example();
    sirtap.users!.jperez.keys = [];
    sirtap.channels!.orders.quota_mb = 0;
    expect(problems({ zone, sirtap }).sirtap.map(p => p.key)).toEqual([
      'user.noKeys',
      'quota.notWhole',
    ]);
  });

  it('never repeats what could be a key', () => {
    const { zone, sirtap } = example();
    const secret = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU/AAAA+b25l';
    Object.assign(sirtap, { [secret]: 1 });
    Object.assign(sirtap.users!, {
      [secret]: { keys: [secret], [secret]: 1 },
      '\u202eabc': { keys: ['x'] },
    });
    sirtap.channels!.orders.members[secret] = 'r';
    const found = problems({ zone, sirtap });
    expect(found.sirtap.length).toBeGreaterThan(5);
    expect(JSON.stringify(found)).not.toContain(secret);
    expect(JSON.stringify(found)).not.toContain('\u202e');
    expect(JSON.stringify(found)).toContain(NOT_SHOWN);
  });
});

describe('objects of a page', () => {
  it('a field that is undefined is a field that is not there', () => {
    const { zone, sirtap } = example();
    sirtap.channels!.orders.keep_hours = undefined;
    Object.assign(sirtap, { extra: undefined });
    expect(problems({ zone, sirtap })).toEqual({});
  });

  it.each([null, undefined, 1, 'x', [], {}, { part: 1 }])(
    'a part that is %p is refused',
    value => {
      expect(problems({ zone: value } as unknown as Parts)).toEqual({
        zone: [{ key: 'file.notObject' }],
      });
    },
  );

  it('a part called __proto__ is not lost', () => {
    const parts = Object.fromEntries([['__proto__', {}]]) as unknown as Parts;
    expect(Object.keys(problems(parts))).toEqual(['__proto__']);
  });

  it.each([NaN, Infinity, 1.5])('%p is not a number of MB', value => {
    const { zone } = example();
    zone.limits_mb.sirtap = value;
    expect(problems({ zone }).zone[0].key).toBe('quota.notWhole');
  });
});

describe('parseFile', () => {
  const zoneText = all[0].texts.zone;
  const bytes = (text: string) =>
    Uint8Array.from(text, letter => letter.charCodeAt(0));

  it('gives the content as it is written', () => {
    expect(parseFile(zoneText)).toEqual({ file: JSON.parse(zoneText) });
    expect(parseFile(bytes(zoneText))).toEqual({ file: JSON.parse(zoneText) });
  });

  it.each([
    ['bytes that are not UTF-8', bytes(`${zoneText.slice(0, -1)},"\xff":1}`)],
    ['a byte order mark in bytes', bytes(`\xef\xbb\xbf${zoneText}`)],
    ['half a character', `{"part":"zone","\ud800":1}`],
    ['very deep', '['.repeat(100000) + ']'.repeat(100000)],
  ])('%s is refused', (_, raw) => {
    expect(parseFile(raw)).toEqual({ problem: { key: 'file.notJson' } });
  });

  it('keeps a field called __proto__, so that it is refused', () => {
    const read = parseFile('{"part":"zone","__proto__":{"zone":"nato"}}');
    expect('file' in read && Object.keys(read.file)).toEqual([
      'part',
      '__proto__',
    ]);
  });
});

describe('sshKey', () => {
  it('gives the type and the decoded key', () => {
    const { sirtap } = example();
    const read = sshKey(sirtap.users!.jperez.keys[0]);
    expect(read).toEqual({ type: 'ssh-ed25519', blob: expect.any(String) });
    expect('blob' in read && read.blob.length).toBe(51);
  });
});

describe('room', () => {
  it('is what is left of the limit after the channels and the outbox', () => {
    expect(room(example(), 'sirtap')).toEqual({
      limit: 40000,
      channels: 10000,
      outbox: 20000,
      free: 10000,
    });
  });

  it('may be negative', () => {
    const parts = example();
    parts.zone.limits_mb.sirtap = 1;
    expect(room(parts, 'sirtap').free).toBe(-29999);
  });

  it('of a programme without its file is the whole limit', () => {
    expect(room({ zone: example().zone }, 'cistest')).toEqual({
      limit: 20000,
      channels: 0,
      outbox: 0,
      free: 20000,
    });
  });

  it('is not known without a limit', () => {
    const { zone, sirtap } = example();
    const unknown = { limit: null, channels: 10000, outbox: 20000, free: null };
    expect(room({ sirtap }, 'sirtap')).toEqual(unknown);
    expect(room({ zone, constructor: sirtap }, 'constructor')).toEqual(unknown);
  });

  it('counts nothing for a number that is not one yet', () => {
    const { zone, sirtap } = example();
    sirtap.channels!.orders.quota_mb = NaN;
    expect(room({ zone, sirtap }, 'sirtap').channels).toBe(0);
  });
});
