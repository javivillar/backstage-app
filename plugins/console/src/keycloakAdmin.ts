import { SIGN_IN_LIMITS, type HostAction, type HostGroup, type HostReport, type HostRequest, type HostState, type SignInPolicy } from '@internal/backstage-plugin-portal-access-common';
import { useCallback } from 'react';
import { useAccessFetch, useLoad } from './accessAdmin';
import { REPORT_OLD_MIN } from './backupAdmin';

/**
 * The Keycloak of the core server, as Cluster › Servers shows it (design 2027-01-02): what the server says, the
 * differences with git, and what is asked of the host. /api/keycloak-manager/access/server, portal administrators only.
 */
export type KeycloakServer = {
  /** git: the people of the groups come from git; direct: this portal changes them itself, as always */
  mode: 'git' | 'direct';
  /** this portal has a key to ask the host */
  host: boolean;
  /** why the host says nothing */
  error?: string;
  at?: string;
  report: HostReport | null;
  requests: HostRequest[];
  files: HostState['files'];
};

/** noKey: nobody gave this portal a key; noAccount: the server cannot enter its own Keycloak yet; noFiles: all is ready and nothing was asked. */
export type KcSituation = 'noKey' | 'noAnswer' | 'noReport' | 'old' | 'noAccount' | 'noFiles' | 'held' | 'git';
const isOld = (at: string | undefined, now: Date) => !(now.getTime() - Date.parse(at ?? '') <= REPORT_OLD_MIN * 60_000);

export function kcSituation(d: KeycloakServer, now: Date): KcSituation {
  if (!d.host) return 'noKey';
  if (d.error) return 'noAnswer';
  if (!d.report) return 'noReport';
  if (isOld(d.report.at, now)) return 'old';
  if (!d.report.applies) return 'noAccount';
  if (d.report.held_until) return 'held';
  return d.mode === 'git' ? 'git' : 'noFiles';
}

/** Whether the server says something that can be changed on. */
export const canAsk = (s: KcSituation) => s === 'noFiles' || s === 'git' || s === 'held';

/** The groups that are not in Keycloak as in git. */
export const differences = (report: HostReport | null): HostGroup[] =>
  (report?.groups ?? []).filter(g => g.state !== 'unmanaged' && (g.state !== 'ok' || g.missing.length > 0 || g.extra.length > 0 || g.unknown.length > 0));

/** The groups of each product by name, the ones of none last (""). */
export function byProduct(report: HostReport | null): Array<[string, HostGroup[]]> {
  const products = new Map<string, HostGroup[]>();
  for (const g of report?.groups ?? []) products.set(g.component ?? '', [...(products.get(g.component ?? '') ?? []), g]);
  return [...products.entries()].sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b));
}

/** The open request of something, if any: a group or the policy has one at a time. */
export const openRequest = (requests: HostRequest[], action: HostAction, group?: string) =>
  requests.find(r => ['waiting', 'person', 'merged'].includes(r.state) && r.action === action && r.group === group);

export const POLICY_FIELDS = Object.keys(SIGN_IN_LIMITS) as Array<keyof SignInPolicy>;
export type PolicyForm = Record<keyof SignInPolicy, string>;
export const policyForm = (now: SignInPolicy = {}): PolicyForm => Object.fromEntries(POLICY_FIELDS.map(k => [k, now[k] === undefined ? '' : String(now[k])])) as PolicyForm;

/** What the form changes, and the fields that cannot be so. One that nobody touched is never wrong. */
export function policyChanges(form: PolicyForm, now: SignInPolicy = {}): { changes: SignInPolicy; wrong: Array<keyof SignInPolicy> } {
  const before = policyForm(now);
  const touched = POLICY_FIELDS.filter(k => form[k].trim() !== before[k]);
  const good = (k: keyof SignInPolicy) => {
    const text = form[k].trim();
    return /^\d{1,3}$/.test(text) && Number(text) >= SIGN_IN_LIMITS[k][0] && Number(text) <= SIGN_IN_LIMITS[k][1];
  };
  return { changes: Object.fromEntries(touched.filter(good).map(k => [k, Number(form[k])])), wrong: touched.filter(k => !good(k)) };
}

/** What a change of the policy does to people, as keys of texts. */
export function policyEffects(changes: SignInPolicy, now: SignInPolicy = {}): string[] {
  const shorter = (k: keyof SignInPolicy) => changes[k] !== undefined && (now[k] === undefined || changes[k]! < now[k]!);
  return [
    ...(shorter('session_hours') || shorter('idle_minutes') ? ['sad.kc.effect.session'] : []),
    ...(changes.password_length !== undefined ? ['sad.kc.effect.password'] : []),
    ...(shorter('max_failures') ? ['sad.kc.effect.failures'] : []),
  ];
}

export const useKeycloakServer = (own: boolean) => useLoad<KeycloakServer>(own ? '/server' : undefined);

/** Asks the host for the first files, for a group as it is in Keycloak, or for a policy; rejects with the reason of the backend. */
export function useKeycloakAsk() {
  const call = useAccessFetch();
  return useCallback(
    (path: 'first' | 'settle' | 'sign-in', body: object) =>
      call<{ ok: boolean; id: string }>(`/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    [call],
  );
}
