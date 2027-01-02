/** @jest-environment node */
import { AccessHost, accessHostOf, peopleInGit } from './accessHost';

const host = new AccessHost({ url: 'https://config.test:8445', key: 'secret-key' });
const answer = (status: number, body: unknown = {}) => ({ status, ok: status < 400, json: async () => body }) as Response;
const ask = { action: 'add', group: 'superset-users', username: 'ana', asked_by: 'luis', product_admin: true } as const;

describe('the host that makes the changes of people', () => {
  const real = global.fetch;
  let calls: Array<{ url: string; init: RequestInit }>;
  const replies = (...list: Array<Response | Error>) => {
    calls = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = list[Math.min(calls.length, list.length) - 1];
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch;
  };
  afterEach(() => {
    global.fetch = real;
  });

  it('sends exactly what the host takes', async () => {
    replies(answer(202));
    const id = await host.ask({ ...ask, reason: ` ${'x'.repeat(300)}` });
    expect(calls[0].url).toBe('https://config.test:8445/access/request');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer secret-key');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ...ask, id, reason: 'x'.repeat(200), urgent: false });
  });

  it('asks again with the same id when the answer is lost', async () => {
    replies(new Error('socket of 10.0.0.1'), answer(202));
    await host.ask(ask);
    const ids = calls.map(c => JSON.parse(String(c.init.body)).id);
    expect(ids).toEqual([ids[0], ids[0]]);
  });

  it('says what went wrong without the address nor the key', async () => {
    replies(new Error('connect ECONNREFUSED 10.0.0.1 secret-key'));
    await expect(host.ask(ask)).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/^(?!.*(10\.0|secret)).+$/) });
    for (const [status, as] of [[400, 400], [429, 429], [403, 503], [500, 503]]) {
      replies(answer(status));
      await expect(host.ask(ask)).rejects.toMatchObject({ status: as });
    }
    replies(answer(503));
    await expect(host.state()).rejects.toMatchObject({ status: 503 });
  });

  it('is there only with both settings', () => {
    const config = (values: Record<string, string>) => ({ getOptionalString: (k: string) => values[k.split('.').pop()!] });
    expect(accessHostOf(config({ url: 'https://x' }))).toBeUndefined();
    expect(accessHostOf(config({ url: 'https://x/', key: 'k' }))).toBeInstanceOf(AccessHost);
  });

  it('knows from the realm who decides; what cannot be read counts as git', () => {
    expect(peopleInGit({ attributes: { 'refresquito.people': 'git' } }, false)).toBe(true);
    expect(peopleInGit({ attributes: {} }, true)).toBe(false);
    expect(peopleInGit({}, true)).toBe(true);
    expect(peopleInGit({}, false)).toBe(false);
  });
});
