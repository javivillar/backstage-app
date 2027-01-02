import { appliedOf, type ArgoApp, changeOf, hostAppliedOf, type HostStatus, chartsOf, classify, commitChange, directCommits, docsOnly, type RawCommit, type RawPull, register } from './changesModel';

const pull = (over: Partial<RawPull> & { paths?: string[] } = {}): RawPull => {
  const { paths = ['charts/cnoe-oneke/values.yaml'], ...rest } = over;
  return {
    number: 7, title: 'A change', url: 'https://github.com/o/r/pull/7', body: '', createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', state: 'OPEN', headRefName: 'a-branch',
    author: { login: 'javivillar' }, files: { nodes: paths.map(path => ({ path, additions: 1, deletions: 0 })) }, changedFiles: paths.length, ...rest,
  };
};
const merged = (over: Partial<RawPull> & { paths?: string[] } = {}) => pull({ state: 'MERGED', mergedAt: '2026-11-21T10:00:00Z', mergedBy: { login: 'javivillar' }, ...over });
const ctx = { people: { javivillar: 'javi' } };

describe('what a pull request changes', () => {
  it('is not in the register when it only changes documents', () => {
    expect(docsOnly(pull({ paths: ['README.md', 'docs/a.md', '.github/workflows/pr.yaml'] }))).toBe(true);
    expect(classify('services', pull({ paths: ['K8S.md'] }))).toBeUndefined();
    expect(docsOnly(pull({ paths: ['README.md'], changedFiles: 80 }))).toBe(false);
  });
  it('tells the charts it touches, the most touched first, without the generated knowledge of the assistant', () => {
    expect(chartsOf(pull({ paths: ['charts/iam-oneke/a', 'charts/cnoe-oneke/a', 'charts/cnoe-oneke/b', 'charts/opsassistant-oneke/knowledge.md'] }))).toEqual(['cnoe', 'iam']);
    expect(chartsOf(pull({ paths: ['charts/opsassistant-oneke/values.yaml'] }))).toEqual(['opsassistant']);
  });
  it('knows the forms of the portal by the branch they open', () => {
    expect(classify('services', pull({ headRefName: 'console/prices-0.2.124-mwhv19ci' }))).toEqual({ scopes: ['portal', 'cluster'], kind: 'prices', via: 'prices', affects: [] });
    expect(classify('services', pull({ headRefName: 'console/datacopy-petshop-oneke--mx1o58nh', paths: ['protection-requests/nato-sirtap/a.yaml'] }))).toEqual({ scopes: ['portal'], kind: 'copy', via: 'datacopy', affects: ['petshop-oneke'] });
    expect(classify('services', pull({ headRefName: 'console/org-customer-example-customer-mwhve1ab', paths: ['catalog/organisations/example-customer/customer.yaml'] }))).toMatchObject({ scopes: ['portal'], kind: 'businessModel', via: 'organisation', affects: ['example-customer'] });
    expect(classify('services', pull({ headRefName: 'promote-personnelsecurity-dev-81fb109', paths: ['bootstrap/app-of-apps/values.yaml'] }))).toMatchObject({ scopes: ['portal', 'cluster'], kind: 'promotion', affects: ['personnelsecurity-dev'] });
    expect(classify('services', pull({ headRefName: 'console/deploy-my-pets.dev-mwi5qihm', paths: ['bootstrap/app-of-apps/apps/my-pets.yaml'] }))).toMatchObject({ scopes: ['portal', 'cluster'], kind: 'promotion', via: 'promote', affects: ['my-pets-dev'] });
    expect(classify('services', pull({ headRefName: 'console/vm-del-nato-sirtap-javi-mwi5qihm', paths: ['charts/console-vms-oneke/vms/a.yaml'] }))).toMatchObject({ scopes: ['platform', 'cluster'], kind: 'vm', affects: ['nato-sirtap-javi'] });
  });
  it('takes a change of a chart written by hand as a change of the cluster', () => {
    expect(classify('services', pull())).toEqual({ scopes: ['cluster'], kind: 'service', affects: ['cnoe'] });
    expect(classify('services', pull({ paths: ['bootstrap/lib.sh'] }))).toMatchObject({ scopes: ['cluster'], kind: 'bootstrap' });
  });
  it('shows a change of the platform in the cluster it touches, and only there', () => {
    const scale = pull({ headRefName: 'console/cluster-nato-sirtap-mwbnypkg', paths: ['configuration/clusters/nato-sirtap.toml'] });
    expect(classify('infra', scale, 'nato-sirtap')).toEqual({ scopes: ['platform', 'cluster'], kind: 'cluster', via: 'cluster', affects: ['nato/sirtap'] });
    expect(classify('infra', scale, 'occar-a400m')?.scopes).toEqual(['platform']);
    expect(classify('infra', pull({ headRefName: 'console/seg-nato-integration-mwbnypkg', paths: ['configuration/network.toml'] }))).toMatchObject({ kind: 'programme', via: 'segregation', affects: ['nato/integration'] });
    expect(classify('infra', pull({ paths: ['harbor/install-harbor.sh'] }))).toMatchObject({ scopes: ['platform'], kind: 'registry' });
    expect(classify('images', pull({ paths: ['packer/service_ForgeCIS/a.hcl', 'hardening/site-forge.yml'] }))).toEqual({ scopes: ['platform'], kind: 'image', affects: ['forge'] });
  });
  it('takes from the specifications only what the console asked for', () => {
    expect(classify('specs', pull({ paths: ['openspec/x.md', 'a.yaml'] }))).toBeUndefined();
    expect(classify('specs', pull({ headRefName: 'console/exercise-flood-mwbnypkg', paths: ['exercises/flood.yaml'] }))?.kind).toBe('exercise');
  });
});

