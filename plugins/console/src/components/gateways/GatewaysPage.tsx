import { Link, Progress } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { type Gateway, GATEWAYS, type GatewaysAnswer, gatewayState, liveFiles, modeOf, partId, partsOf, routesOf, syncOf } from '../../gateways';
import { useI18n } from '../../i18n';
import { EmptyState, Facts, Pill, Section, TitleRow } from '../ui';
import { Banner } from './parts';
import { useGateways } from './useGateway';

const GatewayCard = ({ g, answer }: { g: Gateway; answer: GatewaysAnswer }) => {
  const { t } = useI18n();
  const { files } = liveFiles(g);
  const rows = routesOf(files, partsOf(g));
  const state = gatewayState(g, syncOf(g, answer));
  const having = partsOf(g).filter(p => p !== 'zone' && files[p]).map(p => partId(g, p));
  return (
    <Section title={`${g.traffic.toUpperCase()} · ${t(g.traffic === 'u2m' ? 'gw.people' : 'gw.machines')}`} action={<Pill tone={state.tone}>{t(state.key)}</Pill>}>
      <Facts
        items={[
          [t('gw.f.routes'), rows.length],
          [t('gw.f.blocking'), t('gw.f.ofN', { n: rows.filter(r => modeOf(files, r.part, r.route) === 'On').length, total: rows.length })],
          [t('gw.f.programmes'), having.join(', ') || t('gw.f.none')],
          [t('gw.f.server'), g.vms.map(v => `${v.name}${v.ip ? ` (${v.ip})` : ''}`).join(', ') || t('gw.f.none')],
        ]}
      />
      <Box sx={{ mt: 2 }}>
        <Button variant="contained" component={Link as any} to={`${GATEWAYS}/${g.id}`} aria-label={t('gw.administerId', { id: `${partId(g, g.program)} ${g.traffic.toUpperCase()}` })}>
          {t('gw.administer')}
        </Button>
      </Box>
    </Section>
  );
};

/** Platform › Gateways: the U2M and the M2M gateway of each landing or integration zone. */
export const GatewaysPage = () => {
  const { t } = useI18n();
  const { data, error, loading } = useGateways();
  const zones = [...new Set((data?.gateways ?? []).map(g => partId(g, g.program)))];
  return (
    <Box sx={{ maxWidth: 1240, minWidth: 0 }}>
      <TitleRow crumbs={[[t('nav.platform'), '/console/infrastructure/platform'], [t('nav.interconnection'), '/console/infrastructure/interconnection'], [t('nav.gateways')]]} title={t('nav.gateways')} sub={t('gw.list.sub')} />
      {loading && !data && <Progress />}
      {error && <Banner tone="neg" alert>{t('gw.unread')}: {error}</Banner>}
      {data && !zones.length && (
        <Section>
          <EmptyState title={t('gw.list.none')}>{t('gw.list.noneWhy')}</EmptyState>
        </Section>
      )}
      {data && zones.map(z => (
        <Box key={z} component="section" aria-label={z}>
          <Box component="h2" sx={{ fontSize: 16, fontWeight: 600, my: 1.5 }}>{z}</Box>
          <Box sx={{ display: 'grid', gap: { xs: 0, md: 3 }, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
            {data.gateways.filter(g => partId(g, g.program) === z).map(g => <GatewayCard key={g.id} g={g} answer={data} />)}
          </Box>
        </Box>
      ))}
    </Box>
  );
};
