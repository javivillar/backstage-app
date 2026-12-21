import type { Entity } from '@backstage/catalog-model';
import type { ClusterOverview } from '../../overview';
import type { InfraView } from '../../zone';
import { clusterFigures, platformFigures, portalFigures } from './homeModel';

const values = (f: Array<{ value: string }>) => f.map(x => x.value);
const money = (n: number) => `${n} EUR`;

describe('the figures of the home pages', () => {
  it('say — when their source does not answer', () => {
    expect(values(platformFigures())).toEqual(['—', '—', '—', '—']);
    expect(values(clusterFigures())).toEqual(['—', '—', '—', '—']);
    expect(values(portalFigures({ costs: {}, money }))).toEqual(['—', '—', '—', '—']);
  });

  it('tell a figure that is being read from one that did not answer', () => {
    const reading = (f: Array<{ reading?: boolean }>) => f.map(x => !!x.reading);
    expect(reading(portalFigures({ costs: { reading: true }, reading: { components: true, overview: false }, money }))).toEqual([true, true, false, true]);
    expect(reading(portalFigures({ costs: { items: [], reading: true }, money }))).toEqual([false, false, false, false]);
    expect(reading(platformFigures(undefined, true))).toEqual([true, true, true, true]);
    expect(reading(clusterFigures(undefined, true))).toEqual([true, true, true, true]);
    expect(reading(clusterFigures({ generatedAt: '', nodes: [], apps: [], storage: [] }, true))).toEqual([false, false, false, false]);
  });

  it('count the platform', () => {
    const vm = (state: string) => ({ id: state, name: state, state });
    const view = {
      catalog: [{ enabled: true }, { enabled: false }],
      zones: [{ programs: [{ vms: [vm('RUNNING'), vm('PENDING')], cluster: { state: 'RUNNING' } }, { vms: [vm('ACTIVE')] }] }],
    } as unknown as InfraView;
    expect(values(platformFigures(view))).toEqual(['1 / 2', '2', '1 / 1', '2 / 3']);
  });

  it('count the cluster', () => {
    const node = (ready: boolean, requested: number) => ({ ready, memory: { allocatable: 100, requested } });
    const o = { nodes: [node(true, 90), node(false, 30)], apps: [{ health: 'Healthy' }, { health: 'Degraded' }], volumes: [{ usedBytes: 8, capacityBytes: 10 }, { usedBytes: 1, capacityBytes: 10 }, {}] } as unknown as ClusterOverview;
    expect(values(clusterFigures(o))).toEqual(['1 / 2', '1 / 2', '60 %', '1']);
    // no volumes in the answer of an older backend; a cluster without nodes has no share of memory
    expect(values(clusterFigures({ generatedAt: '', nodes: [], apps: [], storage: [] }))).toEqual(['0 / 0', '0 / 0', '—', '—']);
  });

  it('count the portal, and leave the cost out for who may not see it', () => {
    const pet = { apiVersion: 'v1', kind: 'Component', metadata: { name: 'petstore', annotations: { 'refresquito.io/application': 'petstore' } } } as Entity;
    const overview = { apps: [{ health: 'Healthy' }, { health: 'Suspended' }, { health: 'Degraded' }] } as unknown as ClusterOverview;
    const all = portalFigures({ components: [pet], overview, costs: { items: [{ namespace: 'a', total: 2 }, { namespace: 'b', total: 3 }] }, money });
    expect(values(all)).toEqual(['1', '0', '1', '5 EUR']);
    expect(portalFigures({ components: [pet], overview, money }).map(f => f.label)).not.toContain('home.fig.cost');
  });
});
