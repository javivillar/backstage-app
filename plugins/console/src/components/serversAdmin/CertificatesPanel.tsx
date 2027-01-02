import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useState } from 'react';
import type { Problem } from '../../backupAdmin';
import { caChangePull, type CaDelivery, caDelivery, type CertificateState, certificateRows, IMAGE_DEFAULTS, isOld, lifeProblem, linesOf, MAX_LIFE, MAX_NAMES, nameProblem, waitsFor } from '../../caAdmin';
import { useI18n } from '../../i18n';
import { useClusterPost } from '../../post';
import { when } from '../../protection';
import type { CaState, ConsolePull, ServerConfigFile } from '../../zone';
import { Table } from '../NetworkPage';
import { ResultNote, useChange } from '../Requests';
import { Facts, Id, Pill, type Tone } from '../ui';
import { Head } from './Head';

const DELIVERY_TONE: Record<CaDelivery, Tone> = { applied: 'pos', waiting: 'warn', pending: 'info', refused: 'neg', failed: 'neg', unknown: 'neu' };
const STATE_TONE: Record<CertificateState, Tone> = { ended: 'neg', soon: 'warn', blocks: 'info', valid: 'pos' };
/** A figure nobody said is not a zero. */
const figure = (n?: number) => (n === undefined ? '—' : String(n));

const namesText = (s: CaState['settings']) => {
  if (!s) return 'sad.ca.notKnown';
  return s.extraNames ? 'sad.ca.noNames' : 'sad.bao.policies.elsewhere';
};

const State = ({ ca, file }: { ca: CaState; file?: ServerConfigFile }) => {
  const { t, lang } = useI18n();
  const delivery = caDelivery(ca, file, new Date());
  const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(lang) : '—');
  const s = ca.settings;
  const items: Array<[ReactNode, ReactNode]> = [
    [
      t('sad.f.delivery'),
      delivery ? (
        <span key="d">
          <Pill tone={DELIVERY_TONE[delivery]}>{t(`sad.bk.dl.${delivery}`)}</Pill>
          {ca.hostProblems ? ` ${t('sad.ca.hostSays', { detail: ca.hostProblems.join(' · ') })}` : delivery !== 'pending' && delivery !== 'unknown' && ca.detail && ` ${t('sad.bk.says', { detail: ca.detail })}`}
        </span>
      ) : (
        t('sad.bk.noFile')
      ),
    ],
    ...(ca.waitsUntil ? ([[t('sad.ca.f.waits'), t('sad.ca.waits', { date: day(ca.waitsUntil) })]] as Array<[ReactNode, ReactNode]>) : []),
    [t('sad.ca.f.life'), s ? t('sad.ca.life', { days: s.defaultDays, max: s.maxDays }) : '—'],
    [
      t('sad.ca.f.names'),
      s?.extraNames?.length ? (
        <Box key="n" component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
          {s.extraNames.map(n => (
            <li key={n}>
              <Id>{n}</Id>
            </li>
          ))}
        </Box>
      ) : (
        t(namesText(s))
      ),
    ],
    [t('sad.ca.f.total'), figure(ca.total)],
    [t('sad.ca.f.ending'), figure(ca.ending)],
    [t('sad.ca.f.ended'), ca.ended ? <Pill key="e" tone="neg">{String(ca.ended)}</Pill> : figure(ca.ended)],
    [t('sad.ca.f.intermediate'), day(ca.intermediateEnd)],
    [t('sad.kc.f.report'), when(ca.at, t, lang)],
  ];
  return <Facts labelWidth={190} items={items} />;
};

