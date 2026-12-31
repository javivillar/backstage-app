import { applyEdits, type Edit, type Parts, problems } from '@internal/backstage-plugin-mailbox-common';
import { checkForm, editName, type FormInput, type FormKind, formOf, gbText, isPrivate, isProgramme, keyName, linesOf, marksOf, mbOf, rebase, reviewOf, sizeText, takeOut, type Target, type Values } from './mailboxForms';
import { formParts, KEYS, pgp, PRIVATE } from './mailboxFormsFixture';

const input = (kind: FormKind, target?: Target, more: Partial<FormInput> = {}): FormInput => ({ kind, parts: formParts(), part: kind === 'space.set' ? 'zone' : 'sirtap', edits: [], target, ...more });
const check = (i: FormInput, v: Values = {}) => checkForm(i, v)!;
const starts = (i: FormInput) => Object.fromEntries(formOf(i).fields.map(f => [f.id, f.start]));
const keysOf = (list?: Array<{ key: string }>) => (list ?? []).map(p => p.key);
const state = (c: ReturnType<typeof check>, key: string) => c.checks.find(x => x.key === key)?.state;

it('starts from a mailbox that the rules accept', () => expect(problems(formParts())).toEqual({}));

describe('sizes', () => {
  it.each([[8000, '8'], [1024, '1.024'], [10240, '10.24'], [1, '0.001'], [500, '0.5'], [0, '0']])('%d MB is %s GB, and back', (mb, text) => {
    expect(gbText(mb)).toBe(text);
    expect(mbOf(text)).toBe(mb);
  });
  it.each(['', 'x', '1.2345', '-1', '1e3', '1.', '.5', '1 000'])('%j is not a size', text => expect(mbOf(text)).toBeNaN());
  it('takes a comma', () => expect(mbOf(' 1,5 ')).toBe(1500));
  it('has nothing for what is not a whole number', () => expect([undefined, null, 1.5, '8', -1].map(gbText)).toEqual(['', '', '', '', '']));
  it('is said exactly', () => expect([800, 1000, 10240].map(sizeText)).toEqual(['800 MB', '1 GB', '10.24 GB']));
});

describe('keys', () => {
  it.each([PRIVATE, 'PuTTY-User-Key-File-3: x', '-----BEGIN PGP PRIVATE KEY BLOCK-----', 'b3BlbnNzaC1rZXktdjEAAAAA', '-----BEGIN RSA PRIVATE KEY----- x'])('%j is private', text => expect(isPrivate(text)).toBe(true));
  it('a public one is not', () => expect([KEYS.edge, pgp('x'), ''].map(isPrivate)).toEqual([false, false, false]));
  it('is named by its type, its end and its comment, with no letter that turns the text round', () => {
    expect(keyName(KEYS.edge)).toBe(`ssh-ed25519 …${KEYS.edge.split(' ')[1].slice(-8)} edge@test`);
    expect(keyName('ssh-ed25519 AAAABBBBCCCC a\u202eb')).toBe('ssh-ed25519 …BBBBCCCC a?b');
    expect(keyName(PRIVATE)).toBe('(…)');
  });
});

