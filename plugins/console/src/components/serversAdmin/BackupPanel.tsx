import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useState } from 'react';
import {
  askedBuckets, askOf, type BackupDelivery, backupChangePull, backupDelivery, type BucketKind, type BucketRow, bucketRows, copiesProblem, DAILY, daysProblem, FEWER_DAYS, isFewer, known, lockDays, MAX_BUCKETS, nameProblem, type NewBucket,
  type Problem, WEEKLY,
} from '../../backupAdmin';
import { useI18n } from '../../i18n';
import { useClusterPost } from '../../post';
import { size, when } from '../../protection';
import type { BucketAsk, ConsolePull, CopiesKept, ServerConfigFile, ServerConfigState } from '../../zone';
import { Table } from '../NetworkPage';
import { ResultNote, useChange } from '../Requests';
import { Facts, Id, Pill, type Tone } from '../ui';

const DELIVERY_TONE: Record<BackupDelivery, Tone> = { applied: 'pos', waiting: 'warn', pending: 'info', refused: 'neg', failed: 'neg', unknown: 'neu' };
const KIND_TONE: Record<BucketKind, Tone> = { platform: 'neu', hand: 'neu', delivered: 'pos', missing: 'warn', stopped: 'neu', halted: 'warn', asked: 'info', unknown: 'neu' };

const Buckets = ({ rows, action }: { rows: BucketRow[]; action?: (b: BucketRow) => ReactNode }) => {
  const { t, lang } = useI18n();
  if (!rows.length) return <Typography color="text.secondary">{t('sad.bk.none')}</Typography>;
  const amount = (b: BucketRow) => {
    if (b.objects === 0) return t('sad.bk.empty');
    // the archive of the mailboxes says its size and not how many
    return [b.objects === undefined ? undefined : t('sad.bk.objects', { n: b.objects.toLocaleString(lang) }), b.bytes ? size(b.bytes, lang) : undefined].filter(Boolean).join(' · ') || '—';
  };
  const lock = (b: BucketRow) => (lockDays(b.lock) ? t('sad.bk.days', { n: lockDays(b.lock)! }) : t('sad.bk.noLock'));
  return (
    <Table
      head={[t('sad.bk.h.bucket'), t('sad.bk.h.state'), t('sad.bk.h.lock'), t('sad.bk.h.content'), t('sad.bk.h.write'), t('sad.bk.h.copy'), ...(action ? [t('sad.bk.h.change')] : [])]}
      rows={rows.map(b => [
        <Id key="n">{b.name}</Id>,
        <Pill key="k" tone={KIND_TONE[b.kind]}>{t(`sad.bk.k.${b.kind}`)}</Pill>,
        lock(b),
        amount(b),
        b.objects === 0 ? t('sad.bk.never') : when(b.lastWrite, t, lang),
        b.vault ? b.lastGeneration?.replace('gen-', '') ?? '—' : t('sad.bk.notInVault'),
        ...(action ? [action(b)] : []),
      ])}
    />
  );
};

const disksOf = (config: ServerConfigState) => config.disks.map(d => `${d.mount} ${d.pct} %`).join(' · ') || '—';

