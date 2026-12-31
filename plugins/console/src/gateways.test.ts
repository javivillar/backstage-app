import { changedTexts, type Edit, type Gateway, gatewayState, type GwFile, lineDiff, liveFiles, modeOf, outdated, play, prefixOf, syncOf, textOf, validHost, validTarget } from './gateways';

const route = { id: 'petstore', hosts: ['petstore.nato.landing.x.io'], uri: '/*', upstream_id: 'petstore', plugins: { redirect: { http_to_https: true } }, priority: 5 };
const file: GwFile = { zone: 'nato', program: 'landing', traffic: 'u2m', part: 'cistest', sources: [{ name: 'host', origin: 'local', cidr: '10.0.0.1/32' }], waf: { mode: 'On', paranoia: 1 }, routes: [route], upstreams: [{ id: 'petstore', upstream_host: 'petstore.platform.nato.cistest.x.io', nodes: { '10.1.1.1:443': 1 } }] };
const at = (min: number) => new Date(Date.UTC(2026, 11, 31, 12, 0) - min * 60_000).toISOString();
const NOW = Date.UTC(2026, 11, 31, 12, 0);
const gw = (more: Partial<Gateway> = {}): Gateway => ({
  id: 'nato-landing-u2m', zone: 'nato', program: 'landing', traffic: 'u2m', programmes: [{ name: 'cistest', target: '10.1.1.1' }, { name: 'sirtap' }], components: [], vms: [{ name: 'vm-a', state: 'RUNNING' }],
  parts: { cistest: { rev: 'r1', text: textOf(file) } }, latest: { sha: 'a', title: 't', at: at(60) },
  state: { published: 'd1', withdrawn: false, parts: { cistest: { git: 'x', published: 'x', problems: [] } }, vms: [{ vm: 'vm-a', applied: 'd1', result: 'ok', waf: 'loaded', detail: '', at: at(3) }] }, ...more,
});
const host = { generated: at(2), hostRun: at(3) };
const base = { part: 'cistest', rev: 'r1' };
const run = (...edits: Edit[]) => play(gw(), liveFiles(gw()).files, edits);

