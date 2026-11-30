import { Link, Progress } from '@backstage/core-components';
import { type Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { useEntity } from '@backstage/plugin-catalog-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AppSecret,
  type AppSecrets,
  type DeclareAsk,
  declareFault,
  type Declaring,
  figures,
  type Filter,
  filterSecrets,
  groupUses,
  keyName,
  ORIGIN_TONE,
  type Origin,
  person,
  type Pull,
  type RemoveDone,
  type SetDone,
  type Shown,
  STATE_TONE,
  useAppSecrets,
} from '../../appSecrets';
import { useI18n } from '../../i18n';
import { MONO, useRq } from '../../theme/consoleTheme';
import { classify } from '../classify';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
import { PendingChanges } from '../PendingChanges';
import { EmptyState, Id, Kpis, Pill } from '../ui';
import { Seg } from '../ui-portal';

const NAMESPACE = 'backstage.io/kubernetes-namespace';
type T = ReturnType<typeof useI18n>['t'];

/** The tab is for business applications that run in a namespace of this cluster. */
export const hasAppSecrets = (entity: Entity) => Boolean(entity.metadata.annotations?.[NAMESPACE]) && classify(entity) === 'business';

const Note = ({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: ReactNode }) => {
  const rq = useRq();
  return <Box sx={{ bgcolor: rq[tone].bg, color: tone === 'info' ? rq.ink : rq[tone].fg, borderRadius: '8px', px: 1.5, py: 1.25, display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>{children}</Box>;
};

function ago(days: number | undefined, t: T): string {
  if (days === undefined) return '';
  return days === 0 ? t('sx.today') : t('sx.ago', { n: days });
}
const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : '—');
const moment = (iso: string, lang: string) => new Date(iso).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' });
const originShort = (o: Origin, t: T, has: (k: string) => boolean) => t(has(`sx.origin.short.${o}`) ? `sx.origin.short.${o}` : `sx.origin.${o}`);

/** What a secret is for: what its declaration says, the role the application charts give it, else its type. */
function roleText(s: AppSecret, t: T, has: (k: string) => boolean): string {
  if (s.declared?.description) return s.declared.description;
  if (s.role !== undefined && has(`sx.role.${s.role}`)) return t(`sx.role.${s.role}`);
  return s.type;
}

function why(s: AppSecret, d: AppSecrets, t: T): string | undefined {
  if (s.state === 'waiting') return t('sx.why.waiting', { keys: s.keys.filter(k => k.set === false).map(k => k.name).join(', ') });
  if (s.state === 'unsynced') return t('sx.why.unsynced', { message: s.message ?? '' });
  if (s.state === 'old') return t('sx.why.old', { n: s.days ?? 0, max: d.oldDays });
  if (s.state === 'unused') return t('sx.why.unused');
  return undefined;
}

// =========================================================================================================== the list

const SecretList = ({ secrets, selected, onSelect }: { secrets: AppSecret[]; selected?: string; onSelect: (name: string) => void }) => {
  const { t, has } = useI18n();
  const rq = useRq();
  const cell = { px: 1.5, py: 1.25, textAlign: 'left' as const, verticalAlign: 'top' as const };
  const head = [t('sx.col.secret'), t('sx.col.values'), t('sx.col.from'), t('sx.col.usedBy'), t('sx.col.changed'), t('sx.col.state')];
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', minWidth: 900, fontVariantNumeric: 'tabular-nums' }}>
        <thead>
          <tr>
            {head.map(h => (
              <Box component="th" key={h} sx={{ ...cell, py: 1, fontWeight: 500, fontSize: 12, lineHeight: '16px', color: 'text.secondary', whiteSpace: 'nowrap', borderBottom: `1px solid ${rq.border}` }}>
                {h}
              </Box>
            ))}
          </tr>
        </thead>
        <tbody>
          {secrets.map((s, i) => {
            const on = s.name === selected;
            return (
              <Box
                component="tr"
                key={s.name}
                onClick={() => onSelect(s.name)}
                sx={{ cursor: 'pointer', '& td': { ...cell, borderTop: i ? `1px solid ${rq.rule}` : 0, bgcolor: on ? rq.active : 'transparent' }, '&:hover td': { bgcolor: on ? rq.active : rq.raised }, '& td:first-of-type': { boxShadow: on ? `inset 3px 0 0 ${rq.data}` : 'none' } }}
              >
                <td>
                  <Box
                    component="button"
                    type="button"
                    aria-pressed={on}
                    onClick={e => {
                      e.stopPropagation();
                      onSelect(s.name);
                    }}
                    sx={{ all: 'unset', cursor: 'pointer', fontFamily: MONO, fontSize: 13, fontWeight: 500, color: rq.data, textDecoration: 'underline', whiteSpace: 'nowrap', '&:focus-visible': { outline: `2px solid ${rq.data}`, outlineOffset: 2 } }}
                  >
                    {s.name}
                  </Box>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {roleText(s, t, has)}
                  </Typography>
                </td>
                <td>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                    {s.keys.map(k => (
                      <Box
                        component="span"
                        key={k.name}
                        title={k.set === false ? t('sx.novalue') : undefined}
                        sx={{ fontFamily: MONO, fontSize: 12, lineHeight: '18px', px: 0.75, borderRadius: '4px', bgcolor: rq.raised, border: `1px ${k.set === false ? 'dashed' : 'solid'} ${rq.border}`, overflowWrap: 'anywhere' }}
                      >
                        {k.name}
                      </Box>
                    ))}
                  </Box>
                </td>
                <td>
                  <Pill tone={ORIGIN_TONE[s.origin]} plain>
                    {t(`sx.origin.${s.origin}`)}
                  </Pill>
                  {s.source && (
                    <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                      {s.source}
                    </Typography>
                  )}
                </td>
                <td>
                  {s.usedBy.length ? (
                    s.usedBy.map(u => u.workload).join(', ')
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      {t('sx.nobody')}
                    </Typography>
                  )}
                </td>
                <td>
                  <Box sx={{ whiteSpace: 'nowrap' }}>{day(s.changed)}</Box>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {s.changed === undefined && s.declared ? t('sx.novalue') : ago(s.days, t)}
                  </Typography>
                </td>
                <td>
                  <Pill tone={STATE_TONE[s.state]}>{t(`sx.state.${s.state}`)}</Pill>
                </td>
              </Box>
            );
          })}
        </tbody>
      </Box>
    </Box>
  );
};

