import { Link, Progress } from '@backstage/core-components';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ReactNode, useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { count, fullest, type PaasView, QUOTA_HIGH, STAGES, usePaas, useSboms } from '../../paas';
import { usePortalPermissions } from '../../portalPermissions';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
import { PendingChanges } from '../PendingChanges';
import { EmptyState, Kpis, Pill, Row, TitleRow } from '../ui';
import { Checks, Path, StagePill, verdict } from './parts';

/** the entity page of the console: component:default/x → /console/entity/default/component/x */
export const entityPath = (ref: string) => {
  const [kind, rest] = ref.split(':');
  const [namespace, name] = rest.split('/');
  return `/console/entity/${namespace}/${kind}/${name}`;
};

/** Portal › Development › Platform as a Service: what it is, what every managed namespace has, and who uses it. */
export const PaasPage = () => {
  const { t } = useI18n();
  const { canOpen } = usePortalPermissions();
  const { loading, data, error } = usePaas<PaasView>('/');
  const stages = useMemo(() => (data?.apps ?? []).flatMap(a => a.stages), [data]);
  const images = useMemo(() => [...new Set(stages.flatMap(s => s.images ?? []))], [stages]);
  const sboms = useSboms(images);

  const ask = canOpen('/console/paas/new') && (
    <Button component={RouterLink} to="/console/paas/new" variant="contained" disableElevation>
      {t('nav.paasNew')}
    </Button>
  );
  const head = <TitleRow crumbs={[[t('nav.portal'), '/console'], [t('nav.development')], [t('nav.paas')]]} title={t('nav.paas')} sub={t('paas.sub')} actions={ask} />;

  const unread = (n: number): ReactNode => (n ? t('paas.unknown', { n }) : undefined);
  /** n of m: red when one is missing, green only when all are known and good */
  const figure = (values: Array<boolean | undefined>) => {
    const c = count(values);
    let tone: 'bad' | 'good' | undefined;
    if (c.yes < c.known) tone = 'bad';
    else if (c.known && !c.unknown) tone = 'good';
    return { value: c.known ? t('paas.of', { n: c.yes, m: c.known }) : '—', note: unread(c.unknown), tone };
  };
  // a namespace that is not there yet has no images, no network and no quota to judge
  const there = stages.filter(s => s.exists !== false);
  const sbom = sboms.loading && images.length ? { value: '—', note: t('paas.reading') } : figure([...images.map(i => sboms.has[i]), ...there.filter(s => !s.images).map(() => undefined)]);
  const quotas = there.map(fullest);
  const high = quotas.filter(q => q !== undefined && q > QUOTA_HIGH).length;
  const quotaRead = quotas.some(q => q !== undefined);

  return (
    <>
      {head}
      {loading && !data && <Progress />}
      {error && <EmptyState tone="neg" title={t('paas.error')}>{error.message}</EmptyState>}
      {data && !data.available && <Alert severity="info" sx={{ mb: 2 }}>{data.reason}</Alert>}
      {data && data.warnings.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{t('paas.warnings', { what: data.warnings.join(', ') })}</Alert>}
      {data && (
        <Kpis
          items={[
            { label: t('paas.kpi.apps'), value: data.apps.length },
            { label: t('paas.kpi.namespaces'), value: stages.length },
            { label: t('paas.kpi.sbom'), ...sbom },
            { label: t('paas.kpi.closed'), ...figure(there.map(s => s.closed)) },
            { label: t('paas.kpi.quota'), value: quotaRead ? high : '—', note: unread(quotas.filter(q => q === undefined).length), tone: high ? 'bad' : undefined },
          ]}
        />
      )}
      <Row spans={[6, 6]}>
        <Card title={t('paas.mn')}>
          <span><Pill tone="pos">{t('paas.available')}</Pill></span>
          <Typography color="text.secondary">{t('paas.mn.text')}</Typography>
          <Path label={t('paas.mn')} items={[1, 2, 3].map(i => ({ over: t(`paas.flow.${i}`), title: t(`paas.flow.${i}.b`), text: t(`paas.flow.${i}.c`) }))} />
        </Card>
        <Card title={t('paas.mc')}>
          <span><Pill>{t('paas.later')}</Pill></span>
          <Typography color="text.secondary">{t('paas.mc.text')}</Typography>
        </Card>
      </Row>
      <Box sx={{ display: 'grid', gap: 3 }}>
        <Card title={t('paas.every')} sub={t('paas.every.sub')}>
          <Checks items={['net', 'sbom', 'quota', 'sign', 'psa', 'pr'].map(k => [t(`paas.has.${k}`), t(`paas.has.${k}.d`)])} />
        </Card>
        {data && (
          <Card title={t('paas.who')}>
            {data.apps.length === 0 ? (
              <EmptyState title={t('paas.who.none')}>{t('paas.who.none.d')}</EmptyState>
            ) : (
              <Table
                head={[t('paas.col.app'), t('paas.col.system'), ...STAGES, t('paas.col.size'), t('paas.col.state'), t('paas.col.more')]}
                rows={data.apps.map(a => {
                  const v = verdict(a.stages, sboms.has, t);
                  const last = a.stages[a.stages.length - 1];
                  return [
                    <Box key="n" sx={{ display: 'grid', minWidth: 0 }}>
                      <Link to={entityPath(last.entity)}>{a.title}</Link>
                      <Typography variant="caption" color="text.secondary">{a.owner ?? '—'}</Typography>
                    </Box>,
                    a.system ?? '—',
                    ...STAGES.map(s => <StagePill key={s} s={a.stages.find(x => x.stage === s)} />),
                    a.size ?? '—',
                    <Pill key="v" tone={v.tone}>{v.text}</Pill>,
                    <Link key="l" to={`/console/paas/app/${a.name}`}>{t('paas.follow')}</Link>,
                  ];
                })}
              />
            )}
          </Card>
        )}
        <PendingChanges plugin="managed-namespaces" path="/pulls" applies={t('paas.applies')} />
      </Box>
    </>
  );
};
