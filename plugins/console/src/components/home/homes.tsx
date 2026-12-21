import { type Attention, needsAttention } from '../../attention';
import { useNamespaceCosts } from '../../costs';
import { useI18n } from '../../i18n';
import { useClusterNetwork } from '../../network';
import { useClusterOverview } from '../../overview';
import { usePortalPermissions } from '../../portalPermissions';
import { useComponents } from '../PortalHome';
import type { Tone } from '../ui';
import { useInterconnection } from '../useInterconnection';
import { HomeFrame } from './HomeFrame';
import { clusterFigures, platformFigures, portalFigures } from './homeModel';
import { type AttentionItem, platformAttention } from './platformAttention';

/** /console/home/platform */
export const PlatformHome = () => {
  const { t } = useI18n();
  const { zone, view, segs, rows, attention } = useInterconnection();
  return (
    <HomeFrame
      layer="infra"
      figures={platformFigures(view, zone.loading)}
      attention={view && platformAttention({ view, segs, rows, inter: attention }, t)}
      failed={zone.error}
      changes={{ scope: 'platform', to: '/console/infrastructure/changes' }}
    />
  );
};

const TONE: Record<Attention['severity'], Tone> = { bad: 'neg', warn: 'warn', info: 'info' };

/** What needs attention in this cluster, in the language of the person. */
function useClusterAttention() {
  const { t, has } = useI18n();
  const overview = useClusterOverview();
  const network = useClusterNetwork();
  // both answers, or none: half of them would say that nothing needs attention
  const reading = (overview.loading && !overview.data) || (network.loading && !network.data);
  const all = !reading && (overview.data || network.data) ? needsAttention(overview.data, network.data) : undefined;
  const line = (a: Attention): AttentionItem & { about?: string } => ({
    tone: TONE[a.severity],
    label: t(`home.tone.${a.severity}`),
    what: t(a.key, a.vars),
    why: has(`${a.key}.detail`) ? t(`${a.key}.detail`) : a.detail,
    action: { label: t('home.open'), to: a.to },
    about: a.about,
  });
  return { overview, items: all?.map(line), failed: overview.error ?? network.error };
}

/** /console/home/cluster */
export const ClusterHome = () => {
  const { overview, items, failed } = useClusterAttention();
  return <HomeFrame layer="cluster" figures={clusterFigures(overview.data, overview.loading)} attention={items} failed={failed} changes={{ scope: 'cluster', to: '/console/cluster/changes' }} />;
};

/** /console/home/portal; the Catalogue is /console, as always. OpenCost is only asked for who may see the costs. */
export const PortalFront = () => {
  const { loading: asking, canOpen } = usePortalPermissions();
  const mayCosts = !asking && canOpen('/console/costs');
  const { costs, money, loading: pricing } = useNamespaceCosts('7d', mayCosts);
  const { overview, items, failed } = useClusterAttention();
  const { loading, items: components, error } = useComponents();
  return (
    <HomeFrame
      layer="portal"
      figures={portalFigures({ components: loading || error ? undefined : components, overview: overview.data, costs: mayCosts ? { items: costs, reading: pricing } : undefined, money, reading: { components: loading, overview: overview.loading } })}
      // the nodes, the certificate and the network are of the Cluster console
      attention={items?.filter(i => i.about)}
      failed={failed}
      changes={{ scope: 'portal', to: '/console/changes' }}
    />
  );
};