/** What the server says of itself: read by everybody, also when nothing can be changed. */
const State = ({ config, file }: { config: ServerConfigState; file?: ServerConfigFile }) => {
  const { t, lang } = useI18n();
  const delivery = backupDelivery(config, file, new Date());
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang);
  const fewer = config.pending.find(p => p.what === 'copies' && p.at);
  const verify = config.lastVerify;
  const gap = config.missing?.backup ? t('sad.bk.notKnown', { why: config.missing.backup }) : undefined;
  const items: Array<[ReactNode, ReactNode]> = [
    [
      t('sad.f.delivery'),
      delivery ? (
        <span key="d">
          <Pill tone={DELIVERY_TONE[delivery]}>{t(`sad.bk.dl.${delivery}`)}</Pill>
          {delivery !== 'pending' && delivery !== 'unknown' && config.detail && ` ${t('sad.bk.says', { detail: config.detail })}`}
        </span>
      ) : (
        t('sad.bk.noFile')
      ),
    ],
    [t('sad.bk.f.copies'), config.copies ? t('sad.bk.copies', config.copies) : gap ?? '—'],
    ...(fewer ? ([[t('sad.bk.f.fewer'), t('sad.bk.fewerAt', { daily: fewer.daily ?? '—', weekly: fewer.weekly ?? '—', date: day(fewer.at!) })]] as Array<[ReactNode, ReactNode]>) : []),
    [t('sad.bk.f.disks'), config.disks.length ? disksOf(config) : gap ?? '—'],
    [t('sad.bk.f.verify'), verify ? <span key="v"><Pill tone={verify.ok ? 'pos' : 'neg'}>{t(verify.ok ? 'sad.bk.verified' : 'sad.bk.notVerified')}</Pill> {when(verify.at, t, lang)}</span> : gap ?? t('sad.bk.neverVerified')],
    [
      t('sad.bk.f.alerts'),
      config.alerts.length ? (
        <Box key="a" component="ul" sx={{ m: 0, p: 0, listStyle: 'none', overflowWrap: 'anywhere' }}>
          {config.alerts.map(a => (
            <li key={a}>{a.replace(/^ALERT /, '')}</li>
          ))}
        </Box>
      ) : (
        gap ?? t('sad.bk.noAlerts')
      ),
    ],
    [t('sad.bk.f.counted'), when(config.countedAt, t, lang)],
  ];
  return <Facts labelWidth={190} items={items} />;
};

type Form = { base: string; daily: string; weekly: string; stop: string[]; fresh: NewBucket[]; next: number };
const copiesOf = (config: ServerConfigState, file?: ServerConfigFile): CopiesKept | undefined => file?.copies ?? config.copies;
function formOf(config: ServerConfigState, file?: ServerConfigFile): Form {
  const now = copiesOf(config, file);
  return { base: file?.rev ?? '', daily: now ? String(now.daily) : '', weekly: now ? String(now.weekly) : '', stop: [], fresh: [], next: 1 };
}

