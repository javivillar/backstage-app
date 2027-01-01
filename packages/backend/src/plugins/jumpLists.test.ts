import type { ServerFile } from './clusterServers';
import type { ClusterServer, ZoneProgram, ZoneView } from './clusterZone';
import { summariseZone } from './clusterZone';
import { changeJump, jumpFields, type JumpChange, jumpPullText, keyFingerprint, withFingerprints } from './jumpLists';

// throw-away public keys and what ssh-keygen -lf prints of each
const ANA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM9CNakbsu7fOC246ebGC6QNN3/aBzbJ7pIFuvrhk9/H ana@test';
const ANA_FP = 'SHA256:VCPKKKX7Xc6PApZnvyGmTWirOXoGJcfWf9fP0HKylac';
const LUIS = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK3qot3yDERdkgBsqq2s3eXcDsbsS1CgUBPi9V2EoBBo luis@test';
const LUIS_FP = 'SHA256:zv5DV8Uw1VNmh3fyK4rjqH8EC6ioYi0nc60iIToUijI';
const OTHER = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ2FpGyZuZmgyNCU0nPBsj5HRN5EGqIrAbbjK8zHTFS9 other@test';
const OTHER_FP = 'SHA256:NhOCEFtcnNaWnkJssXm8cietrZIUuoaj2IADdnwmqMc';
const NOW = '2026-12-31T10:00:00.000Z';

const jump: ClusterServer = {
  name: 'vm-nato-sirtap-jump-0', kind: 'jump', id: '42', state: 'RUNNING', cpu: 2, memoryMb: 2048,
  disks: [{ name: 'vm-nato-sirtap-jump-0-data', gb: 10, kind: 'data' }], addresses: { public: '10.102.1.7' }, aliases: [], checks: [],
  adminCidrs: ['192.168.10.0/24'], operators: ['ana', 'luis'],
  operatorKeys: [{ name: 'ana', fingerprint: ANA_FP }, { name: 'luis', fingerprint: LUIS_FP }],
} as ClusterServer;
const programme = (name: string, server?: ClusterServer) =>
  ({ name, id: `nato-${name}`, status: '', ok: true, kind: 'programme', networks: [], securityGroups: [], vms: [], servers: server ? { jump: server } : {} }) as unknown as ZoneProgram;
const viewOf = (server?: ClusterServer) =>
  ({ warnings: [], drift: [], catalog: [], zones: [{ name: 'nato', status: 'complete', block: '10.102.0.0/16', programs: [programme('sirtap', server), programme('cistest')] }] }) as unknown as ZoneView;
const file: ServerFile = {
  zone: 'nato', program: 'sirtap', kind: 'jump', cpu: 2, memory_mb: 2048, data_gb: 10, admin_cidrs: ['192.168.10.0/24'],
  operators: [{ name: 'ana', ssh_key: ANA }, { name: 'luis', ssh_key: LUIS }], requested_by: 'user:default/javi', requested_at: '2026-12-30T08:00:00Z',
};
/** as it is read from GitHub: with its path and the sha of its content */
const git = { ...file, file: 'configuration/servers/nato-sirtap-jump.json', sha: 'sha-1' };
const ask = (more: Partial<JumpChange> = {}): JumpChange => ({ zone: 'nato', program: 'sirtap', admin_cidrs: file.admin_cidrs, operators: file.operators, base: 'sha-1', ...more });
const change = (more: Partial<JumpChange> = {}, o: { view?: ZoneView; files?: ServerFile[]; pulls?: Array<{ branch: string }> } = {}) =>
  changeJump(o.view ?? viewOf(jump), o.files ?? [git], o.pulls ?? [], ask(more), 'user:default/ana');

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(NOW)));
afterEach(() => jest.useRealTimers());

