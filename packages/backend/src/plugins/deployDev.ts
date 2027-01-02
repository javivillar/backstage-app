import { PORTAL_ADMIN_GROUPS } from '@internal/backstage-plugin-portal-access-common';
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import express, { Router } from 'express';
import { ArgoClient, mayAct, ownsEntity } from './clusterActions';
import { GitHubFiles, platformRefusal, ReadOnlyError } from './clusterVms';
import { askedBy, cancelHandler, PullReader, pullsHandler } from './consolePulls';
import { appOfBranch, appPath, type Blocker, branchPrefix, changesDatabase, mergeVerdict, type NamedCheck, readApp, setDevTag, slugOf, versionBlockers, type Why } from './deployDevModel';
import { ChangeError, NAME } from './manageModel';

/**
 * Deploy to dev: the button of the tab IDE of an application. It takes the last merged version of its repository to
 * its stage dev, by a pull request that changes only `stages.dev.tag` of its file of the app-of-apps, and the console
 * merges that pull request by itself when its checks pass (deployDevModel.ts says exactly when).
 *
 *   GET  /api/deploy-dev/:app                     DeployState: what dev has, what main has, and what blocks it
 *   POST /api/deploy-dev/:app  { sha }            → { pull: { number, url } }; 409 when that version may not go
 *   GET  /api/deploy-dev/pulls?app=               its deployments and where each one stands (consolePulls.ts)
 *   POST /api/deploy-dev/pulls/:number/cancel?app=
 *
 * Who may ask: the team that owns the business application (not the one of its instances) or the groups of console.actions.groups. The merge is the task
 * deploy-dev-merge, every minute; console.deployDev.merge: false leaves it to a person, and a portal that cannot write
 * in the platform repository (console.platformRepoReadOnly) neither asks nor merges.
 */
export type Version = { sha: string; title: string };
export type DeployState =
  | { stage: false }
  | {
      stage: true;
      environments: string[];
      dev: Version;
      main: Version & { pull?: { number: number; url: string } };
      same: boolean;
      blockers: Blocker[];
      database: boolean;
      commits: Version[];
      /** this cluster runs the version of dev; not there when Argo CD does not say */
      live?: boolean;
      /** its deployment under way, and why it was not merged the last time it was looked at */
      open?: { number: number; why?: Why; detail?: string };
    };
export type Swept = { number: number; app: string; tag?: string; by?: string; result: 'merged' | 'wait' | 'stop'; why?: Why; detail?: string };

const COMMIT = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_COMMITS = 50;
const line = (message: string) => message.split('\n')[0];

type Options = { repo: string; branch: string; token?: string; fetchFn?: typeof fetch; refusal?: string; argo?: Pick<ArgoClient, 'app'> };
type Compared = { status?: string; files?: Array<{ filename: string }>; commits?: Array<{ sha: string; parents?: unknown[]; commit: { message: string } }>; merge_base_commit?: { sha: string } };

export class DeployDev {
  private readonly services: GitHubFiles;
  private readonly fetchFn: typeof fetch;
  /** one deployment of an application at a time: two presses are one pull request */
  private readonly queue = new Map<string, Promise<unknown>>();
  /** what the last sweep said of each open pull request */
  private held = new Map<number, Pick<Swept, 'why' | 'detail'>>();

  constructor(private readonly o: Options) {
    this.fetchFn = o.fetchFn ?? fetch;
    this.services = new GitHubFiles(o.repo, o.branch, o.token, this.fetchFn, o.refusal);
  }

