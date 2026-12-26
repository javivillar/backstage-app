import { coreServices, createBackendModule } from '@backstage/backend-plugin-api';
import type { Entity } from '@backstage/catalog-model';
import { type CatalogProcessor, catalogProcessingExtensionPoint } from '@backstage/plugin-catalog-node';
import { GITHUB_READ_ONLY, githubRefusal, PLATFORM_READ_ONLY, platformRefusal, ReadOnlyError } from './clusterVms';

/**
 * A portal that cannot write does not register the software templates that would: with console.platformRepoReadOnly
 * those that open a pull request in refresquito-services or opennebula, with console.githubReadOnly every one that
 * creates or writes anything in GitHub. They would fail halfway (some create the repository of the application first).
 * All the templates come from one Location (backstage-templates), so they are told apart by their steps: the catalog
 * refuses those, with the reason as their processing error, and registers the rest.
 */

const PLATFORM_REPOSITORIES = new Set(['refresquito-services', 'opennebula']);
/** actions of this backend that open a pull request in a platform repository without naming it in their input */
const PLATFORM_ACTIONS = new Set(['refresquito:business-model:pull-request']);
/** our actions that write to GitHub (besides publish:github* and github:*, the modules of Backstage) */
const GITHUB_ACTIONS = new Set([...PLATFORM_ACTIONS, 'datahub:request-vocabulary']);

type Step = { action?: unknown; input?: { repoUrl?: unknown } };

const stepsOf = (entity: Entity): Step[] => (entity.kind === 'Template' ? (entity.spec as { steps?: Step[] } | undefined)?.steps ?? [] : []);

export function writesGitHub(entity: Entity): boolean {
  return stepsOf(entity).some(step => {
    const action = String(step.action ?? '');
    return action === 'publish:github' || action.startsWith('publish:github:') || action.startsWith('github:') || GITHUB_ACTIONS.has(action);
  });
}

export function changesPlatformRepository(entity: Entity): boolean {
  return stepsOf(entity).some(step => {
    const action = String(step.action ?? '');
    if (PLATFORM_ACTIONS.has(action)) return true;
    const repoUrl = step.input?.repoUrl;
    if (action !== 'publish:github:pull-request' || typeof repoUrl !== 'string') return false;
    return PLATFORM_REPOSITORIES.has(new URLSearchParams(repoUrl.slice(repoUrl.indexOf('?') + 1)).get('repo') ?? '');
  });
}

export class PlatformTemplatesProcessor implements CatalogProcessor {
  constructor(private readonly readOnly: { platform: boolean; github: boolean }) {}

  getProcessorName() {
    return 'PlatformTemplatesProcessor';
  }

  async preProcessEntity(entity: Entity): Promise<Entity> {
    if (this.readOnly.platform && changesPlatformRepository(entity)) throw new ReadOnlyError(PLATFORM_READ_ONLY);
    if (this.readOnly.github && writesGitHub(entity)) throw new ReadOnlyError(GITHUB_READ_ONLY);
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
        const readOnly = { platform: Boolean(platformRefusal(config)), github: Boolean(githubRefusal(config)) };
        if (readOnly.platform || readOnly.github) catalog.addProcessor(new PlatformTemplatesProcessor(readOnly));
      },
    });
  },
});
