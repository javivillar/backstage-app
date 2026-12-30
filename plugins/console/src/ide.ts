import type { Entity } from '@backstage/catalog-model';
import { useApi } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { useEffect, useState } from 'react';
import { classify } from './components/classify';
import { repoSlug } from './components/EntityBuild';

/** The IDE service of the program (Eclipse Che): a Component of the catalogue, which says where it is. */
export const IDE_SERVICE = 'che-oneke';

/** The tab is for business applications whose repository the catalogue knows. */
export const hasIde = (e: Entity): boolean => classify(e) === 'business' && Boolean(repoSlug(e));

/** The link that opens a repository in Eclipse Che, on a branch or on its default one. */
export function ideLink(base: string, slug: string, branch?: string): string {
  // the bars of a branch are part of the path; anything else that is special is escaped
  const tree = branch ? `/tree/${branch.split('/').map(encodeURIComponent).join('/')}` : '';
  return `${base.replace(/\/+$/, '')}/#https://github.com/${slug}${tree}`;
}

/** The address of the IDE service among the entities of the catalogue: the one in the namespace of the application first. */
export function ideBase(services: Entity[], namespace: string): string | undefined {
  const url = (e: Entity) => e.metadata.annotations?.['refresquito.io/url'];
  const known = services.filter(url);
  const best = known.find(e => (e.metadata.namespace ?? 'default') === namespace) ?? known[0];
  return best && url(best)!.replace(/\/+$/, '');
}

export function useIdeUrl(entity: Entity): { loading: boolean; url?: string; error?: string } {
  const catalog = useApi(catalogApiRef);
  const namespace = entity.metadata.namespace ?? 'default';
  const [state, setState] = useState<{ loading: boolean; url?: string; error?: string }>({ loading: true });
  useEffect(() => {
    let alive = true;
    catalog
      .getEntities({ filter: { kind: 'component', 'metadata.name': IDE_SERVICE }, fields: ['metadata'] })
      .then(
        r => alive && setState({ loading: false, url: ideBase(r.items, namespace) }),
        e => alive && setState({ loading: false, error: (e as Error).message }),
      );
    return () => {
      alive = false;
    };
  }, [catalog, namespace]);
  return state;
}
