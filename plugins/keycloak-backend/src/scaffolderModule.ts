import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import { scaffolderActionsExtensionPoint } from '@backstage/plugin-scaffolder-node';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import {
  createKeycloakUserAction,
  createKeycloakGroupAction,
  createKeycloakClientAction,
  createKeycloakUpdateUserAction,
  createKeycloakDeleteUserAction,
  createKeycloakUpdateGroupAction,
  createKeycloakDeleteGroupAction,
  createKeycloakUpdateClientAction,
  createKeycloakDeleteClientAction,
} from './actions';

/** false: this portal has no permission to change users (people from git); Keycloak asks the same one for groups. */
export const managesPeople = (config: Config) => config.getOptionalBoolean('keycloakAdmin.managePeople') ?? true;

export const keycloakScaffolderModule = createBackendModule({
  pluginId: 'scaffolder',
  moduleId: 'keycloak-actions',
  register(env) {
    env.registerInit({
      deps: {
        scaffolder: scaffolderActionsExtensionPoint,
        config: coreServices.rootConfig,
        userInfo: coreServices.userInfo,
        catalog: catalogServiceRef,
      },
      async init({ scaffolder, config, userInfo, catalog }) {
        scaffolder.addActions(
          createKeycloakClientAction({ config, userInfo }),
          createKeycloakUpdateClientAction({ config, userInfo }),
          createKeycloakDeleteClientAction({ config, userInfo }),
        );
        if (!managesPeople(config)) return;
        scaffolder.addActions(
          createKeycloakUserAction({ config, userInfo }),
          createKeycloakUpdateUserAction({ config, userInfo }),
          createKeycloakDeleteUserAction({ config, userInfo }),
          createKeycloakGroupAction({ config, userInfo, catalog }),
          createKeycloakUpdateGroupAction({ config, userInfo }),
          createKeycloakDeleteGroupAction({ config, userInfo }),
        );
      },
    });
  },
});
