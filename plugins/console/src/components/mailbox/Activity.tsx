import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Activity as Answer, type ActivityEvent, type Figure, KINDS, type SeenActivity, whyNot } from '../../mailboxEvidence';
import { useClusterGet } from '../../namespace';
import { MONO } from '../../theme/consoleTheme';
import { Choice } from '../gateways/parts';
import { Table } from '../NetworkPage';
import { EmptyState, Kpis, Pill, Section, type Tone } from '../ui';
import { Said, Select, useEvidence } from './evidenceParts';
import { Notice, useFormat } from './parts';

const TONES: Record<ActivityEvent['kind'], Tone> = { delivered: 'pos', notDelivered: 'warn', waiting: 'warn', clean: 'pos', infected: 'neg', notScanned: 'warn', vanished: 'neu', refused: 'warn', blocked: 'warn', login: 'neu', error: 'warn', warning: 'warn' };
const FIGURES: Figure[] = ['delivered', 'refused', 'infected', 'blocked'];

const Figures = ({ a, now }: { a: SeenActivity; now: Date }) => {
  const { t } = useI18n();
  const f = useFormat();
  const e = useEvidence(now);
  const one = (k: Figure) => {
    const n = a[k];
    if (n === undefined) return { label: t(`mbx.v.f.${k}`), value: t('mbx.unknown'), note: t(`mbx.v.why.${whyNot(a, k, now)}`, { time: e.date(a.heard) }) };
    const note = k === 'refused' || k === 'blocked' ? t(`mbx.v.note.${k}`) : undefined;
    return { label: t(`mbx.v.f.${k}`), value: a.atLeast ? t('mbx.v.atLeast', { n: f.count(n) }) : f.count(n), note, tone: k === 'infected' && n > 0 ? ('bad' as const) : undefined };
  };
  return <Kpis items={FIGURES.map(one)} />;
};

const Events = ({ a, all, names, now }: { a: SeenActivity; all: boolean; names: boolean; now: Date }) => {
  const { t } = useI18n();
  const e = useEvidence(now);
  const [params, setParams] = useSearchParams();
  const kind = KINDS.find(k => k === params.get('kind')) ?? '';
  const pick = (k: string) => setParams(old => { const q = new URLSearchParams(old); if (k) q.set('kind', k); else q.delete('kind'); return q; }, { replace: true });
  const list = a.events?.filter(x => !kind || x.kind === kind);
  // an empty list proves nothing when Wazuh did not hear the mailbox
  const heard = a.refused !== undefined || a.infected !== undefined || a.blocked !== undefined;
  const none = () => {
    if (a.events?.length) return a.cut ? t('mbx.v.noKindCut', { n: a.events.length }) : t('mbx.v.noKind');
    return t(heard && !a.atLeast && !a.cut ? 'mbx.v.nothing' : 'mbx.v.nothingKnown');
  };
  const what = (x: ActivityEvent) => {
    const file = [x.channel, x.file && `${x.file}${x.fileCut ? '…' : ''}`].filter(Boolean).join('/');
    return (
      <Box sx={{ display: 'grid', gap: 0.25, justifyItems: 'start', minWidth: 150 }}>
        <Pill tone={TONES[x.kind] ?? 'neu'}>{TONES[x.kind] ? t(`mbx.v.k.${x.kind}`) : String(x.kind)}</Pill>
        {[file, x.detail].filter(Boolean).map((s, i) => (
          <Typography key={i} variant="caption" color="text.secondary">
            <Said>{s!}</Said>
          </Typography>
        ))}
        {!all && !x.programme && (
          <Typography variant="caption" color="text.secondary">
            {t('mbx.v.wholeBox')}
          </Typography>
        )}
      </Box>
    );
  };
  const row = (x: ActivityEvent): ReactNode[] => [
    <Box sx={{ minWidth: 90 }}>{e.ago(x.at)}</Box>,
    what(x),
    ...(all ? [x.programme ? <Said>{x.programme}</Said> : t('mbx.v.wholeBox')] : []),
    ...(names ? [x.user ? <Box sx={{ minWidth: 110 }}><Said>{x.user}</Said></Box> : '—', x.ip ? <Box component="span" sx={{ fontFamily: MONO, fontSize: 13 }}>{x.ip}</Box> : '—'] : []),
  ];
  const head = ['when', 'what', ...(all ? ['programme'] : []), ...(names ? ['who', 'from'] : [])].map(k => t(`mbx.v.h.${k}`));
  if (!list) return <Section title={t('mbx.v.last')}><EmptyState title={t('mbx.v.noEvents')}>{t(a.eventsMissing === 'too-large' ? 'mbx.v.tooLarge' : 'mbx.v.noEventsWhy')}</EmptyState></Section>;
  return (
    <Section title={t('mbx.v.last')} flush>
      <Box sx={{ px: 2.25, py: 1 }}>
        <Select label={t('mbx.v.kind')} all={t('mbx.v.allKinds')} options={KINDS.map(k => [k, t(`mbx.v.k.${k}`)])} value={kind} onPick={pick} />
      </Box>
      {list.length ? <Table head={head} rows={list.map(row)} /> : <EmptyState title={none()} />}
      <Box sx={{ px: 2.25, py: 1.25, display: 'grid', gap: 0.5, fontSize: 12, color: 'text.secondary' }}>
        {a.cut && <span>{t('mbx.v.cut', { n: a.events!.length })}</span>}
        <span>{t('mbx.v.collector')}</span>
      </Box>
    </Section>
  );
};

