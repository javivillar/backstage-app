import { type ArchiveRecord, chainOf, getCommand, hasCopy, idParts, isOld, listCommand, matching, openCommand, type SeenActivity, spaceOf, whyNot } from './mailboxEvidence';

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
    ['complete', ok, at],
    ['complete', { ...ok, alerts: ['ALERT archive-verify-old sirtap the last one ended long ago', 'ALERT archive-raised sirtap x'] }, at],
    ['problems', { ...ok, alerts: ['ALERT archive-verify sirtap 2 problems, the first is x'] }, at],
    ['problems', { ...ok, stopped: { reason: 'gap' } }, at],
    // as who only reads gets them
    ['problems', { ...ok, alerts: ['ALERT archive-verify'] }, at],
    ['checked', { ...ok, alerts: ['ALERT'] }, at],
    ['complete', { ...ok, alerts: ['ALERT archive-contact'] }, at],
    ['checked', { ...ok, alerts: undefined }, at],
    ['checked', { ...ok, stopped: {} }, at],
    ['never', { ...ok, verified: null }, undefined],
    ['unknown', { alerts: [], stopped: null }, undefined],
  ])('the chain is %s (%#)', (state, a, when) => {
    expect(chainOf(a as Parameters<typeof chainOf>[0])).toEqual(when === undefined ? { state } : { state, at: when });
  });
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
