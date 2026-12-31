import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect } from 'react';
import { useI18n } from '../../i18n';
import { type ArchiveRecord as Rec, getCommand, hasCopy, idParts, openCommand, recordId, verifyCommand } from '../../mailboxEvidence';
import { MONO, useRq } from '../../theme/consoleTheme';
import { EmptyState, Facts, Row, Section } from '../ui';
import { WithRecords } from './ArchiveRecords';
import { Said, Shell, useEvidence } from './evidenceParts';
import { useFormat } from './parts';

type Of = { zone: string; program: string; programme: string; allowed?: boolean; now: Date };

const Steps = ({ r, now }: { r: Rec; now: Date }) => {
  const { t, has } = useI18n();
  const e = useEvidence(now);
  const rq = useRq();
  if (!r.events?.length) return <EmptyState title={t('mbx.r.noEvents')} />;
  return (
    <>
      <Box component="ol" aria-label={t('mbx.r.happened')} sx={{ listStyle: 'none', m: 0, pl: 2, borderLeft: `2px solid ${rq.control}`, display: 'grid', gap: 1.5 }}>
        {r.events.map((x, i) => (
          <li key={i}>
            <Box component="b" sx={{ display: 'block', fontWeight: 600 }}>
              {x.what && has(`mbx.r.w.${x.what}`) ? t(`mbx.r.w.${x.what}`) : <Said>{x.what ?? t('mbx.unknown')}</Said>}
            </Box>
            <Typography variant="body2" color="text.secondary" component="span">
              {e.date(x.at)}
              {x.user && <>, <Said>{x.user}</Said></>}
            </Typography>
          </li>
        ))}
      </Box>
      {r.cut && <Typography variant="body2" sx={{ mt: 1.5 }}>{t('mbx.r.moreEvents')}</Typography>}
    </>
  );
};

/** How a person brings the copy back and proves that it is the one: the commands of the manual of the backup server. */
const Back = ({ programme, series, seq, copy }: { programme: string; series: number; seq: number; copy?: boolean }) => {
  const { t } = useI18n();
  const step = (text: string, command?: string) => (
    <Box component="li" sx={{ '& > pre': { mt: 0.75 } }}>
      {text}
      {command && <Shell>{command}</Shell>}
    </Box>
  );
  if (copy === false) return <Section title={t('mbx.r.back')}><Typography>{t('mbx.r.noBack')}</Typography></Section>;
  return (
    <Section title={t('mbx.r.back')}>
      <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
        {step(t('mbx.r.back1', { p: programme }), getCommand(programme, { series, seq }))}
        {step(t('mbx.r.back2', { p: programme }), openCommand(seq))}
        {step(t('mbx.r.back3'))}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>
        {t('mbx.r.name', { p: programme })}
      </Typography>
    </Section>
  );
};

const Whole = ({ programme }: { programme: string }) => {
  const { t } = useI18n();
  return (
    <Section title={t('mbx.r.verify')}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1 }}>
        <span>{t('mbx.r.verifyWhy')}</span>
        <Shell>{verifyCommand(programme)}</Shell>
      </Box>
    </Section>
  );
};

const Found = ({ r, of, onFound }: { r: Rec; of: Of; onFound: (r?: Rec) => void }) => {
  const { t } = useI18n();
  const f = useFormat();
  const e = useEvidence(of.now);
  useEffect(() => {
    onFound(r);
    // when it leaves the list, its name leaves the head of the page
    return () => onFound(undefined);
  }, [r, onFound]);
  const said = (x?: string): ReactNode => (x ? <Said>{x}</Said> : t('mbx.unknown'));
  const sum = (x: string | null | undefined, none: string): ReactNode => {
    if (x === undefined) return t('mbx.unknown');
    return x === null ? t(none) : <Box component="span" sx={{ fontFamily: MONO, fontSize: 13 }}>{`sha256 ${x}`}</Box>;
  };
  return (
    <>
      <Row spans={[6, 6]}>
        <Section title={t('mbx.r.happened')}>
          <Steps r={r} now={of.now} />
        </Section>
        <Section title={t('mbx.r.fileOf')}>
          <Facts
            items={[
              [t('mbx.r.h.date'), e.date(r.at)], [t('mbx.r.h.channel'), said(r.channel)], [t('mbx.r.h.user'), said(r.user)], [t('mbx.r.h.size'), f.known(r.size, e.bytes)],
              [t('mbx.r.sum'), sum(r.sha256, 'mbx.r.noSum')], [t('mbx.r.copySum'), hasCopy(r) === false ? t('mbx.r.noCopy') : sum(r.copy_sha256, 'mbx.r.noCopy')],
            ]}
          />
        </Section>
      </Row>
      <Back programme={of.programme} series={r.series} seq={r.seq} copy={hasCopy(r)} />
      <Whole programme={of.programme} />
    </>
  );
};

/** One record, by its address. onFound: what the head of the page says of it. */
export const ArchiveRecord = ({ id, onFound, ...of }: Of & { id: string; onFound: (r?: Rec) => void }) => {
  const { t } = useI18n();
  const wanted = idParts(id);
  if (!wanted) return <Section><EmptyState title={t('mbx.r.badAddress')} /></Section>;
  return (
    <WithRecords of={of}>
      {list => {
        const r = list.find(x => recordId(x) === `${wanted.series}-${wanted.seq}`);
        if (r) return <Found r={r} of={of} onFound={onFound} />;
        return (
          <>
            <Section><EmptyState title={t('mbx.r.notHere', { id: `${wanted.series}/${wanted.seq}` })}>{t('mbx.r.notHereWhy')}</EmptyState></Section>
            <Back programme={of.programme} {...wanted} />
          </>
        );
      }}
    </WithRecords>
  );
};