/** One answer. It is made again for another programme or another time, so the figures of one are never under the name of another. */
const Feed = ({ path, zone, all, allowed, now }: { path: string; zone: string; all: boolean; allowed?: boolean; now: Date }) => {
  const { t } = useI18n();
  const e = useEvidence(now);
  const { data, error, loading } = useClusterGet<Answer>(path, 60_000);
  // the last good answer stays when the next one fails: then it has its time
  const read = useMemo(() => (data ? new Date().toISOString() : undefined), [data]);
  if (loading) return <Typography color="text.secondary">{t('mbx.v.loading')}</Typography>;
  return (
    <>
      {error && <Notice tone="warn" title={t('mbx.v.error')} texts={[error]}>{data?.known && t('mbx.v.of', { time: e.date(read) })}</Notice>}
      {data?.known === false && <Section><EmptyState title={t(`mbx.v.no.${data.why}`, { zone })}>{t(`mbx.v.noWhy.${data.why}`)}</EmptyState></Section>}
      {data?.known && (
        <>
          <Figures a={data} now={now} />
          {data.atLeast && <Notice title={t('mbx.v.more')}>{t(data.heard === null ? 'mbx.v.why.never' : 'mbx.v.why.before', { time: e.date(data.heard) })}</Notice>}
          {!allowed && <Notice title={t(allowed === false ? 'mbx.v.reader' : 'mbx.v.whoAsks')}>{allowed === false && t('mbx.v.readerWhy')}</Notice>}
          <Events a={data} all={all} names={!!allowed} now={now} />
        </>
      )}
    </>
  );
};

/** What happened in the mailbox, as the Wazuh of its zone saw it: of one programme, or of all (programme undefined). */
export const Activity = ({ zone, program, programme, allowed, now }: { zone: string; program: string; programme?: string; allowed?: boolean; now: Date }) => {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const days = params.get('days') === '7' ? '7' : '1';
  const path = `/infra/mailboxes/${encodeURIComponent(zone)}/${encodeURIComponent(program)}/activity?days=${days}${programme ? `&programme=${encodeURIComponent(programme)}` : ''}`;
  return (
    <>
      <div>
        <Choice label={t('mbx.v.time')} options={[['1', t('mbx.v.day')], ['7', t('mbx.v.week')]]} value={days} onPick={d => setParams(old => { const q = new URLSearchParams(old); q.set('days', d); return q; }, { replace: true })} />
      </div>
      <Feed key={path} path={path} zone={zone} all={!programme} allowed={allowed} now={now} />
    </>
  );
};
