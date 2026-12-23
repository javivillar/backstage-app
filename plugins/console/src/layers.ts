import type { ConsoleClassicPage } from './pages';

/**
 * The three layers of the console, as three administrators see the platform: the IaaS of the zone (OpenNebula), a
 * Kubernetes cluster, and the portal of the services of that cluster. The tabs of the bar move between them, and each has its colour
 * (consoleColours).
 */
export type Layer = 'infra' | 'cluster' | 'portal';
export const LAYERS: Layer[] = ['infra', 'cluster', 'portal'];

const CLUSTER_PATHS = ['/console/your-clusters', '/console/cluster', '/console/cis-cluster', '/console/network', '/console/applications', '/console/storage', '/console/namespaces'];

export function layerOf(path: string, pages: ConsoleClassicPage[] = []): Layer {
  const p = path.replace(/\/+$/, '') || '/console';
  const under = (base: string) => p === base || p.startsWith(`${base}/`);
  if (p === '/console/home/platform') return 'infra';
  if (p === '/console/home/cluster') return 'cluster';
  // the console of another cluster, framed, is a cluster; the list of the clusters is of the platform
  if (p.startsWith('/console/clusters/')) return 'cluster';
  if (under('/console/infrastructure') || p === '/console/clusters') return 'infra';
  if (CLUSTER_PATHS.some(under)) return 'cluster';
  if (pages.some(pg => pg.layer === 'cluster' && under(`/console/${pg.id}`))) return 'cluster';
  return 'portal';
}

export const LAYER_LOOK: Record<Layer, { bg: string; fg: string; name: string }> = {
  infra: { bg: '#E6F4F1', fg: '#0F5E52', name: 'Infrastructure' },
  cluster: { bg: '#E0ECF7', fg: '#003D68', name: 'Kubernetes' },
  portal: { bg: '#FFF0DD', fg: '#8A4300', name: 'Portal' },
};

/** Where each layer starts: its home page. /console is the Catalogue, an ordinary page of the portal. */
export const LAYER_HOME: Record<Layer, string> = { infra: '/console/home/platform', cluster: '/console/home/cluster', portal: '/console/home/portal' };
