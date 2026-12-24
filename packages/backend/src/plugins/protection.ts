/**
 * Data continuity of the applications, for the console (Portal › Business management › Data continuity and the tab
 * Data continuity of an application). See protectionModel.ts.
 *
 *   GET  /api/protection          {available, reason?, store, plans, apps[], usage, may, groups, repo, path, url}
 *   GET  /api/protection/usage    {available, namespaces: {ns: {snapshotBytes, backupBytes, plan}}}   (the cost pages)
 *   POST /api/protection/plans    {changes: {app: plan}} -> a pull request on the chart protection-oneke
 *   GET  /api/protection/pulls    {pulls}: the pull requests of the plans and their state (consolePulls.ts)
 *   POST   /api/protection/apps/:app/copies      {kind, reason, keepDays, databaseDump, store?} -> a pull request with the request
 *   DELETE /api/protection/apps/:app/copies/:id  -> a pull request that removes it (a copy or a recovery)
 *   POST   /api/protection/apps/:app/recoveries  {place: copy | here, backup | snapshot, reason, confirm} -> a pull request
 *   GET  /api/protection/copies/pulls            {pulls}: the pull requests of the copies and recoveries
 *
 * Reads, with the service account of Backstage: the ConfigMap protection-plans and the Velero objects (Backups,
 * DataUploads, BackupStorageLocations) of the namespace of protection-oneke, the PersistentVolumeClaims of the
 * cluster and the Snapshots of Longhorn. Read only: a copy on demand and a recovery are asked for by pull request
 * (a file of protection.requestsPath, default protection-requests, that the chart carries out); the requests and
 * what was done with them are read from the ConfigMaps of the namespace of protection-oneke.
 *
 * app-config: protection.namespace (default: <prefix>protection-oneke, from the namespace of this Backstage),
 * protection.longhornNamespace (longhorn-system), protection.repo / branch / chart (the repository of the chart),
 * protection.groups (who may change plans, besides backstage-admin and console.actions.groups).
 */
import { readFileSync } from 'fs';
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { CoreV1Api, CustomObjectsApi, KubeConfig } from '@kubernetes/client-node';
import express from 'express';
import Router from 'express-promise-router';
import { mayAct } from './clusterActions';
import { GitHubFiles, PlatformReadOnlyError, platformReadOnly } from './clusterVms';
import { cancelHandler, PullReader, pullsHandler } from './consolePulls';
import { PriceError, PriceFiles, pricePaths } from './costPrices';
import {
  backupOf,
  Declared,
  deleteChange,
  Demand,
  planChange,
  protectionView,
  ProtectionError,
  pvcOf,
  readCopyAsk,
  readDeclared,
  readPlanChanges,
  readRecoveryAsk,
  readRequestId,
  Request,
  requestChange,
  requestId,
  requestOf,
  requestsDir,
  restoreOf,
  Snapshot,
  snapshotOf,
  spentRequests,
  statusesOf,
  usageOf,
} from './protectionModel';

const items = (r: unknown): any[] => (r as any)?.items ?? [];

