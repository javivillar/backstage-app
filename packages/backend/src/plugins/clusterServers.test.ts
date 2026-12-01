import type { ZoneView } from './clusterZone';
import { deleteServer, refuseServer, serverAddresses, serverDeletePullText, serverFileName, type ServerFile, serverPullText, type ServerRequest, serverSlug, serverVmName } from './clusterServers';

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
  } },
  catalog: [{ name: 'nato', status: 'complete', enabled: true, programs: [
    { name: 'sirtap', n: 1, kind: 'programme', declared: true, ok: true, cluster: 'oneke-nato-sirtap' },
    { name: 'cistest', n: 2, kind: 'programme', declared: true, ok: true },
    { name: 'novmca', n: 3, kind: 'programme', declared: true, ok: true },
    { name: 'half', n: 4, kind: 'programme', declared: true, ok: false },
    { name: 'landing', n: 5, kind: 'landing', declared: true, ok: true },
  ] }],
  zones: [{ name: 'nato', status: 'complete', programs: [
    programme('sirtap', 1, { cluster: { name: 'oneke-nato-sirtap', state: 'RUNNING', roles: { master: 2 } }, servers: { backup: backupServer } }),
    programme('cistest', 2),
    programme('novmca', 3, { vmCa: false }),
    programme('half', 4, { networks: [net('half', 'pub', 'public', 4), net('half', 'priv', 'private', 104), net('half', 'admin', 'admin', 154, false)] }),
    programme('landing', 5, { kind: 'landing', networks: [], servers: undefined, vmCa: undefined, keptDisks: undefined }),
  ] }],
});
const core = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'core', cpu: 2, memory_mb: 6144, data_gb: 40, ...more });
const backup = (more: Partial<ServerRequest> = {}): ServerRequest => ({ zone: 'nato', program: 'cistest', kind: 'backup', cpu: 2, memory_mb: 2048, data_gb: 100, vault: 'folder', ...more });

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

  it('refuses a kind that is not core or backup, and a segregation that is not a programme or does not exist', () => {
    expect(refuseServer(view(), [], [], core({ kind: 'harbor' }))).toMatch(/one of core, backup/);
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
    expect(deleteServer(view(), undefined, 'nato', 'cistest', 'harbor', 'u')).toMatch(/one of core, backup/);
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
