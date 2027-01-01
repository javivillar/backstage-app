/**
 * Platform as a Service, for the console (Portal › Platform as a Service): the managed namespaces, asking
 * for one and changing it. See managedNamespacesModel.ts (the file) and managedNamespacesView.ts (what is shown).
 *
 *   GET  /api/managed-namespaces                {available, reason?, cluster, domain, hosts, harbor, admin, teams, systems, apps[], warnings[], repo}
 *   POST /api/managed-namespaces                the form -> {pull, name}: a pull request with apps/<name>.yaml
 *   GET  /api/managed-namespaces/app/:name        {form, may, url, version}: the file in the main branch
 *   PUT  /api/managed-namespaces/app/:name        the form and its version -> {pull, changes[]}; 409 when the file is another now
 *   GET  /api/managed-namespaces/app/:name/state  {name, title, steps[], stages[], pull?}
 *   GET  /api/managed-namespaces/app/:name/images {available, reason?, url?, repositories[]}: its project of Harbor (managedNamespacesImages.ts)
 *   GET  /api/managed-namespaces/repository?url=&path=&format=&stages= {checked, stages, others} or {checked: false, why}: a warning for the form (managedNamespacesRepository.ts)
 *   GET  /api/managed-namespaces/images?entity= {available, images[]}: what a stage runs (users, and the scorecard)
 *   GET  /api/managed-namespaces/pulls          {pulls}, and POST /pulls/:number/cancel (consolePulls.ts)
 *
 * Nothing is written in the cluster: every change is a pull request on the services repository, and merging it is the
 * approval of the platform team. Who may ask: a member of the team that owns the application, or an administrator of
 * the portal. For a change the team is the one of the file in the main branch, not the one the form sends; and the new one
 * too, when it changes.
 *
 * Reads with the service account of Backstage: namespaces, quotas, network policies and workloads, only in the
 * namespaces that the catalogue says are managed and that have the label of one.
 *
 * app-config: paas.repositoryHosts (where the repositories of the teams may be; empty: nothing can be asked for),
 * paas.harborHost (shown to the teams; the images of their projects are read there with sbom.harborDockerConfig), console.cluster (zone and program: the cluster of the file),
 * console.manage.repo / branch (the services repository).
 */
import type { Entity } from '@backstage/catalog-model';
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { AppsV1Api, BatchV1Api, CoreV1Api, KubeConfig, NetworkingV1Api } from '@kubernetes/client-node';
import express from 'express';
import Router from 'express-promise-router';
import { mayAct, ownsEntity } from './clusterActions';
import { GitHubFiles, platformRefusal, ReadOnlyError } from './clusterVms';
import { cancelHandler, PullReader, pullsHandler } from './consolePulls';
import { appPath, BRANCHES, branchOf, branchPrefix, changeFile, changeText, clustersOf, fileOf, FOLDER, formOf, FormError, NAME, NotManaged, readForm, REPOSITORY, requestText, RESERVED, SIZES, STAGES } from './managedNamespacesModel';
import { ProjectReader } from './managedNamespacesImages';
import { checkRepository } from './managedNamespacesRepository';
import { type App, appsOf, closedOf, DELIVERY, imagesOf, isManaged, MANAGED, quotaOf, readyOf, type StageState, stepsOf } from './managedNamespacesView';

const items = (r: unknown): any[] => (r as { items?: any[] })?.items ?? [];
const codeOf = (e: unknown) => (e as { code?: number }).code;
/** An answer with its HTTP status. */
class Refused extends Error {
  constructor(message: string, readonly status: number, readonly fields?: Record<string, string>) {
    super(message);
  }
}

