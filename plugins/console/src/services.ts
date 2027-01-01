import type { SvgIconComponent } from '@mui/icons-material';
import AppsIcon from '@mui/icons-material/Apps';
import { LAYERS, type Layer } from './layers';
import { NAV_ICONS } from './navIcons';
import type { ConsoleClassicPage } from './pages';
import type { PortalApp, PortalGroup, PortalLink } from './portalApps';

/**
 * The services of the three consoles: the one list of what the menus show. The Services panel, the
 * favourites and the search read it. A new page of the console is added here.
 */
export type Entry = { to: string; label: string; hint?: string; icon?: string };
export type Service = {
  id: string;
  console: Layer;
  category: string;
  label: string;
  what: string;
  icon: SvgIconComponent;
  entries: Entry[];
  /** detail paths that belong to the service without being an entry of its menu */
  also: string[];
};
export type ServiceInput = {
  pages: ConsoleClassicPage[];
  apps: PortalApp[];
  links: PortalLink[];
  canOpen: (path: string) => boolean;
  t: (key: string) => string;
  has: (key: string) => boolean;
  /** shown in the frame of another console: no Platform, it belongs to the outer one */
  embedded?: boolean;
};

/** An entry: a path under /console and the key of its label; or something that comes from the app or the configuration. */
type Item = [path: string, key: string] | { page: string } | { layer: 'assistants' | 'managers' } | { links: PortalGroup } | { apps: PortalGroup };
type Def = { id: string; console: Layer; category: string; icon: string; items: Item[]; also?: string[] };

const DEFS: Def[] = [
  { id: 'vms', console: 'infra', category: 'cat.compute', icon: 'infrastructure/vms', items: [['infrastructure/vms', 'nav.vms'], ['infrastructure/templates', 'nav.templates']], also: ['infrastructure/vm'] },
  { id: 'clusters', console: 'infra', category: 'cat.compute', icon: 'clusters', items: [['clusters', 'nav.k8sClusters'], ['infrastructure/servers', 'nav.clusterServers'], ['infrastructure/servers-admin', 'nav.serversAdmin']], also: ['infrastructure/clusters'] },
  { id: 'zones', console: 'infra', category: 'cat.network', icon: 'infrastructure/platform', items: [['infrastructure/platform', 'nav.zonesSegregations'], ['infrastructure/networks', 'nav.networks'], ['infrastructure/security-groups', 'nav.securityGroups']] },
  { id: 'interconnection', console: 'infra', category: 'cat.network', icon: 'infrastructure/interconnection', items: [['infrastructure/interconnection', 'nav.interconnection'], ['infrastructure/gateways', 'nav.gateways']], also: ['infrastructure/mailboxes'] },
  { id: 'zone-storage', console: 'infra', category: 'cat.storage', icon: 'infrastructure/storage', items: [['infrastructure/storage', 'nav.zoneStorage']] },
  { id: 'platform-status', console: 'infra', category: 'cat.governance', icon: 'infrastructure/overview', items: [['infrastructure/overview', 'nav.overview'], ['infrastructure', 'nav.infrastructure']] },
  { id: 'marketplace', console: 'infra', category: 'cat.governance', icon: 'infrastructure/marketplace', items: [['infrastructure/marketplace', 'nav.marketplace']] },
  { id: 'programmes', console: 'infra', category: 'cat.governance', icon: 'infrastructure/programmes', items: [['infrastructure/programmes', 'nav.programmes']] },
  { id: 'platform-changes', console: 'infra', category: 'cat.governance', icon: 'infrastructure/changes', items: [['infrastructure/changes', 'nav.changeRegister']] },

  { id: 'cluster-status', console: 'cluster', category: 'cat.workloads', icon: 'cluster', items: [['cluster', 'nav.overview'], ['your-clusters', 'nav.yourClusters']], also: ['clusters/'] },
  { id: 'applications', console: 'cluster', category: 'cat.workloads', icon: 'applications', items: [['applications', 'nav.applications']], also: ['namespaces'] },
  { id: 'scaling', console: 'cluster', category: 'cat.workloads', icon: 'cluster/scale', items: [['cluster/scale', 'nav.scale']] },
  { id: 'cluster-network', console: 'cluster', category: 'cat.netData', icon: 'network', items: [['network', 'nav.network']] },
  { id: 'volumes', console: 'cluster', category: 'cat.netData', icon: 'storage', items: [['storage', 'nav.storage']] },
  { id: 'cis', console: 'cluster', category: 'cat.security', icon: 'cis-cluster', items: [['cis-cluster', 'nav.cisCluster'], { page: 'cis-nodes' }] },
  { id: 'cluster-servers', console: 'cluster', category: 'cat.security', icon: 'cluster/servers', items: [['cluster/servers', 'nav.clusterOwnServers']] },
  { id: 'images', console: 'cluster', category: 'cat.security', icon: 'images', items: [{ page: 'images' }] },
  { id: 'cluster-changes', console: 'cluster', category: 'cat.governance', icon: 'cluster/changes', items: [['cluster/changes', 'nav.changeRegister']] },

  { id: 'catalogue', console: 'portal', category: 'cat.applications', icon: '', items: [['', 'nav.catalogue'], { page: 'apis' }, { page: 'docs' }, { page: 'dependencies' }], also: ['entity'] },
  {
    id: 'development', console: 'portal', category: 'cat.applications', icon: 'developer-assistant',
    items: [{ page: 'create' }, ['frameworks', 'nav.frameworks'], ['heatmap', 'nav.heatmap'], ['development/python-framework-app', 'nav.newPython'], ['development/spring-framework-app', 'nav.newSpring'], ['new-framework', 'nav.newFramework']],
  },
  { id: 'paas', console: 'portal', category: 'cat.applications', icon: 'paas', items: [['paas', 'nav.paas'], ['paas/new', 'nav.paasNew']] },
  { id: 'ide', console: 'portal', category: 'cat.applications', icon: 'ide', items: [['ide', 'nav.ide']] },
  { id: 'assistants', console: 'portal', category: 'cat.applications', icon: 'assistants', items: [{ layer: 'assistants' }] },
  {
    id: 'business', console: 'portal', category: 'cat.businessGroup', icon: 'business-map',
    items: [['business-map', 'nav.businessMap'], ['data-continuity', 'nav.dataContinuity'], ['continuity', 'nav.digitalContinuity'], ['continuity-navigator', 'nav.continuityNavigator'], { apps: 'business' }],
  },
  { id: 'finops', console: 'portal', category: 'cat.businessGroup', icon: 'costs', items: [{ page: 'costs' }, { page: 'quality' }, ['prices', 'nav.prices']] },
  { id: 'support', console: 'portal', category: 'cat.operation', icon: 'app/support', items: [{ links: 'support' }, ['changes', 'nav.changeRegister'], ['monitoring', 'nav.monitoring'], ['resolution-groups', 'nav.resolutionGroups']], also: ['app'] },
  { id: 'service-management', console: 'portal', category: 'cat.operation', icon: 'manage', items: [['manage', 'nav.allServices'], { layer: 'managers' }] },
  { id: 'compliance', console: 'portal', category: 'cat.control', icon: 'control-evidence', items: [{ apps: 'compliance' }] },
  {
    id: 'administration', console: 'portal', category: 'cat.control', icon: 'access-administration',
    items: [['access-administration', 'nav.accessAdmin'], ['access-requests', 'nav.accessRequests'], ['control-evidence', 'nav.controlEvidence'], ['roles-permissions', 'nav.rolesPermissions']],
  },
];

