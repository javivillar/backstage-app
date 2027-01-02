import type { CaState, ClusterServer, ZoneProgram, ZoneView } from './clusterZone';
import { caAsked, caErrors, type CaChange, caMessage, caPullText, changeCa, type GitCa, readCa } from './caConfig';

const NOW = '2027-01-02T10:00:00.000Z';
const UNDER = 'nato.sirtap.iaas.refresquito.io';
const ca: CaState = {
  digest: 'none', result: 'ok', detail: '', at: NOW, settings: { defaultDays: 30, maxDays: 90, extraNames: [] }, since: '2026-06-01T00:00:00Z', total: 2, ending: 0,
  certificates: [
    { name: `a.platform.${UNDER}`, others: 0, by: 'cert-manager', from: '2026-12-01T00:00:00Z', to: '2027-03-01T00:00:00Z' },
    { name: `iam.${UNDER}`, others: 0, by: 'core-local', from: '2026-12-01T00:00:00Z', to: '2027-03-01T00:00:00Z' },
  ],
};
const core = (more: object = {}) => ({ name: 'vm-nato-sirtap-core-0', kind: 'core', state: 'RUNNING', disks: [], addresses: {}, aliases: [], checks: [], ca, ...more }) as unknown as ClusterServer;
const viewOf = (server?: ClusterServer, more: object = {}) =>
  ({ warnings: [], drift: [], catalog: [], zones: [{ name: 'nato', status: 'complete', block: '', programs: [{ name: 'sirtap', fqdn: UNDER, servers: server ? { core: server } : {} } as unknown as ZoneProgram] }], ...more }) as unknown as ZoneView;
const doc = { zone: 'nato', program: 'sirtap', component: 'ca', default_days: 30, max_days: 90, extra_names: [`web.${UNDER}`], requested_by: 'user:default/javi', requested_at: '2026-12-30T08:00:00Z' };
const git = readCa('configuration/server-config/nato-sirtap/ca.json', JSON.stringify(doc), 'sha-1')!;
const change = (more: Partial<CaChange> = {}, o: { view?: ZoneView; files?: GitCa[]; pulls?: Array<{ branch: string }> } = {}) =>
  changeCa(o.view ?? viewOf(core()), o.files ?? [git], o.pulls ?? [], { zone: 'nato', program: 'sirtap', default_days: 30, max_days: 90, extra_names: doc.extra_names, base: 'sha-1', ...more }, 'user:default/ana');

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(NOW)));
afterEach(() => jest.useRealTimers());

describe('the rules of ca.json, as in serverconfig.py of the host', () => {
  const errors = (more: object) => caErrors({ default_days: 30, max_days: 90, extra_names: [], ...more }, 'nato', 'sirtap');
  const names = (...n: unknown[]) => ({ extra_names: n });
  it('takes the good ones', () => {
    for (const good of [{}, { default_days: 7, max_days: 7 }, { default_days: 1, extra_names: [...Array(16)].map((_, i) => `a${i}.b.${UNDER}`) }, { max_days: 30 }]) expect(errors(good)).toEqual([]);
  });
  it.each([
    ...[6, 91, true, '30', 30.5, null].map(v => ['longest', { max_days: v }]),
    ...[0, 91, true, null].map(v => ['default', { default_days: v }]),
    ['default', { default_days: 31, max_days: 30 }], ['16', names(...[...Array(17)].map((_, i) => `a${i}.${UNDER}`))], ['list', { extra_names: 'a' }], ['twice', names(`a.${UNDER}`, `a.${UNDER}`)],
    ...[`*.${UNDER}`, `Web.${UNDER}`, `.${UNDER}`, `a..${UNDER}`, `-a.${UNDER}`, `a.${UNDER}.`, `a.${UNDER}\n`, 7, `${'a'.repeat(64)}.${UNDER}`, `${'a.'.repeat(120)}${UNDER}`].map(n => ['whole name', names(n)]),
    ...[UNDER, 'a.nato.sirtap', 'a.nato.cistest.iaas.refresquito.io', 'a.occar.sirtap.iaas.refresquito.io'].map(n => ['under nato.sirtap', names(n)]),
    ...[`platform.${UNDER}`, `a.platform.${UNDER}`].map(n => ['platform', names(n)]),
    ...['config', 'iam', 'keycloak', 'ca', 'secrets', 'bao', 'openbao', 'backup', 'jump', 'x.secrets', 'vm-nato-sirtap-core-0'].map(l => ['of a server', names(`${l}.${UNDER}`)]),
  ] as Array<[string, object]>)('refuses: %s %j', (why, bad) => {
    const found = errors(bad);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(why);
  });
});

