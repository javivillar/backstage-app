import AppsIcon from '@mui/icons-material/Apps';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import OpenInNew from '@mui/icons-material/OpenInNew';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import type { Ref } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import refresquitoIcon from '../../assets/refresquito-icon.png';
import { classicUrl, useConsoleConfig } from '../../config';
import { useI18n } from '../../i18n';
import { type Layer, LAYER_HOME } from '../../layers';
import type { Service } from '../../services';
import { LanguageSwitch } from '../LanguageSwitch';
import { ThemeToggle } from '../ThemeToggle';
import { ConsoleTabs } from './ConsoleTabs';
import { ScopeSelector } from './ScopeSelector';
import { SearchBox } from './SearchBox';

type Props = {
  layer: Layer;
  path: string;
  embedded: boolean;
  services: Service[];
  recents: Service[];
  canOpen: (path: string) => boolean;
  classicPath: string;
  panelOpen: boolean;
  onPanel: () => void;
  servicesButton: Ref<HTMLButtonElement>;
  help: boolean;
  onHelp: () => void;
  helpButton: Ref<HTMLButtonElement>;
};

/** The bar of the console, in its colour. Help, language, theme, scope and classic view belong to the outer console when framed. */
export const ConsoleBar = ({ layer, path, embedded, services, recents, canOpen, classicPath, panelOpen, onPanel, servicesButton, help, onHelp, helpButton }: Props) => {
  const cfg = useConsoleConfig();
  const { t } = useI18n();
  return (
    <Box
      sx={{
        display: 'flex', alignItems: 'center', flexWrap: { xs: 'wrap', md: 'nowrap' }, columnGap: { xs: 0.5, lg: 1 }, minHeight: { md: embedded ? 44 : 56 }, boxSizing: 'border-box', px: { xs: 1, lg: 1.5 },
        bgcolor: 'var(--rq-bar)', color: '#fff',
        // white on the colour of the bar, in both modes, over the !important of the theme (Backstage prefixes the classes of MUI)
        '&&& [class*="MuiButton-root"], &&& [class*="MuiIconButton-root"]': { color: '#fff !important', flex: 'none', '&:hover': { bgcolor: 'rgba(255,255,255,.14)' } },
        '&& [class*="MuiButton-startIcon"]': { mr: 0.5 },
        '& a:focus-visible:not([aria-current]), & button:focus-visible': { outline: '2px solid #fff !important' },
      }}
    >
      {!embedded && (
        <Box component={RouterLink} to={LAYER_HOME[layer]} state={{ byTab: true }} aria-label={t('frame.logo')} sx={{ display: 'flex', alignItems: 'center', gap: 1, height: { xs: 48, md: 40 }, px: 0.5, borderRadius: '6px', color: '#fff !important', textDecoration: 'none', fontSize: 16, fontWeight: 600 }}>
          <Box component="img" src={refresquitoIcon} alt="" sx={{ width: 26, height: 26, borderRadius: '6px' }} />
          <Box component="span" sx={{ display: { xs: 'none', lg: 'inline' } }}>Refresquito</Box>
        </Box>
      )}
      <ConsoleTabs layer={layer} embedded={embedded} />
      <Button ref={servicesButton} onClick={onPanel} aria-expanded={panelOpen} aria-controls="rq-services" startIcon={<AppsIcon />} size="small" sx={{ fontSize: 14, height: { xs: 48, md: 36 }, bgcolor: panelOpen ? 'rgba(255,255,255,.14)' : 'transparent' }}>
        {t('frame.services')}
      </Button>
      <SearchBox services={services} recents={recents} canOpen={canOpen} embedded={embedded} />
      {!embedded && (
        <Box sx={{ display: 'flex', alignItems: 'center', ml: 'auto', flex: 'none' }}>
          <Tooltip title={t('help.title')}>
            <IconButton ref={helpButton} size="small" aria-label={t('help.title')} aria-expanded={help} aria-controls="rq-help" onClick={onHelp} sx={{ width: 32, height: 32, borderRadius: '6px' }}>
              <HelpOutlineIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <LanguageSwitch />
          <ThemeToggle />
          <ScopeSelector layer={layer} path={path} />
          <Tooltip title={t('shell.classic')}>
            <IconButton component="a" href={classicUrl(cfg, classicPath)} size="small" aria-label={t('shell.classic')} sx={{ display: { xs: 'none', md: 'inline-flex' }, width: 32, height: 32, borderRadius: '6px' }}>
              <OpenInNew sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  );
};
