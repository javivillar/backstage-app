import type { CaCertificate, CaState, ConsolePull, ServerConfigFile } from './zone';
import { type Problem, REPORT_OLD_MIN } from './backupAdmin';

/** What the page says of the CA of a core server (design 2027-01-02, phase 4). "applied" is the word of the server, about the file of git. */
export type CaDelivery = 'applied' | 'waiting' | 'pending' | 'refused' | 'failed' | 'unknown';
/** The rules of configuration/serverconfig.py of opennebula; the backend and the host check them again. */
export const MAX_LIFE = [7, 90];
export const MAX_NAMES = 16;
export const IMAGE_DEFAULTS = { defaultDays: 30, maxDays: 90, extraNames: [] as string[] };
const OF_A_SERVER = ['config', 'iam', 'keycloak', 'ca', 'secrets', 'bao', 'openbao', 'backup', 'jump'];
const DAY = 86_400_000;

/** It reports every 5 minutes: after a while nobody knows. */
export const isOld = (at: string | undefined, now: Date) => !(now.getTime() - Date.parse(at ?? '') <= REPORT_OLD_MIN * 60_000);

/** Where the file of git is on the server; undefined: nothing was asked for, and there is nothing to say. */
export function caDelivery(ca: CaState | undefined, file: ServerConfigFile | undefined, now: Date): CaDelivery | undefined {
  // the host did not publish it: the server will never have it
  if (ca?.hostProblems?.length) return 'refused';
  if (!ca || isOld(ca.at, now)) return 'unknown';
  if ((file?.digest ?? 'none') !== ca.digest) return 'pending';
  if (ca.result === 'waiting' || ca.result === 'refused' || ca.result === 'failed') return ca.result;
  if (ca.result !== 'ok') return 'unknown';
  return file ? 'applied' : undefined;
}

/** The open pull request that changes the certificates of exactly that cluster (a programme name may hold "-"). */
export function caChangePull(pulls: ConsolePull[], zone: string, program: string): ConsolePull | undefined {
  const prefix = `console/servercfg-${zone}-${program}-ca-`;
  return pulls.find(p => !p.merged && p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
}

/** Less than a third of its life is left: cert-manager should have renewed it. */
export function endsSoon(c: CaCertificate, now: Date): boolean {
  if (!c.from) return false;
  const [from, to] = [Date.parse(c.from), Date.parse(c.to)];
  return to - now.getTime() < (to - from) / 3;
}
export type CertificateState = 'ended' | 'soon' | 'blocks' | 'valid';
const stateOf = (c: CaCertificate, now: Date): CertificateState => {
  if (Date.parse(c.to) <= now.getTime()) return 'ended';
  if (endsSoon(c, now)) return 'soon';
  return c.blocks ? 'blocks' : 'valid';
};
/** The certificates with their state: what ends soon first, then by date. */
export function certificateRows(ca: CaState, now: Date): Array<CaCertificate & { state: CertificateState }> {
  const first = (s: CertificateState) => (s === 'ended' || s === 'soon' ? 0 : 1);
  return (ca.certificates ?? []).map(c => ({ ...c, state: stateOf(c, now) })).sort((a, b) => first(a.state) - first(b.state) || Date.parse(a.to) - Date.parse(b.to));
}

/** How many certificates of the cluster were issued for longer than that; undefined: their names did not come. An hour: step-ca adds a minute. */
export const waitsFor = (ca: CaState, maxDays: number) =>
  ca.certificates?.filter(c => c.by === 'cert-manager' && !!c.from && Date.parse(c.to) - Date.parse(c.from) > maxDays * DAY + 3_600_000).length;

export const linesOf = (text: string) => text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
export const daysIn = (iso: string | undefined, now: Date) => (iso ? Math.round((Date.parse(iso) - now.getTime()) / DAY) : undefined);

/** Why a name may not be signed for the cluster. fqdn: what the programme is called, when the host says it. */
export function nameProblem(name: string, zone: string, program: string, fqdn?: string): Problem | undefined {
  const vars = { name };
  if (name.length > 253 || !name.split('.').every(l => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return { key: 'sad.ca.e.name', vars };
  const at = name.indexOf(`.${zone}.${program}.`);
  if (at < 1 || (fqdn && !name.endsWith(`.${fqdn}`))) return { key: 'sad.ca.e.under', vars: { name, under: fqdn ?? `${zone}.${program}` } };
  const label = name.slice(0, at).split('.').pop()!;
  if (label === 'platform') return { key: 'sad.ca.e.platform', vars };
  return OF_A_SERVER.includes(label) || label.startsWith('vm-') ? { key: 'sad.ca.e.server', vars } : undefined;
}
export const lifeProblem = (text: string, low: number, high: number): Problem | undefined =>
  /^\d{1,3}$/.test(text.trim()) && Number(text) >= low && Number(text) <= high ? undefined : { key: 'sad.bk.e.copies', vars: { low, high } };
