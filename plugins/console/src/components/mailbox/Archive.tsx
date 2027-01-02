import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useI18n } from '../../i18n';
import { ms } from '../../mailbox';
import { EmptyState, Facts, Kpis, Row, Section } from '../ui';
import { ArchiveRecords } from './ArchiveRecords';
import { ServerNews, ServerSpace } from './ArchiveServer';
import { KeycloakPill, NoFile, type ProgrammeProps, useFormat } from './parts';

/** The archive as the mailbox sees it, its outbox and what was collected; as its backup server says that it is kept; and its last records. */
export const Archive = ({ state, p, zone, program, now, server, allowed }: ProgrammeProps) => {
  const { t } = useI18n();
  const f = useFormat();
  const a = p.archive;
  const isOld = state.news.state === 'old' || state.hostOld !== undefined;
  // the figures of an old report go with their date
  const asOf = a && isOld && state.news.at !== undefined ? t('mbx.a.asOf', { time: f.date(state.news.at) }) : undefined;
  // a date is longer than a figure
  const when = (x: number | null | undefined) => <Box component="span" sx={{ fontSize: 20 }}>{f.known(ms(x), at => f.ago(at, now))}</Box>;
  const has = (k: string) => (p.issues.some(i => i.key.startsWith(k)) ? ('bad' as const) : undefined);
  const outbox = p.kept?.outbox === undefined ? undefined : t('mbx.a.ofOutbox', { size: f.size(p.kept.outbox) });
  const kept = p.git === 'ok' && (
    <Section title={t('mbx.a.kept')}>
      {p.kept ? (
        <Facts
          items={[
            [t('mbx.a.days'), f.many('mbx.a.nDays', p.kept.days)],
            [t('mbx.a.limit'), f.known(p.kept.limitGb, n => t('mbx.a.limitText', { n: f.count(n) }))],
            [t('mbx.a.where'), f.known(p.backup, yes => (yes ? t('mbx.a.whereText', { id: `${zone}/${p.name}` }) : t('mbx.w.noBackup')))],
            [t('mbx.a.for'), t('mbx.a.forText', { p: p.name })],
            [t('mbx.a.collector'), <KeycloakPill now={p.collector} />],
          ]}
        />
      ) : (
        <EmptyState title={t('mbx.a.none', { p: p.name })} />
      )}
    </Section>
  );
  return (
    <>
      {server && <ServerNews a={server} p={p.name} allowed={allowed} now={now} />}
      <Kpis
        items={[
          { label: t('mbx.a.records'), value: f.known(a?.seq, f.count), note: asOf },
          { label: t('mbx.a.waiting'), value: f.known(a?.outbox_mb, f.size), note: [outbox, asOf].filter(Boolean).join(' · ') || undefined, tone: has('mbx.i.outbox') },
          { label: t('mbx.a.collected'), value: when(a?.last_collected), note: asOf },
          { label: t('mbx.a.oldest'), value: a?.outbox_files === 0 ? t('mbx.a.nothing') : when(a?.oldest), note: asOf, tone: has('mbx.i.outboxOld') },
        ]}
      />
      <NoFile p={p} />
      {server ? (
        <Row spans={kept ? [6, 6] : [12]}>
          {kept}
          <ServerSpace a={server} now={now} />
        </Row>
      ) : (
        <>
          {kept}
          <Typography color="text.secondary">{t('mbx.a.later')}</Typography>
        </>
      )}
      <ArchiveRecords zone={zone} program={program} programme={p.name} allowed={allowed} now={now} />
    </>
  );
};
