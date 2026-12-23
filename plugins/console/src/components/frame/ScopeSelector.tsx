import Box from '@mui/material/Box';
import ExpandMore from '@mui/icons-material/ExpandMore';
import PublicIcon from '@mui/icons-material/Public';
import Button from '@mui/material/Button';
import ListSubheader from '@mui/material/ListSubheader';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { useConsoleConfig } from '../../config';
import { useI18n } from '../../i18n';
import type { Layer } from '../../layers';
import { CONSOLE_ICON } from './consoles';

/** What the console is about: every zone in Platform; in Cluster and Portal the cluster, and the menu to another one. */
export const ScopeSelector = ({ layer, path }: { layer: Layer; path: string }) => {
  const cfg = useConsoleConfig();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [el, setEl] = useState<HTMLElement | null>(null);
  if (layer === 'infra')
    return (
      <Button component={RouterLink} to="/console/infrastructure/platform" size="small" startIcon={<PublicIcon />} sx={{ whiteSpace: 'nowrap', minWidth: 0 }}>
        {t('frame.allZones')}
      </Button>
    );
  const own = cfg.cluster;
  const framed = /^\/console\/clusters\/([^/]+)/.exec(path)?.[1];
  const shown = framed ? decodeURIComponent(framed) : own.id;
  const Icon = CONSOLE_ICON[layer];
  const go = (to: string) => {
    setEl(null);
    navigate(to);
  };
  return (
    <>
      <Button onClick={e => setEl(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!el} aria-label={`${t('shell.scope')}: ${shown}`} size="small" startIcon={<Icon />} endIcon={<ExpandMore />} sx={{ whiteSpace: 'nowrap', minWidth: 0 }}>
        <Box component="span" sx={{ maxWidth: { xs: 84, lg: 160 }, overflow: 'hidden', textOverflow: 'ellipsis' }}>{shown}</Box>
      </Button>
      <Menu anchorEl={el} open={!!el} onClose={() => setEl(null)}>
        <ListSubheader sx={{ lineHeight: '32px', fontSize: 12 }}>{t('shell.thisCluster')}</ListSubheader>
        <MenuItem selected={!framed && layer === 'cluster'} onClick={() => go('/console/home/cluster')}>
          {own.id} ({own.kind}) · {t('shell.cluster').toLowerCase()}
        </MenuItem>
        <MenuItem selected={layer === 'portal'} onClick={() => go('/console/home/portal')}>
          {own.id} · {t('shell.itsPortal')}
        </MenuItem>
        {cfg.clusters.length > 0 && <ListSubheader sx={{ lineHeight: '32px', fontSize: 12 }}>{t('shell.otherClusters')}</ListSubheader>}
        {cfg.clusters.map(c => (
          <MenuItem key={c.id} selected={c.id === shown} onClick={() => go(`/console/clusters/${encodeURIComponent(c.id)}`)}>
            {c.id} ({c.kind})
          </MenuItem>
        ))}
        <MenuItem onClick={() => go('/console/clusters')}>{t('shell.allClusters')}</MenuItem>
      </Menu>
    </>
  );
};