export default createBackendPlugin({
  pluginId: 'managed-namespaces',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        auth: coreServices.auth,
        catalog: catalogServiceRef,
      },
      async init({ httpRouter, httpAuth, userInfo, config, logger, auth, catalog }) {
        let kc: KubeConfig | undefined;
        if (process.env.KUBERNETES_SERVICE_HOST) {
          kc = new KubeConfig();
          kc.loadFromCluster();
        }
        const zone = config.getOptionalString('console.cluster.zone');
        const program = config.getOptionalString('console.cluster.program');
        const cluster = zone && program ? `${zone}-${program}` : undefined;
        const hosts = config.getOptionalStringArray('paas.repositoryHosts') ?? [];
        const harbor = config.getOptionalString('paas.harborHost') ?? '';
        const projects = new ProjectReader(harbor, config.getOptionalString('sbom.harborDockerConfig'));
        // backstage.<domain of the cluster>: the addresses of the applications are <name>.<domain>
        const domain = new URL(config.getString('app.baseUrl')).hostname.split('.').slice(1).join('.');
        const groups = [...new Set(['backstage-admin', ...(config.getOptionalStringArray('console.actions.groups') ?? [])])];
        const repoName = config.getOptionalString('console.manage.repo') ?? 'javivillar/refresquito-services';
        const branch = config.getOptionalString('console.manage.branch') ?? 'main';
        const token = config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token');
        const refusal = platformRefusal(config);
        const repo = new GitHubFiles(repoName, branch, token, undefined, refusal);
        const pulls = new PullReader(repoName, branch, token, undefined, undefined, refusal);
        const urlOf = (name: string) => `https://github.com/${repoName}/blob/${branch}/${appPath(name)}`;

        const asks = async (req: express.Request) => {
          const credentials = await httpAuth.credentials(req, { allow: ['user'] });
          const info = await userInfo.getUserInfo(credentials);
          return { credentials, user: info.userEntityRef, refs: info.ownershipEntityRefs, may: mayAct(info.ownershipEntityRefs, groups) };
        };
        type Asks = Awaited<ReturnType<typeof asks>>;
        const mayFor = (w: Asks, owner: string) => w.may || ownsEntity(w.refs, owner);
        const only = (owner: string) => `Only the team ${owner} and ${groups.join(', ')} may ask for this.`;

        /** the components of the catalogue that who asks may see; without credentials, all: to know that a name is taken */
        const known = async (who?: Asks['credentials']) => {
          const credentials = who ?? (await auth.getOwnServiceCredentials());
          return (await catalog.getEntities({ filter: { kind: 'Component' }, fields: ['kind', 'metadata', 'spec'] }, { credentials })).items;
        };

        /** The state of a stage in the cluster. What cannot be read stays undefined and goes to the warnings. */
        const readStage = async (s: StageState, warnings: Set<string>): Promise<StageState> => {
          if (!kc) return s;
          const ns = { namespace: s.namespace };
          const core = kc.makeApiClient(CoreV1Api);
          const apps = kc.makeApiClient(AppsV1Api);
          const batch = kc.makeApiClient(BatchV1Api);
          const net = kc.makeApiClient(NetworkingV1Api);
          const soft = async <T>(what: string, f: () => Promise<T>): Promise<T | undefined> => {
            try {
              return await f();
            } catch (e) {
              warnings.add(`${what} (${codeOf(e) ?? (e as Error).message})`);
              return undefined;
            }
          };
          const exists = await soft('namespaces', async () => {
            try {
              // an entry of the catalogue can say any namespace: only the ones the platform made for this are shown
              const labels = (await core.readNamespace({ name: s.namespace })).metadata?.labels;
              if (labels?.[DELIVERY] !== MANAGED) throw new Error(`${s.namespace} is not a managed namespace`);
              return true;
            } catch (e) {
              if (codeOf(e) === 404) return false;
              throw e;
            }
          });
          if (!exists) return { ...s, exists };
          const [quotas, policies, long, jobs] = await Promise.all([
            soft('quotas', async () => items(await core.listNamespacedResourceQuota(ns))),
            soft('network policies', async () => items(await net.listNamespacedNetworkPolicy(ns))),
            soft('workloads', async () => (await Promise.all([apps.listNamespacedDeployment(ns), apps.listNamespacedStatefulSet(ns)])).flatMap(items)),
            soft('jobs', async () => (await Promise.all([batch.listNamespacedCronJob(ns), batch.listNamespacedJob(ns)])).flatMap(items)),
          ]);
          return {
            ...s,
            exists,
            quota: quotas && quotaOf(quotas),
            closed: policies && closedOf(policies),
            workloads: long && readyOf(long),
            images: long && jobs && imagesOf([...long, ...jobs]),
          };
        };
        const kept = new Map<string, { at: number; state: StageState }>();
        const stateOf = async (s: StageState, warnings: Set<string>) => {
          const hit = kept.get(s.namespace);
          if (hit && Date.now() - hit.at < 15_000) return { ...hit.state, ...s };
          const before = warnings.size;
          const state = await readStage(s, warnings);
          // an answer with something missing is not kept: the next page asks again
          if (warnings.size === before) kept.set(s.namespace, { at: Date.now(), state });
          return state;
        };
        const live = async (apps: App[]) => {
          const warnings = new Set<string>();
          const read = await Promise.all(apps.map(async a => ({ ...a, stages: await Promise.all(a.stages.map(s => stateOf(s, warnings))) })));
          if (!kc) warnings.add('the cluster: this portal does not run in one');
          return { apps: read, warnings: [...warnings] };
        };

        const failed = (res: express.Response, e: unknown) => {
          if (e instanceof FormError) res.status(400).json({ error: e.message, fields: e.fields });
          else if (e instanceof Refused) res.status(e.status).json({ error: e.message, fields: e.fields });
          else if (e instanceof NotManaged) res.status(404).json({ error: 'That application is not in a managed namespace.' });
          else if (e instanceof ReadOnlyError) res.status(e.status).json({ error: e.message });
          else if ((e as Error)?.name === 'AuthenticationError' || (e as Error)?.name === 'NotAllowedError') res.status(401).json({ error: 'Sign in to see the managed namespaces' });
          else {
            logger.warn(`managed-namespaces: ${(e as Error).message}`);
            res.status(502).json({ error: (e as Error).message });
          }
        };
        const nameOf = (req: express.Request) => {
          if (!NAME.test(req.params.name)) throw new Refused('That is not the name of an application.', 400);
          return req.params.name;
        };
        /** the file of the main branch, or undefined when there is none */
        const current = async (name: string) => ((await repo.sha(appPath(name))) ? repo.get(appPath(name)) : undefined);
        const teamExists = async (owner: string) => {
          const group = await catalog.getEntityByRef(`group:default/${owner}`, { credentials: await auth.getOwnServiceCredentials() });
          if (!group) throw new FormError({ owner: `${owner} is not a team of the catalogue.` });
        };
        /** a business service that does not exist is made by this file, and one that exists is not made twice */
        const settleSystem = async <F extends { system: string; newSystem: boolean }>(form: F, before?: { system: string; newSystem: boolean }): Promise<F> => {
          if (before && before.system === form.system) return { ...form, newSystem: before.newSystem };
          const system = await catalog.getEntityByRef(`system:default/${form.system}`, { credentials: await auth.getOwnServiceCredentials() });
          if (!system && !form.newSystem) throw new FormError({ system: `${form.system} is not a business service of the catalogue. Say that it is a new one, or choose another.` });
          return { ...form, newSystem: !system };
        };
        const busy = new Set<string>();
        const alone = async <T>(name: string, f: () => Promise<T>): Promise<T> => {
          if (busy.has(name)) throw new Refused(`Another request for ${name} is being sent now.`, 409);
          busy.add(name);
          try {
            return await f();
          } finally {
            busy.delete(name);
          }
        };
        const openFor = (name: string) => pulls.openWith(branchPrefix(name));
        const free = async (name: string) => {
          const taken = (why: string) => new Refused(why, 409, { name: why });
          if (RESERVED.has(name)) throw taken(`${name} is a name of the platform.`);
          if (await current(name)) throw taken(`${name} already exists: there is a file for it in the main branch.`);
          const open = await openFor(name);
          if (open) throw taken(`${name} is already asked for in #${open.number}.`);
          const used = (await known()).find((e: Entity) => {
            const url = e.metadata.annotations?.['refresquito.io/url'] ?? '';
            return e.metadata.name === name || new RegExp(`^${name}(-dev|-pre)?-oneke$`).test(e.metadata.name) || new RegExp(`^https?://${name}\\.`).test(url);
          });
          if (used) throw taken(`${name} is the name or the address of ${used.metadata.name}, in the catalogue.`);
        };

        const router = Router();
        const body = express.json({ limit: '16kb' });

        router.get('/', async (req, res) => {
          try {
            const w = await asks(req);
            const { apps, warnings } = await live(appsOf(await known(w.credentials)));
            const lite = { fields: ['kind', 'metadata.name', 'metadata.title', 'metadata.namespace'] };
            const read = async (kind: string) => (await catalog.getEntities({ filter: { kind }, ...lite }, { credentials: w.credentials })).items.filter(e => (e.metadata.namespace ?? 'default') === 'default').map(e => ({ name: e.metadata.name, title: e.metadata.title }));
            const [teams, systems] = await Promise.all([read('Group'), read('System')]);
            res.json({
              available: Boolean(cluster),
              reason: cluster ? undefined : 'This portal does not say which cluster it belongs to (console.cluster).',
              cluster, domain, hosts, harbor, sizes: SIZES, admin: w.may,
              teams: w.may ? teams : teams.filter(t => ownsEntity(w.refs, t.name)),
              systems, apps, warnings, repo: repoName,
            });
          } catch (e) {
            failed(res, e);
          }
        });

        router.post('/', body, async (req, res) => {
          try {
            const w = await asks(req);
            if (!cluster) throw new Refused('This portal does not say which cluster it belongs to (console.cluster).', 503);
            const asked = readForm(req.body, { hosts });
            if (!mayFor(w, asked.owner)) throw new Refused(only(asked.owner), 403);
            const pull = await alone(asked.name, async () => {
              await teamExists(asked.owner);
              const form = await settleSystem(asked);
              await free(form.name);
              const { title, body: text } = requestText(form, cluster, w.user);
              return repo.pullRequestInOneCommit(branchOf(form.name, Date.now().toString(36)), title, text, [{ path: appPath(form.name), text: fileOf(form, cluster) }]);
            });
            pulls.forget();
            logger.info(`managed-namespaces: ${asked.name} asked for by ${w.user}: pull request #${pull.number}`);
            res.json({ pull, name: asked.name });
          } catch (e) {
            failed(res, e);
          }
        });

        router.get('/repository', async (req, res) => {
          try {
            const w = await asks(req);
            const [url, path, format, stages] = ['url', 'path', 'format', 'stages'].map(k => (typeof req.query[k] === 'string' ? (req.query[k] as string).trim() : ''));
            const host = REPOSITORY.exec(url)?.[1]?.toLowerCase();
            // only where the repositories of the teams may be: this portal is not a way to look at any address
            if (!host || url.includes('..') || !hosts.some(h => h.toLowerCase() === host) || !FOLDER.test(path) || path.includes('..')) throw new Refused('That is not a repository and a folder of a team.', 400);
            const team = (await catalog.getEntities({ filter: { kind: 'Group' }, fields: ['kind', 'metadata'] }, { credentials: w.credentials })).items.some(g => ownsEntity(w.refs, g.metadata.name));
            if (!w.may && !team) throw new Refused('Only who can ask for a managed namespace may see this.', 403);
            res.json(await checkRepository({ repository: url, path, format, stages: STAGES.filter(s => stages.split(',').includes(s)) }, token));
          } catch (e) {
            failed(res, e);
          }
        });

        router.get('/images', async (req, res) => {
          try {
            const credentials = await httpAuth.credentials(req, { allow: ['user', 'service'] });
            const entity = await catalog.getEntityByRef(String(req.query.entity ?? ''), { credentials }).catch(() => undefined);
            if (!entity || !isManaged(entity)) throw new Refused('That is not a managed namespace of the catalogue.', 404);
            const stage = appsOf([entity])[0]?.stages[0];
            const warnings = new Set<string>();
            const state = stage && (await stateOf(stage, warnings));
            if (state?.exists === false) res.json({ available: true, images: [] });
            else if (state?.images) res.json({ available: true, images: state.images });
            else res.json({ available: false, images: [], reason: [...warnings].join(', ') || 'this portal does not run in a cluster' });
          } catch (e) {
            failed(res, e);
          }
        });

        router.get('/pulls', pullsHandler(pulls, () => [BRANCHES], asks, m => logger.warn(`managed-namespaces: ${m}`)));
        router.post('/pulls/:number/cancel', cancelHandler(pulls, () => [BRANCHES], asks, m => logger.info(`managed-namespaces: ${m}`)));

        router.get('/app/:name', async (req, res) => {
          try {
            const w = await asks(req);
            const name = nameOf(req);
            const file = await current(name);
            if (!file) throw new Refused(`There is no managed namespace ${name}.`, 404);
            const form = formOf(file.text);
            res.json({ form, may: mayFor(w, form.owner), url: urlOf(name), version: file.sha });
          } catch (e) {
            failed(res, e);
          }
        });

        router.put('/app/:name', body, async (req, res) => {
          try {
            const w = await asks(req);
            const name = nameOf(req);
            const done = await alone(name, async () => {
              const read = await current(name);
              if (!read) throw new Refused(`There is no managed namespace ${name}.`, 404);
              const file = read.text;
              const before = formOf(file);
              // the owner of the file decides, whatever owner the form sends
              if (!mayFor(w, before.owner)) throw new Refused(only(before.owner), 403);
              if (!clustersOf(file).includes(cluster ?? '')) throw new Refused(`${name} is not in this cluster: change it from the portal of ${clustersOf(file).join(', ')}.`, 409);
              const asked = readForm({ ...(req.body as object), name }, { hosts });
              // the form sends every field: over a newer file it would undo what somebody else changed
              if ((req.body as { version?: unknown })?.version !== read.sha) throw new Refused(`${name} has changed since this form was opened: open it again.`, 409);
              const open = await openFor(name);
              if (open) throw new Refused(`${name} already has a change waiting, #${open.number}: it has to end first.`, 409);
              if (asked.owner !== before.owner) {
                if (!mayFor(w, asked.owner)) throw new Refused(only(asked.owner), 403, { owner: only(asked.owner) });
                await teamExists(asked.owner);
              }
              const form = await settleSystem(asked, before);
              const { text, changes } = changeFile(file, form);
              const { title, body: words } = changeText(form, changes, w.user);
              return { changes, pull: await repo.pullRequestInOneCommit(branchOf(name, Date.now().toString(36)), title, words, [{ path: appPath(name), text }]) };
            });
            pulls.forget();
            logger.info(`managed-namespaces: change of ${name} asked for by ${w.user}: pull request #${done.pull.number}`);
            res.json(done);
          } catch (e) {
            failed(res, e);
          }
        });

        router.get('/app/:name/state', async (req, res) => {
          try {
            const w = await asks(req);
            const name = nameOf(req);
            const { apps, warnings } = await live(appsOf(await known(w.credentials)).filter(a => a.name === name));
            let mine: Awaited<ReturnType<typeof pulls.list>> = [];
            try {
              mine = await pulls.list([branchPrefix(name)]);
            } catch (e) {
              warnings.push(`the pull requests (${(e as Error).message})`);
            }
            const app = apps[0];
            // once it is in the catalogue, a pull request in the list is a change, not the request
            const pull = app ? undefined : mine[0];
            if (!app && !pull) throw new Refused(warnings.length ? `Nothing is known of ${name} now: ${warnings.join(', ')} could not be read.` : `Nobody has asked for ${name}.`, warnings.length ? 502 : 404);
            res.json({ name, title: app?.title ?? name, app, pull, steps: stepsOf(pull, app?.stages ?? []), harbor, warnings });
          } catch (e) {
            failed(res, e);
          }
        });

        router.get('/app/:name/images', async (req, res) => {
          try {
            const w = await asks(req);
            const name = nameOf(req);
            // the robot reads every project of a team: only the one of an application that who asks can see
            if (!appsOf(await known(w.credentials)).some(a => a.name === name)) throw new Refused(`There is no managed namespace ${name} in the catalogue.`, 404);
            const images = await projects.images(name);
            if (images.reason) logger.warn(`managed-namespaces: images of ${name}: ${images.reason}`);
            res.json(images);
          } catch (e) {
            failed(res, e);
          }
        });

        httpRouter.use(router);
        logger.info(`managed-namespaces: cluster ${cluster ?? '(unknown)'}, label ${DELIVERY}=${MANAGED}, repositories in ${hosts.join(', ') || '(none configured)'}`);
      },
    });
  },
});
