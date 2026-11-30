/**
 * The register of changes of the three consoles (Platform › Changes, Cluster › Changes, Portal › Support › Changes).
 * See changesModel.ts.
 *
 *   GET /api/changes?scope=platform|cluster|portal[&days=30][&fresh=1]
 *       {scope, days, readAt, changes[], repos[{repo, ok, error?}], argo, host, cluster}
 *
 * Read only, for anyone signed in: it says what GitHub and Argo CD say, it approves or merges nothing.
 *
 * Where each console reads from:
 *   platform  the repository of the host (console.infra.repo), the one of the images (console.changes.imagesRepo) and
 *             the virtual machines asked for from the console (in the services)
 *   cluster   the repository of the services (console.manage.repo), and what the platform changed of this cluster
 *   portal    what the portal asks for in the services (prices, backup plans, business model, applications) and in
 *             the specifications (console.changes.specsRepo)
 *
 * Applied or not: the services, from the Argo CD applications that read what a change touches; the repository of
 * the host, from what the host publishes with its inventory (the ConfigMap of console.zone.configMap, key
 * topology.json, `reconcile`): the commit its checkout is at and how applying networks and clusters went.
 *
 * console.changes.people maps a GitHub login to the user of the portal it belongs to (javivillar: javi), so that who
 * asks in the console and who merges in GitHub are known to be the same person.
 */
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { CoreV1Api, KubeConfig } from '@kubernetes/client-node';
import Router from 'express-promise-router';
import { readFileSync } from 'fs';
import { ArgoClient, type ArgoInstance } from './clusterActions';
import { ChangeReader } from './changesGithub';
import { type ArgoApp, type HostStatus, type RepoRead, type RepoRole, register, type Scope, SCOPES } from './changesModel';

const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;
/** the repositories each console reads */
const READS: Record<Scope, RepoRole[]> = { platform: ['infra', 'images', 'services'], cluster: ['services', 'infra'], portal: ['services', 'specs'] };

