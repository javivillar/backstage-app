import { caChangePull, caDelivery, certificateRows, daysIn, endsSoon, isOld, linesOf, nameProblem, waitsFor } from './caAdmin';
import type { CaCertificate, CaState } from './zone';

const NOW = new Date('2027-01-02T10:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();
const cert = (name: string, from: number, to: number, more: Partial<CaCertificate> = {}): CaCertificate => ({ name, others: 0, by: 'cert-manager', from: at(from), to: at(to), ...more });
const ca = (more: Partial<CaState> = {}): CaState => ({ digest: 'd1', result: 'ok', detail: '', at: at(0), settings: { defaultDays: 30, maxDays: 90, extraNames: [] }, ...more });
const file = { zone: 'nato', program: 'sirtap', component: 'ca', rev: 'r', digest: 'd1', readable: true };
const UNDER = 'nato.sirtap.iaas.refresquito.io';

describe('the certificates', () => {
  it('ends soon is less than a third of its life', () => {
    expect(endsSoon(cert('a', -60, 30), NOW)).toBe(false);
    expect(endsSoon(cert('a', -61, 29), NOW)).toBe(true);
    expect(endsSoon({ ...cert('a', -61, 1), from: undefined }, NOW)).toBe(false);      // not known
  });
  it('the ones that end soon go first, then by date', () => {
    const rows = certificateRows(ca({ certificates: [cert('long', 0, 90), cert('short', 0, 5), cert('late', -80, 10)] }), NOW);
    expect(rows.map(r => [r.name, r.state])).toEqual([['late', 'soon'], ['short', 'valid'], ['long', 'valid']]);
  });
  it('tells an ended one and the ones that make a maximum wait', () => {
    expect(certificateRows(ca({ certificates: [cert('a', -40, -1), cert('b', 0, 90, { blocks: true })] }), NOW).map(r => r.state)).toEqual(['ended', 'blocks']);
  });
  it('counts what a shorter maximum waits for, only of the cluster', () => {
    const state = ca({ certificates: [cert('a', 0, 90), cert('b', 0, 30), cert('c', 0, 90, { by: 'core-local' })] });
    expect(waitsFor(state, 60)).toBe(1);
    expect(waitsFor(state, 90)).toBe(0);
    expect(waitsFor(ca(), 60)).toBeUndefined();
  });
});

describe('where the change is', () => {
  it('applied is a word of the server about the file of git', () => {
    expect(caDelivery(ca(), file, NOW)).toBe('applied');
    expect(caDelivery(ca({ digest: 'd0' }), file, NOW)).toBe('pending');
    expect(caDelivery(ca({ digest: 'none' }), file, NOW)).toBe('pending');
    for (const result of ['waiting', 'refused', 'failed'] as const) expect(caDelivery(ca({ result }), file, NOW)).toBe(result);
    expect(caDelivery(ca({ digest: 'none' }), undefined, NOW)).toBeUndefined();
    expect(caDelivery(ca({ digest: 'none', result: 'waiting' }), undefined, NOW)).toBe('waiting');          // no provisioner yet
    expect(caDelivery(ca({ at: at(-1) }), file, NOW)).toBe('unknown');
    expect(caDelivery(undefined, file, NOW)).toBe('unknown');
    // the host keeps the last good file: it would be on its way for ever
    expect(caDelivery(ca({ digest: 'd0', hostProblems: ['extra_names[0]: no'] }), file, NOW)).toBe('refused');
  });
  it('a report without a date is old', () => {
    expect([isOld(undefined, NOW), isOld(at(0), NOW), isOld('x', NOW)]).toEqual([true, false, true]);
  });
  it('finds its pull request', () => {
    const pull = (branch: string) => ({ branch, number: 1, title: '', url: '', merged: false }) as never;
    expect(caChangePull([pull('console/servercfg-nato-sirtap-ca-mc1')], 'nato', 'sirtap')).toBeDefined();
    expect(caChangePull([pull('console/servercfg-nato-sirtap-ca-x-mc1'), pull('console/servercfg-nato-sirtap-backup-mc1')], 'nato', 'sirtap')).toBeUndefined();
  });
});

describe('what is written in the form', () => {
  it('names', () => {
    const bad = (n: string) => nameProblem(n, 'nato', 'sirtap', UNDER)?.key;
    expect(bad(`web.${UNDER}`)).toBeUndefined();
    expect(bad(`Web.${UNDER}`)).toBe('sad.ca.e.name');
    expect(bad(`*.${UNDER}`)).toBe('sad.ca.e.name');
    expect(bad('web.nato.sirtap.example.org')).toBe('sad.ca.e.under');
    expect(bad(UNDER)).toBe('sad.ca.e.under');
    expect(bad(`x.platform.${UNDER}`)).toBe('sad.ca.e.platform');
    for (const l of ['iam', 'x.secrets', 'vm-nato-sirtap-core-0']) expect(bad(`${l}.${UNDER}`)).toBe('sad.ca.e.server');
  });
  it('one name on each line', () => {
    expect(linesOf(' a.b \n\n c.d\r\n')).toEqual(['a.b', 'c.d']);
  });
  it('days until a date', () => {
    expect([daysIn(at(10), NOW), daysIn(at(-1), NOW), daysIn(undefined, NOW)]).toEqual([10, -1, undefined]);
  });
});
