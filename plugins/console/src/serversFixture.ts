import type { ClusterServer, InfraView, ServerFile, ServerPolicy } from './zone';

/**
 * A host that publishes cluster servers, for the tests: nato/sirtap (cluster, the three servers: OpenBao sealed,
 * Keycloak not known), nato/cistest (cluster, no server, a kept core disk), nato/a400m (no VM certificate authority),
 * nato/half (networks not created yet) and a landing zone, which never has servers.
 */
const net = (program: string, suffix: string, role: string, octet: number, exists = true) => ({ name: `nato-${program}-${suffix}`, role, cidr: `10.102.${octet}.0/24`, vlan: 2000 + octet, exists, leases: 1, drift: [] });
const five = (program: string, n: number) => [net(program, 'pub', 'public', n), net(program, 'common', 'common', 50 + n), net(program, 'priv', 'private', 100 + n), net(program, 'admin', 'admin', 150 + n), net(program, 'backup', 'backup', 200 + n)];

export const coreServer: ClusterServer = {
  name: 'vm-nato-sirtap-core-0', kind: 'core', id: '40', state: 'RUNNING', image: 'refresquito-core-ubuntu2404-0.1.0', cpu: 2, memoryMb: 6144,
  disks: [{ name: 'vm-nato-sirtap-core-0-data', gb: 40, kind: 'data' }],
  addresses: { common: '10.102.51.5', backup: '10.102.201.5', admin: '10.102.151.5' },
  aliases: ['keycloak.nato.sirtap.iaas.refresquito.io', 'ca.nato.sirtap.iaas.refresquito.io', 'secrets.nato.sirtap.iaas.refresquito.io'],
  checks: [
    { id: 'ca', label: 'Certificate authority', ok: true, detail: 'intermediate installed' },
    { id: 'keycloak', label: 'Identity', ok: null, detail: '' },
    { id: 'openbao', label: 'Secret store', ok: false, detail: 'sealed' },
  ],
};
export const backupServer: ClusterServer = {
  name: 'vm-nato-sirtap-backup-0', kind: 'backup', id: '41', state: 'RUNNING', image: 'refresquito-backup-ubuntu2404-0.1.0', cpu: 2, memoryMb: 4096,
  disks: [{ name: 'vm-nato-sirtap-backup-0-data', gb: 200, kind: 'data' }],
  addresses: { common: '10.102.51.6', backup: '10.102.201.6', admin: '10.102.151.6' },
  aliases: ['backup.nato.sirtap.iaas.refresquito.io'],
  checks: [],
};

export const jumpServer: ClusterServer = {
  name: 'vm-nato-sirtap-jump-0', kind: 'jump', id: '42', state: 'RUNNING', image: 'refresquito-jump-ubuntu2404-0.1.0', cpu: 2, memoryMb: 2048,
  disks: [{ name: 'vm-nato-sirtap-jump-0-data', gb: 10, kind: 'data' }],
  addresses: { public: '10.102.1.7', admin: '10.102.151.7' },
  aliases: ['jump.nato.sirtap.iaas.refresquito.io'],
  checks: [{ id: 'ssh', label: 'SSH', ok: true, detail: '' }, { id: 'key', label: 'Key towards the cluster', ok: true, detail: 'SHA256:q1w2e3' }],
  adminCidrs: ['192.168.10.0/24'], operators: ['ana', 'luis'], keyFingerprint: 'SHA256:q1w2e3',
};

/** A network sensor of nato/sirtap: it runs, the copy stopped, the host cannot tell about Wazuh. No test host has it unless the test says so. */
export const sensorServer: ClusterServer = {
  name: 'vm-nato-sirtap-ids-0', kind: 'ids', id: '43', state: 'RUNNING', image: 'refresquito-ids-ubuntu2404-0.1.1', cpu: 2, memoryMb: 4096,
  disks: [{ name: 'vm-nato-sirtap-ids-0-system', gb: 60, kind: 'system' }],
  addresses: { common: '10.102.51.9', admin: '10.102.151.9' },
  aliases: ['ids.nato.sirtap.iaas.refresquito.io'],
  checks: [
    { id: 'suricata', label: 'Suricata', ok: true, detail: '' },
    { id: 'copy', label: 'Copy of the traffic', ok: false, detail: 'nothing for 12 minutes' },
    { id: 'rules', label: 'Rules', ok: true, detail: '2026-12-20' },
    { id: 'wazuh', label: 'Wazuh', ok: null, detail: '' },
  ],
};
/** The policy of the network sensor on a host that has it on and can copy the traffic. */
export const sensorPolicy: ServerPolicy = { image: 'refresquito-ids-ubuntu2404-0.1.1', registered: true, cpu: [2, 4], memoryMb: [4096, 8192], dataGb: [30, 60, 100], address: 9, aliases: ['ids'], enabled: true, spanReady: true, spanWhy: '' };

