/**
 * Copies on demand of an application (tab Data continuity of a business application): a Longhorn snapshot or a Velero
 * backup asked for from the console, and a backup brought back as a copy next to the application. Nothing is done
 * from here: every action opens a pull request with a request file, and the platform acts once it is accepted
 * (backend protection.ts, chart protection-oneke).
 */
import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../../i18n';
import {
  type App,
  type Backup,
  type Copy,
  COPY_TONE,
  type CopyKind,
  defaultKeep,
  type OnDemandActions,
  type Protection,
  recoverable,
  type Recovery,
  type RequestAnswer,
  type Requests,
  size,
  when,
} from '../../protection';
import { useRq } from '../../theme/consoleTheme';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
import { PendingChanges } from '../PendingChanges';
import { Id, Pill } from '../ui';
import { Seg } from '../ui-portal';

type T = ReturnType<typeof useI18n>['t'];
const KINDS: CopyKind[] = ['snapshot', 'backup'];
const REASON_MAX = 120;

const Tinted = ({ tone, children, role }: { tone: 'pos' | 'warn' | 'neg'; children: ReactNode; role?: string }) => {
  const rq = useRq();
  return (
    <Box role={role} sx={{ bgcolor: rq[tone].bg, color: rq[tone].fg, borderRadius: '8px', px: 1.5, py: 1.25, display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
      {children}
    </Box>
  );
};

/** the mark of a kind of copy, the same as on the lines of recovery points: a dot for a snapshot, a square for a backup */
const Mark = ({ kind }: { kind: CopyKind }) => {
  const rq = useRq();
  return <Box aria-hidden sx={{ display: 'inline-block', flex: 'none', width: 12, height: 12, borderRadius: kind === 'backup' ? '3px' : '50%', bgcolor: kind === 'backup' ? rq.positive : rq.data }} />;
};

const Summary = ({ title, rows, children }: { title: string; rows: Array<[string, ReactNode]>; children?: ReactNode }) => {
  const rq = useRq();
  return (
    <Box sx={{ bgcolor: rq.raised, borderRadius: '8px', px: 2, py: 1.75, display: 'grid', gap: 1.25, alignContent: 'start', minWidth: 0 }}>
      <Typography component="h3" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '6px 12px', m: 0 }}>
        {rows.map(([k, v]) => [
          <Typography key={`${k}-k`} component="dt" color="text.secondary">
            {k}
          </Typography>,
          <Box key={`${k}-v`} component="dd" sx={{ m: 0, textAlign: 'right', overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
            {v}
          </Box>,
        ])}
      </Box>
      {children}
    </Box>
  );
};

const Caption = ({ children }: { children: ReactNode }) => (
  <Typography variant="caption" color="text.secondary" component="div">
    {children}
  </Typography>
);

const days = (n: number, t: T) => t(n === 1 ? 'dp.od.day' : 'dp.od.days', { n });
const date = (iso: string | undefined, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang) : '—');
/** what a backup is, for whoever picks one: when it was taken and why (on demand) or by which schedule */
function backupLabel(b: Backup, copies: Copy[], t: T, lang: string): string {
  const at = when(b.completed ?? b.started, t, lang);
  const copy = b.request ? copies.find(c => c.id === b.request) : undefined;
  if (copy) return `${at} · ${t('dp.od.onDemand')}: ${copy.reason}`;
  if (b.request) return `${at} · ${t('dp.od.onDemand')}`;
  return `${at} · ${b.schedule ?? t('dp.byHand')}`;
}

// ========================================================================================================== Dialogs

const twoColumns = { display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' }, alignItems: 'start', pt: '8px !important' };

/** Reason of a request: required, one line; it becomes the title of the pull request. */
const Reason = ({ id, value, onChange, missing, placeholder }: { id: string; value: string; onChange: (v: string) => void; missing: boolean; placeholder: string }) => {
  const { t } = useI18n();
  return (
    <TextField
      id={id}
      size="small"
      fullWidth
      required
      label={t('dp.od.reason')}
      placeholder={placeholder}
      value={value}
      error={missing}
      helperText={missing ? t('dp.od.reason.missing') : t('dp.od.reason.help')}
      inputProps={{ maxLength: REASON_MAX }}
      onChange={e => onChange(e.target.value)}
    />
  );
};

const AskCopyDialog = ({ app, data, requests, first, actions, onClose, onDone }: { app: App; data: Protection; requests: Requests; first: CopyKind; actions: OnDemandActions; onClose: () => void; onDone: (a: RequestAnswer) => void }) => {
  const { t } = useI18n();
  const [kind, setKind] = useState<CopyKind>(first);
  const [keep, setKeep] = useState(() => defaultKeep(first, requests.keep[first] ?? []));
  const [dump, setDump] = useState(true);
  const [store, setStore] = useState<'main' | 'second'>('main');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // a backup chooses its store only when the cluster has a second one
  const second = data.store?.second?.kind ? data.store.second : undefined;
  const toSecond = kind === 'backup' && Boolean(second) && store === 'second';
  const storeInCluster = toSecond ? second?.inCluster : data.store?.inCluster;
  const kept = (app.copies ?? []).length;
  const full = kept >= requests.limit;
  const choices = requests.keep[kind] ?? [];
  const pick = (k: CopyKind) => {
    setKind(k);
    setKeep(defaultKeep(k, requests.keep[k] ?? []));
  };
  const open = async () => {
    setTried(true);
    if (!reason.trim() || full) return;
    setBusy(true);
    setError(undefined);
    try {
      onDone(await actions.askCopy(app.app, { kind, reason: reason.trim(), keepDays: keep, databaseDump: kind === 'backup' && dump, ...(toSecond ? { store: 'second' as const } : {}) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="md" aria-labelledby="dp-od-copy-title">
      <DialogTitle id="dp-od-copy-title">
        {t('dp.od.ask.title', { app: app.app })}
        <Caption>{t('dp.od.ask.sub')}</Caption>
      </DialogTitle>
      <DialogContent sx={twoColumns}>
        <Box sx={{ display: 'grid', gap: 2.25, minWidth: 0 }}>
          <Box sx={{ display: 'grid', gap: 0.75, justifyItems: 'start' }}>
            <Seg label={t('dp.od.ask.kind')} items={KINDS.map(k => [k, t(`dp.od.kind.${k}`)] as [CopyKind, string])} value={kind} onChange={pick} />
            <Caption>{t(`dp.od.ask.kind.${kind}`)}</Caption>
          </Box>
          {kind === 'backup' && (
            <Box>
              <FormControlLabel control={<Checkbox id="dp-od-dump" checked={dump} onChange={e => setDump(e.target.checked)} />} label={t('dp.od.dump')} />
              <Caption>{t('dp.od.dump.help')}</Caption>
            </Box>
          )}
          {kind === 'backup' && second && (
            <Box sx={{ display: 'grid', gap: 0.75, justifyItems: 'start' }}>
              <Seg label={t('dp.od.store')} items={(['main', 'second'] as const).map(k => [k, t(`dp.od.store.${k}`)] as ['main' | 'second', string])} value={store} onChange={setStore} />
            </Box>
          )}
          <Reason id="dp-od-copy-reason" value={reason} onChange={setReason} missing={tried && !reason.trim()} placeholder={t('dp.od.reason.copy')} />
          <Box sx={{ display: 'grid', gap: 0.75, justifyItems: 'start' }}>
            <Seg label={t('dp.od.keep')} items={choices.map(n => [String(n), days(n, t)] as [string, string])} value={String(keep)} onChange={v => setKeep(Number(v))} />
            <Caption>{t('dp.od.keep.help')}</Caption>
          </Box>
        </Box>
        <Summary
          title={t('dp.od.will')}
          rows={[
            [t('dp.od.will.pull'), t(`dp.od.will.pull.${kind}`, { app: app.app })],
            [t('dp.od.will.taken'), t('dp.od.will.accepted')],
            [t('dp.od.will.holds'), t(`dp.od.will.holds.${kind}`)],
            ...(kind === 'backup' ? [[t('dp.od.will.dump'), t(dump ? 'dp.od.yes' : 'dp.od.no')] as [string, ReactNode]] : []),
            ...(kind === 'backup' && second ? [[t('dp.od.will.store'), t(`dp.od.store.${store}`)] as [string, ReactNode]] : []),
            [t('dp.od.will.takes'), t(`dp.od.takes.${kind}`)],
            [t('dp.od.will.deleted'), t('dp.od.will.after', { days: days(keep, t) })],
            [t('dp.od.will.count'), t('dp.od.of', { n: Math.min(kept + 1, Math.max(requests.limit, kept)), limit: requests.limit })],
          ]}
        >
          <Caption>{t('dp.od.will.running')}</Caption>
          {kind === 'backup' && storeInCluster && <Caption>{t('dp.od.will.inCluster')}</Caption>}
          <Caption>
            {t('dp.od.will.file')} <Id>{`${requests.path}/…`}</Id> · {data.repo}
          </Caption>
        </Summary>
        {full && (
          <Box sx={{ gridColumn: '1 / -1' }}>
            <Tinted tone="warn" role="alert">
              {t('dp.od.full', { limit: requests.limit })}
            </Tinted>
          </Box>
        )}
        {error && (
          <Typography color="error" role="alert" sx={{ gridColumn: '1 / -1' }}>
            {t('dp.od.failed', { why: error })}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('dp.od.cancel')}
        </Button>
        <Button variant="contained" disableElevation disabled={busy || full} onClick={open}>
          {t(busy ? 'dp.plans.opening' : 'dp.plans.open')}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** What a recovery starts from: a backup of the application, or (in place only) a snapshot taken on demand. */
type RecoverFrom = { backup?: string; snapshot?: Copy };

const RecoverDialog = ({ app, requests, first, actions, onClose, onDone }: { app: App; requests: Requests; first: RecoverFrom; actions: OnDemandActions; onClose: () => void; onDone: (a: RequestAnswer) => void }) => {
  const { t, lang } = useI18n();
  const rq = useRq();
  const backups = recoverable(app);
  const snapshot = first.snapshot;
  const [backup, setBackup] = useState(first.backup && backups.some(b => b.name === first.backup) ? first.backup : backups[0]?.name ?? '');
  // a snapshot lives inside its volume: it can only be brought back in place
  const [place, setPlace] = useState<'copy' | 'here'>(snapshot ? 'here' : 'copy');
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const chosen = backups.find(b => b.name === backup);
  const here = place === 'here';
  const confirmed = !here || confirm.trim() === app.app;
  const moment = snapshot ? snapshot.taken ?? snapshot.asked : chosen?.completed ?? chosen?.started;
  const open = async () => {
    setTried(true);
    if (!reason.trim() || !(snapshot || chosen) || !confirmed) return;
    setBusy(true);
    setError(undefined);
    try {
      const from = snapshot ? { snapshot: snapshot.id } : { backup: chosen?.name };
      onDone(await actions.askRecovery(app.app, { place, ...from, reason: reason.trim(), confirm: here ? confirm.trim() : undefined }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const rows: Array<[string, ReactNode]> = here
    ? [
        [t('dp.od.will.pull'), t('dp.od.will.pull.here', { app: app.app })],
        [t('dp.od.will.starts'), t('dp.od.will.accepted')],
        [t('dp.od.will.service'), t('dp.od.will.service.text')],
        [t('dp.od.will.back'), when(moment, t, lang)],
        [t('dp.od.will.lost'), t('dp.od.will.lost.text')],
        [t('dp.od.will.before'), t('dp.od.will.before.text', { days: days(requests.recoveredDays, t) })],
      ]
    : [
        [t('dp.od.will.pull'), t('dp.od.will.pull.recover', { app: app.app })],
        [t('dp.od.will.starts'), t('dp.od.will.accepted')],
        [t('dp.od.will.created'), t('dp.od.will.created.text')],
        [t('dp.od.will.inUse'), t('dp.od.will.untouched')],
        [t('dp.od.will.address'), t('dp.od.will.address.none')],
        [t('dp.od.will.deleted'), t('dp.od.will.after', { days: days(requests.recoveredDays, t) })],
      ];
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="md" aria-labelledby="dp-od-recover-title">
      <DialogTitle id="dp-od-recover-title">
        {t('dp.od.recover.title', { app: app.app })}
        <Caption>{t('dp.od.ask.sub')}</Caption>
      </DialogTitle>
      <DialogContent sx={twoColumns}>
        <Box sx={{ display: 'grid', gap: 2.25, minWidth: 0 }}>
          {snapshot ? (
            <Box sx={{ display: 'grid', gap: 0.5 }}>
              <Box sx={{ fontWeight: 500 }}>{t('dp.od.recover.fromSnapshot')}</Box>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <Mark kind="snapshot" />
                {when(moment, t, lang)} · {snapshot.reason}
              </Box>
              <Caption>{t('dp.od.recover.snapshotOnly')}</Caption>
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 0.5 }}>
              <Typography component="label" htmlFor="dp-od-recover-backup" sx={{ fontWeight: 500 }}>
                {t('dp.od.recover.from')}
              </Typography>
              <Box
                component="select"
                id="dp-od-recover-backup"
                value={backup}
                disabled={busy}
                onChange={(e: { target: { value: string } }) => setBackup(e.target.value)}
                sx={{ font: 'inherit', px: 1, py: 0.75, borderRadius: '6px', border: `1px solid ${rq.control}`, bgcolor: rq.sheet, color: 'inherit', minWidth: 0, maxWidth: '100%' }}
              >
                {backups.map(b => (
                  <option key={b.name} value={b.name}>
                    {backupLabel(b, app.copies ?? [], t, lang)}
                  </option>
                ))}
              </Box>
              {chosen && (
                <Caption>
                  <Id>{chosen.name}</Id> · {size(chosen.bytes, lang)}
                </Caption>
              )}
            </Box>
          )}
          {!snapshot && (
            <Box sx={{ display: 'grid', gap: 0.75, justifyItems: 'start' }}>
              <Seg label={t('dp.od.recover.where')} items={[['copy', t('dp.od.place.copy')], ['here', t('dp.od.place.here')]] as Array<['copy' | 'here', string]>} value={place} onChange={setPlace} />
              <Caption>{t(here ? 'dp.od.place.here.text' : 'dp.od.recover.what')}</Caption>
            </Box>
          )}
          <Reason id="dp-od-recover-reason" value={reason} onChange={setReason} missing={tried && !reason.trim()} placeholder={t('dp.od.reason.recover')} />
          {here && (
            <>
              <Tinted tone="warn" role="note">
                {t('dp.od.here.warn')}
              </Tinted>
              <TextField
                id="dp-od-recover-confirm"
                size="small"
                fullWidth
                required
                label={t('dp.od.confirm')}
                value={confirm}
                error={tried && !confirmed}
                helperText={t('dp.od.confirm.help', { app: app.app })}
                onChange={e => setConfirm(e.target.value)}
              />
            </>
          )}
        </Box>
        <Summary title={t('dp.od.will')} rows={rows}>
          <Caption>{t(here ? 'dp.od.here.undo' : 'dp.od.recover.what')}</Caption>
        </Summary>
        {error && (
          <Typography color="error" role="alert" sx={{ gridColumn: '1 / -1' }}>
            {t('dp.od.failed', { why: error })}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('dp.od.cancel')}
        </Button>
        <Button variant="contained" disableElevation color={here ? 'error' : 'primary'} disabled={busy || !(snapshot || chosen)} onClick={open}>
          {t(busy ? 'dp.plans.opening' : 'dp.plans.open')}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// ============================================================================================================ Cards

/** Delete on a copy: asks first, then opens the pull request that removes its request. */
const DeleteCopy = ({ copy, disabled, onDelete }: { copy: Pick<Copy, 'reason'>; disabled: boolean; onDelete: () => Promise<void> }) => {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onDelete();
      setAsking(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!asking) {
    return (
      <Button size="small" color="inherit" disabled={disabled} onClick={() => setAsking(true)} aria-label={t('dp.od.delete.of', { reason: copy.reason })} sx={{ minWidth: 0, px: 1 }}>
        {t('dp.od.delete')}
      </Button>
    );
  }
  return (
    <Box role="alertdialog" aria-label={t('dp.od.delete')} sx={{ display: 'grid', gap: 0.5, justifyItems: 'start', maxWidth: 260 }}>
      <Typography variant="caption">{t('dp.od.delete.ask')}</Typography>
      <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
        <Button size="small" variant="contained" color="error" disableElevation disabled={busy} onClick={go}>
          {t(busy ? 'dp.plans.opening' : 'dp.od.delete.yes')}
        </Button>
        <Button size="small" disabled={busy} onClick={() => setAsking(false)}>
          {t('dp.od.delete.no')}
        </Button>
      </Box>
      {error && (
        <Typography variant="caption" color="error" role="alert">
          {t('dp.od.failed', { why: error })}
        </Typography>
      )}
    </Box>
  );
};

function stateText(c: Pick<Copy, 'state'> & { kind: CopyKind | 'recover' }, t: T): string {
  if (c.state === 'running') return t(`dp.od.state.running.${c.kind}`);
  // a recovered copy that is ready is an application running next to the one in use
  return c.state === 'ready' && c.kind === 'recover' ? t('dp.od.state.ready.recover') : t(`dp.od.state.${c.state}`);
}
const StateCell = ({ item }: { item: { state: Copy['state']; message?: string; kind: CopyKind | 'recover' } }) => {
  const { t } = useI18n();
  return (
    <Box sx={{ display: 'grid', gap: 0.25, justifyItems: 'start' }}>
      <Pill tone={COPY_TONE[item.state]}>{stateText(item, t)}</Pill>
      {item.message && (item.state === 'failed' || item.state === 'waiting') && <Caption>{item.message}</Caption>}
    </Box>
  );
};
const By = ({ by }: { by?: string }) => <>{by ?? '—'}</>;
/** where a recovery in place stands: its step while the chart runs it */
function hereState(r: Pick<Recovery, 'state' | 'step'>, t: T): string {
  if (r.state === 'running') return r.step ? `${t('dp.od.state.running.recover')}: ${t(`dp.od.step.${r.step}`)}` : t('dp.od.state.running.recover');
  return r.state === 'ready' ? t('dp.od.state.ready.here') : t(`dp.od.state.${r.state}`);
}

/**
 * The cards of the copies on demand of an application. `top` goes right after its protection (what each kind of copy
 * is for, the buttons, the pull requests asked for); `lists` after its recovery points (the copies kept and the
 * recoveries). Nothing is drawn by a cluster whose protection-oneke does not take requests (no `data.requests`).
 */
export function useCopiesOnDemand(app: App, data: Protection, actions: OnDemandActions | undefined): { top: ReactNode; lists: ReactNode } {
  const { t, lang } = useI18n();
  const rq = useRq();
  const [asking, setAsking] = useState<CopyKind>();
  const [recovering, setRecovering] = useState<RecoverFrom>();
  const [refresh, setRefresh] = useState(0);
  const [done, setDone] = useState<{ answer: RequestAnswer; what: 'copy' | 'recovery' | 'delete' }>();
  const requests = data.requests;
  if (!actions || !requests) return { top: null, lists: null };

  const copies = app.copies ?? [];
  const recoveries = app.recoveries ?? [];
  const sources = recoverable(app);
  const finished = (what: 'copy' | 'recovery' | 'delete') => (answer: RequestAnswer) => {
    setAsking(undefined);
    setRecovering(undefined);
    setDone({ answer, what });
    setRefresh(n => n + 1);
    actions.reload();
  };
  const onlyGroups = !data.may && <Caption>{t('dp.od.may', { groups: data.groups.join(', ') })}</Caption>;
  const boxes: Array<{ kind: CopyKind; rows: Array<[string, string]> }> = KINDS.map(kind => ({
    kind,
    rows: [
      [t('dp.od.box.takes'), t(`dp.od.takes.${kind}`)],
      [t('dp.od.box.kept'), t(`dp.od.box.kept.${kind}`)],
      [t('dp.od.box.back'), t(`dp.od.box.back.${kind}`)],
      [t('dp.od.box.not'), kind === 'snapshot' ? t('dp.od.box.not.snapshot') : t(data.store?.inCluster ? 'dp.od.box.not.backup.inCluster' : 'dp.od.box.not.backup')],
    ],
  }));

  const top = (
    <>
      <Card title={t('dp.od.now')} sub={t('dp.od.now.sub')}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}>
          {boxes.map(b => (
            <Box key={b.kind} sx={{ border: `1px solid ${rq.border}`, borderRadius: '8px', p: 2, display: 'grid', gap: 1.25, alignContent: 'start', minWidth: 0 }}>
              <Typography component="h3" sx={{ fontWeight: 600, fontSize: 16, display: 'flex', gap: 1, alignItems: 'center' }}>
                <Mark kind={b.kind} />
                {t(`dp.od.kind.${b.kind}`)}
              </Typography>
              <Box sx={{ fontWeight: 500 }}>{t(`dp.od.box.for.${b.kind}`)}</Box>
              <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '120px minmax(0, 1fr)' }, gap: { xs: 0.25, sm: '4px 8px' }, m: 0 }}>
                {b.rows.map(([k, v]) => [
                  <Typography key={`${k}-k`} component="dt" color="text.secondary">
                    {k}
                  </Typography>,
                  <Box key={`${k}-v`} component="dd" sx={{ m: 0, mb: { xs: 0.75, sm: 0 } }}>
                    {v}
                  </Box>,
                ])}
              </Box>
              <Box>
                <Button variant={b.kind === 'snapshot' ? 'contained' : 'outlined'} disableElevation size="small" disabled={!data.may} onClick={() => setAsking(b.kind)}>
                  {t(`dp.od.ask.${b.kind}`)}
                </Button>
              </Box>
            </Box>
          ))}
        </Box>
        {onlyGroups}
        <Box sx={{ display: 'grid', gap: 0.5 }}>
          <Box sx={{ fontWeight: 600 }}>{t('dp.od.how')}</Box>
          <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5 }}>
            {[1, 2, 3].map(n => (
              <li key={n}>{t(`dp.od.how.${n}`)}</li>
            ))}
          </Box>
        </Box>
      </Card>
      {done && (
        <Tinted tone="pos">
          <Box role="status" sx={{ flex: '1 1 320px' }}>
            {t(`dp.od.done.${done.what}`, { n: done.answer.pull.number })} {t('dp.od.done.next')}
          </Box>
          <Link to={done.answer.pull.url}>{t('dp.plans.see')}</Link>
        </Tinted>
      )}
      <PendingChanges plugin="protection" path="/copies/pulls" match={`console/datacopy-${app.app}--`} refresh={refresh} always applies={t('dp.od.applies')} />
      {asking && <AskCopyDialog app={app} data={data} requests={requests} first={asking} actions={actions} onClose={() => setAsking(undefined)} onDone={finished('copy')} />}
      {recovering && <RecoverDialog app={app} requests={requests} first={recovering} actions={actions} onClose={() => setRecovering(undefined)} onDone={finished('recovery')} />}
    </>
  );

  const lists = (
    <>
      <Card title={t('dp.od.copies')} sub={t('dp.od.copies.sub', { n: copies.length, limit: requests.limit })}>
        {copies.length ? (
          <Table
            head={[t('dp.od.col.copy'), t('dp.od.reason'), t('dp.od.col.by'), t('dp.od.col.until'), t('dp.col.size'), t('dp.col.state'), t('dp.od.col.actions')]}
            rows={copies.map(c => [
              <Box key="k" sx={{ display: 'grid', gap: 0.25 }}>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', fontWeight: 600 }}>
                  <Mark kind={c.kind} />
                  {t(`dp.od.kind.${c.kind}`)}
                </Box>
                <Caption>{c.taken ? when(c.taken, t, lang) : t('dp.od.asked', { when: when(c.asked, t, lang) })}</Caption>
              </Box>,
              <Box key="r" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {c.reason}
              </Box>,
              <By key="b" by={c.by} />,
              date(c.expires, lang),
              c.state === 'ready' ? size(c.bytes, lang) : '…',
              <StateCell key="s" item={c} />,
              <Box key="a" sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', alignItems: 'center' }}>
                {c.kind === 'backup' && c.state === 'ready' && c.backup && (
                  <Button size="small" variant="outlined" disabled={!data.may} onClick={() => setRecovering({ backup: c.backup })} aria-label={t('dp.od.recover.of', { reason: c.reason })}>
                    {t('dp.od.recover')}
                  </Button>
                )}
                {c.kind === 'snapshot' && c.state === 'ready' && (
                  <Button size="small" variant="outlined" disabled={!data.may} onClick={() => setRecovering({ snapshot: c })} aria-label={t('dp.od.recover.ofSnapshot', { reason: c.reason })}>
                    {t('dp.od.recover')}
                  </Button>
                )}
                <DeleteCopy copy={c} disabled={!data.may} onDelete={async () => finished('delete')(await actions.deleteCopy(app.app, c.id))} />
              </Box>,
            ])}
          />
        ) : (
          <Typography color="text.secondary">{t('dp.od.copies.none')}</Typography>
        )}
        <Caption>{t('dp.od.copies.snapshots')}</Caption>
      </Card>
      <Card title={t('dp.od.recoveries')} sub={t('dp.od.recoveries.sub')}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button variant="outlined" size="small" disabled={!data.may || !sources.length} onClick={() => setRecovering({})}>
            {t('dp.od.recover.button')}
          </Button>
          {!sources.length && <Caption>{t('dp.od.recover.noBackup')}</Caption>}
        </Box>
        {recoveries.length ? (
          <Table
            head={[t('dp.od.col.from'), t('dp.od.col.where'), t('dp.od.reason'), t('dp.od.col.by'), t('dp.col.state'), t('dp.od.col.actions')]}
            rows={recoveries.map((r: Recovery) => [
              <Box key="f" sx={{ display: 'grid', gap: 0.25 }}>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', fontWeight: 600 }}>
                  <Mark kind={r.snapshot ? 'snapshot' : 'backup'} />
                  {t(r.snapshot ? 'dp.od.kind.snapshot' : 'dp.od.kind.backup')}
                </Box>
                <Caption>{r.from ? when(r.from, t, lang) : r.backup}</Caption>
              </Box>,
              r.place === 'here' ? (
                <Box key="w" sx={{ display: 'grid', gap: 0.25 }}>
                  <Box sx={{ fontWeight: 500 }}>{t('dp.od.where.here')}</Box>
                  <Caption>{r.expires ? t('dp.od.where.here.text', { date: date(r.expires, lang) }) : t('dp.od.where.here.itself')}</Caption>
                </Box>
              ) : (
                <Box key="w" sx={{ display: 'grid', gap: 0.25 }}>
                  <Id>{r.target}</Id>
                  <Caption>{t('dp.od.where.copy', { date: date(r.expires, lang) })}</Caption>
                </Box>
              ),
              <Box key="r" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {r.reason}
              </Box>,
              <By key="b" by={r.by} />,
              r.place === 'here' ? (
                <Box key="s" sx={{ display: 'grid', gap: 0.25, justifyItems: 'start' }}>
                  <Pill tone={COPY_TONE[r.state]}>{hereState(r, t)}</Pill>
                  {r.message && r.state === 'failed' && <Caption>{r.message}</Caption>}
                </Box>
              ) : (
                <StateCell key="s" item={{ ...r, kind: 'recover' }} />
              ),
              // a recovery that has ended (or was refused) can be removed: a copy next to the application is deleted with it
              r.state === 'ready' || r.state === 'failed' ? <DeleteCopy key="a" copy={r} disabled={!data.may} onDelete={async () => finished('delete')(await actions.deleteCopy(app.app, r.id))} /> : '',
            ])}
          />
        ) : (
          <Typography color="text.secondary">{t('dp.od.recoveries.none')}</Typography>
        )}
      </Card>
    </>
  );
  return { top, lists };
}
