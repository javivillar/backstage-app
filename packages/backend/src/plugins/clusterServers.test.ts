import { summariseZone, type ZoneView } from './clusterZone';
import { cidrErrors, deleteServer, jumpListsOf, keyError, operatorErrors, refuseServer, serverAddresses, serverDeleteMessage, serverDeletePullText, serverFileName, type ServerFile, serverMessage, serverPullText, type ServerRequest, serverSlug, serverVmName } from './clusterServers';

const net = (program: string, suffix: string, role: string, octet: number, exists = true) => ({ name: `nato-${program}-${suffix}`, role, cidr: `10.102.${octet}.0/24`, vlan: 2000 + octet, exists, leases: 0, drift: [] });
const five = (program: string, n: number) => [net(program, 'pub', 'public', n), net(program, 'common', 'common', 50 + n), net(program, 'priv', 'private', 100 + n), net(program, 'admin', 'admin', 150 + n), net(program, 'backup', 'backup', 200 + n)];
const backupServer = {
  name: 'vm-nato-sirtap-backup-0', kind: 'backup', id: '41', state: 'RUNNING', cpu: 2, memoryMb: 4096,
  disks: [{ name: 'vm-nato-sirtap-backup-0-data', gb: 200, kind: 'data' }], addresses: { common: '10.102.51.6', backup: '10.102.201.6', admin: '10.102.151.6' }, aliases: [], checks: [],
};
type Program = ZoneView['zones'][number]['programs'][number];
const programme = (name: string, n: number, more: Partial<Program> = {}): Program => ({ name, id: `nato-${name}`, status: '', ok: true, kind: 'programme', networks: five(name, n), securityGroups: [], vms: [], vmCa: true, servers: {}, keptDisks: [], ...more });

/** nato: sirtap (cluster, backup server), cistest (nothing yet), novmca (no VM CA), half (three networks), landing. */
const view = (): ZoneView => ({
  warnings: [], drift: [], domain: 'iaas.refresquito.io',
  servers: { policy: {
    core: { image: 'refresquito-core-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memoryMb: [4096, 6144, 8192], dataGb: [20, 40, 80], address: 5, aliases: ['keycloak', 'ca', 'secrets'] },
    backup: { image: 'refresquito-backup-ubuntu2404-0.1.0', registered: true, cpu: [2, 4], memoryMb: [2048, 4096], dataGb: [100, 200, 500], address: 6, aliases: ['backup'], vault: ['folder'] },
    jump: { image: 'refresquito-jump-ubuntu2404-0.1.0', registered: true, cpu: [2], memoryMb: [2048, 4096], dataGb: [10, 20], address: 7, aliases: ['jump'] },
  } },
  catalog: [{ name: 'nato', status: 'complete', enabled: true, block: '10.102.0.0/16', programs: [
    { name: 'sirtap', n: 1, kind: 'programme', declared: true, ok: true, cluster: 'oneke-nato-sirtap' },
    { name: 'cistest', n: 2, kind: 'programme', declared: true, ok: true },
    { name: 'novmca', n: 3, kind: 'programme', declared: true, ok: true },
    { name: 'half', n: 4, kind: 'programme', declared: true, ok: false },
    { name: 'landing', n: 5, kind: 'landing', declared: true, ok: true },
  ] }],
  zones: [{ name: 'nato', status: 'complete', transit: { name: 'nato-transit', cidr: '172.31.0.0/24', exists: true, leases: 0, drift: [], hostIp: '10.102.255.1' }, programs: [
    programme('sirtap', 1, { cluster: { name: 'oneke-nato-sirtap', state: 'RUNNING', roles: { master: 2 } }, servers: { backup: backupServer } }),
    programme('cistest', 2),
    programme('novmca', 3, { vmCa: false }),
    programme('half', 4, { networks: [net('half', 'pub', 'public', 4), net('half', 'priv', 'private', 104), net('half', 'admin', 'admin', 154, false)] }),
    programme('landing', 5, { kind: 'landing', networks: [], servers: undefined, vmCa: undefined, keptDisks: undefined }),
  ] }],
});
const core = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40, ...more });
const backup = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'backup', cpu: 2, memory_mb: 2048, data_gb: 100, vault: 'folder', ...more });
const ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGLVE67JFtqiJDFYNlp7FAqgvon3fdYTDzEhkslIKgRj ana@laptop';
const ECDSA = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBM/btKzzMkrb4f+vX5dSrziaa9RbqIcId9gjHiJEN16BbaaoM6ok7YKQO/U89kcjZYUF3ci3V8u7FsspTbz0dO4=';
/** An ssh-rsa public key line whose modulus has that many bits (type, e, n as the OpenSSH wire format has them). */
const rsa = (bits: number) => {
  const field = (b: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(b.length);
    return Buffer.concat([len, b]);
  };
  const n = Buffer.alloc(bits / 8 + 1, 0xab);
  n[0] = 0;
  return `ssh-rsa ${Buffer.concat([field(Buffer.from('ssh-rsa')), field(Buffer.from([1, 0, 1])), field(n)]).toString('base64')}`;
};
const jump = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'jump', cpu: 2, memory_mb: 2048, data_gb: 10, admin_cidrs: ['192.168.10.0/24', '203.0.113.7'], operators: [{ name: 'ana', ssh_key: ED25519 }], ...more });