export const serversView: InfraView = {
  generated: '2026-12-01T08:00:00Z', warnings: [], drift: [], domain: 'iaas.refresquito.io',
  site: { role: 'core' },
  servers: { policy: {
    core: { image: 'refresquito-core-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memoryMb: [4096, 6144, 8192], dataGb: [20, 40, 80], address: 5, aliases: ['keycloak', 'ca', 'secrets'] },
    backup: { image: 'refresquito-backup-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memoryMb: [2048, 4096], dataGb: [100, 200, 500], address: 6, aliases: ['backup'], vault: ['folder'] },
    jump: { image: 'refresquito-jump-ubuntu2404-0.1.0', registered: true, cpu: [2], memoryMb: [2048, 4096], dataGb: [10, 20], address: 7, aliases: ['jump'] },
    // off by default, as a host publishes it
    ids: { ...sensorPolicy, enabled: false, spanReady: false, spanWhy: 'the function is off' },
  } },
  catalog: [{ name: 'nato', label: 'NATO', status: 'complete', enabled: true, block: '10.102.0.0/16', vlanBase: 2000, maxProgramN: 50, programs: [
    { name: 'sirtap', n: 1, kind: 'programme', declared: true, ok: true, cluster: 'oneke-nato-sirtap' },
    { name: 'cistest', n: 2, kind: 'programme', declared: true, ok: true, cluster: 'oneke-nato-cistest', test: true },
    { name: 'a400m', n: 3, kind: 'programme', declared: true, ok: true },
    { name: 'half', n: 4, kind: 'programme', declared: true, ok: false },
    { name: 'landing', n: 5, kind: 'landing', declared: true, ok: true },
  ] }],
  zones: [{
    name: 'nato', label: 'NATO', status: 'complete', block: '10.102.0.0/16',
    programs: [
      { name: 'sirtap', id: 'nato-sirtap', status: 'complete', ok: true, kind: 'programme', cluster: { name: 'oneke-nato-sirtap', state: 'RUNNING', roles: { master: 2 } }, networks: five('sirtap', 1), securityGroups: [], vms: [], vmCa: true, servers: { core: coreServer, backup: backupServer, jump: jumpServer }, keptDisks: [] },
      { name: 'cistest', id: 'nato-cistest', status: 'complete', ok: true, kind: 'programme', cluster: { name: 'oneke-nato-cistest', state: 'RUNNING', roles: { master: 1 } }, networks: five('cistest', 2), securityGroups: [], vms: [], vmCa: true, servers: {}, keptDisks: [{ name: 'vm-nato-cistest-core-0-data', gb: 40, kind: 'data', server: 'core' }] },
      { name: 'a400m', id: 'nato-a400m', status: 'complete', ok: true, kind: 'programme', networks: five('a400m', 3), securityGroups: [], vms: [], vmCa: false, servers: {}, keptDisks: [] },
      { name: 'half', id: 'nato-half', status: 'incomplete', ok: false, kind: 'programme', networks: [net('half', 'pub', 'public', 4), net('half', 'priv', 'private', 104), net('half', 'admin', 'admin', 154, false)], securityGroups: [], vms: [], vmCa: true, servers: {}, keptDisks: [] },
      { name: 'landing', id: 'nato-landing', status: 'complete', ok: true, kind: 'landing', networks: [net('landing', 'pub', 'public', 5)], securityGroups: [], vms: [] },
    ],
  }],
  kubernetes: { profiles: [], defaultProfile: 'minimal' },
  capacity: { freeMemoryMb: 30720 },
  reconcile: { finished: '2026-12-01T07:55:00Z', error: null, segregation: null, clusters: [], servers: [] },
};

/** The same host from before the cluster servers: no policy, nothing on the programmes. */
export const olderView: InfraView = {
  ...serversView,
  servers: undefined,
  zones: serversView.zones.map(z => ({ ...z, programs: z.programs.map(({ vmCa: _c, servers: _s, keptDisks: _k, ...p }) => p) })),
  reconcile: { finished: '2026-12-01T07:55:00Z', error: null, segregation: null, clusters: [] },
};

export const serverFiles: ServerFile[] = [
  { zone: 'nato', program: 'sirtap', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40, requested_by: 'user:default/javi' },
  { zone: 'nato', program: 'sirtap', kind: 'backup', cpu: 2, memory_mb: 4096, data_gb: 200, vault: 'folder', requested_by: 'user:default/javi' },
];

/** serversView with the network sensor on (more: what this host says differently of it) and, when given, the sensor of nato/sirtap. */
export const withSensor = (more: Partial<ServerPolicy> = {}, sensor?: ClusterServer): InfraView => ({
  ...serversView,
  servers: { policy: { ...serversView.servers!.policy, ids: { ...sensorPolicy, ...more } } },
  zones: serversView.zones.map(z => ({ ...z, programs: z.programs.map(p => (sensor && p.name === 'sirtap' ? { ...p, servers: { ...p.servers, ids: sensor } } : p)) })),
});
