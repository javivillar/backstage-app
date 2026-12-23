import Box from '@mui/material/Box';
import { useI18n } from '../../i18n';
import type { Layer } from '../../layers';
import { CONSOLE_NAME } from './consoles';

const PLATES: Array<{ layer: Layer; y: number; lit: string }> = [
  { layer: 'infra', y: 128, lit: '#7f8c9b' },
  { layer: 'cluster', y: 82, lit: '#4f8fe6' },
  { layer: 'portal', y: 36, lit: '#ff8a3d' },
];

/** The three consoles as stacked plates, the current one lit: the Portal stands on the Cluster, the Cluster on the Platform. */
export const LayerGlyph = ({ layer }: { layer: Layer }) => {
  const { t } = useI18n();
  return (
    <Box component="svg" viewBox="0 0 300 190" role="img" aria-label={t('frame.glyph', { console: t(CONSOLE_NAME[layer]) })} sx={{ width: { sm: 200, lg: 300 }, flex: 'none', display: { xs: 'none', sm: 'block' } }}>
      {PLATES.map(({ layer: l, y, lit }) => {
        const on = l === layer;
        const c = on ? lit : '#fff';
        return (
          <g key={l}>
            <path d={`M20 ${y}l80-34 80 34-80 34z`} fill={c} fillOpacity={on ? 1 : 0.14} />
            <path d={`M20 ${y}v14l80 34v-14z`} fill={c} fillOpacity={on ? 0.7 : 0.09} />
            <path d={`M180 ${y}v14l-80 34v-14z`} fill={c} fillOpacity={on ? 0.5 : 0.05} />
            <text x="196" y={y + 9} fill="#fff" fillOpacity={on ? 1 : 0.75} fontSize={on ? 17 : 15} fontWeight={on ? 600 : 400}>{t(CONSOLE_NAME[l])}</text>
          </g>
        );
      })}
    </Box>
  );
};
