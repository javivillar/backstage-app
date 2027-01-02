/**
 * The certificates of a cluster (design 2027-01-02, phase 4): configuration/server-config/<zone>-<programme>/ca.json, by pull
 * request. The core server asks the host for it, sets the provisioner of cert-manager in its CA and reports. The rules are those of
 * configuration/serverconfig.py of opennebula, which decides: here they are only checked before the pull request.
 */
import { createHash } from 'node:crypto';
import { hasPull } from './clusterServers';
import type { ConsolePull } from './clusterVms';
import type { CaState, ZoneView } from './clusterZone';

type CaFields = { default_days: number; max_days: number; extra_names: string[] };
export type CaFile = Partial<CaFields> & { zone: string; program: string; component: 'ca'; requested_by?: string; requested_at?: string };
/** A file as read from GitHub. digest: the sha256 of its bytes, what the server reports; doc: missing when it is not JSON. */
export type GitCa = { zone: string; program: string; component: 'ca'; file: string; sha: string; digest: string; doc?: CaFile };
export type CaChange = { zone: string; program: string; default_days?: unknown; max_days?: unknown; extra_names?: unknown; base: string };

const [MAX_LIFE, DEFAULT_DAYS, MAX_DAYS, MAX_NAMES] = [[7, 90], 30, 90, 16];
/** The label under the programme of what is not of the cluster. */
const OF_A_SERVER = ['config', 'iam', 'keycloak', 'ca', 'secrets', 'bao', 'openbao', 'backup', 'jump'];

export const caFileName = (zone: string, program: string) => `server-config/${zone}-${program}/ca.json`;
export const caSetSlug = (zone: string, program: string) => `servercfg-${zone}-${program}-ca`;

const days = (text: string | undefined) => (/^\d{1,4}$/.test(text ?? '') ? Number(text) : undefined);
/** The fields as the page sends them: figures as text, and the names in JSON text. */
export function caAsked(b: Record<string, string | undefined>): Pick<CaChange, 'default_days' | 'max_days' | 'extra_names'> | string {
  try {
    // null, not missing: a field that the page sent wrong is not one that the file leaves out
    return { default_days: days(b.default_days) ?? null, max_days: days(b.max_days) ?? null, extra_names: JSON.parse(b.extra_names ?? 'null') };
  } catch {
    return 'extra_names must be JSON.';
  }
}

/** undefined: not the ca.json of a server. */
export function readCa(file: string, text: string, sha: string): GitCa | undefined {
  const m = file.match(/\/([a-z][a-z0-9]{1,5})-([a-z0-9][a-z0-9-]{0,30})\/ca\.json$/);
  if (!m) return undefined;
  const base = { zone: m[1], program: m[2], component: 'ca' as const, file, sha, digest: createHash('sha256').update(text).digest('hex') };
  try {
    const doc = JSON.parse(text);
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? { ...base, doc } : base;
  } catch {
    return base;
  }
}

const whole = (v: unknown, low: number, high: number): v is number => Number.isInteger(v) && (v as number) >= low && (v as number) <= high;
const shown = (v: unknown) => JSON.stringify(v)?.slice(0, 80) ?? 'nothing';

