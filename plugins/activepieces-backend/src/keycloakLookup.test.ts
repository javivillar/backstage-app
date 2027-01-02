import { ConfigReader } from '@backstage/config';
import { ensureAccessGroup } from './keycloakLookup';

const keycloakAdmin = { baseUrl: 'https://iam.test', realm: 'R', clientId: 'c', clientSecret: 's' };
const requests = { url: 'https://config.test:8445', key: 'k' };
const ana = { id: 'u-ana', username: 'ana', email: 'ana@example.io' };

describe('the access group of Activepieces', () => {
  const real = global.fetch;
  let calls: Array<[string, string, string?]>;
  let attributes: Record<string, string>;
  let groups: Array<{ name: string }>;
  let hostStatus: number;
  let hubs: Array<{ identityProvider: string }>;

  beforeEach(() => {
    calls = [];
    attributes = {};
    groups = [];
    hostStatus = 202;
    hubs = [];
    global.fetch = (async (url: string, init: RequestInit = {}) => {
      const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => '' });
      if (url.endsWith('/token')) return answer({ access_token: 't', expires_in: 300 });
      calls.push([init.method ?? 'GET', url, init.body as string | undefined]);
      if (url.startsWith(requests.url)) return answer({}, hostStatus);
      if (url.endsWith('/admin/realms/R')) return answer({ attributes });
      if (url.endsWith('/users/u-ana/groups')) return answer(groups);
      if (url.endsWith('/federated-identity')) return answer(hubs);
      if (url.includes('/groups?')) return answer([{ id: 'g', name: 'activepieces-user' }]);
      return answer({}, 204);
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = real;
  });
  const writes = () => calls.filter(([method, url]) => method !== 'GET' && url.startsWith('https://iam.test'));

  it('puts the person in it', async () => {
    expect(await ensureAccessGroup(new ConfigReader({ keycloakAdmin: { ...keycloakAdmin, access: { requests } } }), ana, 'luis')).toEqual({ asked: false });
    expect(writes()).toEqual([['PUT', 'https://iam.test/admin/realms/R/users/u-ana/groups/g', undefined]]);
  });

  it('does not ask for somebody whose groups come from a hub', async () => {
    attributes = { 'refresquito.people': 'git' };
    hubs = [{ identityProvider: 'common' }];
    await expect(ensureAccessGroup(new ConfigReader({ keycloakAdmin: { ...keycloakAdmin, access: { requests } } }), ana, 'luis')).rejects.toThrow('signs in through common');
    expect(calls.filter(([, url]) => url.startsWith(requests.url))).toEqual([]);
  });

  it('asks the host when the people come from git', async () => {
    attributes = { 'refresquito.people': 'git' };
    const config = new ConfigReader({ keycloakAdmin: { ...keycloakAdmin, access: { requests } } });
    expect(await ensureAccessGroup(config, ana, 'luis')).toEqual({ asked: true });
    expect(writes()).toEqual([]);
    expect(JSON.parse(calls.at(-1)![2]!)).toMatchObject({ action: 'add', group: 'activepieces-user', username: 'ana', asked_by: 'luis', product_admin: true });
    groups = [{ name: 'activepieces-user' }];
    expect(await ensureAccessGroup(config, ana, 'luis')).toEqual({ asked: false });
    groups = [];
    hostStatus = 503;
    await expect(ensureAccessGroup(config, ana, 'luis')).rejects.toThrow('Nothing was changed');
    await expect(ensureAccessGroup(new ConfigReader({ keycloakAdmin }), ana, 'luis')).rejects.toThrow('come from git');
    expect(writes()).toEqual([]);
  });
});
