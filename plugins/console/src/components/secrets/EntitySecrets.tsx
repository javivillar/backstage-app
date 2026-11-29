import { Link, Progress } from '@backstage/core-components';
import { type Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { useEntity } from '@backstage/plugin-catalog-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { type AppSecret, type AppSecrets, figures, type Filter, filterSecrets, groupUses, ORIGIN_TONE, type Origin, person, type Shown, STATE_TONE, useAppSecrets } from '../../appSecrets';
import { useI18n } from '../../i18n';
import { MONO, useRq } from '../../theme/consoleTheme';
import { classify } from '../classify';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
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

/** What a secret is for: the role the application charts give it, else its type. */
function roleText(s: AppSecret, t: T, has: (k: string) => boolean): string {
  if (s.role !== undefined && has(`sx.role.${s.role}`)) return t(`sx.role.${s.role}`);
  return s.type;
}

function why(s: AppSecret, d: AppSecrets, t: T): string | undefined {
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
                      <Box component="span" key={k.name} sx={{ fontFamily: MONO, fontSize: 12, lineHeight: '18px', px: 0.75, borderRadius: '4px', bgcolor: rq.raised, border: `1px solid ${rq.border}`, overflowWrap: 'anywhere' }}>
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
                    {ago(s.days, t)}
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

/** The way of a secret as a flow: where it comes from → what writes it → the Secret → who reads it. */
const Path = ({ secret: s }: { secret: AppSecret }) => {
  const { t } = useI18n();
  const rq = useRq();
  const box = (key: string, top: string, title: ReactNode, sub?: ReactNode, main = false) => (
    <Box key={key} sx={{ flex: '1 1 150px', minWidth: 0, border: `1px solid ${main ? rq.primary : rq.control}`, bgcolor: main ? rq.primary : rq.sheet, color: main ? rq.onPrimary : rq.ink, borderRadius: '8px', px: 1.5, py: 1, display: 'grid', gap: 0.25, alignContent: 'start' }}>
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
  );
  const once = !s.refresh || /^0[a-z]*$/.test(s.refresh);
  const steps = [
    box('from', t('sx.path.from'), t(`sx.path.${s.origin === 'generated' ? 'generator' : s.origin}`), s.source),
    ...(s.external ? [box('ext', t('sx.path.written'), `ExternalSecret ${s.external}`, once ? t('sx.path.once') : t('sx.path.every', { n: s.refresh ?? '' }))] : []),
    box('secret', t('sx.path.secret'), s.name, t(s.keys.length === 1 ? 'sx.path.secret.note.one' : 'sx.path.secret.note', { n: s.keys.length, when: day(s.changed) }), true),
    box('use', t('sx.path.usedBy'), s.usedBy.length ? s.usedBy.map(u => u.workload).join(' · ') : t('sx.nobody'), s.usedBy.length ? [...new Set(s.usedBy.map(u => u.kind))].join(' · ') : t('sx.path.unused')),
  ];
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 1 }}>
      {steps.map((step, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <Box component="span" aria-hidden sx={{ alignSelf: 'center', color: rq.control, fontSize: 18 }}>
              →
            </Box>
          )}
          {step}
        </Fragment>
      ))}
    </Box>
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

const SecretDetail = ({ secret: s, data, show, onShown }: { secret: AppSecret; data: AppSecrets; show: (secret: string, key: string, reason: string) => Promise<Shown>; onShown: () => void }) => {
  const { t, has } = useI18n();
  const rq = useRq();
  const [asking, setAsking] = useState<string>();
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
  }, [s.name]);
  // the value hides itself, and the page forgets it
  useEffect(() => {
    if (!open) return undefined;
    setLeft(open.seconds);
    setCopied(false);
    const timer = setInterval(() => setLeft(n => n - 1), 1000);
    return () => clearInterval(timer);
  }, [open]);
  useEffect(() => {
    if (open && left <= 0) setOpen(undefined);
  }, [open, left]);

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
      <Path secret={s} />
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
              <Box key="v" component="span" aria-hidden sx={{ fontFamily: MONO, fontSize: 13, letterSpacing: '0.08em', color: 'text.secondary' }}>
                ••••••••••••••••
              </Box>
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
                <Button
                  variant="outlined"
                  size="small"
                  sx={small}
                  disabled={!mayShow}
                  title={mayShow ? undefined : t(denied)}
                  aria-label={t('sx.show.label', { key: k.name })}
                  onClick={() => {
                    setAsking(k.name);
                    setFailure(undefined);
                  }}
                >
                  {t('sx.show')}
                </Button>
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
          sx={{ display: 'grid', gap: 1.25, bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1.75, py: 1.5 }}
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
      {!asking && failure && <Note tone="warn">{failure}</Note>}
      <Typography variant="caption" color="text.secondary">
        {t('sx.foot')}
      </Typography>
    </Card>
  );
};

// ============================================================================================================ the tab

/** The tab Secrets of a business application: its secrets, where they come from, who uses them; a value on request. */
export const EntitySecretsContent = () => {
  const { t, lang, has } = useI18n();
  const { entity } = useEntity();
  const ref = useMemo(() => stringifyEntityRef(entity), [entity]);
  const { data, loading, error, show, reload } = useAppSecrets(ref);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string>();

  if (loading && !data) return <Progress />;
  if (!data) return <EmptyState tone="neg" title={t('sx.error')}>{error}</EmptyState>;

  const ns = data.namespace;
  const seen = (
    <Card title={t('sx.seen')} sub={t('sx.seen.sub', { n: data.listedDays, keep: 730 })}>
      {data.views.length ? (
        <Table
          head={[t('sx.seen.when'), t('sx.seen.who'), t('sx.seen.value'), t('sx.seen.reason')]}
          rows={data.views.map(v => [
            <Box key="w" sx={{ whiteSpace: 'nowrap' }}>{moment(v.at, lang)}</Box>,
            <Box key="p" sx={{ fontWeight: 500 }}>{person(v.user)}</Box>,
            <Box key="v" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              <Id>
                {v.secret} · {v.key}
              </Id>
              {v.result === 'refused' && <Pill tone="neg">{t('sx.seen.refused')}</Pill>}
            </Box>,
            v.reason,
          ])}
        />
      ) : (
        <Typography color="text.secondary">{t('sx.seen.none')}</Typography>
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
  const origins = (['generated', 'store', 'certificate', 'chart', 'hand'] as Origin[]).filter(o => data.secrets.some(s => s.origin === o));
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
            { label: t('sx.kpi.bad'), value: f.bad, note: t('sx.kpi.bad.note'), tone: f.bad ? 'bad' : undefined },
            { label: t('sx.kpi.generated'), value: f.generated, note: t('sx.kpi.generated.note') },
            { label: t('sx.kpi.oldest'), value: f.oldest ? t('sx.days', { n: f.oldest.days ?? 0 }) : '—', note: f.oldest?.name },
            { label: t('sx.kpi.shown'), value: f.shown, note: t('sx.kpi.shown.note', { n: data.listedDays }) },
          ]}
        />
      </Box>
      {data.secrets.length === 0 ? (
        <EmptyState title={t('sx.none')} />
      ) : (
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
          <Card title={t('sx.list', { app: entity.metadata.title ?? entity.metadata.name })} sub={t('sx.list.sub')}>
            {shownList.length ? <SecretList secrets={shownList} selected={selected?.name} onSelect={setPicked} /> : <Typography color="text.secondary">{t('sx.nomatch')}</Typography>}
          </Card>
          {selected && <SecretDetail secret={selected} data={data} show={show} onShown={reload} />}
        </>
      )}
      {seen}
    </Box>
  );
};
