import cases from './cases.json';
import { applyEdits, marksBetween, titleOf, titleStart } from './edits';
import { problems } from './rules';
import { Edit, MailboxFile, ProgrammeFile, ZoneFile } from './types';

const texts = cases.cases.find(c => c.name === 'the example')!
  .texts as unknown as Record<string, string>;
const zone = (): ZoneFile => JSON.parse(texts.zone);
const sirtap = (): ProgrammeFile => JSON.parse(texts.sirtap);
const key = (JSON.parse(texts.cistest) as ProgrammeFile).users!.mlopez.keys[0];

/** The file after the edits; the one given must be the same as before. */
function after<T extends MailboxFile>(file: T, ...edits: Edit[]): T {
  const before = JSON.stringify(file);
  const sent = JSON.stringify(edits);
  const result = applyEdits(file, edits);
  expect(JSON.stringify(file)).toBe(before);
  expect(JSON.stringify(edits)).toBe(sent);
  if (!('file' in result)) throw new Error(JSON.stringify(result));
  return result.file;
}

describe('applyEdits', () => {
  it('adds a user and puts it in its channels', () => {
    const file = after(sirtap(), {
      kind: 'user.add',
      name: 'ana',
      keys: [key],
      channels: { orders: 'rw' },
    });
    const expected = sirtap();
    expected.users!.ana = { keys: [key] };
    expected.channels!.orders.members.ana = 'rw';
    expect(file).toEqual(expected);
    expect(problems({ zone: zone(), sirtap: file })).toEqual({});
  });

  it('adds and removes a key', () => {
    const [old] = sirtap().users!.jperez.keys;
    const both = after(sirtap(), {
      kind: 'user.key.add',
      name: 'jperez',
      key,
    });
    expect(both.users!.jperez.keys).toEqual([old, key]);
    const one = after(both, {
      kind: 'user.key.remove',
      name: 'jperez',
      index: 0,
    });
    expect(one.users!.jperez.keys).toEqual([key]);
  });

  it('removes a user, also from its channels', () => {
    const file = after(sirtap(), { kind: 'user.remove', name: 'jperez' });
    expect(Object.keys(file.users!)).toEqual(['app-orders']);
    expect(file.channels!.orders.members).toEqual({ 'app-orders': 'r' });
    expect(problems({ zone: zone(), sirtap: file })).toEqual({});
  });

  it('adds, changes and removes a channel', () => {
    const added = after(sirtap(), {
      kind: 'channel.add',
      name: 'drawings',
      quota_mb: 500,
      keep_hours: 24,
      members: { jperez: 'w' },
    });
    expect(added.channels!.drawings).toEqual({
      quota_mb: 500,
      keep_hours: 24,
      members: { jperez: 'w' },
    });
    const changed = after(added, {
      kind: 'channel.change',
      name: 'drawings',
      quota_mb: 600,
      max_file_mb: 200,
    });
    expect(changed.channels!.drawings).toEqual({
      quota_mb: 600,
      max_file_mb: 200,
      keep_hours: 24,
      members: { jperez: 'w' },
    });
    expect(
      after(changed, { kind: 'channel.remove', name: 'drawings' }),
    ).toEqual(sirtap());
  });

  it('sets and removes a member', () => {
    const file = after(
      sirtap(),
      {
        kind: 'member.set',
        channel: 'orders',
        name: 'app-orders',
        permission: 'rw',
      },
      { kind: 'member.remove', channel: 'orders', name: 'jperez' },
    );
    expect(file.channels!.orders.members).toEqual({ 'app-orders': 'rw' });
  });

  it('changes only the given fields of the archive, or makes it', () => {
    const file = after(sirtap(), { kind: 'archive.set', keep_days: 30 });
    expect(file.archive).toEqual({ ...sirtap().archive, keep_days: 30 });
    const { archive, users, channels, ...bare } = sirtap();
    expect(
      after(bare as ProgrammeFile, { kind: 'archive.set', ...archive! })
        .archive,
    ).toEqual(archive);
  });

  it('sets the space: the programmes of today keep their order', () => {
    const limits_mb = { new: 5, cistest: 6, sirtap: 7 };
    const file = after(zone(), { kind: 'space.set', limits_mb });
    expect(JSON.stringify(file.limits_mb)).toBe(
      '{"sirtap":7,"cistest":6,"new":5}',
    );
  });

  it('refuses a space that leaves out a programme of today', () => {
    expect(
      applyEdits(zone(), [
        { kind: 'space.set', limits_mb: { sirtap: 7, new: 5 } },
      ]),
    ).toEqual({
      problem: { key: 'edit.programmeMissing', vars: { name: 'cistest' } },
      index: 0,
    });
  });

  it('removes the key that the person saw, or none', () => {
    const file = sirtap();
    const [a] = file.users!.jperez.keys;
    file.users!.jperez.keys = [a, 'B', 'C'];
    const remove = (index: number, seen: string): Edit => ({
      kind: 'user.key.remove',
      name: 'jperez',
      index,
      key: seen,
    });
    expect(applyEdits(file, [remove(0, a), remove(1, 'B')])).toEqual({
      problem: { key: 'edit.noKey', vars: { name: 'jperez' } },
      index: 1,
    });
    expect(
      after(file, remove(0, a), remove(0, 'B')).users!.jperez.keys,
    ).toEqual(['C']);
  });

  it('starts from a file with no users and no channels', () => {
    const { users, channels, ...bare } = sirtap();
    const file = after(
      bare as ProgrammeFile,
      { kind: 'user.add', name: 'ana', keys: [key] },
      { kind: 'channel.add', name: 'c', quota_mb: 1, members: { ana: 'w' } },
    );
    expect(problems({ zone: zone(), sirtap: file })).toEqual({});
  });

  it('takes nothing from an edit but its own fields', () => {
    const file = after(sirtap(), {
      kind: 'channel.change',
      name: 'orders',
      quota_mb: 5,
      members: { x: 'w' },
      extra: 1,
    } as Edit);
    const expected = sirtap();
    expected.channels!.orders.quota_mb = 5;
    expect(file).toEqual(expected);
  });

  it('a name such as __proto__ goes in the file, so that the rules refuse it', () => {
    const file = after(sirtap(), {
      kind: 'user.add',
      name: '__proto__',
      keys: [key],
    });
    expect(problems({ zone: zone(), sirtap: file }).sirtap[0].key).toBe(
      'user.badName',
    );
  });

  const user = { keys: [key] };
  const channel = { quota_mb: 1, members: {} };
  it.each<[string, Edit]>([
    ['edit.userExists', { kind: 'user.add', name: 'jperez', ...user }],
    [
      'edit.noChannel',
      { kind: 'user.add', name: 'ana', ...user, channels: { gone: 'r' } },
    ],
    ['edit.noUser', { kind: 'user.key.add', name: 'constructor', key }],
    ['edit.noUser', { kind: 'user.key.remove', name: 'gone', index: 0 }],
    ['edit.noKey', { kind: 'user.key.remove', name: 'jperez', index: 1 }],
    ['edit.noKey', { kind: 'user.key.remove', name: 'jperez', index: -1 }],
    ...['length', '0', 0.5, null].map((index): [string, Edit] => [
      'edit.noKey',
      { kind: 'user.key.remove', name: 'jperez', index } as unknown as Edit,
    ]),
    ['edit.noUser', { kind: 'user.remove', name: 'gone' }],
    ['edit.channelExists', { kind: 'channel.add', name: 'orders', ...channel }],
    ['edit.noChannel', { kind: 'channel.change', name: 'gone' }],
    ['edit.noChannel', { kind: 'channel.remove', name: 'gone' }],
    [
      'edit.noChannel',
      { kind: 'member.set', channel: 'gone', name: 'jperez', permission: 'r' },
    ],
    [
      'edit.noUser',
      { kind: 'member.set', channel: 'orders', name: 'gone', permission: 'r' },
    ],
    [
      'edit.noChannel',
      { kind: 'member.remove', channel: 'gone', name: 'jperez' },
    ],
    [
      'edit.noMember',
      { kind: 'member.remove', channel: 'orders', name: 'toString' },
    ],
    ['edit.wrongFile', { kind: 'space.set', limits_mb: {} }],
    ['edit.unknown', { kind: 'other' } as unknown as Edit],
    ['edit.unknown', null as unknown as Edit],
  ])('%s: %j', (problem, edit) => {
    const file = sirtap();
    expect(
      applyEdits(file, [{ kind: 'archive.set', keep_days: 1 }, edit]),
    ).toEqual({ problem: expect.objectContaining({ key: problem }), index: 1 });
    expect(file).toEqual(sirtap());
  });

  it('says which edit has its object gone by an earlier one', () => {
    expect(
      applyEdits(sirtap(), [
        { kind: 'user.remove', name: 'jperez' },
        {
          kind: 'member.set',
          channel: 'orders',
          name: 'jperez',
          permission: 'w',
        },
      ]),
    ).toEqual({
      problem: { key: 'edit.noUser', vars: { name: 'jperez' } },
      index: 1,
    });
  });

  it('refuses an edit of a programme in zone.json', () => {
    expect(
      applyEdits(zone(), [{ kind: 'user.add', name: 'ana', keys: [key] }]),
    ).toEqual({ problem: { key: 'edit.wrongFile' }, index: 0 });
  });
});