describe('the edit of each form', () => {
  const cases: Array<[FormKind, Target | undefined, Values, Edit]> = [
    ['user.add', undefined, { name: ' ana ', key: ` ${KEYS.fresh}\n`, channel: 'orders', permission: 'w' }, { kind: 'user.add', name: 'ana', keys: [KEYS.fresh], channels: { orders: 'w' } }],
    ['user.add', undefined, { name: 'ana', key: KEYS.fresh }, { kind: 'user.add', name: 'ana', keys: [KEYS.fresh] }],
    ['user.key.add', { user: 'edge' }, { key: KEYS.fresh }, { kind: 'user.key.add', name: 'edge', key: KEYS.fresh }],
    ['user.key.remove', { user: 'core' }, { key: KEYS.core2 }, { kind: 'user.key.remove', name: 'core', index: 1, key: KEYS.core2 }],
    ['user.remove', { user: 'edge' }, {}, { kind: 'user.remove', name: 'edge' }],
    ['channel.add', undefined, { name: 'invoices', quota_mb: '1.5', sender: 'edge', taker: 'core' }, { kind: 'channel.add', name: 'invoices', quota_mb: 1500, max_file_mb: 100, keep_hours: 72, members: { edge: 'w', core: 'r' } }],
    ['channel.add', undefined, { name: 'invoices', quota_mb: '1', sender: 'edge', taker: 'edge' }, { kind: 'channel.add', name: 'invoices', quota_mb: 1000, max_file_mb: 100, keep_hours: 72, members: { edge: 'rw' } }],
    ['channel.change', { channel: 'orders' }, { keep_hours: '96' }, { kind: 'channel.change', name: 'orders', keep_hours: 96 }],
    ['channel.remove', { channel: 'orders' }, {}, { kind: 'channel.remove', name: 'orders' }],
    ['member.set', { channel: 'orders' }, { user: 'edge', permission: 'rw' }, { kind: 'member.set', channel: 'orders', name: 'edge', permission: 'rw' }],
    ['member.set', { channel: 'orders', user: 'core' }, { permission: 'rw' }, { kind: 'member.set', channel: 'orders', name: 'core', permission: 'rw' }],
    ['member.remove', { channel: 'orders', user: 'core' }, {}, { kind: 'member.remove', channel: 'orders', name: 'core' }],
    ['archive.set', undefined, { limit_gb: '120' }, { kind: 'archive.set', limit_gb: 120 }],
    ['archive.key', undefined, { public_key: `${pgp('new')}\n` }, { kind: 'archive.set', public_key: pgp('new') }],
    ['archive.collector', undefined, { collector_key: KEYS.fresh }, { kind: 'archive.set', collector_key: KEYS.fresh }],
    ['space.set', undefined, { 'limit:sirtap': '45' }, { kind: 'space.set', limits_mb: { sirtap: 45000, cistest: 20000 } }],
    ['space.set', undefined, { programme: 'a400m', programme_mb: '5' }, { kind: 'space.set', limits_mb: { sirtap: 40000, cistest: 20000, a400m: 5000 } }],
  ];
  it.each(cases)('%s %j %j', (kind, target, values, edit) => {
    const c = check(input(kind, target), values);
    expect(c.edit).toEqual(edit);
    expect({ byField: c.byField, general: c.general, blank: c.blank, canAdd: c.canAdd, canAsk: c.canAsk }).toEqual({ byField: {}, general: [], blank: [], canAdd: true, canAsk: true });
  });
  it('never writes a value that nobody touched, nor rounds it', () => {
    const i = input('channel.change', { channel: 'orders' });
    expect(starts(i)).toEqual({ quota_mb: '10.24', max_file_mb: '100', keep_hours: '72' });
    const c = check(i, { quota_mb: '10.24', keep_hours: '80' });
    expect(c.edit).toEqual({ kind: 'channel.change', name: 'orders', keep_hours: 80 });
  });
  it.each<[FormKind, Target | undefined, Values]>([
    ['channel.change', { channel: 'orders' }, {}], ['channel.change', { channel: 'orders' }, { quota_mb: '10.240', max_file_mb: '0100' }], ['member.set', { channel: 'orders', user: 'core' }, { permission: 'r' }],
    ['archive.set', undefined, {}], ['archive.key', undefined, { public_key: pgp('sirtap') }], ['space.set', undefined, {}],
  ])('cannot send %s %j %j: nothing changes', (kind, target, values) => {
    const c = check(input(kind, target), values);
    expect(c).toMatchObject({ lines: [], canAdd: false, canAsk: false });
  });
  it('cannot send what only undoes the basket, but it can add it', () => {
    const c = check(input('user.remove', { user: 'ana' }, { edits: [{ kind: 'user.add', name: 'ana', keys: [KEYS.fresh] }] }));
    expect(c).toMatchObject({ canAdd: true, canAsk: false });
  });
});

