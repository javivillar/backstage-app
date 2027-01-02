import { inventory, summariseZone, zoneForReaders } from './clusterZone';

const raw = {
  generated: '2026-11-01T10:00:00',
  warnings: [],
  host: { name: 'refresquito', cpus: 16, memory_gib: 62.5, available_gib: 21.9, supernet: '10.96.0.0/12', interfaces: [{ name: 'br-nato-t', addresses: ['10.102.0.1/24'], up: true }] },
  zones: [
    { name: 'occar', enabled: false, status: 'reserved', programs: [] },
    {
      name: 'nato',
      enabled: true,
      status: 'complete',
      block: '10.102.0.0/16',
      router: { name: 'vr-nato', exists: true, vms: [{ id: '7', name: 'vr-nato-0', state: 'ACTIVE', role: 'zone router', nics: [{ ip: '10.102.0.2' }] }] },
      transit: { name: 'nato-transit', cidr: '10.102.0.0/24', vlan: 2000, exists: true, leases: [{}, {}], host_ip: '10.102.0.1', router_ip: '10.102.0.2' },
      programs: [
        {
          name: 'sirtap',
          id: 'nato-sirtap',
          status: 'complete',
          ok: true,
          networks: [{ name: 'nato-sirtap-pub', role: 'public', cidr: '10.102.1.0/24', vlan: 2001, exists: true, leases: [{}], drift: ['VLAN 2005 in OpenNebula, 2001 in network.toml'] }],
          security_groups: [{ name: 'sg-nato-sirtap-pub', role: 'public', exists: true, source: 'OpenNebula', rules: ['inbound TCP 443 172.20.10.0/28'], extra: ['inbound TCP 8443 anywhere'], missing: [] }],
          vms: [{ id: '21', name: 'oneke-ip-10-102-101-17', state: 'ACTIVE', role: 'master', host: 'refresquito', vcpu: '4', memory_gb: 4, nics: [{ network: 'nato-sirtap-priv', ip: '10.102.101.17' }] }],
          cluster: { name: 'oneke-nato-sirtap', state: 'RUNNING', vip: '10.102.1.200', roles: { master: 2, worker: 3 }, fqdn: '*.platform.nato.sirtap.iaas.refresquito.io' },
        },
      ],
    },
  ],
};

describe('summariseZone', () => {
  it('keeps the zones in use with their programmes, VMs and networks', () => {
    const z = summariseZone(raw);
    expect(z.zones.map(x => x.name)).toEqual(['nato']);
    const nato = z.zones[0];
    expect(nato.router).toMatchObject({ name: 'vr-nato', exists: true, vms: [{ id: '7', name: 'vr-nato-0', state: 'ACTIVE', role: 'zone router', ips: ['10.102.0.2'] }] });
    expect(nato.transit).toMatchObject({ name: 'nato-transit', leases: 2, hostIp: '10.102.0.1', routerIp: '10.102.0.2' });
    const p = nato.programs[0];
    expect(p.cluster).toEqual({ name: 'oneke-nato-sirtap', state: 'RUNNING', vip: '10.102.1.200', roles: { master: 2, worker: 3 }, fqdn: '*.platform.nato.sirtap.iaas.refresquito.io' });
    expect(p.vms[0]).toMatchObject({ id: '21', name: 'oneke-ip-10-102-101-17', state: 'ACTIVE', role: 'master', host: 'refresquito', vcpu: '4', memoryGb: 4, ips: ['10.102.101.17'] });
    expect(z.host).toMatchObject({ name: 'refresquito', cpus: 16, availableGiB: 21.9 });
  });

  it('lists every difference with the design', () => {
    expect(summariseZone(raw).drift).toEqual([
      { zone: 'nato', program: 'sirtap', kind: 'network', name: 'nato-sirtap-pub', detail: 'VLAN 2005 in OpenNebula, 2001 in network.toml' },
      { zone: 'nato', program: 'sirtap', kind: 'security group', name: 'sg-nato-sirtap-pub', detail: 'rule not in the design: inbound TCP 8443 anywhere' },
    ]);
  });
});

