import { ConfigReader } from '@backstage/config';
import { createKeycloakUpdateUserAction, createKeycloakUserAction } from './actions';

const keycloakAdmin = { baseUrl: 'https://iam.test', realm: 'R', clientId: 'c', clientSecret: 's' };
const userInfo = { getUserInfo: async () => ({ userEntityRef: 'user:default/luis', ownershipEntityRefs: ['user:default/luis', 'group:default/backstage-admin'] }) };

describe('the templates of users where the people of the groups come from git', () => {
  const real = global.fetch;
  let writes: string[];
  let attributes: Record<string, string>;
  let realmStatus: number;
  beforeEach(() => {
    writes = [];
    attributes = { 'refresquito.people': 'git' };
    realmStatus = 200;
    global.fetch = (async (url: string, init: RequestInit = {}) => {
      const answer = (body: unknown, status = 200, location = '') => ({ ok: status < 400, status, json: async () => body, text: async () => '', headers: new Headers({ location }) });
      if (url.endsWith('/token')) return answer({ access_token: 't', expires_in: 300 });
      const path = url.split('/admin/realms/R')[1];
      if (init.method && init.method !== 'GET') {
        writes.push(`${init.method} ${path}`);
        return init.method === 'POST' ? answer({}, 201, 'https://iam.test/users/u1') : answer({}, 204);
      }
      if (path === '') return answer({ attributes }, realmStatus);
      if (path.startsWith('/groups')) return answer([{ id: 'g', name: 'superset-admin' }]);
      if (path.startsWith('/users?')) return answer([{ id: 'u1', username: 'ana' }]);
      if (path === '/users/u1/groups') return answer([]);
      return answer({ id: 'u1', username: 'ana', attributes: {} });
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = real;
  });
  const options = { config: new ConfigReader({ keycloakAdmin }), userInfo } as any;
  const run = (action: { handler: (ctx: any) => Promise<void> }, input: object) =>
    action.handler({ input, output: () => undefined, logger: { info: () => undefined, warn: () => undefined }, getInitiatorCredentials: async () => ({ principal: { type: 'user', userEntityRef: 'user:default/luis' } }), user: { ref: 'user:default/luis' } });
  const user = { username: 'ana', email: 'ana@example.io', temporaryPassword: 'x' };

  it('put nobody in a group, and change nothing else either', async () => {
    await expect(run(createKeycloakUserAction(options), { ...user, groups: ['superset-admin'] })).rejects.toThrow('Access administration');
    await expect(run(createKeycloakUpdateUserAction(options), { username: 'ana', groups: [] })).rejects.toThrow('Access administration');
    realmStatus = 500; // not known: as if it were
    await expect(run(createKeycloakUserAction(options), { ...user, groups: ['superset-admin'] })).rejects.toThrow('500');
    expect(writes).toEqual([]);
  });

  it('make and change a person without groups', async () => {
    await run(createKeycloakUserAction(options), user);
    await run(createKeycloakUpdateUserAction(options), { username: 'ana', email: 'new@example.io' });
    expect(writes).toEqual(['POST /users', 'PUT /users/u1/reset-password', 'PUT /users/u1']);
  });

  it('work as always where they do not', async () => {
    attributes = {};
    await run(createKeycloakUserAction(options), { ...user, groups: ['superset-admin'] });
    await run(createKeycloakUpdateUserAction(options), { username: 'ana', groups: ['superset-admin'] });
    expect(writes.filter(w => w === 'PUT /users/u1/groups/g')).toHaveLength(2);
  });
});
