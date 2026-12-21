import type { ClusterNetwork } from './network';
import { certificateDays } from './network';
import type { ClusterOverview } from './overview';

export type Attention = { severity: 'bad' | 'warn' | 'info'; title: string; detail: string; to: string;
  /** the same title as a translation key with its values; `${key}.detail` is the detail, when it is a sentence */
  key: string;
  vars: Record<string, string | number>;
  /** the application or the namespace it is about; nothing for the cluster itself */
  about?: string;
};

const ORDER = { bad: 0, warn: 1, info: 2 } as const;

/** What an operator of this cluster should look at, from the overview and the network (either may be missing). */
export function needsAttention(o?: ClusterOverview, n?: ClusterNetwork, now = new Date()): Attention[] {
  const out: Attention[] = [];
  if (o) {
    for (const node of o.nodes) {
      if (!node.ready) out.push({ severity: 'bad', title: `Node ${node.name} is not ready`, detail: 'its pods are being moved or are down', to: '/console/cluster', key: 'att.node.down', vars: { name: node.name } });
      else if (!node.schedulable) out.push({ severity: 'warn', title: `Node ${node.name} is cordoned`, detail: 'no new pods go to it', to: '/console/cluster', key: 'att.node.cordoned', vars: { name: node.name } });
      const mem = node.memory.allocatable ? node.memory.requested / node.memory.allocatable : 0;
      if (mem > 0.9) out.push({ severity: 'warn', title: `Node ${node.name}: ${Math.round(mem * 100)}% of its memory requested`, detail: 'new pods may not fit', to: '/console/cluster', key: 'att.node.memory', vars: { name: node.name, pct: Math.round(mem * 100) } });
    }
    for (const a of o.apps.filter(x => x.health !== 'Healthy' && x.health !== 'Suspended')) {
      out.push({ severity: a.health === 'Degraded' || a.health === 'Missing' ? 'bad' : 'warn', title: `${a.name} is ${a.health}`, detail: `Argo CD · ${a.namespace ?? ''}`, to: '/console/applications', key: 'att.app', vars: { name: a.name, health: a.health }, about: a.name });
    }
    const outOfSync = o.apps.filter(x => x.sync !== 'Synced');
    if (outOfSync.length) {
      out.push({ severity: 'info', title: `${outOfSync.length} application${outOfSync.length === 1 ? '' : 's'} out of sync with git`, detail: outOfSync.slice(0, 4).map(x => x.name).join(', ') + (outOfSync.length > 4 ? '…' : ''), to: '/console/applications', key: outOfSync.length === 1 ? 'att.outOfSync.one' : 'att.outOfSync', vars: { n: outOfSync.length } });
    }
    const loops = o.restarting ?? [];
    for (const r of loops.slice(0, 3)) {
      out.push({ severity: 'bad', title: `${r.pod} restarted ${r.restarts1h} times in the last hour`, detail: r.namespace, to: `/console/namespaces/${r.namespace}`, key: 'att.restarts', vars: { pod: r.pod, n: r.restarts1h }, about: r.namespace });
    }
    if (loops.length > 3) out.push({ severity: 'warn', title: `${loops.length - 3} more pods restarting`, detail: [...new Set(loops.slice(3).map(r => r.namespace))].join(', '), to: '/console/applications', key: 'att.restarts.more', vars: { n: loops.length - 3 } });
    for (const v of o.volumes ?? []) {
      if (v.usedBytes === undefined || !v.capacityBytes) continue;
      const share = v.usedBytes / v.capacityBytes;
      if (share >= 0.8) out.push({ severity: share >= 0.9 ? 'bad' : 'warn', title: `Volume ${v.pvc} is ${Math.round(share * 100)}% full`, detail: v.namespace, to: `/console/namespaces/${v.namespace}`, key: 'att.volume', vars: { name: v.pvc, pct: Math.round(share * 100) }, about: v.namespace });
    }
  }
  if (n) {
    const days = certificateDays(n, now);
    if (days !== undefined && days < 21) out.push({ severity: days < 7 ? 'bad' : 'warn', title: `The cluster certificate expires in ${days} days`, detail: n.certificate?.name ?? '', to: '/console/network', key: 'att.cert.expires', vars: { n: days } });
    if (n.certificate && !n.certificate.ready) out.push({ severity: 'bad', title: 'The cluster certificate is not ready', detail: 'cert-manager could not issue it', to: '/console/network', key: 'att.cert.notReady', vars: {} });
    const open = (n.namespaces ?? []).filter(x => !x.system && x.isolation === 'open').length;
    if (open) out.push({ severity: 'info', title: `${open} namespaces are open to the whole cluster`, detail: 'no NetworkPolicy; the segment policies let everything through', to: '/console/network', key: 'att.open', vars: { n: open } });
  }
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
