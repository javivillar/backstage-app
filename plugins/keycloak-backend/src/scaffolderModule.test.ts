import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import { createBackendPlugin } from '@backstage/backend-plugin-api';
import { scaffolderActionsExtensionPoint } from '@backstage/plugin-scaffolder-node';
import { keycloakScaffolderModule } from './scaffolderModule';

async function actionsWith(managePeople?: boolean): Promise<string[]> {
  const ids: string[] = [];
  const scaffolder = createBackendPlugin({
    pluginId: 'scaffolder',
    register(env) {
      env.registerExtensionPoint(scaffolderActionsExtensionPoint, { addActions: (...actions: Array<{ id: string }>) => ids.push(...actions.map(a => a.id)) } as never);
      env.registerInit({ deps: {}, async init() {} });
    },
  });
  const { server } = await startTestBackend({
    features: [scaffolder, keycloakScaffolderModule, catalogServiceMock.factory(), mockServices.rootConfig.factory({ data: { keycloakAdmin: managePeople === undefined ? {} : { managePeople } } })],
  });
  server.close();
  return ids.sort();
}
const CLIENTS = ['keycloak:create-client', 'keycloak:delete-client', 'keycloak:update-client'];

describe('the actions of Keycloak of the templates', () => {
  it('has those of users, groups and clients, as always', async () => {
    const all = [...CLIENTS, ...['user', 'group'].flatMap(x => ['create', 'update', 'delete'].map(v => `keycloak:${v}-${x}`))].sort();
    expect(await actionsWith()).toEqual(all);
    expect(await actionsWith(true)).toEqual(all);
  });
  it('has only those of clients when the portal may not change users', async () => {
    expect(await actionsWith(false)).toEqual(CLIENTS);
  });
});
