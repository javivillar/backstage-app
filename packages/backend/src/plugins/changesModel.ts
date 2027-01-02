/**
 * The register of changes of the console (Changes, in each of its three consoles): every pull request that changed
 * the platform, who asked for it, who approved it and whether it is in service. And what reached the main branch
 * without a pull request.
 *
 * Nothing is stored: the register is what GitHub says of the repositories the platform is installed from (and what
 * Argo CD says it has applied). Pure functions here; changesGithub.ts reads, changes.ts serves.
 *
 * Who asked: the console writes "by user:<namespace>/<name>" in the pull requests it opens (they are all created
 * with the token of Backstage); any other pull request was asked for by its author.
 * Who approved: who merged it. A review by somebody else is shown, and is what makes a change seen by two people.
 */
import { askedBy } from './consolePulls';
import { appOfBranch } from './deployDevModel';

/** One of the three consoles: the platform (OpenNebula), a Kubernetes cluster, the portal of its services. */
export type Scope = 'platform' | 'cluster' | 'portal';
export const SCOPES: Scope[] = ['platform', 'cluster', 'portal'];
/** What a repository is for the platform: where its changes are read from decides how they are told apart. */
export type RepoRole = 'services' | 'infra' | 'images' | 'specs';

export type Kind =
  // the platform
  | 'programme' | 'network' | 'cluster' | 'vm' | 'image' | 'registry' | 'tooling'
  // a cluster
  | 'service' | 'bootstrap'
  // the portal
  | 'prices' | 'backupPlan' | 'copy' | 'businessModel' | 'application' | 'promotion' | 'catalogue' | 'exercise'
  | 'other';

/** The form of the console (or the template) a standard change was asked with. */
export type Via = 'prices' | 'protection' | 'datacopy' | 'organisation' | 'bpmn' | 'businessImport' | 'exercise' | 'vm' | 'segregation' | 'cluster' | 'promote' | 'deploy' | 'imageRequest' | 'console';

/**
 * standard: asked with a form, always the same shape. normal: a pull request written by hand.
 * emergency: it reached the main branch with no pull request.
 */
export type ChangeType = 'standard' | 'normal' | 'emergency';

export type ChangeState =
  /** open: nothing against merging it */
  | 'waiting'
  /** open: its checks are running */
  | 'checking'
  /** open: a check failed */
  | 'failing'
  /** open: it conflicts with the branch */
  | 'conflict'
  /** merged; nothing says whether it is in service */
  | 'merged'
  /** merged and Argo CD (or the host, for the platform) has it */
  | 'applied'
  /** merged; Argo CD (or the host) is still at an older revision */
  | 'pending'
  /** merged; Argo CD has the revision but the application differs from Git, or the host failed to apply it */
  | 'unapplied'
  /** closed without merging */
  | 'cancelled'
  /** a commit on the main branch with no pull request */
  | 'direct';

export type ChangeFile = { path: string; additions: number; deletions: number };
export type Change = {
  /** <repo>#<number>, or <repo>@<sha> for a commit without pull request */
  id: string;
  repo: string;
  number?: number;
  sha?: string;
  url: string;
  title: string;
  /** when it was asked for (ISO) */
  asked: string;
  kind: Kind;
  type: ChangeType;
  via?: Via;
  affects: string[];
  askedBy: string;
  /** the name is a user of the portal (the console wrote it), not a GitHub login */
  askedInPortal: boolean;
  /** who approved the pull request in a review, other than who asked for it */
  reviewers: string[];
  approvedBy?: string;
  approvedAt?: string;
  closedAt?: string;
  draft: boolean;
  checks: 'passed' | 'failed' | 'running' | 'none';
  state: ChangeState;
  /** the Argo CD applications it touches, and when the last of them finished applying */
  applied?: { apps: string[]; at?: string };
  /** a change of the platform: the commit the host is at, and why it is not applied (see hostAppliedOf) */
  host?: { commit: string; reason?: HostReason };
  /** asked for and approved by the same person, and nobody else reviewed it */
  same: boolean;
  /** merged without a review of anybody else */
  unreviewed: boolean;
  files: ChangeFile[];
  changedFiles: number;
  additions: number;
  deletions: number;
};

