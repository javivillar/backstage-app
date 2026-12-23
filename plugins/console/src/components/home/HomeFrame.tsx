import { Link } from '@backstage/core-components';
import AddIcon from '@mui/icons-material/Add';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { isOpen, type Scope, STATE_TONE, useChanges } from '../../changes';
import { useConsoleConfig } from '../../config';
import { useI18n } from '../../i18n';
import type { Layer } from '../../layers';
import { usePortalPermissions } from '../../portalPermissions';
import { ACTIONS } from '../../services';
import { useRq } from '../../theme/consoleTheme';
import { CONSOLE_NAME } from '../frame/consoles';
import { useFrame } from '../frame/context';
import { LayerGlyph } from '../frame/LayerGlyph';
import { ServiceRow } from '../frame/ServicesPanel';
import { Attention, choose, Pill, Section } from '../ui';
import type { Figure } from './homeModel';
import type { AttentionItem } from './platformAttention';

const SHOWN = 6;
const Muted = ({ children }: { children: ReactNode }) => <Typography color="text.secondary">{children}</Typography>;

/** The changes of this console that wait for something: the same register as its Changes page. It reads on its own. */
const OpenChanges = ({ scope, to }: { scope: Scope; to: string }) => {
  const { t, lang } = useI18n();
  const rq = useRq();
  const { loading, data, error } = useChanges(scope);
  const open = (data?.changes ?? []).filter(isOpen);
  const unread = (data?.repos ?? []).filter(r => !r.ok).map(r => r.repo);
  const body = choose<ReactNode>(
    [
      [data && open.length, (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {open.slice(0, SHOWN).map((c, i) => (
            <Box component="li" key={c.id} sx={{ display: 'flex', gap: 1.5, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', py: 1.25, borderTop: i ? `1px solid ${rq.rule}` : 0 }}>
              <Box sx={{ minWidth: 0, flex: '1 1 220px', overflowWrap: 'anywhere' }}>
                <Link to={c.url}>{c.title}</Link>
                <Typography variant="caption" color="text.secondary" component="div">{c.askedBy} · {new Date(c.asked).toLocaleDateString(lang)}</Typography>
              </Box>
              <Pill tone={STATE_TONE[c.state]}>{t(`chg.state.${c.state}`)}</Pill>
            </Box>
          ))}
        </Box>
      )],
      [data, <Muted>{t('home.noChanges')}</Muted>],
      [loading, <Box role="status" aria-label={t('home.readingChanges')}>{[0, 1].map(i => <Skeleton key={i} height={40} />)}</Box>],
    ],
    <Muted>{t('home.changesFail', { why: error ?? '' })}</Muted>,
  );
  return (
    <Section title={t('home.changes')} meta={data ? open.length : undefined} action={<Link to={to}>{t('home.seeAll')}</Link>}>
      {body}
      {unread.length > 0 && <Muted>{t('home.changesPartial', { repos: unread.join(', ') })}</Muted>}
    </Section>
  );
};

/** The home of a console: its band, in its colour, and what one comes for. attention: undefined while it is read. */
export const HomeFrame = ({ layer, figures, attention, failed, changes }: {
  layer: Layer; figures: Figure[]; attention?: AttentionItem[]; failed?: string; changes: { scope: Scope; to: string };
}) => {
  const { t } = useI18n();
  const cfg = useConsoleConfig();
  const { recents } = useFrame();
  const name = t(CONSOLE_NAME[layer]);
  const { canOpen } = usePortalPermissions();
  const make = ACTIONS.filter(a => a.home === layer && canOpen(a.to.split('?')[0]));
  const own = recents.filter(s => s.console === layer).slice(0, SHOWN);
  return (
    <Box sx={{ display: 'grid', gap: 3 }}>
      <Box component="header" sx={{ bgcolor: 'var(--rq-deep)', color: '#fff', borderRadius: '8px', p: { xs: 2.5, md: 3.5 }, display: 'flex', gap: 3, alignItems: 'center', justifyContent: 'space-between' }}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography component="h1" sx={{ fontSize: { xs: 30, md: 38 }, lineHeight: 1.1, fontWeight: 600, letterSpacing: '-.02em', color: '#fff' }}>{name}</Typography>
          <Typography sx={{ mt: 1.25, maxWidth: '58ch', fontSize: 16, lineHeight: '24px', color: '#fff' }}>{t(`home.${layer}.reach`, { cluster: cfg.cluster.id })}</Typography>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: `repeat(${figures.length}, minmax(0, auto))` }, justifyContent: 'start', columnGap: 4.5, rowGap: 2, mt: 3, mb: 0 }}>
            {figures.map(f => (
              <Box key={f.label} sx={{ display: 'flex', flexDirection: 'column-reverse', justifyContent: 'flex-end' }}>
                <Box component="dt" sx={{ color: 'rgba(255,255,255,.86)' }}>{t(f.label)}</Box>
                <Box component="dd" sx={{ m: 0, fontSize: 26, lineHeight: '34px', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {f.reading ? <Skeleton role="status" aria-label={t('home.reading')} width={72} sx={{ bgcolor: 'rgba(255,255,255,.24)' }} /> : f.value}
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
        <LayerGlyph layer={layer} />
      </Box>
      {make.length > 0 && (
        <Box component="section" aria-label={t('home.create')} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
          {make.map(a => <Button key={a.key} component={RouterLink} to={a.to} variant="outlined" startIcon={a.home === 'cluster' ? <OpenInFullIcon /> : <AddIcon />}>{t(a.key)}</Button>)}
        </Box>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 4fr) minmax(0, 8fr)' }, columnGap: 3, alignItems: 'start' }}>
        <Section title={t('frame.recent')}>
          <Box sx={{ mx: -1.25 }}>{own.map(s => <ServiceRow key={s.id} s={s} />)}</Box>
          {!own.length && <Muted>{t('home.noRecent')}</Muted>}
        </Section>
        <Box sx={{ minWidth: 0 }}>
          <Section title={t('infra.attention')} meta={attention?.length}>
            {attention && <Attention items={attention.slice(0, SHOWN)} />}
            {attention?.length === 0 && !failed && <Muted>{t('home.noAttention')}</Muted>}
            {attention && attention.length > SHOWN && <Muted>{t('home.more', { n: attention.length - SHOWN })}</Muted>}
            {!attention && !failed && <Box role="status" aria-label={t('home.reading')}><Skeleton height={40} /></Box>}
            {failed && <Muted>{t('home.attentionFail', { why: failed })}</Muted>}
          </Section>
          <OpenChanges {...changes} />
        </Box>
      </Box>
    </Box>
  );
};
