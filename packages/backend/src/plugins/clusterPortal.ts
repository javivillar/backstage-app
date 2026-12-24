/**
 * The portal of a cluster (design 2026-12-24): the list of services it gets is a file of git,
 * bootstrap/app-of-apps/clusters/<zone>-<program>.yaml of refresquito-services, written here by pull request. The
 * OpenNebula host installs it (configuration/portal.py of opennebula) and the Argo CD of the cluster reads it. What can
 * be chosen is the `apps` list of the app-of-apps (field `portal`). Services are added, never removed: Argo CD would
 * delete their volumes. The host checks all of this again; it is checked here to refuse at once.
 */
import { parse } from 'yaml';
import { kindOf } from './clusterInfra';
import { hasPull } from './clusterServers';
import type { ConsolePull, FileChange, GitHubFiles } from './clusterVms';
import type { PortalInfo, PortalState, ZoneView } from './clusterZone';

export type { PortalState };
export type PortalService = { name: string; mode: 'base' | 'optional'; needs: string[] };

/** Always in a list, in this order (portal.BASE of the host). */
export const PORTAL_BASE = ['nodes-oneke', 'pki-oneke', 'iam-oneke', 'segments-oneke', 'headlamp-oneke'];
/** Never in a list, whatever the app-of-apps says (portal.NEVER of the host). */
export const PORTAL_NEVER = ['console-vms-oneke', 'opsassistant-oneke', 'secassistant-oneke', 'functionalassistant-oneke', 'architectassistant-oneke', 'developerassistant-oneke', 'cnoe-oneke'];
const VALUES = 'bootstrap/app-of-apps/values.yaml';
const APP = /^[a-z0-9][a-z0-9-]*$/;
const MAX_APPS_TEXT = 2000;

// ------------------------------------------------------------------ where the list of a cluster is

export type PortalList = { repo: GitHubFiles; dir: string; path: string };
export type PortalListOf = (zone: string, program: string) => PortalList;

/** The only place that says where the list of a cluster is. Today one repository for all; each cluster will have its own git. */
export const portalListsIn = (repo: GitHubFiles): PortalListOf => (zone, program) => {
  const dir = 'bootstrap/app-of-apps/clusters';
  return { repo, dir, path: `${dir}/${zone}-${program}.yaml` };
};

// ------------------------------------------------------------------ the services and the list

/** The entries of `apps` of the app-of-apps that the console offers. Throws when the text is not YAML. */
export function portalServices(valuesYaml: string): PortalService[] {
  const apps = (parse(valuesYaml) as { apps?: unknown } | null)?.apps;
  if (!Array.isArray(apps)) return [];
  return apps.flatMap((a: { name?: unknown; portal?: unknown; needs?: unknown } | null) => {
    const name = a?.name;
    const mode = a?.portal;
    if (typeof name !== 'string' || !APP.test(name) || PORTAL_NEVER.includes(name) || (mode !== 'base' && mode !== 'optional')) return [];
    return [{ name, mode, needs: Array.isArray(a?.needs) ? a.needs.map(String) : [] }];
  });
}

/**
 * The list of a cluster: the base, what it already has (`current`, all of it), what is chosen, and what any of those
 * needs. A string is the reason of a refusal.
 */
export function portalList(services: PortalService[], chosen: string[], current: string[] = []): string[] | string {
  const offered = new Map(services.map(s => [s.name, s]));
  const lacking = PORTAL_BASE.filter(n => !offered.has(n));
  if (lacking.length) return `The app-of-apps on main does not offer the base of a portal (missing: ${lacking.join(', ')}): refresquito-services is older than this console.`;
  if (!current.every(n => APP.test(n))) return 'The cluster has a service whose name is not the name of an application: a person looks at its list.';
  const unknown = chosen.filter(n => !offered.has(n));
  if (unknown.length) return `Not a service the console offers: ${unknown.map(n => (APP.test(n) && n.length <= 64 ? n : 'an entry')).join(', ')}.`;
  const base = [...PORTAL_BASE, ...services.filter(s => s.mode === 'base').map(s => s.name)];
  const list = new Set([...base, ...current, ...chosen]);
  // a Set also visits what is added while it is walked: what a needed service needs comes too
  for (const name of list) {
    for (const need of offered.get(name)?.needs ?? []) {
      if (!offered.has(need) && !list.has(need)) return `${name} needs ${need}, which the console does not offer.`;
      list.add(need);
    }
  }
  return [...list];
}

/**
 * The file of a list: what the host reads without a YAML library (portal.parse), so one line per key. The texts are
 * printable ASCII in double quotes, where JSON escapes only " and \, as YAML and the host take them.
 */
export function portalFileText(apps: string[], user: string, at: string): string {
  const quoted = (s: string) => JSON.stringify(s.replace(/[^\x20-\x7e]/g, '?'));
  return `clusterList: true\nonlyApps: ${quoted(apps.join(' '))}\nrequested_by: ${quoted(user)}\nrequested_at: ${quoted(at)}\n`;
}