describe('the interconnection in the zone view', () => {
  it('reads the site role, the kind of each segregation and the component of a VM', () => {
    const z = summariseZone({
      ...raw,
      site: { role: 'core' },
      zones: [
        {
          name: 'nato', enabled: true, status: 'complete',
          programs: [
            { name: 'landing', n: 3, kind: 'landing', id: 'nato-landing', status: 'complete', ok: true, vms: [{ id: '40', name: 'vm-nato-landing-apisix-m2m-0', state: 'ACTIVE', role: 'vm', console: true, component: 'apisix', traffic: 'm2m', nics: [{ ip: '10.102.3.10' }] }] },
            { name: 'sirtap', n: 1, id: 'nato-sirtap', status: 'complete', ok: true, vms: [{ id: '21', name: 'master-0', state: 'ACTIVE', role: 'master' }] },
          ],
        },
      ],
    });
    expect(z.site).toEqual({ role: 'core' });
    expect(z.catalog![0].programs.map(p => [p.name, p.kind])).toEqual([['landing', 'landing'], ['sirtap', undefined]]);
    expect(z.zones[0].programs[0]).toMatchObject({ kind: 'landing', vms: [{ component: 'apisix', traffic: 'm2m', ips: ['10.102.3.10'] }] });
    expect(z.zones[0].programs[1].vms[0].component).toBeUndefined();
    expect(summariseZone({ ...raw, site: { role: 'edge' } }).site).toEqual({ role: 'edge' });
  });

  it('a topology.json from before it has no site (read as a core site by who uses it)', () => {
    expect(summariseZone(raw).site).toBeUndefined();
    expect(summariseZone(raw).zones[0].programs[0].kind).toBeUndefined();
  });
});

describe('inventory', () => {
  it('maps the templates and storage of OpenNebula to the console shape', () => {
    const inv = inventory({
      vm_templates: [{ id: '11', name: 'Service OneKE 1.33-master', vrouter: false, vcpu: '4', memory_mb: 6144, disks: ['node 0.1.2'], networks: ['priv'], instances: ['master-0'], text: 'VCPU = "4"', registered: 1760000000 }],
      service_templates: [{ id: '2', name: 'Service OneKE 1.33', roles: [{ name: 'master', cardinality: 1, template_id: '11' }], instances: [{ name: 'oneke-nato-sirtap', state: '2' }], text: '{}' }],
      images: [{ id: '6', name: 'node 0.1.2', type: 'OS', datastore: 'default', size_mb: 25600, persistent: false, state: 'USED', vms: ['master-0'] }],
      datastores: [{ id: '1', name: 'default', type: 'image', state: 'READY', total_mb: 1000, free_mb: 600, used_mb: 400, images: 1, clusters: ['0'] }],
      backup_jobs: [{ id: '0', name: 'daily', vms: ['master-0'], keep_last: '7', last: 1762600000, schedule: [], outdated: 0, errors: 1 }],
      vm_backups: [{ vm: 'master-0', id: '27', count: 2, last: 1762600000, persistent_disks: 0 }],
    })!;
    expect(inv.vmTemplates[0]).toMatchObject({ memoryMb: 6144, instances: ['master-0'], registered: '2025-10-09T08:53:20.000Z' });
    expect(inv.serviceTemplates[0].roles[0]).toEqual({ name: 'master', cardinality: 1, templateId: '11' });
    expect(inv.datastores[0]).toMatchObject({ usedMb: 400, totalMb: 1000 });
    expect(inv.backupJobs[0]).toMatchObject({ errors: 1, last: '2025-11-08T11:06:40.000Z' });
    expect(inv.vmGroups).toEqual([]);
    expect(inventory(null)).toBeUndefined();
  });
});

