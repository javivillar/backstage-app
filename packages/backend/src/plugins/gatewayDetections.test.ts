import { type AlertSearch, countLines, type DetectionAsk, detectionReader, lineOf, readDetections } from './gatewayDetections';
import type { GatewayFiles } from './gatewaysModel';

// a line of the live container (images repository, notes of 2026-12-29), with other names
const line = ({ rule = 942100, action = 'Warning', msg = 'SQL Injection Attack Detected via libinjection', data = "Matched Data: s&sos found within ARGS_GET:id: 1' OR '1'='1", uri = '/shop?id=1%27', host = 'petstore.x.io', id = 'dc1c84aaf8e82eb27905e81858bbc771' } = {}) =>
  `Dec 29 06:41:45 vm apisix[9]: 2026/12/29 06:41:45 [emerg] 25#25: *91 [client ""] Coraza: ${action}. ${msg} [file "@owasp_crs/x.conf"] [line "9095"] [id "${rule}"] [rev ""] [msg "${msg}"] [data "${data}"] [severity "critical"] [ver "OWASP_CRS/4.14.0"] [tag "attack-sqli"] [hostname ""] [uri "${uri}"] [unique_id "WkkQHtciXgEkhmWkhEA"], client: 10.89.2.2, server: _, request: "GET ${uri} HTTP/1.1", host: "${host}", request_id: "${id}"`;
const verdict = (more: object = {}) => line({ rule: 949110, msg: 'Inbound Anomaly Score Exceeded (Total Score: 5)', data: '', ...more });
const denied = (more: object = {}) => verdict({ action: 'Access denied (phase 2)', ...more });
const [A, B] = ['a'.repeat(32), 'b'.repeat(32)];
const files = {
  cistest: { routes: [{ id: 'all', hosts: ['petstore.x.io'], uri: '/*' }, { id: 'api', hosts: ['petstore.x.io'], uris: ['/api/*'] }, { id: 'off', hosts: ['petstore.x.io'], uri: '/api/v2/*', status: 0 }] },
} as unknown as GatewayFiles;
const g: DetectionAsk = { id: 'nato-landing-u2m', zone: 'nato', program: 'landing', traffic: 'u2m', vms: [{ name: 'vm-a' }] };
const count = (...logs: string[]) => countLines(logs.map(l => lineOf(l)!), files);

describe('a line of Coraza', () => {
  it('gives its rule, its place in the words of an exception, its host and its path', () => {
    expect(lineOf(line())).toEqual({ request: 'dc1c84aaf8e82eb27905e81858bbc771', denied: false, rule: 942100, message: 'SQL Injection Attack Detected via libinjection', target: 'ARGS:id', host: 'petstore.x.io', path: '/shop' });
    expect(lineOf(denied())).toMatchObject({ denied: true, rule: 949110, target: '' });
    expect(lineOf(line({ data: 'Matched Data: x found within REQUEST_BODY: x' }))!.target).toBe('REQUEST_BODY');
    expect(lineOf(line({ data: 'Matched Data: x found within REQUEST_HEADERS:User-Agent: x', host: 'Petstore.x.io:9443' }))).toMatchObject({ target: 'REQUEST_HEADERS:User-Agent', host: 'petstore.x.io' });
    expect(lineOf(line({ data: 'Matched Data: x found within ARGS:a b: x' }))!.target).toBe('');
  });
  it('is not the text that a client puts in its request', () => {
    expect(lineOf(line({ uri: '/a?x=[uri "/evil"] [unique_id "z"], host: "evil.x.io"' }))).toMatchObject({ host: 'petstore.x.io', path: '/a', request: 'dc1c84aaf8e82eb27905e81858bbc771' });
    for (const log of [undefined, 7, '', 'Coraza: Warning.', line().replace(', host: "petstore.x.io"', '')]) expect(lineOf(log)).toBeUndefined();
  });
});

describe('the requests of each route', () => {
  it('are counted once, whatever the rules that saw them, and only when they reached the limit', () => {
    const { rows, totals } = count(line({ id: A }), line({ id: A, rule: 942130 }), verdict({ id: A }), line({ id: B }));
    expect(totals).toEqual([{ part: 'cistest', route: 'all', requests: 1, blocked: 0 }]);
    expect(rows.map(r => [r.rule, r.count, r.blocked])).toEqual([[942100, 1, 0], [942130, 1, 0]]);
  });
  it('go to the route with the longest path that is on, and say which were refused', () => {
    const uri = '/api/v2/x?id=1';
    const { rows, totals } = count(line({ id: A, uri }), denied({ id: A, uri }), line({ id: B, uri }), verdict({ id: B, uri }));
    expect(totals).toEqual([{ part: 'cistest', route: 'api', requests: 2, blocked: 1 }]);
    expect(rows).toEqual([expect.objectContaining({ route: 'api', rule: 942100, target: 'ARGS:id', count: 2, blocked: 1 })]);
    expect(count(line({ id: A, host: 'other.x.io' }), verdict({ id: A, host: 'other.x.io' }))).toEqual({ rows: [], totals: [] });
  });
});

describe('what Wazuh answers', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const wazuh = (last: number | null, logs: string[] = [], fits = 5000) => {
    const asked: Array<Record<string, any>> = [];
    const search: AlertSearch = async q => {
      asked.push(q);
      if (q.size === 0) return { hits: [], aggregations: { last: { value: last } } };
      if ((q.size as number) > fits) throw Object.assign(new Error('too large'), { tooLarge: true });
      return { hits: logs.slice(0, q.size as number).map(full_log => ({ full_log })), aggregations: {} };
    };
    return { asked, search };
  };
  it('is not "nothing" when it did not hear the VM', async () => {
    expect(await readDetections(wazuh(null).search, g, 1, files, now)).toEqual({ known: false, why: 'silent' });
    expect(await readDetections(wazuh(now).search, g, 1, files, now)).toEqual({ known: true, since: '2026-12-30T12:00:00.000Z', rows: [], totals: [] });
    expect(await readDetections(wazuh(now - 3 * 3_600_000).search, g, 1, files, now)).toMatchObject({ known: true, atLeast: true });
  });
  it('is asked for fewer lines when they do not fit, and then there may be more', async () => {
    const w = wazuh(now, Array.from({ length: 500 }, (_, i) => verdict({ id: i.toString(16).padStart(32, '0') })), 400);
    expect(await readDetections(w.search, g, 7, files, now)).toMatchObject({ atLeast: true, totals: [{ requests: 400 }] });
    expect(w.asked.map(q => q.size)).toEqual([0, 2000, 400]);
    expect(w.asked[2]._source).toEqual(['full_log']);
    await expect(readDetections(wazuh(now, [], 10).search, g, 7, files, now)).rejects.toThrow('too large');
  });
  it('is shared for a minute, and a failure is not', async () => {
    const w = wazuh(Date.now());
    const read = detectionReader(() => w.search);
    await Promise.all([read(g, 1, files), read(g, 1, files)]);
    expect(w.asked).toHaveLength(2);
    let fail = true;
    const again = detectionReader(() => async q => { if (fail) throw new Error('down'); return w.search(q); });
    await expect(again(g, 1, files)).rejects.toThrow('down');
    fail = false;
    expect(await again(g, 1, files)).toMatchObject({ known: true });
    expect(await detectionReader(() => undefined)(g, 1, files)).toEqual({ known: false, why: 'not-configured' });
  });
});