const Certificates = ({ ca }: { ca: CaState }) => {
  const { t, lang } = useI18n();
  if (!ca.certificates) return <Typography color="text.secondary">{t('sad.ca.figuresOnly')}</Typography>;
  const now = new Date();
  // an old answer is not coloured: nobody knows what was renewed since
  const old = isOld(ca.at, now);
  const rows = certificateRows(ca, now);
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang);
  return (
    <Box sx={{ display: 'grid', gap: 1, minWidth: 0 }}>
      <Typography color="text.secondary">
        {ca.since && t('sad.ca.since', { date: day(ca.since) })} {ca.total !== undefined && ca.total > rows.length && t('sad.ca.some', { n: rows.length, total: ca.total })}
      </Typography>
      {rows.length ? (
        <Table
          head={['name', 'by', 'ends', 'state'].map(k => t(`sad.ca.c.${k}`))}
          rows={rows.map(c => [
            <span key="n">
              <Id>{c.name}</Id>
              {!!c.others && ` ${t('sad.ca.others', { n: c.others })}`}
            </span>,
            c.by || '—',
            day(c.to),
            <Pill key="s" tone={old ? 'neu' : STATE_TONE[c.state]}>
              {t(old ? 'sad.st.unknown' : `sad.ca.s.${c.state}`)}
            </Pill>,
          ])}
        />
      ) : (
        <Typography color="text.secondary">{t('sad.ca.none')}</Typography>
      )}
    </Box>
  );
};

type Form = { base: string; days: string; max: string; names: string };
type Settings = typeof IMAGE_DEFAULTS;
/** What is in force: git, or what the server has when git has no file. */
function settingsOf(ca: CaState, file?: ServerConfigFile): Settings {
  if (!file) return { ...IMAGE_DEFAULTS, ...ca.settings };
  return { defaultDays: file.defaultDays ?? IMAGE_DEFAULTS.defaultDays, maxDays: file.maxDays ?? IMAGE_DEFAULTS.maxDays, extraNames: file.extraNames ?? [] };
}
function formOf(ca: CaState, file?: ServerConfigFile): Form {
  const s = settingsOf(ca, file);
  return { base: file?.rev ?? '', days: String(s.defaultDays), max: String(s.maxDays), names: s.extraNames.join('\n') };
}