describe('who asked and who approved', () => {
  it('reads who asked from what the console wrote, and maps GitHub logins to people of the portal', () => {
    const c = changeOf('r', 'services', merged({ body: 'Asked by user:default/ana.', headRefName: 'console/prices-1-abcdefg1' }), ctx)!.change;
    expect(c).toMatchObject({ askedBy: 'ana', askedInPortal: true, approvedBy: 'javi', type: 'standard', same: false, unreviewed: true });
  });
  it('flags a change asked for and merged by the same person, unless somebody else reviewed it', () => {
    expect(changeOf('r', 'services', merged(), ctx)!.change).toMatchObject({ askedBy: 'javi', approvedBy: 'javi', same: true, unreviewed: true, type: 'normal' });
    const seen = changeOf('r', 'services', merged({ reviews: { nodes: [{ author: { login: 'marta' } }, { author: { login: 'javivillar' } }] } }), ctx)!.change;
    expect(seen).toMatchObject({ reviewers: ['marta'], same: false, unreviewed: false });
  });
  it('says where an open pull request stands', () => {
    const state = (over: Partial<RawPull>) => changeOf('r', 'services', pull(over), ctx)!.change.state;
    const rollup = (s: string) => ({ commits: { nodes: [{ commit: { oid: 'a', statusCheckRollup: { state: s } } }] } });
    expect(state({})).toBe('waiting');
    expect(state(rollup('FAILURE'))).toBe('failing');
    expect(state(rollup('PENDING'))).toBe('checking');
    expect(state({ ...rollup('SUCCESS'), mergeable: 'CONFLICTING' })).toBe('conflict');
    expect(changeOf('r', 'services', pull({ state: 'CLOSED', closedAt: '2026-11-22T00:00:00Z' }), ctx)!.change.state).toBe('cancelled');
  });
});

