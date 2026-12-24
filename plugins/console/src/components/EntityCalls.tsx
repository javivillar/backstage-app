import type { Entity } from '@backstage/catalog-model';
import { useEntity } from '@backstage/plugin-catalog-react';
import OpenInNew from '@mui/icons-material/OpenInNew';
import Refresh from '@mui/icons-material/Refresh';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import LinearProgress from '@mui/material/LinearProgress';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import { useState } from 'react';
import { useActions } from '../actions';
import { useI18n } from '../i18n';
import { useRq } from '../theme/consoleTheme';
import { GRAFANA_URL, RANGES, type Range } from './EntityGrafana';
import { useRefs } from './MonitoringPage';
import { Pill } from './ui';

/** Written by the app-of-apps on a deployment that sends its traces: the dashboard with the calls of every application. */
export const GRAFANA_CALLS = 'refresquito.io/grafana-calls';

/** Whether the deployment sends its traces (the tab shows only then). */
export const hasCalls = (entity: Entity) =>
  Boolean(entity.metadata.annotations?.[GRAFANA_URL] && entity.metadata.annotations?.[GRAFANA_CALLS]);

const KIOSK = 'kiosk&_dash.hideTimePicker&_dash.hideVariables&_dash.hideLinks';

/**
 * The dashboard on this deployment. In the frame (kiosk) without Grafana's bars, and `frame` says so to the dashboard:
 * choosing a call in it follows a link, that repeats what `frame` has, or the next page would come with the bars.
 */
export function callsUrl(
  base: string,
  uid: string,
  opts: { range: Range; app: string; stage: string; theme?: 'light' | 'dark'; kiosk?: boolean },
): string {
  const q = new URLSearchParams({ from: `now-${opts.range}`, to: 'now', 'var-app': opts.app, 'var-stage': opts.stage });
  const look = opts.theme ? `&theme=${opts.theme}` : '';
  if (opts.kiosk) q.set('var-frame', `${KIOSK}${look}`);
  return `${base.replace(/\/+$/, '')}/d/${encodeURIComponent(uid)}?${opts.kiosk ? `${KIOSK}${look}&` : ''}${q.toString()}`;
}

/**
 * Entity tab (console only): the calls of this deployment, where the time of each one goes, and its synthetic journeys.
 * The dashboard has the calls of every application and is of the platform, so only its groups see it: anybody else is
 * told whom to ask, instead of an error of Grafana in a frame.
 */
export const EntityCallsContent = () => {
  const { entity } = useEntity();
  const { t } = useI18n();
  const rq = useRq();
  const theme = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const refs = useRefs();
  const actions = useActions();
  const [range, setRange] = useState<Range>('1h');
  const [bump, setBump] = useState(0);
  const ann = entity.metadata.annotations ?? {};
  const base = ann[GRAFANA_URL];
  const uid = ann[GRAFANA_CALLS];
  if (!base || !uid) return <Typography color="text.secondary">{t('calls.none')}</Typography>;

  const member = ['viewers', 'editors'].some(r => refs?.has(`group:default/grafana-platform-${r}`));
  if (!member && !actions.data?.allowed) {
    return !refs || actions.loading ? <LinearProgress /> : <Alert severity="info">{t('calls.locked')}</Alert>;
  }
  const stage = ann['refresquito.io/stage'] || 'pro';
  const what = { range, app: ann['refresquito.io/application'] || entity.metadata.name, stage };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '10px 16px', alignItems: 'center', justifyContent: 'space-between' }}>
        <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', flexWrap: 'wrap', color: 'text.secondary', fontSize: 13 }}>
          <span>{t('graf.environment')}</span>
          <Pill tone={stage === 'pro' ? 'pos' : 'warn'} plain>{stage}</Pill>
          <span>{t('calls.how')}</span>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <ToggleButtonGroup size="small" exclusive value={range} onChange={(_, v) => v && setRange(v)} aria-label={t('graf.range')}>
            {RANGES.map(r => <ToggleButton key={r} value={r} sx={{ px: 1.25, py: 0.25, textTransform: 'none' }}>{r}</ToggleButton>)}
          </ToggleButtonGroup>
          <Button size="small" variant="outlined" startIcon={<Refresh fontSize="small" />} onClick={() => setBump(b => b + 1)}>{t('graf.refresh')}</Button>
          <Button size="small" variant="outlined" href={callsUrl(base, uid, what)} target="_blank" rel="noopener" endIcon={<OpenInNew fontSize="small" />}>{t('graf.open')}</Button>
        </Box>
      </Box>
      <Box
        key={bump}
        component="iframe"
        title={`${entity.metadata.name} calls`}
        src={callsUrl(base, uid, { ...what, theme, kiosk: true })}
        sx={{ width: '100%', height: 'calc(100vh - 228px - var(--rq-frame, 52px))', minHeight: 560, border: `1px solid ${rq.border}`, borderRadius: '8px', bgcolor: rq.raised }}
      />
      <Typography variant="caption" color="text.secondary">{t('calls.hint')}</Typography>
    </Box>
  );
};