describe('the edits in preparation', () => {
  it('leave the files of git as they are', () => {
    const live = liveFiles(gw()).files;
    play(gw(), live, [{ ...base, k: 'route-del', id: 'petstore' }]);
    expect(live.cistest.routes).toHaveLength(1);
    expect(changedTexts(live, play(gw(), live, []))).toEqual({});
  });
  it('make the file of a programme with its first route', () => {
    const next = run({ part: 'sirtap', rev: '', k: 'route', route: { id: 'new', upstream_id: 'new' }, upstream: { id: 'new' } });
    expect(next.sirtap).toMatchObject({ zone: 'nato', program: 'landing', traffic: 'u2m', part: 'sirtap', sources: [], routes: [{ id: 'new' }], upstreams: [{ id: 'new' }] });
    expect(Object.keys(changedTexts(liveFiles(gw()).files, next))).toEqual(['sirtap']);
  });
  it('remove a destination only when nobody else uses it', () => {
    expect(run({ ...base, k: 'route-del', id: 'petstore' }).cistest).toMatchObject({ routes: [], upstreams: [] });
    const two = run({ ...base, k: 'route', route: { ...route, id: 'other' } }, { ...base, k: 'route-del', id: 'petstore' });
    expect(two.cistest.upstreams).toHaveLength(1);
    const split = run({ ...base, k: 'route', route: { id: 'other', plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: 'petstore' }] }] } } } }, { ...base, k: 'route-del', id: 'petstore' });
    expect(split.cistest.upstreams).toHaveLength(1);
  });
  it('change the mode and the exceptions of one route, and leave nothing empty behind', () => {
    const e = { rule: 942100, target: 'ARGS:q', reason: 'x', until: '2027-01-01' };
    const on = run({ ...base, k: 'exception-add', id: 'petstore', exception: e }, { ...base, k: 'mode', id: 'petstore', mode: 'DetectionOnly' });
    expect(on.cistest.routes![0].refresquito).toEqual({ waf: { mode: 'DetectionOnly', exceptions: [e] } });
    expect(modeOf(on, 'cistest', on.cistest.routes![0])).toBe('DetectionOnly');
    const off = run({ ...base, k: 'exception-add', id: 'petstore', exception: e }, { ...base, k: 'exception-del', id: 'petstore', rule: 942100, target: 'ARGS:q' });
    expect(changedTexts(liveFiles(gw()).files, off)).toEqual({});
  });
  it('ignore a route that is no longer there', () => {
    expect(changedTexts(liveFiles(gw()).files, run({ ...base, k: 'mode', id: 'gone', mode: 'On' }, { ...base, k: 'route-del', id: 'gone' }))).toEqual({});
  });
  it('go back to a version, emptying the file that did not exist then', () => {
    const next = play(gw(), { ...liveFiles(gw()).files, sirtap: { ...file, part: 'sirtap' } }, [{ ...base, k: 'restore', files: { cistest: { ...file, routes: [] } }, label: '#1', revs: {} }]);
    expect(next.cistest.routes).toEqual([]);
    expect(next.sirtap.routes).toBeUndefined();
    expect(next.sirtap.sources).toEqual([]);
  });
  it('are outdated when they write whole something that changed in git', () => {
    const moved = gw({ parts: { cistest: { rev: 'r2', text: textOf(file) } } });
    const edits: Edit[] = [{ ...base, k: 'route', old: 'petstore', route }, { ...base, k: 'file', file }, { ...base, k: 'mode', id: 'petstore', mode: 'On' }, { ...base, k: 'source-del', cidr: 'x' }, { ...base, k: 'restore', files: {}, label: '#1', revs: { cistest: 'r1' } }];
    expect(outdated(gw(), edits)).toEqual([]);
    expect(outdated(moved, edits).map(e => e.k)).toEqual(['route', 'file', 'restore']);
  });
  it('never replace what somebody else added meanwhile', () => {
    const moved = gw({ parts: { cistest: { rev: 'r2', text: textOf({ ...file, routes: [{ ...route, refresquito: { waf: { exceptions: [{ rule: 942100, target: 'ARGS:q' }] } } }] }) } } });
    const edits: Edit[] = [
      { ...base, k: 'route', route }, { ...base, k: 'route', route: { id: 'new' }, upstream: { id: 'petstore' } }, { ...base, k: 'route', route: { id: 'new' }, upstream: { id: 'new' } },
      { ...base, k: 'source-add', source: file.sources![0] }, { ...base, k: 'source-add', source: { name: 'b', origin: 'local', cidr: '10.0.0.2/32' } },
      { ...base, k: 'exception-add', id: 'petstore', exception: { rule: 942100, target: 'ARGS:q' } }, { ...base, k: 'exception-add', id: 'petstore', exception: { rule: 942100, target: 'ARGS:z' } },
    ];
    expect(outdated(moved, edits)).toEqual([edits[0], edits[1], edits[3], edits[5]]);
  });
  it('never take a file that cannot be read for an empty one', () => {
    const g = gw({ parts: { cistest: { rev: 'r1', text: '{' } } });
    const add: Edit = { ...base, k: 'source-add', source: { name: 'b', origin: 'local', cidr: '10.0.0.2/32' } };
    expect(play(g, {}, [add])).toEqual({});
    expect(outdated(g, [add, { ...base, k: 'file', file }])).toEqual([add]);
    expect(play(g, {}, [{ ...base, k: 'restore', files: {}, label: '#1', revs: { cistest: 'r1' } }]).cistest).toMatchObject({ part: 'cistest', sources: [] });
  });
  it('leave a new programme with the policy of the zone', () => {
    const live = { zone: { ...file, part: 'zone', routes: [], waf: { mode: 'On' as const, paranoia: 3 } } };
    const next = play(gw({ parts: {} }), live, [{ part: 'sirtap', rev: '', k: 'route', route: { id: 'new' } }]);
    expect(next.sirtap).not.toHaveProperty('waf');
    expect(modeOf(next, 'sirtap', next.sirtap.routes![0])).toBe('On');
  });
  it('tell apart a file that is not JSON', () => {
    const g = gw({ parts: { cistest: { rev: 'r1', text: '{' } } });
    expect(liveFiles(g)).toEqual({ files: {}, broken: ['cistest'] });
  });
});