export default createBackendPlugin({
  pluginId: 'protection',
  register(env) {
    env.registerInit({
      deps: { httpRouter: coreServices.httpRouter, httpAuth: coreServices.httpAuth, userInfo: coreServices.userInfo, config: coreServices.rootConfig, logger: coreServices.logger },
      async init({ httpRouter, httpAuth, userInfo, config, logger }) {
        let kc: KubeConfig | undefined;
        let own = config.getOptionalString('console.zone.namespace');
        if (process.env.KUBERNETES_SERVICE_HOST) {
          kc = new KubeConfig();
          kc.loadFromCluster();
          try {
            own = own ?? readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/namespace', 'utf8').trim();
          } catch {
            // no namespace file: protection.namespace says where the chart is
          }
        }
        const prefix = own?.endsWith('cnoe-oneke') ? own.slice(0, -'cnoe-oneke'.length) : '';
        const namespace = config.getOptionalString('protection.namespace') ?? `${prefix}protection-oneke`;
        const longhorn = config.getOptionalString('protection.longhornNamespace') ?? 'longhorn-system';
        const repoName = config.getOptionalString('protection.repo') ?? config.getOptionalString('console.manage.repo') ?? 'javivillar/refresquito-services';
        const branch = config.getOptionalString('protection.branch') ?? 'main';
        const chart = config.getOptionalString('protection.chart') ?? 'protection-oneke';
        const groups = [...new Set(['backstage-admin', ...(config.getOptionalStringArray('console.actions.groups') ?? []), ...(config.getOptionalStringArray('protection.groups') ?? [])])];
        const readOnly = platformReadOnly(config);
        const repo = new GitHubFiles(repoName, branch, config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token'), undefined, readOnly);
        const pulls = new PullReader(repoName, branch, config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token'), undefined, undefined, readOnly);
        const paths = pricePaths(chart);
        const requestsPath = requestsDir(config.getOptionalString('protection.requestsPath') ?? 'protection-requests', prefix);

        type Read = { available: boolean; reason?: string; declared?: Declared; store?: Record<string, unknown>; apps: ReturnType<typeof protectionView>; demand?: Demand };
        let kept: { at: number; body: Read } | undefined;
        const read = async (): Promise<Read> => {
          if (kept && Date.now() - kept.at < 30_000) return kept.body;
          let body: Read;
          if (!kc) body = { available: false, reason: 'Backstage is not running in a cluster.', apps: [] };
          else {
            const core = kc.makeApiClient(CoreV1Api);
            const custom = kc.makeApiClient(CustomObjectsApi);
            const soft = async (what: string, f: () => Promise<unknown>) => {
              try {
                return items(await f());
              } catch (e) {
                logger.warn(`protection: ${what} could not be read: ${(e as Error).message}`);
                return [];
              }
            };
            let declared: Declared | undefined;
            try {
              const r = await core.readNamespacedConfigMap({ name: 'protection-plans', namespace });
              declared = readDeclared((r.data ?? {})['protection.json'] ?? '');
            } catch (e) {
              logger.info(`protection: no plans in ${namespace}: ${(e as Error).message}`);
            }
            if (!declared) body = { available: false, reason: `protection-oneke is not installed in this cluster (no ConfigMap protection-plans in ${namespace}).`, apps: [] };
            else {
              const [pvcs, snaps, backups, uploads, locations, maps, restores] = await Promise.all([
                soft('volumes', () => core.listPersistentVolumeClaimForAllNamespaces()),
                soft('Longhorn snapshots', () => custom.listNamespacedCustomObject({ group: 'longhorn.io', version: 'v1beta2', namespace: longhorn, plural: 'snapshots' })),
                soft('Velero backups', () => custom.listNamespacedCustomObject({ group: 'velero.io', version: 'v1', namespace, plural: 'backups' })),
                soft('Velero data uploads', () => custom.listNamespacedCustomObject({ group: 'velero.io', version: 'v2alpha1', namespace, plural: 'datauploads' })),
                soft('the backup store', () => custom.listNamespacedCustomObject({ group: 'velero.io', version: 'v1', namespace, plural: 'backupstoragelocations' })),
                // the requests on demand (ConfigMaps Argo CD applies) and what the chart did with them
                declared.requests ? soft('the requests on demand', () => core.listNamespacedConfigMap({ namespace })) : [],
                declared.requests ? soft('Velero restores', () => custom.listNamespacedCustomObject({ group: 'velero.io', version: 'v1', namespace, plural: 'restores' })) : [],
              ]);
              const demand: Demand = {
                requests: maps.map(requestOf).filter((r): r is Request => Boolean(r)),
                statuses: statusesOf(maps.find(m => m?.metadata?.name === 'protection-requests-status')),
                restores: restores.map(restoreOf),
              };
              const location = locations.find(l => l?.metadata?.name === 'default');
              body = {
                available: true,
                declared,
                store: { ...declared.store, phase: location?.status?.phase, validated: location?.status?.lastValidationTime, message: location?.status?.message },
                apps: protectionView(declared, prefix, pvcs.map(pvcOf), snaps.map(snapshotOf).filter((s): s is Snapshot => Boolean(s)), backups.map(b => backupOf(b, uploads)), new Date(), demand),
                demand,
              };
            }
          }
          kept = { at: Date.now(), body };
          return body;
        };

        const asks = async (req: express.Request) => {
          const info = await userInfo.getUserInfo(await httpAuth.credentials(req, { allow: ['user'] }));
          return { user: info.userEntityRef, may: mayAct(info.ownershipEntityRefs, groups) };
        };
        const failed = (res: express.Response, e: unknown) => {
          if (e instanceof PriceError) res.status(400).json({ error: e.message });
          else if (e instanceof PlatformReadOnlyError) res.status(e.status).json({ error: e.message });
          else if ((e as Error)?.name === 'AuthenticationError') res.status(401).json({ error: 'Sign in to read the data continuity' });
          else {
            logger.warn(`protection: ${(e as Error).message}`);
            res.status(502).json({ error: (e as Error).message });
          }
        };

        const router = Router();
        router.get('/', async (req, res) => {
          try {
            const w = await asks(req);
            const r = await read();
            res.json({
              available: r.available,
              reason: r.reason,
              store: r.store,
              plans: r.declared?.plans ?? {},
              requests: r.declared?.requests ? { ...r.declared.requests, path: requestsPath } : undefined,
              apps: r.apps,
              may: w.may,
              groups,
              repo: repoName,
              path: paths.values,
              url: `https://github.com/${repoName}/blob/${branch}/${paths.values}`,
            });
          } catch (e) {
            failed(res, e);
          }
        });
        router.get('/usage', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
            const r = await read();
            res.json({ available: r.available, namespaces: usageOf(r.apps) });
          } catch (e) {
            failed(res, e);
          }
        });
        router.post('/plans', express.json({ limit: '16kb' }), async (req, res) => {
          try {
            const w = await asks(req);
            if (!w.may) {
              res.status(403).json({ error: `Only ${groups.join(', ')} may change the protection plans.` });
              return;
            }
            const changes = readPlanChanges(req.body?.changes);
            const texts = await Promise.all((Object.keys(paths) as Array<keyof PriceFiles>).map(async k => [k, (await repo.get(paths[k])).text] as const));
            const change = planChange(Object.fromEntries(texts) as PriceFiles, changes, { chart, by: w.user, date: new Date().toISOString().slice(0, 10) });
            const pull = await repo.pullRequestInOneCommit(`console/protection-${change.next}-${Date.now().toString(36)}`, change.title, change.body, change.files);
            pulls.forget();
            logger.info(`protection: ${change.changed.length} plans changed by ${w.user}: pull request #${pull.number}`);
            res.json({ pull, version: change.next, changed: change.changed });
          } catch (e) {
            failed(res, e);
          }
        });
        // ---- copies and recoveries on demand: one file per request, by pull request
        const COPIES = 'console/datacopy-';
        /** the application of the path as the cluster knows it, and what the chart allows; answers the error itself */
        const asked = async (req: express.Request, res: express.Response) => {
          const w = await asks(req);
          if (!w.may) {
            res.status(403).json({ error: `Only ${groups.join(', ')} may ask for a copy or a recovery.` });
            return undefined;
          }
          const r = await read();
          const app = r.apps.find(a => a.app === req.params.app);
          if (!r.declared?.requests || !r.demand) throw new ProtectionError('protection-oneke of this cluster does not carry out requests on demand yet.');
          if (!app || !app.volumes.length) throw new ProtectionError(`${req.params.app} is not an application with volumes of this cluster.`);
          return { w, app, requests: r.declared.requests, demand: r.demand, hasSecond: Boolean(r.declared.store?.second?.kind) };
        };
        const open = async (app: string, change: { title: string; body: string; files: Array<{ path: string; text: string | null }> }) => {
          const pull = await repo.pullRequestInOneCommit(`${COPIES}${app}--${Date.now().toString(36)}`, change.title, change.body, change.files);
          pulls.forget();
          return pull;
        };
        router.post('/apps/:app/copies', express.json({ limit: '16kb' }), async (req, res) => {
          try {
            const a = await asked(req, res);
            if (!a) return;
            const ask = readCopyAsk(req.body, a.requests, a.hasSecond);
            if (a.app.copies.filter(c => c.state !== 'failed').length >= a.requests.limit) throw new ProtectionError(`${a.app.app} already keeps ${a.requests.limit} copies on demand: delete one first.`);
            const now = new Date();
            const request: Request = { id: requestId(a.app.app, ask.kind, now), kind: ask.kind, app: a.app.app, reason: ask.reason, askedBy: a.w.user, asked: now.toISOString(), keepDays: ask.keepDays, databaseDump: ask.databaseDump, ...(ask.store ? { store: ask.store } : {}) };
            const pull = await open(a.app.app, requestChange(request, requestsPath, spentRequests(a.app.app, a.demand.requests, a.demand.statuses, now), a.requests));
            logger.info(`protection: ${ask.kind} of ${a.app.app} asked for by ${a.w.user}: pull request #${pull.number}`);
            res.json({ pull, id: request.id });
          } catch (e) {
            failed(res, e);
          }
        });
        router.post('/apps/:app/recoveries', express.json({ limit: '16kb' }), async (req, res) => {
          try {
            const a = await asked(req, res);
            if (!a) return;
            const ask = readRecoveryAsk(req.body, a.app.app);
            if (ask.snapshot) {
              const copy = a.app.copies.find(c => c.id === ask.snapshot);
              if (!copy || copy.kind !== 'snapshot' || copy.state !== 'ready') throw new ProtectionError(`${ask.snapshot} is not a snapshot on demand of ${a.app.app} that is ready.`);
            } else {
              const backup = a.app.backups.find(b => b.name === ask.backup);
              if (!backup || backup.phase !== 'Completed' || !backup.withVolumes) throw new ProtectionError(`${ask.backup} is not a completed backup of ${a.app.app} with its volumes.`);
            }
            // one recovery at a time; a copy next to the application has to be deleted before another one
            if (a.app.recoveries.some(r => r.state === 'waiting' || r.state === 'running')) throw new ProtectionError(`A recovery of ${a.app.app} is on its way: wait for it to end.`);
            if (ask.place === 'copy' && a.app.recoveries.some(r => r.place === 'copy' && r.state === 'ready')) throw new ProtectionError(`${a.app.app} already has a recovered copy: delete it first.`);
            const now = new Date();
            const request: Request = { id: requestId(a.app.app, 'recover', now), kind: 'recover', app: a.app.app, reason: ask.reason, askedBy: a.w.user, asked: now.toISOString(), place: ask.place, backup: ask.backup, snapshot: ask.snapshot };
            const pull = await open(a.app.app, requestChange(request, requestsPath, [], a.requests));
            logger.info(`protection: recovery of ${a.app.app} (${ask.place}) from ${ask.backup ?? ask.snapshot} asked for by ${a.w.user}: pull request #${pull.number}`);
            res.json({ pull, id: request.id });
          } catch (e) {
            failed(res, e);
          }
        });
        router.delete('/apps/:app/copies/:id', async (req, res) => {
          try {
            const a = await asked(req, res);
            if (!a) return;
            const id = readRequestId(req.params.id);
            const request = a.demand.requests.find(r => r.id === id && r.app === a.app.app);
            if (!request) throw new ProtectionError(`${id} is not a request of ${a.app.app}.`);
            const pull = await open(a.app.app, deleteChange(request, requestsPath, a.w.user));
            logger.info(`protection: request ${id} of ${a.app.app} deleted by ${a.w.user}: pull request #${pull.number}`);
            res.json({ pull });
          } catch (e) {
            failed(res, e);
          }
        });
        router.get('/copies/pulls', pullsHandler(pulls, () => [COPIES], asks, m => logger.warn(`protection: ${m}`)));
        router.post('/copies/pulls/:number/cancel', cancelHandler(pulls, () => [COPIES], asks, m => logger.info(`protection: ${m}`)));
        // the pull requests of the plans and where each one stands
        router.get('/pulls', pullsHandler(pulls, () => ['console/protection-'], asks, m => logger.warn(`protection: ${m}`)));
        router.post('/pulls/:number/cancel', cancelHandler(pulls, () => ['console/protection-'], asks, m => logger.info(`protection: ${m}`)));
        httpRouter.use(router);
      },
    });
  },
});
