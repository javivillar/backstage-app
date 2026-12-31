import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useI18n } from '../../i18n';
import { chainOf, isOld, type ServerArchive, spaceOf, timeOf } from '../../mailboxEvidence';
import { useRq } from '../../theme/consoleTheme';
import { choose, Facts, Section } from '../ui';
import { useEvidence } from './evidenceParts';
import { Notice, useFormat } from './parts';

/** What has to be known first of the archive on the backup server: old data, a stop, its alerts. */
export const ServerNews = ({ a, p, allowed, now }: { a: ServerArchive; p: string; allowed?: boolean; now: Date }) => {
  const { t } = useI18n();
  const e = useEvidence(now);
  const alerts = a.alerts ?? [];
  const stop = a.stopped;
  return (
    <>
      {isOld(a.at, now) && <Notice tone="warn" title={timeOf(a.at) === undefined ? t('mbx.b.noTime') : t('mbx.b.old', { time: e.date(a.at) })}>{t('mbx.n.oldWhy')}</Notice>}
      {a.collected === false && <Notice tone="warn" title={t('mbx.b.notCollected', { p })}>{t('mbx.b.notCollectedWhy')}</Notice>}
      {stop && (
        <Notice tone="neg" title={t(stop.since ? 'mbx.b.stoppedSince' : 'mbx.b.stopped', { p, time: e.date(stop.since) })} texts={[stop.reason, stop.detail].filter((x): x is string => !!x)}>
          {!stop.reason && !stop.detail && t('mbx.b.stoppedNoWhy')}
        </Notice>
      )}
      {alerts.length > 0 && (
        <Notice tone="neg" title={t('mbx.b.alerts')} texts={alerts.map(x => (x === 'ALERT' ? t('mbx.b.alertOther') : x))}>
          {allowed === false && t('mbx.b.alertsReader')}
        </Notice>
      )}
    </>
  );
};

/** The space, the ceilings and the check of the archive, as the backup server says them. */
export const ServerSpace = ({ a, now }: { a: ServerArchive; now: Date }) => {
  const { t, lang } = useI18n();
  const f = useFormat();
  const e = useEvidence(now);
  const rq = useRq();
  const { used, limit, percent } = spaceOf(a);
  const gb = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 1 });
  const chain = chainOf(a);
  const space = choose([[used === undefined, t('mbx.b.usedUnknown')], [a.limit_gb === null, t('mbx.b.usedNoLimit', { used: gb(used ?? 0) })], [limit === undefined, t('mbx.b.usedOnly', { used: gb(used ?? 0) })]], t('mbx.b.used', { used: gb(used ?? 0), limit: gb(limit ?? 0) }));
  /** "200 GB and 3650 days"; null is none. */
  const pair = (size: number | null | undefined, days: number | null | undefined) =>
    size === undefined && days === undefined ? undefined : t('mbx.b.pair', {
      size: choose([[size === undefined, t('mbx.b.sizeUnknown')], [size === null, t('mbx.b.anySize')]], `${gb(size ?? 0)} GB`),
      days: choose([[days === undefined, t('mbx.b.daysUnknown')], [days === null, t('mbx.b.anyDays')]], f.many('mbx.a.nDays', days ?? 0)),
    });
  const most = pair(a.max_limit_gb, a.max_keep_days);
  const line = (x?: string) => x && <Typography variant="caption" color="text.secondary" component="div">{x}</Typography>;
  return (
    <Section title={t('mbx.b.title')}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
        {percent !== undefined && (
          <Box aria-hidden sx={{ height: 18, borderRadius: '4px', overflow: 'hidden', bgcolor: rq.raised, border: `1px solid ${rq.border}` }}>
            <Box sx={{ height: '100%', width: `${Math.min(percent, 100)}%`, bgcolor: percent >= 80 ? rq.negative : rq.data }} />
          </Box>
        )}
        <div>
          <b>{space}</b>
          {a.full_on && line(t('mbx.b.full', { day: e.day(a.full_on) }))}
          {/* null is also what it says when it knows nothing of the archive */}
          {a.full_on === null && used !== undefined && line(t('mbx.b.notFull'))}
        </div>
        <Facts
          items={[
            [t('mbx.b.applied'), <>{pair(a.limit_gb, a.keep_days) ?? t('mbx.unknown')}{typeof a.keep_wanted === 'number' && line(f.many('mbx.b.wanted', a.keep_wanted))}</>],
            [t('mbx.b.allowed'), <>{most ? t('mbx.b.upTo', { most }) : t('mbx.unknown')}{line(t('mbx.b.allowedWhy'))}</>],
            [t('mbx.b.chain'), t(`mbx.b.chain.${chain.state}${chain.state === 'problems' && chain.at === undefined ? 'NoTime' : ''}`, { time: f.known(chain.at, at => f.ago(at, now)) })],
            [t('mbx.b.contact'), a.last_contact === null ? t('mbx.b.never') : e.ago(a.last_contact)],
            [t('mbx.b.at'), e.ago(a.at)],
          ]}
        />
      </Box>
    </Section>
  );
};