describe('whether Argo CD has a merged change', () => {
  const app = (over: Partial<ArgoApp> = {}): ArgoApp => ({ name: 'cnoe-oneke', repo: 'https://github.com/o/r.git', path: 'charts/cnoe-oneke', sync: 'Synced', revision: 'new', finishedAt: '2026-11-21T10:05:00Z', ...over });
  const dateOf = (sha: string) => ({ new: '2026-11-21T10:00:00Z', old: '2026-11-19T00:00:00Z' })[sha];
  it('is applied when every application that reads it is synced at a revision with the merge', () => {
    expect(appliedOf(merged(), 'r', [app(), app({ name: 'other', path: 'charts/other' })], dateOf)).toEqual({ state: 'applied', apps: ['cnoe-oneke'], at: '2026-11-21T10:05:00Z' });
  });
  it('is pending while Argo CD is at an older revision', () => {
    expect(appliedOf(merged(), 'r', [app({ revision: 'old' })], dateOf)?.state).toBe('pending');
  });
  it('says nothing when Argo CD is at a revision that was not read: it may be newer than what was read', () => {
    expect(appliedOf(merged(), 'r', [app({ revision: 'gone' })], dateOf)).toBeUndefined();
    expect(appliedOf(merged(), 'r', [app({ revision: undefined })], dateOf)).toBeUndefined();
  });
  it('is not applied when the application differs from Git', () => {
    expect(appliedOf(merged(), 'r', [app({ sync: 'OutOfSync' })], dateOf)).toEqual({ state: 'unapplied', apps: ['cnoe-oneke'] });
    // an application that differs in something else, synchronised with success after the merge, has the change
    expect(appliedOf(merged(), 'r', [app({ sync: 'OutOfSync', phase: 'Succeeded' })], dateOf)?.state).toBe('applied');
    expect(appliedOf(merged(), 'r', [app({ sync: 'OutOfSync', phase: 'Succeeded', finishedAt: '2026-11-20T00:00:00Z' })], dateOf)?.state).toBe('unapplied');
  });
  it('does not wait for the assistant to take the generated copy of the documents', () => {
    const ops = app({ name: 'opsassistant-oneke', path: 'charts/opsassistant-oneke', sync: 'OutOfSync', finishedAt: '2026-11-08T00:00:00Z' });
    const bump = merged({ paths: ['charts/cnoe-oneke/Chart.yaml', 'charts/opsassistant-oneke/files/docs/cnoe-oneke/CONSOLE.md'] });
    expect(appliedOf(bump, 'r', [app(), ops], dateOf)).toMatchObject({ state: 'applied', apps: ['cnoe-oneke'] });
    // a change of the assistant itself still does
    expect(appliedOf(merged({ paths: ['charts/opsassistant-oneke/values.yaml'] }), 'r', [app(), ops], dateOf)).toEqual({ state: 'unapplied', apps: ['opsassistant-oneke'] });
  });
  it('says nothing when no application reads what it touches, or for another repository', () => {
    expect(appliedOf(merged({ paths: ['catalog/a.yaml'] }), 'r', [app()], dateOf)).toBeUndefined();
    expect(appliedOf(merged(), 'other', [app()], dateOf)).toBeUndefined();
    expect(changeOf('r', 'services', merged(), { ...ctx, apps: [app()], dateOf })!.change).toMatchObject({ state: 'applied', applied: { apps: ['cnoe-oneke'] } });
  });
});

