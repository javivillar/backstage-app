import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { mailboxPath } from '../../mailbox';
import { type ArchiveRecord, isOld, listCommand, matching, RECORD_STATES, recordId, type Records, visible } from '../../mailboxEvidence';
import { useClusterGet } from '../../namespace';
import { Table } from '../NetworkPage';
import { EmptyState, Pill, Section, type Tone } from '../ui';
import { Said, Select, Shell, useEvidence } from './evidenceParts';
import { Notice, useFormat } from './parts';

const TONES: Record<string, Tone> = { delivered: 'pos', taken: 'neu', deleted: 'neu', infected: 'neg', refused: 'warn' };
export const RecordPill = ({ r }: { r: ArchiveRecord }) => {
  const { t } = useI18n();
  return <Pill tone={TONES[r.state ?? ''] ?? 'neu'}>{t(r.state ? `mbx.r.s.${r.state}` : 'mbx.unknown')}</Pill>;
};
/** What a record is called: its file, or its number when that is not known. */
export const useRecordName = () => {
  const { t } = useI18n();
  return (r: { series: number; seq: number; name?: string }) => (r.name === undefined ? undefined : visible(r.name)) ?? t('mbx.r.record', { id: `${r.series}/${r.seq}` });
};

type Of = { zone: string; program: string; programme: string; allowed?: boolean; now: Date };

const Asked = ({ path, now, children }: { path: string; now: Date; children: (list: ArchiveRecord[], cut: boolean, wrote: string[]) => ReactNode }) => {
  const { t } = useI18n();
  const e = useEvidence(now);
  const { data, error, loading } = useClusterGet<Records>(path, 60_000);
  const wrote = data?.known ? [data.stopped?.detail, ...(data.alerts ?? [])].filter((x): x is string => !!x) : [];
  if (loading) return <Typography color="text.secondary">{t('mbx.r.loading')}</Typography>;
  return (
    <>
      {error && <Notice tone="warn" title={t('mbx.r.error')} texts={[error]} />}
      {data?.known === false && (
        <Section title={t('mbx.r.title')}>
          <EmptyState title={t(`mbx.r.no.${data.why}`)}>{t(`mbx.r.noWhy.${data.why}`)}</EmptyState>
        </Section>
      )}
      {data?.known && isOld(data.at, now) && <Notice tone="warn" title={t('mbx.r.old', { time: e.date(data.at) })}>{t('mbx.r.oldWhy')}</Notice>}
      {data?.known && data.cut && <Notice title={t('mbx.r.cut')}>{t('mbx.r.cutWhy')}</Notice>}
      {data?.known && children(data.records, !!data.cut, wrote)}
    </>
  );
};

/** The last records of a programme, for who may see them: the others are told so, and nothing is asked. children: once there is a list. */
export const WithRecords = ({ of, children }: { of: Of; children: (list: ArchiveRecord[], cut: boolean, wrote: string[]) => ReactNode }) => {
  const { t } = useI18n();
  if (!of.allowed) {
    return (
      <Section title={t('mbx.r.title')}>
        <EmptyState title={t(of.allowed === false ? 'mbx.r.reader' : 'mbx.r.who')}>{t(of.allowed === false ? 'mbx.r.readerWhy' : 'mbx.r.whoWhy')}</EmptyState>
      </Section>
    );
  }
  const path = `/infra/mailboxes/${encodeURIComponent(of.zone)}/${encodeURIComponent(of.program)}/records?programme=${encodeURIComponent(of.programme)}`;
  return <Asked key={path} path={path} now={of.now}>{children}</Asked>;
};

const List = ({ list, cut, of }: { list: ArchiveRecord[]; cut: boolean; of: Of }) => {
  const { t } = useI18n();
  const f = useFormat();
  const e = useEvidence(of.now);
  const nameOf = useRecordName();
  const [params, setParams] = useSearchParams();
  const text = params.get('q') ?? '';
  const state = RECORD_STATES.find(s => s === params.get('state')) ?? '';
  const put = (k: string) => (v: string) => setParams(old => { const q = new URLSearchParams(old); if (v) q.set(k, v); else q.delete(k); return q; }, { replace: true });
  const found = matching(list, text, state);
  // the programme goes in the address too, so that it can be sent to somebody
  const search = new URLSearchParams(params);
  search.set('programme', of.programme);
  const none = cut ? 'mbx.r.emptyCut' : 'mbx.r.empty';
  const known = (x?: string) => <Box sx={{ minWidth: 90 }}>{x ? <Said>{x}</Said> : t('mbx.unknown')}</Box>;
  return (
    <Section title={t('mbx.r.title')} meta={t('mbx.r.meta')} flush>
      <Box sx={{ px: 2.25, py: 1, display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
        <TextField size="small" type="search" label={t('mbx.r.find')} value={text} onChange={x => put('q')(x.target.value)} InputLabelProps={{ shrink: true, htmlFor: 'mbx-find' }} inputProps={{ id: 'mbx-find', maxLength: 255 }} sx={{ flex: '1 1 220px', maxWidth: 380 }} />
        <Select label={t('mbx.r.state')} all={t('mbx.r.allStates')} options={RECORD_STATES.map(s => [s, t(`mbx.r.s.${s}`)])} value={state} onPick={put('state')} />
        <Typography variant="caption" color="text.secondary" role="status">
          {t('mbx.r.count', { n: f.count(found.length), all: f.count(list.length) })}
        </Typography>
      </Box>
      {found.length ? (
        <Table
          head={['file', 'state', 'date', 'channel', 'user', 'size'].map(k => t(`mbx.r.h.${k}`))}
          rows={found.map(r => [
            // narrow on a phone, so that the state beside it is in sight
            <Box sx={{ minWidth: 130, maxWidth: { xs: 160, md: 'none' } }}>
              <Link to={`${mailboxPath(of.zone, of.program, 'archive')}/${recordId(r)}?${search}`} style={{ fontWeight: 600 }}>
                <Said>{nameOf(r)}</Said>
              </Link>
              <Typography variant="caption" color="text.secondary" component="div">
                {r.name ? t('mbx.r.record', { id: `${r.series}/${r.seq}` }) : t('mbx.r.noName')}
              </Typography>
            </Box>,
            <RecordPill r={r} />, <Box sx={{ minWidth: 90 }}>{e.ago(r.at)}</Box>, known(r.channel), known(r.user), f.known(r.size, e.bytes),
          ])}
        />
      ) : (
        <EmptyState title={t(list.length ? 'mbx.r.nothing' : none)} />
      )}
      <Box sx={{ px: 2.25, py: 1.5, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.75 }}>
        <Typography variant="body2">{t('mbx.r.older')}</Typography>
        <Shell>{listCommand(of.programme)}</Shell>
        <Typography variant="caption" color="text.secondary">{`${t('mbx.r.fill')} ${t('mbx.r.name', { p: of.programme })}`}</Typography>
      </Box>
    </Section>
  );
};

export const ArchiveRecords = (of: Of) => {
  const { t } = useI18n();
  return (
  <WithRecords of={of}>
    {(list, cut, wrote) => (
      <>
        {wrote.length > 0 && <Notice tone="neg" title={t('mbx.b.wrote')} texts={wrote} />}
        <List list={list} cut={cut} of={of} />
      </>
    )}
  </WithRecords>
);
};