/** A pull request as GitHub gives it (GraphQL, see changesGithub.ts). */
export type RawPull = {
  number: number;
  title: string;
  url: string;
  body?: string | null;
  createdAt: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  updatedAt: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft?: boolean;
  mergeable?: string;
  headRefName: string;
  author?: { login: string } | null;
  mergedBy?: { login: string } | null;
  mergeCommit?: { oid: string } | null;
  reviews?: { nodes: Array<{ author?: { login: string } | null; submittedAt?: string }> } | null;
  commits?: { nodes: Array<{ commit: { oid: string; statusCheckRollup?: { state: string } | null } }> } | null;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  files?: { nodes: ChangeFile[] } | null;
};
/** A commit of the main branch. */
export type RawCommit = {
  oid: string;
  messageHeadline: string;
  committedDate: string;
  url: string;
  additions?: number;
  deletions?: number;
  changedFilesIfAvailable?: number | null;
  author?: { name?: string | null; user?: { login: string } | null } | null;
  associatedPullRequests?: { totalCount: number } | null;
};
/** An application of Argo CD: where it reads from and where it is. */
/** finishedAt, phase: its last synchronisation */
export type ArgoApp = { name: string; repo?: string; path?: string; sync?: string; revision?: string; finishedAt?: string; phase?: string };

/**
 * What the host says of itself (the reconcile status it publishes with its inventory): the commit of the main branch
 * its checkout is at, whether it could follow the branch, and how applying the networks and each cluster file went.
 */
export type HostStatus = { commit?: string; at?: string; error?: string | null; segregation?: { state: string; at?: string } | null; clusters: Array<{ file?: string; state: string }> };
/** behind: the host has not taken the commit yet. error: it cannot follow the branch. segregation, cluster: applying that failed. */
export type HostReason = 'behind' | 'error' | 'segregation' | 'cluster' | 'clusterPending';

const DOC = /(\.(md|html|png|svg|drawio)$)|(^|\/)docs\/|^\.github\/|^evidence\/|(^|\/)(LICENSE|CODEOWNERS)$/i;
/** A file of an SFTP mailbox; the host has them only in the landing segregation of a zone (configuration/mailboxes.py). */
const MAILBOX_FILE = /^configuration\/mailboxes\/([a-z][a-z0-9]{1,5})-(landing)\/[^/]+\.json$/;
const unique = <T,>(xs: T[]) => [...new Set(xs)];
const paths = (p: RawPull) => (p.files?.nodes ?? []).map(f => f.path);
/** Every file of the pull request is known (GitHub is asked for the first ones only). */
const allListed = (p: RawPull) => (p.changedFiles ?? 0) <= paths(p).length;
/** A pull request that changes only documents changes nothing of the platform: it is not in the register. */
export const docsOnly = (p: RawPull) => paths(p).length > 0 && allListed(p) && paths(p).every(f => DOC.test(f));

/**
 * The copy of the documents of every chart that the operations assistant answers from (bootstrap/gen-techdocs.py
 * writes it in almost every pull request): it is not what a pull request changes, so it does not decide which
 * applications of Argo CD have to apply it.
 */
const GENERATED = /^charts\/opsassistant-oneke\/files\/docs\//;

/** charts/cnoe-oneke/values.yaml → cnoe */
const chartOf = (path: string) => /^charts\/([^/]+)\//.exec(path)?.[1]?.replace(/-oneke$/, '');
/** The charts a pull request touches, the most touched first; the generated knowledge of an assistant does not count. */
export function chartsOf(p: RawPull): string[] {
  const n = new Map<string, number>();
  for (const f of paths(p)) {
    const c = chartOf(f);
    if (c) n.set(c, (n.get(c) ?? 0) + 1);
  }
  const all = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const real = all.filter(c => !(c === 'opsassistant' && (n.get(c) ?? 0) <= 2));
  return real.length ? real : all;
}

export type Classified = { scopes: Scope[]; kind: Kind; via?: Via; affects: string[] };
const tail = (branch: string, prefix: string) => branch.slice(prefix.length).replace(/-+[0-9a-z]{6,10}$/, '');