export default createBackendPlugin({
  pluginId: 'changes',
  register(env) {
    env.registerInit({
      deps: { httpRouter: coreServices.httpRouter, httpAuth: coreServices.httpAuth, config: coreServices.rootConfig, logger: coreServices.logger },
      async init({ httpRouter, httpAuth, config, logger }) {
        const token = config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token');
        const reader = new ChangeReader(token);
        const repos: Record<RepoRole, { repo: string; branch: string }> = {
          services: { repo: config.getOptionalString('console.manage.repo') ?? 'javivillar/refresquito-services', branch: config.getOptionalString('console.manage.branch') ?? 'main' },
          infra: { repo: config.getOptionalString('console.infra.repo') ?? 'javivillar/opennebula', branch: config.getOptionalString('console.infra.branch') ?? 'main' },
          images: { repo: config.getOptionalString('console.changes.imagesRepo') ?? 'javivillar/refresquito-images', branch: config.getOptionalString('console.changes.imagesBranch') ?? 'main' },
          specs: { repo: config.getOptionalString('console.changes.specsRepo') ?? config.getOptionalString('businessMap.exercises.repo') ?? 'javivillar/refresquito-specs', branch: 'main' },
        };
        const peopleCfg = config.getOptionalConfig('console.changes.people');
        const people = Object.fromEntries((peopleCfg?.keys() ?? []).map(k => [k.toLowerCase(), peopleCfg!.getString(k)]));
        const zone = config.getOptionalString('console.cluster.zone');
        const program = config.getOptionalString('console.cluster.program');
        const own = zone && program ? `${zone}-${program}` : undefined;

        const argoCfg = config.getOptionalConfigArray('argocd.appLocatorMethods')?.[0]?.getOptionalConfigArray('instances')?.[0];
        const argoInstance: ArgoInstance | undefined = argoCfg
          ? { url: argoCfg.getString('url').replace(/\/+$/, ''), token: argoCfg.getOptionalString('token') || undefined, username: argoCfg.getOptionalString('username'), password: argoCfg.getOptionalString('password') }
          : undefined;
        const argo = argoInstance ? new ArgoClient(argoInstance) : undefined;
        let apps: { at: number; value: ArgoApp[] } | undefined;
        const argoApps = async (fresh: boolean): Promise<ArgoApp[] | undefined> => {
          if (!argo) return undefined;
          if (!fresh && apps && Date.now() - apps.at < 60_000) return apps.value;
          try {
            apps = { at: Date.now(), value: await argo.list() };
            return apps.value;
          } catch (e) {
            logger.warn(`changes: Argo CD could not be read, so nothing says what is applied: ${(e as Error).message}`);
            return undefined;
          }
        };

        // what the host says of itself: published with its inventory in a ConfigMap of the namespace of Backstage
        let kc: KubeConfig | undefined;
        if (process.env.KUBERNETES_SERVICE_HOST) {
          kc = new KubeConfig();
          kc.loadFromCluster();
        }
        let ownNamespace = config.getOptionalString('console.zone.namespace');
        if (!ownNamespace) {
          try {
            ownNamespace = readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/namespace', 'utf8').trim();
          } catch {
            ownNamespace = undefined;
          }
        }
        const zoneConfigMap = config.getOptionalString('console.zone.configMap') ?? 'refresquito-topology';
        let hostKept: { at: number; value: HostStatus | undefined } | undefined;
        const hostStatus = async (fresh: boolean): Promise<HostStatus | undefined> => {
          if (!kc || !ownNamespace) return undefined;
          if (!fresh && hostKept && Date.now() - hostKept.at < 60_000) return hostKept.value;
          try {
            const core = kc.makeApiClient(CoreV1Api);
            const read = core.readNamespacedConfigMap as unknown as (name: string, namespace: string) => Promise<unknown>;
            const r = (await read.call(core, zoneConfigMap, ownNamespace)) as { body?: { data?: Record<string, string> }; data?: Record<string, string> };
            const rc = JSON.parse((r.body?.data ?? r.data ?? {})['topology.json'] ?? '{}').reconcile as
              | { error?: string | null; main?: { commit?: string; at?: string }; segregation?: { state: string; at?: string } | null; clusters?: Array<{ file?: string; state: string }> }
              | undefined;
            const value = rc?.main?.commit ? { commit: rc.main.commit, at: rc.main.at, error: rc.error ?? null, segregation: rc.segregation ?? null, clusters: Array.isArray(rc.clusters) ? rc.clusters : [] } : undefined;
            hostKept = { at: Date.now(), value };
            return value;
          } catch (e) {
            logger.warn(`changes: what the host applied could not be read (${zoneConfigMap}): ${(e as Error).message}`);
            return undefined;
          }
        };

        const router = Router();
        router.get('/', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the changes' });
            return;
          }
          const scope = String(req.query.scope ?? '') as Scope;
          if (!SCOPES.includes(scope)) {
            res.status(400).json({ error: 'scope must be platform, cluster or portal' });
            return;
          }
          const asked = Number(req.query.days);
          const days = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_DAYS) : DEFAULT_DAYS;
          const fresh = !!req.query.fresh;

          const state: Array<{ repo: string; ok: boolean; error?: string }> = [];
          const reads: RepoRead[] = [];
          await Promise.all(
            READS[scope].map(async role => {
              const { repo, branch } = repos[role];
              try {
                reads.push({ repo: repo.split('/').pop()!, role, ...(await reader.read(repo, branch, days, fresh)) });
                state.push({ repo, ok: true });
              } catch (e) {
                logger.warn(`changes: ${repo}: ${(e as Error).message}`);
                state.push({ repo, ok: false, error: (e as Error).message });
              }
            }),
          );
          // what Argo CD has applied is asked of the services only: the host applies the platform on its own
          const live = scope === 'platform' ? undefined : await argoApps(fresh);
          const host = await hostStatus(fresh);
          const dates = new Map(reads.filter(r => r.role === 'services').flatMap(r => r.commits.map(c => [c.oid, c.committedDate] as const)));
          const changes = register(scope, reads, { people, own, apps: live, dateOf: sha => dates.get(sha), host }, days, new Date());
          res.json({ scope, days, readAt: new Date().toISOString(), cluster: own, argo: !!live, host: host ? { commit: host.commit, at: host.at, error: host.error ?? undefined } : undefined, repos: state.sort((a, b) => a.repo.localeCompare(b.repo)), changes });
        });
        httpRouter.use(router);
        // the first reading takes several seconds: done once at start, so that nobody waits for it on the page
        // and again every five minutes: what the page shows is never older than that, and never waited for
        const readAll = () => {
          for (const { repo, branch } of Object.values(repos)) reader.read(repo, branch, DEFAULT_DAYS, true).catch(e => logger.warn(`changes: ${repo}: ${(e as Error).message}`));
        };
        setTimeout(readAll, 30_000).unref();
        setInterval(readAll, 300_000).unref();
        logger.info(`changes: the register reads ${Object.values(repos).map(r => r.repo).join(', ')}`);
      },
    });
  },
});