/** Why a name may not be signed for the cluster, or undefined. */
function nameProblem(name: unknown, zone: string, program: string): string | undefined {
  if (typeof name !== 'string' || name.length > 253 || !name.split('.').every(l => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return `${shown(name)} is not a whole name in lower case, without a wildcard`;
  const of = `.${zone}.${program}.`;
  const at = name.indexOf(of);
  if (at < 1) return `${name} is not under ${zone}.${program} and its domain`;
  const label = name.slice(0, at).split('.').pop()!;
  if (label === 'platform') return `${name} is under platform: the cluster has those already`;
  return OF_A_SERVER.includes(label) || label.startsWith('vm-') ? `${name} is the name of a server` : undefined;
}

/** What is wrong in the three fields; [] when they are good. */
export function caErrors(doc: { default_days?: unknown; max_days?: unknown; extra_names?: unknown }, zone: string, program: string): string[] {
  const out: string[] = [];
  let most = doc.max_days === undefined ? MAX_DAYS : doc.max_days;
  if (!whole(most, MAX_LIFE[0], MAX_LIFE[1])) {
    out.push(`the longest life: a whole number of days from ${MAX_LIFE[0]} to ${MAX_LIFE[1]}`);
    most = MAX_LIFE[1];
  }
  if (!whole(doc.default_days === undefined ? DEFAULT_DAYS : doc.default_days, 1, most as number)) out.push(`the default life: a whole number of days from 1 to ${most}`);
  const names = doc.extra_names === undefined ? [] : doc.extra_names;
  if (!Array.isArray(names)) return [...out, 'the names are not a list'];
  if (names.length > MAX_NAMES) return [...out, `${MAX_NAMES} names at most`];
  names.forEach((n, i) => {
    const why = names.indexOf(n) < i ? `${n} is there twice` : nameProblem(n, zone, program);
    if (why) out.push(why);
  });
  return out;
}

const DEFAULTS: CaFields = { default_days: DEFAULT_DAYS, max_days: MAX_DAYS, extra_names: [] };
const fieldsOf = (doc: Partial<CaFields> | undefined): CaFields => ({
  default_days: doc?.default_days ?? DEFAULTS.default_days, max_days: doc?.max_days ?? DEFAULTS.max_days, extra_names: doc?.extra_names ?? DEFAULTS.extra_names,
});
const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every(n => b.includes(n));

/** The new ca.json, or why it cannot be changed. */
export function changeCa(view: ZoneView, files: GitCa[], pulls: Array<Pick<ConsolePull, 'branch'>>, req: CaChange, user: string): CaFile | string {
  const { zone, program } = req;
  const id = `${zone}/${program}`;
  const at = view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program);
  const server = at?.servers?.core;
  if (!server && view.opennebula === false) return 'OpenNebula does not answer the host: try again when it does.';
  if (!server) return `There is no core server in ${id}: create it first.`;
  if (!server.ca) return `The core server of ${id} has not reported its CA yet: its image is older than 0.1.9, or it has just started.`;
  if (!server.ca.settings) return `The CA of ${id} does not sign for the cluster yet: run core-ca on the host first.`;
  if (hasPull(pulls, caSetSlug(zone, program))) return `There is already a change of the certificates of ${id} waiting: finish or cancel it first.`;
  const now = files.find(f => f.zone === zone && f.program === program);
  if ((now?.sha ?? '') !== req.base) return `Somebody changed the certificates of ${id} meanwhile: reload the page.`;
  if (now && !now.doc) return `The file of the certificates of ${id} in git cannot be read: correct it there first.`;
  const errors = caErrors(req, zone, program);
  if (!errors.length && at?.fqdn) {
    for (const n of (req.extra_names as string[]) ?? []) if (!n.endsWith(`.${at.fqdn}`)) errors.push(`${n} is not under ${at.fqdn}`);
  }
  if (errors.length) return `The certificates: ${errors.join('; ')}.`;
  const [want, has] = [fieldsOf(req as Partial<CaFields>), fieldsOf(now?.doc)];
  if (want.default_days === has.default_days && want.max_days === has.max_days && sameNames(want.extra_names, has.extra_names)) return `Nothing changes in the certificates of ${id}.`;
  return { zone, program, component: 'ca', ...want, requested_by: user, requested_at: new Date().toISOString() };
}

/** What was in force: git, or what the server says when git has no file. */
function before(git: GitCa | undefined, state: CaState): CaFields {
  const s = state.settings;
  return git?.doc || !s ? fieldsOf(git?.doc) : { default_days: s.defaultDays, max_days: s.maxDays, extra_names: s.extraNames ?? [] };
}
const less = (a: string[], b: string[]) => a.filter(n => !b.includes(n));
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

export function caMessage(git: GitCa | undefined, after: CaFile, state?: CaState): string {
  const [a, b] = [state ? before(git, state) : fieldsOf(git?.doc), fieldsOf(after)];
  const [more, gone] = [less(b.extra_names, a.extra_names).length, less(a.extra_names, b.extra_names).length];
  const what = [
    ...(a.default_days !== b.default_days ? [`default ${b.default_days} days`] : []), ...(a.max_days !== b.max_days ? [`${b.max_days} days at most`] : []),
    ...(more ? [`${count(more, 'name')} more`] : []), ...(gone ? [`${count(gone, 'name')} less`] : []),
  ];
  return `console: change the certificates of ${after.zone}/${after.program}${what.length ? ` (${what.join(', ')})` : ''}`;
}

/** Certificates of the cluster issued for longer than these days: step-ca would refuse their renewal. An hour: it adds a minute. */
const longer = (state: CaState, most: number) =>
  state.certificates?.filter(c => c.by === 'cert-manager' && !!c.from && Date.parse(c.to) - Date.parse(c.from) > most * 86_400_000 + 3_600_000).length;

/** What changes, line by line, and what happens after the merge. */
export function caPullText(git: GitCa | undefined, after: CaFile, state: CaState): string {
  const [a, b] = [before(git, state), fieldsOf(after)];
  const lines: string[] = [];
  if (a.default_days !== b.default_days) lines.push(`- Life of a certificate that asks for none: ${a.default_days} → ${b.default_days} days.`);
  if (a.max_days !== b.max_days) lines.push(`- Longest life: ${a.max_days} → ${b.max_days} days.`);
  if (b.max_days < a.max_days) {
    const n = longer(state, b.max_days);
    lines.push(`  A shorter maximum waits while a longer certificate of the cluster is in use${n ? ` (now ${count(n, 'certificate')} in its list)` : ''}, because its renewal would be refused, and while the list of the server is young. Ask for a shorter life in the cluster first (\`spec.duration\` of each Certificate).`);
  }
  for (const n of less(b.extra_names, a.extra_names)) lines.push(`- \`${n}\` can be signed for the cluster.`);
  for (const n of less(a.extra_names, b.extra_names)) lines.push(`- \`${n}\` is not signed any more: its certificate works until it ends, and is not renewed.`);
  return `${lines.join('\n') || '- The file says what the server has now.'}\n\nOnce merged, the host publishes it within 5 minutes, and the core server applies it within 5 more and says so. Nothing that was issued is revoked.\n`;
}