describe('the programme catalogue in the zone view', () => {
  it('reads the catalogue of the host and the test flag of a programme', () => {
    const v = summariseZone({
      zones: [{ name: 'nato', enabled: true, programs: [{ name: 'sirtap', n: 1 }, { name: 'cistest', n: 2, test: true }] }],
      programme_catalogue: {
        industries: ['Air', 'Land'],
        programmes: [
          { zone: 'nato', name: 'efa', title: 'Eurofighter Typhoon (EFA)', description: 'Combat aircraft.', industry: 'Air', customer: 'Air Force', customer_detail: 'Luftwaffe (DE)', nations: ['DE', 'ES'], managing_body: 'NETMA', prime_contractor: 'Eurofighter GmbH', spain: true, confidence: 'verify' },
          { name: 'no-zone' },
        ],
      },
    });
    expect(v.programmeCatalogue?.industries).toEqual(['Air', 'Land']);
    expect(v.programmeCatalogue?.programmes).toEqual([
      { zone: 'nato', name: 'efa', title: 'Eurofighter Typhoon (EFA)', description: 'Combat aircraft.', industry: 'Air', customer: 'Air Force', customerDetail: 'Luftwaffe (DE)', nations: ['DE', 'ES'], managingBody: 'NETMA', primeContractor: 'Eurofighter GmbH', spain: true, confidence: 'verify' },
    ]);
    const nato = v.catalog?.find(z => z.name === 'nato');
    expect(nato?.programs.map(p => [p.name, p.test])).toEqual([['sirtap', undefined], ['cistest', true]]);
  });

  it('an older topology.json has no catalogue', () => {
    expect(summariseZone({ zones: [] }).programmeCatalogue).toBeUndefined();
  });
});

describe('the five networks of a programme in the zone view', () => {
  const programme = (networks: Array<Record<string, unknown>>) => ({
    ...raw,
    zones: [{ name: 'nato', enabled: true, status: 'complete', block: '10.102.0.0/16', vlan_base: 2000, max_program_n: 50, programs: [{ name: 'sirtap', n: 1, id: 'nato-sirtap', status: 'complete', ok: true, networks }] }],
  });
  const net = (suffix: string, role: string, octet: number, exists = true) => ({ name: `nato-sirtap-${suffix}`, role, cidr: `10.102.${octet}.0/24`, vlan: 2000 + octet, exists, leases: [], drift: [] });

  it('passes the VLAN base of a zone, so the console can derive the networks the host has not published', () => {
    const z = summariseZone(programme([net('pub', 'public', 1), net('priv', 'private', 101)]));
    expect(z.catalog![0]).toMatchObject({ name: 'nato', block: '10.102.0.0/16', vlanBase: 2000, maxProgramN: 50 });
    expect(z.zones[0].programs[0].networks.map(n => n.role)).toEqual(['public', 'private']);
    expect(summariseZone(raw).catalog![0].vlanBase).toBeUndefined();
  });

  it('keeps the five networks as the host publishes them, with their role', () => {
    const z = summariseZone(programme([net('pub', 'public', 1), net('common', 'common', 51), net('priv', 'private', 101), net('admin', 'admin', 151, false), net('backup', 'backup', 201)]));
    expect(z.zones[0].programs[0].networks.map(n => [n.name, n.role, n.cidr, n.vlan, n.exists])).toEqual([
      ['nato-sirtap-pub', 'public', '10.102.1.0/24', 2001, true],
      ['nato-sirtap-common', 'common', '10.102.51.0/24', 2051, true],
      ['nato-sirtap-priv', 'private', '10.102.101.0/24', 2101, true],
      ['nato-sirtap-admin', 'admin', '10.102.151.0/24', 2151, false],
      ['nato-sirtap-backup', 'backup', '10.102.201.0/24', 2201, true],
    ]);
    // a network declared and not created yet is a difference with the design, as before
    expect(z.drift).toContainEqual({ zone: 'nato', program: 'sirtap', kind: 'network', name: 'nato-sirtap-admin', detail: 'declared in network.toml, not in OpenNebula' });
  });
});

