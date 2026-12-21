import { Progress, WarningPanel } from '@backstage/core-components';
import Box from '@mui/material/Box';
import { useTheme } from '@mui/material/styles';
import Button from '@mui/material/Button';
import OpenInNew from '@mui/icons-material/OpenInNew';
import { useParams } from 'react-router-dom';
import { PortalGroup, usePortalApps, usePortalLinks } from '../portalApps';
import { useI18n } from '../i18n';
import { useRq } from '../theme/consoleTheme';
import { EmptyState, TitleRow } from './ui';

/**
 * A business application of the Portal menu (Incidents, Accreditation…) inside the console, under the same Keycloak
 * login. The application must let *.<domain> frame it (frame-ancestors); if it does not, the button opens it apart.
 * Framed, an application of refresquito-angular ≥ 3.3.2 drops its own header (user, Sign out, light/dark: the console
 * shows them) when asked (`rq-embed=1`) and takes the console's mode from `rq-theme`, so it reads as a page of the console.
 */

/** The URL of the application asking its shell to be embedded, with the console's mode (light|dark). */
export function embedUrl(url: string, mode: 'light' | 'dark'): string {
  const u = new URL(url);
  u.searchParams.set('rq-embed', '1');
  u.searchParams.set('rq-theme', mode);
  return u.toString();
}

/** The title of the group of the menu an application is in. */
const GROUP_TITLE: Record<PortalGroup, string> = { support: 'nav.support', compliance: 'nav.compliance', business: 'nav.businessManagement' };

export const AppFrame = () => {
  const { application } = useParams();
  const links = usePortalLinks();
  const { t } = useI18n();
  const rq = useRq();
  const mode = useTheme().palette.mode;
  const apps = usePortalApps();
  const app = links.find(l => l.application === application);
  const known = apps.find(a => a.application === application);
  const group = t(GROUP_TITLE[known?.group ?? 'support']);
  // an application of the menu whose address is not known yet (not deployed, no url in the configuration)
  if (!app && (known?.group === 'compliance' || known?.group === 'business'))
    return (
      <Box sx={{ display: 'grid', gap: 2.5 }}>
        <TitleRow crumbs={[[t('nav.portal'), '/console'], [group], [known.label]]} title={known.label} sub={known.hint} />
        <EmptyState title={t('app.notDeployed', { app: known.label })}>{t('app.notDeployedWhy')}</EmptyState>
      </Box>
    );
  if (!links.length) return <Progress />;
  if (!app) return <WarningPanel title={t('app.unknown', { app: application ?? '' })} message={t('app.unknownWhy')} />;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, height: 'calc(100vh - 68px - var(--rq-frame, 52px))', minHeight: 480 }}>
      <TitleRow
        crumbs={[[t('nav.portal'), '/console'], [group], [app.label]]}
        title={app.label}
        sub={app.hint}
        actions={
          <Button href={app.url} target="_blank" rel="noopener" variant="outlined" endIcon={<OpenInNew fontSize="small" />} size="small">
            {t('app.newTab')}
          </Button>
        }
      />
      <Box
        component="iframe"
        title={app.label}
        src={embedUrl(app.url, mode)}
        sx={{ flex: 1, width: '100%', border: 0, borderTop: `1px solid ${rq.border}`, bgcolor: rq.sheet }}
      />
    </Box>
  );
};