describe('the change of the certificates', () => {
  it('writes the file whole', () => {
    expect(change({ max_days: 60, default_days: 20 })).toEqual({ ...doc, max_days: 60, default_days: 20, requested_by: 'user:default/ana', requested_at: NOW });
    expect(change({ base: '' }, { files: [] })).toMatchObject({ component: 'ca', extra_names: [`web.${UNDER}`] });
  });
  it('needs a core server that reports its CA', () => {
    expect(change({}, { view: viewOf() })).toMatch(/no core server in nato\/sirtap/);
    expect(change({}, { view: viewOf(undefined, { opennebula: false }) })).toMatch(/OpenNebula does not answer/);
    expect(change({}, { view: viewOf(core({ ca: undefined })) })).toMatch(/older than 0\.1\.9/);
    expect(change({}, { view: viewOf(core({ ca: { ...ca, settings: undefined } })) })).toMatch(/core-ca/);
    expect(change({ zone: 'x' })).toMatch(/no core server/);
  });
  it('takes one change at a time, over the file that was read', () => {
    expect(change({ max_days: 60 }, { pulls: [{ branch: 'console/servercfg-nato-sirtap-ca-abc12' }] })).toMatch(/already a change/);
    expect(typeof change({ max_days: 60 }, { pulls: [{ branch: 'console/servercfg-nato-sirtap-ca-2-abc12' }, { branch: 'console/servercfg-nato-sirtap-backup-abc12' }] })).toBe('object');
    expect(change({ max_days: 60, base: 'sha-0' })).toMatch(/meanwhile/);
    expect(change({ max_days: 60, base: '' })).toMatch(/meanwhile/);
    expect(change({ max_days: 60 }, { files: [{ ...git, doc: undefined }] })).toMatch(/cannot be read/);
  });
  it('refuses what the host would refuse, and what changes nothing', () => {
    expect(change({ max_days: 200 })).toMatch(/longest/);
    expect(change({ extra_names: ['web.nato.sirtap.example.org'] })).toMatch(/iaas\.refresquito\.io/);
    expect(change()).toMatch(/Nothing changes/);
    // without a file: the values of the image
    expect(change({ base: '', extra_names: [] }, { files: [] })).toMatch(/Nothing changes/);
  });
});

describe('the pull request', () => {
  const after = (more: Partial<CaChange>) => change(more) as Exclude<ReturnType<typeof change>, string>;
  it('says before and after', () => {
    const out = after({ default_days: 20, extra_names: [`api.${UNDER}`] });
    const text = caPullText(git, out, ca);
    expect(text).toContain('30 → 20');
    expect(text).toContain(`api.${UNDER}`);
    expect(text).toContain(`web.${UNDER}`);
    expect(text).not.toMatch(/waits/);
    expect(caMessage(git, out)).toBe('console: change the certificates of nato/sirtap (default 20 days, 1 name more, 1 name less)');
  });
  it('a shorter maximum says what it waits for', () => {
    const out = after({ max_days: 60 });
    expect(caPullText(git, out, ca)).toMatch(/90 → 60.*waits/s);
    expect(caPullText(git, out, ca)).toContain('1 certificate ');       // the one of the core server itself does not count
    expect(caPullText(git, out, { ...ca, certificates: undefined })).toMatch(/waits/);
    expect(caPullText(git, out, { ...ca, certificates: undefined })).not.toMatch(/0 certificates/);
    expect(caPullText(git, { ...out, max_days: 90 }, ca)).not.toMatch(/waits/);
  });
  it('without a file, compares with what the server has', () => {
    expect(caPullText(undefined, after({ max_days: 60 }), ca)).toContain('90 → 60');
  });
});

describe('what is read', () => {
  it('takes the fields of the page', () => {
    expect(caAsked({ default_days: '20', max_days: '60', extra_names: '["a"]' })).toEqual({ default_days: 20, max_days: 60, extra_names: ['a'] });
    expect(caAsked({ default_days: '20', max_days: '60', extra_names: '[' })).toMatch(/JSON/);
    for (const bad of ['', ' ', '0x10', '1e1', undefined]) expect(caErrors(caAsked({ default_days: bad, max_days: '60', extra_names: '[]' }) as object, 'nato', 'sirtap')).toHaveLength(1);
  });
  it('keeps the digest of the bytes of git', () => {
    expect(git).toMatchObject({ zone: 'nato', program: 'sirtap', sha: 'sha-1', digest: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(readCa('configuration/server-config/nato-sirtap/ca.json', '{', 's')).not.toHaveProperty('doc');
    expect(readCa('configuration/server-config/nato-sirtap/backup.json', '{}', 's')).toBeUndefined();
  });
});