type FormProps = { zone: string; program: string; fqdn?: string; ca: CaState; file?: ServerConfigFile; onDone: () => void };
const CaForm = ({ zone, program, fqdn, ca, file, onDone }: FormProps) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [form, setForm] = useState<Form>(() => formOf(ca, file));
  const [sent, setSent] = useState(false);
  const moved = form.base !== (file?.rev ?? '');
  // its own change was accepted: the form starts again from what git has now
  useEffect(() => {
    if (!sent || !moved) return;
    setForm(formOf(ca, file));
    setSent(false);
  }, [sent, moved, ca, file]);

  const was = settingsOf(ca, file);
  const names = linesOf(form.names);
  const maxBad = lifeProblem(form.max, MAX_LIFE[0], MAX_LIFE[1]);
  const daysBad = lifeProblem(form.days, 1, maxBad ? MAX_LIFE[1] : Number(form.max));
  const nameProblems: Problem[] = names.flatMap((n, i) => (names.indexOf(n) < i ? { key: 'sad.ca.e.twice', vars: { name: n } } : nameProblem(n, zone, program, fqdn) ?? []));
  if (names.length > MAX_NAMES) nameProblems.push({ key: 'sad.ca.e.many', vars: { n: MAX_NAMES } });
  const [days, max] = [Number(form.days), Number(form.max)];
  const waits = !maxBad && max < was.maxDays;
  const count = waits ? waitsFor(ca, max) : undefined;
  const changes = [
    ...(!daysBad && days !== was.defaultDays ? [t('sad.ca.ch.days', { from: was.defaultDays, to: days })] : []),
    ...(!maxBad && max !== was.maxDays ? [t('sad.ca.ch.max', { from: was.maxDays, to: max })] : []),
    ...[...new Set(names)].filter(n => !was.extraNames.includes(n)).map(name => t('sad.ca.ch.name', { name })),
    ...was.extraNames.filter(n => !names.includes(n)).map(name => t('sad.ca.ch.gone', { name })),
  ];
  const ready = changes.length > 0 && !maxBad && !daysBad && !nameProblems.length && !moved;
  const says = (p?: Problem) => (p ? t(p.key, p.vars) : undefined);
  const send = async () => {
    const ok = await run(
      () => post('/infra/servers/ca', { zone, program, base: form.base, default_days: days, max_days: max, extra_names: JSON.stringify(names) }),
      a => t('sad.form.sent', { n: a.pull?.number ?? '' }),
    );
    if (ok) setSent(true);
  };
  return (
    <Box component="form" onSubmit={e => { e.preventDefault(); if (ready) send(); }} sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'start' }}>
        <TextField size="small" label={t('sad.ca.days')} value={form.days} onChange={e => setForm(f => ({ ...f, days: e.target.value }))} error={!!daysBad} helperText={says(daysBad)} inputProps={{ inputMode: 'numeric' }} sx={{ width: 220 }} />
        <TextField size="small" label={t('sad.ca.max')} value={form.max} onChange={e => setForm(f => ({ ...f, max: e.target.value }))} error={!!maxBad} helperText={says(maxBad)} inputProps={{ inputMode: 'numeric' }} sx={{ width: 220 }} />
      </Box>
      <TextField
        size="small"
        multiline
        minRows={2}
        label={t('sad.ca.names')}
        value={form.names}
        onChange={e => setForm(f => ({ ...f, names: e.target.value }))}
        error={nameProblems.length > 0}
        helperText={nameProblems.length ? nameProblems.map(says).join(' · ') : t('sad.ca.namesWhy', { under: fqdn ?? `${zone}.${program}` })}
        FormHelperTextProps={{ sx: { overflowWrap: 'anywhere' } }}
      />
      {waits && <Typography role="alert">{t('sad.ca.shorter')} {!!count && t('sad.ca.shorterN', { n: count })}</Typography>}
      <Box aria-live="polite">
        <Typography sx={{ fontWeight: 500 }}>{t('sad.form.changes')}</Typography>
        {changes.length ? (
          <Box component="ul" sx={{ m: 0, pl: 2.5, overflowWrap: 'anywhere' }}>
            {changes.map(c => (
              <li key={c}>{c}</li>
            ))}
          </Box>
        ) : (
          <Typography color="text.secondary">{t('sad.form.nothing')}</Typography>
        )}
      </Box>
      {moved && !sent && (
        <Box role="alert" sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography color="error">{t('sad.form.moved')}</Typography>
          <Button size="small" variant="outlined" onClick={() => setForm(formOf(ca, file))}>
            {t('sad.form.again')}
          </Button>
        </Box>
      )}
      <ResultNote note={note && (sent || !note.ok) ? note : undefined} />
      <Box>
        <Button type="submit" variant="contained" disabled={!ready || busy}>
          {t('sad.form.send')}
        </Button>
      </Box>
    </Box>
  );
};

type Props = { zone: string; program: string; fqdn?: string; state?: CaState; file?: ServerConfigFile; pulls: ConsolePull[]; editable: boolean; onDone: () => void };

/** The certificates that the CA of the core server signs for the cluster: what it signed, and one form for how long and for which names. */
export const CertificatesPanel = ({ zone, program, fqdn, state, file, pulls, editable, onDone }: Props) => {
  const { t } = useI18n();
  const body = () => {
    if (!state) return <Typography color="text.secondary">{t('sad.ca.older')}</Typography>;
    const waiting = caChangePull(pulls, zone, program);
    return (
      <>
        <State ca={state} file={file} />
        <Certificates ca={state} />
        {file?.readable === false && <Typography color="error">{t('sad.bk.unreadable')}</Typography>}
        {waiting && (
          <Box>
            <Typography sx={{ fontWeight: 500 }}>{t('sad.form.waiting')}</Typography>
            <Typography color="text.secondary">
              {t('sad.form.waitingWhy')} <Link to={waiting.url}>{t('sad.seePull', { n: waiting.number })}</Link>
            </Typography>
          </Box>
        )}
        {editable && !waiting && file?.readable !== false && state.settings && <CaForm zone={zone} program={program} fqdn={fqdn} ca={state} file={file} onDone={onDone} />}
      </>
    );
  };
  return (
    <Box data-testid="sad-certificates" sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
      <Head>{t('sad.ca.title')}</Head>
      {body()}
    </Box>
  );
};
