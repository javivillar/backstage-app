import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { daysIn, isOld } from '../../caAdmin';
import { useI18n } from '../../i18n';
import { when } from '../../protection';
import type { BaoState } from '../../zone';
import { Facts, Id, Pill, type Tone } from '../ui';
import { Head } from './Head';

const TONE: Record<BaoState['state'], Tone> = { open: 'pos', sealed: 'neg', uninitialized: 'warn', silent: 'warn' };
/** The copy is made every night. */
const COPY_OLD_HOURS = 36;
const SOON_DAYS = 14;

/** What the holders of the keys do, in the core server: nobody can do it from here. */
const Commands = ({ lines }: { lines: string[] }) => (
  <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
    {lines.map(l => (
      <li key={l}>
        <Id>{l}</Id>
      </li>
    ))}
  </Box>
);

const Body = ({ state }: { state: BaoState }) => {
  const { t, lang } = useI18n();
  const now = new Date();
  const old = isOld(state.at, now);
  const open = state.state === 'open';
  const gap = open && state.unknown ? t('sad.bk.notKnown', { why: state.unknown }) : undefined;
  const until = (iso: string | undefined): ReactNode => {
    const left = daysIn(iso, now);
    if (left === undefined) return '—';
    const ended = Date.parse(iso!) <= now.getTime();
    const text = t(ended ? 'sad.bao.ended' : 'sad.bao.in', { n: Math.abs(left), date: new Date(iso!).toLocaleDateString(lang) });
    return left < SOON_DAYS ? <Pill tone={ended ? 'neg' : 'warn'}>{text}</Pill> : text;
  };
  const copyOld = !!state.lastCopy && now.getTime() - Date.parse(state.lastCopy) > COPY_OLD_HOURS * 3_600_000;
  const bootstrap = () => {
    if (!open) return '—';
    if (gap) return gap;
    return state.bootstrapEnd ? until(state.bootstrapEnd) : <Pill tone="warn">{t('sad.bao.noBootstrap')}</Pill>;
  };
  const policies = () => {
    if (!open) return '—';
    if (gap) return gap;
    const p = state.policies;
    if (!p) return t('sad.bao.policies.elsewhere');
    if (!p.differ.length && !p.other.length) return t('sad.bao.policies.ok');
    return (
      <>
        {p.differ.length > 0 && <div>{t('sad.bao.policies.differ', { names: p.differ.join(', ') })}</div>}
        {p.other.length > 0 && <div>{t('sad.bao.policies.other', { names: p.other.join(', ') })}</div>}
      </>
    );
  };
  return (
    <>
      <Facts
        labelWidth={190}
        items={[
          [t('sad.bao.f.state'), <span key="s"><Pill tone={old ? 'neu' : TONE[state.state]}>{t(old ? 'sad.bk.dl.unknown' : `sad.bao.st.${state.state}`)}</Pill>{!old && state.since && ` ${t('sad.bao.since', { when: when(state.since, t, lang) })}`}</span>],
          [t('sad.bao.f.copy'), <span key="c">{when(state.lastCopy, t, lang)} {copyOld && <Pill tone="warn">{t('sad.bao.copyOld')}</Pill>}</span>],
          [t('sad.bao.f.cert'), until(state.certEnd)],
          [t('sad.bao.f.bootstrap'), bootstrap()],
          [t('sad.bao.f.policies'), policies()],
          [t('sad.kc.f.report'), when(state.at, t, lang)],
        ]}
      />
      {!old && state.state !== 'open' && (
        <Box role="alert" sx={{ display: 'grid', gap: 0.5 }}>
          <Typography>{t(`sad.bao.why.${state.state}`)}</Typography>
          {state.state === 'sealed' && <Commands lines={['bao operator unseal']} />}
          {state.state === 'uninitialized' && <Commands lines={['bao operator init', 'bao operator unseal']} />}
        </Box>
      )}
    </>
  );
};

/** How the OpenBao of the core server is. It is only shown: who writes its policies could read every secret (design 2027-01-02). */
export const OpenBaoPanel = ({ state }: { state?: BaoState }) => {
  const { t } = useI18n();
  return (
    <Box data-testid="sad-openbao" sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
      <Head>{t('sad.bao.title')}</Head>
      {state ? <Body state={state} /> : <Typography color="text.secondary">{t('sad.ca.older')}</Typography>}
    </Box>
  );
};