type FormProps = { zone: string; program: string; config: ServerConfigState; file?: ServerConfigFile; onDone: () => void };
const BackupForm = ({ zone, program, config, file, onDone }: FormProps) => {
  const { t, lang } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [form, setForm] = useState<Form>(() => formOf(config, file));
  const [sent, setSent] = useState(false);
  const moved = form.base !== (file?.rev ?? '');
  // its own change was accepted: the form starts again from what git has now, with no alarm
  useEffect(() => {
    if (!sent || !moved) return;
    setForm(formOf(config, file));
    setSent(false);
  }, [sent, moved, config, file]);
  const said = note && (sent || !note.ok) ? note : undefined;

  const rows = bucketRows(config, file);
  const asked = askedBuckets(config, file);
  const now = copiesOf(config, file);
  const copies = { daily: Number(form.daily), weekly: Number(form.weekly) };
  const touched = !now || now.daily !== copies.daily || now.weekly !== copies.weekly;
  const bad = { daily: copiesProblem(form.daily, DAILY), weekly: copiesProblem(form.weekly, WEEKLY) };
  // the empty fields of a server that does not say its copies are no mistake
  const blank = !now && !form.daily && !form.weekly;
  const copiesOk = blank || (!bad.daily && !bad.weekly);
  const fewer = copiesOk && touched && !blank && isFewer(config.copies, copies);
  const raised = copiesOk && touched && !blank && !fewer;
  const problems = form.fresh.map((b, i) => ({ name: nameProblem(b.name, [...rows.filter(r => r.inFile || r.kind !== 'stopped').map(r => r.name), ...form.fresh.slice(0, i).map(x => x.name.trim())]), days: daysProblem(b.days) }));
  const back = (b: NewBucket) => rows.find(r => r.kind === 'stopped' && r.name === b.name.trim());
  // one that comes back has what was chosen when it was made
  const wantedOf = (b: NewBucket): BucketAsk => {
    const was = back(b);
    if (!was) return askOf(b);
    const days = lockDays(was.lock);
    return { name: was.name, ...(days ? { lock_days: days } : {}), ...(was.vault ? {} : { vault: false }) };
  };
  const buckets = [...asked.filter(b => !form.stop.includes(b.name)), ...form.fresh.map(wantedOf)];
  const notMade = (name: string) => rows.some(r => r.name === name && r.kind === 'asked');
  const changes = [
    ...(touched && !blank && copiesOk ? [t('sad.bk.c.copies', copies)] : []),
    ...form.fresh.filter((_, i) => !problems[i].name).map(b => t(back(b) ? 'sad.bk.c.back' : 'sad.bk.c.new', { name: b.name.trim() })),
    ...form.stop.map(name => t(notMade(name) ? 'sad.bk.c.drop' : 'sad.bk.c.stop', { name })),
  ];
  const ready = changes.length > 0 && copiesOk && !moved && buckets.length <= MAX_BUCKETS && problems.every(p => !p.name && !p.days);
  const set = (id: number, more: Partial<NewBucket>) => setForm(f => ({ ...f, fresh: f.fresh.map(b => (b.id === id ? { ...b, ...more } : b)) }));
  const says = (p?: Problem) => (p ? t(p.key, p.vars) : undefined);
  const send = async () => {
    const ok = await run(
      () =>
        post('/infra/servers/backup', {
          zone, program, base: form.base,
          // only what is asked for goes to the file: the rest is not managed from git
          ...(file?.copies || (touched && !blank) ? { copies: JSON.stringify(copies) } : {}),
          ...(file?.buckets || form.fresh.length || form.stop.length ? { buckets: JSON.stringify(buckets) } : {}),
        }),
      a => t('sad.form.sent', { n: a.pull?.number ?? '' }),
    );
    if (ok) setSent(true);
  };
  const toggle = (b: BucketRow): ReactNode => {
    if (!b.inFile) return b.kind === 'stopped' ? t('sad.bk.dataKept') : '—';
    const stopped = form.stop.includes(b.name);
    const verb = notMade(b.name) ? 'drop' : 'stop';
    return (
      <Button size="small" aria-label={t(stopped ? 'sad.bk.keepOf' : `sad.bk.${verb}Of`, { name: b.name })} onClick={() => setForm(f => ({ ...f, stop: stopped ? f.stop.filter(n => n !== b.name) : [...f.stop, b.name] }))}>
        {t(stopped ? 'sad.bk.keep' : `sad.bk.${verb}`)}
      </Button>
    );
  };
  const date = new Date(Date.now() + FEWER_DAYS * 86_400_000).toLocaleDateString(lang);

  return (
    <Box component="form" onSubmit={e => { e.preventDefault(); if (ready) send(); }} sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Buckets rows={rows} action={toggle} />
      <Box sx={{ display: 'grid', gap: 1.5 }}>
        {form.fresh.map((b, i) => {
          const p = problems[i];
          const was = !p.name && back(b);
          return (
            <Box key={b.id} role="group" aria-label={t('sad.bk.new', { n: i + 1 })} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1.3fr) minmax(0, 1fr) auto auto' }, alignItems: 'start' }}>
              <TextField size="small" label={t('sad.bk.name')} value={b.name} onChange={e => set(b.id, { name: e.target.value })} error={!!p.name && !!b.name} helperText={b.name ? says(p.name) ?? t(was ? 'sad.bk.back' : 'sad.bk.where', { name: b.name.trim() }) : undefined} FormHelperTextProps={{ sx: { overflowWrap: 'anywhere' } }} />
              {!was && <TextField size="small" label={t('sad.bk.lock')} value={b.days} onChange={e => set(b.id, { days: e.target.value, ...(e.target.value.trim() ? {} : { vault: true }) })} error={!!p.days} helperText={says(p.days) ?? t('sad.bk.lockWhy')} inputProps={{ inputMode: 'numeric' }} />}
              {!was && <FormControlLabel control={<Checkbox size="small" checked={b.vault} disabled={!b.days.trim()} onChange={e => set(b.id, { vault: e.target.checked })} />} label={t('sad.bk.vault')} />}
              <Button size="small" aria-label={t('sad.form.remove', { name: b.name.trim() || t('sad.bk.new', { n: i + 1 }) })} onClick={() => setForm(f => ({ ...f, fresh: f.fresh.filter(x => x.id !== b.id) }))} sx={{ mt: 0.5 }}>
                {t('srv.jump.remove')}
              </Button>
            </Box>
          );
        })}
        <Box>
          <Button size="small" variant="outlined" disabled={buckets.length >= MAX_BUCKETS} onClick={() => setForm(f => ({ ...f, fresh: [...f.fresh, { id: f.next, name: '', days: '', vault: true }], next: f.next + 1 }))}>
            {t('sad.bk.add')}
          </Button>
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gap: 1 }}>
        <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {t('sad.bk.f.copies')}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'start' }}>
          {(['daily', 'weekly'] as const).map(k => (
            <TextField key={k} size="small" label={t(`sad.bk.${k}`)} value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} error={!blank && !!bad[k]} helperText={blank ? undefined : says(bad[k])} inputProps={{ inputMode: 'numeric' }} sx={{ width: 200 }} />
          ))}
        </Box>
        {fewer && <Typography role="alert">{t('sad.bk.fewer', { date, days: FEWER_DAYS })}</Typography>}
        {raised && <Typography color="text.secondary">{t('sad.bk.more', { disks: disksOf(config) })}</Typography>}
      </Box>
      <Box aria-live="polite">
        <Typography sx={{ fontWeight: 500 }}>{t('sad.form.changes')}</Typography>
        {changes.length ? (
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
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
          <Button size="small" variant="outlined" onClick={() => setForm(formOf(config, file))}>
            {t('sad.form.again')}
          </Button>
        </Box>
      )}
      <ResultNote note={said} />
      <Box>
        <Button type="submit" variant="contained" disabled={!ready || busy}>
          {t('sad.form.send')}
        </Button>
      </Box>
    </Box>
  );
};

