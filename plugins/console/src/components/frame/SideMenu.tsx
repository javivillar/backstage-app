import BadgeIcon from '@mui/icons-material/Badge';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import LaunchIcon from '@mui/icons-material/Launch';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import { Link as RouterLink } from 'react-router-dom';
import { NAV_ICONS } from '../../navIcons';
import { entryOf, type Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';

/** Icons of the applications of the portal (console.portalApps[].icon). */
const APP_ICONS: Record<string, typeof LaunchIcon> = { incidents: ReportProblemIcon, accreditation: BadgeIcon, compliance: FactCheckIcon };

/** The entries of the current service. On a narrow screen, a row that scrolls. */
export const SideMenu = ({ service, path }: { service: Service; path: string }) => {
  const rq = useRq();
  const current = entryOf(path, service)?.to;
  return (
    <Box
      component="aside"
      sx={{
        display: { xs: 'flex', md: 'block' }, overflow: 'auto', px: 1.25, py: { xs: 0.75, md: 2 }, bgcolor: rq.sheet,
        borderRight: { md: `1px solid ${rq.border}` }, borderBottom: { xs: `1px solid ${rq.border}`, md: 0 },
        position: { md: 'sticky' }, top: { md: 'var(--rq-top)' }, alignSelf: 'start', maxHeight: { md: 'calc(100vh - var(--rq-top))' }, minHeight: { md: 'calc(100vh - var(--rq-frame))' },
      }}
    >
      <Box component="h2" sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 1, m: 0, px: 1.25, pb: 1.25, fontSize: 16, lineHeight: '22px', fontWeight: 600 }}>
        <service.icon aria-hidden sx={{ fontSize: 20, color: 'var(--rq-accent)' }} />
        {service.label}
      </Box>
      <Box component="nav" aria-label={service.label} sx={{ display: { xs: 'flex', md: 'grid' }, gap: '2px' }}>
        {service.entries.map(e => {
          const on = e.to === current;
          const Icon = (e.icon && APP_ICONS[e.icon]) || (NAV_ICONS[e.to] ?? NAV_ICONS[e.to.replace('/console/manage/', '/console/')] ?? LaunchIcon);
          const link = (
            <Box
              key={e.to}
              component={RouterLink}
              to={e.to}
              aria-current={on ? 'page' : undefined}
              sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 0.875, borderRadius: '6px', textDecoration: 'none', whiteSpace: { xs: 'nowrap', md: 'normal' }, fontWeight: on ? 600 : 400, color: `${on ? rq.ink : rq.muted} !important`, bgcolor: on ? 'var(--rq-soft)' : 'transparent', '&:hover': { bgcolor: on ? 'var(--rq-soft)' : rq.raised } }}
            >
              <Icon aria-hidden sx={{ fontSize: 18, flex: 'none', color: on ? 'var(--rq-accent)' : rq.muted }} />
              {e.label}
            </Box>
          );
          return e.hint ? <Tooltip key={e.to} title={e.hint} placement="right" arrow>{link}</Tooltip> : link;
        })}
      </Box>
    </Box>
  );
};