  private async get<T>(repo: string, path: string): Promise<T> {
    const res = await this.fetchFn(`https://api.github.com/repos/${repo}${path}`, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(this.o.token ? { Authorization: `Bearer ${this.o.token}` } : {}) },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${repo}${path.split('?')[0]}.`);
    return (await res.json()) as T;
  }

  /** The text of a file of the services at a commit; undefined when it is not there. */
  private async textAt(path: string, ref?: string): Promise<string | undefined> {
    return (await this.services.read(path, ref))?.raw.toString('utf8');
  }

  /** The pull request that left this very commit in the branch, if it was merged. */
  private async pullOf(repo: string, branch: string, sha: string) {
    const p = await new GitHubFiles(repo, branch, this.o.token, this.fetchFn).pullOfCommit(sha);
    return p?.commit === sha && p.base === branch ? p : undefined;
  }

  private async titleOf(repo: string, branch: string, sha: string): Promise<string> {
    const pull = await this.pullOf(repo, branch, sha);
    return pull?.title ?? line((await this.get<{ commit: { message: string } }>(repo, `/commits/${sha}`)).commit.message);
  }

  /** The checks of a commit. More than GitHub gives at once: one that is not seen counts as running, never as passed. */
  private async checksOf(repo: string, sha: string): Promise<NamedCheck[]> {
    const { total_count: total = 0, check_runs: runs = [] } = await this.get<{ total_count?: number; check_runs?: NamedCheck[] }>(repo, `/commits/${sha}/check-runs?per_page=100`);
    return total > runs.length ? [...runs, { name: 'not seen', status: 'queued', conclusion: null }] : runs;
  }

  /** What a version brings over the one in dev, and why it may not go. */
  private async version(repo: string, branch: string, from: string, sha: string) {
    const [pull, checks, compared] = await Promise.all([
      this.pullOf(repo, branch, sha),
      this.checksOf(repo, sha),
      this.get<Compared>(repo, `/compare/${from}...${sha}`),
    ]);
    const files = (compared.files ?? []).map(f => f.filename);
    return { pull, files, commits: compared.commits ?? [], blockers: versionBlockers({ pull, checks, files, status: compared.status }) };
  }

  private async repository(repo: string | undefined): Promise<{ repo: string; branch: string }> {
    if (!repo || !REPO.test(repo)) throw new ChangeError(422, 'The application has no repository (owner/name) in its file.');
    return { repo, branch: (await this.get<{ default_branch?: string }>(repo, '')).default_branch ?? 'main' };
  }

  private async live(app: string, tag: string): Promise<boolean | undefined> {
    try {
      const a = await this.o.argo?.app(`${app}-dev-oneke`);
      return a && a.health === 'Healthy' && a.sync === 'Synced' && (a.images ?? []).some(i => i.endsWith(`:${tag}`));
    } catch {
      return undefined; // not deployed in this cluster, or Argo CD does not answer
    }
  }

  async state(app: string): Promise<DeployState> {
    // before the file: a merge in between is seen in the file, and never lost
    const open = (await this.openPulls()).find(p => p.app === app);
    const text = await this.textAt(appPath(app));
    if (text === undefined) throw new ChangeError(404, `There is no application ${app} in the platform.`);
    const file = readApp(text);
    if (!file.devTag) return { stage: false };
    const from = file.devTag;
    const { repo, branch } = await this.repository(file.repository);
    const { sha } = await this.get<{ sha: string }>(repo, `/commits/${encodeURIComponent(branch)}`);
    const same = sha === from;
    const [title, devTitle, v, live] = await Promise.all([
      this.titleOf(repo, branch, sha),
      this.titleOf(repo, branch, from),
      same ? undefined : this.version(repo, branch, from, sha),
      this.live(app, from),
    ]);
    return {
      stage: true,
      environments: file.environments,
      dev: { sha: from, title: devTitle },
      main: { sha, title, ...(v?.pull ? { pull: { number: v.pull.number, url: v.pull.url } } : {}) },
      same,
      blockers: v?.blockers ?? [],
      database: changesDatabase(v?.files ?? []),
      // newest first, without the merges: they say nothing that their commits do not
      commits: (v?.commits ?? []).filter(c => (c.parents?.length ?? 0) < 2).reverse().slice(0, MAX_COMMITS).map(c => ({ sha: c.sha, title: line(c.commit.message) })),
      ...(live === undefined ? {} : { live }),
      ...(open ? { open: { number: open.number, ...this.held.get(open.number) } } : {}),
    };
  }

  private async openPulls() {
    const out: Array<{ number: number; app: string; branch: string; sha: string; body?: string | null }> = [];
    for (let page = 1; ; page++) {
      const some = await this.get<Array<{ number: number; body?: string | null; head: { ref: string; sha: string; repo?: { full_name: string } | null } }>>(this.o.repo, `/pulls?state=open&base=${encodeURIComponent(this.o.branch)}&per_page=100&page=${page}`);
      for (const p of some) {
        const app = appOfBranch(p.head.ref);
        // the name of a branch says nothing in a fork: anybody who reads the repository can make one
        const ours = p.head.repo?.full_name.toLowerCase() === this.o.repo.toLowerCase();
        if (app && ours) out.push({ number: p.number, app, branch: p.head.ref, sha: p.head.sha, body: p.body });
      }
      if (some.length < 100) return out;
    }
  }

  /** Opens the pull request that takes this version to dev; one after another for the same application. */
  deploy(app: string, sha: string, by: string): Promise<{ number: number; url: string }> {
    const before = this.queue.get(app) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(() => this.open(app, sha, by));
    this.queue.set(app, mine);
    return mine;
  }

  private async open(app: string, sha: string, by: string) {
    this.services.assertWritable();
    const state = await this.state(app);
    if (!state.stage) throw new ChangeError(404, `${app} has no stage dev.`);
    if (state.same) throw new ChangeError(409, 'Development already has the last version.');
    if (state.main.sha !== sha) throw new ChangeError(409, 'That is no longer the last version: look at it again.');
    if (state.blockers.length) throw new ChangeError(409, `This version may not be deployed: ${state.blockers.join(', ')}.`);
    if (state.open) throw new ChangeError(409, `#${state.open.number} is already deploying ${app} to dev.`);
    const path = appPath(app);
    const text = await this.textAt(path);
    if (text === undefined || readApp(text).devTag !== state.dev.sha) throw new ChangeError(409, 'Somebody changed the version in dev: look at it again.');
    const body = [
      // first: who asked is read from here (askedBy), and the titles below are not ours
      `Asked from the console by \`${by}\`.`,
      '',
      `Takes ${app} in dev from \`${state.dev.sha}\` to \`${sha}\`. Only \`stages.dev.tag\` changes.`,
      '',
      // a name after @ in a title would call that person in GitHub
      ...state.commits.map(c => `- \`${c.sha.slice(0, 7)}\` ${c.title.replace(/@/g, '@\u200b')}`),
      ...(state.database ? ['', 'It changes the database: going back to the earlier version does not undo it.'] : []),
    ].join('\n');
    return this.services.pullRequest(slugOf(app), `Deploy to dev: ${app} ${sha.slice(0, 7)}`, body, [{ path, text: setDevTag(text, sha) }]);
  }

