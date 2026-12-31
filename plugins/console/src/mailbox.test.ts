import { hostText, type ProgrammeFile, type ZoneFile } from '@internal/backstage-plugin-mailbox-common';
// eslint-disable-next-line no-restricted-imports
import { createHash } from 'node:crypto';
import { type MailboxFiles, mailboxState, type MailboxView, mailboxPulls, mayChange } from './mailbox';
import { DIGESTS, hostFiles, hostView, mailboxFiles, mailboxView, NOW } from './mailboxFixture';

const now = new Date(NOW);
const state = (files: MailboxFiles | undefined, view: MailboxView | undefined, generated?: string) => mailboxState(files, view, now, generated);
const of = (s: ReturnType<typeof mailboxState>, name: string) => s.programmes.find(p => p.name === name)!;
const keys = (x: { issues: Array<{ key: string }> }) => x.issues.map(i => i.key);
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

describe('git and the report agree', () => {
  it('is working, applied, with the figures of both', () => {
    const s = state(mailboxFiles(), mailboxView());
    expect([s.name, s.news.state, s.level, s.config]).toEqual(['sftpgo-0', 'fresh', 'ok', { state: 'applied', parts: [] }]);
    expect(s.programmes.map(p => [p.name, p.level])).toEqual([['cistest', 'ok'], ['sirtap', 'ok']]);
    expect(of(s, 'sirtap').room).toEqual({ limit: 40000, channels: 18000, outbox: 15000, free: 7000 });
    expect(s.disk).toEqual({ total: 100000, used: 6700 });
    expect(s.queued).toBe(0);
  });
  it('fills in what a file leaves out, and sorts who sends and who takes', () => {
    const [drawings, orders] = of(state(mailboxFiles(), mailboxView()), 'sirtap').channels;
    expect(drawings).toEqual({ name: 'drawings', quota: 8000, maxFile: 1024, keepHours: 72, send: ['j.perez'], take: ['j.perez'] });
    expect(orders).toEqual({ name: 'orders', quota: 10000, maxFile: 100, keepHours: 48, send: ['j.perez'], take: ['app-orders'] });
  });
  it('tells never from not known in the last sign-in', () => {
    const users = of(state(mailboxFiles(), mailboxView()), 'sirtap').users;
    expect(users.map(u => [u.name, u.keys, u.keycloak, u.lastLogin])).toEqual([
      ['app-orders', 1, 'ok', Date.parse('2026-12-31T09:40:00Z')],
      ['j.perez', 2, 'ok', 'never'],
      ['m.lang', 1, 'not_in_group', undefined],
    ]);
  });
});

describe('applied is what the mailbox reports', () => {
  it('waits while the digest is another one', () => {
    const v = mailboxView();
    v.report!.applied = 'none';
    expect(state(mailboxFiles(), v).config.state).toBe('waiting');
  });
  it('names the files that were not taken', () => {
    const v = mailboxView();
    v.parts!.cistest = { git: DIGESTS.cistest, published: '0', problems: ['users.x: not a valid user name'] };
    const s = state(mailboxFiles(), v);
    expect(s.config).toEqual({ state: 'held', parts: ['cistest'] });
    expect([of(s, 'cistest').level, of(s, 'sirtap').level]).toEqual(['bad', 'ok']);
    expect(of(s, 'cistest').issues).toEqual([{ tone: 'neg', key: 'mbx.i.hostRefused', texts: ['users.x: not a valid user name'] }]);
  });
  it('says when the mailbox refused a file, or could not apply anything', () => {
    const v = mailboxView();
    v.report!.result = 'refused';
    v.report!.parts!.cistest = { result: 'refused', problems: ['the key is used'] };
    let s = state(mailboxFiles(), v);
    expect(s.config).toEqual({ state: 'held', parts: ['cistest'] });
    expect(keys(of(s, 'cistest'))).toContain('mbx.i.vmRefused');
    v.report!.result = 'failed';
    s = state(mailboxFiles(), v);
    expect(s.config.state).toBe('failed');
    expect(keys(s)).toContain('mbx.i.failed');
  });
  it('is not known when either digest is missing', () => {
    const v = mailboxView();
    v.published = null;
    expect(state(mailboxFiles(), v).config.state).toBe('unknown');
    delete v.report!.applied;
    expect(state(mailboxFiles(), v).config.state).toBe('unknown');
  });
  it('gives a problem of the whole mailbox to nobody in particular', () => {
    const v = mailboxView();
    v.parts!['nato-landing'] = { problems: ['the file of the M2M gateway cannot be read'] };
    const s = state(mailboxFiles(), v);
    expect(s.issues[0].texts).toEqual(['the file of the M2M gateway cannot be read']);
    expect(s.programmes.map(p => p.name)).toEqual(['cistest', 'sirtap']);
    expect(s.programmes.every(p => p.level === 'ok')).toBe(true);
  });
});