describe('what the host and the VM say', () => {
  const word = (g: Gateway, a = host) => gatewayState(g, syncOf(g, a, NOW)).key;
  const state = (more: object) => gw({ state: { ...gw().state!, ...more } });
  it('is applied only when the VM works with what is published and it is recent', () => {
    expect(syncOf(gw(), host, NOW)).toMatchObject({ published: 'ok', applied: 'ok' });
    expect(word(state({ published: 'd2' }))).toBe('gw.st.wait');
    expect(word(state({ vms: [{ ...gw().state!.vms[0], at: at(40) }] }))).toBe('gw.st.unknown');
    expect(word(state({ vms: [] }))).toBe('gw.st.unknown');
    expect(word(state({ vms: [{ ...gw().state!.vms[0], waf: 'missing' }] }))).toBe('gw.st.bad');
  });
  it('compares with what the host gives the VM when it is not the published one', () => {
    expect(word(state({ served: 'd1', published: 'd2' }))).toBe('gw.st.ok');
    expect(word(state({ served: 'd3' }))).toBe('gw.st.wait');
  });
  it('does not say it is the same as git when git could not be read', () => {
    expect(word(gw({ latest: null }))).toBe('gw.st.unknown');
  });
  it('is unknown with an older or silent host', () => {
    expect(word(gw({ state: undefined }))).toBe('gw.st.unknown');
    expect(word(gw(), { generated: at(60), hostRun: at(61) })).toBe('gw.st.unknown');
  });
  it('waits for the host after a merge, and shows what was refused', () => {
    expect(syncOf(gw({ latest: { sha: 'b', title: 't', at: at(1) } }), host, NOW)).toMatchObject({ published: 'wait', applied: 'wait' });
    const refused = state({ parts: { cistest: { git: 'y', published: 'x', problems: ['routes/a: no'] } } });
    expect(syncOf(refused, host, NOW)).toMatchObject({ published: 'bad', refused: [{ part: 'cistest', problems: ['routes/a: no'] }] });
    expect(word(refused)).toBe('gw.st.refused');
  });
  it('says when there is no VM or it is off', () => {
    expect(word(gw({ vms: [] }))).toBe('gw.st.none');
    expect(word(gw({ vms: [{ name: 'a', state: 'POWEROFF' }] }))).toBe('gw.st.off');
  });
});

describe('differences and checks', () => {
  it('show the lines that change with their context', () => {
    expect(lineDiff('a\nb\nc\nd\ne\nf\n', 'a\nb\nc\nX\ne\nf\n').map(l => l.sign + l.text)).toEqual([' b', ' c', '-d', '+X', ' e', ' f']);
    expect(lineDiff('', 'a\n').map(l => l.sign)).toEqual(['+']);
    expect(lineDiff('a\n', 'a\n')).toEqual([]);
  });
  it('read a network and refuse one with bits of a host', () => {
    expect(prefixOf('10.0.0.0/8')).toEqual({ bits: 8, v6: false });
    expect(prefixOf('192.168.1.1/24')).toBeUndefined();
    expect(prefixOf('300.0.0.0/8')).toBeUndefined();
    expect(prefixOf('fd00::/16')).toEqual({ bits: 16, v6: true });
    expect(prefixOf('10.0.0.1')).toBeUndefined();
  });
  it('know a host of the gateway and a place of a rule', () => {
    expect(validHost('a.nato.landing.x.io', 'nato.landing.x.io')).toBe(true);
    expect(validHost('a.b.nato.landing.x.io', 'nato.landing.x.io')).toBe(false);
    expect(validTarget('ARGS:q')).toBe(true);
    expect(validTarget('ARGS')).toBe(false);
  });
});
