import Box from '@mui/material/Box';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import type { Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';

/** The favourite services of the current console, one click away. */
export const FavouritesStrip = ({ services }: { services: Service[] }) => {
  const { t } = useI18n();
  const rq = useRq();
  return (
    <Box component="nav" aria-label={t('frame.favourites')} sx={{ display: 'flex', alignItems: 'center', gap: '2px', height: 40, px: 1.5, overflowX: 'auto', bgcolor: rq.sheet, borderBottom: `1px solid ${rq.border}` }}>
      {services.map(s => (
        <Box key={s.id} component={RouterLink} to={s.entries[0].to} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flex: 'none', height: 32, px: 1.25, borderRadius: '6px', whiteSpace: 'nowrap', textDecoration: 'none', color: `${rq.ink} !important`, '&:hover': { bgcolor: rq.raised } }}>
          <s.icon aria-hidden sx={{ fontSize: 18, color: 'var(--rq-accent)' }} />
          {s.label}
        </Box>
      ))}
      {!services.length && <Box component="span" sx={{ px: 1.25, color: rq.muted, whiteSpace: 'nowrap' }}>{t('frame.noFavourites')}</Box>}
    </Box>
  );
};
