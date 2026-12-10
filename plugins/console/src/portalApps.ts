import { configApiRef, useApi } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { useEffect, useState } from 'react';

/**
 * An application of the platform the Portal menu links to: found in the catalog by its application name, or at `url`
 * when the configuration says where it is. `group` is the group of the menu it goes in: Support (default), Compliance or Business management.
 */
export type PortalGroup = 'support' | 'compliance' | 'business';
export type PortalApp = { application: string; label: string; hint?: string; icon?: string; group?: PortalGroup; url?: string };
export type PortalLink = { application: string; label: string; url: string; hint?: string; icon?: string; group?: PortalGroup };

/**
 * console.portalApps of app-config; by default the support (Incidents), personnel security (Accreditation) and the
 * compliance application (group Compliance: listed in the menu before it is deployed, its page says so), and the
 * portfolio of the programme (group Business management: listed before it is deployed too).
 */
export const DEFAULT_PORTAL_APPS: PortalApp[] = [
  { application: 'support', label: 'Incidents', hint: 'The support: open an incident, follow yours', icon: 'incidents' },
  { application: 'personnelsecurity', label: 'Accreditation', hint: 'Personnel security: clearances and accreditations of the users', icon: 'accreditation' },
  { application: 'compliance', label: 'Compliance', hint: 'Compliance of the platform and of its applications', icon: 'compliance', group: 'compliance' },
  { application: 'portfolio', label: 'Portfolio management', hint: 'The portfolio of the programme: products, gates, plans and services', icon: 'portfolio', group: 'business' },
];
const STAGES = ['pro', 'pre', 'dev'];

/** The URL of an application: refresquito.io/url of its deployment in the catalog, the most stable stage first. */
export function appUrl(items: Array<{ metadata: { annotations?: Record<string, string> } }>): string | undefined {
  const url = (e: (typeof items)[number]) => e.metadata.annotations?.['refresquito.io/url'];
  const stage = (e: (typeof items)[number]) => e.metadata.annotations?.['refresquito.io/stage'] ?? 'pro';
  const best = items.filter(url).sort((a, b) => STAGES.indexOf(stage(a)) - STAGES.indexOf(stage(b)))[0];
  return best ? url(best)!.replace(/\/+$/, '') : undefined;
}

/** The applications of the Portal menu: console.portalApps, or the default ones. */
export function usePortalApps(): PortalApp[] {
  const config = useApi(configApiRef);
  const group = (g: string | undefined): PortalGroup | undefined => (g === 'compliance' || g === 'support' || g === 'business' ? g : undefined);
  return (
    config.getOptionalConfigArray('console.portalApps')?.map(c => ({
      application: c.getString('application'),
      label: c.getString('label'),
      hint: c.getOptionalString('hint'),
      icon: c.getOptionalString('icon'),
      group: group(c.getOptionalString('group')),
      url: c.getOptionalString('url'),
    })) ?? DEFAULT_PORTAL_APPS
  );
}

/** The links of the Portal menu to the applications of console.portalApps whose address is known (configuration or catalog). */
export function usePortalLinks(): PortalLink[] {
  const catalog = useApi(catalogApiRef);
  const apps = usePortalApps();
  const key = JSON.stringify(apps);
  const [links, setLinks] = useState<PortalLink[]>([]);
  useEffect(() => {
    let alive = true;
    Promise.all(
      apps.map(a => {
        const link = { application: a.application, label: a.label, hint: a.hint, icon: a.icon, group: a.group };
        // the configuration says where it is: no need of the catalog
        if (a.url) return Promise.resolve({ ...link, url: a.url.replace(/\/+$/, '') });
        return catalog
          .getEntities({ filter: { kind: 'component', 'metadata.annotations.refresquito.io/application': a.application }, fields: ['metadata.annotations'] })
          .then(r => ({ ...link, url: appUrl(r.items) }))
          .catch(() => ({ ...link, url: undefined }));
      }),
    ).then(all => alive && setLinks(all.filter((l): l is PortalLink => !!l.url)));
    return () => {
      alive = false;
    };
    // apps is read from config: its JSON is the dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, key]);
  return links;
}
