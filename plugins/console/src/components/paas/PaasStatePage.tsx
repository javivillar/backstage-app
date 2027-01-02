import { Link, Progress } from '@backstage/core-components';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Form, type RequestState, type StepState, type Used, usePaas } from '../../paas';
import { bytes } from '../ClusterOverviewPage';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
import { PendingChanges } from '../PendingChanges';
import { EmptyState, Id, Meter, Pill, TitleRow, type Tone } from '../ui';
import { entityPath } from './PaasPage';
import { StagePill } from './parts';

const TONE: Record<StepState, Tone> = { done: 'pos', now: 'info', waiting: 'neu', failed: 'neg', unknown: 'warn' };
/** the sentence of the top of the page: the first step that is not done says it */
const FINDING = { request: 'asked', approval: 'asked', namespaces: 'making', harbor: 'push', deploy: 'push' } as const;

function findingOf(steps: RequestState['steps']): { key: string; tone: Tone } {
  const first = steps.find(s => s.state !== 'done');
  if (!first) return { key: 'running', tone: 'pos' };
  if (first.state === 'failed') return { key: 'refused', tone: 'neg' };
  if (first.state === 'unknown') return { key: 'unknown', tone: 'warn' };
  return { key: FINDING[first.id], tone: 'info' };
}

/** Where a managed namespace is, from its request to its application running, and what its team has to do. */
export const PaasStatePage = () => {
  const { t, lang } = useI18n();
  const { name = '' } = useParams();
  const { loading, data, error, reload } = usePaas<RequestState>(`/app/${name}/state`);
  // the file: who may change it. There is none while the request waits
  const file = usePaas<{ form: Form; may: boolean; url: string }>(data?.app ? `/app/${name}` : undefined);
  const crumbs: Array<[string, string?]> = [[t('nav.portal'), '/console'], [t('nav.paas'), '/console/paas'], [name]];
  if (error) {
    return (
      <>
        <TitleRow crumbs={crumbs} title={name} />
        <EmptyState tone="neg" title={t(error.status === 404 ? 'paas.missing' : 'paas.error')} action={<Button variant="outlined" size="small" onClick={reload}>{t('paas.r.refresh')}</Button>}>
          {error.message}
        </EmptyState>
      </>
    );
  }
  if (!data) return loading ? <Progress /> : null;
  const finding = findingOf(data.steps);
  const number = (v: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(v);
  const meter = (u: Used | undefined, show: (v: number) => string) => (u ? <Meter value={u.used} max={u.hard} label={t('paas.of', { n: show(u.used), m: show(u.hard) })} /> : t('paas.notRead'));
  const stages = data.app?.stages ?? [];
  const last = stages[stages.length - 1];
  const form = file.data?.form;
  return (
    <>
      <TitleRow
        crumbs={crumbs}
        title={data.title}
        finding={t(`paas.r.${finding.key}`)}
        findingTone={finding.tone}
        actions={
          <>
            <Button variant="outlined" disabled={loading} onClick={reload}>{t('paas.r.refresh')}</Button>
            {file.data?.may && <Button component={RouterLink} to={`/console/paas/app/${name}/change`} variant="outlined">{t('paas.ask.change')}</Button>}
            {last && <Button component={RouterLink} to={`/console/paas/app/${name}/images`} variant="outlined">{t('paas.i.title')}</Button>}
            {last && <Button component={RouterLink} to={entityPath(last.entity)} variant="contained" disableElevation>{t('paas.open')}</Button>}
            {!last && data.pull && <Button href={data.pull.url} target="_blank" rel="noopener noreferrer" variant="contained" disableElevation>{t('paas.openPull')}</Button>}
          </>
        }
      />
      {data.warnings.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{t('paas.warnings', { what: data.warnings.join(', ') })}</Alert>}
      <Box sx={{ display: 'grid', gap: 3 }}>
        <Card title={t('paas.r.steps')}>
          <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid' }}>
            {data.steps.map(s => (
              <Box component="li" key={s.id} aria-current={s.state === 'now' ? 'step' : undefined} sx={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', gap: 1.5, py: 1.25, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
                <span><Pill tone={TONE[s.state]}>{t(`paas.ss.${s.state}`)}</Pill></span>
                <span>{t(`paas.r.${s.id}`, { name })}</span>
              </Box>
            ))}
          </Box>
        </Card>
        {stages.length > 0 && (
          <Card title={t('paas.stages')} sub={t('paas.stages.sub')}>
            <Table
              head={[t('paas.col.stage'), 'Namespace', t('paas.col.state'), t('paas.col.cpu'), t('paas.col.memory'), t('paas.col.disk'), t('paas.col.network')]}
              rows={stages.map(s => {
                let net = <Pill>{t('paas.notRead')}</Pill>;
                if (s.closed !== undefined) net = <Pill tone={s.closed ? 'pos' : 'neg'}>{t(s.closed ? 'paas.closed' : 'paas.st.open')}</Pill>;
                return [
                  <Link key="s" to={entityPath(s.entity)}>{s.stage}</Link>,
                  <Id key="n">{s.namespace}</Id>,
                  <StagePill key="p" s={s} />,
                  meter(s.quota?.cpu, number),
                  meter(s.quota?.memory, bytes),
                  meter(s.quota?.disk, bytes),
                  s.exists === false ? '—' : net,
                ];
              })}
            />
          </Card>
        )}
        <Card title={t('paas.team')}>
          <Table
            head={[t('paas.team.step'), t('paas.team.where')]}
            rows={[
              [t('paas.team.push'), <Id key="a">{`${data.harbor || '<Harbor>'}/app-${name}/<image>:<version>`}</Id>],
              [t('paas.team.digest'), <Id key="b">{`${data.harbor || '<Harbor>'}/app-${name}/<image>@sha256:…`}</Id>],
              [t('paas.team.folder'), <Id key="c">{form ? `${form.repository} · ${form.stages.map(s => `${form.path}/${s}`).join(', ')}` : '<folder>/<stage>'}</Id>],
            ]}
          />
          <Link to="/console/entity/default/component/managed-namespaces/docs">{t('paas.team.guide')}</Link>
        </Card>
        <PendingChanges plugin="managed-namespaces" path="/pulls" match={`console/paas-${name}--`} applies={t('paas.applies')} always />
      </Box>
    </>
  );
};