// ========================================================================================================= one secret

type Step = { top: string; title: ReactNode; sub?: ReactNode; main?: boolean };

/** Boxes joined by arrows: the way of a secret, the steps of declaring one. */
const Flow = ({ steps }: { steps: Step[] }) => {
  const rq = useRq();
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 1 }}>
      {steps.map(({ top, title, sub, main = false }, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <Box component="span" aria-hidden sx={{ alignSelf: 'center', color: rq.control, fontSize: 18 }}>
              →
            </Box>
          )}
          <Box sx={{ flex: '1 1 150px', minWidth: 0, border: `1px solid ${main ? rq.primary : rq.control}`, bgcolor: main ? rq.primary : rq.sheet, color: main ? rq.onPrimary : rq.ink, borderRadius: '8px', px: 1.5, py: 1, display: 'grid', gap: 0.25, alignContent: 'start' }}>
            <Box component="span" sx={{ fontSize: 12, lineHeight: '16px', opacity: main ? 0.8 : 1, color: main ? 'inherit' : 'text.secondary' }}>
              {top}
            </Box>
            <Box component="b" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {title}
            </Box>
            {sub && (
              <Box component="span" sx={{ fontSize: 12, lineHeight: '16px', opacity: main ? 0.8 : 1, color: main ? 'inherit' : 'text.secondary', overflowWrap: 'anywhere' }}>
                {sub}
              </Box>
            )}
          </Box>
        </Fragment>
      ))}
    </Box>
  );
};

/**
 * The way of a secret as a flow: where it comes from → what writes it → the Secret → who reads it. A secret the
 * application declares: its file → the value set from this tab → the Secret → who reads it.
 */
const Path = ({ secret: s, declaring }: { secret: AppSecret; declaring?: Declaring }) => {
  const { t } = useI18n();
  const once = !s.refresh || /^0[a-z]*$/.test(s.refresh);
  const set = s.keys.filter(k => k.set !== false).length;
  const own = s.origin === 'declared';
  const from: Step[] = own
    ? [
        { top: t('sx.path.declared'), title: t('sx.path.file'), sub: declaring ? `${declaring.repo} · ${declaring.file}` : undefined },
        { top: t('sx.path.set'), title: declaring ? t('sx.path.stage', { stage: declaring.stage }) : t('sx.path.tab'), sub: t('sx.path.kept') },
      ]
    : [{ top: t('sx.path.from'), title: t(`sx.path.${s.origin === 'generated' ? 'generator' : s.origin}`), sub: s.source }];
  const written: Step[] = s.external && !own ? [{ top: t('sx.path.written'), title: `ExternalSecret ${s.external}`, sub: once ? t('sx.path.once') : t('sx.path.every', { n: s.refresh ?? '' }) }] : [];
  const note = s.changed === undefined ? t('sx.path.secret.none', { n: s.keys.length }) : t(s.keys.length === 1 ? 'sx.path.secret.note.one' : 'sx.path.secret.note', { n: s.keys.length, when: day(s.changed) });
  return (
    <Flow
      steps={[
        ...from,
        ...written,
        { top: t('sx.path.secret'), title: s.name, sub: own && set < s.keys.length && s.changed !== undefined ? t('sx.path.secret.some', { n: set, of: s.keys.length }) : note, main: true },
        { top: t('sx.path.usedBy'), title: s.usedBy.length ? s.usedBy.map(u => u.workload).join(' · ') : t('sx.nobody'), sub: s.usedBy.length ? [...new Set(s.usedBy.map(u => u.kind))].join(' · ') : t('sx.path.unused') },
      ]}
    />
  );
};

