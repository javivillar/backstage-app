import Box from '@mui/material/Box';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Layer, LAYER_HOME, LAYERS } from '../../layers';
import { useRq } from '../../theme/consoleTheme';
import { CONSOLE_ICON, CONSOLE_NAME } from './consoles';

/** The three consoles, always in sight; the current one is a raised light tab. A framed console has no Platform. */
export const ConsoleTabs = ({ layer, embedded }: { layer: Layer; embedded: boolean }) => {
  const { t } = useI18n();
  const rq = useRq();
  return (
    <Box component="nav" aria-label={t('frame.consoles')} sx={{ display: 'flex', alignSelf: 'stretch', gap: '2px', order: { xs: 9, md: 0 }, width: { xs: '100%', md: 'auto' }, height: { xs: 44, md: 'auto' }, minWidth: 0 }}>
      {LAYERS.filter(l => !embedded || l !== 'infra').map(l => {
        const Icon = CONSOLE_ICON[l];
        const on = l === layer;
        return (
          <Box
            key={l}
            component={RouterLink}
            to={LAYER_HOME[l]}
            state={{ byTab: true }}
            aria-current={on ? 'page' : undefined}
            sx={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.875, flex: { xs: 1, md: 'none' }, mt: { xs: 0, md: 1 }, px: { xs: 1, lg: 1.625 },
              borderRadius: '8px 8px 0 0', textDecoration: 'none', whiteSpace: 'nowrap', fontWeight: on ? 600 : 500,
              color: on ? `${rq.ink} !important` : '#fff !important', bgcolor: on ? rq.sheet : 'transparent',
              '&:hover': { bgcolor: on ? rq.sheet : 'rgba(255,255,255,.14)' },
              '&:focus-visible': { outline: `2px solid ${on ? rq.data : '#fff'} !important`, outlineOffset: '-3px !important' },
            }}
          >
            <Icon aria-hidden sx={{ fontSize: 18 }} />
            {t(CONSOLE_NAME[l])}
          </Box>
        );
      })}
    </Box>
  );
};
