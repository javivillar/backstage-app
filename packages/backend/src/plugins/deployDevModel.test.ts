import { appOfBranch, appPath, type Blocker, changesDatabase, mergeVerdict, readApp, setDevTag, versionBlockers } from './deployDevModel';

const FILE = 'name: pets\nrepository: a/pets\nenvironments: ["*"]\nstages:\n  dev: { tag: "aaa", settings: { X: "1" } }   # tried first\n  pro: { tag: "aaa" }  # quoted\n';
const ok = (name: string) => ({ name, status: 'completed', conclusion: 'success' });
const VERSION = [ok('backend'), ok('frontend'), ok('secrets'), ok('images')];
const GATE = [ok('check'), ok('python-app'), ok('spring-app'), { name: 'integration', status: 'completed', conclusion: 'skipped' }];

describe('the file of an application', () => {
  it('changes only the tag of dev', () => {
    expect(setDevTag(FILE, '123456')).toBe(FILE.replace('dev: { tag: "aaa"', 'dev: { tag: "123456"'));
    expect(setDevTag('stages:\n  dev:\n    tag: aaa # why\n', '123')).toBe('stages:\n  dev:\n    tag: "123" # why\n');
    expect(() => setDevTag('image: { tag: "x" }\n', 'b')).toThrow(/dev/);
  });
  it.each([
    ['dev is used again in pro', 'stages:\n  dev: &d { tag: "aaa" }\n  pro: *d\n'],
    ['its tag is used again in pro', 'stages:\n  dev: { tag: &t "aaa" }\n  pro: { tag: *t }\n'],
    ['it is merged into pro', 'stages:\n  dev: &d { tag: "aaa" }\n  pro: { <<: *d }\n'],
  ])('refuses a file where %s: changing dev would change pro', (_what, file) => {
    expect(() => setDevTag(file, 'bbb')).toThrow(/alias/);
    expect(mergeVerdict({ files: ['x'], path: 'x', base: file, head: file.replace('"aaa"', '"bbb"'), mergeable: 'clean', checks: GATE, version: [] }).do).toBe('stop');
  });
  it('says what it has', () => {
    expect(readApp(FILE)).toEqual({ repository: 'a/pets', devTag: 'aaa', environments: ['*'] });
    expect(readApp('name: pets\nimage: { tag: "x" }\n')).toEqual({ repository: undefined, devTag: undefined, environments: [] });
  });
  it('reads the application of a branch', () => {
    expect(appOfBranch('console/deploy-my-pets.dev-lx2a')).toBe('my-pets');
    expect(appOfBranch('console/deploy-pets.dev-lx2a/x')).toBeUndefined();
    expect(appOfBranch('console/manage-iam-role-x-lx2a')).toBeUndefined();
  });
});

describe('a version', () => {
  const v = { pull: { number: 4 }, checks: VERSION, files: ['backend/src/a.py'], status: 'ahead' };
  it.each<[string, Partial<typeof v> & { pull?: { number: number } }, Blocker[]]>([
    ['good', {}, []],
    ['pushed straight to main', { pull: undefined }, ['noPull']],
    ['without checks yet, or whose images are built by hand', { checks: [] }, ['notBuilt']],
    ['with the images not started', { checks: [ok('backend')] }, ['notBuilt']],
    ['with the images being built', { checks: [ok('backend'), { name: 'images', status: 'in_progress' } as never] }, ['checksRunning']],
    ['with a failed check', { checks: [{ name: 'backend', status: 'completed', conclusion: 'failure' }] }, ['checksFailed']],
    ['whose images were not built', { checks: [ok('backend'), { name: 'images', status: 'completed', conclusion: 'skipped' }] }, ['noImages']],
    ['with another framework', { files: ['vendor/refresquito_fastapi-3.5.0-py3-none-any.whl'] }, ['framework']],
    ['older than the one in dev', { status: 'behind', files: [] }, ['notAhead']],
    ['of another history', { status: 'diverged' }, ['notAhead']],
    ['with more files than GitHub lists', { files: Array(300).fill('x') }, ['tooManyFiles']],
  ])('%s', (_what, change, blockers) => {
    expect(versionBlockers({ ...v, ...change })).toEqual(blockers);
  });
  it('knows a migration of Python and of Spring', () => {
    expect(changesDatabase(['backend/migrations/versions/0002.py'])).toBe(true);
    expect(changesDatabase(['services/pets/src/main/resources/db/migration/V2__x.sql'])).toBe(true);
    expect(changesDatabase(['backend/src/a.py'])).toBe(false);
  });
});

describe('the merge', () => {
  const p = { files: [appPath('pets')], path: appPath('pets'), base: FILE, head: setDevTag(FILE, 'bbb'), mergeable: 'clean', checks: GATE, version: [] as Blocker[] };
  it('merges the change it knows', () => {
    expect(mergeVerdict(p)).toEqual({ do: 'merge' });
  });
  it('is not stopped by a run that skipped them: a label added to the pull request starts one', () => {
    expect(mergeVerdict({ ...p, checks: [...GATE.map(c => ({ ...c, conclusion: 'skipped' })), ...GATE] }).do).toBe('merge');
  });
  it.each([
    ['no check is there yet', { checks: [] }],
    ['a required check is not there yet', { checks: GATE.slice(1) }],
    ['a required check was only skipped', { checks: [...GATE.slice(1), { name: 'check', status: 'completed', conclusion: 'skipped' }] }],
    ['a check runs', { checks: [...GATE, { name: 'other', status: 'in_progress' } as never] }],
    ['GitHub does not know yet if it can be merged', { mergeable: 'unknown' }],
  ])('waits when %s', (_what, change) => {
    expect(mergeVerdict({ ...p, ...change }).do).toBe('wait');
  });
  it.each<[string, Partial<typeof p>]>([
    ['it has conflicts', { mergeable: 'dirty' }],
    ['a check failed', { checks: [...GATE.slice(1), { name: 'check', status: 'completed', conclusion: 'failure' }] }],
    ['it changes another file', { files: [appPath('pets'), 'bootstrap/lib.sh'] }],
    ['it changes only another file', { files: [appPath('other')] }],
    ['it changes pro', { head: p.head.replace('pro: { tag: "aaa"', 'pro: { tag: "bbb"') }],
    ['it changes something else of dev', { head: p.head.replace('X: "1"', 'X: "2"') }],
    ['it changes nothing', { head: FILE }],
    ['its file does not parse', { head: 'a: [' }],
    ['its version is not good', { version: ['noPull'] }],
  ])('stops when %s', (_what, change) => {
    expect(mergeVerdict({ ...p, ...change }).do).toBe('stop');
  });
  it('waits for a version whose checks run again', () => {
    expect(mergeVerdict({ ...p, version: ['checksRunning'] })).toEqual({ do: 'wait', why: 'version', detail: 'checksRunning' });
    expect(mergeVerdict({ ...p, version: ['notBuilt'] }).do).toBe('wait');
  });
});