function usedAs(uses: AppSecret['keys'][number]['uses'], t: T): ReactNode {
  const groups = groupUses(uses);
  if (!groups.length) return <Typography variant="caption" color="text.secondary">{t('sx.use.none')}</Typography>;
  return groups.map((g, i) => {
    const who = g.workloads.join(', ');
    const key = g.how === 'env' && g.as ? 'sx.use.envAs' : `sx.use.${g.how}`;
    return <div key={i}>{t(key, { who, as: g.as ?? '' })}</div>;
  });
}

type Open = { secret: string; key: string } & Shown;

type Actions = Pick<ReturnType<typeof useAppSecrets>, 'show' | 'setValue' | 'remove'>;

const SecretDetail = ({ secret: s, data, actions, onShown, onPull }: { secret: AppSecret; data: AppSecrets; actions: Actions; onShown: () => void; onPull: () => void }) => {
  const { t, has } = useI18n();
  const rq = useRq();
  const { show } = actions;
  const [asking, setAsking] = useState<string>();
  // setting a value of a declared secret: the value lives in this state only while the form is open
  const [setting, setSetting] = useState<string>();
  const [value, setValue] = useState('');
  const [typed, setTyped] = useState(false);
  const [restart, setRestart] = useState(true);
  const [setDone, setSetDone] = useState<SetDone & { key: string }>();
  const [removing, setRemoving] = useState(false);
  const [removed, setRemoved] = useState<RemoveDone>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [open, setOpen] = useState<Open>();
  const [left, setLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  const valueRef = useRef<HTMLElement>(null);

  // another secret: nothing of the last one stays, least of all a value
  useEffect(() => {
    setAsking(undefined);
    setOpen(undefined);
    setFailure(undefined);
    setReason('');
    setSetting(undefined);
    setValue('');
    setTyped(false);
    setSetDone(undefined);
    setRemoving(false);
    setRemoved(undefined);
  }, [s.name]);
  // the value hides itself, and the page forgets it
  useEffect(() => {
    if (!open) return undefined;
    // the countdown lives in the timer: a second effect on `left` would still see the 0 of before the value came,
    // and hide it at once
    let seconds = open.seconds;
    setLeft(seconds);
    setCopied(false);
    const timer = setInterval(() => {
      seconds -= 1;
      setLeft(seconds);
      if (seconds <= 0) setOpen(undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [open]);

  const platform = s.shows === 'admins';
  const mayShow = data.may && data.recorded && (!platform || data.admin);
  let denied = 'sx.show.denied';
  if (data.may && platform && !data.admin) denied = 'sx.show.platform';
  else if (data.may) denied = 'sx.norecord';
  const confirm = async () => {
    if (!asking) return;
    if (reason.trim().length < data.reason.min) {
      setFailure(t('sx.ask.short', { n: data.reason.min }));
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const shown = await show(s.name, asking, reason.trim());
      setOpen({ secret: s.name, key: asking, ...shown });
      setAsking(undefined);
      setReason('');
      onShown();
    } catch (e) {
      setFailure((e as Error).message);
      onShown(); // a refusal is in the record too
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!open) return;
    try {
      await navigator.clipboard.writeText(open.value);
      setCopied(true);
    } catch {
      // no clipboard here: select the value so it can be copied by hand
      const el = valueRef.current;
      if (el) window.getSelection()?.selectAllChildren(el);
    }
  };
  const note = why(s, data, t);
  const small = { minWidth: 0, px: 1.25, py: 0.25, fontSize: 13 };

  // ---- a secret the application declares: its values are set here, and it is removed from here
  const declaring = s.declared ? data.declared : undefined;
  const stage = declaring?.stage ?? '';
  const restarts = (s.declared?.workloads ?? []).filter(w => w.kind === 'Deployment').map(w => w.name);
  let setDenied = 'sx.set.denied.other';
  if (declaring?.maySet) setDenied = '';
  else if (!data.recorded) setDenied = 'sx.norecord';
  else if (stage === 'dev') setDenied = 'sx.set.denied.dev';
  const closeSet = () => {
    setSetting(undefined);
    setValue('');
    setTyped(false);
    setReason('');
    setFailure(undefined);
  };
  const openSet = (key: string) => {
    setAsking(undefined);
    setOpen(undefined);
    setRemoving(false);
    setSetDone(undefined);
    setValue('');
    setTyped(false);
    setReason('');
    setRestart(true);
    setFailure(undefined);
    setSetting(key);
  };
  const confirmSet = async () => {
    if (!setting || !s.declared) return;
    if (!value) {
      setFailure(t('sx.set.empty'));
      return;
    }
    if (reason.trim().length < data.reason.min) {
      setFailure(t('sx.ask.short', { n: data.reason.min }));
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const done = await actions.setValue(s.declared.name, setting, value, reason.trim(), restart && restarts.length > 0);
      setSetDone({ ...done, key: setting });
      closeSet();
      onShown();
    } catch (e) {
      setFailure((e as Error).message);
      onShown(); // a refusal is in the record too
    } finally {
      setBusy(false);
    }
  };
  const confirmRemove = async () => {
    if (!s.declared) return;
    setBusy(true);
    setFailure(undefined);
    try {
      setRemoved(await actions.remove(s.declared.name));
      setRemoving(false);
      onShown();
      onPull();
    } catch (e) {
      setFailure((e as Error).message);
      onShown();
    } finally {
      setBusy(false);
    }
  };
  const holder = (k: AppSecret['keys'][number]) =>
    k.set === false ? (
      <Box key="v">
        <Pill tone="warn">{t('sx.novalue')}</Pill>
      </Box>
    ) : (
      <Box key="v" component="span" aria-hidden sx={{ fontFamily: MONO, fontSize: 13, letterSpacing: '0.08em', color: 'text.secondary' }}>
        ••••••••••••••••
      </Box>
    );
  const formBox = { display: 'grid', gap: 1.25, bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1.75, py: 1.5 };

  return (
    <Card title={s.name} sub={`${roleText(s, t, has)} · ${data.namespace}`}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        <Pill tone={ORIGIN_TONE[s.origin]} plain>
          {t(`sx.origin.${s.origin}`)}
        </Pill>
        <Pill tone={STATE_TONE[s.state]}>{t(`sx.state.${s.state}`)}</Pill>
      </Box>
      {note && <Note tone="warn">{note}</Note>}
      {platform && <Note>{t('sx.platform', { who: data.groups.join(', ') })}</Note>}
      <Path secret={s} declaring={declaring} />
      <Typography variant="caption" color="text.secondary">
        {t(`sx.origin.${s.origin}.text`)}
      </Typography>
      <Typography variant="h5" component="h3">
        {t('sx.values')}
      </Typography>
      <Table
        head={[t('sx.col.value'), t('sx.col.content'), t('sx.col.usedAs'), '']}
        rows={s.keys.map(k => {
          const mine = open && open.secret === s.name && open.key === k.name ? open : undefined;
          return [
            <Id key="n">{k.name}</Id>,
            mine ? (
              <Box key="v" sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
                <Box ref={valueRef} component="code" sx={{ fontFamily: MONO, fontSize: 13, bgcolor: rq.warn.bg, color: rq.warn.fg, borderRadius: '4px', px: 0.75, py: 0.25, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', userSelect: 'all', justifySelf: 'start', maxWidth: '100%' }}>
                  {mine.value}
                </Box>
                <Typography variant="caption" color="text.secondary" role="status">
                  {mine.binary ? `${t('sx.binary')} ` : ''}
                  {t('sx.hidden.in', { n: Math.max(0, left) })}
                </Typography>
                <Box aria-hidden sx={{ height: 3, borderRadius: 2, bgcolor: rq.border, overflow: 'hidden', maxWidth: 320 }}>
                  <Box sx={{ height: '100%', bgcolor: rq.warning, width: `${Math.max(0, (left / mine.seconds) * 100)}%`, transition: 'width 1s linear', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
                </Box>
              </Box>
            ) : (
              holder(k)
            ),
            <Box key="u">{usedAs(k.uses, t)}</Box>,
            <Box key="a" sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end', whiteSpace: 'nowrap' }}>
              {mine ? (
                <>
                  <Button variant="outlined" size="small" sx={small} onClick={copy}>
                    {copied ? t('sx.copied') : t('sx.copy')}
                  </Button>
                  <Button variant="outlined" size="small" sx={small} onClick={() => setOpen(undefined)}>
                    {t('sx.hide')}
                  </Button>
                </>
              ) : (
                <>
                  {k.set !== false && (
                    <Button
                      variant="outlined"
                      size="small"
                      sx={small}
                      disabled={!mayShow}
                      title={mayShow ? undefined : t(denied)}
                      aria-label={t('sx.show.label', { key: k.name })}
                      onClick={() => {
                        closeSet();
                        setRemoving(false);
                        setReason('');
                        setAsking(k.name);
                      }}
                    >
                      {t('sx.show')}
                    </Button>
                  )}
                  {declaring && k.set !== undefined && (
                    // a button that may not be used still says why: the span carries the reason
                    <Box component="span" title={setDenied ? t(setDenied, { stage, who: data.groups.join(', ') }) : undefined}>
                      <Button variant={k.set ? 'outlined' : 'contained'} disableElevation size="small" sx={small} disabled={Boolean(setDenied)} aria-label={t(k.set ? 'sx.set.change.label' : 'sx.set.label', { key: k.name })} onClick={() => openSet(k.name)}>
                        {t(k.set ? 'sx.set.change' : 'sx.set')}
                      </Button>
                    </Box>
                  )}
                </>
              )}
            </Box>,
          ];
        })}
      />
      {asking && (
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            confirm();
          }}
          sx={formBox}
        >
          <Box>
            <b>{t(data.production ? 'sx.ask.lead.pro' : 'sx.ask.lead')}</b>{' '}
            <Id>
              {s.name} · {asking}
            </Id>
            . {t('sx.ask.text')}
          </Box>
          <TextField
            id="sx-reason"
            size="small"
            fullWidth
            label={t('sx.ask.why')}
            placeholder={t('sx.ask.example')}
            value={reason}
            onChange={e => setReason(e.target.value)}
            inputProps={{ maxLength: data.reason.max }}
            error={Boolean(failure)}
            helperText={failure}
          />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button type="submit" variant="contained" size="small" disabled={busy}>
              {t('sx.ask.ok', { n: 30 })}
            </Button>
            <Button variant="outlined" size="small" onClick={() => setAsking(undefined)}>
              {t('sx.ask.cancel')}
            </Button>
          </Box>
        </Box>
      )}
      {setting && declaring && (
        <Box
          component="form"
          autoComplete="off"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            confirmSet();
          }}
          sx={formBox}
        >
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 8px', alignItems: 'center' }}>
            <b>{t(s.keys.find(k => k.name === setting)?.set ? 'sx.set.lead.change' : 'sx.set.lead')}</b>
            <Id>
              {s.name} · {setting}
            </Id>
            <Pill>{stage}</Pill>
          </Box>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, alignItems: 'start' }}>
            <Box sx={{ display: 'grid', gap: 0.75, justifyItems: 'start', minWidth: 0 }}>
              <TextField
                id="sx-set-value"
                size="small"
                fullWidth
                type={typed ? 'text' : 'password'}
                label={t('sx.set.value', { key: setting })}
                placeholder={t('sx.set.paste')}
                value={value}
                onChange={e => setValue(e.target.value)}
                inputProps={{ autoComplete: 'new-password', spellCheck: false, style: { fontFamily: MONO } }}
                helperText={t('sx.set.value.help')}
              />
              <Button variant="outlined" size="small" sx={small} onClick={() => setTyped(v => !v)}>
                {t(typed ? 'sx.set.typed.hide' : 'sx.set.typed.show')}
              </Button>
            </Box>
            <TextField
              id="sx-set-reason"
              size="small"
              fullWidth
              label={t('sx.set.why')}
              placeholder={t('sx.set.example')}
              value={reason}
              onChange={e => setReason(e.target.value)}
              inputProps={{ maxLength: data.reason.max }}
              helperText={t('sx.set.why.help')}
            />
          </Box>
          {restarts.length > 0 ? (
            <FormControlLabel control={<Checkbox id="sx-set-restart" size="small" checked={restart} onChange={e => setRestart(e.target.checked)} />} label={t('sx.set.restart', { who: restarts.join(', ') })} />
          ) : (
            <Typography variant="caption" color="text.secondary">
              {t('sx.set.norestart')}
            </Typography>
          )}
          {failure && (
            <Typography variant="caption" color="error" role="alert">
              {failure}
            </Typography>
          )}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button type="submit" variant="contained" disableElevation size="small" disabled={busy}>
              {t(s.keys.find(k => k.name === setting)?.set ? 'sx.set.ok.change' : 'sx.set.ok')}
            </Button>
            <Button variant="outlined" size="small" disabled={busy} onClick={closeSet}>
              {t('sx.ask.cancel')}
            </Button>
          </Box>
        </Box>
      )}
      {setDone && !setting && (
        <Note tone={setDone.notRestarted.length ? 'warn' : 'info'}>
          <b>{t('sx.set.done', { key: setDone.key })}</b>
          {setDone.restarted.length > 0 && <span>{t('sx.set.done.restarted', { who: setDone.restarted.join(', ') })}</span>}
          {setDone.notRestarted.length > 0 && <span>{t('sx.set.done.notRestarted', { who: setDone.notRestarted.join(', ') })}</span>}
          {setDone.restarted.length + setDone.notRestarted.length === 0 && <span>{t('sx.set.done.later')}</span>}
        </Note>
      )}
      {!asking && !setting && !removing && failure && <Note tone="warn">{failure}</Note>}
      {declaring && s.declared && (
        <>
          {removing ? (
            <Box role="alertdialog" aria-label={t('sx.remove')} sx={formBox}>
              <Box>
                <b>{t('sx.remove.lead')}</b>{' '}
                <Id>{s.name}</Id>
              </Box>
              <Box component="ul" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5 }}>
                <li>{t('sx.remove.now', { stage })}</li>
                <li>{t('sx.remove.pull', { app: declaring.app })}</li>
                <li>{t('sx.remove.others')}</li>
              </Box>
              {failure && (
                <Typography variant="caption" color="error" role="alert">
                  {failure}
                </Typography>
              )}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                <Button variant="contained" color="error" disableElevation size="small" disabled={busy} onClick={confirmRemove}>
                  {t('sx.remove.ok')}
                </Button>
                <Button variant="outlined" size="small" disabled={busy} onClick={() => setRemoving(false)}>
                  {t('sx.ask.cancel')}
                </Button>
              </Box>
            </Box>
          ) : (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">
                {t('sx.remove.hint', { stage })}
              </Typography>
              <Box component="span" title={declaring.mayDeclare ? undefined : t('sx.own.denied')}>
                <Button
                  variant="outlined"
                  size="small"
                  sx={small}
                  disabled={!declaring.mayDeclare}
                  onClick={() => {
                    closeSet();
                    setAsking(undefined);
                    setRemoved(undefined);
                    setRemoving(true);
                  }}
                >
                  {t('sx.remove')}
                </Button>
              </Box>
            </Box>
          )}
        </>
      )}
      {removed && (
        <Note tone={removed.pull ? 'info' : 'warn'}>
          <b>{t(removed.deleted ? 'sx.removed.deleted' : 'sx.removed.novalue')}</b>
          {removed.pull && <Link to={removed.pull.url}>{t('sx.removed.pull', { n: removed.pull.number })}</Link>}
          {removed.holding.length > 0 && <span>{t('sx.removed.holding', { stages: removed.holding.join(', ') })}</span>}
          {removed.unchecked.length > 0 && <span>{t('sx.removed.unchecked', { stages: removed.unchecked.join(', ') })}</span>}
          {!removed.pull && removed.holding.length === 0 && <span>{t('sx.removed.nopull')}</span>}
        </Note>
      )}
      <Typography variant="caption" color="text.secondary">
        {t(s.declared ? 'sx.foot.declared' : 'sx.foot')}
      </Typography>
    </Card>
  );
};

// ================================================================================== secrets of the application itself

/** The card that explains the secrets the application declares itself, with the form that asks for one by pull request. */
const OwnSecrets = ({ declaring: d, app, declare, onPull }: { declaring: Declaring; app: string; declare: (ask: DeclareAsk) => Promise<{ pull: Pull }>; onPull: () => void }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [what, setWhat] = useState('');
  const [typing, setTyping] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [readers, setReaders] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [pull, setPull] = useState<Pull>();

  const start = () => {
    setName('');
    setWhat('');
    setTyping('');
    setKeys([]);
    // the workloads the chart gives a secret that names none (a Spring application has no api)
    setReaders(d.defaultWorkloads.filter(w => d.workloads.includes(w)));
    setFailure(undefined);
    setPull(undefined);
    setOpen(true);
  };
  /** what is typed becomes a value name; the ones there already stay once */
  const withTyped = () => {
    const k = keyName(typing);
    return k && !keys.includes(k) ? [...keys, k] : keys;
  };
  const addKey = () => {
    setKeys(withTyped());
    setTyping('');
  };
  const submit = async () => {
    const all = withTyped();
    setKeys(all);
    setTyping('');
    const ask: DeclareAsk = { name: name.trim().toLowerCase(), description: what.trim(), keys: all, workloads: readers };
    const fault = declareFault(ask, d);
    if (fault) {
      setFailure(t(fault, { reserved: d.reserved.join(', '), prefixes: d.reservedKeyPrefixes.join(', ') }));
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const made = await declare(ask);
      setPull(made.pull);
      setOpen(false);
      onPull();
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const hint = (text: string) => (
    <Typography variant="caption" color="text.secondary">
      {text}
    </Typography>
  );
  return (
    <Card title={t('sx.own')}>
      <Note>
        <span>{t('sx.own.text')}</span>
      </Note>
      <Flow
        steps={[
          { top: t('sx.own.step1'), title: t('sx.own.step1.title'), sub: t('sx.own.step1.sub') },
          { top: t('sx.own.step2'), title: t('sx.own.step2.title'), sub: t('sx.own.step2.sub') },
          { top: t('sx.own.step3'), title: t('sx.own.step3.title'), sub: t('sx.own.step3.sub') },
        ]}
      />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
        {!open && (
          <Box component="span" title={d.mayDeclare ? undefined : t('sx.own.denied')}>
            <Button variant="contained" disableElevation size="small" disabled={!d.mayDeclare} onClick={start}>
              {t('sx.own.declare')}
            </Button>
          </Box>
        )}
        {!d.mayDeclare && hint(t('sx.own.denied'))}
        {pull && !open && (
          <Typography variant="caption" role="status">
            {t('sx.own.asked')} <Link to={pull.url}>#{pull.number}</Link>
          </Typography>
        )}
      </Box>
      {open && (
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            submit();
          }}
          sx={{ display: 'grid', gap: 1.5, bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1.75, py: 1.5 }}
        >
          <b>{t('sx.own.form', { app })}</b>
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, alignItems: 'start' }}>
            <TextField
              id="sx-own-name"
              size="small"
              fullWidth
              label={t('sx.own.name')}
              placeholder="maps"
              value={name}
              onChange={e => setName(e.target.value.toLowerCase())}
              inputProps={{ maxLength: 31, spellCheck: false, style: { fontFamily: MONO } }}
              InputProps={{ startAdornment: <InputAdornment position="start"><Box component="span" sx={{ fontFamily: MONO, fontSize: 13 }}>{d.release}-</Box></InputAdornment> }}
              helperText={t('sx.own.name.help', { secret: `${d.release}-${name.trim() || '<name>'}`, stage: d.stage })}
            />
            <TextField id="sx-own-what" size="small" fullWidth label={t('sx.own.what')} placeholder={t('sx.own.what.example')} value={what} onChange={e => setWhat(e.target.value)} inputProps={{ maxLength: 200 }} helperText={t('sx.own.what.help')} />
            <Box sx={{ display: 'grid', gap: 0.75, minWidth: 0 }}>
              <TextField
                id="sx-own-keys"
                size="small"
                fullWidth
                label={t('sx.own.keys')}
                placeholder={t('sx.own.keys.example')}
                value={typing}
                onChange={e => setTyping(e.target.value)}
                onBlur={addKey}
                onKeyDown={e => {
                  if (e.key !== 'Enter' && e.key !== ',') return;
                  e.preventDefault();
                  addKey();
                }}
                inputProps={{ spellCheck: false, style: { fontFamily: MONO } }}
                helperText={t('sx.own.keys.help')}
              />
              {keys.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {keys.map(k => (
                    <Box
                      component="button"
                      type="button"
                      key={k}
                      aria-label={t('sx.own.keys.remove', { key: k })}
                      title={t('sx.own.keys.remove', { key: k })}
                      onClick={() => setKeys(keys.filter(x => x !== k))}
                      sx={{ all: 'unset', cursor: 'pointer', fontFamily: MONO, fontSize: 12, lineHeight: '18px', px: 0.75, borderRadius: '4px', bgcolor: rq.sheet, border: `1px solid ${rq.border}`, overflowWrap: 'anywhere', '&:focus-visible': { outline: `2px solid ${rq.data}`, outlineOffset: 2 } }}
                    >
                      {k} ×
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
            <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, display: 'grid', gap: 0.25, minWidth: 0 }}>
              <Box component="legend" sx={{ p: 0, fontSize: 12, lineHeight: '16px', color: 'text.secondary' }}>
                {t('sx.own.readers')}
              </Box>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '0 12px' }}>
                {d.workloads.map(w => (
                  <FormControlLabel
                    key={w}
                    control={<Checkbox id={`sx-own-reader-${w}`} size="small" checked={readers.includes(w)} onChange={e => setReaders(e.target.checked ? [...readers, w] : readers.filter(x => x !== w))} />}
                    label={w}
                  />
                ))}
              </Box>
              {hint(t('sx.own.readers.help'))}
            </Box>
          </Box>
          {failure && (
            <Typography variant="caption" color="error" role="alert">
              {failure}
            </Typography>
          )}
          <Note tone="warn">
            <span>
              {t('sx.own.opens')} <Link to={d.url}>{d.repo} · {d.file}</Link>. {t('sx.own.opens.then')}
            </span>
          </Note>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button type="submit" variant="contained" disableElevation size="small" disabled={busy}>
              {t('sx.own.ok')}
            </Button>
            <Button variant="outlined" size="small" disabled={busy} onClick={() => setOpen(false)}>
              {t('sx.ask.cancel')}
            </Button>
          </Box>
        </Box>
      )}
    </Card>
  );
};