type Props = { zone: string; program: string; config?: ServerConfigState; file?: ServerConfigFile; pulls: ConsolePull[]; editable: boolean; onDone: () => void };

/**
 * The buckets and the copies kept of a backup server: what it says it has, and one form for one pull request. Its keys
 * are never here, and no button deletes data: a bucket that leaves the file keeps what is in it.
 */
export const BackupPanel = ({ zone, program, config, file, pulls, editable, onDone }: Props) => {
  const { t } = useI18n();
  if (!config) return <Typography color="text.secondary">{t('sad.bk.older')}</Typography>;
  const waiting = backupChangePull(pulls, zone, program);
  const knows = known(config);
  const form = editable && !waiting && file?.readable !== false && knows;
  const rows = bucketRows(config, file);
  return (
    <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <State config={config} file={file} />
      {file?.readable === false && <Typography color="error">{t('sad.bk.unreadable')}</Typography>}
      {waiting && (
        <Box>
          <Typography sx={{ fontWeight: 500 }}>{t('sad.form.waiting')}</Typography>
          <Typography color="text.secondary">
            {t('sad.form.waitingWhy')} <Link to={waiting.url}>{t('sad.seePull', { n: waiting.number })}</Link>
          </Typography>
        </Box>
      )}
      {form ? <BackupForm zone={zone} program={program} config={config} file={file} onDone={onDone} /> : (
        <>
          {config.running === false && !config.missing?.backup && <Typography>{t('sad.bk.notKnown', { why: t('sad.bk.storeDown') })}</Typography>}
          {(knows || rows.length > 0) && <Buckets rows={rows} />}
          {editable && !knows && <Typography color="text.secondary">{t('sad.bk.cannot')}</Typography>}
        </>
      )}
    </Box>
  );
};
