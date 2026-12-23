import type { componentRows, InterAttention, Seg } from '../../interconnection';
import { type InfraView, vmHref } from '../../zone';
import type { Tone } from '../ui';

const MARKET = '/console/infrastructure/marketplace';
const INTER = '/console/infrastructure/interconnection';
export type AttentionItem = { tone: Tone; label: string; what: string; why?: string; action?: { label: string; to: string } };

/** What an operator of the platform should look at: the Platform overview and the home of the platform show the same list. */
export function platformAttention(
  { view, segs, rows, inter }: { view: InfraView; segs: Seg[]; rows: ReturnType<typeof componentRows>; inter: InterAttention[] },
  t: (key: string, vars?: Record<string, string | number>) => string,
): AttentionItem[] {
  const programmes = view.zones.flatMap(z => z.programs);
  const clusters = programmes.filter(p => p.cluster).map(p => ({ p }));
  const components = new Set(rows.map(r => r.vm));
  const waiting = programmes.flatMap(p => p.vms).filter(v => v.state === 'PENDING' && !components.has(v.name));
  const drift = view.drift ?? [];
  return [
    ...inter.map(a => ({ tone: a.tone, label: t('nav.interconnection'), what: t(a.key, a.vars), action: a.to === 'marketplace' ? { label: t('ic.createInMarket'), to: `${MARKET}?tab=components` } : { label: t('nav.interconnection'), to: INTER } })),
    ...clusters.filter(x => !/RUNNING/.test(x.p.cluster!.state)).map(x => ({ tone: 'neg' as const, label: t('shell.cluster'), what: t('infra.att.cluster', { name: x.p.cluster!.name, state: x.p.cluster!.state }), action: { label: t('nav.k8sClusters'), to: '/console/clusters' } })),
    ...waiting.map(v => ({ tone: 'warn' as const, label: 'VM', what: t('infra.att.vm', { name: v.name }), action: { label: t('clusters.open'), to: vmHref(v.name) } })),
    ...(drift.length ? [{ tone: 'warn' as const, label: t('infra.att.design'), what: t('zone.finding.drift', { n: drift.length }), action: { label: t('nav.infrastructure'), to: '/console/infrastructure' } }] : []),
    ...segs.filter(s => s.kind === 'programme' && s.live && !s.cluster).map(s => ({ tone: 'neu' as const, label: t('zone.programme'), what: t('infra.att.noCluster', { name: s.id }), action: { label: t('ic.createInMarket'), to: `${MARKET}?tab=clusters` } })),
  ];
}
