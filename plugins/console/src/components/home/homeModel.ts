import type { Entity } from '@backstage/catalog-model';
import { stringifyEntityRef } from '@backstage/catalog-model';
import type { NamespaceCost } from '../../costs';
import type { ClusterOverview } from '../../overview';
import type { InfraView } from '../../zone';
import { catalogueCategory, SERVICE_LAYERS } from '../depsModel';

/** A figure of the band of a home page: the key of its label and its value, "—" when its source does not answer. */
export type Figure = { label: string; value: string };
const NONE = '—';
const runs = (state: string) => state === 'ACTIVE' || state === 'RUNNING';

export function platformFigures(view?: InfraView): Figure[] {
  const programmes = view?.zones.flatMap(z => z.programs) ?? [];
  const clusters = programmes.filter(p => p.cluster);
  const vms = programmes.flatMap(p => p.vms);
  const of = (part: number, all: number) => (view ? `${part} / ${all}` : NONE);
  return [
    { label: 'home.fig.zones', value: view?.catalog ? `${view.catalog.filter(c => c.enabled).length} / ${view.catalog.length}` : NONE },
    { label: 'home.fig.segregations', value: view ? `${programmes.length}` : NONE },
    { label: 'home.fig.clusters', value: of(clusters.filter(p => /RUNNING/.test(p.cluster!.state)).length, clusters.length) },
    { label: 'home.fig.vms', value: of(vms.filter(v => runs(v.state)).length, vms.length) },
  ];
}

export function clusterFigures(o?: ClusterOverview): Figure[] {
  const sum = (f: (n: ClusterOverview['nodes'][number]) => number) => (o?.nodes ?? []).reduce((n, x) => n + f(x), 0);
  const memory = sum(n => n.memory.allocatable);
  const full = (o?.volumes ?? []).filter(v => v.usedBytes !== undefined && v.capacityBytes && v.usedBytes / v.capacityBytes >= 0.8).length;
  return [
    { label: 'home.fig.nodes', value: o ? `${o.nodes.filter(n => n.ready).length} / ${o.nodes.length}` : NONE },
    { label: 'home.fig.healthy', value: o ? `${o.apps.filter(a => a.health === 'Healthy').length} / ${o.apps.length}` : NONE },
    { label: 'home.fig.memory', value: memory > 0 ? `${Math.round((sum(n => n.memory.requested) / memory) * 100)} %` : NONE },
    { label: 'home.fig.volumes', value: o?.volumes ? `${full}` : NONE },
  ];
}

/** components: undefined when the catalogue does not answer. costs: undefined when this person may not see them. */
export function portalFigures({ components, overview, costs, money }: { components?: Entity[]; overview?: ClusterOverview; costs?: { items?: NamespaceCost[] }; money: (n: number) => string }): Figure[] {
  const byRef = new Map((components ?? []).map(e => [stringifyEntityRef(e), e] as const));
  const count = (of: (c: string | undefined) => boolean) => (components ? `${components.filter(e => of(catalogueCategory(e, byRef))).length}` : NONE);
  const bands = new Set<string>(SERVICE_LAYERS.filter(l => l !== 'fwk'));
  const out: Figure[] = [
    { label: 'home.fig.business', value: count(c => c === 'business') },
    { label: 'home.fig.services', value: count(c => !!c && bands.has(c)) },
    { label: 'home.fig.unhealthy', value: overview ? `${overview.apps.filter(a => a.health !== 'Healthy' && a.health !== 'Suspended').length}` : NONE },
  ];
  if (costs) out.push({ label: 'home.fig.cost', value: costs.items ? money(costs.items.reduce((n, c) => n + c.total, 0)) : NONE });
  return out;
}