/** Where a page of the app goes when no service names it, so a new one is never lost. */
const DEFAULT_OF: Record<ConsoleClassicPage['layer'], string> = { portal: 'catalogue', cluster: 'cluster-status', assistants: 'assistants', managers: 'service-management' };
const nameOf = (i: Item): string[] => {
  if (Array.isArray(i)) return [i[0]];
  return 'page' in i ? [i.page] : [];
};
const NAMED = new Set(DEFS.flatMap(d => d.items.flatMap(nameOf)));

/** What the favourites hold until the person changes a star. */
export const DEFAULT_FAVOURITES = ['vms', 'clusters', 'zones', 'cluster-status', 'applications', 'volumes', 'catalogue', 'finops', 'support'];

/** Other words a service is found by: products and what people call it. */
export const ALIASES: Record<string, string[]> = {
  vms: ['vm', 'servidor virtual', 'opennebula', 'instance', 'instancia'],
  clusters: ['k8s', 'oneke', 'rke2'],
  zones: ['vlan', 'vnet', 'firewall', 'segregation'],
  interconnection: ['apisix', 'coraza', 'waf', 'gateway', 'pasarela', 'sftpgo', 'kafka', 'clamav', 'landing', 'mailbox', 'buzón'],
  'zone-storage': ['disk', 'disco', 'datastore', 'backup'],
  applications: ['argo cd', 'argocd', 'namespace', 'helm'],
  scaling: ['worker', 'master'],
  'cluster-network': ['ingress', 'traefik', 'calico', 'certificate', 'certificado', 'tls'],
  volumes: ['longhorn', 'pvc', 'disk', 'disco'],
  'cluster-servers': ['jump', 'salto', 'bastion', 'backup', 'core', 'operator', 'operador'],
  cis: ['kube-bench', 'hardening', 'bastionado'],
  images: ['harbor', 'registry', 'registro'],
  development: ['template', 'plantilla', 'scaffolder', 'daas'],
  paas: ['paas', 'namespace', 'harbor', 'kustomize', 'helm'],
  ide: ['eclipse che', 'vscode', 'editor'],
  assistants: ['claude', 'ai', 'ia', 'chat'],
  business: ['bpmn', 'recovery', 'recuperación', 'backup', 'copia'],
  finops: ['opencost', 'budget', 'gasto'],
  support: ['ticket', 'grafana', 'logs'],
  'service-management': ['keycloak', 'gravitee', 'datahub', 'superset', 'grafana', 'operaton', 'camunda', 'seaweedfs', 's3', 'alfresco', 'activepieces'],
  administration: ['permission', 'permiso', 'user', 'usuario', 'group', 'grupo'],
};