describe('what is wrong, and where', () => {
  it.each<[FormKind, Target | undefined, Values, string, string]>([
    ['user.add', undefined, { name: 'Ana', key: KEYS.fresh }, 'name', 'user.badName'],
    ['user.add', undefined, { name: 'archive-collector', key: KEYS.fresh }, 'name', 'user.reserved'],
    ['user.add', undefined, { name: 'edge', key: KEYS.fresh }, 'name', 'edit.userExists'],
    ['user.add', undefined, { name: 'ana', key: 'hello' }, 'key', 'key.badType'],
    ['user.add', undefined, { name: 'ana', key: KEYS.edge }, 'key', 'key.repeated'],
    ['user.add', undefined, { name: 'ana', key: KEYS.collector }, 'key', 'key.repeated'],
    ['user.add', undefined, { name: 'ana', key: KEYS.trial }, 'key', 'key.otherProgramme'],
    ['user.key.add', { user: 'edge' }, { key: KEYS.edge }, 'key', 'key.repeated'],
    ['user.key.remove', { user: 'edge' }, { key: KEYS.edge }, 'key', 'user.noKeys'],
    ['channel.add', undefined, { name: 'a..b', quota_mb: '1' }, 'name', 'channel.badName'],
    ['channel.add', undefined, { name: 'orders', quota_mb: '1' }, 'name', 'edit.channelExists'],
    ['channel.change', { channel: 'orders' }, { quota_mb: '1.2345' }, 'quota_mb', 'quota.notWhole'],
    ['channel.change', { channel: 'orders' }, { quota_mb: '30' }, 'quota_mb', 'limits.over'],
    ['channel.change', { channel: 'orders' }, { max_file_mb: '99' }, 'max_file_mb', 'number.outOfRange'],
    ['channel.change', { channel: 'orders' }, { max_file_mb: '1024', quota_mb: '2' }, 'quota_mb', 'quota.tooSmall'],
    ['channel.change', { channel: 'orders' }, { keep_hours: '169' }, 'keep_hours', 'number.outOfRange'],
    ['archive.set', undefined, { keep_days: '0' }, 'keep_days', 'number.outOfRange'],
    ['archive.set', undefined, { limit_gb: '1.5' }, 'limit_gb', 'number.outOfRange'],
    ['archive.set', undefined, { outbox_mb: '30' }, 'outbox_mb', 'limits.over'],
    ['archive.set', undefined, { outbox_mb: '1' }, 'outbox_mb', 'outbox.tooSmall'],
    ['archive.key', undefined, { public_key: 'hello' }, 'public_key', 'archive.badPublicKey'],
    ['archive.collector', undefined, { collector_key: KEYS.edge }, 'collector_key', 'key.repeated'],
    ['archive.collector', undefined, { collector_key: KEYS.trial }, 'collector_key', 'key.otherProgramme'],
    ['space.set', undefined, { 'limit:sirtap': '20' }, 'limit:sirtap', 'limits.over'],
    ['space.set', undefined, { 'limit:sirtap': 'x' }, 'limit:sirtap', 'quota.notWhole'],
    ['space.set', undefined, { programme: 'A 1', programme_mb: '5' }, 'programme', 'limits.badName'],
    ['space.set', undefined, { programme: 'a400m', programme_mb: 'x' }, 'programme_mb', 'quota.notWhole'],
    ['space.set', undefined, { programme: 'sirtap', programme_mb: '5' }, 'programme', 'form.programmeThere'],
  ])('%s %j %j', (kind, target, values, field, key) => {
    const c = check(input(kind, target), values);
    expect(keysOf(c.byField[field])).toContain(key);
    expect(c).toMatchObject({ general: [], canAdd: false, canAsk: false });
  });
  it('says apart what is not filled in yet', () => {
    expect(check(input('user.add'))).toMatchObject({ blank: ['name', 'key'], byField: {}, general: [], canAsk: false });
    expect(check(input('space.set'), { programme: 'a400m' })).toMatchObject({ blank: ['programme_mb'], canAsk: false });
    expect(check(input('member.set', { channel: 'orders' }))).toMatchObject({ blank: ['user'], general: [], canAsk: false });
  });
  it('a check is good only when it was really looked at', () => {
    const c = check(input('channel.add'), { name: 'BAD', quota_mb: '1' });
    expect([state(c, 'channelName'), state(c, 'channelFree'), state(c, 'fits')]).toEqual(['bad', 'ok', 'ok']);
    expect(state(check(input('user.add'), { name: 'BAD', key: KEYS.trial }), 'keyFree')).toBe('todo');
    expect(state(check(input('channel.change', { channel: 'orders' }), { quota_mb: '' }), 'fits')).toBe('todo');
  });
  it('a new archive of less than 5 years says what the backup server needs', () => {
    const parts: Parts = formParts();
    delete parts.sirtap;
    const days = (keep_days: string, more: Partial<FormInput> = {}) => check(input('archive.set', undefined, { parts, ...more }), { keep_days }).checks.filter(c => c.key.startsWith('days')).slice(1);
    expect(days('30')).toEqual([{ key: 'daysSetup', vars: { days: 30 }, state: 'warn' }]);
    expect([days('1825'), days('0'), days('')]).toEqual([[], [], []]);
    // one that is only in the basket is still new for the backup server
    const edits: Edit[] = [{ kind: 'archive.set', public_key: pgp('n'), collector_key: KEYS.fresh, keep_days: 1825, limit_gb: 10, outbox_mb: 2000 }];
    expect(days('30', { edits })).toEqual([{ key: 'daysSetup', vars: { days: 30 }, state: 'warn' }]);
    expect(days('30', { parts: formParts() })).toEqual([{ key: 'daysLess', state: 'warn' }]);
  });
  describe('the space of a programme whose file cannot be read', () => {
    const parts = () => { const { cistest: _, ...rest } = formParts(); return rest as Parts; };
    const space = (v: Values) => check(input('space.set', undefined, { parts: parts(), unread: ['cistest'] }), v);
    it('is not known, and not 0', () => {
      expect(formOf(input('space.set', undefined, { parts: parts(), unread: ['cistest'] })).fields[1]).toMatchObject({ id: 'limit:cistest', help: 'limitUnread' });
      expect(['45', '40'].map(gb => state(space({ 'limit:sirtap': gb }), 'allGiven'))).toEqual(['todo', 'todo']);
      expect(state(space({ 'limit:cistest': '19' }), 'allGiven')).toBe('todo');
    });
    it('cannot go down, and can go up', () => {
      expect(space({ 'limit:cistest': '19' })).toMatchObject({ canAsk: false, byField: { 'limit:cistest': [{ key: 'form.limitUnread', vars: { name: 'cistest' } }] } });
      expect(space({ 'limit:cistest': '21' })).toMatchObject({ canAsk: true });
      const edit: Edit = { kind: 'space.set', limits_mb: { sirtap: 40000, cistest: 19000 } };
      expect(reviewOf(parts(), 'zone', [edit], undefined, ['cistest']).problems).toEqual([{ key: 'form.limitUnread', vars: { name: 'cistest' } }]);
    });
    it('nor is it known that nobody there has a key', () => expect(state(check(input('user.key.add', { user: 'edge' }, { parts: parts(), unread: ['cistest'] }), { key: KEYS.fresh }), 'keyFree')).toBe('todo'));
  });
  describe('a programme that has less space than it has given out', () => {
    const parts = () => { const p = formParts(); p.zone.limits_mb.sirtap = 30000; return p; };
    const space = (v: Values) => check(input('space.set', undefined, { parts: parts() }), v);
    it('cannot go down more', () => {
      expect(space({ 'limit:sirtap': '29' })).toMatchObject({ canAsk: false, byField: { 'limit:sirtap': [{ key: 'form.needs', vars: { programme: 'sirtap', least: 33240 } }] } });
      expect(state(space({ 'limit:sirtap': '29' }), 'allGiven')).toBe('bad');
      expect(keysOf(reviewOf(parts(), 'zone', [{ kind: 'space.set', limits_mb: { sirtap: 29000, cistest: 20000 } }]).problems)).toEqual(['form.needs']);
    });
    it('cannot go up to less than it takes: the backend refuses it', () => {
      const c = space({ 'limit:sirtap': '31' });
      expect(c).toMatchObject({ canAsk: false, byField: { 'limit:sirtap': [{ key: 'form.needs', vars: { programme: 'sirtap', least: 33240 } }] } });
      expect(state(c, 'allGiven')).toBe('bad');
      expect(space({ 'limit:sirtap': '33.24' }).canAsk).toBe(true);
    });
    it('can stay while another one changes, and there is no green check', () => {
      for (const v of [{ 'limit:cistest': '21' }, { 'limit:cistest': '19' }] as Values[]) {
        const c = space(v);
        expect(c.canAsk).toBe(true);
        expect(c.checks.find(x => x.key === 'overStill')).toEqual({ key: 'overStill', vars: { programmes: 'sirtap' }, state: 'warn' });
        expect(state(c, 'allGiven')).toBeUndefined();
      }
    });
  });
  it('says one hour and one day', () => {
    const one = (e: Edit) => reviewOf(formParts(), 'sirtap', [e]).items[0].lines.map(l => l.key);
    expect(one({ kind: 'channel.change', name: 'orders', keep_hours: 1 })).toEqual(['channel.hours.one']);
    expect(one({ kind: 'channel.add', name: 'x', quota_mb: 1000, keep_hours: 1, members: {} })).toEqual(['channel.new.one']);
    expect(one({ kind: 'archive.set', keep_days: 1 })).toEqual(['archive.days.one']);
    const { archive: _, channels: __, ...none } = formParts().sirtap;
    expect(reviewOf({ ...formParts(), sirtap: none }, 'sirtap', [{ kind: 'archive.set', public_key: pgp('n'), collector_key: KEYS.fresh, keep_days: 1, limit_gb: 1, outbox_mb: 2000 }]).items[0].lines.map(l => l.key)).toEqual(['archive.new.one']);
  });
  it('says how much is free, with what the channel has already', () => {
    const c = check(input('channel.change', { channel: 'orders' }));
    expect(c.checks.find(x => x.key === 'fits')).toEqual({ key: 'fits', state: 'ok', vars: { part: 'sirtap', free: '17 GB' } });
  });
  it('an old problem of another programme stops nobody', () => {
    const parts = formParts();
    parts.cistest.users!.trial.keys = [];
    expect(check(input('user.key.add', { user: 'edge' }, { parts }), { key: KEYS.fresh })).toMatchObject({ general: [], canAsk: true });
  });
  it('an old problem of this file stops the pull request, but not the basket', () => {
    const parts = formParts();
    parts.sirtap.users!.old = { keys: [] };
    const c = check(input('user.key.add', { user: 'edge' }, { parts }), { key: KEYS.fresh });
    expect(keysOf(c.general)).toEqual(['user.noKeys']);
    expect(c).toMatchObject({ canAdd: true, canAsk: false });
  });
  it('asks to accept what cannot be undone', () => {
    const confirm = (kind: FormKind, t?: Target, v?: Values) => check(input(kind, t), v).confirm;
    expect([confirm('user.remove', { user: 'edge' }), confirm('channel.remove', { channel: 'orders' }), confirm('archive.key')]).toEqual(['user.remove', 'channel.remove', 'archive.key']);
    expect([confirm('channel.change', { channel: 'orders' }, { keep_hours: '71' }), confirm('channel.change', { channel: 'orders' }, { keep_hours: '73' }), confirm('user.add')]).toEqual(['sooner', undefined, undefined]);
  });
  it('warns when nobody can send or take any more', () => {
    const c = check(input('member.remove', { channel: 'orders', user: 'edge' }));
    expect([state(c, 'sender.none'), state(c, 'taker.some')]).toEqual(['warn', 'ok']);
  });
});

