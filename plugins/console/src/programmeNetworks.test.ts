import { addressingOf, ifacesKey, MAX_PROGRAMMES, netRole, networkCounts, nodeInterfaces, otherNetworks, plannedNetworks, programmeLimit, programmeNetworks, purposeKey, rolesOfKind, routerKey } from './programmeNetworks';
import type { ZoneNetwork, ZoneVm } from './zone';

const nato = { block: '10.102.0.0/16', vlanBase: 2000 };
const net = (suffix: string, role: string | undefined, octet: number, exists = true): ZoneNetwork => ({ name: `nato-sirtap-${suffix}`, role, cidr: `10.102.${octet}.0/24`, vlan: 2000 + octet, exists, leases: 0, drift: [] });
const two = [net('pub', 'public', 1), net('priv', 'private', 101)];
const five = [net('pub', 'public', 1), net('common', 'common', 51), net('priv', 'private', 101), net('admin', 'admin', 151), net('backup', 'backup', 201)];
const node = (name: string, role: string, networks: string[]): ZoneVm => ({ id: name, name, state: 'ACTIVE', role, ips: [], nics: networks.map((network, i) => ({ network, ip: `10.102.0.${i + 1}` })) });

describe('the five networks of a programme', () => {
  it('derives the five networks of programme n: third octet and VLAN n, 50+n, 100+n, 150+n, 200+n', () => {
    expect(plannedNetworks('nato', 'sirtap', 1, 'programme', nato).map(x => [x.role, x.name, x.cidr, x.vlan, x.onRouter])).toEqual([
      ['public', 'nato-sirtap-pub', '10.102.1.0/24', 2001, true],
      ['common', 'nato-sirtap-common', '10.102.51.0/24', 2051, true],
      ['private', 'nato-sirtap-priv', '10.102.101.0/24', 2101, false],
      ['admin', 'nato-sirtap-admin', '10.102.151.0/24', 2151, true],
      ['backup', 'nato-sirtap-backup', '10.102.201.0/24', 2201, false],
    ]);
    expect(plannedNetworks('nato', 'last', 50, 'programme', nato).map(x => x.cidr)).toEqual(['10.102.50.0/24', '10.102.100.0/24', '10.102.150.0/24', '10.102.200.0/24', '10.102.250.0/24']);
  });

  it('common, a landing zone and an integration zone keep two networks', () => {
    expect(rolesOfKind('programme')).toHaveLength(5);
    for (const kind of ['common', 'landing', 'integration'] as const) {
      expect(plannedNetworks('nato', kind, 3, kind, nato).map(x => [x.name, x.cidr, x.vlan])).toEqual([
        [`nato-${kind}-pub`, '10.102.3.0/24', 2003],
        [`nato-${kind}-priv`, '10.102.103.0/24', 2103],
      ]);
    }
  });

  it('gives only the names when n or the zone are not known', () => {
    expect(plannedNetworks('nato', 'sirtap', undefined, 'programme', nato).map(x => [x.name, x.cidr, x.vlan])).toEqual([
      ['nato-sirtap-pub', undefined, undefined],
      ['nato-sirtap-common', undefined, undefined],
      ['nato-sirtap-priv', undefined, undefined],
      ['nato-sirtap-admin', undefined, undefined],
      ['nato-sirtap-backup', undefined, undefined],
    ]);
    const noBase = plannedNetworks('nato', 'sirtap', 1, 'programme', { block: '10.102.0.0/16' })[4];
    expect([noBase.cidr, noBase.vlan]).toEqual(['10.102.201.0/24', undefined]);
  });

  it('a zone holds at most 50 programmes, whatever an older host publishes', () => {
    expect(MAX_PROGRAMMES).toBe(50);
    expect(programmeLimit({ maxProgramN: 99 })).toBe(50);
    expect(programmeLimit({ maxProgramN: 9 })).toBe(9);
    expect(programmeLimit({})).toBe(50);
    expect(programmeLimit(undefined)).toBe(50);
  });

  it('reads the role of a network from what the host says, else from its name', () => {
    expect(netRole({ name: 'x', role: 'public' })).toBe('public');
    expect(netRole({ name: 'x', role: 'priv' })).toBe('private');
    expect(netRole({ name: 'nato-sirtap-admin' })).toBe('admin');
    expect(netRole({ name: 'nato-sirtap-backup', role: '' })).toBe('backup');
    expect(netRole({ name: 'nato-common-pub' })).toBe('public');
    expect(netRole({ name: 'nato-transit' })).toBeUndefined();
  });

  it('reads n, the block and the VLAN base back from a published network', () => {
    expect(addressingOf(two)).toEqual({ n: 1, block: '10.102.0.0/16', vlanBase: 2000 });
    expect(addressingOf([net('priv', 'private', 107)])).toEqual({ n: 7, block: '10.102.0.0/16', vlanBase: 2000 });
    expect(addressingOf([{ name: 'nato-sirtap-pub', role: 'public', cidr: '10.102.1.0/24' }])).toEqual({ n: 1, block: '10.102.0.0/16' });
    expect(addressingOf([])).toBeUndefined();
    expect(addressingOf([{ name: 'nato-transit', cidr: '10.102.0.0/24', vlan: 2000 }])).toBeUndefined();
  });

  it('a programme with two published networks: the other three wait for the next apply of the host, with their subnet and VLAN', () => {
    const nets = programmeNetworks('nato', 'sirtap', 'programme', two);
    expect(nets.map(x => [x.role, x.cidr, x.vlan, x.state])).toEqual([
      ['public', '10.102.1.0/24', 2001, 'created'],
      ['common', '10.102.51.0/24', 2051, 'pending'],
      ['private', '10.102.101.0/24', 2101, 'created'],
      ['admin', '10.102.151.0/24', 2151, 'pending'],
      ['backup', '10.102.201.0/24', 2201, 'pending'],
    ]);
    expect(nets[0].live).toBe(two[0]);
    expect(nets[1].live).toBeUndefined();
    expect(networkCounts(nets)).toEqual({ all: 5, created: 2, pending: 3 });
  });

  it('prefers what the host publishes over the formula, and says when OpenNebula does not have a network', () => {
    const odd = [net('pub', 'public', 1), { ...net('common', 'common', 51), cidr: '10.102.60.0/24', vlan: 2999 }, net('priv', 'private', 101), net('admin', 'admin', 151, false), net('backup', 'backup', 201)];
    const nets = programmeNetworks('nato', 'sirtap', 'programme', odd, { n: 1, ...nato });
    expect(nets.map(x => [x.role, x.cidr, x.vlan, x.state])).toEqual([
      ['public', '10.102.1.0/24', 2001, 'created'],
      ['common', '10.102.60.0/24', 2999, 'created'],
      ['private', '10.102.101.0/24', 2101, 'created'],
      ['admin', '10.102.151.0/24', 2151, 'missing'],
      ['backup', '10.102.201.0/24', 2201, 'created'],
    ]);
    expect(networkCounts(programmeNetworks('nato', 'sirtap', 'programme', five))).toEqual({ all: 5, created: 5, pending: 0 });
  });

  it('a segregation that is not a programme has two networks and nothing pending', () => {
    const landing = [{ ...net('pub', 'public', 3), name: 'nato-landing-pub' }, { ...net('priv', 'private', 103), name: 'nato-landing-priv' }];
    expect(programmeNetworks('nato', 'landing', 'landing', landing).map(x => [x.name, x.state])).toEqual([['nato-landing-pub', 'created'], ['nato-landing-priv', 'created']]);
    expect(otherNetworks('landing', landing)).toEqual([]);
    expect(otherNetworks('programme', [...five, { name: 'nato-sirtap-lab', cidr: '10.102.9.0/24', exists: true, leases: 0, drift: [] }]).map(x => x.name)).toEqual(['nato-sirtap-lab']);
  });

  it('nothing published and nothing known: the names of the design, all pending, without addresses', () => {
    expect(programmeNetworks('nato', 'new', 'programme', []).map(x => [x.name, x.cidr, x.state])).toEqual([
      ['nato-new-pub', undefined, 'pending'],
      ['nato-new-common', undefined, 'pending'],
      ['nato-new-priv', undefined, 'pending'],
      ['nato-new-admin', undefined, 'pending'],
      ['nato-new-backup', undefined, 'pending'],
    ]);
    expect(programmeNetworks('nato', 'new', 'programme', [], { n: 6, ...nato })[4]).toMatchObject({ cidr: '10.102.206.0/24', vlan: 2206, state: 'pending' });
  });

  it('names the purpose and the router leg of each network', () => {
    expect(purposeKey('programme', 'admin')).toBe('net.purpose.admin');
    expect(purposeKey('landing', 'public')).toBe('net.purpose.other.public');
    expect(routerKey('programme', 'public')).toBe('net.router.yes');
    expect(routerKey('programme', 'private')).toBe('net.router.vnf');
    expect(routerKey('programme', 'backup')).toBe('net.router.isolated');
    expect(routerKey('common', 'private')).toBe('net.router.no');
  });
});

