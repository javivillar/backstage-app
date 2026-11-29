/**
 * The secrets of an application, for the tab Secrets of its page in the console. See appSecretsModel.ts.
 *
 *   GET  /api/app-secrets?entity=<ref>   {available, reason?, namespace, secrets[], views[], may, groups, owner, ...}
 *   POST /api/app-secrets/show           {entity, secret, key, reason} -> {value, binary, at, seconds}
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
import { externalOf, KEEP_DAYS, LISTED_DAYS, OLD_DAYS, type RawExternal, type RawSecret, type RawUse, readShow, REASON_MAX, REASON_MIN, SecretError, secretOf, secretsView, SHOWN_SECONDS, usesOf, valueOf } from './appSecretsModel';
import { ensureViewsTable, ViewStore } from './appSecretsStore';

const NAMESPACE = 'backstage.io/kubernetes-namespace';
const items = (r: unknown): unknown[] => (r as { body?: { items?: unknown[] } })?.body?.items ?? (r as { items?: unknown[] })?.items ?? [];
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
          return {
            user: info.userEntityRef,
            namespace,
            owner: ownerRef(owner),
            lifecycle: (entity.spec as { lifecycle?: string } | undefined)?.lifecycle,
            admin: mayAct(info.ownershipEntityRefs, groups),
            may: mayAct(info.ownershipEntityRefs, groups) || ownsEntity(info.ownershipEntityRefs, owner),
          };
        };
        const failed = (res: express.Response, e: unknown) => {
          if (e instanceof SecretError) res.status(400).json({ error: e.message });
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
            res.json({
              ...base,
              available: true,
              secrets: secretsView(secrets, externals.map(externalOf).filter((x): x is RawExternal => Boolean(x)), uses, new Date(), w.namespace),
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
            const row = { user: w.user, entity: ask.entity, namespace: w.namespace, secret: ask.secret, key: ask.key, reason: ask.reason };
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
            const at = await store.add({ ...row, result: 'shown' });
            logger.info(`app-secrets: ${w.user} saw ${w.namespace}/${ask.secret} ${ask.key}`);
            res.set('Cache-Control', 'no-store').json({ ...valueOf(b64), at, seconds: SHOWN_SECONDS });
          } catch (e) {
            failed(res, e);
          }
        });
        httpRouter.use(router);
      },
    });
  },
});