describe('over the basket', () => {
  it('looks at git and the basket together', () => {
    const edits: Edit[] = [{ kind: 'user.add', name: 'ana', keys: [KEYS.fresh] }, { kind: 'user.key.remove', name: 'core', index: 0, key: KEYS.core }];
    expect(formOf(input('member.set', { channel: 'orders' }, { edits })).fields[0].options!.map(o => o.value)).toEqual(['', 'ana']);
    expect(formOf(input('user.key.remove', { user: 'core' }, { edits })).fields[0].options!.map(o => o.value)).toEqual(['', KEYS.core2]);
    expect(keysOf(check(input('user.key.add', { user: 'edge' }, { edits }), { key: KEYS.fresh }).byField.key)).toEqual(['key.repeated']);
  });
  it.each<[FormKind, Target, Edit, string]>([
    ['user.key.add', { user: 'edge' }, { kind: 'user.remove', name: 'edge' }, 'edit.noUser'],
    ['member.set', { user: 'edge', channel: 'orders' }, { kind: 'channel.remove', name: 'orders' }, 'edit.noChannel'],
    ['member.remove', { user: 'edge', channel: 'orders' }, { kind: 'member.remove', channel: 'orders', name: 'edge' }, 'edit.noMember'],
  ])('%s of what an earlier edit removed has no form', (kind, target, edit, key) => {
    expect(formOf(input(kind, target, { edits: [edit] }))).toMatchObject({ gone: { key }, fields: [] });
    expect(checkForm(input(kind, target, { edits: [edit] }), {})).toBeUndefined();
  });
  it('has no form over a file that cannot be read', () => expect(formOf(input('user.add', undefined, { unread: ['sirtap'] }))).toMatchObject({ gone: { key: 'form.unread' }, fields: [] }));
  it('names a key also by its fingerprint, that follows it when another one goes', () => {
    const edits: Edit[] = [{ kind: 'user.key.remove', name: 'core', index: 0, key: KEYS.core }];
    const [, option] = formOf(input('user.key.remove', { user: 'core' }, { edits, fingerprints: { core: ['SHA256:one', 'SHA256:two'] } })).fields[0].options!;
    expect(option).toEqual({ value: KEYS.core2, text: `${keyName(KEYS.core2)} · SHA256:two` });
  });
  it('makes the file of a new programme, from its archive', () => {
    const parts: Parts = formParts();
    delete parts.sirtap;
    const i = input('archive.set', undefined, { parts });
    expect(formOf(i)).toMatchObject({ variant: 'archive.new', fields: [{ id: 'public_key' }, { id: 'collector_key' }, { id: 'keep_days', start: '1825' }, { id: 'limit_gb' }, { id: 'outbox_mb' }] });
    const c = check(i, { public_key: pgp('n'), collector_key: KEYS.fresh, limit_gb: '10', outbox_mb: '2' });
    expect(c).toMatchObject({ confirm: 'archive.new', canAsk: true, edit: { kind: 'archive.set', public_key: pgp('n'), collector_key: KEYS.fresh, keep_days: 1825, limit_gb: 10, outbox_mb: 2000 } });
    expect(keysOf(check(input('channel.add', undefined, { parts }), { name: 'x', quota_mb: '1' }).general)).toEqual(['archive.missing']);
    delete (parts.zone as any).limits_mb.sirtap;
    expect(keysOf(check(i, { public_key: pgp('n'), collector_key: KEYS.fresh, limit_gb: '10', outbox_mb: '2' }).general)).toEqual(['limits.noLimit']);
  });
  it('needs to know which mailbox it is', () => {
    expect(formOf(input('space.set', undefined, { parts: {} })).gone).toEqual({ key: 'form.noIdentity' });
    const c = check(input('space.set', undefined, { parts: {}, identity: { zone: 'nato', program: 'landing', name: 'sftpgo-0' } }), { programme: 'sirtap', programme_mb: '5' });
    expect(c).toMatchObject({ canAsk: true, edit: { limits_mb: { sirtap: 5000 } } });
  });
  it('offers space to a programme that has a file and no space', () => {
    const parts = formParts();
    delete (parts.zone.limits_mb as any).cistest;
    const i = input('space.set', undefined, { parts });
    expect(formOf(i).fields.map(f => f.id)).toEqual(['limit:sirtap', 'limit:cistest', 'programme', 'programme_mb']);
    expect(check(i, { 'limit:sirtap': '41' })).toMatchObject({ canAsk: true, edit: { limits_mb: { sirtap: 41000 } } });
    expect(check(i, { 'limit:cistest': '20' }).edit).toEqual({ kind: 'space.set', limits_mb: { sirtap: 40000, cistest: 20000 } });
  });
});