// ============================================================================================================ the tab

/** The tab Secrets of a business application: its secrets, where they come from, who uses them; a value on request. */
export const EntitySecretsContent = () => {
  const { t, lang, has } = useI18n();
  const { entity } = useEntity();
  const ref = useMemo(() => stringifyEntityRef(entity), [entity]);
  const { data, loading, error, show, setValue, remove, declare, reload } = useAppSecrets(ref);
  // counts the pull requests asked for from here: the card Changes asked for reads again
  const [asked, setAsked] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string>();

  if (loading && !data) return <Progress />;
  if (!data) return <EmptyState tone="neg" title={t('sx.error')}>{error}</EmptyState>;

  const ns = data.namespace;
  // values are set too where the application declares secrets: the record then says what was done
  const sets = Boolean(data.declared) || data.views.some(v => v.action !== 'shown');
  const seen = (
    <Card title={t(sets ? 'sx.seen.set' : 'sx.seen')} sub={t(sets ? 'sx.seen.set.sub' : 'sx.seen.sub', { n: data.listedDays, keep: 730 })}>
      {data.views.length ? (
        <Table
          head={[t('sx.seen.when'), t('sx.seen.who'), t('sx.seen.value'), ...(sets ? [t('sx.seen.what')] : []), t('sx.seen.reason')]}
          rows={data.views.map(v => [
            <Box key="w" sx={{ whiteSpace: 'nowrap' }}>{moment(v.at, lang)}</Box>,
            <Box key="p" sx={{ fontWeight: 500 }}>{person(v.user)}</Box>,
            <Box key="v" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              <Id>{v.key === '*' ? v.secret : `${v.secret} · ${v.key}`}</Id>
              {v.result === 'refused' && <Pill tone="neg">{t('sx.seen.refused')}</Pill>}
              {v.result === 'failed' && <Pill tone="neg">{t('sx.seen.failed')}</Pill>}
            </Box>,
            ...(sets
              ? [
                  <Pill key="a" tone={v.action === 'shown' ? 'neu' : 'info'} plain>
                    {t(`sx.seen.action.${v.action}`)}
                  </Pill>,
                ]
              : []),
            v.reason,
          ])}
        />
      ) : (
        <Typography color="text.secondary">{t(sets ? 'sx.seen.set.none' : 'sx.seen.none')}</Typography>
      )}
    </Card>
  );
  if (!data.available) {
    return (
      <Box sx={{ display: 'grid', gap: 2.5 }}>
        <EmptyState title={t('sx.unavailable')}>{t(`sx.why.${data.why ?? 'no-cluster'}`, { ns })}</EmptyState>
        {data.views.length > 0 && seen}
      </Box>
    );
  }

  const f = figures(data);
  const shownList = filterSecrets(data.secrets, filter, query);
  const selected = shownList.find(s => s.name === picked) ?? shownList[0];
  const origins = (['declared', 'generated', 'store', 'certificate', 'chart', 'hand'] as Origin[]).filter(o => data.secrets.some(s => s.origin === o));
  const app = entity.metadata.title ?? entity.metadata.name;
  // the pull requests of this application's declared secrets
  const changes = data.declared ? (
    <>
      <OwnSecrets declaring={data.declared} app={data.declared.app} declare={declare} onPull={() => setAsked(n => n + 1)} />
      <PendingChanges plugin="app-secrets" path={`/declared/pulls?entity=${encodeURIComponent(ref)}`} refresh={asked} always applies={t('sx.own.applies')} />
    </>
  ) : null;
  const list = (
    <>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
        <Seg<Filter>
          label={t('sx.filter')}
          value={filter}
          onChange={setFilter}
          items={[['all', t('sx.filter.all'), data.secrets.length], ['bad', t('sx.filter.bad'), f.bad], ...origins.map(o => [o, originShort(o, t, has), data.secrets.filter(s => s.origin === o).length] as [Filter, string, number])]}
        />
        <TextField id="sx-search" size="small" type="search" placeholder={t('sx.search')} inputProps={{ 'aria-label': t('sx.search') }} value={query} onChange={e => setQuery(e.target.value)} sx={{ flex: '1 1 240px', maxWidth: 360 }} />
      </Box>
      <Card title={t('sx.list', { app })} sub={t('sx.list.sub')}>
        {shownList.length ? <SecretList secrets={shownList} selected={selected?.name} onSelect={setPicked} /> : <Typography color="text.secondary">{t('sx.nomatch')}</Typography>}
      </Card>
      {selected && <SecretDetail secret={selected} data={data} actions={{ show, setValue, remove }} onShown={reload} onPull={() => setAsked(n => n + 1)} />}
    </>
  );
  const owner = data.owner ? data.owner.split('/').pop()! : data.groups.join(', ');

  return (
    <Box sx={{ display: 'grid', gap: 2.5 }}>
      <Note>{t('sx.intro', { ns })}</Note>
      {!data.may && (
        <Note tone="warn">
          <b>{t('sx.reader')}</b>
          <span>{t('sx.reader.text', { who: owner })}</span>
          <Link to="/console/access-requests">{t('sx.reader.ask')}</Link>
        </Note>
      )}
      {data.may && !data.recorded && <Note tone="warn">{t('sx.norecord')}</Note>}
      {data.warnings.length > 0 && <Note tone="warn">{t('sx.warnings', { what: data.warnings.join(', ') })}</Note>}
      <Box sx={{ mb: -3 }}>
        <Kpis
          items={[
            { label: t('sx.kpi.secrets'), value: f.secrets, note: t(f.values === 1 ? 'sx.kpi.secrets.note.one' : 'sx.kpi.secrets.note', { n: f.values }) },
            { label: t('sx.kpi.used'), value: f.used, note: t('sx.kpi.used.note') },
            { label: t('sx.kpi.bad'), value: f.bad, note: t(data.declared ? 'sx.kpi.bad.note.own' : 'sx.kpi.bad.note'), tone: f.bad ? 'bad' : undefined },
            data.declared ? { label: t('sx.kpi.own'), value: f.declared, note: t('sx.kpi.own.note') } : { label: t('sx.kpi.generated'), value: f.generated, note: t('sx.kpi.generated.note') },
            { label: t('sx.kpi.oldest'), value: f.oldest ? t('sx.days', { n: f.oldest.days ?? 0 }) : '—', note: f.oldest?.name },
            { label: t(sets ? 'sx.kpi.shown.set' : 'sx.kpi.shown'), value: f.shown, note: t('sx.kpi.shown.note', { n: data.listedDays }) },
          ]}
        />
      </Box>
      {changes}
      {data.secrets.length === 0 ? <EmptyState title={t('sx.none')} /> : list}
      {seen}
    </Box>
  );
};
