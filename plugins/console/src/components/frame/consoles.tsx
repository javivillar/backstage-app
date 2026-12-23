import type { SvgIconComponent } from '@mui/icons-material';
import DnsIcon from '@mui/icons-material/Dns';
import GridViewIcon from '@mui/icons-material/GridView';
import StorefrontIcon from '@mui/icons-material/Storefront';
import Box from '@mui/material/Box';
import { useI18n } from '../../i18n';
import type { Layer } from '../../layers';
import { useConsoleColours } from '../../theme/consoleTheme';

/** The icon and the name of each console: the same two everywhere, so the colour is never the only sign. */
export const CONSOLE_ICON: Record<Layer, SvgIconComponent> = { infra: DnsIcon, cluster: GridViewIcon, portal: StorefrontIcon };
export const CONSOLE_NAME: Record<Layer, string> = { infra: 'shell.platform', cluster: 'shell.cluster', portal: 'shell.portal' };

/** A small label with the colour, the icon and the name of a console. */
export const ConsoleTag = ({ layer }: { layer: Layer }) => {
  const { t } = useI18n();
  const Icon = CONSOLE_ICON[layer];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, flex: 'none', height: 22, px: 0.875, borderRadius: '4px', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap', color: '#fff', bgcolor: useConsoleColours(layer).bar }}>
      <Icon aria-hidden sx={{ fontSize: 14 }} />
      {t(CONSOLE_NAME[layer])}
    </Box>
  );
};