describe('the review', () => {
  const add: Edit = { kind: 'user.key.add', name: 'edge', key: KEYS.fresh };
  it('has the title, what each edit changes, and that a key can send', () => {
    const r = reviewOf(formParts(), 'sirtap', [add, { kind: 'member.set', channel: 'orders', name: 'core', permission: 'rw' }]);
    expect(r).toMatchObject({ title: '[new key] [can send] nato/landing sirtap: 2 changes', problems: [], changes: true });
    expect(r.items.map(i => i.lines)).toEqual([
      [{ sign: '+', key: 'key.new', vars: { name: 'edge', key: keyName(KEYS.fresh) } }, { sign: '!', key: 'key.canSend', vars: { name: 'edge', channels: 'orders' } }],
      [{ sign: '~', key: 'member.now.rw', vars: { name: 'core', channel: 'orders' } }],
    ]);
  });
  it('says that nothing changes in the end', () => {
    const r = reviewOf(formParts(), 'sirtap', [add, { kind: 'user.key.remove', name: 'edge', index: 1, key: KEYS.fresh }]);
    expect(r).toMatchObject({ changes: false, problems: [] });
  });
  it('has the title of the backend, with what a reviewer must not miss', () => {
    const titles = (...edits: Edit[]) => { const { title } = reviewOf(formParts(), 'sirtap', edits); return [title, marksOf(title)]; };
    const first: Edit = { kind: 'archive.set', public_key: pgp('n'), collector_key: KEYS.fresh, keep_days: 30, limit_gb: 1, outbox_mb: 2000 };
    const { archive: _, channels: __, ...none } = formParts().sirtap;
    expect(reviewOf({ ...formParts(), sirtap: none }, 'sirtap', [first]).marks).toEqual(['archive first']);
    expect(reviewOf(formParts(), 'sirtap', [{ kind: 'archive.set', public_key: pgp('new') }]).marks).toEqual(['archive key']);
    expect(titles({ kind: 'user.key.add', name: 'edge', key: KEYS.fresh })).toEqual(['[new key] nato/landing sirtap: Add a key to edge', ['new key']]);
    expect(titles({ kind: 'archive.set', public_key: pgp('new') })).toEqual(['[archive key] nato/landing sirtap: Change the archive', ['archive key']]);
    expect(titles({ kind: 'user.add', name: 'ana', keys: [KEYS.fresh], channels: { orders: 'w' } }, { kind: 'user.key.add', name: 'edge', key: KEYS.other })).toEqual(['[new user] [new key] [can send] nato/landing sirtap: 2 changes', ['new user', 'new key', 'can send']]);
    expect(titles({ kind: 'channel.add', name: 'n', quota_mb: 1, members: { edge: 'r' } })).toEqual(['[can take] nato/landing sirtap: New channel n', ['can take']]);
    expect(reviewOf(formParts(), 'zone', [{ kind: 'space.set', limits_mb: { ...(formParts().zone.limits_mb as object), a400m: 1000 } }]).marks).toEqual(['new programme']);
    expect(titles({ kind: 'channel.change', name: 'orders', keep_hours: 80 })).toEqual(['nato/landing sirtap: Change the channel orders', []]);
  });
  it('takes 100 edits and no more', () => {
    const many = (n: number) => keysOf(reviewOf(formParts(), 'sirtap', Array.from({ length: n }, (_, i): Edit => ({ kind: 'channel.change', name: 'orders', keep_hours: 1 + i }))).problems);
    expect([many(100), many(101)]).toEqual([[], ['form.tooManyEdits']]);
  });
  it('says which edit cannot be done', () => {
    const r = reviewOf(formParts(), 'sirtap', [{ kind: 'user.remove', name: 'edge' }, add]);
    expect(r).toMatchObject({ failed: 1, changes: false, problems: [{ key: 'edit.noUser', vars: { name: 'edge' } }] });
  });
  it('says what it breaks in another programme', () => {
    const r = reviewOf(formParts(), 'zone', [{ kind: 'space.set', limits_mb: { sirtap: 40000, cistest: 1000 } }]);
    expect(r.problems).toEqual([{ key: 'limits.over', vars: { part: 'cistest', programme: 'cistest', total: 9000, limit: 1000 } }]);
  });
  it('says every kind of change, and nothing for a default that is written', () => {
    const parts = formParts();
    const after = (e: Edit) => (applyEdits(parts.sirtap, [e]) as { file: any }).file;
    const keys = (e: Edit) => linesOf(parts.sirtap, after(e)).map(l => `${l.sign}${l.key}`);
    expect(keys({ kind: 'user.remove', name: 'edge' })).toEqual(['-user.gone', '-member.gone']);
    expect(keys({ kind: 'channel.change', name: 'orders', quota_mb: 9000, max_file_mb: 200, keep_hours: 10 })).toEqual(['~channel.quota', '~channel.file', '~channel.hours']);
    expect(keys({ kind: 'channel.change', name: 'orders', max_file_mb: 100, keep_hours: 72 })).toEqual([]);
    expect(keys({ kind: 'channel.add', name: 'n', quota_mb: 1, members: { edge: 'w' } })).toEqual(['+channel.new', '+member.new.w']);
    expect(keys({ kind: 'channel.remove', name: 'orders' })).toEqual(['-channel.gone']);
    expect(keys({ kind: 'archive.set', public_key: 'x', collector_key: 'y', keep_days: 1, limit_gb: 1, outbox_mb: 1 })).toEqual(['~archive.key', '~archive.collector', '~archive.days.one', '~archive.limit', '~archive.outbox']);
    expect(editName({ kind: 'member.remove', channel: 'orders', name: 'edge' })).toEqual({ key: 'member.remove', vars: { name: 'edge', channel: 'orders' } });
  });
});