describe('cluster servers asked from the console', () => {
  it('names the file, the VM and the branch like the host', () => {
    expect(serverFileName('nato', 'sirtap', 'core')).toBe('nato-sirtap-core.json');
    expect(serverVmName('nato', 'sirtap', 'backup')).toBe('vm-nato-sirtap-backup-0');
    expect(serverSlug('nato', 'sirtap', 'core')).toBe('server-nato-sirtap-core');
    expect(serverSlug('nato', 'sirtap', 'core', true)).toBe('serverdel-nato-sirtap-core');
    expect(serverAddresses(view(), 'nato', 'sirtap', 'core')).toEqual({ common: '10.102.51.5', backup: '10.102.201.5', admin: '10.102.151.5' });
    expect(serverAddresses(view(), 'nato', 'cistest', 'backup')).toEqual({ common: '10.102.52.6', backup: '10.102.202.6', admin: '10.102.152.6' });
  });

  it('accepts a core and a backup server of a programme with its networks, its VM CA and a registered image', () => {
    expect(refuseServer(view(), [], [], core())).toBeUndefined();
    expect(refuseServer(view(), [], [], backup())).toBeUndefined();
    // a file that asks its deletion does not stand in the way of asking it again
    expect(refuseServer(view(), [{ zone: 'nato', program: 'cistest', kind: 'core', delete: true }], [], core())).toBeUndefined();
  });

  it('refuses with the reason when the host is older than the cluster servers', () => {
    const old = view();
    delete old.servers;
    expect(refuseServer(old, [], [], core())).toMatch(/does not publish cluster servers yet/);
  });

  it('refuses a kind that is not core, backup or jump, and a segregation that is not a programme or does not exist', () => {
    expect(refuseServer(view(), [], [], core({ kind: 'harbor' }))).toMatch(/one of core, backup, jump/);
    expect(refuseServer(view(), [], [], core({ program: 'landing' }))).toMatch(/nato\/landing is a landing segregation: only a programme has cluster servers/);
    expect(refuseServer(view(), [], [], core({ program: 'nope' }))).toMatch(/no segregation nato\/nope yet/);
  });

  it('refuses while the five networks are not all in OpenNebula', () => {
    expect(refuseServer(view(), [], [], core({ program: 'half' }))).toMatch(/does not have its five networks in OpenNebula yet \(missing: common, admin, backup\)/);
  });

  it('refuses a programme without its VM certificate authority, naming the host command', () => {
    expect(refuseServer(view(), [], [], core({ program: 'novmca' }))).toMatch(/no VM certificate authority.*sudo \.\/configuration\.py vm-pki nato novmca/);
  });

  it('refuses an image that is not registered', () => {
    const v = view();
    v.servers!.policy.backup!.registered = false;
    expect(refuseServer(v, [], [], backup())).toMatch(/refresquito-backup-ubuntu2404-0\.1\.0 is not registered/);
    expect(refuseServer(v, [], [], core())).toBeUndefined();
  });

  it('refuses a size outside the lists of the policy', () => {
    expect(refuseServer(view(), [], [], core({ cpu: 8 }))).toMatch(/vCPU is one of 2, 4/);
    expect(refuseServer(view(), [], [], core({ memory_mb: 2048 }))).toMatch(/Memory \(MB\) is one of 4096, 6144, 8192/);
    expect(refuseServer(view(), [], [], core({ data_gb: 100 }))).toMatch(/data disk \(GB\) is one of 20, 40, 80/);
    expect(refuseServer(view(), [], [], core({ cpu: Number('x') }))).toMatch(/vCPU/);
  });

  it('takes the vault only for backup, and only where the policy offers it now', () => {
    expect(refuseServer(view(), [], [], backup({ vault: 'disk' }))).toMatch(/one of folder/);
    expect(refuseServer(view(), [], [], backup({ vault: undefined }))).toMatch(/one of folder/);
    expect(refuseServer(view(), [], [], core({ vault: 'folder' }))).toMatch(/Only the backup server/);
  });

  it('keeps one of each per programme: the live one, the one in git, the one of an open pull request', () => {
    expect(refuseServer(view(), [], [], backup({ program: 'sirtap' }))).toMatch(/already has its backup server \(vm-nato-sirtap-backup-0\)/);
    expect(refuseServer(view(), [{ zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 4096, data_gb: 20 }], [], core())).toMatch(/already asked in git/);
    expect(refuseServer(view(), [{ zone: 'nato', program: 'cistest', kind: 'backup' }], [], core())).toBeUndefined();
    expect(refuseServer(view(), [], [{ branch: 'console/server-nato-cistest-core-mc4a1b' }], core())).toMatch(/already a pull request for the core server of nato\/cistest/);
    // the pull request of another kind, of a deletion, or of a programme whose name only starts the same: not this one
    expect(refuseServer(view(), [], [{ branch: 'console/server-nato-cistest-backup-mc4a1b' }, { branch: 'console/serverdel-nato-cistest-core-mc4a1b' }, { branch: 'console/server-nato-cistest-core-core-mc4a1b' }], core())).toBeUndefined();
  });

  it('never deletes a core server while its programme has a cluster, running or asked in git', () => {
    const v = view();
    v.zones[0].programs[0].servers = { core: { ...backupServer, name: 'vm-nato-sirtap-core-0', kind: 'core' }, backup: backupServer };
    expect(deleteServer(v, undefined, 'nato', 'sirtap', 'core', 'u')).toMatch(/has the cluster oneke-nato-sirtap: its core server is not deleted/);
    const file: ServerFile = { zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40 };
    expect(deleteServer(v, file, 'nato', 'cistest', 'core', 'u', [{ zone: 'nato', program: 'cistest' }])).toMatch(/A cluster of nato\/cistest is asked in git/);
    // a cluster on its way out no longer holds it
    expect(deleteServer(v, file, 'nato', 'cistest', 'core', 'u', [{ zone: 'nato', program: 'cistest', delete: true }])).toMatchObject({ delete: true });
  });

  it('deletes a backup server also with a cluster: the file with delete, the sizes it had', () => {
    const file: ServerFile = { zone: 'nato', program: 'sirtap', kind: 'backup', cpu: 2, memory_mb: 4096, data_gb: 200, vault: 'folder', requested_by: 'user:default/old' };
    const out = deleteServer(view(), file, 'nato', 'sirtap', 'backup', 'user:default/javi', [{ zone: 'nato', program: 'sirtap' }]);
    expect(out).toMatchObject({ zone: 'nato', program: 'sirtap', kind: 'backup', cpu: 2, memory_mb: 4096, data_gb: 200, vault: 'folder', delete: true, requested_by: 'user:default/javi' });
    // a server made by hand on the host has no file: the sizes come from the VM
    expect(deleteServer(view(), undefined, 'nato', 'sirtap', 'backup', 'u')).toMatchObject({ zone: 'nato', program: 'sirtap', kind: 'backup', cpu: 2, memory_mb: 4096, data_gb: 200, vault: 'folder', delete: true });
  });

  it('refuses a deletion with nothing to delete, already asked, or with its pull request open', () => {
    expect(deleteServer(view(), undefined, 'nato', 'cistest', 'core', 'u')).toMatch(/There is no core server in nato\/cistest/);
    expect(deleteServer(view(), undefined, 'nato', 'cistest', 'harbor', 'u')).toMatch(/one of core, backup, jump/);
    expect(deleteServer(view(), { zone: 'nato', program: 'sirtap', kind: 'backup', delete: true }, 'nato', 'sirtap', 'backup', 'u')).toMatch(/already asked/);
    expect(deleteServer(view(), undefined, 'nato', 'sirtap', 'backup', 'u', [], [{ branch: 'console/serverdel-nato-sirtap-backup-mc4a1b' }])).toMatch(/already a pull request deleting the backup server/);
    expect(deleteServer(view(), undefined, 'nato', 'sirtap', 'backup', 'u', [], [{ branch: 'console/server-nato-sirtap-backup-mc4a1b' }])).toMatchObject({ delete: true });
  });

  it('says in the pull request what the host does once merged', () => {
    const text = serverPullText(view(), { zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40 });
    expect(text).toContain('creates the VM `vm-nato-cistest-core-0`');
    expect(text).toContain('| eth0 | common | 10.102.52.5 |');
    expect(text).toContain('| eth1 | backup | 10.102.202.5 |');
    expect(text).toContain('| eth2 | admin | 10.102.152.5 |');
    expect(text).toContain('Persistent data disk `vm-nato-cistest-core-0-data` of 40 GB');
    expect(text).toContain('`keycloak.nato.cistest.iaas.refresquito.io`');
    expect(text).toMatch(/sign the intermediate CA request.*unseal OpenBao/);
    expect(serverPullText(view(), { zone: 'nato', program: 'cistest', kind: 'backup', cpu: 2, memory_mb: 2048, data_gb: 100, vault: 'folder' })).toMatch(/folder of the data disk[\s\S]*client key/);
    const del = serverDeletePullText({ zone: 'nato', program: 'sirtap', kind: 'backup' });
    expect(del).toContain('terminates the VM `vm-nato-sirtap-backup-0`');
    expect(del).toContain('`vm-nato-sirtap-backup-0-data` is KEPT');
    expect(del).toContain('--purge-data');
  });
});

