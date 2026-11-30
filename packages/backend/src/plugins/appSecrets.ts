/**
 * The secrets of an application, for the tab Secrets of its page in the console. See appSecretsModel.ts.
 *
 *   GET  /api/app-secrets?entity=<ref>   {available, reason?, namespace, secrets[], views[], may, groups, owner, declared?, ...}
 *   POST /api/app-secrets/show           {entity, secret, key, reason} -> {value, binary, at, seconds}
 *
 * Secrets the application declares itself (appSecretsModel.ts, the second half), when its chart takes them:
 *
 *   POST   /api/app-secrets/declared                    {entity, name, description, keys[], workloads[]?} -> {pull}
 *   DELETE /api/app-secrets/declared/:name?entity=      -> {deleted, pull?, holding[], unchecked[]}
 *   PUT    /api/app-secrets/declared/:name/values/:key  {entity, value, reason, restart} -> {at, created, restarted[], notRestarted[]}
 *   GET    /api/app-secrets/declared/pulls?entity=      {pulls}: the pull requests of the application (consolePulls.ts)
 *   POST   /api/app-secrets/declared/pulls/:number/cancel?entity=
 *
 * Declaring and removing are pull requests on the application file of the services repository (console.manage.repo,
 * bootstrap/app-of-apps/apps/<app>.yaml), for the owners of the application and the administrators of the portal. A
 * value is written straight into the Secret <release>-<name> of the namespace of the instance, never anywhere else:
 * by the owners in dev, by the administrators only in every other stage. Removing deletes the Secret of this stage
 * first (after the merge the portal may not, and Argo CD does not prune it), then asks for the pull request, unless
 * another stage still holds a value.
 *
 * The application is always named by its entity of the catalog, read with the credentials of who asks: the
 * namespace is the one of its annotation backstage.io/kubernetes-namespace, never one the page sends.
 *
 * The list carries no value: names of secrets and of their values, where each comes from (its ExternalSecret), which
 * workloads read it and when it last changed. Anyone who can open the application sees it.
 *
 * A value is given one at a time, to the owners of the application (its spec.owner), backstage-admin and
 * appSecrets.groups, with a reason; the row of the record (appSecretsStore.ts) is written first, and without a
 * database no value is given. Refused attempts are recorded too.
 *
 * Reads with the service account of Backstage, which may read Secrets only where a Role lets it: the application
 * charts (python-app-oneke, spring-app-oneke: portal.secrets) give that Role in the namespace of each application.
 * Anywhere else the tab says the portal may not read the secrets of that namespace.
 */
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { AppsV1Api, BatchV1Api, CoreV1Api, CustomObjectsApi, KubeConfig } from '@kubernetes/client-node';
import express from 'express';
import Router from 'express-promise-router';
import { mayAct, ownerRef, ownsEntity } from './clusterActions';
import { GitHubFiles } from './clusterVms';
import { cancelHandler, PullReader, pullsHandler } from './consolePulls';
import {
  declareChange,
  declaredBranchPrefix,
  declaredFile,
  declaredMapName,
  DECLARED_MAP_KEY,
  type Declarations,
  externalOf,
  instanceOf,
  KEEP_DAYS,
  LISTED_DAYS,
  maySetValue,
  OLD_DAYS,
  type OtherStage,
  type RawExternal,
  type RawSecret,
  type RawUse,
  readDeclarations,
  readDeclare,
  readDeclaredName,
  readSetValue,
  readShow,
  REASON_MAX,
  REASON_MIN,
  releaseOf,
  removalOf,
  restartPatch,
  SecretError,
  secretOf,
  secretsView,
  SHOWN_SECONDS,
  undeclareChange,
  usesOf,
  VALUE_MAX,
  valueOf,
  valuePatch,
  valueSecret,
} from './appSecretsModel';
import { ensureViewsTable, ViewStore } from './appSecretsStore';

