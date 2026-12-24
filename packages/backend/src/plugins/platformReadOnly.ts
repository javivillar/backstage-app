import { coreServices, createBackendModule } from '@backstage/backend-plugin-api';
import type { Entity } from '@backstage/catalog-model';
import { type CatalogProcessor, catalogProcessingExtensionPoint } from '@backstage/plugin-catalog-node';
import { PlatformReadOnlyError, platformReadOnly } from './clusterVms';

/**
 * A portal with console.platformRepoReadOnly does not register the software templates that open a pull request in
 * refresquito-services or opennebula: they would fail halfway (some create the repository of the application first).
 * All the templates come from one Location (backstage-templates), so they are told apart by their steps: the catalog
 * refuses those, with the reason as their processing error, and registers the rest.
 */

const PLATFORM_REPOSITORIES = new Set(['refresquito-services', 'opennebula']);
/** actions of this backend that open a pull request in a platform repository without naming it in their input */
const PLATFORM_ACTIONS = new Set(['refresquito:business-model:pull-request']);

type Step = { action?: unknown; input?: { repoUrl?: unknown } };

export function changesPlatformRepository(entity: Entity): boolean {
  if (entity.kind !== 'Template') return false;
  const steps = (entity.spec as { steps?: Step[] } | undefined)?.steps ?? [];
  return steps.some(step => {
    const action = String(step.action ?? '');
    if (PLATFORM_ACTIONS.has(action)) return true;
    const repoUrl = step.input?.repoUrl;
    if (action !== 'publish:github:pull-request' || typeof repoUrl !== 'string') return false;
    return PLATFORM_REPOSITORIES.has(new URLSearchParams(repoUrl.slice(repoUrl.indexOf('?') + 1)).get('repo') ?? '');
  });
}

export class PlatformTemplatesProcessor implements CatalogProcessor {
  getProcessorName() {
    return 'PlatformTemplatesProcessor';
  }

  async preProcessEntity(entity: Entity): Promise<Entity> {
    if (changesPlatformRepository(entity)) throw new PlatformReadOnlyError();
    return entity;
  }
}

export const platformReadOnlyCatalogModule = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'platform-read-only',
  register(reg) {
    reg.registerInit({
      deps: { catalog: catalogProcessingExtensionPoint, config: coreServices.rootConfig },
      async init({ catalog, config }) {
        if (platformReadOnly(config)) catalog.addProcessor(new PlatformTemplatesProcessor());
      },
    });
  },
});
