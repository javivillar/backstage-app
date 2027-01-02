import type { HostGroup, HostReport } from '@internal/backstage-plugin-portal-access-common';
import { byProduct, canAsk, differences, kcSituation, type KeycloakServer, policyChanges, policyEffects, policyForm } from './keycloakAdmin';

const NOW = new Date('2027-01-02T10:00:00Z');
const group = (name: string, more: Partial<HostGroup> = {}): HostGroup => ({ name, state: 'ok', members: [], missing: [], extra: [], unknown: [], ...more });
const report = (more: Partial<HostReport> = {}): HostReport => ({ digest: 'd', result: 'ok', applies: true, at: '2027-01-02T09:58:00Z', groups: [], ...more });
const server = (more: Partial<KeycloakServer> = {}): KeycloakServer => ({ mode: 'git', host: true, report: report(), requests: [], files: {}, ...more });

describe('the Keycloak of the core server', () => {
  it('tells apart each thing that may be missing', () => {
    const cases: Array<[Partial<KeycloakServer>, string, boolean]> = [
      [{ host: false, report: null }, 'noKey', false],
      [{ error: 'no answer', report: null }, 'noAnswer', false],
      [{ report: null }, 'noReport', false],
      [{ report: report({ at: '2027-01-02T09:30:00Z' }) }, 'old', false],
      [{ report: report({ at: undefined }) }, 'old', false],
      [{ mode: 'direct', report: report({ applies: false }) }, 'noAccount', false],
      [{ mode: 'direct' }, 'noFiles', true],
      [{ report: report({ held_until: '2027-01-02T14:00:00Z' }) }, 'held', true],
      [{}, 'git', true],
    ];
    for (const [more, as, ask] of cases) {
      const s = kcSituation(server(more), NOW);
      expect([s, canAsk(s)]).toEqual([as, ask]);
    }
  });

  it('lists what differs, never a group that git does not manage', () => {
    const groups = [group('a'), group('b', { extra: ['ana'] }), group('c', { state: 'waiting' }), group('d', { state: 'unmanaged', extra: ['x'] }), group('e', { unknown: ['old'] })];
    expect(differences(report({ groups })).map(g => g.name)).toEqual(['b', 'c', 'e']);
    expect(differences(null)).toEqual([]);
  });

  it('puts the groups of no product last', () => {
    expect(byProduct(report({ groups: [group('x'), group('z', { component: 'superset-oneke' }), group('y', { component: 'argo-oneke' })] })).map(([p]) => p)).toEqual(['argo-oneke', 'superset-oneke', '']);
  });

  it('sends only what changes, within the limits of the host', () => {
    const now = { max_failures: 30, session_hours: 10, password_length: 12 }; // 30 is beyond the limits: Keycloak was set by hand
    const form = policyForm(now);
    expect(policyChanges(form, now)).toEqual({ changes: {}, wrong: [] });
    expect(policyChanges({ ...form, session_hours: ' 8 ', idle_minutes: '30' }, now)).toEqual({ changes: { session_hours: 8, idle_minutes: 30 }, wrong: [] });
    for (const bad of ['2', '11', '', '5.5', 'x', '1e1']) expect(policyChanges({ ...form, max_failures: bad }, now).wrong).toEqual(['max_failures']);
  });

  it('says what the change does to people', () => {
    const now = { session_hours: 10, max_failures: 5 };
    expect(policyEffects({ session_hours: 8 }, now)).toEqual(['sad.kc.effect.session']);
    expect(policyEffects({ session_hours: 12, max_failures: 10 }, now)).toEqual([]);
    expect(policyEffects({ password_length: 14, max_failures: 3 }, now)).toEqual(['sad.kc.effect.password', 'sad.kc.effect.failures']);
  });
});
