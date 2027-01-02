import { PORTAL_ADMIN_GROUPS } from '@internal/backstage-plugin-portal-access-common';
import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { AppsV1Api, AutoscalingV2Api, BatchV1Api, CoreV1Api, CustomObjectsApi, KubeConfig, NetworkingV1Api } from '@kubernetes/client-node';
import { type K8sObjects, summariseObjects } from './clusterObjects';
import express, { Router } from 'express';
import { readFileSync } from 'fs';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { type ActionRecord, ArgoClient, type ArgoInstance, mayAct, NAME, ownsEntity, WORKLOAD_KINDS } from './clusterActions';
import { summariseZone, zoneForReaders, type ZoneView } from './clusterZone';
import { cancelHandler, PullReader, pullsHandler } from './consolePulls';
import { type ComponentRequest, componentName, type ConsolePull, GitHubFiles, ReadOnlyError, platformRefusal, refuse, refuseComponent, type VmPolicy, type VmRequest, vmFileName, workspaceState } from './clusterVms';
import { detectionReader } from './gatewayDetections';
import { gatewaysRouter } from './gatewaysRouter';
import { actionRequest, addSegregation, type ClusterFile, clusterFileName, deleteCluster, refuseCluster, removeSegregation, scaleCluster, segregationNetworks, segregationPullText } from './clusterInfra';
import { askPortal, portalListsIn, readPortals } from './clusterPortal';
import { caAsked, caFileName, caMessage, caPullText, caSetSlug, changeCa, type GitCa, readCa } from './caConfig';
import { backupAsked, backupMessage, backupPullText, backupSetSlug, changeBackup, CONFIG_DIR, configFileName, type GitConfig, readConfig } from './serverConfig';
import { changeJump, jumpFields, jumpMessage, jumpPullText, jumpSetSlug, withFingerprints } from './jumpLists';
import { type Activity, sharedActivity, withoutNames } from './mailboxActivity';
import { askedMailbox, MailboxAdmin, type MailboxHistory } from './mailboxAdmin';
import { mailboxRecords, type Records } from './mailboxArchive';
import { WazuhError, wazuhReader } from './wazuhReader';
import { deleteServer, jumpListsOf, refuseServer, serverDeleteMessage, type ServerFile, serverDeletePullText, serverFileName, serverMessage, serverPullText, serverSlug } from './clusterServers';
import { type ClusterOverview, prometheusQuery, type Query, readOverview } from './clusterOverview';
import { NAMESPACE_NAME, type NamespaceLive, readNamespace } from './clusterNamespace';
import { type K8sEvent, type K8sWorkload, type NamespaceWorkloads, summariseWorkloads } from './clusterWorkloads';
import {
  type CalicoGlobalPolicy,
  type CertManagerCertificate,
  type ClusterNetwork,
  type K8sIngress,
  type K8sNamespace,
  type K8sNetworkPolicy,
  type K8sService,
  summariseNetwork,
  type TraefikTlsStore,
} from './clusterNetwork';

/** Running and ready pods per namespace, from kube-state-metrics (empty without Prometheus). */
async function podsByNamespace(query?: Query): Promise<Record<string, { ready: number; total: number }>> {
  if (!query) return {};
  const [total, ready] = await Promise.all([
    query('count by (namespace) (kube_pod_status_phase{job="kube-state-metrics",phase="Running"} == 1)'),
    query('sum by (namespace) (kube_pod_status_ready{job="kube-state-metrics",condition="true"})'),
  ]);
  const out: Record<string, { ready: number; total: number }> = {};
  for (const s of total) out[s.metric.namespace] = { ready: 0, total: Number(s.value[1]) };
  for (const s of ready) if (out[s.metric.namespace]) out[s.metric.namespace].ready = Math.min(Number(s.value[1]), out[s.metric.namespace].total);
  return out;
}

/** Items of a list answer of @kubernetes/client-node. */
const items = <T>(r: unknown): T[] => (r as { items?: T[] }).items ?? [];

/** Deployments, StatefulSets, DaemonSets and Warning events of one namespace. */
async function readWorkloads(kc: KubeConfig, ns: string): Promise<NamespaceWorkloads> {
  const apps = kc.makeApiClient(AppsV1Api);
  const core = kc.makeApiClient(CoreV1Api);
  const warnings: string[] = [];
  const soft = async <T>(what: string, f: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await f();
    } catch (e) {
      const code = (e as { code?: number }).code;
      warnings.push(`${what} could not be read${code ? ` (${code})` : ''}`);
      return [];
    }
  };
  const [deployments, statefulSets, daemonSets, events] = await Promise.all([
    soft('Deployments', async () => items<K8sWorkload>(await apps.listNamespacedDeployment({ namespace: ns }))),
    soft('StatefulSets', async () => items<K8sWorkload>(await apps.listNamespacedStatefulSet({ namespace: ns }))),
    soft('DaemonSets', async () => items<K8sWorkload>(await apps.listNamespacedDaemonSet({ namespace: ns }))),
    soft('Events', async () => items<K8sEvent>(await core.listNamespacedEvent({ namespace: ns }))),
  ]);
  return summariseWorkloads({ namespace: ns, deployments, statefulSets, daemonSets, events, warnings });
}

/** Namespaces, Ingresses, NetworkPolicies, Services and Calico global policies, read with the Backstage service account. */
async function readNetwork(kc: KubeConfig, query?: Query): Promise<ClusterNetwork> {
  const core = kc.makeApiClient(CoreV1Api);
  const net = kc.makeApiClient(NetworkingV1Api);
  const custom = kc.makeApiClient(CustomObjectsApi);
  const warnings: string[] = [];
  const soft = async <T>(what: string, f: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await f();
    } catch (e) {
      const code = (e as { code?: number }).code;
      warnings.push(`${what} could not be read${code ? ` (${code})` : ''}`);
      return [];
    }
  };
  const [namespaces, ingresses, policies, services, calico, tlsStores, certificates, pods] = await Promise.all([
    soft('Namespaces', async () => items<K8sNamespace>(await core.listNamespace())),
    soft('Ingresses', async () => items<K8sIngress>(await net.listIngressForAllNamespaces())),
    soft('NetworkPolicies', async () => items<K8sNetworkPolicy>(await net.listNetworkPolicyForAllNamespaces())),
    soft('Services', async () => items<K8sService>(await core.listServiceForAllNamespaces())),
    soft('Calico global policies', async () => items<CalicoGlobalPolicy>(await custom.listClusterCustomObject({ group: 'crd.projectcalico.org', version: 'v1', plural: 'globalnetworkpolicies' }))),
    soft('Traefik TLS stores', async () => items<TraefikTlsStore>(await custom.listClusterCustomObject({ group: 'traefik.io', version: 'v1alpha1', plural: 'tlsstores' }))),
    soft('cert-manager certificates', async () => items<CertManagerCertificate>(await custom.listClusterCustomObject({ group: 'cert-manager.io', version: 'v1', plural: 'certificates' }))),
    podsByNamespace(query).catch(() => {
      warnings.push('Pods per namespace could not be read (Prometheus)');
      return {};
    }),
  ]);
  return summariseNetwork({ namespaces, ingresses, policies, services, calico, tlsStores, certificates, pods, warnings });
}