describe('the cluster servers in the zone view', () => {
  const backup = {
    name: 'vm-nato-sirtap-backup-0', kind: 'backup', id: '41', state: 'RUNNING', image: 'refresquito-backup-ubuntu2404-0.1.0', cpu: 2, memory_mb: 4096,
    disks: [{ name: 'vm-nato-sirtap-backup-0-data', gb: 200, kind: 'data' }],
    addresses: { common: '10.102.51.6', backup: '10.102.201.6', admin: '10.102.151.6' },
    aliases: ['backup.nato.sirtap.iaas.refresquito.io'],
    checks: [{ id: 'ca', label: 'Certificate authority', ok: true, detail: '' }, { id: 'openbao', label: 'Secret store', ok: null, detail: 'not read' }],
  };
  const withServers = {
    ...raw,
    servers: { policy: {
      core: { image: 'refresquito-core-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memory_mb: [4096, 6144, 8192], data_gb: [20, 40, 80], address: 5, aliases: ['keycloak', 'ca', 'secrets'] },
      backup: { image: 'refresquito-backup-ubuntu2404-0.1.0', registered: false, cpu: [2, 4], memory_mb: [2048, 4096], data_gb: [100, 200, 500], address: 6, aliases: ['backup'], vault: ['folder'] },
    } },
    zones: [{ ...raw.zones[1], programs: [{ ...raw.zones[1].programs[0], kind: 'programme', vm_ca: false, servers: { core: null, backup }, kept_disks: [{ name: 'vm-nato-sirtap-core-0-data', gb: 40, kind: 'data', server: 'core' }] }] }],
    reconcile: { clusters: [], servers: [{ file: 'nato-sirtap-core.json', zone: 'nato', program: 'sirtap', kind: 'core', action: 'server-create', state: 'refused', detail: 'no VM CA' }] },
  };

  it('passes the policy, the servers of a programme, its kept disks and what the host did', () => {
    const z = summariseZone(withServers);
    expect(z.servers?.policy.core).toEqual({ image: 'refresquito-core-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memoryMb: [4096, 6144, 8192], dataGb: [20, 40, 80], address: 5, aliases: ['keycloak', 'ca', 'secrets'] });
    expect(z.servers?.policy.backup).toMatchObject({ registered: false, vault: ['folder'], address: 6 });
    const p = z.zones[0].programs[0];
    expect(p.vmCa).toBe(false);
    expect(p.servers?.core).toBeUndefined();
    expect(p.servers?.backup).toMatchObject({ name: 'vm-nato-sirtap-backup-0', kind: 'backup', id: '41', state: 'RUNNING', cpu: 2, memoryMb: 4096, disks: [{ name: 'vm-nato-sirtap-backup-0-data', gb: 200, kind: 'data' }], addresses: { common: '10.102.51.6', backup: '10.102.201.6', admin: '10.102.151.6' }, aliases: ['backup.nato.sirtap.iaas.refresquito.io'] });
    // a check the host cannot tell stays null: not known, never "failed"
    expect(p.servers?.backup?.checks.map(c => [c.id, c.ok])).toEqual([['ca', true], ['openbao', null]]);
    expect(p.keptDisks).toEqual([{ name: 'vm-nato-sirtap-core-0-data', gb: 40, kind: 'data', server: 'core' }]);
    expect(z.reconcile?.servers).toEqual([{ file: 'nato-sirtap-core.json', zone: 'nato', program: 'sirtap', kind: 'core', action: 'server-create', state: 'refused', detail: 'no VM CA' }]);
  });

  it('passes the jump server: its public address, its lists and the fingerprint of its key', () => {
    const jump = {
      name: 'vm-nato-sirtap-jump-0', kind: 'jump', id: '42', state: 'RUNNING', image: 'refresquito-jump-ubuntu2404-0.1.0', cpu: 2, memory_mb: 2048,
      disks: [{ name: 'vm-nato-sirtap-jump-0-data', gb: 10, kind: 'data' }], addresses: { pub: '10.102.1.7', admin: '10.102.151.7' }, aliases: ['jump.nato.sirtap.iaas.refresquito.io'],
      checks: [{ id: 'ssh', label: 'SSH', ok: true, detail: '' }], admin_cidrs: ['192.168.1.0/24'], operators: ['ana', 'luis'], key_fingerprint: 'SHA256:abc',
    };
    const jumpPolicy = { image: 'refresquito-jump-ubuntu2404-0.1.0', registered: true, cpu: [2], memory_mb: [2048, 4096], data_gb: [10, 20], address: 7, aliases: ['jump'] };
    const z = summariseZone({ ...withServers, servers: { policy: { ...withServers.servers.policy, jump: jumpPolicy } }, zones: [{ ...withServers.zones[0], programs: [{ ...withServers.zones[0].programs[0], servers: { core: null, backup, jump } }] }] });
    expect(z.servers?.policy.jump).toEqual({ image: 'refresquito-jump-ubuntu2404-0.1.0', registered: true, cpu: [2], memoryMb: [2048, 4096], dataGb: [10, 20], address: 7, aliases: ['jump'] });
    expect(z.zones[0].programs[0].servers?.jump).toMatchObject({ name: 'vm-nato-sirtap-jump-0', addresses: { public: '10.102.1.7', admin: '10.102.151.7' }, adminCidrs: ['192.168.1.0/24'], operators: ['ana', 'luis'], keyFingerprint: 'SHA256:abc' });
    // none yet: the host publishes null
    expect(summariseZone(withServers).zones[0].programs[0].servers?.jump).toBeUndefined();
  });

  it('adds nothing for a host older than the cluster servers', () => {
    const z = summariseZone({ ...raw, reconcile: { clusters: [] } });
    expect(z.servers).toBeUndefined();
    const p = z.zones[0].programs[0];
    expect('servers' in p || 'vmCa' in p || 'keptDisks' in p).toBe(false);
    expect(z.reconcile && 'servers' in z.reconcile).toBe(false);
  });
});

describe('the report of a backup server for who only reads', () => {
  const config = {
    digest: 'd1', result: 'refused', detail: 'https://10.0.0.5:8444 said no', pending: [], buckets: [], disks: [],
    alerts: ['ALERT store-down', 'ALERT archive-login box1 /srv/archive at 10.0.0.9 said no', 'odd /srv/x'],
  };
  const view = { zones: [{ zone: 'nato', programs: [{ program: 'p1', servers: { backup: { name: 'b', config } } }, { program: 'p2' }] }] } as any;

  it('has which alerts there are, without their text nor the detail', () => {
    const seen = zoneForReaders(view).zones[0].programs[0].servers!.backup!.config!;
    expect(seen.alerts).toEqual(['ALERT store-down', 'ALERT archive-login', 'ALERT']);
    expect(seen).toMatchObject({ digest: 'd1', result: 'refused', detail: '' });
    expect(JSON.stringify(zoneForReaders(view))).not.toMatch(/10\.0\.0|\/srv/);
  });

  it('does not change the view, that is shared', () => {
    zoneForReaders(view);
    expect(view.zones[0].programs[0].servers.backup.config).toEqual(config);
    expect(config.alerts[1]).toContain('10.0.0.9');
  });
});

describe('the Keycloak of a core server', () => {
  const core = { name: 'vm-nato-sirtap-core-0', kind: 'core', state: 'RUNNING', config: { digest: 'd', result: 'waiting', detail: 'superset-admin: settle it', at: '2027-01-02T10:00:00+00:00', applies: true, taken_over: true, locked: 0, groups: 12, differences: 1, members: ['ana'] } };
  const view = summariseZone({ ...raw, zones: [{ ...raw.zones[1], programs: [{ ...(raw.zones[1] as any).programs[0], servers: { core } }] }] } as any);
  const of = (v: typeof view) => v.zones[0].programs[0].servers!.core!;
  it('has its figures, and only what is known', () => {
    expect(of(view).keycloak).toEqual({ result: 'waiting', detail: 'superset-admin: settle it', at: '2027-01-02T10:00:00+00:00', applies: true, takenOver: true, locked: 0, groups: 12, differences: 1 });
    expect(of(view).config).toBeUndefined();
  });
  it('who only reads does not get its texts', () => {
    expect(of(zoneForReaders(view)).keycloak).toMatchObject({ detail: '', groups: 12 });
    expect(of(view).keycloak!.detail).not.toBe('');
  });
});

describe('the CA and the OpenBao of a core server', () => {
  const row = { name: 'a.platform.x', others: 1, by: 'cert-manager', from: '2027-01-02T10:00:00Z', to: '2027-04-02T10:00:00Z', blocks: true };
  const ca = { digest: 'd', result: 'waiting', detail: 'the shorter maximum waits', at: '2027-01-02T10:00:00Z', settings: { default_days: 20, max_days: 90, extra_names: ['web.x'] }, since: '2027-01-01T00:00:00Z', total: 7, ending: 0, intermediate_end: '2031-01-01T00:00:00Z', waits_until: '2027-03-04T00:00:00Z', certificates: [row] };
  const openbao = { state: 'open', at: '2027-01-02T10:00:00Z', since: '2027-01-01T00:00:00Z', last_copy: '2027-01-02T01:30:00Z', cert_end: '2027-02-01T00:00:00Z', bootstrap_end: '2027-03-01T00:00:00Z', policies: { differ: ['eso'], other: [] } };
  const viewOf = (more: object) => summariseZone({ ...raw, zones: [{ ...raw.zones[1], programs: [{ ...(raw.zones[1] as any).programs[0], servers: { core: { name: 'c', kind: 'core', state: 'RUNNING', ...more } } }] }] } as any);
  const of = (v: ReturnType<typeof viewOf>) => v.zones[0].programs[0].servers!.core!;
  it('has what the host says', () => {
    expect(of(viewOf({ ca, openbao }))).toMatchObject({
      ca: { digest: 'd', result: 'waiting', settings: { defaultDays: 20, maxDays: 90, extraNames: ['web.x'] }, total: 7, ending: 0, intermediateEnd: '2031-01-01T00:00:00Z', waitsUntil: '2027-03-04T00:00:00Z', certificates: [row] },
      openbao: { state: 'open', lastCopy: '2027-01-02T01:30:00Z', certEnd: '2027-02-01T00:00:00Z', bootstrapEnd: '2027-03-01T00:00:00Z', policies: { differ: ['eso'], other: [] } },
    });
    expect(of(viewOf({})).ca).toBeUndefined();
    expect(of(viewOf({})).openbao).toBeUndefined();
  });
  it('leaves out what is not known or of another type, never 0', () => {
    const seen = of(viewOf({ ca: { digest: 'd', result: 'ok', total: '7', ending: null, since: 'yesterday', settings: { max_days: '90' }, certificates: [{ ...row, others: 'x', blocks: 'yes', body: 's3cr3t' }, { name: 'b' }, 'x', null], ott: 's3cr3t' }, openbao: { state: 'fine', last_copy: 7, policies: [], token: 's3cr3t' } }));
    expect(seen.ca).toEqual({ digest: 'd', result: 'ok', detail: '', certificates: [{ name: 'a.platform.x', by: 'cert-manager', from: row.from, to: row.to }] });
    expect(seen.openbao).toEqual({ state: 'silent' });
  });
  it('the names are missing in another cluster, and that is not an empty list', () => {
    const { certificates: _c, ...numbers } = { ...ca, settings: { default_days: 20, max_days: 90 } };
    expect(of(viewOf({ ca: numbers })).ca).not.toHaveProperty('certificates');
    expect(of(viewOf({ ca: numbers })).ca!.settings).toEqual({ defaultDays: 20, maxDays: 90 });
  });
  it('has what the host refused, and the ones that ended', () => {
    expect(of(viewOf({ ca: { ...ca, host_problems: ['extra_names[0]: no'], ended: 2 } })).ca).toMatchObject({ hostProblems: ['extra_names[0]: no'], ended: 2 });
    expect(of(viewOf({ ca })).ca).not.toHaveProperty('hostProblems');
  });
  it('who only reads does not get its texts', () => {
    const view = viewOf({ ca, openbao });
    expect(of(zoneForReaders(view)).ca).toMatchObject({ detail: '', total: 7 });
    expect(of(view).ca!.detail).not.toBe('');
  });
});