  private async sweepOne(p: { number: number; app: string; branch: string; sha: string }): Promise<Omit<Swept, 'number' | 'app' | 'by'>> {
    const path = appPath(p.app);
    // everything at the commit that the merge names: a later push to the branch is not what was checked
    const compared = await this.get<Compared>(this.o.repo, `/compare/${encodeURIComponent(this.o.branch)}...${p.sha}`);
    const [base, head, one, checks] = await Promise.all([
      this.textAt(path, compared.merge_base_commit?.sha),
      this.textAt(path, p.sha),
      this.get<{ mergeable_state?: string }>(this.o.repo, `/pulls/${p.number}`),
      this.checksOf(this.o.repo, p.sha),
    ]);
    const change = { files: (compared.files ?? []).map(f => f.filename), path, base: base ?? '', head: head ?? '', mergeable: one.mergeable_state, checks };
    // first the change alone: the version of something that is not a deployment is not even read
    const alone = mergeVerdict({ ...change, version: [] });
    if (alone.do !== 'merge') return { result: alone.do, why: alone.why, ...(alone.detail ? { detail: alone.detail } : {}) };
    const before = readApp(change.base);
    const tag = readApp(change.head).devTag!;
    if (!COMMIT.test(tag)) return { tag, result: 'stop', why: 'otherChange' };
    const { repo, branch } = await this.repository(before.repository);
    const verdict = mergeVerdict({ ...change, version: (await this.version(repo, branch, before.devTag!, tag)).blockers });
    if (verdict.do !== 'merge') return { tag, result: verdict.do, why: verdict.why, ...(verdict.detail ? { detail: verdict.detail } : {}) };
    const { refused } = await this.services.merge(p, p.sha);
    return refused ? { tag, result: 'wait', why: 'notTaken', detail: refused } : { tag, result: 'merged' };
  }

  /** Merges the open deployments that may be merged, and says what happened to each one. */
  async sweep(): Promise<Swept[]> {
    const out: Swept[] = [];
    // one after another: each merge moves the branch that the next one is compared with
    for (const p of await this.openPulls()) {
      const by = askedBy(p.body);
      const what = { number: p.number, app: p.app, ...(by ? { by } : {}) };
      try {
        out.push({ ...what, ...(await this.sweepOne(p)) });
      } catch (e) {
        out.push({ ...what, result: 'wait', why: 'unread', detail: (e as Error).message });
      }
    }
    this.held = new Map(out.filter(d => d.why).map(d => [d.number, { why: d.why, ...(d.detail ? { detail: d.detail } : {}) }]));
    return out;
  }
}