describe('the change of a jump server', () => {
  it('writes the new lists and keeps the rest of the file', () => {
    expect(change({ admin_cidrs: ['192.168.10.0/24', '192.168.20.0/24'] })).toEqual({ ...file, admin_cidrs: ['192.168.10.0/24', '192.168.20.0/24'], requested_by: 'user:default/ana', requested_at: NOW });
  });
  it('needs a jump server that exists', () => {
    expect(change({ program: 'cistest', base: '' })).toBe('There is no jump server in nato/cistest: create it first.');
    expect(change({}, { view: viewOf() })).toBe('The jump server of nato/sirtap is not created yet: change it when it runs.');
    expect(change({}, { files: [{ ...git, delete: true }] })).toBe('The deletion of the jump server of nato/sirtap is already asked.');
    expect(change({}, { pulls: [{ branch: 'console/serverdel-nato-sirtap-jump-mc4a1b' }] })).toBe('The deletion of the jump server of nato/sirtap is already asked.');
  });
  it('takes one change at a time, over the file that was read', () => {
    expect(change({ admin_cidrs: ['192.168.20.0/24'] }, { pulls: [{ branch: 'console/serverset-nato-sirtap-jump-mc4a1b' }] })).toBe('There is already a change of the jump server of nato/sirtap waiting: finish or cancel it first.');
    expect(change({ admin_cidrs: ['192.168.20.0/24'], base: 'sha-0' })).toBe('Somebody changed the jump server of nato/sirtap meanwhile: reload the page.');
    expect(change({ admin_cidrs: ['192.168.20.0/24'], base: '' })).toBe('Somebody changed the jump server of nato/sirtap meanwhile: reload the page.');
  });
  it('sees a change made by hand in GitHub, which does not renew requested_at', () => {
    const byHand = { ...git, sha: 'sha-2', operators: [...file.operators!, { name: 'eva', ssh_key: OTHER }] };
    expect(change({ admin_cidrs: ['192.168.20.0/24'] }, { files: [byHand] })).toBe('Somebody changed the jump server of nato/sirtap meanwhile: reload the page.');
  });
  it('does not take a silent OpenNebula for a server that is not there', () => {
    expect(change({}, { view: { ...viewOf(), opennebula: false } })).toBe('OpenNebula does not answer the host: try again when it does.');
  });
  it('never leaves it without operators or networks, nor open to wide ones', () => {
    expect(change({ operators: [] })).toContain('at least one operator');
    expect(change({ admin_cidrs: [] })).toContain('at least one administrator address');
    expect(change({ admin_cidrs: ['192.168.0.0/16'] })).toContain('wider than a /24');
    expect(change({ operators: undefined })).toContain('operators is missing');
  });
  it('refuses a private key without repeating it', () => {
    const out = change({ operators: [{ name: 'ana', ssh_key: '-----BEGIN OPENSSH PRIVATE KEY-----SECRETO' }] });
    expect(out).toContain('ana');
    expect(out).not.toContain('SECRETO');
  });
  it('says when nothing changes, whatever the order', () => {
    expect(change({ operators: [...file.operators!].reverse(), admin_cidrs: ['192.168.10.0/24'] })).toBe('Nothing changes in the jump server of nato/sirtap.');
    expect(change({}, { files: [{ ...git, admin_cidrs: ['192.168.10.5'] }] })).toMatchObject({ admin_cidrs: ['192.168.10.0/24'] });
    expect(change({ admin_cidrs: ['192.168.10.5/32'] }, { files: [{ ...git, admin_cidrs: ['192.168.10.5'] }] })).toBe('Nothing changes in the jump server of nato/sirtap.');
  });
  it('does not write what the page adds to an operator', () => {
    const out = change({ operators: [{ name: 'ana', ssh_key: OTHER, fingerprint: OTHER_FP }] }) as ServerFile;
    expect(out.operators).toEqual([{ name: 'ana', ssh_key: OTHER }]);
  });
});