/**
 * The overview of this cluster for the console (page /console/cluster): nodes, Argo CD applications, volumes.
 *
 *   GET /api/cluster/overview   ClusterOverview (signed-in users; cached 30 s)
 *   GET /api/cluster/network    ClusterNetwork: hosts, segments, namespaces and their policies (signed-in; 30 s)
 *   GET /api/cluster/namespaces/:ns/live   NamespaceLive: pods, restarts, CPU and memory of one namespace (signed-in; 15 s)
 *   GET /api/cluster/namespaces/:ns/workloads   NamespaceWorkloads: Deployments, StatefulSets, DaemonSets and the
 *                                               Warning events of the last hour (signed-in; 15 s; Kubernetes API)
 *   GET /api/cluster/namespaces/:ns/objects   K8sObjects: workloads, services, ingresses, pods, jobs, config maps,
 *                               autoscalers, network policies, connected (ingress → service → workload → pods); 15 s
 *   GET /api/cluster/zone       ZoneView: the zone as the OpenNebula host publishes it (topology.json in the ConfigMap
 *                               refresquito-topology of this namespace, every 5 min); read-only.
 *                               The text of the alerts of an archive only for backstage-admin
 *   GET /api/cluster/actions[?entity=<ref>]   { allowed, groups, owners, log }: whether the user may act (on that
 *                               entity, as its owner when console.actions.owners), and the last actions
 *   GET  /api/cluster/apps/:app        ArgoAppView: deployments (history), state and resources of an Argo CD application
 *   POST /api/cluster/actions/sync     { app }                        sync an Argo CD application with git
 *   POST /api/cluster/actions/restart  { app, namespace, kind, name } restart a workload (Argo CD action)
 *   GET  /api/cluster/zone/vms         { policy, vms, pulls, allowed }: the VMs of the console, their state, open PRs
 *   POST /api/cluster/zone/vms         { zone, program, name, size, image }  pull request that adds the VM (backstage-admin)
 *   POST /api/cluster/zone/vms/delete  { zone, program, name }               pull request that deletes it
 *        One file per VM in console.vms.chart/vms of console.vms.repo: merged, Argo CD syncs console-vms-oneke and
 *        Crossplane (provider-terraform) creates the VM in OpenNebula; its Workspace says how it goes.
 *   GET  /api/cluster/infra            { allowed, writable, serversKnown, pulls, clusters, servers }: open PRs of segregations/clusters/servers, cluster and
 *                                      server files (writable: this portal may write them; serversKnown: the server files could be read)
 *   POST /api/cluster/infra/segregations    { zone, program, kind?, test? }         PR adding the programme to network.toml (test: a laboratory programme)
 *   POST /api/cluster/infra/clusters        { zone, program, profile, workers?, masters? }  PR adding clusters/<zone>-<program>.json
 *   POST /api/cluster/infra/clusters/scale  { zone, program, workers, storage, masters? }  committed directly to main
 *   POST /api/cluster/infra/segregations/delete  { zone, program }                  PR removing the programme (host: destroy)
 *   POST /api/cluster/infra/clusters/delete      { zone, program }                  PR with delete: true (host: cluster-destroy)
 *   POST /api/cluster/infra/servers         { zone, program, kind, cpu, memory_mb, data_gb, vault? }  PR adding servers/<zone>-<program>-<kind>.json
 *   POST /api/cluster/infra/servers/jump    { zone, program, admin_cidrs, operators, base }  PR changing who logs in to a jump server and from where (jumpLists.ts)
 *   POST /api/cluster/infra/servers/backup  { zone, program, copies?, buckets?, base }  PR changing server-config/<zone>-<program>/backup.json (serverConfig.ts)
 *   POST /api/cluster/infra/servers/ca      { zone, program, default_days, max_days, extra_names, base }  PR changing server-config/<zone>-<program>/ca.json (caConfig.ts)
 *   POST /api/cluster/infra/servers/delete  { zone, program, kind }                 PR with delete: true (host: server-destroy, the data disk is kept; ids has none)
 *   GET  /api/cluster/infra/portal          { services, files, pulls }: what a portal may have, the list of each cluster
 *        ("<zone>-<program>": names) in bootstrap/app-of-apps/clusters of console.vms.repo, and its open PRs
 *   POST /api/cluster/infra/portal          { zone, program, apps }  PR adding that list, or services to it (apps: names
 *        separated by spaces; the base and what they need are added). The host installs it (configuration/portal.py).
 *   GET  /api/cluster/infra/mailboxes          { mailboxes, known, writable, allowed, pulls, pullsKnown }: the files of each SFTP mailbox in git, at most a minute old (mailboxAdmin.ts)
 *   POST /api/cluster/infra/mailboxes          { zone, program, part, base, edits }   PR changing one file of a mailbox
 *   POST /api/cluster/infra/mailboxes/restore  { zone, program, part, base, commit }  PR with that file as a commit of main left it
 *   GET  /api/cluster/infra/mailboxes/:zone/:program/history   the commits of main that touched its files, at most a minute old
 *   GET  /api/cluster/infra/mailboxes/:zone/:program/history/:sha?part=   what a restore of that part would do; only backstage-admin
 *   GET  /api/cluster/infra/mailboxes/:zone/:program/activity?programme=&days=1|7   what Wazuh saw in it (mailboxActivity.ts):
 *        figures and events; the names, files and addresses only for backstage-admin
 *   GET  /api/cluster/infra/mailboxes/:zone/:program/records?programme=   the last files of the archive of a programme, from the
 *        Secret mailbox-records-<zone>-<programme> of this namespace, that the host writes (mailboxArchive.ts); only backstage-admin
 *   POST /api/cluster/infra/actions  { kind, zone, program, vm? }  one-off: vm-poweroff|resume|reboot, cluster-stop|start|restart
 *                                     (file of configuration/actions committed to main; the host runs it once)
 *        In console.infra.repo (javivillar/opennebula), console.infra.dir (configuration): the host follows main
 *        (configuration.py reconcile) and applies them. Only console.actions.groups (backstage-admin).
 *        Actions: only the groups of console.actions.groups (default backstage-admin), through Argo CD.
 *
 * Config: console.wazuh.<zone> { url, user, password, ca }: the Wazuh of a zone (wazuhReader.ts); without it, "not-configured".
 * costs.prometheusUrl (the same Prometheus as the costs). Without it /overview answers 503. /network reads the
 * Kubernetes API with the service account of Backstage (read-only ClusterRole of the chart) when it runs in a cluster.
 */