/** The names of a list file, or undefined when it cannot be read as one. */
function namesOf(text: string): string[] | undefined {
  try {
    const only = (parse(text) as { onlyApps?: unknown } | null)?.onlyApps;
    if (typeof only !== 'string') return undefined;
    const names = only.split(/\s+/).filter(Boolean);
    return names.length && names.every(n => APP.test(n)) ? names : undefined;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ the two routes

const openPortalPulls = (pulls: ConsolePull[]) => pulls.filter(p => p.branch.startsWith('console/portal-'));

/** GET /infra/portal: what may be chosen, the list of each cluster ("<zone>-<program>") and the open pull requests. */
export async function readPortals(view: ZoneView | undefined, platform: GitHubFiles, listOf: PortalListOf) {
  const clusters = (view?.zones ?? []).flatMap(z => z.programs.filter(p => p.portal).map(p => ({ id: `${z.name}-${p.name}`, ...listOf(z.name, p.name) })));
  const folders = new Map(clusters.map(c => [c.repo, c.dir]));
  const repos = new Set([platform, ...folders.keys()]);
  const [values, found, pulls] = await Promise.all([
    platform.get(VALUES),
    Promise.all([...folders].map(async ([repo, dir]) => ({ repo, list: await repo.list(dir) }))),
    Promise.all([...repos].map(repo => repo.openPulls().catch(() => [] as ConsolePull[]))),
  ]);
  const files: Record<string, string[]> = {};
  await Promise.all(
    clusters.map(async c => {
      if (found.find(f => f.repo === c.repo)?.list.some(f => f.path === c.path)) files[c.id] = namesOf((await c.repo.get(c.path)).text) ?? [];
    }),
  );
  return { services: portalServices(values.text), files, pulls: openPortalPulls(pulls.flat()) };
}

/** Why the host would not install on that programme now, or what it says of its portal. */
function portalOf(view: ZoneView, admins: string[], zone: string, program: string): PortalInfo | string {
  const found = view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program);
  if (!found) return `There is no programme ${zone}/${program} managed from this console.`;
  const id = `${zone}/${program}`;
  if (admins.includes(id)) return `${id} is an admin programme: its portal is not installed from the console.`;
  const kind = kindOf(program, found.kind);
  if (kind !== 'programme') return `${id} is a ${kind} segregation: only a programme has a cluster.`;
  const portal = found.portal;
  if (!portal) return `The host does not have this function on for ${id}: it is off ([portal] of network.toml of opennebula), ${id} is an admin programme there, or the host is older than this console.`;
  if (portal.state === 'installing') return `The portal of ${id} is being installed now: wait until it ends.`;
  if (!portal.prerequisites.length) return `The host has not checked what ${id} needs yet: try again in a few minutes.`;
  const missing = portal.prerequisites.filter(p => !p.ok).map(p => p.id);
  if (missing.length) return `${id} is not ready for its portal, missing: ${missing.join(', ')}.`;
  return portal;
}

export type PortalPull = { repo: GitHubFiles; slug: string; message: string; fields: Record<string, unknown>; text: string; change: FileChange };

/** POST /infra/portal: the pull request to open (apps: names separated by spaces), or why it is refused. */
export async function askPortal(view: ZoneView, admins: string[], platform: GitHubFiles, listOf: PortalListOf, asked: { zone: string; program: string; apps: unknown }, user: string): Promise<PortalPull | string> {
  const { zone, program } = asked;
  const text = asked.apps ?? '';
  if (typeof text !== 'string' || text.length > MAX_APPS_TEXT) return `apps is a text of at most ${MAX_APPS_TEXT} characters: names of services separated by spaces.`;
  const portal = portalOf(view, admins, zone, program);
  if (typeof portal === 'string') return portal;
  const { repo, dir, path } = listOf(zone, program);
  const slug = `portal-${zone}-${program}`;
  // a failed read is an error here, never "nothing there": the new file would lose what the old one asks
  const [pulls, values, files] = await Promise.all([repo.openPulls(), platform.get(VALUES), repo.list(dir)]);
  if (hasPull(pulls, slug)) return `There is already a pull request for the portal of ${zone}/${program}.`;
  const inGit = files.some(f => f.path === path) ? namesOf((await repo.get(path)).text) : [];
  if (!inGit) return `The list ${path} on main cannot be read: a person repairs it before anything is added.`;
  const current = [...new Set([...inGit, ...portal.apps])];
  const chosen = text.split(/\s+/).filter(Boolean);
  const apps = portalList(portalServices(values.text), chosen, current);
  if (typeof apps === 'string') return apps;
  if (inGit.length && apps.every(a => inGit.includes(a))) return `There is nothing to add: the list of ${zone}/${program} already has it all.`;
  if (apps.includes('protection-oneke') && !portal.backupServer && !apps.includes('seaweedfs-oneke')) {
    return 'protection-oneke has nowhere to keep its copies: create the backup server of the programme (Marketplace > Servers) or add seaweedfs-oneke.';
  }
  const added = apps.filter(a => !current.includes(a));
  const message = current.length
    ? `console: ${added.length ? `add ${added.join(', ')} to` : 'restore the list of'} the portal of ${zone}/${program}`
    : `console: install the portal of ${zone}/${program} (${apps.length} services)`;
  return {
    repo,
    slug,
    message,
    fields: { zone, program, apps },
    text: `Once merged, the OpenNebula host ${portal.apps.length ? 'adds the new services to the portal' : 'installs the portal'} of the cluster (at its next reconcile), and the Argo CD of that cluster reads \`${path}\`. Services are added, never removed.\n`,
    change: { path, text: portalFileText(apps, user, new Date().toISOString()) },
  };
}