describe('taking over a jump server made by hand', () => {
  const take = (more: Partial<JumpChange> = {}, server: ClusterServer = jump) => change({ base: '', ...more }, { files: [], view: viewOf(server) });
  it('writes the whole file from the VM', () => {
    expect(take()).toEqual({ ...file, requested_by: 'user:default/ana', requested_at: NOW });
  });
  it('takes it as it is', () => {
    const then = 'take it over as it is, and change it afterwards.';
    expect(take({ operators: [{ name: 'ana', ssh_key: OTHER }, file.operators![1]] })).toBe(`The key of ana is not the one the jump server has now: ${then}`);
    expect(take({ operators: [file.operators![0]] })).toBe(`luis is an operator now and is missing: ${then}`);
    expect(take({ operators: [...file.operators!, { name: 'eva', ssh_key: OTHER }] })).toBe(`eva is not an operator now: ${then}`);
    expect(take({ admin_cidrs: ['192.168.20.0/24'] })).toBe(`The networks are not the ones the jump server has now: ${then}`);
  });
  it('needs what the host publishes', () => {
    expect(take({}, { ...jump, operatorKeys: undefined })).toBe('The host does not publish the fingerprints of the keys yet: update its tooling first.');
    expect(take({}, { ...jump, memoryMb: undefined })).toBe('The host does not publish the size of the jump server of nato/sirtap.');
  });
});

describe('fingerprints', () => {
  it('are the ones of ssh-keygen', () => {
    expect([ANA, LUIS, OTHER].map(keyFingerprint)).toEqual([ANA_FP, LUIS_FP, OTHER_FP]);
    expect(['', 'ssh-ed25519', 'ssh-ed25519 !!!'].map(keyFingerprint)).toEqual(['', '', '']);
  });
  it('go with the operators of the files, and files without operators stay', () => {
    const core: ServerFile = { zone: 'nato', program: 'sirtap', kind: 'core' };
    const [a, b] = withFingerprints([file, core]);
    expect(a.operators!.map(o => o.fingerprint)).toEqual([ANA_FP, LUIS_FP]);
    expect(b).toEqual(core);
    expect(withFingerprints([{ ...file, operators: 'x' as never }])[0].operators).toBe('x');
  });
  it('are read from the view of the host', () => {
    const view = summariseZone({ zones: [{ name: 'nato', programs: [{ name: 'sirtap', servers: { jump: { name: 'j', state: 'RUNNING', operators: ['ana'], operator_keys: [{ name: 'ana', fingerprint: ANA_FP }, { name: 3 }] } } }] }] } as never);
    expect(view.opennebula).toBeUndefined();
    expect(summariseZone({ opennebula: false, zones: [] } as never).opennebula).toBe(false);
    const read = view.zones[0]?.programs[0]?.servers?.jump;
    expect(read?.operatorKeys).toEqual([{ name: 'ana', fingerprint: ANA_FP }, { name: '3', fingerprint: '' }]);
  });
});

describe('the text of the pull request', () => {
  const after: ServerFile = { ...file, admin_cidrs: ['192.168.20.0/24'], operators: [{ name: 'ana', ssh_key: OTHER }, { name: 'eva', ssh_key: LUIS }] };
  it('says what changes, with fingerprints and no key', () => {
    const text = jumpPullText(file, after);
    for (const line of [`Operator \`eva\` added: ${LUIS_FP}`, 'Operator `luis` removed', `Operator \`ana\`, key changed: ${ANA_FP} → ${OTHER_FP}`, 'Network `192.168.20.0/24` added', 'Network `192.168.10.0/24` removed']) expect(text).toContain(line);
    expect(text).not.toContain('AAAAC3');
    expect(text.trim().endsWith('Once merged, the host delivers it within 5 minutes and the server reads it within 1 minute, without a restart. The sessions of a removed operator end.')).toBe(true);
    expect(JSON.stringify(jumpFields(after))).not.toContain('AAAAC3');
  });
  it('says that a server made by hand gets its file', () => {
    expect(jumpPullText(undefined, file)).toContain('made by hand');
  });
});