/**
 * What a pull request changes and which consoles show it; undefined when it changes nothing of the platform.
 * `own`: the cluster of this portal (<zone>-<programme>), to show the changes of the platform that touch it.
 */
export function classify(role: RepoRole, p: RawPull, own?: string): Classified | undefined {
  const branch = p.headRefName;
  const files = paths(p);
  const under = (dir: string) => files.some(f => f.startsWith(dir));
  if (docsOnly(p)) return undefined;

  if (role === 'images') {
    const names = unique(files.flatMap(f => /^packer\/service_([^/]+)\//.exec(f)?.[1]?.replace(/CIS$/, '').toLowerCase() ?? []));
    return { scopes: ['platform'], kind: 'image', affects: names };
  }
  if (role === 'specs') {
    // the repository of the specifications: only what the console asks for there is a change of the platform
    return branch.startsWith('console/exercise-') ? { scopes: ['portal'], kind: 'exercise', via: 'exercise', affects: [tail(branch, 'console/exercise-')] } : undefined;
  }
  if (role === 'infra') {
    const m = /^console\/(seg|segdel|cluster|clusterdel|scale)-([a-z0-9]+)-(.+?)-[0-9a-z]{6,10}$/.exec(branch);
    if (m) {
      const where = `${m[2]}/${m[3]}`;
      const isCluster = m[1] !== 'seg' && m[1] !== 'segdel';
      const mine = isCluster && own === `${m[2]}-${m[3]}`;
      return { scopes: mine ? ['platform', 'cluster'] : ['platform'], kind: isCluster ? 'cluster' : 'programme', via: isCluster ? 'cluster' : 'segregation', affects: [where] };
    }
    if (branch.startsWith('request-image-')) return { scopes: ['platform'], kind: 'registry', via: 'imageRequest', affects: [tail(branch, 'request-image-')] };
    const clusters = unique(files.flatMap(f => /^configuration\/clusters\/([^/]+?)(\.[a-z]+)?$/.exec(f)?.[1] ?? []).filter(c => c !== 'README'));
    if (clusters.length) return { scopes: own && clusters.some(c => c.includes(own)) ? ['platform', 'cluster'] : ['platform'], kind: 'cluster', via: branch.startsWith('console/') ? 'console' : undefined, affects: clusters };
    if (files.some(f => /programmes\.(toml|py)$/.test(f))) return { scopes: ['platform'], kind: 'programme', affects: [] };
    if (files.some(f => /network\.toml$/.test(f))) return { scopes: ['platform'], kind: 'network', via: branch.startsWith('console/') ? 'console' : undefined, affects: [] };
    // the files of an SFTP mailbox: a component, as the virtual machine it runs in
    const mailboxes = unique(files.flatMap(f => MAILBOX_FILE.exec(f)?.slice(1).join('/') ?? []));
    if (mailboxes.length) return { scopes: ['platform'], kind: 'vm', via: branch.startsWith('console/') ? 'console' : undefined, affects: mailboxes };
    if (under('harbor/')) return { scopes: ['platform'], kind: 'registry', affects: [] };
    if (under('configuration/')) return { scopes: ['platform'], kind: 'tooling', affects: [] };
    return { scopes: ['platform'], kind: 'other', affects: [] };
  }

  // the repository of the services
  const charts = chartsOf(p);
  const touchesCluster = charts.length > 0 || under('bootstrap/');
  const both = (kind: Kind, via: Via, affects: string[]): Classified => ({ scopes: touchesCluster ? ['portal', 'cluster'] : ['portal'], kind, via, affects });
  if (branch.startsWith('console/prices-')) return both('prices', 'prices', []);
  if (branch.startsWith('console/protection-')) return both('backupPlan', 'protection', []);
  if (branch.startsWith('console/datacopy-')) return { scopes: ['portal'], kind: 'copy', via: 'datacopy', affects: [tail(branch, 'console/datacopy-')] };
  // the list of services of a cluster: the host installs its portal from it
  if (branch.startsWith('console/portal-')) {
    const name = tail(branch, 'console/portal-');
    return { scopes: own === name ? ['platform', 'cluster'] : ['platform'], kind: 'cluster', via: 'console', affects: [name.replace('-', '/')] };
  }
  if (branch.startsWith('console/vm-')) return { scopes: ['platform', 'cluster'], kind: 'vm', via: 'vm', affects: [tail(branch, 'console/vm-').replace(/^(new|del)-/, '')] };
  const model = unique(files.flatMap(f => /^catalog\/(business-map|organisations)\/([^/.]+)/.exec(f)?.[2] ?? []).filter(x => x !== 'README'));
  if (branch.startsWith('console/org-')) return { scopes: ['portal'], kind: 'businessModel', via: 'organisation', affects: model };
  if (branch.startsWith('console/bpmn-')) return { scopes: ['portal'], kind: 'businessModel', via: 'bpmn', affects: model };
  if (/^business-(map-import|map-adopt|process)-/.test(branch)) return { scopes: ['portal'], kind: 'businessModel', via: 'businessImport', affects: model };
  // Deploy to dev, of the tab IDE: a promotion to dev that the console merges (deployDev.ts)
  const deployed = appOfBranch(branch);
  if (deployed) return both('promotion', 'promote', [`${deployed}-dev`]);
  if (branch.startsWith('promote-')) return both('promotion', 'promote', [branch.slice('promote-'.length).replace(/-[0-9a-f]{7,12}$/, '')]);
  if (branch.startsWith('deploy-')) return both('application', 'deploy', [branch.slice('deploy-'.length)]);
  if (branch.startsWith('console/')) return both('other', 'console', charts);
  if (charts.length) return { scopes: ['cluster'], kind: 'service', affects: charts };
  if (under('bootstrap/')) return { scopes: ['cluster'], kind: 'bootstrap', affects: [] };
  if (model.length && allListed(p) && files.every(f => f.startsWith('catalog/'))) return { scopes: ['portal'], kind: 'businessModel', affects: model };
  if (under('catalog/')) return { scopes: ['portal'], kind: 'catalogue', affects: [] };
  return { scopes: ['cluster'], kind: 'other', affects: [] };
}

/** A GitHub login as the person of the portal it belongs to, when `people` says so (github login → portal user). */
export const personOf = (login: string | undefined | null, people: Record<string, string>) => (login ? (people[login.toLowerCase()] ?? login) : undefined);

const ROLLUP: Record<string, Change['checks']> = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'running', EXPECTED: 'running' };
export const checksOf = (p: RawPull): Change['checks'] => ROLLUP[p.commits?.nodes?.[0]?.commit.statusCheckRollup?.state ?? ''] ?? 'none';

/**
 * Whether Argo CD has a merged pull request: from the applications that read a path it touches. They all must be at
 * a revision not older than the merge, and either Synced or synchronised with success after the merge (an application
 * that always differs from Git in something else has still applied the change). Undefined when it touches no
 * application (nothing for Argo CD to do; the generated copy of the documents for the assistant does not count), and when the revision of one of them is not among the commits read (it is
 * newer than what was read, or older than all of it: nothing can be said).
 * `dateOf`: the date of a commit of the main branch, undefined when it was not read.
 */
export function appliedOf(p: RawPull, repo: string, apps: ArgoApp[], dateOf: (sha: string) => string | undefined): { state: 'applied' | 'pending' | 'unapplied'; apps: string[]; at?: string } | undefined {
  if (!p.mergedAt) return undefined;
  const files = paths(p).filter(f => !GENERATED.test(f));
  const name = repo.toLowerCase();
  const mine = apps.filter(a => a.path && (a.repo ?? '').toLowerCase().replace(/\.git$/, '').endsWith(name) && files.some(f => f.startsWith(`${a.path!.replace(/\/+$/, '')}/`)));
  if (!mine.length) return undefined;
  const merged = Date.parse(p.mergedAt);
  const revisionAt = (a: ArgoApp) => (a.revision ? dateOf(a.revision) : undefined);
  if (mine.some(a => !revisionAt(a))) return undefined;
  const has = (a: ArgoApp) => Date.parse(revisionAt(a)!) >= merged;
  const names = mine.map(a => a.name).sort();
  const behind = mine.filter(a => !has(a));
  if (behind.length) return { state: 'pending', apps: behind.map(a => a.name).sort() };
  const synced = (a: ArgoApp) => a.sync === 'Synced' || (a.phase === 'Succeeded' && !!a.finishedAt && Date.parse(a.finishedAt) >= merged);
  const differs = mine.filter(a => !synced(a));
  if (differs.length) return { state: 'unapplied', apps: differs.map(a => a.name).sort() };
  const done = mine.map(a => a.finishedAt).filter((x): x is string => !!x && Date.parse(x) >= merged).sort();
  return { state: 'applied', apps: names, at: done[done.length - 1] };
}

/** the dates of a merge and of its commit differ by seconds */
const SLACK_MS = 60_000;

/**
 * Whether the host has a merged pull request of its repository. It has it when its checkout is at the merge commit
 * or a later one; then it is applied unless the host says that applying what the pull request touches failed: the
 * networks (network.toml) or one of its cluster files. Undefined when the host does not say where it is, and for the
 * files of a mailbox that it already has.
 */
export function hostAppliedOf(p: RawPull, host: HostStatus): { state: 'applied' | 'pending' | 'unapplied'; commit: string; reason?: HostReason } | undefined {
  if (!p.mergedAt || !host.commit) return undefined;
  const commit = host.commit;
  const has = p.mergeCommit?.oid === commit || (!!host.at && Date.parse(host.at) >= Date.parse(p.mergedAt) - SLACK_MS);
  if (!has) return { state: 'pending', commit, reason: host.error ? 'error' : 'behind' };
  const files = paths(p);
  if (files.some(f => /(^|\/)network\.toml$/.test(f)) && host.segregation?.state === 'failed') return { state: 'unapplied', commit, reason: 'segregation' };
  const mine = files.flatMap(f => /^configuration\/clusters\/([^/]+\.json)$/.exec(f)?.[1] ?? []);
  const steps = host.clusters.filter(c => c.file && mine.includes(c.file));
  if (steps.some(c => c.state === 'failed' || c.state === 'refused')) return { state: 'unapplied', commit, reason: 'cluster' };
  if (steps.some(c => c.state === 'pending')) return { state: 'pending', commit, reason: 'clusterPending' };
  // the host having the files of a mailbox is not the mailbox working with them: only its own report says that
  if (files.some(f => MAILBOX_FILE.test(f))) return undefined;
  return { state: 'applied', commit };
}

function openState(p: RawPull, checks: Change['checks']): ChangeState {
  if (p.mergeable === 'CONFLICTING') return 'conflict';
  if (checks === 'failed') return 'failing';
  if (checks === 'running') return 'checking';
  return 'waiting';
}

export type Context = { people: Record<string, string>; own?: string; apps?: ArgoApp[]; dateOf?: (sha: string) => string | undefined; host?: HostStatus };

/** A pull request as a change of the register, for each console that shows it; nothing when it is not a change of the platform. */
export function changeOf(repo: string, role: RepoRole, p: RawPull, ctx: Context): { scopes: Scope[]; change: Change } | undefined {
  const c = classify(role, p, ctx.own);
  if (!c) return undefined;
  const portalUser = askedBy(p.body);
  const asker = portalUser ?? personOf(p.author?.login, ctx.people) ?? 'unknown';
  const approver = p.state === 'MERGED' ? personOf(p.mergedBy?.login, ctx.people) : undefined;
  const reviewers = unique((p.reviews?.nodes ?? []).flatMap(r => personOf(r.author?.login, ctx.people) ?? [])).filter(r => r !== asker);
  const checks = checksOf(p);
  const applied = p.state === 'MERGED' && ctx.apps && ctx.dateOf ? appliedOf(p, repo, ctx.apps, ctx.dateOf) : undefined;
  // the repository of the host is applied by the host, the others by Argo CD
  const onHost = p.state === 'MERGED' && role === 'infra' && ctx.host ? hostAppliedOf(p, ctx.host) : undefined;
  let state: ChangeState;
  if (p.state === 'OPEN') state = openState(p, checks);
  else if (p.state === 'CLOSED') state = 'cancelled';
  else state = onHost?.state ?? applied?.state ?? 'merged';
  const merged = p.state === 'MERGED';
  return {
    scopes: c.scopes,
    change: {
      id: `${repo}#${p.number}`,
      repo,
      number: p.number,
      url: p.url,
      title: p.title,
      asked: p.createdAt,
      kind: c.kind,
      type: c.via ? 'standard' : 'normal',
      via: c.via,
      affects: c.affects,
      askedBy: asker,
      askedInPortal: !!portalUser,
      reviewers,
      approvedBy: approver,
      approvedAt: p.mergedAt ?? undefined,
      closedAt: p.state === 'CLOSED' ? (p.closedAt ?? undefined) : undefined,
      draft: p.state === 'OPEN' && !!p.isDraft,
      checks,
      state,
      applied: applied ? { apps: applied.apps, at: applied.at } : undefined,
      host: onHost ? { commit: onHost.commit, reason: onHost.reason } : undefined,
      same: merged && approver === asker && reviewers.length === 0,
      unreviewed: merged && reviewers.length === 0,
      files: p.files?.nodes ?? [],
      changedFiles: p.changedFiles ?? paths(p).length,
      additions: p.additions ?? 0,
      deletions: p.deletions ?? 0,
    },
  };
}

/** The commits of the main branch that belong to no pull request (a merge of branches is not one of them). */
export const directCommits = (commits: RawCommit[]) => commits.filter(c => (c.associatedPullRequests?.totalCount ?? 0) === 0 && !/^Merge (pull request|branch|remote-tracking)/.test(c.messageHeadline));

/** A commit without pull request as a change: the services change a cluster, anything else the platform. */
export function commitChange(repo: string, role: RepoRole, c: RawCommit, people: Record<string, string>): { scopes: Scope[]; change: Change } | undefined {
  if (role === 'specs') return undefined;
  // an action of the console (reboot a machine...) is written straight to the branch, with who asked for it
  const portalUser = askedBy(c.messageHeadline);
  const who = portalUser ?? personOf(c.author?.user?.login, people) ?? c.author?.name ?? 'unknown';
  return {
    scopes: [role === 'services' ? 'cluster' : 'platform'],
    change: {
      id: `${repo}@${c.oid.slice(0, 10)}`,
      repo,
      sha: c.oid,
      url: c.url,
      title: c.messageHeadline,
      asked: c.committedDate,
      kind: role === 'images' ? 'image' : 'other',
      type: portalUser ? 'standard' : 'emergency',
      via: portalUser ? 'console' : undefined,
      affects: [],
      askedBy: who,
      askedInPortal: !!portalUser,
      reviewers: [],
      draft: false,
      checks: 'none',
      state: 'direct',
      same: false,
      unreviewed: true,
      files: [],
      changedFiles: c.changedFilesIfAvailable ?? 0,
      additions: c.additions ?? 0,
      deletions: c.deletions ?? 0,
    },
  };
}

export type RepoRead = { repo: string; role: RepoRole; pulls: RawPull[]; commits: RawCommit[] };

/**
 * The register of a console: the pull requests asked for in the last `days` days (and every one still open) and the
 * commits without pull request of those days, newest first.
 */
export function register(scope: Scope, reads: RepoRead[], ctx: Context, days: number, now: Date): Change[] {
  const since = now.getTime() - days * 86_400_000;
  const out: Change[] = [];
  for (const r of reads) {
    for (const p of r.pulls) {
      if (p.state !== 'OPEN' && Date.parse(p.createdAt) < since && Date.parse(p.mergedAt ?? p.closedAt ?? '') < since) continue;
      const c = changeOf(r.repo, r.role, p, ctx);
      if (c?.scopes.includes(scope)) out.push(c.change);
    }
    for (const k of directCommits(r.commits)) {
      if (Date.parse(k.committedDate) < since) continue;
      const c = commitChange(r.repo, r.role, k, ctx.people);
      if (c?.scopes.includes(scope)) out.push(c.change);
    }
  }
  return out.sort((a, b) => Date.parse(b.asked) - Date.parse(a.asked));
}