describe('a change that the host has not read yet', () => {
  const behind = (f: MailboxFiles, v = mailboxView(), generated?: string) => state(f, v, generated);
  const waits = (s: ReturnType<typeof mailboxState>, ...parts: string[]) => {
    expect(s.config).toEqual({ state: 'behind', parts });
    expect(s.level).toBe('warn');
  };
  it('a file of git with another digest is waiting, and neither applied nor working', () => {
    const f = mailboxFiles();
    delete (f.parts.sirtap.file as ProgrammeFile).users!['m.lang'];
    f.parts.sirtap.digest = '2b';
    const s = behind(f);
    waits(s, 'sirtap');
    expect(of(s, 'sirtap').issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostBehind', texts: [] }]);
    expect([of(s, 'sirtap').level, of(s, 'cistest').level]).toEqual(['warn', 'ok']);
  });
  it('also the file of the zone', () => {
    const f = mailboxFiles();
    f.parts.zone.digest = '1b';
    const s = behind(f);
    waits(s, 'zone');
    expect(keys(s)).toEqual(['mbx.i.hostBehind']);
  });
  it('also a file that only git has, or only the host', () => {
    const f = mailboxFiles();
    const v = mailboxView();
    delete v.parts!.cistest;
    waits(behind(f, v), 'cistest');
    // the host only says something of the programme
    v.parts!.cistest = { git: null, published: null, problems: ['nato-landing: cistest has no core server: nobody can log in'] };
    const s = behind(f, v);
    waits(s, 'cistest');
    expect(keys(of(s, 'cistest'))).toEqual(['mbx.i.hostBehind', 'mbx.i.hostSays']);
    const gone = mailboxFiles();
    delete gone.parts.cistest;
    delete (gone.parts.zone.file as ZoneFile).limits_mb.cistest;
    waits(behind(gone), 'cistest');
  });
  it('is said in place of what the host said of the file before it', () => {
    const v = mailboxView();
    v.parts!.cistest = { git: '9', published: '3', problems: ['users.x: not a valid user name'] };
    const s = behind(mailboxFiles(), v);
    waits(s, 'cistest');
    expect(of(s, 'cistest').issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostBehind', texts: [] }, { tone: 'warn', key: 'mbx.i.hostSays', texts: ['users.x: not a valid user name'] }]);
  });
  it('is known also without a report of the mailbox, and not from a host that stopped publishing', () => {
    const f = mailboxFiles();
    f.parts.sirtap.digest = '2b';
    waits(behind(f, { ...mailboxView(), report: null }), 'sirtap');
    expect(behind(f, mailboxView(), ago(40)).config.state).toBe('unknown');
  });
  it('is not known without the digest, with a list that was cut, or while git does not answer', () => {
    const f = mailboxFiles();
    delete f.parts.sirtap.digest;
    let s = behind(f);
    expect([s.config, of(s, 'sirtap').level, of(s, 'cistest').level, s.level]).toEqual([{ state: 'unknown', parts: [] }, 'unknown', 'ok', 'unknown']);
    const v = { ...mailboxView(), cut: true };
    delete v.parts!.sirtap;
    s = behind(mailboxFiles(), v);
    expect([s.config.state, of(s, 'sirtap').level]).toEqual(['unknown', 'unknown']);
    // in neither of the two: the cut may have left it out
    const gone = mailboxFiles();
    delete gone.parts.sirtap;
    s = behind(gone, v);
    expect(s.config.state).toBe('unknown');
    // the files of before: the host may have read newer ones
    const old = mailboxFiles();
    old.parts.sirtap.digest = '2b';
    s = mailboxState(old, mailboxView(), now, undefined, false);
    expect([s.config.state, keys(of(s, 'sirtap')), of(s, 'sirtap').level]).toEqual(['unknown', [], 'unknown']);
  });
});

describe('what nobody knows', () => {
  it('works with git alone', () => {
    const s = state(mailboxFiles(), undefined);
    expect([s.news.state, s.level, s.config.state, s.disk, s.queued]).toEqual(['none', 'unknown', 'unknown', {}, undefined]);
    const p = of(s, 'sirtap');
    expect([p.level, p.connected, p.sources, p.keycloak, p.backup, p.archive]).toEqual(['unknown', undefined, undefined, undefined, undefined, undefined]);
    expect(p.users.every(u => u.keycloak === undefined && u.lastLogin === undefined)).toBe(true);
    expect(p.room!.free).toBe(7000);
  });
  it('says when there is no report, and still tells who is connected', () => {
    const s = state(mailboxFiles(), { ...mailboxView(), report: null });
    expect([s.news.state, s.config.state, of(s, 'sirtap').connected, of(s, 'sirtap').level]).toEqual(['silent', 'unknown', true, 'unknown']);
  });
  it('does not take "programmes: null" for nobody', () => {
    const s = state(mailboxFiles(), { ...mailboxView(), programmes: null });
    expect([of(s, 'sirtap').connected, of(s, 'sirtap').sources, of(s, 'sirtap').level]).toEqual([undefined, undefined, 'unknown']);
  });
  it('does not take sources or a backup server that nobody could ask for as none', () => {
    const v = mailboxView();
    v.programmes!.sirtap = { connected: false, why: 'the sources of its part of the M2M gateway are not known', backup: false, backup_known: false, sources: [], sources_known: false };
    const p = of(state(mailboxFiles(), v), 'sirtap');
    expect([p.connected, p.sources, p.backup, p.level]).toEqual([undefined, undefined, undefined, 'unknown']);
  });
  it('keeps an old report as the last word, not as the state of now', () => {
    const v = mailboxView();
    v.report!.at = ago(16);
    v.report!.parts!.cistest!.keycloak = 'unreachable';
    const s = state(mailboxFiles(), v);
    expect(s.news).toEqual({ state: 'old', at: NOW - 16 * 60_000 });
    expect([s.level, s.config.state, s.queued]).toEqual(['unknown', 'unknown', undefined]);
    expect([of(s, 'cistest').level, of(s, 'cistest').keycloak]).toEqual(['unknown', undefined]);
    const lang = of(s, 'sirtap').users.find(u => u.name === 'm.lang')!;
    expect([lang.keycloak, lang.before]).toEqual([undefined, 'not_in_group']);
    v.report!.at = ago(15);
    expect(state(mailboxFiles(), v).news.state).toBe('fresh');
    v.report!.at = 'yesterday';
    expect(state(mailboxFiles(), v).news).toEqual({ state: 'old', at: undefined });
  });
  it('does not believe a host that stopped publishing', () => {
    const s = state(mailboxFiles(), mailboxView(), ago(40));
    expect([s.hostOld, s.level, of(s, 'sirtap').connected]).toEqual([NOW - 40 * 60_000, 'unknown', undefined]);
    expect(of(s, 'sirtap').sources).toEqual(['192.0.2.0/24']);
    expect(state(mailboxFiles(), mailboxView(), ago(5)).hostOld).toBeUndefined();
  });
  it('says that a report was cut, and a user that is not in it is not known', () => {
    const v = { ...mailboxView(), cut: true };
    delete v.report!.parts!.sirtap!.users!['app-orders'];
    const s = state(mailboxFiles(), v);
    expect([s.cut, of(s, 'sirtap').users[0].keycloak]).toEqual([true, undefined]);
  });
  it('reads a view and files with any field missing or wrong', () => {
    const v = { zone: 'nato', program: 'landing', parts: { sirtap: {} }, programmes: { sirtap: {} }, report: { parts: { sirtap: { users: null } } } } as unknown as MailboxView;
    const f = { ...mailboxFiles(), parts: { zone: { file: { limits_mb: [] } }, sirtap: { file: { users: 3, channels: { a: null, b: { members: null } }, archive: 'x' } } } } as unknown as MailboxFiles;
    const p = of(state(f, v), 'sirtap');
    expect(p.channels.map(c => [c.name, c.quota, c.send])).toEqual([['a', undefined, []], ['b', undefined, []]]);
    expect([p.room, p.connected, p.level]).toEqual([undefined, undefined, 'warn']);
  });
  it('takes a disk of 0 for one that could not be measured', () => {
    const v = mailboxView();
    v.report!.disk_mb = v.report!.used_mb = 0;
    expect(state(mailboxFiles(), v).disk).toEqual({});
  });
  it('is not fooled by a user with the name of something of JavaScript', () => {
    const f = mailboxFiles();
    Object.assign((f.parts.sirtap.file as ProgrammeFile).users!, { constructor: { keys: ['k'] } });
    const u = of(state(f, mailboxView()), 'sirtap').users.find(x => x.name === 'constructor')!;
    expect([u.keycloak, u.lastLogin]).toEqual([undefined, undefined]);
  });
});

describe('the files of git', () => {
  it('shows a programme that has space and no file', () => {
    const f = mailboxFiles();
    delete f.parts.cistest;
    const v = mailboxView();
    delete v.parts!.cistest;
    const p = of(state(f, v), 'cistest');
    expect([p.git, p.limit, p.room, p.level, keys(p)]).toEqual(['missing', 20000, undefined, 'warn', ['mbx.i.noFile']]);
  });
  it('shows a file whose programme has no space', () => {
    const f = mailboxFiles();
    delete (f.parts.zone.file as ZoneFile).limits_mb.cistest;
    const p = of(state(f, mailboxView()), 'cistest');
    expect([p.git, p.limit, p.room, p.level]).toEqual(['ok', undefined, undefined, 'warn']);
    expect(p.given).toEqual({ channels: 4000, outbox: 5000 });
    expect(keys(p)).toEqual(['mbx.i.noSpace']);
    expect(p.channels).toHaveLength(1);
  });
  it('does not say that a file is missing when it could not be read', () => {
    const f = mailboxFiles();
    const why = [{ key: 'file.notJson' as const }];
    f.parts.cistest = { unread: true, problems: why, rev: 'c2' };
    f.parts.zone = { unread: true, problems: why, rev: 'z2' };
    const s = state(f, mailboxView());
    expect([of(s, 'cistest').git, of(s, 'cistest').issues, of(s, 'cistest').level]).toEqual(['unread', [{ tone: 'warn', key: 'mbx.i.gitUnread', problems: why }], 'warn']);
    expect(s.issues).toEqual([{ tone: 'warn', key: 'mbx.i.gitZoneUnread', problems: why }]);
    expect([s.zoneFile, of(s, 'sirtap').limit, keys(of(s, 'sirtap'))]).toEqual(['unread', undefined, []]);
  });
  it('shows what the host has when git does not answer', () => {
    const s = state(undefined, mailboxView());
    expect(s.programmes.map(p => [p.name, p.git])).toEqual([['cistest', 'unknown'], ['sirtap', 'unknown']]);
    expect(of(s, 'sirtap').level).toBe('unknown');
  });
  it('has no programme when nothing is written', () => {
    expect(state({ dir: 'nato-landing', zone: 'nato', program: 'landing', parts: {} }, undefined).programmes).toEqual([]);
  });
});

describe('a problem of one programme is of that one', () => {
  it.each(['unreachable', 'refused'] as const)('Keycloak %s: nobody of it signs in', k => {
    const v = mailboxView();
    v.report!.parts!.cistest!.keycloak = k;
    const s = state(mailboxFiles(), v);
    expect([keys(of(s, 'cistest')), of(s, 'cistest').level, of(s, 'sirtap').level, s.level]).toEqual([[`mbx.i.kc.${k}`], 'bad', 'ok', 'bad']);
  });
  it('is told when nobody collects the outbox for a day, not when there is nothing to collect', () => {
    const v = mailboxView();
    const a = v.report!.parts!.cistest!.archive!;
    a.last_collected = Math.floor(NOW / 1000) - 5 * 86400;
    expect(of(state(mailboxFiles(), v), 'cistest').level).toBe('ok');
    Object.assign(a, { outbox_files: 6, outbox_mb: 3100, oldest: Math.floor(NOW / 1000) - 86400 });
    const p = of(state(mailboxFiles(), v), 'cistest');
    expect(p.issues).toEqual([{ tone: 'neg', key: 'mbx.i.outboxOld', at: NOW - 86400_000 }]);
    a.oldest = Math.floor(NOW / 1000) - 60;
    a.outbox_mb = 4000;
    expect(keys(of(state(mailboxFiles(), v), 'cistest'))).toEqual(['mbx.i.outboxFull']);
  });
  it('is told when Keycloak does not let its backup server in', () => {
    const v = mailboxView();
    v.report!.parts!.cistest!.users!['archive-collector'].keycloak = 'missing';
    const s = state(mailboxFiles(), v);
    expect([keys(of(s, 'cistest')), of(s, 'cistest').level, of(s, 'sirtap').level]).toEqual([['mbx.i.collector'], 'bad', 'ok']);
    // it is not a user of the file, so it is not in the list
    expect(of(s, 'cistest').users.map(u => u.name)).toEqual(['trial']);
  });
  it('does not count the large files when one programme could not be counted', () => {
    const v = mailboxView();
    v.report!.parts!.cistest!.archive = null;
    const s = state(mailboxFiles(), v);
    expect([s.queued, of(s, 'cistest').level]).toEqual([undefined, 'unknown']);
  });
  it('says why it is not connected, and that it has no backup server', () => {
    const v = mailboxView();
    Object.assign(v.programmes!.cistest, { connected: false, why: 'no source', backup: false });
    expect(of(state(mailboxFiles(), v), 'cistest').issues).toEqual([{ tone: 'warn', key: 'mbx.i.notConnected', texts: ['no source'] }, { tone: 'warn', key: 'mbx.i.noBackup' }]);
  });
  it('shows a programme that left git and still has files', () => {
    const v = mailboxView();
    v.report!.parts!.old = { result: 'removed', problems: ['it is not in git and 3 files wait'] };
    const p = of(state(mailboxFiles(), v), 'old');
    expect([p.git, p.level, p.issues]).toEqual(['missing', 'warn', [{ tone: 'warn', key: 'mbx.i.vmSays', texts: ['it is not in git and 3 files wait'] }]]);
  });
});

// as the host writes them: <folder>/<part>.json: of a file, <folder>: of a programme or of the mailbox
const LINK = 'nato-landing/cistest.json: it is a symbolic link';
const REMOVAL = 'nato-landing/cistest.json: a removal is not followed: git cannot be asked';
const NO_CORE = 'nato-landing: cistest has no core server: nobody can log in';
const NO_TIME = 'nato-landing: its files stay as they are: no time left in this run';

describe('a file that the host does not use', () => {
  const part = (p: unknown, name = 'cistest') => {
    const v = mailboxView();
    v.parts![name] = p as NonNullable<MailboxView['parts']>[string];
    return state(mailboxFiles(), v);
  };
  it.each([
    ['refused without a text', { git: DIGESTS.cistest, published: '0', problems: [] }, 'mbx.i.hostRefused', []],
    ['left out without a text', { git: DIGESTS.cistest, published: null, problems: [] }, 'mbx.i.hostLeftOut', []],
    ['not usable, with one before', { git: null, published: '3', problems: [LINK] }, 'mbx.i.hostUnusable', [LINK]],
    ['a removal that is not followed', { git: null, published: '3', problems: [REMOVAL] }, 'mbx.i.hostUnusable', [REMOVAL]],
    ['not usable, with none before', { git: null, published: null, problems: [LINK, NO_CORE] }, 'mbx.i.hostNone', [LINK, NO_CORE]],
  ])('%s: a problem, and never applied', (_, p, key, texts) => {
    const s = part(p);
    expect(of(s, 'cistest').issues).toEqual([{ tone: 'neg', key, texts }]);
    expect([of(s, 'cistest').level, of(s, 'sirtap').level, s.level]).toEqual(['bad', 'ok', 'bad']);
    expect(s.config).toEqual({ state: 'held', parts: ['cistest'] });
  });
  it('is the same for the file of the zone', () => {
    const s = part({ git: null, published: '1', problems: ['nato-landing/zone.json: it is a symbolic link'] }, 'zone');
    expect([keys(s), s.level, s.config]).toEqual([['mbx.i.hostUnusable'], 'bad', { state: 'held', parts: ['zone'] }]);
  });
  it('is not a bad file when the host only says something of the programme', () => {
    const none = mailboxFiles();
    delete none.parts.cistest;
    const v = mailboxView();
    v.parts!.cistest = { git: null, published: null, problems: [NO_CORE] };
    const s = state(none, v);
    expect(of(s, 'cistest').issues[0]).toEqual({ tone: 'warn', key: 'mbx.i.hostSays', texts: [NO_CORE] });
    expect([of(s, 'cistest').level, s.config]).toEqual(['warn', { state: 'applied', parts: [] }]);
    // with git not answering nobody knows whether the host has the last one
    const blind = state(undefined, v);
    expect(of(blind, 'cistest').issues[0]).toEqual({ tone: 'warn', key: 'mbx.i.hostSays', texts: [NO_CORE] });
    expect(blind.config.state).toBe('unknown');
  });
  it('is not a bad file when the host had no time to look at any', () => {
    const v = mailboxView();
    for (const p of ['zone', 'sirtap', 'cistest']) v.parts![p].git = null;
    v.parts!['nato-landing'] = { git: null, published: null, problems: [NO_TIME] };
    v.parts!.cistest.problems = [NO_CORE];
    let s = state(mailboxFiles(), v);
    expect(s.issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostUnseen', texts: [] }, { tone: 'warn', key: 'mbx.i.hostSays', texts: [NO_TIME] }]);
    expect(of(s, 'sirtap').issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostUnseen', texts: [] }]);
    expect(of(s, 'cistest').issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostUnseen', texts: [NO_CORE] }]);
    expect([s.level, s.config]).toEqual(['warn', { state: 'unseen', parts: ['cistest', 'sirtap', 'zone'] }]);
    // one that is refused says more
    v.report!.parts!.sirtap = { result: 'refused' };
    s = state(mailboxFiles(), v);
    expect(s.config).toEqual({ state: 'held', parts: ['sirtap'] });
  });
  it('does not say applied when the mailbox refused something and does not name it', () => {
    const v = mailboxView();
    v.report!.result = 'refused';
    for (const parts of [{}, mailboxView().report!.parts]) {
      v.report!.parts = parts;
      const s = state(mailboxFiles(), v);
      expect([s.config, keys(s), s.level]).toEqual([{ state: 'held', parts: [] }, ['mbx.i.refused'], 'bad']);
    }
  });
  it.each(['notes.txt', '(odd name)', 'README', 'constructor'])('does not make a programme of a stray file: %s', name => {
    const s = part({ git: null, published: null, problems: ['the name is not <programme>.json or zone.json'] }, name);
    expect(s.programmes.map(p => p.name)).toEqual(['cistest', 'sirtap']);
    expect(s.issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostSays', texts: ['the name is not <programme>.json or zone.json'] }]);
    expect([s.config, s.level]).toEqual([{ state: 'applied', parts: [] }, 'warn']);
  });
  it('is not applied when what the host says of a file in git was cut', () => {
    const v = mailboxView();
    v.cut = true;
    v.parts!.cistest = { git: null, published: null, problems: [] };
    const s = state(mailboxFiles(), v);
    expect([of(s, 'cistest').issues, s.config]).toEqual([[{ tone: 'warn', key: 'mbx.i.hostUnsure', texts: [] }], { state: 'unseen', parts: ['cistest'] }]);
    const none = mailboxFiles();
    delete none.parts.cistest;
    expect(state(none, v).config.state).toBe('applied');
  });
  it('keeps a programme that only the host still has', () => {
    const f = mailboxFiles();
    const v = mailboxView();
    v.parts!.old = { git: null, published: '7', problems: ['nato-landing/old.json: in git but not on the disk'] };
    expect(keys(of(state(f, v), 'old'))).toEqual(['mbx.i.hostUnusable']);
  });
});

describe('the contract of the backend', () => {
  it('shows the rules that a file breaks with the others, once', () => {
    const f = mailboxFiles();
    const over = [{ key: 'limits.over' as const, vars: { programme: 'cistest', total: 95000, limit: 20000 } }];
    f.parts.cistest.problems = over;
    expect(of(state(f, mailboxView()), 'cistest').issues).toEqual([{ tone: 'warn', key: 'mbx.i.gitProblems', problems: over }]);
    // the programme without space is told already
    f.parts.cistest.problems = [{ key: 'limits.noLimit' }];
    delete (f.parts.zone.file as ZoneFile).limits_mb.cistest;
    expect(keys(of(state(f, mailboxView()), 'cistest'))).toEqual(['mbx.i.noSpace']);
  });
  it('counts the keys of who only reads, that are fingerprints', () => {
    const f = mailboxFiles();
    (f.parts.sirtap.file as ProgrammeFile).users!['j.perez'].keys = ['SHA256:a', 'SHA256:b'];
    f.parts.sirtap.fingerprints = { users: { 'j.perez': ['SHA256:a', 'SHA256:b'] }, collector: 'SHA256:c' };
    expect(of(state(f, mailboxView()), 'sirtap').users[1].keys).toBe(2);
  });
  it('lets change only whom it allows, where it can be written', () => {
    const a = { mailboxes: [], known: true, pulls: [] };
    expect([[true, true], [true, false], [false, true]].map(([allowed, writable]) => mayChange({ ...a, allowed, writable }))).toEqual([true, false, false]);
    expect(mayChange(undefined)).toBe(false);
  });
});

describe('who can enter, and the space', () => {
  it('warns when Keycloak lets in no user of a programme, and only when it is known of all', () => {
    const v = mailboxView();
    v.report!.parts!.cistest!.users!.trial.keycloak = 'disabled';
    let p = of(state(mailboxFiles(), v), 'cistest');
    expect([keys(p), p.level]).toEqual([['mbx.i.nobody'], 'warn']);
    // when it does not answer, that says it all
    v.report!.parts!.cistest!.keycloak = 'unreachable';
    expect(keys(of(state(mailboxFiles(), v), 'cistest'))).toEqual(['mbx.i.kc.unreachable']);
    v.report!.parts!.cistest!.keycloak = 'ok';
    v.report!.parts!.cistest!.users!.trial.keycloak = 'unknown';
    p = of(state(mailboxFiles(), v), 'cistest');
    expect(keys(p)).toEqual([]);
  });
  it.each(['unreachable', 'refused'] as const)('does not repeat what a Keycloak said that is %s now', k => {
    const v = mailboxView();
    v.report!.parts!.sirtap!.keycloak = k;
    const p = of(state(mailboxFiles(), v), 'sirtap');
    expect(p.collector).toBeUndefined();
    expect(p.users.map(u => [u.keycloak, u.before])).toEqual([[undefined, 'ok'], [undefined, 'ok'], [undefined, 'not_in_group']]);
    v.report!.parts!.sirtap!.users!['archive-collector'].keycloak = 'missing';
    expect(keys(of(state(mailboxFiles(), v), 'sirtap'))).toEqual([`mbx.i.kc.${k}`]);
  });
  it('does not repeat a backup server of a host that stopped publishing', () => {
    expect(of(state(mailboxFiles(), mailboxView(), ago(40)), 'sirtap').backup).toBeUndefined();
  });
  it('knows what a programme without archive gives out', () => {
    const f = mailboxFiles();
    delete (f.parts.sirtap.file as ProgrammeFile).archive;
    expect(of(state(f, mailboxView()), 'sirtap').given).toEqual({ channels: 18000, outbox: 0 });
  });
});

it('the digests of the real host are the ones that the backend makes of the same files', () => {
  for (const [part, { file, digest }] of Object.entries(hostFiles().parts)) expect([part, createHash('sha256').update(hostText(JSON.stringify(file, null, 2))!).digest('hex')]).toEqual([part, digest]);
});

// mailboxHost.json: made by the code of the host, see its note
it('reads what the real host makes', () => {
  const s = state(hostFiles(), hostView());
  expect(s.programmes.map(p => [p.name, p.level, p.connected, keys(p)])).toEqual([['cistest', 'bad', true, ['mbx.i.hostRefused']], ['sirtap', 'ok', true, []]]);
  expect(s.config).toEqual({ state: 'held', parts: ['cistest'] });
  expect(s.issues).toEqual([{ tone: 'warn', key: 'mbx.i.hostSays', texts: ['nato-landing/notes.txt: the name is not <programme>.json or zone.json'] }]);
  expect([s.news.state, s.queued, s.cut, s.disk]).toEqual(['fresh', 0, false, { total: 100000, used: 3 }]);
  expect(of(s, 'sirtap').room).toEqual({ limit: 1000, channels: 500, outbox: 200, free: 300 });
});

describe('the pull requests of a mailbox', () => {
  const pull = (n: number, branch: string, more = {}) => ({ number: n, title: 't', url: 'u', branch, created: '', ...more });
  it('takes only its own that are open, with their part', () => {
    const all = [pull(1, 'console/mailbox-nato-landing-sirtap-abc1'), pull(2, 'console/mailbox-nato-landing-my-app-abc1'), pull(3, 'console/mailbox-nato-landing2-x-a'), pull(4, 'console/mailbox-nato-landing-zone-a', { merged: 'x' }), pull(5, 'console/vm-new-x')];
    expect(mailboxPulls(all, 'nato', 'landing').map(p => [p.number, p.part])).toEqual([[1, 'sirtap'], [2, 'my-app']]);
    expect(mailboxPulls(undefined, 'nato', 'landing')).toEqual([]);
  });
});