describe('the interfaces of the nodes of a cluster', () => {
  it('three interfaces when every node has private, backup and admin', () => {
    const vms = [node('master-0', 'master', ['nato-sirtap-priv', 'nato-sirtap-backup', 'nato-sirtap-admin']), node('worker-0', 'worker', ['nato-sirtap-priv', 'nato-sirtap-backup', 'nato-sirtap-admin']), node('vnf-0', 'vnf', ['nato-sirtap-pub', 'nato-sirtap-priv'])];
    const i = nodeInterfaces(vms, five);
    expect(i).toEqual({ nodes: 2, known: true, has: { private: true, backup: true, admin: true }, three: true });
    expect(ifacesKey(i)).toBe('net.ifaces.three');
  });

  it('one interface in a cluster from before: nothing is shown as existing', () => {
    const i = nodeInterfaces([node('master-0', 'master', ['nato-sirtap-priv']), node('storage-0', 'storage', ['nato-sirtap-priv'])], two);
    expect(i).toEqual({ nodes: 2, known: true, has: { private: true, backup: false, admin: false }, three: false });
    expect(ifacesKey(i)).toBe('net.ifaces.one');
    // one recreated node is not the cluster
    const mixed = nodeInterfaces([node('master-0', 'master', ['nato-sirtap-priv', 'nato-sirtap-backup', 'nato-sirtap-admin']), node('worker-0', 'worker', ['nato-sirtap-priv'])], five);
    expect(mixed.three).toBe(false);
  });

  it('says nothing when the host does not publish the interfaces of the nodes', () => {
    const bare: ZoneVm = { id: '21', name: 'master-0', state: 'ACTIVE', role: 'master', ips: ['10.102.101.17'] };
    const i = nodeInterfaces([bare], two);
    expect(i).toEqual({ nodes: 0, known: false, has: { private: false, backup: false, admin: false }, three: false });
    expect(ifacesKey(i)).toBe('net.ifaces.design');
  });
});
