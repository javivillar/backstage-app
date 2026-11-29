import { type Change, countOf, daysOf, kindsOf, refOf, shown, stepsOf, toCsv } from './changes';

const change = (over: Partial<Change> = {}): Change => ({
  id: 'r#1', repo: 'r', number: 1, url: 'u', title: 'cnoe-oneke 0.2.130', asked: '2026-11-28T10:00:00Z', kind: 'service', type: 'normal', affects: ['cnoe'], askedBy: 'javi', askedInPortal: false,
  reviewers: [], draft: false, checks: 'passed', state: 'waiting', same: false, unreviewed: false, files: [], changedFiles: 1, additions: 1, deletions: 0, ...over,
});
const merged = (over: Partial<Change> = {}) => change({ state: 'applied', approvedBy: 'javi', approvedAt: '2026-11-28T11:00:00Z', same: true, unreviewed: true, ...over });
const direct = change({ id: 'r@abc', number: undefined, sha: 'abcdef012345', state: 'direct', type: 'emergency', checks: 'none', kind: 'other', unreviewed: true });

describe('the register of changes', () => {
  const all = [change(), merged({ id: 'r#2', number: 2 }), merged({ id: 'r#3', number: 3, state: 'pending', kind: 'prices', askedBy: 'ana', same: false }), direct];
  it('counts each filter', () => {
    expect((['all', 'open', 'done', 'notApplied', 'same', 'outside'] as const).map(f => countOf(all, f))).toEqual([4, 1, 1, 1, 1, 1]);
  });
  it('searches every word in the title, the reference, the people and what it affects', () => {
    expect(shown(all, 'all', '', 'ANA').map(c => c.id)).toEqual(['r#3']);
    expect(shown(all, 'all', '', 'r #2').map(c => c.id)).toEqual(['r#2']);
    expect(shown(all, 'all', 'prices', '').map(c => c.id)).toEqual(['r#3']);
    expect(shown(all, 'open', '', 'cnoe').map(c => c.id)).toEqual(['r#1']);
  });
  it('lists the kinds present, the most frequent first', () => {
    expect(kindsOf(all)).toEqual(['service', 'other', 'prices']);
  });
  it('names a change by its pull request, or by its commit', () => {
    expect(refOf(change())).toBe('r #1');
    expect(refOf(direct)).toBe('r · abcdef0');
  });
  it('puts each change on the day it was asked for', () => {
    const days = daysOf(all, 7, new Date(2026, 10, 29, 12));
    expect(days).toHaveLength(7);
    expect(days[6].weekend).toBe(true);
    expect(days.reduce((n, d) => n + d.done + d.open + d.bad, 0)).toBe(4);
    expect(days.reduce((n, d) => n + d.bad, 0)).toBe(2);
  });
});

describe('the path of a change', () => {
  const states = (c: Change) => stepsOf(c).map(s => s.state);
  it('waits for an approval once its checks passed', () => {
    expect(states(change())).toEqual(['done', 'done', 'todo', 'now', 'todo']);
    expect(states(change({ state: 'failing', checks: 'failed' }))).toEqual(['done', 'bad', 'todo', 'todo', 'todo']);
  });
  it('shows the review that was skipped when it was merged without one', () => {
    expect(states(merged())).toEqual(['done', 'done', 'skipped', 'done', 'done']);
    expect(states(merged({ reviewers: ['marta'], state: 'pending' }))).toEqual(['done', 'done', 'done', 'done', 'now']);
    expect(states(merged({ state: 'unapplied' }))[4]).toBe('bad');
  });
  it('skips everything for a commit without pull request, which is in service all the same', () => {
    expect(states(direct)).toEqual(['done', 'skipped', 'skipped', 'skipped', 'done']);
  });
});

describe('the register as CSV', () => {
  it('quotes what holds a comma', () => {
    const csv = toCsv([merged({ title: 'a, b' })]).split('\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"a, b"');
    expect(csv[1]).toContain(',yes,');
  });
});