describe('edits over another file', () => {
  const gone = (key: string, index: number): Edit => ({ kind: 'user.key.remove', name: 'core', index, key });
  it('takes one out and keeps the place of the keys right', () => {
    const file = formParts().sirtap;
    file.users!.core.keys.push(KEYS.other);
    expect(takeOut(file, [gone(KEYS.core, 0), gone(KEYS.core2, 0)], 0)).toEqual({ edits: [gone(KEYS.core2, 1)], lost: [] });
  });
  it('takes out also what needed it', () => {
    const [add, member]: Edit[] = [{ kind: 'user.add', name: 'ana', keys: [KEYS.fresh] }, { kind: 'member.set', channel: 'orders', name: 'ana', permission: 'r' }];
    expect(takeOut(formParts().sirtap, [add, member, gone(KEYS.core, 0)], 0)).toEqual({ edits: [gone(KEYS.core, 0)], lost: [member] });
  });
  it('removes the key that the person saw, or none', () => {
    const next = formParts().sirtap;
    next.users!.core.keys = [KEYS.other, KEYS.core, KEYS.core2];
    expect(rebase(formParts().sirtap, next, [gone(KEYS.core, 0)]).edits).toEqual([gone(KEYS.core, 1)]);
    next.users!.core.keys = [KEYS.other, KEYS.core2];
    expect(rebase(formParts().sirtap, next, [gone(KEYS.core, 0)])).toEqual({ edits: [], lost: [gone(KEYS.core, 0)], sooner: [] });
  });
  it('says where the files would now go sooner than in the new file', () => {
    const next = formParts().sirtap;
    next.channels!.orders.keep_hours = 96;
    const hours = (keep_hours: number): Edit => ({ kind: 'channel.change', name: 'orders', keep_hours });
    expect([80, 96, 120].map(h => rebase(formParts().sirtap, next, [hours(h)]).sooner)).toEqual([['orders'], [], []]);
  });
  it('keeps the space that somebody else gave', () => {
    const next = { ...formParts().zone, limits_mb: { sirtap: 40000, cistest: 25000, a400m: 1000 } };
    expect(rebase(formParts().zone, next, [{ kind: 'space.set', limits_mb: { sirtap: 45000, cistest: 20000 } }]).edits).toEqual([{ kind: 'space.set', limits_mb: { sirtap: 45000, cistest: 25000, a400m: 1000 } }]);
  });
});