describe('whether the host has a merged change of the platform', () => {
  const host = (over: Partial<HostStatus> = {}): HostStatus => ({ commit: 'abc', at: '2026-11-21T10:00:05Z', error: null, segregation: { state: 'applied' }, clusters: [], ...over });
  const net = merged({ paths: ['configuration/network.toml'] });
  const scale = merged({ paths: ['configuration/clusters/nato-sirtap.json'] });
  it('is applied when the checkout of the host is at the merge commit or a later one', () => {
    expect(hostAppliedOf(net, host())).toEqual({ state: 'applied', commit: 'abc' });
    expect(hostAppliedOf(merged({ mergeCommit: { oid: 'abc' } }), host({ at: undefined }))?.state).toBe('applied');
  });
  it('is pending while the host is behind, and says so when it cannot follow the branch', () => {
    expect(hostAppliedOf(net, host({ at: '2026-11-20T00:00:00Z' }))).toEqual({ state: 'pending', commit: 'abc', reason: 'behind' });
    expect(hostAppliedOf(net, host({ at: '2026-11-20T00:00:00Z', error: 'local changes' }))?.reason).toBe('error');
  });
  it('is not applied when the host failed with what it touches, and only then', () => {
    expect(hostAppliedOf(net, host({ segregation: { state: 'failed' } }))).toEqual({ state: 'unapplied', commit: 'abc', reason: 'segregation' });
    expect(hostAppliedOf(scale, host({ segregation: { state: 'failed' } }))?.state).toBe('applied');
    expect(hostAppliedOf(scale, host({ clusters: [{ file: 'nato-sirtap.json', state: 'failed' }] }))?.reason).toBe('cluster');
    expect(hostAppliedOf(scale, host({ clusters: [{ file: 'nato-sirtap.json', state: 'pending' }] }))).toMatchObject({ state: 'pending', reason: 'clusterPending' });
    expect(hostAppliedOf(scale, host({ clusters: [{ file: 'other.json', state: 'failed' }, { file: 'nato-sirtap.json', state: 'done' }] }))?.state).toBe('applied');
  });
  it('says nothing when the host does not say where it is, and is asked only of its own repository', () => {
    expect(hostAppliedOf(net, host({ commit: undefined }))).toBeUndefined();
    expect(changeOf('opennebula', 'infra', net, { ...ctx, host: host() })!.change).toMatchObject({ state: 'applied', host: { commit: 'abc' } });
    expect(changeOf('refresquito-images', 'images', merged({ paths: ['packer/service_ForgeCIS/a.hcl'] }), { ...ctx, host: host() })!.change.state).toBe('merged');
  });
});

describe('what reached the branch without a pull request', () => {
  const commit = (over: Partial<RawCommit> = {}): RawCommit => ({ oid: 'abcdef0123456', messageHeadline: 'firewall: a rule', committedDate: '2026-11-25T18:20:00Z', url: 'u', author: { name: 'Javi', user: { login: 'javivillar' } }, associatedPullRequests: { totalCount: 0 }, ...over });
  it('is every commit of no pull request that is not a merge', () => {
    expect(directCommits([commit(), commit({ associatedPullRequests: { totalCount: 1 } }), commit({ messageHeadline: 'Merge pull request #3 from a/b' })])).toHaveLength(1);
  });
  it('is an emergency change nobody reviewed; an action of the console keeps who asked for it', () => {
    expect(commitChange('opennebula', 'infra', commit(), ctx.people)).toMatchObject({ scopes: ['platform'], change: { id: 'opennebula@abcdef0123', type: 'emergency', state: 'direct', askedBy: 'javi', unreviewed: true } });
    expect(commitChange('opennebula', 'infra', commit({ messageHeadline: 'console: vm-reboot nato/sirtap javi (by user:default/ana)' }), ctx.people)!.change).toMatchObject({ type: 'standard', via: 'console', askedBy: 'ana', askedInPortal: true });
    expect(commitChange('s', 'services', commit(), ctx.people)!.scopes).toEqual(['cluster']);
    expect(commitChange('s', 'specs', commit(), ctx.people)).toBeUndefined();
  });
});

describe('the register of a console', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const reads = [{ repo: 'r', role: 'services' as const, commits: [], pulls: [
    merged({ number: 1 }),
    pull({ number: 2, headRefName: 'console/prices-1-abcdefg1', createdAt: '2026-11-28T00:00:00Z' }),
    merged({ number: 3, createdAt: '2026-09-01T00:00:00Z', mergedAt: '2026-09-02T00:00:00Z' }),
    pull({ number: 4, createdAt: '2026-08-01T00:00:00Z' }),
    pull({ number: 5, paths: ['README.md'] }),
  ] }];
  it('keeps the last days and whatever is still open, newest first, for the console that shows it', () => {
    expect(register('cluster', reads, ctx, 30, now).map(c => c.number)).toEqual([2, 1, 4]);
    expect(register('portal', reads, ctx, 30, now).map(c => c.number)).toEqual([2]);
    expect(register('platform', reads, ctx, 30, now)).toEqual([]);
  });
});