describe('the jump server asked from the console', () => {
  it('accepts a jump server with its administrator networks and operators, on public and admin at .7', () => {
    expect(refuseServer(view(), [], [], jump())).toBeUndefined();
    expect(serverAddresses(view(), 'nato', 'cistest', 'jump')).toEqual({ public: '10.102.2.7', admin: '10.102.152.7' });
    expect(serverVmName('nato', 'cistest', 'jump')).toBe('vm-nato-cistest-jump-0');
    expect(serverFileName('nato', 'cistest', 'jump')).toBe('nato-cistest-jump.json');
  });

  it('refuses a jump server without its lists, and the lists or a vault on another kind', () => {
    expect(refuseServer(view(), [], [], jump({ admin_cidrs: undefined, operators: undefined }))).toMatch(/The lists of the jump server: admin_cidrs is missing; operators is missing\./);
    expect(refuseServer(view(), [], [], jump({ vault: 'folder' }))).toMatch(/Only the backup server/);
    expect(refuseServer(view(), [], [], core({ admin_cidrs: ['192.168.10.0/24'] }))).toMatch(/Only the jump server has administrator networks and operators/);
    expect(refuseServer(view(), [], [], backup({ operators: [{ name: 'ana', ssh_key: ED25519 }] }))).toMatch(/Only the jump server/);
    expect(refuseServer(view(), [], [], jump({ cpu: 4 }))).toMatch(/vCPU is one of 2/);
  });

  it('checks the administrator networks as the host: IPv4, a /24 or narrower, from outside the installation, 1 to 16', () => {
    expect(cidrErrors(view(), ['192.168.10.0/24', '203.0.113.7', '198.51.100.9/32', '192.168.20.130/25'])).toEqual([]);
    expect(cidrErrors(view(), [])).toEqual(['admin_cidrs: at least one administrator address (nobody could reach the jump server)']);
    expect(cidrErrors(view(), Array.from({ length: 17 }, (_, i) => `192.168.${i}.0/24`))).toEqual(['admin_cidrs: at most 16 networks']);
    expect(cidrErrors(view(), '192.168.10.0/24')).toEqual(['admin_cidrs must be a list of IPv4 addresses or networks']);
    expect(cidrErrors(view(), ['192.168.0.0/16'])).toEqual(["admin_cidrs: 192.168.0.0/16 is wider than a /24: name the administrators' addresses, not a whole network"]);
    expect(cidrErrors(view(), ['10.102.152.0/24'])).toEqual(['admin_cidrs: 10.102.152.0/24 is inside the installation itself: administrators arrive from outside it']);
    // the host address of a zone is inside the block, and still allowed
    expect(cidrErrors(view(), ['10.102.255.1'])).toEqual([]);
    expect(cidrErrors(view(), ['300.1.1.1', 'fe80::1', '192.168.1.0/33', '010.1.1.1', 7])).toEqual([
      'admin_cidrs: 300.1.1.1 is not an IPv4 address or network',
      'admin_cidrs: fe80::1 is not an IPv4 address or network',
      'admin_cidrs: 192.168.1.0/33 is not an IPv4 address or network',
      'admin_cidrs: 010.1.1.1 is not an IPv4 address or network',
      'admin_cidrs: an entry is not an IPv4 address or network',
    ]);
  });

  it('checks the operators as the host: a Linux name, not reserved, not twice, one acceptable public key', () => {
    expect(operatorErrors([{ name: 'ana', ssh_key: ED25519 }, { name: 'luis_2', ssh_key: ECDSA }, { name: 'ops', ssh_key: rsa(3072) }])).toEqual([]);
    expect(operatorErrors([])).toEqual(['operators: at least one operator (nobody could log in)']);
    expect(operatorErrors(Array.from({ length: 33 }, (_, i) => ({ name: `op${i}`, ssh_key: ED25519 })))).toEqual(['operators: at most 32']);
    expect(operatorErrors([{ name: 'ana' }])).toEqual(['operators: entry 1 needs name and ssh_key']);
    expect(operatorErrors([{ name: 'Ana', ssh_key: ED25519 }])[0]).toMatch(/entry 1: the name must be a Linux user name/);
    expect(operatorErrors([{ name: 'root', ssh_key: ED25519 }, { name: 'refresquito', ssh_key: ED25519 }])).toEqual(['operators: root is a reserved name', 'operators: refresquito is a reserved name']);
    expect(operatorErrors([{ name: 'ana', ssh_key: ED25519 }, { name: 'ana', ssh_key: ED25519 }])).toEqual(['operators: ana is listed twice']);
    expect(operatorErrors([{ name: 'ana', ssh_key: 'nope' }])[0]).toMatch(/^operators: ana: the key must start with its type/);
  });

  it('takes one public key in OpenSSH format, of a type it accepts, RSA from 3072 bits, never with options', () => {
    expect(keyError(ED25519)).toBe('');
    expect(keyError(ECDSA)).toBe('');
    expect(keyError(rsa(4096))).toBe('');
    expect(keyError(rsa(2048))).toBe('an RSA key needs 3072 bits or more (this one has 2048); better, an ed25519 key');
    expect(keyError(`from="10.0.0.1" ${ED25519}`)).toMatch(/must start with its type/);
    expect(keyError(`ssh-dss ${ED25519.split(' ')[1]}`)).toMatch(/must start with its type/);
    expect(keyError(`${ED25519}\n${ED25519}`)).toBe('the key must be one line of text');
    expect(keyError('ssh-ed25519 AAAA!!!')).toBe('the key is not a public key in OpenSSH format');
    expect(keyError(`ecdsa-sha2-nistp256 ${ED25519.split(' ')[1]}`)).toBe('the key is not of the type it declares');
    expect(keyError(`${ED25519} a "quoted" comment`)).toMatch(/the comment of the key/);
    expect(keyError(`${ED25519} ${'x'.repeat(121)}`)).toMatch(/at most 120 printable characters/);
  });

  it('reads the two lists sent as JSON text', () => {
    expect(jumpListsOf({ admin_cidrs: '["192.168.10.0/24"]', operators: '[{"name":"ana","ssh_key":"k"}]' })).toEqual({ admin_cidrs: ['192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: 'k' }] });
    expect(jumpListsOf({ zone: 'nato' })).toEqual({});
    expect(jumpListsOf({ operators: 'ana' })).toBe('operators must be a JSON list.');
  });

  it('deletes a jump server, also with a cluster, keeping its lists in the file', () => {
    const file: ServerFile = { zone: 'nato', program: 'sirtap', kind: 'jump', cpu: 2, memory_mb: 2048, data_gb: 10, admin_cidrs: ['192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: ED25519 }] };
    expect(deleteServer(view(), file, 'nato', 'sirtap', 'jump', 'u', [{ zone: 'nato', program: 'sirtap' }])).toMatchObject({ ...file, delete: true, requested_by: 'u' });
  });

  it('says in the pull request its two interfaces, its lists and how the operators log in', () => {
    const text = serverPullText(view(), { zone: 'nato', program: 'cistest', kind: 'jump', cpu: 2, memory_mb: 2048, data_gb: 10, admin_cidrs: ['192.168.10.0/24'], operators: [{ name: 'ana', ssh_key: ED25519 }] });
    expect(text).toContain('Two interfaces');
    expect(text).toContain('| eth0 | public | 10.102.2.7 |');
    expect(text).toContain('| eth1 | admin | 10.102.152.7 |');
    expect(text).not.toContain('| eth2 |');
    expect(text).toContain('Port 22 only from the administrator networks: `192.168.10.0/24`');
    expect(text).toContain('Operators, one public key each: `ana`.');
    expect(text).not.toContain('AAAAC3');
    expect(text).toContain('`jump.nato.cistest.iaas.refresquito.io`');
    expect(text).toContain('ssh <name>@10.102.2.7');
  });
});

describe('the network sensor asked from the console', () => {
  /** What the host publishes for the kind (servers.policy.ids of topology.json): on and ready, unless a test says otherwise. */
  const rawPolicy = { image: 'refresquito-ids-ubuntu2404-0.1.1', registered: true, cpu: [2, 4], memory_mb: [4096, 8192], data_gb: [30, 60, 100], address: 9, aliases: ['ids'], enabled: true, span_ready: true, span_why: '' };
  const rawSensor = {
    name: 'vm-nato-sirtap-ids-0', kind: 'ids', id: '43', state: 'RUNNING', image: 'refresquito-ids-ubuntu2404-0.1.1', cpu: 2, memory_mb: 4096, disks: [{ name: 'vm-nato-sirtap-ids-0-system', gb: 60, kind: 'system' }],
    addresses: { common: '10.102.51.9', admin: '10.102.151.9' }, aliases: ['ids.nato.sirtap.iaas.refresquito.io'],
    checks: [
      { id: 'suricata', label: 'Suricata', ok: true, detail: '' },
      { id: 'copy', label: 'Copy of the traffic', ok: false, detail: 'nothing for 12 minutes' },
      { id: 'rules', label: 'Rules', ok: true, detail: '2026-12-20' },
      { id: 'wazuh', label: 'Wazuh', ok: null, detail: '' },
    ],
  };
  const published = (policy: object, servers: object = {}) => summariseZone({ servers: { policy }, zones: [{ name: 'nato', programs: [{ name: 'sirtap', id: 'nato-sirtap', networks: [], servers }] }] });
  /** The view of the other tests, with the policy of the sensor and 8 GB free. */
  const withIds = (more: object = {}, freeMemoryMb: number | undefined = 8192): ZoneView => {
    const v = view();
    v.servers!.policy.ids = published({ ids: { ...rawPolicy, ...more } }).servers!.policy.ids;
    v.capacity = { freeMemoryMb };
    return v;
  };
  const ids = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'ids', cpu: 2, memory_mb: 4096, data_gb: 30, ...more });
  const file: ServerFile = { zone: 'nato', program: 'sirtap', kind: 'ids', cpu: 2, memory_mb: 4096, data_gb: 60 };

  it('asks for a sensor', () => {
    expect(refuseServer(withIds(), [], [], ids())).toBeUndefined();
    expect(serverFileName('nato', 'cistest', 'ids')).toBe('nato-cistest-ids.json');
    expect(serverVmName('nato', 'cistest', 'ids')).toBe('vm-nato-cistest-ids-0');
    // common and admin at .9; the interface that listens to the copy has no address
    expect(serverAddresses(withIds(), 'nato', 'cistest', 'ids')).toEqual({ common: '10.102.52.9', admin: '10.102.152.9' });
    expect(refuseServer(withIds(), [], [], ids({ data_gb: 40 }))).toMatch(/system disk \(GB\) is one of 30, 60, 100/);
    expect(refuseServer(withIds(), [], [], ids({ vault: 'folder' }))).toMatch(/Only the backup server/);
    expect(refuseServer(withIds(), [file], [], ids({ program: 'sirtap' }))).toMatch(/already asked in git/);
  });

  it('refuses it when off, not ready (with span_why), or with too little free memory', () => {
    expect(refuseServer(withIds({ enabled: false, span_ready: false, span_why: 'off' }), [], [], ids())).toMatch(/network sensor is off on this host.*\[servers\.ids\]/);
    expect(refuseServer(withIds({ span_ready: false, span_why: 'another KVM host is enabled: kvm-b' }), [], [], ids())).toBe('The host cannot copy the traffic to a sensor yet: another KVM host is enabled: kvm-b');
    // anything that is not a clear yes is a no
    expect(refuseServer(withIds({ enabled: 'yes' }), [], [], ids())).toMatch(/is off/);
    expect(refuseServer(withIds({ span_ready: undefined, span_why: undefined }), [], [], ids())).toMatch(/cannot copy the traffic to a sensor yet/);
    expect(refuseServer(withIds({}, 4000), [], [], ids())).toMatch(/4 GiB of memory.*3\.9 GiB free/);
    // what is free is never rounded up to what is asked
    expect(refuseServer(withIds({}, 4095), [], [], ids())).toBe('The sensor takes 4 GiB of memory and the host has 3.9 GiB free.');
    expect(refuseServer(withIds({ memory_mb: [4100] }, 4098), [], [], ids({ memory_mb: 4100 }))).toBe('The sensor takes 4100 MB of memory and the host has 4098 MB free.');
    expect(refuseServer(withIds({}, 4096), [], [], ids())).toBeUndefined();
    // a capacity the host could not read refuses nothing, and the other kinds are asked as before
    const unread = withIds();
    unread.capacity = undefined;
    expect(refuseServer(unread, [], [], ids())).toBeUndefined();
    expect(refuseServer(withIds({ enabled: false }, 100), [], [], core())).toBeUndefined();
  });

  it('reads the four checks', () => {
    const v = published({ ids: rawPolicy }, { ids: rawSensor });
    expect(v.servers?.policy.ids).toEqual({ image: 'refresquito-ids-ubuntu2404-0.1.1', registered: true, cpu: [2, 4], memoryMb: [4096, 8192], dataGb: [30, 60, 100], address: 9, aliases: ['ids'], enabled: true, spanReady: true, spanWhy: '' });
    const sensor = v.zones[0].programs[0].servers?.ids;
    expect(sensor).toMatchObject({ name: 'vm-nato-sirtap-ids-0', addresses: { common: '10.102.51.9', admin: '10.102.151.9' } });
    expect(sensor?.disks).toEqual([{ name: 'vm-nato-sirtap-ids-0-system', gb: 60, kind: 'system' }]);
    expect(sensor?.checks.map(c => [c.id, c.ok, c.detail])).toEqual([['suricata', true, undefined], ['copy', false, 'nothing for 12 minutes'], ['rules', true, '2026-12-20'], ['wazuh', null, undefined]]);
  });

  it('a host without the kind gives no error', () => {
    const v = published({ jump: { image: 'refresquito-jump-ubuntu2404-0.1.0' } }, { core: null, backup: null, jump: null });
    expect(v.servers?.policy.ids).toBeUndefined();
    expect(v.servers?.policy.jump).not.toHaveProperty('enabled');
    expect(v.zones[0].programs[0].servers?.ids).toBeUndefined();
    expect(refuseServer(view(), [], [], ids())).toMatch(/no policy for the ids server/);
    expect(refuseServer(view(), [], [], jump())).toBeUndefined();
  });

  it('deletes a sensor, also with a cluster, with the sizes it had', () => {
    expect(deleteServer(withIds(), file, 'nato', 'sirtap', 'ids', 'u', [{ zone: 'nato', program: 'sirtap' }])).toMatchObject({ ...file, delete: true, requested_by: 'u' });
    // made by hand on the host: no file, and its only disk is the one of the system
    const v = withIds();
    v.zones[0].programs[0].servers = { ids: { ...backupServer, name: 'vm-nato-sirtap-ids-0', kind: 'ids', disks: [{ name: 'system', gb: 30, kind: 'system' }] } };
    expect(deleteServer(v, undefined, 'nato', 'sirtap', 'ids', 'u')).toMatchObject({ kind: 'ids', cpu: 2, memory_mb: 4096, data_gb: 30, delete: true });
  });

  it('says in the pull request that it only listens, and that deleting it loses its history', () => {
    const text = serverPullText(withIds(), { ...file, program: 'cistest' });
    expect(text).toContain('| eth0 | common | 10.102.52.9 |');
    expect(text).toContain('| eth1 | span | no address: it only listens to the copy |');
    expect(text).toContain('| eth2 | admin | 10.102.152.9 |');
    expect(text).toContain('One disk, the one of the system, of 60 GB');
    expect(text).toContain('It does not block');
    expect(text).not.toMatch(/data disk `|ssh <name>|undefined/);
    const del = serverDeletePullText(file);
    expect(del).toContain('terminates the VM `vm-nato-sirtap-ids-0`');
    expect(del).toMatch(/history of the sensor is lost/);
    expect(del).toMatch(/copy of the traffic/);
    expect(del).not.toMatch(/KEPT|--purge-data/);
  });

  it('titles the pull requests; the ones of the other kinds as before', () => {
    expect(serverMessage(file)).toBe('console: new ids server of nato/sirtap (vm-nato-sirtap-ids-0, 2 vCPU, 4096 MB, 60 GB system disk)');
    expect(serverDeleteMessage(file)).toBe('console: delete the ids server of nato/sirtap (vm-nato-sirtap-ids-0; its history is lost)');
    const c: ServerFile = { zone: 'nato', program: 'sirtap', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40 };
    expect(serverMessage(c)).toBe('console: new core server of nato/sirtap (vm-nato-sirtap-core-0, 2 vCPU, 6144 MB, 40 GB data)');
    expect(serverDeleteMessage(c)).toBe('console: delete the core server of nato/sirtap (vm-nato-sirtap-core-0; its data disk is kept)');
  });
});