const NAMESPACE = 'backstage.io/kubernetes-namespace';
const items = (r: unknown): unknown[] => (r as { body?: { items?: unknown[] } })?.body?.items ?? (r as { items?: unknown[] })?.items ?? [];
const MERGE_PATCH = { headers: { 'Content-Type': 'application/merge-patch+json' } };
const APPLICATION = 'refresquito.io/application';
const codeOf = (e: unknown) => (e as { statusCode?: number }).statusCode ?? (e as { response?: { statusCode?: number } }).response?.statusCode ?? (e as { code?: number }).code;

export default createBackendPlugin({
  pluginId: 'app-secrets',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        database: coreServices.database,
        scheduler: coreServices.scheduler,
        catalog: catalogServiceRef,
      },
      async init({ httpRouter, httpAuth, userInfo, config, logger, database, scheduler, catalog }) {
        let kc: KubeConfig | undefined;
        if (process.env.KUBERNETES_SERVICE_HOST) {
          kc = new KubeConfig();
          kc.loadFromCluster();
        }
        const groups = [...new Set(['backstage-admin', ...(config.getOptionalStringArray('appSecrets.groups') ?? [])])];
        const production = config.getOptionalStringArray('appSecrets.productionLifecycles') ?? ['production'];
        // the application files live where the other pull requests of the console go
        const repoName = config.getOptionalString('console.manage.repo') ?? 'javivillar/refresquito-services';
        const branch = config.getOptionalString('console.manage.branch') ?? 'main';
        const token = config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token');
        const repo = new GitHubFiles(repoName, branch, token);
        const pulls = new PullReader(repoName, branch, token);

        let store: ViewStore | undefined;
        try {
          const knex = await database.getClient();
          await ensureViewsTable(knex);
          store = new ViewStore(knex);
        } catch (e) {
          logger.error(`app-secrets: no record of the values shown (database), so no value is given: ${(e as Error).message}`);
        }
        if (store) {
          const s = store;
          await scheduler.scheduleTask({
            id: 'app-secrets-prune-views',
            frequency: { hours: 24 },
            timeout: { minutes: 5 },
            initialDelay: { minutes: 10 },
            fn: async () => {
              const n = await s.prune();
              if (n) logger.info(`app-secrets: ${n} rows of the record older than ${KEEP_DAYS} days deleted`);
            },
          });
        }

        /** who asks, the application they ask about and whether they may see its values */
        const asks = async (req: express.Request, ref: string) => {
          const credentials = await httpAuth.credentials(req, { allow: ['user'] });
          const info = await userInfo.getUserInfo(credentials);
          const entity = ref ? await catalog.getEntityByRef(ref, { credentials }).catch(() => undefined) : undefined;
          if (!entity) throw new SecretError('That application is not in the catalogue, or you may not see it.');
          const namespace = entity.metadata.annotations?.[NAMESPACE];
          if (!namespace) throw new SecretError('That application has no namespace in this cluster.');
          const owner = (entity.spec as { owner?: string } | undefined)?.owner;
          const admin = mayAct(info.ownershipEntityRefs, groups);
          const owns = ownsEntity(info.ownershipEntityRefs, owner);
          // which application and stage this is, for what it declares itself; undefined when the entity does not say
          const instance = instanceOf(namespace, entity.metadata.annotations);
          return {
            credentials,
            user: info.userEntityRef,
            namespace,
            owner: ownerRef(owner),
            lifecycle: (entity.spec as { lifecycle?: string } | undefined)?.lifecycle,
            admin,
            may: admin || owns,
            instance,
            maySet: maySetValue({ admin, owner: owns }, instance?.stage),
          };
        };
        type Asks = Awaited<ReturnType<typeof asks>>;
        /** what the chart of the instance declares; undefined when it has no such ConfigMap (an older chart) or it may not be read */
        const declarationsOf = async (w: Pick<Asks, 'namespace' | 'instance'>): Promise<Declarations | undefined> => {
          if (!kc || !w.instance) return undefined;
          const core = kc.makeApiClient(CoreV1Api);
          const read = core.readNamespacedConfigMap as unknown as (name: string, namespace: string) => Promise<unknown>;
          try {
            const r = (await read.call(core, declaredMapName(w.instance.release), w.namespace)) as { body?: unknown };
            const map = (r?.body ?? r) as { data?: Record<string, string> };
            return readDeclarations(map.data?.[DECLARED_MAP_KEY], w.instance.release);
          } catch (e) {
            const code = codeOf(e);
            if (code !== 403 && code !== 404) logger.warn(`app-secrets: ${declaredMapName(w.instance.release)} of ${w.namespace} could not be read: ${(e as Error).message}`);
            return undefined;
          }
        };
        const entityOf = (req: express.Request) => String((req.body as { entity?: unknown } | undefined)?.entity ?? req.query.entity ?? '');
        /** who asks, with what the instance declares: refused unless they may declare and the chart takes declarations */
        const declares = async (req: express.Request) => {
          const w = await asks(req, entityOf(req));
          if (!w.may) throw new SecretError(`Only the owners of the application${w.owner ? ` (${w.owner.split('/').pop()})` : ''} and ${groups.join(', ')} may declare or remove its secrets.`, 403);
          const declared = await declarationsOf(w);
          if (!kc || !w.instance || !declared) throw new SecretError('The chart of this application does not take secrets of its own yet: upgrade it first.', 409);
          return { ...w, instance: w.instance, declared };
        };
        const failed = (res: express.Response, e: unknown) => {
          if (e instanceof SecretError) res.status(e.status).json({ error: e.message });
          else if ((e as Error)?.name === 'AuthenticationError') res.status(401).json({ error: 'Sign in to see the secrets of the application' });
          else {
            logger.warn(`app-secrets: ${(e as Error).message}`);
            res.status(502).json({ error: (e as Error).message });
          }
        };

        const router = Router();
        router.get('/', async (req, res) => {
          try {
            const w = await asks(req, String(req.query.entity ?? ''));
            const base = { namespace: w.namespace, may: w.may, admin: w.admin, groups, owner: w.owner, recorded: Boolean(store), production: production.includes(w.lifecycle ?? ''), oldDays: OLD_DAYS, listedDays: LISTED_DAYS, reason: { min: REASON_MIN, max: REASON_MAX } };
            const views = store ? await store.list(w.namespace, new Date(Date.now() - LISTED_DAYS * 24 * 60 * 60 * 1000)) : [];
            if (!kc) {
              res.json({ ...base, available: false, why: 'no-cluster', secrets: [], views, warnings: [] });
              return;
            }
            const core = kc.makeApiClient(CoreV1Api);
            const apps = kc.makeApiClient(AppsV1Api);
            const batch = kc.makeApiClient(BatchV1Api);
            const custom = kc.makeApiClient(CustomObjectsApi);
            // 0.20 takes the namespace as the first argument (1.x takes { namespace }): called positionally
            const call = (f: unknown, self: unknown) => (f as (namespace: string) => Promise<unknown>).call(self, w.namespace);
            let secrets: RawSecret[];
            try {
              // the values come with the list and stop here: secretOf keeps the names only
              secrets = items(await call(core.listNamespacedSecret, core)).map(secretOf).filter((s): s is RawSecret => Boolean(s));
            } catch (e) {
              const code = codeOf(e);
              if (code !== 403 && code !== 404) throw e;
              res.json({ ...base, available: false, why: code === 403 ? 'not-allowed' : 'no-namespace', secrets: [], views, warnings: [] });
              return;
            }
            const warnings: string[] = [];
            const soft = async (what: string, f: () => Promise<unknown>) => {
              try {
                return items(await f());
              } catch (e) {
                const code = codeOf(e);
                warnings.push(`${what}${code ? ` (${code})` : ''}`);
                return [];
              }
            };
            const list = custom.listNamespacedCustomObject as unknown as (g: string, v: string, ns: string, plural: string) => Promise<unknown>;
            const kinds: Array<[string, unknown, unknown]> = [
              ['Deployment', apps.listNamespacedDeployment, apps],
              ['StatefulSet', apps.listNamespacedStatefulSet, apps],
              ['DaemonSet', apps.listNamespacedDaemonSet, apps],
              ['CronJob', batch.listNamespacedCronJob, batch],
              ['Job', batch.listNamespacedJob, batch],
            ];
            const [externals, ...workloads] = await Promise.all([
              soft('ExternalSecrets', () => list.call(custom, 'external-secrets.io', 'v1', w.namespace, 'externalsecrets')),
              ...kinds.map(([kind, f, self]) => soft(`${kind}s`, () => call(f, self))),
            ]);
            const uses: RawUse[] = workloads.flatMap((found, i) => found.flatMap(x => usesOf(kinds[i][0], x)));
            const declared = await declarationsOf(w);
            res.json({
              ...base,
              available: true,
              // only with a chart that takes declarations: without this the tab is as before them
              ...(declared && w.instance
                ? {
                    declared: {
                      ...w.instance,
                      reserved: declared.reserved,
                      workloads: declared.workloads,
                      defaultWorkloads: declared.defaultWorkloads,
                      reservedKeyPrefixes: declared.reservedKeyPrefixes,
                      names: declared.secrets.map(d => d.name),
                      mayDeclare: w.may,
                      maySet: w.maySet && Boolean(store),
                      repo: repoName,
                      file: declaredFile(w.instance.app),
                      url: `https://github.com/${repoName}/blob/${branch}/${declaredFile(w.instance.app)}`,
                      valueMax: VALUE_MAX,
                    },
                  }
                : {}),
              secrets: secretsView(secrets, externals.map(externalOf).filter((x): x is RawExternal => Boolean(x)), uses, new Date(), w.namespace, declared?.secrets ?? []),
              views,
              warnings,
            });
          } catch (e) {
            failed(res, e);
          }
        });

        router.post('/show', express.json({ limit: '4kb' }), async (req, res) => {
          try {
            const ask = readShow(req.body);
            const w = await asks(req, ask.entity);
            const row = { user: w.user, entity: ask.entity, namespace: w.namespace, secret: ask.secret, key: ask.key, reason: ask.reason, action: 'shown' as const };
            if (!store || !kc) {
              res.status(503).json({ error: 'No value is given: the portal cannot keep the record of who sees it (no database) or is not in a cluster.' });
              return;
            }
            if (!w.may) {
              await store.add({ ...row, result: 'refused' });
              logger.warn(`app-secrets: ${w.user} was refused ${w.namespace}/${ask.secret} ${ask.key}`);
              res.status(403).json({ error: `Only the owners of the application${w.owner ? ` (${w.owner.split('/').pop()})` : ''} and ${groups.join(', ')} may see its values.` });
              return;
            }
            // a secret that comes from the store of the zone is a credential of the platform: administrators only.
            // If the ExternalSecrets cannot be read, where it comes from is unknown and it is treated as one.
            if (!w.admin) {
              let platform = true;
              try {
                const custom = kc.makeApiClient(CustomObjectsApi);
                const list = custom.listNamespacedCustomObject as unknown as (g: string, v: string, ns: string, plural: string) => Promise<unknown>;
                const ext = items(await list.call(custom, 'external-secrets.io', 'v1', w.namespace, 'externalsecrets')).map(externalOf).find(e => e?.target === ask.secret);
                platform = Boolean(ext && !ext.generator);
              } catch (e) {
                logger.warn(`app-secrets: the ExternalSecrets of ${w.namespace} could not be read: ${(e as Error).message}`);
              }
              if (platform) {
                await store.add({ ...row, result: 'refused' });
                logger.warn(`app-secrets: ${w.user} was refused ${w.namespace}/${ask.secret} ${ask.key} (a credential of the platform)`);
                res.status(403).json({ error: `${ask.secret} holds credentials of the platform: only ${groups.join(', ')} may see its values.` });
                return;
              }
            }
            const core = kc.makeApiClient(CoreV1Api);
            const read = core.readNamespacedSecret as unknown as (name: string, namespace: string) => Promise<unknown>;
            let found: { type?: string; data?: Record<string, string> };
            try {
              const r = (await read.call(core, ask.secret, w.namespace)) as { body?: unknown };
              found = (r?.body ?? r) as typeof found;
            } catch (e) {
              const code = codeOf(e);
              if (code === 404) throw new SecretError(`There is no secret ${ask.secret} in ${w.namespace}.`);
              if (code === 403) throw new SecretError(`The portal may not read the secrets of ${w.namespace}.`);
              throw e;
            }
            if (!secretOf({ metadata: { name: ask.secret }, type: found.type })) throw new SecretError(`${ask.secret} is not a secret of the application.`);
            const b64 = found.data?.[ask.key];
            if (b64 === undefined) throw new SecretError(`${ask.secret} has no value ${ask.key}.`);
            // the record first: a value never leaves without its row
            const at = await store.add({ ...row, result: 'done' });
            logger.info(`app-secrets: ${w.user} saw ${w.namespace}/${ask.secret} ${ask.key}`);
            res.set('Cache-Control', 'no-store').json({ ...valueOf(b64), at, seconds: SHOWN_SECONDS });
          } catch (e) {
            failed(res, e);
          }
        });
        // ---- secrets the application declares itself
        router.post('/declared', express.json({ limit: '16kb' }), async (req, res) => {
          try {
            const w = await declares(req);
            const ask = readDeclare(req.body, w.declared);
            const text = await repo.get(declaredFile(w.instance.app)).then(f => f.text, () => undefined);
            if (text === undefined) throw new SecretError(`${declaredFile(w.instance.app)} could not be read from ${repoName}.`, 502);
            const change = declareChange(text, w.instance.app, ask, w.user);
            const pull = await repo.pullRequestInOneCommit(`${declaredBranchPrefix(w.instance.app)}${Date.now().toString(36)}`, change.title, change.body, change.files);
            pulls.forget();
            logger.info(`app-secrets: secret ${ask.name} of ${w.instance.app} declared by ${w.user}: pull request #${pull.number}`);
            res.json({ pull });
          } catch (e) {
            failed(res, e);
          }
        });

        /** whether the Secret of a declared secret is in a namespace; undefined when it cannot be told */
        const holds = async (namespace: string, secret: string): Promise<boolean | undefined> => {
          if (!kc) return undefined;
          const core = kc.makeApiClient(CoreV1Api);
          const read = core.readNamespacedSecret as unknown as (name: string, namespace: string) => Promise<unknown>;
          try {
            await read.call(core, secret, namespace);
            return true;
          } catch (e) {
            return codeOf(e) === 404 ? false : undefined;
          }
        };
        router.delete('/declared/:name', async (req, res) => {
          try {
            const w = await declares(req);
            const name = readDeclaredName(req.params.name);
            if (!store || !kc) {
              res.status(503).json({ error: 'Nothing is removed: the portal cannot keep the record of it (no database).' });
              return;
            }
            const secret = `${w.instance.release}-${name}`;
            const text = await repo.get(declaredFile(w.instance.app)).then(f => f.text, () => undefined);
            if (text === undefined) throw new SecretError(`${declaredFile(w.instance.app)} could not be read from ${repoName}.`, 502);
            // the change first: nothing is deleted for a file that cannot be edited
            let change: ReturnType<typeof undeclareChange> | undefined;
            try {
              change = undeclareChange(text, w.instance.app, name, w.user);
            } catch (e) {
              // not in the file any more (its removal was merged, the chart not yet synchronised): only the value is left to delete
              if (!(e instanceof SecretError) || e.status !== 404 || !w.declared.secrets.some(d => d.name === name)) throw e;
            }
            // the other stages of the application: the declaration is theirs too, and their values are not deleted from here
            const { items: siblings } = await catalog.getEntities({ filter: { kind: 'component', [`metadata.annotations.${APPLICATION}`]: w.instance.app }, fields: ['metadata.annotations'] }, { credentials: w.credentials });
            const seen = new Set([w.namespace]);
            const others: OtherStage[] = [];
            for (const e of siblings) {
              const ns = e.metadata.annotations?.[NAMESPACE];
              const other = ns ? instanceOf(ns, e.metadata.annotations) : undefined;
              if (!ns || !other || seen.has(ns)) continue;
              seen.add(ns);
              others.push({ stage: other.stage, namespace: ns, holds: await holds(ns, `${releaseOf(other.app, other.stage)}-${name}`) });
            }
            const removal = removalOf(others);
            // the row first, then the Secret of this stage
            const row = { user: w.user, entity: entityOf(req), namespace: w.namespace, secret, key: '*', reason: 'Removed from the tab Secrets', action: 'removed' as const };
            const at = await store.add({ ...row, result: 'done' });
            const core = kc.makeApiClient(CoreV1Api);
            const remove = core.deleteNamespacedSecret as unknown as (name: string, namespace: string) => Promise<unknown>;
            let deleted = false;
            try {
              await remove.call(core, secret, w.namespace);
              deleted = true;
            } catch (e) {
              const code = codeOf(e);
              // declared in the file but not yet in the cluster: the portal may not touch it, and never set it either
              const absent = code === 404 || (code === 403 && !w.declared.secrets.some(d => d.name === name));
              if (!absent) {
                await store.add({ ...row, result: 'failed' }).catch(() => undefined);
                throw new SecretError(code === 403 ? `The portal may not delete ${secret} in ${w.namespace}.` : `${secret} could not be deleted: ${(e as Error).message}`, code === 403 ? 403 : 502);
              }
            }
            logger.info(`app-secrets: ${w.user} removed ${w.namespace}/${secret}${deleted ? '' : ' (it had no value)'}`);
            let pull: { number: number; url: string; branch: string } | undefined;
            if (change && removal.removes) {
              try {
                pull = await repo.pullRequestInOneCommit(`${declaredBranchPrefix(w.instance.app)}${Date.now().toString(36)}`, change.title, change.body, change.files);
              } catch (e) {
                throw new SecretError(`The value of this stage was deleted, but the pull request that removes the declaration could not be opened (${(e as Error).message}). Remove the secret again to ask for it.`, 502);
              }
              pulls.forget();
              logger.info(`app-secrets: secret ${name} of ${w.instance.app} removed by ${w.user}: pull request #${pull.number}`);
            }
            res.json({ at, deleted, pull, holding: removal.holding, unchecked: removal.unchecked });
          } catch (e) {
            failed(res, e);
          }
        });

        // the body may carry a value: it is never logged, and a body too large is refused before it is read
        router.put('/declared/:name/values/:key', express.json({ limit: '512kb' }), async (req, res) => {
          try {
            const w = await asks(req, entityOf(req));
            const name = readDeclaredName(req.params.name);
            const ask = readSetValue(req.body, req.params.key);
            if (!store || !kc) {
              res.status(503).json({ error: 'No value is set: the portal cannot keep the record of who sets it (no database) or is not in a cluster.' });
              return;
            }
            const declared = await declarationsOf(w);
            const one = declared?.secrets.find(d => d.name === name);
            if (!w.instance || !declared || !one) throw new SecretError(`This application declares no secret ${name} in ${w.namespace}.`, 404);
            if (!one.keys.includes(ask.key)) throw new SecretError(`${one.secret} declares no value ${ask.key}.`);
            const row = { user: w.user, entity: entityOf(req), namespace: w.namespace, secret: one.secret, key: ask.key, reason: ask.reason, action: 'set' as const };
            if (!w.maySet) {
              await store.add({ ...row, result: 'refused' });
              logger.warn(`app-secrets: ${w.user} was refused setting ${w.namespace}/${one.secret} ${ask.key}`);
              const who = w.instance.stage === 'dev' ? `the owners of the application${w.owner ? ` (${w.owner.split('/').pop()})` : ''} and ${groups.join(', ')}` : groups.join(', ');
              res.status(403).json({ error: `In ${w.instance.stage} only ${who} may set a value.` });
              return;
            }
            // the record first: a value is never set without its row
            const at = await store.add({ ...row, result: 'done' });
            const core = kc.makeApiClient(CoreV1Api);
            const patch = core.patchNamespacedSecret as unknown as (name: string, namespace: string, body: object, pretty?: string, dryRun?: string, fieldManager?: string, fieldValidation?: string, force?: boolean, options?: typeof MERGE_PATCH) => Promise<unknown>;
            const create = core.createNamespacedSecret as unknown as (namespace: string, body: object) => Promise<unknown>;
            const patchIt = () => patch.call(core, one.secret, w.namespace, valuePatch(ask.key, ask.value), undefined, undefined, undefined, undefined, undefined, MERGE_PATCH);
            let created = false;
            try {
              try {
                await patchIt();
              } catch (e) {
                if (codeOf(e) !== 404) throw e;
                try {
                  await create.call(core, w.namespace, valueSecret(one.secret, ask.key, ask.value));
                  created = true;
                } catch (e2) {
                  // someone made it meanwhile: set the value in theirs
                  if (codeOf(e2) !== 409) throw e2;
                  await patchIt();
                }
              }
            } catch (e) {
              const code = codeOf(e);
              await store.add({ ...row, result: 'failed' }).catch(() => undefined);
              // the error of the API names the object, never its data; the body of the request is not in it
              logger.warn(`app-secrets: ${w.namespace}/${one.secret} ${ask.key} could not be set for ${w.user}${code ? ` (${code})` : ''}`);
              throw new SecretError(code === 403 ? `The portal may not write ${one.secret} in ${w.namespace}: the chart of the application gives it that permission once the declaration is synchronised.` : `The value could not be set${code ? ` (${code})` : ''}.`, code === 403 ? 403 : 502);
            }
            logger.info(`app-secrets: ${w.user} set ${w.namespace}/${one.secret} ${ask.key}`);
            const restarted: string[] = [];
            const notRestarted: string[] = [];
            if (ask.restart) {
              const apps = kc.makeApiClient(AppsV1Api);
              const roll = apps.patchNamespacedDeployment as unknown as typeof patch;
              for (const d of one.workloads.filter(x => x.kind === 'Deployment')) {
                try {
                  await roll.call(apps, d.name, w.namespace, restartPatch(new Date()), undefined, undefined, undefined, undefined, undefined, MERGE_PATCH);
                  restarted.push(d.name);
                } catch (e) {
                  logger.warn(`app-secrets: ${w.namespace}/${d.name} could not be restarted: ${codeOf(e) ?? (e as Error).message}`);
                  notRestarted.push(d.name);
                }
              }
            }
            res.set('Cache-Control', 'no-store').json({ at, created, restarted, notRestarted });
          } catch (e) {
            failed(res, e);
          }
        });

        // the pull requests of the declared secrets of this application; who may declare may cancel any of them
        const askedApps = new WeakMap<express.Request, string>();
        const whoOf = async (req: express.Request) => {
          const w = await asks(req, entityOf(req)).catch(e => {
            // an entity that cannot be read is not a missing login: the list is then empty
            if (e instanceof SecretError) return undefined;
            throw e;
          });
          if (w?.instance) askedApps.set(req, w.instance.app);
          return w ? { user: w.user, may: w.may } : { user: undefined, may: false };
        };
        const prefixesOf = (req: express.Request) => {
          const app = askedApps.get(req);
          return app ? [declaredBranchPrefix(app)] : undefined;
        };
        router.get('/declared/pulls', pullsHandler(pulls, prefixesOf, whoOf, m => logger.warn(`app-secrets: ${m}`)));
        router.post('/declared/pulls/:number/cancel', cancelHandler(pulls, prefixesOf, whoOf, m => logger.info(`app-secrets: ${m}`)));
        httpRouter.use(router);
      },
    });
  },
});