it('only a name goes into a command', () => expect(['sirtap', 'a-1', 'zone', '', 'a b', '$(x)', 'A', '-x', 'a.b'].map(isProgramme)).toEqual([true, true, false, false, false, false, false, false, false]));

describe('a file over what the host takes of one', () => {
  const big = (n: number) => { const parts = formParts(); parts.sirtap.users!.edge.keys.push(`${KEYS.other} ${'x'.repeat(n)}`); return parts; };
  const LARGE = { key: 'file.tooLarge', vars: { most: '256 KB' } };
  it('cannot be sent nor added when the edit makes it so', () => {
    const parts = big(256 * 1024 - 1500 - JSON.stringify(formParts().sirtap).length);
    const small = check(input('user.key.add', { user: 'edge' }, { parts }), { key: KEYS.fresh });
    expect([small.general, small.canAsk, small.checks.some(c => c.key === 'sizeStill')]).toEqual([[], true, false]);
    const c = check(input('archive.key', undefined, { parts }), { public_key: pgp('x'.repeat(5000)) });
    expect([c.general, c.canAdd, c.canAsk]).toEqual([[LARGE], false, false]);
    expect(reviewOf(parts, 'sirtap', [c.edit]).problems).toEqual([LARGE]);
  });
  it('can be made smaller, and it is said that the host still refuses it', () => {
    const parts = big(300_000);
    const c = check(input('user.remove', { user: 'core' }, { parts }));
    expect([c.general, c.canAdd, c.canAsk, state(c, 'sizeStill')]).toEqual([[], true, true, 'warn']);
    expect(reviewOf(parts, 'sirtap', [c.edit])).toMatchObject({ problems: [], still: '256 KB' });
    const all = check(input('user.remove', { user: 'edge' }, { parts }));
    expect([all.canAsk, state(all, 'sizeStill')]).toEqual([true, undefined]);
    expect(reviewOf(parts, 'sirtap', [all.edit]).still).toBeUndefined();
    expect(reviewOf(parts, 'sirtap', [{ kind: 'user.key.add', name: 'core', key: KEYS.fresh }]).problems).toEqual([LARGE]);
  });
});