export const deployDevPlugin = createBackendPlugin({
  pluginId: 'deploy-dev',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        scheduler: coreServices.scheduler,
        catalog: catalogServiceRef,
      },
      async init({ httpRouter, httpAuth, userInfo, config, logger, scheduler, catalog }) {
        const groups = config.getOptionalStringArray('console.actions.groups') ?? PORTAL_ADMIN_GROUPS;
        const token = config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token');
        const repo = config.getOptionalString('console.manage.repo') ?? 'javivillar/refresquito-services';
        const branch = config.getOptionalString('console.manage.branch') ?? 'main';
        const refusal = platformRefusal(config);
        const merges = !refusal && (config.getOptionalBoolean('console.deployDev.merge') ?? true);
        const argoCfg = config.getOptionalConfigArray('argocd.appLocatorMethods')?.[0]?.getOptionalConfigArray('instances')?.[0];
        const argo = argoCfg
          ? new ArgoClient({ url: argoCfg.getString('url').replace(/\/+$/, ''), token: argoCfg.getOptionalString('token') || undefined, username: argoCfg.getOptionalString('username'), password: argoCfg.getOptionalString('password') })
          : undefined;
        const deployments = new DeployDev({ repo, branch, token, refusal, argo });
        const reader = new PullReader(repo, branch, token, undefined, undefined, refusal);

        const who = async (req: express.Request) => {
          const credentials = await httpAuth.credentials(req, { allow: ['user'] });
          const info = await userInfo.getUserInfo(credentials);
          return { credentials, user: info.userEntityRef, refs: info.ownershipEntityRefs, admin: mayAct(info.ownershipEntityRefs, groups) };
        };
        type Who = Awaited<ReturnType<typeof who>>;
        /** Whether this person may deploy it: an administrator, or the team that owns the business application; without one, the team of its instance of pro, else of any. */
        const may = async (w: Who, app: string) => {
          if (w.admin) return true;
          const { items } = await catalog.getEntities({
            filter: [
              { kind: 'component', 'metadata.namespace': 'default', 'metadata.name': app, 'spec.type': 'business-application' },
              { kind: 'component', 'metadata.annotations.refresquito.io/application': app },
            ],
            fields: ['metadata.annotations', 'spec.owner', 'spec.type'],
          }, { credentials: w.credentials });
          const stage = (e: (typeof items)[number]) => e.metadata.annotations?.['refresquito.io/stage'] ?? 'pro';
          const owner = (items.find(e => e.spec?.type === 'business-application') ?? items.find(e => stage(e) === 'pro') ?? items[0])?.spec as { owner?: string } | undefined;
          return ownsEntity(w.refs, owner?.owner);
        };

        const fail = (res: express.Response, e: unknown) => {
          let status = 502;
          if (e instanceof ChangeError || e instanceof ReadOnlyError) status = e.status;
          else if ((e as { name?: string }).name === 'AuthenticationError') status = 401;
          if (status === 502) logger.warn(`deploy-dev: ${(e as Error).message}`);
          res.status(status).json({ error: (e as Error).message });
        };
        const nameOf = (req: express.Request) => {
          if (!NAME.test(req.params.app)) throw new ChangeError(400, 'That is not the name of an application.');
          return req.params.app;
        };

        const router = Router();
        const prefixes = (req: express.Request) => (typeof req.query.app === 'string' && NAME.test(req.query.app) ? [branchPrefix(req.query.app)] : undefined);
        router.get('/pulls', pullsHandler(reader, prefixes, who, m => logger.warn(`deploy-dev: ${m}`)));
        router.post('/pulls/:number/cancel', cancelHandler(reader, prefixes, async req => {
          const w = await who(req);
          return { user: w.user, may: typeof req.query.app === 'string' && (await may(w, req.query.app)) };
        }, m => logger.info(`deploy-dev: ${m}`)));
        router.use(express.json());
        router.get('/:app', async (req, res) => {
          try {
            const w = await who(req);
            const app = nameOf(req);
            const state = await deployments.state(app);
            res.json(state.stage ? { ...state, canWrite: await may(w, app), readOnly: !!refusal, merges } : state);
          } catch (e) {
            fail(res, e);
          }
        });
        router.post('/:app', async (req, res) => {
          try {
            const w = await who(req);
            const app = nameOf(req);
            const sha = (req.body as { sha?: unknown } | undefined)?.sha;
            if (typeof sha !== 'string' || !COMMIT.test(sha)) throw new ChangeError(400, 'sha is the commit to deploy.');
            if (!(await may(w, app))) throw new ChangeError(403, `Only the team of ${app} or ${groups.join(', ')} can deploy it.`);
            const pull = await deployments.deploy(app, sha, w.user);
            reader.forget();
            logger.info(`deploy-dev: ${app} ${sha} asked by ${w.user}: pull request #${pull.number}`);
            res.json({ pull });
          } catch (e) {
            fail(res, e);
          }
        });
        httpRouter.use(router);

        if (!merges) return;
        // what was said of each one: a change that waits for an hour is one line, not sixty
        let said = new Map<number, string>();
        await scheduler.scheduleTask({
          id: 'deploy-dev-merge',
          frequency: { minutes: 1 },
          timeout: { minutes: 1 },
          initialDelay: { seconds: 30 },
          fn: async () => {
            const now = new Map<number, string>();
            for (const d of await deployments.sweep()) {
              const what = `${d.result}${d.why ? `: ${d.why}` : ''}${d.detail ? ` (${d.detail})` : ''}`;
              now.set(d.number, what);
              if (d.result === 'merged') reader.forget();
              if (said.get(d.number) !== what) logger.info(`deploy-dev: #${d.number} ${d.app}${d.tag ? ` ${d.tag}` : ''} asked by ${d.by ?? '?'}: ${what}`);
            }
            said = now;
          },
        });
      },
    });
  },
});
export default deployDevPlugin;