describe('titleOf', () => {
  it.each<[string, Edit]>([
    [
      '[new user] [can send] sirtap: Add ana: sends in orders',
      { kind: 'user.add', name: 'ana', keys: [], channels: { orders: 'w' } },
    ],
    [
      '[new user] [can take] sirtap: Add ana: takes in orders',
      { kind: 'user.add', name: 'ana', keys: [], channels: { orders: 'r' } },
    ],
    [
      '[new user] [can send] [can take] sirtap: Add ana to 2 channels',
      {
        kind: 'user.add',
        name: 'ana',
        keys: [],
        channels: { a: 'r', b: 'rw' },
      },
    ],
    ['[new user] sirtap: Add ana', { kind: 'user.add', name: 'ana', keys: [] }],
    [
      '[new key] sirtap: Add a key to ana',
      { kind: 'user.key.add', name: 'ana', key },
    ],
    [
      'sirtap: Remove a key of ana',
      { kind: 'user.key.remove', name: 'ana', index: 0 },
    ],
    ['sirtap: Remove the user ana', { kind: 'user.remove', name: 'ana' }],
    [
      '[can send] sirtap: New channel c',
      { kind: 'channel.add', name: 'c', quota_mb: 1, members: { a: 'w' } },
    ],
    [
      '[can take] sirtap: New channel c',
      { kind: 'channel.add', name: 'c', quota_mb: 1, members: { a: 'r' } },
    ],
    [
      'sirtap: New channel c',
      { kind: 'channel.add', name: 'c', quota_mb: 1, members: {} },
    ],
    ['sirtap: Change the channel c', { kind: 'channel.change', name: 'c' }],
    ['sirtap: Remove the channel c', { kind: 'channel.remove', name: 'c' }],
    [
      '[can send] [can take] sirtap: ana sends and takes in c',
      { kind: 'member.set', channel: 'c', name: 'ana', permission: 'rw' },
    ],
    [
      '[can take] sirtap: ana takes in c',
      { kind: 'member.set', channel: 'c', name: 'ana', permission: 'r' },
    ],
    [
      'sirtap: Take ana out of c',
      { kind: 'member.remove', channel: 'c', name: 'ana' },
    ],
    ['sirtap: Change the archive', { kind: 'archive.set', keep_days: 1 }],
  ])('%s', (title, edit) => {
    expect(titleOf('sirtap', [edit])).toBe(title);
  });

  it('of the space', () => {
    expect(titleOf('zone', [{ kind: 'space.set', limits_mb: {} }])).toBe(
      'zone: Change the space of the programmes',
    );
  });

  it('of several edits has each mark once', () => {
    const add = (name: string): Edit => ({
      kind: 'user.add',
      name,
      keys: [],
      channels: { orders: 'w' },
    });
    expect(
      titleOf('sirtap', [
        { kind: 'user.remove', name: 'x' },
        add('a'),
        add('b'),
      ]),
    ).toBe('[new user] [can send] sirtap: 3 changes');
  });

  describe('with the file of now', () => {
    const [other] = sirtap().users!['app-orders'].keys;
    const [mine] = sirtap().users!.jperez.keys;
    const title = (...edits: Edit[]) => titleOf('sirtap', edits, sirtap());

    it('names the mailbox, after the marks', () => {
      expect(title({ kind: 'user.key.add', name: 'jperez', key })).toBe(
        '[new key] nato/landing sirtap: Add a key to jperez',
      );
      expect(
        titleOf('zone', [{ kind: 'space.set', limits_mb: {} }], zone()),
      ).toBe('nato/landing zone: Change the space of the programmes');
    });

    it('marks a new key among several edits, of who stays', () => {
      const add: Edit = { kind: 'user.key.add', name: 'jperez', key };
      const remove: Edit = { kind: 'user.remove', name: 'app-orders' };
      expect(title(remove, add)).toBe(
        '[new key] nato/landing sirtap: 2 changes',
      );
      const ana: Edit = { kind: 'user.add', name: 'ana', keys: [key] };
      expect(
        title(ana, { kind: 'user.key.add', name: 'ana', key: other }),
      ).toBe('[new user] nato/landing sirtap: 2 changes');
    });

    it('does not mark a key that was there, also with another comment', () => {
      expect(
        title(
          { kind: 'user.key.remove', name: 'jperez', index: 0 },
          {
            kind: 'user.key.add',
            name: 'jperez',
            key: `${mine.split(' ').slice(0, 2).join(' ')} other`,
          },
        ),
      ).toBe('nato/landing sirtap: 2 changes');
    });

    it('marks a key of the archive only when it is another', () => {
      const { archive } = sirtap();
      expect(title({ kind: 'archive.set', ...archive })).toBe(
        'nato/landing sirtap: Change the archive',
      );
      const marked = '[archive key] nato/landing sirtap: Change the archive';
      expect(title({ kind: 'archive.set', collector_key: other })).toBe(marked);
      const public_key = archive!.public_key.replace(
        'BLOCK-----\n',
        'BLOCK-----\nComment: x\n',
      );
      expect(title({ kind: 'archive.set', public_key })).toBe(marked);
    });

    it('is never longer than GitHub takes', () => {
      const long = 'a'.repeat(64);
      const part = 'p'.repeat(32);
      const file = { ...sirtap(), part, zone: 'z'.repeat(6) };
      file.channels![long] = file.channels!.orders;
      const edits: Edit[] = [
        { kind: 'user.add', name: long, keys: [], channels: { [long]: 'rw' } },
      ];
      expect(titleOf(part, edits, file).length).toBeLessThanOrEqual(256);
    });
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'does not know the permission %s',
    permission => {
      expect(
        titleOf('sirtap', [
          { kind: 'member.set', channel: 'c', name: 'ana', permission } as Edit,
        ]),
      ).toBe('[can send] [can take] sirtap: ana (…) in c');
    },
  );

  it('never has a name that could not be one', () => {
    const name = '@someone';
    expect(titleOf('sirtap', [{ kind: 'user.remove', name }])).toBe(
      'sirtap: Remove the user (…)',
    );
  });
});

describe('the marks of a title', () => {
  const file = (members: Record<string, 'r' | 'w' | 'rw'>): ProgrammeFile => ({
    part: 'sirtap',
    zone: 'nato',
    program: 'landing',
    name: 'sftpgo-0',
    users: { ana: { keys: [key] }, eva: { keys: [key] } },
    channels: { c: { quota_mb: 1, members } },
  });
  const set = (permission: 'r' | 'w' | 'rw'): Edit => ({
    kind: 'member.set',
    channel: 'c',
    name: 'ana',
    permission,
  });
  const marks = (title: string) => title.match(/\[[a-z ]+\]/g) ?? [];

  it.each<['r' | 'w' | 'rw' | undefined, 'r' | 'w' | 'rw', string[]]>([
    [undefined, 'r', ['[can take]']],
    [undefined, 'w', ['[can send]']],
    [undefined, 'rw', ['[can send]', '[can take]']],
    ['r', 'rw', ['[can send]']],
    ['w', 'rw', ['[can take]']],
    ['r', 'w', ['[can send]']],
    ['w', 'r', ['[can take]']],
    ['rw', 'r', []],
    ['rw', 'w', []],
    ['r', 'r', []],
  ])('from %s to %s, by an edit and between two files', (was, is, expected) => {
    const before = file(was ? { ana: was } : {});
    expect(marks(titleOf('sirtap', [set(is)], before))).toEqual(expected);
    expect(
      marks(titleStart(marksBetween(before, file({ ana: is })), 'sirtap')),
    ).toEqual(expected);
  });

  it('a new channel with members, and a member who goes and comes back', () => {
    const edit = (members: Record<string, 'r'>): Edit => ({
      kind: 'channel.add',
      name: 'd',
      quota_mb: 1,
      members,
    });
    const of = (...edits: Edit[]) =>
      marks(titleOf('sirtap', edits, file({ ana: 'r' })));
    expect(of(edit({ ana: 'r' }))).toEqual(['[can take]']);
    expect(of(edit({}))).toEqual([]);
    expect(
      of({ kind: 'member.remove', channel: 'c', name: 'ana' }, set('r')),
    ).toEqual([]);
  });

  it('a user who is taken out and added again, who may be another person', () => {
    const other = sirtap().users!['app-orders'].keys[0];
    const before = file({ ana: 'rw' });
    const out: Edit = { kind: 'user.remove', name: 'ana' };
    const add = (more: object): Edit =>
      ({ kind: 'user.add', name: 'ana', keys: [other], ...more }) as Edit;
    const of = (...edits: Edit[]) => marks(titleOf('sirtap', edits, before));
    const all = ['[new user]', '[new key]', '[can send]', '[can take]'];
    expect(of(out, add({ channels: { c: 'rw' } }))).toEqual(all);
    expect(of(out, add({}), set('rw'))).toEqual(all);
    expect(of(out, add({ channels: { c: 'r' } }))).toEqual([
      '[new user]',
      '[new key]',
      '[can take]',
    ]);
    expect(of(out, add({}))).toEqual(['[new user]', '[new key]']);
  });

  it('nobody, for a channel that is made again with the same members', () => {
    const again = (members: Record<string, 'r' | 'rw'>): Edit[] => [
      { kind: 'channel.remove', name: 'c' },
      { kind: 'channel.add', name: 'c', quota_mb: 1, members },
    ];
    const of = (edits: Edit[]) =>
      marks(titleOf('sirtap', edits, file({ ana: 'r' })));
    expect(of(again({ ana: 'r' }))).toEqual([]);
    expect(of(again({ ana: 'rw' }))).toEqual(['[can send]']);
    expect(of(again({ ana: 'r', eva: 'r' }))).toEqual(['[can take]']);
  });

  it('a programme that had no space, because its users can sign in with it', () => {
    const space = (limits_mb: Record<string, number>): Edit => ({
      kind: 'space.set',
      limits_mb,
    });
    const now = zone();
    const more = { ...now.limits_mb, other: 1000 };
    expect(marks(titleOf('zone', [space(more)], now))).toEqual([
      '[new programme]',
    ]);
    expect(marks(titleOf('zone', [space({ ...now.limits_mb })], now))).toEqual(
      [],
    );
    expect(marksBetween({ ...now, limits_mb: more }, now).newProgramme).toBe(
      false,
    );
  });

  it('are all there, whole and first, in the longest title', () => {
    const other = sirtap().users!['app-orders'].keys[0];
    const { archive } = sirtap();
    const before = { ...file({}), zone: 'z'.repeat(6), archive };
    const title = titleOf(
      'p'.repeat(32),
      [
        { kind: 'user.key.add', name: 'ana', key: other },
        {
          kind: 'user.add',
          name: 'x'.repeat(64),
          keys: [key],
          channels: { c: 'rw' },
        },
        { kind: 'archive.set', collector_key: other },
      ],
      before,
    );
    expect(title.length).toBeLessThanOrEqual(256);
    expect(title).toMatch(
      /^\[new user\] \[new key\] \[can send\] \[can take\] \[archive key\] z{6}\/landing p{32}: 3 changes$/,
    );
  });
});
