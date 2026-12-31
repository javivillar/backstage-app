import { ConfigReader } from '@backstage/config';
import { EventEmitter } from 'node:events';
import type { request } from 'node:https';
import { wazuhReader } from './wazuhReader';

const PASSWORD = 'not-a-real-one';
const good = { url: 'https://indexer.example:9200', user: 'console', password: PASSWORD, ca: '-----BEGIN CERTIFICATE-----' };
const configOf = (nato: object | undefined) => new ConfigReader({ console: { wazuh: { nato } } } as never);
const whole = { timed_out: false, _shards: { total: 2, failed: 0 }, hits: { hits: [{ _index: 'i', _source: { a: 1 } }, { _source: { a: 2 } }] }, aggregations: { n: { value: 3 } } };

/** An indexer that never leaves the test. */
function indexer(answer: { status?: number; parts?: Array<string | Buffer>; error?: Error; silent?: boolean; cut?: boolean } = {}) {
  const seen: Array<{ url: string; options: Record<string, any>; body: string }> = [];
  const destroyed: boolean[] = [];
  const fake = (url: URL, options: Record<string, any>, got: (res: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), {
      destroy: () => destroyed.push(true),
      end: (body: string) => {
        seen.push({ url: String(url), options, body });
        options.signal.addEventListener('abort', () => req.emit('error', new Error(PASSWORD)));
        if (answer.silent) return;
        if (answer.error) {
          req.emit('error', answer.error);
          return;
        }
        const res = Object.assign(new EventEmitter(), { statusCode: answer.status ?? 200 });
        got(res);
        for (const part of answer.parts ?? [JSON.stringify(whole)]) res.emit('data', Buffer.from(part));
        res.emit(answer.cut ? 'aborted' : 'end');
      },
    });
    return req;
  };
  return { seen, destroyed, request: fake as unknown as typeof request };
}
const logger = { warn: jest.fn() };
beforeEach(() => logger.warn.mockReset());
const messageOf = (p: Promise<unknown>) => p.then(() => 'it did not fail', (e: Error) => `${e.message} ${JSON.stringify(e, Object.getOwnPropertyNames(e))}`);

describe('wazuhReader', () => {
  it('is not there for a zone that is not configured', () => {
    expect(wazuhReader(new ConfigReader({}), 'nato', logger)).toBeUndefined();
    expect(wazuhReader(configOf(good), 'occar', logger)).toBeUndefined();
    expect(wazuhReader(configOf(good), 'constructor', logger)).toBeUndefined();
    expect(wazuhReader(configOf({ user: 'console', password: PASSWORD }), 'nato', logger)).toBeUndefined();
    expect(wazuhReader(configOf({ ...good, url: '' }), 'nato', logger)).toBeUndefined();
  });

  it('sends the query to the search of the alerts, and gives the alerts and what was counted', async () => {
    const { seen, request: r } = indexer();
    const answer = await wazuhReader(configOf({ ...good, url: 'https://indexer.example:9200/' }), 'nato', logger, r)!({ size: 5 });
    expect(answer).toEqual({ hits: [{ a: 1 }, { a: 2 }], aggregations: { n: { value: 3 } } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: 'https://indexer.example:9200/wazuh-alerts-*/_search', body: '{"size":5}', options: { method: 'POST', auth: `console:${PASSWORD}` } });
  });

  it('always checks the certificate, against the CA that was given or the ones of Node', async () => {
    const [one, two] = [indexer(), indexer()];
    await wazuhReader(configOf(good), 'nato', logger, one.request)!({});
    await wazuhReader(configOf({ ...good, ca: undefined }), 'nato', logger, two.request)!({});
    expect(one.seen[0].options).toMatchObject({ rejectUnauthorized: true, ca: good.ca });
    expect(two.seen[0].options.rejectUnauthorized).toBe(true);
    expect(two.seen[0].options).not.toHaveProperty('ca');
  });

  it.each([
    ['http', { url: 'http://indexer.example:9200' }, 'url must be https'],
    ['no address', { url: `nothing ${PASSWORD}` }, 'url is not an address'],
    ['a password in the url', { url: `https://a:${PASSWORD}@indexer.example` }, 'url is only'],
    ['no password', { password: '' }, 'user and password are needed'],
    ['no user', { user: undefined }, 'user and password are needed'],
  ])('asks nothing with a config with %s, and says what is wrong', async (_what, more, why) => {
    const { seen, request: r } = indexer();
    const message = await messageOf(wazuhReader(configOf({ ...good, ...more }), 'nato', logger, r)!({}));
    expect(message).toContain(`console.wazuh.nato: ${why}`);
    expect(message).not.toContain(PASSWORD);
    expect(seen).toEqual([]);
  });

  it.each<[string, Parameters<typeof indexer>[0], string]>([
    ['a connection refused', { error: Object.assign(new Error(PASSWORD), { code: 'ECONNREFUSED' }) }, 'no answer (ECONNREFUSED)'],
    ['a certificate of another CA', { error: Object.assign(new Error('x'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) }, 'no answer (SELF_SIGNED_CERT_IN_CHAIN)'],
    ['a refused account', { status: 401, parts: [PASSWORD] }, 'it answered 401'],
    ['a redirection', { status: 302 }, 'it answered 302'],
    ['an answer that is cut', { parts: ['{'], cut: true }, 'no answer'],
    ['no JSON', { parts: [PASSWORD] }, 'its answer is not JSON'],
    ['another answer', { parts: ['{"timed_out":false}'] }, 'not the one of a search'],
    ['a shard that failed', { parts: [JSON.stringify({ ...whole, _shards: { failed: 1 } })] }, 'its answer is not whole'],
    ['a search out of time', { parts: [JSON.stringify({ ...whole, timed_out: true })] }, 'its answer is not whole'],
  ])('fails with %s, and tells no secret', async (_what, answer, why) => {
    const message = await messageOf(wazuhReader(configOf(good), 'nato', logger, indexer(answer).request)!({}));
    expect(message).toContain('The Wazuh of nato: ');
    expect(message).toContain(why);
    expect(message).not.toContain(PASSWORD);
    // the page may not say why: it is in the log, once
    expect(logger.warn.mock.calls).toEqual([[expect.stringContaining(why)]]);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(PASSWORD);
  });

  it('stops an answer that is too large', async () => {
    const { destroyed, request: r } = indexer({ parts: Array(5).fill(Buffer.alloc(1024 * 1024, ' ')) });
    expect(await messageOf(wazuhReader(configOf(good), 'nato', logger, r)!({}))).toMatch(/more than 4 MB.*"tooLarge":true/);
    expect(destroyed).toEqual([true]);
  });

  it('does not wait for ever', async () => {
    const stop = new AbortController();
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
    const message = messageOf(wazuhReader(configOf(good), 'nato', logger, indexer({ silent: true }).request)!({}));
    await Promise.resolve();
    stop.abort();
    expect(await message).toContain('no answer in 10 seconds');
    expect(await message).not.toContain(PASSWORD);
    expect(timeout).toHaveBeenCalledWith(10_000);
    timeout.mockRestore();
  });
});
