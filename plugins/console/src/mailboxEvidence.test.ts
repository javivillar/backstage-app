import { type ArchiveRecord, chainOf, getCommand, hasCopy, idParts, isOld, listCommand, matching, openCommand, roomOf, type SeenActivity, type ServerArchive, spaceOf, visible, whyNot } from './mailboxEvidence';

const now = new Date('2026-12-31T10:00:00Z');

describe('a figure that is not known', () => {
  const a: SeenActivity = { known: true, since: '2026-12-30T10:00:00Z', heard: '2026-12-31T09:00:00Z', events: [] };
  it('has its reason', () => {
    expect(whyNot(a, 'delivered', now)).toBe('uncounted');
    expect(whyNot({ ...a, heard: null }, 'refused', now)).toBe('never');
    expect(whyNot({ ...a, heard: '2026-12-31T07:00:00Z' }, 'refused', now)).toBe('before');
    expect(whyNot(a, 'refused', now)).toBe('missing');
  });
});

describe('the archive on the backup server', () => {
  it('counts the space in the GB of its limit', () => {
    expect(spaceOf({ bytes: 50 * 2 ** 30, limit_gb: 100 })).toEqual({ used: 50, limit: 100, percent: 50 });
    expect(spaceOf({ bytes: null, limit_gb: 100 })).toEqual({ used: undefined, limit: 100, percent: undefined });
    expect(spaceOf({ bytes: 0, limit_gb: null })).toEqual({ used: 0, limit: undefined, percent: undefined });
  });
  const ok = { verified: '2026-12-30T13:00:00Z', alerts: [], stopped: null };
  const at = Date.parse(ok.verified);
  it.each([
    ['clean', ok, at],
    ['clean', { ...ok, alerts: ['ALERT archive-verify-old sirtap the last one ended long ago', 'ALERT archive-raised sirtap x'] }, at],
    ['problems', { ...ok, alerts: ['ALERT archive-verify sirtap 2 problems, the first is x'] }, at],
    ['problems', { ...ok, stopped: { reason: 'gap' } }, at],
    // as who only reads gets them
    ['problems', { ...ok, alerts: ['ALERT archive-verify'] }, at],
    ['alerts', { ...ok, alerts: ['ALERT'] }, at],
    ['alerts', { ...ok, alerts: ['ALERT archive-not-stored sirtap x'] }, at],
    ['alerts', { ...ok, stopped: { reason: 'limit' }, alerts: ['ALERT archive-limit'] }, at],
    ['clean', { ...ok, alerts: ['ALERT archive-contact'] }, at],
    ['checked', { ...ok, alerts: undefined }, at],
    ['checked', { ...ok, stopped: undefined }, at],
    ['alerts', { ...ok, stopped: {} }, at],
    ['never', { ...ok, verified: null }, undefined],
    ['unknown', { alerts: [], stopped: null }, undefined],
  ])('the chain is %s (%#)', (state, a, when) => {
    expect(chainOf(a as Parameters<typeof chainOf>[0])).toEqual(when === undefined ? { state } : { state, at: when });
  });
  const calm: ServerArchive = { bytes: 31 * 2 ** 30, limit_gb: 100, full_on: null, stopped: null, alerts: [], collected: true };
  it.each<[string | undefined, ServerArchive]>([
    ['notFull', calm], ['full', { ...calm, bytes: 100 * 2 ** 30 }], ['disk', { ...calm, stopped: { reason: 'disk' } }], ['full', { ...calm, bytes: 100 * 2 ** 30, stopped: { reason: 'disk' } }], ['full', { ...calm, stopped: { reason: 'limit' }, full_on: '2027-05-01' }],
    ['by', { ...calm, full_on: '2026-12-31' }], ['past', { ...calm, full_on: '2026-12-30' }],
    [undefined, { ...calm, stopped: { reason: 'gap' } }], [undefined, { ...calm, bytes: 0 }], [undefined, { ...calm, bytes: 80 * 2 ** 30 }], [undefined, { ...calm, limit_gb: null }],
    [undefined, { ...calm, alerts: undefined }], [undefined, { ...calm, stopped: undefined }], [undefined, { ...calm, alerts: ['ALERT'] }], [undefined, { ...calm, full_on: undefined }],
    ['disk', { ...calm, alerts: ['ALERT archive-disk - x'] }], ['disk', { ...calm, alerts: ['ALERT archive-disk'], full_on: '2026-12-31' }], [undefined, { ...calm, alerts: ['ALERT archive-full-soon'] }], ['notFull', { ...calm, alerts: ['ALERT archive-raised sirtap x'] }],
    [undefined, { ...calm, collected: false, full_on: '2027-05-01' }],
  ])('the room is %s (%#)', (said, a) => expect(roomOf(a, now)).toBe(said));
  it('is old after 15 minutes, or without its time', () => {
    expect([isOld('2026-12-31T09:45:00Z', now), isOld('2026-12-31T09:44:00Z', now), isOld(undefined, now)]).toEqual([false, true, true]);
  });
});

describe('the records', () => {
  const list: ArchiveRecord[] = [
    { series: 1, seq: 3, name: 'Plano-Señal.zip', user: 'ana', channel: 'drawings', state: 'taken' },
    { series: 1, seq: 2, name: 'b.xml', user: 'jperez', state: 'infected' },
    { series: 1, seq: 1 },
  ];
  const seqs = (text: string, state = '') => matching(list, text, state).map(r => r.seq);
  it('are found by file, user, channel and state', () => {
    expect([seqs('SENAL'), seqs(' jper '), seqs('draw'), seqs('', 'infected'), seqs('b.xml', 'taken'), seqs('')]).toEqual([[3], [2], [3], [2], [], [3, 2, 1]]);
  });
  it('show what a name hides', () => {
    expect([visible('a\u202Eb\n\u200B'), visible('  '), visible('señal 1.zip'), visible(visible(' \u2066'))]).toEqual(['a\\u202Eb\\u000A\\u200B', '"  "', 'señal 1.zip', ' \\u2066']);
  });
  it('put a name that looks empty in quotes', () => {
    expect(['\u3164', '\u2800 \u2800', 'a\u3164'].map(visible)).toEqual(['"\u3164"', '"\u2800 \u2800"', 'a\u3164']);
  });
  it('have an address, and any other text is none', () => {
    expect([idParts('1-41'), idParts('41'), idParts('1-41;x'), idParts('')]).toEqual([{ series: 1, seq: 41 }, undefined, undefined, undefined]);
  });
  it('know whether there is a copy to bring back', () => {
    const r = { series: 1, seq: 1 };
    expect([hasCopy({ ...r, copy_sha256: 'a' }), hasCopy({ ...r, copy_sha256: null }), hasCopy({ ...r, state: 'infected' }), hasCopy(r)]).toEqual([true, false, false, undefined]);
  });
});

describe('the commands', () => {
  it('are the ones of the manual of the backup server', () => {
    expect(getCommand('sirtap', { series: 2, seq: 41 })).toContain('sudo refresquito-backup mailbox get sirtap 41 /root/out --series 2');
    expect(listCommand('sirtap')).toContain("sudo refresquito-backup mailbox list sirtap --from <date> --user 'sirtap.<user>' --name '*.zip'");
    expect(openCommand(41)).toContain('gpg --output file --decrypt 000000000041.gpg');
  });
  it('never carry a name that is not one', () => {
    expect(getCommand('x; rm -rf /', { series: 1, seq: 1 })).toContain('mailbox get <mailbox> 1 /root/out');
    expect(listCommand("a'b")).not.toContain("a'b");
  });
});