/** What people do often, as links to forms that exist. home: the console whose home page offers it. */
export const ACTIONS: Array<{ key: string; to: string; home?: Layer }> = [
  { key: 'act.segregation', to: '/console/infrastructure/marketplace?tab=segregations', home: 'infra' },
  { key: 'act.server', to: '/console/infrastructure/marketplace?tab=servers', home: 'infra' },
  { key: 'act.cluster', to: '/console/infrastructure/marketplace?tab=clusters', home: 'infra' },
  { key: 'act.component', to: '/console/infrastructure/marketplace?tab=components', home: 'infra' },
  { key: 'act.scale', to: '/console/cluster/scale', home: 'cluster' },
  { key: 'act.python', to: '/console/development/python-framework-app', home: 'portal' },
  { key: 'act.spring', to: '/console/development/spring-framework-app', home: 'portal' },
  { key: 'act.incident', to: '/console/app/support' },
  { key: 'act.access', to: '/console/access-requests' },
];

const abs = (p: string) => (p ? `/console/${p}` : '/console');

/** The services this person can use, with their entries, in the order of the panel. */
export function buildServices({ pages, apps, links, canOpen, t, has, embedded }: ServiceInput): Service[] {
  const pageEntry = (p: ConsoleClassicPage): Entry => ({
    to: abs(p.layer === 'managers' ? `manage/${p.id}` : p.id),
    label: has(`page.${p.id}`) ? t(`page.${p.id}`) : p.title,
    hint: p.product,
  });
  const appEntry = (a: PortalApp | PortalLink): Entry => ({ to: abs(`app/${a.application}`), label: a.label, hint: a.hint, icon: a.icon });
  const entriesOf = (i: Item): Entry[] => {
    if (Array.isArray(i)) return [{ to: abs(i[0]), label: t(i[1]), hint: has(`${i[1]}.hint`) ? t(`${i[1]}.hint`) : undefined }];
    if ('page' in i) return pages.filter(p => p.id === i.page).map(pageEntry);
    if ('layer' in i) return pages.filter(p => p.layer === i.layer).map(pageEntry);
    if ('links' in i) return links.filter(l => (l.group ?? 'support') === i.links).map(appEntry);
    return apps.filter(a => a.group === i.apps).map(appEntry);
  };
  return DEFS.filter(d => !embedded || d.console !== 'infra')
    .map(d => {
      const loose = pages.filter(p => (p.layer === 'portal' || p.layer === 'cluster') && !NAMED.has(p.id) && DEFAULT_OF[p.layer] === d.id).map(pageEntry);
      return {
        id: d.id,
        console: d.console,
        category: t(d.category),
        label: t(`svc.${d.id}`),
        what: t(`svc.${d.id}.what`),
        icon: NAV_ICONS[abs(d.icon)] ?? AppsIcon,
        entries: [...d.items.flatMap(entriesOf), ...loose].filter(e => canOpen(e.to)),
        also: (d.also ?? []).map(abs),
      };
    })
    .filter(s => s.entries.length > 0)
    .sort((a, b) => LAYERS.indexOf(a.console) - LAYERS.indexOf(b.console));
}

const clean = (path: string) => path.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/console';
/** Whether a path is under a base. /console only holds itself: everything else is under it. A base that ends in / holds what is under it, not itself. */
function holds(base: string, path: string): boolean {
  if (base.endsWith('/')) return path.startsWith(base);
  return path === base || (base !== '/console' && path.startsWith(`${base}/`));
}

/** The service a path belongs to: the one with the longest entry or detail path. /console/infrastructure only holds itself. */
export function serviceOf(path: string, services: Service[]): Service | undefined {
  const p = clean(path);
  let best: { s: Service; n: number } | undefined;
  for (const s of services) {
    for (const base of [...s.entries.map(e => e.to), ...s.also]) {
      if (base === '/console/infrastructure' && p !== base) continue;
      if (holds(base, p) && base.length > (best?.n ?? -1)) best = { s, n: base.length };
    }
  }
  return best?.s;
}