export default createBackendPlugin({
  pluginId: 'cluster',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        catalog: catalogServiceRef,
      },
      async init({ httpRouter, httpAuth, userInfo, config, logger, catalog }) {
        const prometheus = config.getOptionalString('costs.prometheusUrl')?.replace(/\/+$/, '');
        const query = prometheus ? prometheusQuery(prometheus) : undefined;
        let cache: { at: number; body: ClusterOverview } | undefined;
        let netCache: { at: number; body: ClusterNetwork } | undefined;
        const nsCache = new Map<string, { at: number; body: NamespaceLive }>();
        const wlCache = new Map<string, { at: number; body: NamespaceWorkloads }>();
        let kc: KubeConfig | undefined;
        if (process.env.KUBERNETES_SERVICE_HOST) {
          kc = new KubeConfig();
          kc.loadFromCluster();
        }

        // the namespace of this Backstage (the zone ConfigMap lives there)
        let ownNamespace = config.getOptionalString('console.zone.namespace');
        if (!ownNamespace) {
          try {
            ownNamespace = readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/namespace', 'utf8').trim();
          } catch {
            ownNamespace = undefined;
          }
        }
        const zoneConfigMap = config.getOptionalString('console.zone.configMap') ?? 'refresquito-topology';
        let zoneCache: { at: number; body: ZoneView } | undefined;

        // actions: Argo CD with the credentials of the Argo CD plugin; who may act
        const groups = config.getOptionalStringArray('console.actions.groups') ?? PORTAL_ADMIN_GROUPS;
        // later: the owner of each resource acts on it (off until it is decided)
        const owners = config.getOptionalBoolean('console.actions.owners') ?? false;
        const argoCfg = config.getOptionalConfigArray('argocd.appLocatorMethods')?.[0]?.getOptionalConfigArray('instances')?.[0];
        const argoInstance: ArgoInstance | undefined = argoCfg
          ? {
              url: argoCfg.getString('url').replace(/\/+$/, ''),
              token: argoCfg.getOptionalString('token') || undefined,
              username: argoCfg.getOptionalString('username'),
              password: argoCfg.getOptionalString('password'),
            }
          : undefined;
        const argo = argoInstance ? new ArgoClient(argoInstance) : undefined;
        const actionLog: ActionRecord[] = [];
        const record = (r: ActionRecord) => {
          actionLog.unshift(r);
          actionLog.splice(100);
          logger.info(`console action ${r.action} ${r.target} by ${r.user}: ${r.result}${r.message ? ` (${r.message})` : ''}`);
        };
        /** Who asks, whether they may act on anything (groups), and on what entity they may act as its owner. */
        const actor = async (req: express.Request, entityRef?: string) => {
          const credentials = await httpAuth.credentials(req, { allow: ['user'] });
          const info = await userInfo.getUserInfo(credentials);
          const admin = mayAct(info.ownershipEntityRefs, groups);
          let owned: { namespace?: string; app: string } | undefined;
          if (!admin && owners && entityRef) {
            const entity = await catalog.getEntityByRef(entityRef, { credentials }).catch(() => undefined);
            const owner = (entity?.spec as { owner?: string } | undefined)?.owner;
            if (entity && ownsEntity(info.ownershipEntityRefs, owner)) {
              owned = { namespace: entity.metadata.annotations?.['refresquito.io/namespace'], app: entity.metadata.name };
            }
          }
          return { user: info.userEntityRef, allowed: admin || !!owned, admin, owned };
        };

        // the VMs requested from the console, as code: files of console-vms-oneke in refresquito-services (main)
        const ghToken = config.getOptionalConfigArray('integrations.github')?.[0]?.getOptionalString('token');
        const refusal = platformRefusal(config);
        const vmRepo = new GitHubFiles(config.getOptionalString('console.vms.repo') ?? 'javivillar/refresquito-services', config.getOptionalString('console.vms.branch') ?? 'main', ghToken, undefined, refusal);
        const vmChart = config.getOptionalString('console.vms.chart') ?? 'charts/console-vms-oneke';
        const readRequests = async (): Promise<{ policy: VmPolicy; vms: Array<VmRequest & { file: string; sha: string }> }> => {
          const [policy, files] = await Promise.all([vmRepo.get(`${vmChart}/policy.json`), vmRepo.list(`${vmChart}/vms`)]);
          const vms = await Promise.all(
            files.filter(f => f.name.endsWith('.json')).map(async f => ({ ...(JSON.parse((await vmRepo.get(f.path)).text) as VmRequest), file: f.path, sha: f.sha })),
          );
          return { policy: JSON.parse(policy.text) as VmPolicy, vms };
        };
        const readWorkspaces = async () => {
          if (!kc || !ownNamespace) return new Map<string, ReturnType<typeof workspaceState>>();
          const custom = kc.makeApiClient(CustomObjectsApi);
          try {
            const r = await custom.listNamespacedCustomObject({ group: 'tf.m.upbound.io', version: 'v1beta1', namespace: ownNamespace, plural: 'workspaces' });
            const workspaces = items<Parameters<typeof workspaceState>[0]>(r);
            return new Map(workspaces.filter(w => w.metadata.labels?.['refresquito.io/console-vm'] === 'true').map(w => [w.metadata.name, workspaceState(w)]));
          } catch {
            return new Map<string, ReturnType<typeof workspaceState>>();
          }
        };

        /** The zone as the host publishes it (cached 1 min); undefined while it has not published topology.json. */
        const readZone = async (): Promise<ZoneView | undefined> => {
          if (!kc || !ownNamespace) return undefined;
          if (!zoneCache || Date.now() - zoneCache.at > 60_000) {
            const core = kc.makeApiClient(CoreV1Api);
            const r = await core.readNamespacedConfigMap({ name: zoneConfigMap, namespace: ownNamespace });
            const json = (r.data ?? {})['topology.json'];
            if (!json) return undefined;
            zoneCache = { at: Date.now(), body: summariseZone(JSON.parse(json)) };
          }
          return zoneCache.body;
        };
        // the infrastructure as code: network.toml and clusters/*.json of the opennebula repository (the host follows main)
        const infraRepo = new GitHubFiles(config.getOptionalString('console.infra.repo') ?? 'javivillar/opennebula', config.getOptionalString('console.infra.branch') ?? 'main', ghToken, undefined, refusal);
        const infraDir = config.getOptionalString('console.infra.dir') ?? 'configuration';
        const readClusterFiles = async (): Promise<Array<ClusterFile & { file: string; sha: string }>> => {
          const files = (await infraRepo.list(`${infraDir}/clusters`)).filter(f => f.name.endsWith('.json'));
          return Promise.all(files.map(async f => ({ ...(JSON.parse((await infraRepo.get(f.path)).text) as ClusterFile), file: f.path, sha: f.sha })));
        };
        // the cluster servers (core, backup) asked for: servers/<zone>-<program>-<kind>.json; no folder yet = none
        const readServerFiles = async (): Promise<Array<ServerFile & { file: string; sha: string }>> => {
          const files = (await infraRepo.list(`${infraDir}/servers`)).filter(f => f.name.endsWith('.json'));
          return Promise.all(files.map(async f => ({ ...(JSON.parse((await infraRepo.get(f.path)).text) as ServerFile), file: f.path, sha: f.sha })));
        };
        // how the servers are set up: server-config/<zone>-<programme>/{backup,ca}.json; no folder yet = none
        const readConfigs = async (): Promise<{ backup: GitConfig[]; ca: GitCa[] }> => {
          const folders = await infraRepo.list(`${infraDir}/${CONFIG_DIR}`, 'dir');
          const found = await Promise.all(folders.map(async d => (await infraRepo.list(d.path)).filter(f => f.name === 'backup.json' || f.name === 'ca.json')));
          const files = await Promise.all(found.flat().map(async f => ({ ...f, text: (await infraRepo.get(f.path)).text })));
          return { backup: files.flatMap(f => readConfig(f.path, f.text, f.sha) ?? []), ca: files.flatMap(f => readCa(f.path, f.text, f.sha) ?? []) };
        };
        const pullsOf = (repo: GitHubFiles) => repo.openPulls().catch(() => [] as ConsolePull[]);
        const mergedOf = (repo: GitHubFiles) => repo.mergedPulls().catch(() => [] as ConsolePull[]);
        // the programme of this console: its cluster and its segregation are never deleted from here
        const ownProgram = [config.getOptionalString('console.cluster.zone'), config.getOptionalString('console.cluster.program')];
        const admins = ownProgram[0] && ownProgram[1] ? [`${ownProgram[0]}/${ownProgram[1]}`] : [];

        // the list of services of each cluster (the portal the host installs): for now all in the repository of the VMs
        const portalListOf = portalListsIn(vmRepo);
        const zonePrograms = async (): Promise<string[]> => ((await readZone())?.zones ?? []).flatMap(z => z.programs.map(p => `${z.name}/${p.name}`));

        const askedText = (fields: Record<string, unknown>, user: string) =>
          `Asked from the Refresquito console by \`${user}\`.\n\n\`\`\`json\n${JSON.stringify(fields, null, 2)}\n\`\`\`\n`;
        const mailboxes = new MailboxAdmin(infraRepo, `${infraDir}/mailboxes`, readZone, async () => (await readRequests()).vms, askedText);

        const router = Router();
        // where the requests of the console stand (the checks of each open pull request), for the lists of requests:
        // repo=infra (segregations, clusters, interconnection) | repo=vms (virtual machines and components) | repo=portal |
        // repo=logins (the addresses of the gateways in the login of the applications)
        const requestPulls: Record<string, { reader: PullReader; prefixes: string[] }> = {
          infra: { reader: new PullReader(config.getOptionalString('console.infra.repo') ?? 'javivillar/opennebula', config.getOptionalString('console.infra.branch') ?? 'main', ghToken, undefined, undefined, refusal), prefixes: ['console/'] },
          vms: { reader: new PullReader(config.getOptionalString('console.vms.repo') ?? 'javivillar/refresquito-services', config.getOptionalString('console.vms.branch') ?? 'main', ghToken, undefined, undefined, refusal), prefixes: ['console/vm-'] },
          portal: { reader: new PullReader(config.getOptionalString('console.vms.repo') ?? 'javivillar/refresquito-services', config.getOptionalString('console.vms.branch') ?? 'main', ghToken, undefined, undefined, refusal), prefixes: ['console/portal-'] },
          logins: { reader: new PullReader(config.getOptionalString('console.vms.repo') ?? 'javivillar/refresquito-services', config.getOptionalString('console.vms.branch') ?? 'main', ghToken, undefined, undefined, refusal), prefixes: ['console/gateway-login-'] },
        };
        // who reads them: whoever may act from the console (console.actions.groups) may cancel any request, the rest their own
        const requester = async (r: express.Request) => {
          const info = await userInfo.getUserInfo(await httpAuth.credentials(r, { allow: ['user'] }));
          return { user: info.userEntityRef, may: mayAct(info.ownershipEntityRefs, groups) };
        };
        router.get('/pulls', (req, res) => {
          const of = requestPulls[String(req.query.repo)];
          return pullsHandler(of?.reader ?? requestPulls.infra.reader, () => of?.prefixes, requester, m => logger.warn(`cluster: requests: ${m}`))(req, res);
        });
        router.post('/pulls/:number/cancel', async (req, res) => {
          const of = requestPulls[String(req.query.repo)];
          await cancelHandler(of?.reader ?? requestPulls.infra.reader, () => of?.prefixes, requester, m => logger.info(`cluster: requests: ${m}`))(req, res);
          mailboxes.forget();
        });
        // before the parser of the rest: a file of a gateway is larger than what the other requests may send
        router.use('/infra/gateways', gatewaysRouter({
          infra: infraRepo, services: vmRepo, dir: infraDir, writable: !refusal, groups, readZone,
          who: async req => {
            const { user, admin } = await actor(req);
            return { user, admin };
          },
          record: (user, target, pull) => record({ at: new Date().toISOString(), user, action: 'change the gateways', target, result: 'done', message: `pull request #${pull}` }),
          detections: detectionReader(zone => wazuhReader(config, zone, logger)),
        }));
        // an OpenPGP key of a mailbox may have 64 KiB: this one comes first, and what it read is not read again
        router.use('/infra/mailboxes', express.json({ limit: '128kb' }));
        router.use(express.json({ limit: '16kb' }));
        router.get('/overview', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the cluster' });
            return;
          }
          if (!query) {
            res.status(503).json({ error: 'No Prometheus configured (costs.prometheusUrl).' });
            return;
          }
          try {
            if (!cache || Date.now() - cache.at > 30_000) cache = { at: Date.now(), body: await readOverview(query) };
            res.json(cache.body);
          } catch (e) {
            logger.error(`cluster: ${(e as Error).message}`);
            res.status(502).json({ error: `Prometheus did not answer: ${(e as Error).message}` });
          }
        });
        router.get('/network', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the cluster' });
            return;
          }
          if (!kc) {
            res.status(503).json({ error: 'Backstage does not run inside the cluster: the network cannot be read.' });
            return;
          }
          try {
            if (!netCache || Date.now() - netCache.at > 30_000) netCache = { at: Date.now(), body: await readNetwork(kc, query) };
            res.json(netCache.body);
          } catch (e) {
            logger.error(`cluster network: ${(e as Error).message}`);
            res.status(502).json({ error: `The network could not be read: ${(e as Error).message}` });
          }
        });
        router.get('/namespaces/:ns/live', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the cluster' });
            return;
          }
          const ns = req.params.ns;
          if (!NAMESPACE_NAME.test(ns)) {
            res.status(400).json({ error: 'Not a namespace name' });
            return;
          }
          if (!query) {
            res.status(503).json({ error: 'No Prometheus configured (costs.prometheusUrl).' });
            return;
          }
          try {
            const hit = nsCache.get(ns);
            if (hit && Date.now() - hit.at < 15_000) {
              res.json(hit.body);
              return;
            }
            const body = await readNamespace(query, ns);
            if (nsCache.size > 200) nsCache.clear();
            nsCache.set(ns, { at: Date.now(), body });
            res.json(body);
          } catch (e) {
            logger.error(`cluster namespace ${ns}: ${(e as Error).message}`);
            res.status(502).json({ error: `Prometheus did not answer: ${(e as Error).message}` });
          }
        });
        router.get('/namespaces/:ns/workloads', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the cluster' });
            return;
          }
          const ns = req.params.ns;
          if (!NAMESPACE_NAME.test(ns)) {
            res.status(400).json({ error: 'Not a namespace name' });
            return;
          }
          if (!kc) {
            res.status(503).json({ error: 'Backstage does not run inside the cluster: the workloads cannot be read.' });
            return;
          }
          try {
            const hit = wlCache.get(ns);
            if (hit && Date.now() - hit.at < 15_000) {
              res.json(hit.body);
              return;
            }
            const body = await readWorkloads(kc, ns);
            if (wlCache.size > 200) wlCache.clear();
            wlCache.set(ns, { at: Date.now(), body });
            res.json(body);
          } catch (e) {
            logger.error(`cluster workloads ${ns}: ${(e as Error).message}`);
            res.status(502).json({ error: `The workloads could not be read: ${(e as Error).message}` });
          }
        });
        // the Kubernetes objects of a namespace, connected (tabs Kubernetes and Topology of a service); 15 s cache
        const objCache = new Map<string, { at: number; body: K8sObjects }>();
        router.get('/namespaces/:ns/objects', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the cluster' });
            return;
          }
          const ns = req.params.ns;
          if (!NAMESPACE_NAME.test(ns)) {
            res.status(400).json({ error: 'Not a namespace name' });
            return;
          }
          if (!kc) {
            res.status(503).json({ error: 'Backstage does not run inside the cluster: the objects cannot be read.' });
            return;
          }
          const hit = objCache.get(ns);
          if (hit && Date.now() - hit.at < 15_000) {
            res.json(hit.body);
            return;
          }
          const core = kc.makeApiClient(CoreV1Api);
          const apps = kc.makeApiClient(AppsV1Api);
          const batch = kc.makeApiClient(BatchV1Api);
          const net = kc.makeApiClient(NetworkingV1Api);
          const auto = kc.makeApiClient(AutoscalingV2Api);
          const kinds: Array<[string, () => Promise<unknown>]> = [
            ['deployments', () => apps.listNamespacedDeployment({ namespace: ns })],
            ['statefulsets', () => apps.listNamespacedStatefulSet({ namespace: ns })],
            ['daemonsets', () => apps.listNamespacedDaemonSet({ namespace: ns })],
            ['services', () => core.listNamespacedService({ namespace: ns })],
            ['pods', () => core.listNamespacedPod({ namespace: ns })],
            ['configmaps', () => core.listNamespacedConfigMap({ namespace: ns })],
            ['ingresses', () => net.listNamespacedIngress({ namespace: ns })],
            ['netpols', () => net.listNamespacedNetworkPolicy({ namespace: ns })],
            ['jobs', () => batch.listNamespacedJob({ namespace: ns })],
            ['cronjobs', () => batch.listNamespacedCronJob({ namespace: ns })],
            ['hpas', () => auto.listNamespacedHorizontalPodAutoscaler({ namespace: ns })],
          ];
          const lists: Record<string, Array<Record<string, unknown>>> = {};
          const errors: string[] = [];
          await Promise.all(
            kinds.map(async ([k, list]) => {
              try {
                lists[k] = items<Record<string, unknown>>(await list());
              } catch (e) {
                errors.push(`${k}: ${(e as { code?: number }).code ?? (e as Error).message}`);
              }
            }),
          );
          const body = summariseObjects(ns, lists as never, errors);
          if (objCache.size > 200) objCache.clear();
          objCache.set(ns, { at: Date.now(), body });
          res.json(body);
        });

        router.get('/zone', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in to read the zone' });
            return;
          }
          // the zone is for everybody signed in: when it is not known who asks, they get what a reader gets
          const admin = await actor(req).then(a => a.admin).catch((e: Error) => {
            logger.warn(`cluster zone: it is not known whether an administrator asks: ${e.message}`);
            return false;
          });
          if (!kc || !ownNamespace) {
            res.status(503).json({ error: 'Backstage does not run inside the cluster: the zone cannot be read.' });
            return;
          }
          try {
            const zone = await readZone();
            if (!zone) {
              res.status(404).json({ error: `The host has not published topology.json in ${zoneConfigMap} yet (opennebula: topology-publish).` });
              return;
            }
            res.json(admin ? zone : zoneForReaders(zone));
          } catch (e) {
            logger.error(`cluster zone: ${(e as Error).message}`);
            res.status(502).json({ error: `The zone could not be read: ${(e as Error).message}` });
          }
        });

        // an Argo CD application, read only (the CI/CD tab of a service): deployments, state, resources
        router.get('/apps/:app', async (req, res) => {
          try {
            await httpAuth.credentials(req, { allow: ['user'] });
          } catch {
            res.status(401).json({ error: 'Sign in' });
            return;
          }
          const app = String(req.params.app);
          if (!NAME.test(app)) {
            res.status(400).json({ error: 'app: the name of an Argo CD application' });
            return;
          }
          if (!argo) {
            res.status(503).json({ error: 'Argo CD is not configured (argocd.appLocatorMethods).' });
            return;
          }
          try {
            res.json(await argo.app(app));
          } catch (e) {
            const status = (e as { status?: number }).status === 404 ? 404 : 502;
            res.status(status).json({ error: (e as Error).message });
          }
        });

        router.get('/actions', async (req, res) => {
          try {
            const entity = typeof req.query.entity === 'string' ? req.query.entity : undefined;
            const { allowed, admin } = await actor(req, entity);
            res.json({ allowed: allowed && !!argo, groups, owners, configured: !!argo, log: admin ? actionLog.slice(0, 30) : actionLog.filter(a => entity && a.target.includes(entity.split('/').pop()!)).slice(0, 30) });
          } catch {
            res.status(401).json({ error: 'Sign in' });
          }
        });

        type Who = Awaited<ReturnType<typeof actor>>;
        const act = (
          name: string,
          run: (body: Record<string, unknown>) => { target: string; namespace?: string; app: string; go: () => Promise<void> } | string,
        ) =>
          router.post(`/actions/${name}`, async (req, res) => {
            let who: Who;
            try {
              who = await actor(req, typeof req.body?.entity === 'string' ? req.body.entity : undefined);
            } catch {
              res.status(401).json({ error: 'Sign in' });
              return;
            }
            if (!who.allowed) {
              res.status(403).json({ error: `Only ${groups.join(', ')}${owners ? ' or the owner of the service' : ''} can do this.` });
              return;
            }
            if (!argo) {
              res.status(503).json({ error: 'Argo CD is not configured (argocd.appLocatorMethods).' });
              return;
            }
            const plan = run((req.body ?? {}) as Record<string, unknown>);
            if (typeof plan === 'string') {
              res.status(400).json({ error: plan });
              return;
            }
            // an owner acts only on what belongs to their entity: its namespace, its Argo CD application
            if (!who.admin && who.owned) {
              const mine = plan.namespace ? plan.namespace === who.owned.namespace : plan.app === who.owned.app;
              if (!mine) {
                res.status(403).json({ error: 'As its owner you can act only on the namespace and application of your service.' });
                return;
              }
            }
            try {
              await plan.go();
              record({ at: new Date().toISOString(), user: who.user, action: name, target: plan.target, result: 'done' });
              res.json({ ok: true });
            } catch (e) {
              record({ at: new Date().toISOString(), user: who.user, action: name, target: plan.target, result: 'failed', message: (e as Error).message });
              res.status(502).json({ error: (e as Error).message });
            }
          });
        act('sync', b => {
          const app = String(b.app ?? '');
          if (!NAME.test(app)) return 'app: the name of an Argo CD application';
          return { target: app, app, go: () => argo!.sync(app) };
        });
        act('restart', b => {
          const [app, namespace, kind, name] = [b.app, b.namespace, b.kind, b.name].map(v => String(v ?? ''));
          if (!NAME.test(app) || !NAMESPACE_NAME.test(namespace) || !NAME.test(name)) return 'app, namespace and name are names';
          if (!(WORKLOAD_KINDS as readonly string[]).includes(kind)) return `kind is one of ${WORKLOAD_KINDS.join(', ')}`;
          return { target: `${kind} ${namespace}/${name} (${app})`, namespace, app, go: () => argo!.restart(app, namespace, kind, name) };
        });

        router.get('/zone/vms', async (req, res) => {
          try {
            const { admin } = await actor(req);
            const [{ policy, vms }, states, pulls, merged] = await Promise.all([readRequests(), readWorkspaces(), pullsOf(vmRepo), mergedOf(vmRepo)]);
            res.json({
              policy,
              allowed: admin,
              pulls: pulls.filter(p => p.branch.startsWith('console/vm-')),
              merged: merged.filter(p => p.branch.startsWith('console/vm-')),
              admins,
              vms: vms.map(({ sha: _sha, file: _file, ...v }) => ({ ...v, state: states.get(`vm-${v.zone}-${v.program}-${v.name}`) })),
            });
          } catch (e) {
            res.status(502).json({ error: (e as Error).message });
          }
        });
        router.get('/infra', async (req, res) => {
          try {
            const { admin } = await actor(req);
            const [pulls, merged, clusters, servers, configs] = await Promise.all([pullsOf(infraRepo), mergedOf(infraRepo), readClusterFiles().catch(() => []), readServerFiles().catch(() => undefined), readConfigs().catch(() => undefined)]);
            res.json({ allowed: admin, writable: !refusal, serversKnown: !!servers, admins, repo: config.getOptionalString('console.infra.repo') ?? 'javivillar/opennebula', pulls, merged, clusters: clusters.map(({ sha: _s, file: _f, ...c }) => c), servers: withFingerprints((servers ?? []).map(({ sha, file: _f, ...c }) => ({ ...c, rev: sha }))), ...(configs ? { serverConfigs: [
              ...configs.backup.map(c => ({ zone: c.zone, program: c.program, component: c.component, rev: c.sha, digest: c.digest, readable: !!c.doc, copies: c.doc?.copies, buckets: c.doc?.buckets })),
              ...configs.ca.map(c => ({ zone: c.zone, program: c.program, component: c.component, rev: c.sha, digest: c.digest, readable: !!c.doc, defaultDays: c.doc?.default_days, maxDays: c.doc?.max_days, extraNames: c.doc?.extra_names })),
            ] } : {}) });
          } catch (e) {
            res.status(502).json({ error: (e as Error).message });
          }
        });

        router.get('/infra/portal', async (req, res) => {
          try {
            await actor(req);
            res.json(await readPortals(await readZone(), vmRepo, portalListOf));
          } catch (e) {
            res.status(502).json({ error: (e as Error).message });
          }
        });

        /** What backstage-admin may change from the console: run() answers the outcome, the reason it is refused, or that with its details. */
        type Outcome = { message: string; pull?: { number: number; url: string } };
        type Refusal = { error: string; status?: number };
        const asText = (v: unknown) => {
          try {
            return String(v);
          } catch {
            return ''; // an object of the browser that cannot be a text
          }
        };
        const adminAction = (path: string, what: string, run: (b: Record<string, string>, user: string, raw: Record<string, unknown>) => Promise<Outcome | Refusal | string>) =>
          router.post(path, async (req, res) => {
            let who: Awaited<ReturnType<typeof actor>>;
            try {
              who = await actor(req);
            } catch {
              res.status(401).json({ error: 'Sign in' });
              return;
            }
            if (!who.admin) {
              res.status(403).json({ error: `Only ${groups.join(', ')} can ${what}.` });
              return;
            }
            try {
              const body = Object.fromEntries(Object.entries(req.body ?? {}).map(([k, v]) => [k, asText(v)]));
              const out = await run(body, who.user, req.body ?? {});
              if (typeof out === 'string') {
                res.status(400).json({ error: out });
                return;
              }
              if ('error' in out) {
                const { status = 400, ...why } = out;
                res.status(status).json(why);
                return;
              }
              record({ at: new Date().toISOString(), user: who.user, action: what, target: out.message, result: 'done', ...(out.pull ? { message: `pull request #${out.pull.number}` } : {}) });
              res.json({ ok: true, ...out });
            } catch (e) {
              res.status(e instanceof ReadOnlyError ? e.status : 502).json({ error: (e as Error).message });
            }
          });
        const body = askedText;

        adminAction('/zone/vms', 'create or delete VMs', async (b, user) => {
          const [{ policy, vms }, pulls] = await Promise.all([readRequests(), pullsOf(vmRepo)]);
          const asked = (name: string) => pulls.some(p => p.branch.startsWith(`console/vm-new-${b.zone}-${b.program}-${name}-`));
          // a component of the interconnection: fixed image, its own cpu, memory and disk, a name given here
          if (b.component) {
            const c: ComponentRequest = { zone: b.zone, program: b.program, component: b.component, ...(b.traffic ? { traffic: b.traffic } : {}), cpu: Number(b.cpu), memory_mb: Number(b.memory_mb), disk_gb: Number(b.disk_gb) };
            const no = refuseComponent(policy, vms, c, await zonePrograms());
            if (no) return no;
            const base = `${c.component}${c.traffic ? `-${c.traffic}` : ''}`;
            // names in git, and the ones of the open pull requests (console/vm-new-<zone>-<program>-<name>-<time>)
            const inPulls = pulls.flatMap(p => p.branch.match(new RegExp(`^console/vm-new-${c.zone}-${c.program}-(${base}-\\d+)-[0-9a-z]+$`))?.[1] ?? []);
            if (policy.components?.[c.component]?.one_per_zone && inPulls.length) return `There is already a pull request for the ${c.component} of ${c.zone}: one per zone.`;
            const name = componentName([...vms.filter(x => x.zone === c.zone && x.program === c.program).map(x => x.name), ...inPulls], c.component, c.traffic);
            const v: VmRequest = { zone: c.zone, program: c.program, name, component: c.component, ...(c.traffic ? { traffic: c.traffic } : {}), cpu: c.cpu, memory_mb: c.memory_mb, disk_gb: c.disk_gb, requested_by: user, requested_at: new Date().toISOString() };
            const message = `console: create component ${name} in ${v.zone}/${v.program} (${policy.components?.[c.component]?.image ?? c.component}, ${c.cpu} vCPU, ${c.memory_mb} MB, ${c.disk_gb} GB)`;
            const pull = await vmRepo.pullRequest(`vm-new-${vmFileName(v).replace(/\.json$/, '')}`, message, `${body(v, user)}\nOnce merged, Argo CD and Crossplane create the VM from the fixed image of the component, on the public network of ${v.zone}/${v.program}.\n`, [{ path: `${vmChart}/vms/${vmFileName(v)}`, text: `${JSON.stringify(v, null, 2)}\n` }]);
            return { message, pull };
          }
          const v: VmRequest = { zone: b.zone, program: b.program, name: b.name, size: b.size, image: b.image, requested_by: user, requested_at: new Date().toISOString() };
          const no = refuse(policy, vms, v, await zonePrograms());
          if (no) return no;
          if (asked(v.name)) return `There is already a pull request for VM ${v.name}.`;
          const message = `console: create VM ${v.name} in ${v.zone}/${v.program} (${v.size}, ${v.image})`;
          const pull = await vmRepo.pullRequest(`vm-new-${vmFileName(v).replace(/\.json$/, '')}`, message, body(v, user), [{ path: `${vmChart}/vms/${vmFileName(v)}`, text: `${JSON.stringify(v, null, 2)}\n` }]);
          return { message, pull };
        });
        adminAction('/zone/vms/delete', 'create or delete VMs', async (b, user) => {
          const { vms } = await readRequests();
          const v = vms.find(x => x.zone === b.zone && x.program === b.program && x.name === b.name);
          if (!v) return `There is no VM ${b.name} in ${b.zone}/${b.program}.`;
          const message = `console: delete VM ${v.name} in ${v.zone}/${v.program}`;
          const pull = await vmRepo.pullRequest(`vm-del-${vmFileName(v).replace(/\.json$/, '')}`, message, body({ zone: v.zone, program: v.program, name: v.name }, user), [{ path: v.file, text: null }]);
          return { message, pull };
        });

        adminAction('/infra/segregations', 'create network segregations', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const [toml, pulls] = await Promise.all([infraRepo.get(`${infraDir}/network.toml`), pullsOf(infraRepo)]);
          const out = addSegregation(toml.text, view, b.zone, b.program ?? '', b.kind || 'programme', (b as Record<string, unknown>).test === true);
          if (typeof out === 'string') return out;
          const id = `${b.zone}/${out.program}`;
          const slug = `seg-${b.zone}-${out.program}`;
          if (pulls.some(p => p.branch.startsWith(`console/${slug}-`))) return `There is already a pull request for ${id}.`;
          const message = `console: new ${out.test ? 'test ' : ''}segregation ${id} (n=${out.n}${out.kind === 'programme' ? '' : `, ${out.kind} zone`}${out.enabled ? `, enables zone ${b.zone}` : ''})${out.also.length ? ` + ${out.also.join(', ')}` : ''}`;
          const where = view.catalog?.find(c => c.name === b.zone);
          const networks = segregationNetworks(b.zone, out.program, out.n, out.kind, { block: where?.block, vlanBase: where?.vlanBase }).map(x => x.name);
          const fields = { zone: b.zone, program: out.program, kind: out.kind, ...(out.test ? { test: true } : {}), n: out.n, enablesZone: out.enabled, ...(out.common !== undefined ? { common: { name: 'common', n: out.common } } : {}), networks, exceptions: out.exceptions.map(e => `${e.from} -> ${e.to} ${e.protocol} ${e.ports}`) };
          const pull = await infraRepo.pullRequest(slug, message, `${body(fields, user)}\n${segregationPullText(b.zone, out, { block: where?.block, vlanBase: where?.vlanBase })}`,
            [{ path: `${infraDir}/network.toml`, text: out.text }]);
          return { message, pull };
        });

        adminAction('/infra/segregations/delete', 'remove network segregations', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const [toml, pulls, files, vms] = await Promise.all([infraRepo.get(`${infraDir}/network.toml`), pullsOf(infraRepo), readClusterFiles(), readRequests()]);
          const slug = `segdel-${b.zone}-${b.program}`;
          if (pulls.some(p => p.branch.startsWith(`console/${slug}-`))) return `There is already a pull request removing ${b.zone}/${b.program}.`;
          const vmCount = vms.vms.filter(v => v.zone === b.zone && v.program === b.program).length;
          const out = removeSegregation(toml.text, view, files, vmCount, admins, b.zone, b.program);
          if (typeof out === 'string') return out;
          const message = `console: remove segregation ${b.zone}/${b.program} and the exceptions that name it`;
          const pull = await infraRepo.pullRequest(slug, message, `${body({ zone: b.zone, program: b.program }, user)}\nOnce merged, the host destroys its networks, security groups, group and VDC within 5 minutes (configuration.py reconcile → destroy). Every exception from or to ${b.zone}/${b.program} leaves network.toml with it.\n`,
            [{ path: `${infraDir}/network.toml`, text: out.text }]);
          return { message, pull };
        });

        adminAction('/infra/clusters/delete', 'delete Kubernetes clusters', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const [files, pulls] = await Promise.all([readClusterFiles(), pullsOf(infraRepo)]);
          const slug = `clusterdel-${b.zone}-${b.program}`;
          if (pulls.some(p => p.branch.startsWith(`console/${slug}-`))) return `There is already a pull request deleting the cluster of ${b.zone}/${b.program}.`;
          const current = files.find(f => f.zone === b.zone && f.program === b.program);
          const out = deleteCluster(view, current, admins, b.zone, b.program, user);
          if (typeof out === 'string') return out;
          const { file: _f, sha: _s, ...clean } = out as ClusterFile & { file?: string; sha?: string };
          const message = `console: delete the cluster of ${b.zone}/${b.program}`;
          const pull = await infraRepo.pullRequest(slug, message, `${body(clean, user)}\nOnce merged, the host destroys the cluster within 5 minutes (configuration.py reconcile → cluster-destroy): its VMs and their disks. The segregation stays.\n`,
            [{ path: `${infraDir}/clusters/${clusterFileName(b.zone, b.program)}`, text: `${JSON.stringify(clean, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/actions', 'stop, start or restart VMs and clusters', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const { vms } = await readRequests();
          const out = actionRequest(view, admins, vms, { kind: b.kind, zone: b.zone, program: b.program, vm: b.vm || undefined }, user);
          if (typeof out === 'string') return out;
          const message = `console: ${out.body.kind} ${b.zone}/${b.program}${b.vm ? ` ${b.vm}` : ''}`;
          await infraRepo.put(`${infraDir}/actions/${out.file}`, `${JSON.stringify(out.body, null, 2)}\n`, `${message} (by ${user})`);
          return { message };
        });

        adminAction('/infra/clusters', 'create Kubernetes clusters', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const workers = b.workers === undefined || b.workers === '' ? undefined : Number(b.workers);
          const masters = b.masters === undefined || b.masters === '' ? undefined : Number(b.masters);
          const [files, pulls] = await Promise.all([readClusterFiles(), pullsOf(infraRepo)]);
          const nodeImage = typeof b.node_image === 'string' && b.node_image ? b.node_image : undefined;
          const no = refuseCluster(view, files, { zone: b.zone, program: b.program, profile: b.profile, workers, masters, nodeImage });
          if (no) return no;
          const slug = `cluster-${b.zone}-${b.program}`;
          if (pulls.some(p => p.branch.startsWith(`console/${slug}-`))) return `There is already a pull request for a cluster in ${b.zone}/${b.program}.`;
          const file: ClusterFile = { zone: b.zone, program: b.program, profile: b.profile, ...(nodeImage ? { node_image: nodeImage } : {}), ...(workers !== undefined ? { workers } : {}), ...(masters !== undefined ? { masters } : {}), requested_by: user, requested_at: new Date().toISOString() };
          const message = `console: new cluster in ${b.zone}/${b.program} (profile ${b.profile}${nodeImage ? `, image ${nodeImage}` : ''})`;
          const pull = await infraRepo.pullRequest(slug, message, `${body(file, user)}\nOnce merged, the host creates it within 5 minutes (configuration.py reconcile → cluster-create).\n`,
            [{ path: `${infraDir}/clusters/${clusterFileName(b.zone, b.program)}`, text: `${JSON.stringify(file, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/servers', 'create cluster servers', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const [files, pulls] = await Promise.all([readServerFiles(), pullsOf(infraRepo)]);
          // adminAction hands every field as text: the sizes are numbers in the file
          const vault = typeof b.vault === 'string' && b.vault ? b.vault : undefined;
          // the two lists of a jump server come as JSON text
          const lists = jumpListsOf(b);
          if (typeof lists === 'string') return lists;
          const req = { zone: b.zone, program: b.program, kind: b.kind, cpu: Number(b.cpu), memory_mb: Number(b.memory_mb), data_gb: Number(b.data_gb), ...(vault ? { vault } : {}), ...lists };
          const no = refuseServer(view, files, pulls, req);
          if (no) return no;
          const file: ServerFile = { ...req, kind: req.kind as ServerFile['kind'], requested_by: user, requested_at: new Date().toISOString() };
          const message = serverMessage(file);
          const pull = await infraRepo.pullRequest(serverSlug(file.zone, file.program, file.kind), message, `${body(file, user)}\n${serverPullText(view, file)}`,
            [{ path: `${infraDir}/servers/${serverFileName(file.zone, file.program, file.kind)}`, text: `${JSON.stringify(file, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/servers/jump', 'change jump servers', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const lists = jumpListsOf(b);
          if (typeof lists === 'string') return lists;
          const [files, pulls] = await Promise.all([readServerFiles(), pullsOf(infraRepo)]);
          const current = files.find(f => f.zone === b.zone && f.program === b.program && f.kind === 'jump');
          const out = changeJump(view, files, pulls, { zone: b.zone, program: b.program, ...lists, base: b.base ?? '' }, user);
          if (typeof out === 'string') return out;
          const message = jumpMessage(out);
          const pull = await infraRepo.pullRequest(jumpSetSlug(b.zone, b.program), message, `${body(jumpFields(out), user)}\n${jumpPullText(current, out)}`,
            [{ path: `${infraDir}/servers/${serverFileName(b.zone, b.program, 'jump')}`, text: `${JSON.stringify(out, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/servers/backup', 'change backup servers', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const asked = backupAsked(b);
          if (typeof asked === 'string') return asked;
          const [{ backup: files }, pulls] = await Promise.all([readConfigs(), pullsOf(infraRepo)]);
          const out = changeBackup(view, files, pulls, { zone: b.zone, program: b.program, ...asked, base: b.base ?? '' }, user);
          if (typeof out === 'string') return out;
          const before = files.find(f => f.zone === out.zone && f.program === out.program);
          const state = view.zones.find(z => z.name === out.zone)!.programs.find(p => p.name === out.program)!.servers!.backup!.config!;
          const message = backupMessage(before, out, state);
          const pull = await infraRepo.pullRequest(backupSetSlug(out.zone, out.program), message, `${body(out, user)}\n${backupPullText(before, out, state)}`,
            [{ path: `${infraDir}/${configFileName(out.zone, out.program)}`, text: `${JSON.stringify(out, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/servers/ca', 'change the certificates of clusters', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const asked = caAsked(b);
          if (typeof asked === 'string') return asked;
          const [{ ca: files }, pulls] = await Promise.all([readConfigs(), pullsOf(infraRepo)]);
          const out = changeCa(view, files, pulls, { zone: b.zone, program: b.program, ...asked, base: b.base ?? '' }, user);
          if (typeof out === 'string') return out;
          const before = files.find(f => f.zone === out.zone && f.program === out.program);
          const state = view.zones.find(z => z.name === out.zone)!.programs.find(p => p.name === out.program)!.servers!.core!.ca!;
          const message = caMessage(before, out, state);
          const pull = await infraRepo.pullRequest(caSetSlug(out.zone, out.program), message, `${body(out, user)}\n${caPullText(before, out, state)}`,
            [{ path: `${infraDir}/${caFileName(out.zone, out.program)}`, text: `${JSON.stringify(out, null, 2)}\n` }]);
          return { message, pull };
        });

        adminAction('/infra/servers/delete', 'delete cluster servers', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const [files, clusters, pulls] = await Promise.all([readServerFiles(), readClusterFiles(), pullsOf(infraRepo)]);
          const current = files.find(f => f.zone === b.zone && f.program === b.program && f.kind === b.kind);
          const out = deleteServer(view, current, b.zone, b.program, b.kind, user, clusters, pulls);
          if (typeof out === 'string') return out;
          const { file: _f, sha: _s, ...clean } = out as ServerFile & { file?: string; sha?: string };
          const message = serverDeleteMessage(clean);
          const pull = await infraRepo.pullRequest(serverSlug(b.zone, b.program, clean.kind, true), message, `${body(clean, user)}\n${serverDeletePullText(clean)}`,
            [{ path: `${infraDir}/servers/${serverFileName(b.zone, b.program, clean.kind)}`, text: `${JSON.stringify(clean, null, 2)}\n` }]);
          return { message, pull };
        });

        router.get('/infra/mailboxes', async (req, res) => {
          res.set('Cache-Control', 'no-store');
          let admin: boolean;
          try {
            ({ admin } = await actor(req));
          } catch {
            res.status(401).json({ error: 'Sign in to read the mailboxes' });
            return;
          }
          const notKnown = (e: Error) => {
            logger.warn(`cluster: mailboxes: ${e.message}`);
            return undefined;
          };
          const [read, pulls] = await Promise.all([mailboxes.read(admin).catch(notKnown), mailboxes.pulls().catch(notKnown)]);
          res.json({ mailboxes: read ?? [], known: !!read, writable: !refusal, allowed: admin, pulls: pulls ?? [], pullsKnown: !!pulls });
        });
        /** What is seen of one mailbox: only of one that is in git, and of a programme that is in it. */
        const ofMailbox = (
          what: string,
          run: (ask: NonNullable<ReturnType<typeof askedMailbox>>, box: NonNullable<Awaited<ReturnType<typeof mailboxes.box>>>, admin: boolean) => Promise<object>,
          adminOnly = false,
          /** the answer when git cannot be read, instead of an error */
          notRead?: object,
          /** the answer when git has no file of it, for a landing of the zone; undefined: there is none either */
          noFiles?: (ask: NonNullable<ReturnType<typeof askedMailbox>>) => Promise<object | undefined>,
        ) =>
          router.get(`/infra/mailboxes/:zone/:program/${what}`, async (req, res) => {
            const no = (status: number, error: string) => {
              res.status(status).json({ error });
            };
            res.set('Cache-Control', 'no-store');
            let admin: boolean;
            try {
              ({ admin } = await actor(req));
            } catch {
              no(401, 'Sign in to read the mailboxes');
              return;
            }
            if (adminOnly && !admin) {
              no(403, `Only ${groups.join(', ')} can see the ${what} of a mailbox.`);
              return;
            }
            const ask = askedMailbox(req.params, req.query);
            // the records are of one programme: there is no list of all
            if (!ask || (adminOnly && !ask.programme)) {
              no(400, 'Ask for a zone, its landing, a programme and 1 or 7 days.');
              return;
            }
            try {
              const box = await mailboxes.box(ask.zone, ask.program);
              if (!box) {
                const left = await noFiles?.(ask);
                if (left) res.json(left);
                else no(404, 'There is no such mailbox.');
              }
              else if (ask.programme && !box.programmes.includes(ask.programme)) no(404, 'There is no such programme in this mailbox.');
              else res.json(await run(ask, box, admin));
            } catch (e) {
              logger.warn(`cluster: mailboxes: ${(e as Error).message}`);
              if (notRead) res.json(notRead);
              else no(502, 'The files of the mailboxes cannot be read now: try again later.');
            }
          });
        ofMailbox('history', ({ zone, program }): Promise<MailboxHistory> => mailboxes.history(zone, program), false, { known: false }, async ({ zone, program }) => {
          // all its files may have been deleted: what they were is still in git, and is the way back
          const zones = (await readZone().catch(() => undefined))?.zones;
          if (zones && !zones.find(z => z.name === zone)?.programs.some(p => p.name === program)) return undefined;
          const past = await mailboxes.history(zone, program);
          return past.known && !past.versions.length ? undefined : past;
        });
        router.get('/infra/mailboxes/:zone/:program/history/:sha', async (req, res) => {
          res.set('Cache-Control', 'no-store');
          let admin: boolean;
          try {
            ({ admin } = await actor(req));
          } catch {
            res.status(401).json({ error: 'Sign in to read the mailboxes' });
            return;
          }
          if (!admin) {
            res.status(403).json({ error: `Only ${groups.join(', ')} can change SFTP mailboxes.` });
            return;
          }
          try {
            const { zone, program, sha } = req.params;
            const out = await mailboxes.preview({ zone, program, part: req.query.part, commit: sha });
            if ('error' in out) {
              const { status = 400, ...why } = out;
              res.status(status).json(why);
            } else res.json(out);
          } catch (e) {
            res.status(e instanceof ReadOnlyError ? e.status : 502).json({ error: (e as Error).message });
          }
        });
        const activity = sharedActivity();
        ofMailbox('activity', async ({ zone, programme, days }, { vm, programmes }, admin): Promise<Activity> => {
          const search = wazuhReader(config, zone, logger);
          if (!search) return { known: false, why: 'not-configured' };
          if (!vm) throw new Error(`no file of the mailbox of ${zone} says its name`);
          try {
            const seen = await activity(search, { vm, programmes, programme, days });
            return admin ? seen : withoutNames(seen);
          } catch (e) {
            // the reader has said the ones of its own
            if (!(e instanceof WazuhError)) logger.warn(`cluster: mailboxes: ${(e as Error).message}`);
            return { known: false, why: 'unreachable' };
          }
        });
        ofMailbox('records', async ({ zone, programme }): Promise<Records> => {
          const namespace = ownNamespace;
          const read = kc && namespace ? (name: string) => kc!.makeApiClient(CoreV1Api).readNamespacedSecret({ name, namespace }) : undefined;
          const records = await mailboxRecords(read, zone, programme!);
          if (!records.known && records.why !== 'none') logger.warn(`cluster: mailboxes: the records of ${zone}/${programme}: ${records.why}`);
          return records;
        }, true);
        adminAction('/infra/mailboxes', 'change SFTP mailboxes', (_b, user, raw) => mailboxes.change(raw, user));
        adminAction('/infra/mailboxes/restore', 'change SFTP mailboxes', (_b, user, raw) => mailboxes.restore(raw, user));

        adminAction('/infra/portal', 'install the portal of a cluster', async (b, user, raw) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const out = await askPortal(view, admins, vmRepo, portalListOf, { zone: b.zone, program: b.program, apps: raw.apps }, user);
          if (typeof out === 'string') return out;
          const pull = await out.repo.pullRequest(out.slug, out.message, `${body(out.fields, user)}\n${out.text}`, [out.change]);
          return { message: out.message, pull };
        });

        adminAction('/infra/clusters/scale', 'scale Kubernetes clusters', async (b, user) => {
          const view = await readZone();
          if (!view) return 'The host has not published the topology yet.';
          const files = await readClusterFiles();
          const current = files.find(f => f.zone === b.zone && f.program === b.program);
          const out = scaleCluster(view, current, { zone: b.zone, program: b.program, workers: Number(b.workers), storage: Number(b.storage), ...(b.masters ? { masters: Number(b.masters) } : {}) }, user);
          if (typeof out === 'string') return out;
          const message = `console: scale cluster ${b.zone}/${b.program} to ${out.masters !== undefined ? `${out.masters} masters, ` : ''}${out.workers} workers, ${out.storage} storage`;
          const { file: _f, sha, ...clean } = { ...(current ?? {}), ...out } as ClusterFile & { file?: string; sha?: string };
          await infraRepo.put(`${infraDir}/clusters/${clusterFileName(b.zone, b.program)}`, `${JSON.stringify(clean, null, 2)}\n`, `${message} (by ${user})`, sha);
          return { message };
        });

        httpRouter.use(router);
      },
    });
  },
});
