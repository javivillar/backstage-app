import { Link, Progress, WarningPanel } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import TablePagination from '@mui/material/TablePagination';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { type Change, countOf, daysOf, type Filter, FILTERS, isDone, kindsOf, notApplied, refOf, type Scope, shown, STATE_TONE, type Step, type StepState, stepsOf, toCsv, TYPE_TONE, useChanges } from '../changes';
import { useConsoleConfig } from '../config';
import { useI18n } from '../i18n';
import { useRq } from '../theme/consoleTheme';
import { Card } from './NamespaceSections';
import { Facts, Id, Kpis, Pill, TitleRow } from './ui';
import { Sub, Table } from './ui-infra';
import { Seg } from './ui-portal';

const PATHS: Record<Scope, string> = { platform: '/console/infrastructure/changes', cluster: '/console/cluster/changes', portal: '/console/changes' };
const PAGE_SIZES = [10, 25, 50];
/** applications of Argo CD named in a note before "+n more" */
const NAMED = 3;

/** Saves a text as a file of the browser. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Changes: the register of changes of a console. Every pull request that changed what the console manages, who asked
 * for it, who approved it and whether it is in service, and what reached the main branch without one. It only shows:
 * approving and merging stay in GitHub.
 */
export const ChangesPage = ({ scope }: { scope: Scope }) => {
  const { t, lang } = useI18n();
  const rq = useRq();
  const cfg = useConsoleConfig();
  const { loading, data, error, reload } = useChanges(scope);
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [picked, setPicked] = useState<string>();

  const cluster = data?.cluster ?? cfg.cluster.id;
  const crumbs: Record<Scope, Array<[string, string?]>> = {
    platform: [[t('nav.platform'), '/console/infrastructure/platform'], [t('nav.changeRegister')]],
    cluster: [[cluster, '/console/cluster'], [t('nav.changeRegister')]],
    portal: [[t('nav.portal'), '/console'], [t('nav.support')], [t('nav.changeRegister')]],
  };
  const day = (iso: string | undefined) => (iso ? new Date(iso).toLocaleDateString(lang) : '—');
  const time = (iso: string | undefined) => (iso ? new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : '');
  const names = (apps: string[]) => `${apps.slice(0, NAMED).join(', ')}${apps.length > NAMED ? ` ${t('chg.more', { n: apps.length - NAMED })}` : ''}`;
  const kindName = (k: string) => t(`chg.kind.${k}`);
  const viaName = (c: Change) => {
    if (c.via) return t(`chg.via.${c.via}`);
    return t(c.state === 'direct' ? 'chg.via.commit' : 'chg.via.hand');
  };
  const note = (c: Change): string | undefined => {
    // a change of the platform: what the host says
    if (c.host && (c.state === 'applied' || c.state === 'pending' || c.state === 'unapplied')) {
      return c.state === 'applied' ? t('chg.host.applied', { commit: c.host.commit.slice(0, 7) }) : t(`chg.host.${c.host.reason ?? 'behind'}`);
    }
    switch (c.state) {
      case 'merged': return t('chg.note.merged', { date: day(c.approvedAt) });
      case 'applied': return t('chg.note.applied', { apps: names(c.applied?.apps ?? []) });
      case 'pending': return t('chg.note.pending', { apps: names(c.applied?.apps ?? []) });
      case 'unapplied': return t('chg.note.unapplied', { apps: names(c.applied?.apps ?? []) });
      case 'cancelled': return t('chg.note.cancelled', { date: day(c.closedAt) });
      case 'checking': return undefined;
      default: return t(`chg.note.${c.state}`);
    }
  };
  const state = (c: Change) => (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
      <Pill tone={STATE_TONE[c.state]}>{t(`chg.state.${c.state}`)}</Pill>
      {c.draft && <Pill tone="neu">{t('chg.state.draft')}</Pill>}
    </Box>
  );
  const approver = (c: Change): ReactNode => {
    if (c.state === 'direct') return <><Box sx={{ fontWeight: 500 }}>{t('chg.who.nobody')}</Box><Sub>{t('chg.who.straight')}</Sub></>;
    if (!c.approvedBy) return <><Box>—</Box><Sub>{c.state === 'cancelled' ? t('chg.state.cancelled') : t('chg.who.notYet')}</Sub></>;
    return (
      <Box sx={{ display: 'grid', gap: 0.25, justifyItems: 'start' }}>
        <Box sx={{ fontWeight: 500 }}>{c.approvedBy}</Box>
        <Sub>{c.reviewers.length ? t('chg.who.reviewedBy', { names: c.reviewers.join(', ') }) : t('chg.who.noReview')}</Sub>
        {c.same && <Pill tone="warn">{t('chg.who.same')}</Pill>}
      </Box>
    );
  };

  const title = (
    <TitleRow
      crumbs={crumbs[scope]}
      title={t('nav.changeRegister')}
      sub={t(`chg.sub.${scope}`)}
      actions={
        <>
          {data && (
            <Typography variant="caption" color="text.secondary">
              {t('chg.readAt', { time: new Date(data.readAt).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}
            </Typography>
          )}
          <Button variant="outlined" disabled={loading} onClick={reload}>
            {t(loading ? 'chg.refreshing' : 'chg.refresh')}
          </Button>
        </>
      }
    />
  );
  if (!data) {
    return (
      <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
        {title}
        {loading && <Progress />}
        {error && <WarningPanel title={t('chg.unreadable')} message={error} />}
      </Box>
    );
  }

  const all = data.changes;
  const rows = shown(all, filter, kind, text);
  const first = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1)) * size;
  const paged = rows.slice(first, first + size);
  const sel = all.find(c => c.id === picked) ?? paged[0];
  const days = daysOf(all, data.days, new Date());
  const most = Math.max(1, ...days.map(d => d.done + d.open + d.bad));
  const confirmed = all.filter(c => c.state === 'applied').length;
  const restart = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };

  const stepText = (c: Change, s: Step): [ReactNode, ReactNode] => {
    switch (s.id) {
      case 'asked': return [c.askedBy, `${day(c.asked)} ${time(c.asked)} · ${viaName(c)}`];
      case 'checks':
        if (c.state === 'direct') return [t('chg.checks.notRun'), t('chg.state.direct').toLowerCase()];
        return [t(`chg.checks.${c.checks}`), t(c.checks === 'none' ? 'chg.checks.noneWhy' : 'chg.checks.auto')];
      case 'reviewed':
        if (c.reviewers.length) return [c.reviewers.join(', '), t('chg.step.approvedIt')];
        return s.state === 'skipped' ? [t('chg.who.nobody'), t(c.state === 'direct' ? 'chg.note.direct' : 'chg.who.noReview').toLowerCase()] : ['—', t(c.state === 'cancelled' ? 'chg.state.cancelled' : 'chg.who.notYet').toLowerCase()];
      case 'approved':
        if (c.approvedBy) return [c.approvedBy, `${t('chg.step.mergedIt')} · ${day(c.approvedAt)} ${time(c.approvedAt)}`];
        if (c.state === 'direct') return [t('chg.who.nobody'), t('chg.who.straight')];
        if (c.state === 'cancelled') return [t('chg.state.cancelled'), day(c.closedAt)];
        return [t('chg.step.waiting'), c.state === 'waiting' ? t('chg.step.needs') : (note(c) ?? t(`chg.state.${c.state}`))];
      default:
        if (c.state === 'direct') return [t('chg.step.inBranch'), day(c.asked)];
        if (c.state === 'applied') return [t('chg.step.yes'), `${note(c)}${c.applied?.at ? ` · ${day(c.applied.at)} ${time(c.applied.at)}` : ''}`];
        if (c.state === 'pending') return [t('chg.step.notYet'), note(c)];
        if (c.state === 'unapplied') return [t('chg.step.differs'), note(c)];
        if (c.state === 'merged') return [t('chg.step.unknown'), t(scope === 'platform' ? 'chg.step.unknownWhy.platform' : 'chg.step.unknownWhy')];
        return ['—', c.state === 'cancelled' ? '' : t('chg.step.afterApproval')];
    }
  };
  const stepLook: Record<StepState, { top: string; bg?: string; fg?: string }> = {
    done: { top: rq.positive },
    now: { top: rq.warning, bg: rq.warn.bg },
    bad: { top: rq.negative, bg: rq.neg.bg },
    skipped: { top: rq.negative },
    todo: { top: rq.border, fg: rq.muted },
  };
  const warning = (c: Change): [string, string] | undefined => {
    if (c.state === 'direct') return ['chg.warn.direct', 'chg.warn.directWhy'];
    if (c.same) return ['chg.warn.same', 'chg.warn.sameWhy'];
    return c.unreviewed && c.approvedBy ? ['chg.warn.unreviewed', 'chg.warn.unreviewedWhy'] : undefined;
  };

  return (
    <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
      {title}
      {error && <WarningPanel title={t('chg.unreadable')} message={error} />}
      {data.repos.filter(r => !r.ok).map(r => (
        <WarningPanel key={r.repo} severity="warning" title={t('chg.repoFailed', { repo: r.repo, error: r.error ?? '' })} />
      ))}
      {scope !== 'platform' && !data.argo && <WarningPanel severity="info" title={t('chg.noArgo')} />}
      {scope === 'platform' && data.host?.error && <WarningPanel severity="warning" title={t('chg.host.cannotFollow')} message={data.host.error} />}
      <Kpis
        items={[
          { label: t('chg.kpi.changes'), value: all.length, note: t('chg.kpi.changesNote', { days: data.days }) },
          { label: t('chg.kpi.open'), value: countOf(all, 'open'), note: t('chg.kpi.openNote') },
          { label: t('chg.kpi.done'), value: all.filter(isDone).length, note: scope === 'platform' ? t(data.host ? 'chg.kpi.doneNote.host' : 'chg.kpi.doneNote.platform', { n: confirmed }) : t('chg.kpi.doneNote', { n: confirmed }) },
          { label: t('chg.kpi.notApplied'), value: all.filter(notApplied).length, note: t('chg.kpi.notAppliedNote'), tone: all.some(notApplied) ? 'bad' : undefined },
          { label: t('chg.kpi.same'), value: countOf(all, 'same'), note: t('chg.kpi.sameNote'), tone: countOf(all, 'same') ? 'bad' : undefined },
          { label: t('chg.kpi.outside'), value: countOf(all, 'outside'), note: t('chg.kpi.outsideNote'), tone: countOf(all, 'outside') ? 'bad' : undefined },
        ]}
      />

      <Card title={t('chg.days.title', { days: data.days })} sub={t('chg.days.sub')}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          {([['done', rq.data], ['open', rq.warning], ['bad', rq.negative]] as const).map(([k, colour]) => (
            <Box key={k} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, fontSize: 12, color: 'text.secondary' }}>
              <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: colour }} />
              {t(`chg.days.${k}`)}
            </Box>
          ))}
        </Box>
        <Box role="img" aria-label={t('chg.days.label', { n: all.length, days: data.days })} sx={{ display: 'flex', alignItems: 'flex-end', gap: '3px', height: 72 }}>
          {days.map(d => {
            const n = d.done + d.open + d.bad;
            const part = (count: number, colour: string) => (count ? <Box sx={{ height: `${(count / most) * 100}%`, minHeight: 4, bgcolor: colour, borderRadius: '2px' }} /> : null);
            return (
              <Box key={d.date.toISOString()} title={t('chg.days.day', { date: d.date.toLocaleDateString(lang), n })} sx={{ flex: '1 1 0', minWidth: 3, height: '100%', display: 'flex', flexDirection: 'column-reverse', gap: '2px', bgcolor: d.weekend ? rq.raised : 'transparent', borderRadius: '2px' }}>
                {part(d.done, rq.data)}
                {part(d.open, rq.warning)}
                {part(d.bad, rq.negative)}
              </Box>
            );
          })}
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'text.secondary' }}>
          <span>{days[0]?.date.toLocaleDateString(lang, { day: 'numeric', month: 'long' })}</span>
          <span>{t('chg.days.today', { date: new Date().toLocaleDateString(lang, { day: 'numeric', month: 'long' }) })}</span>
        </Box>
      </Card>

      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
        <Seg label={t('chg.filter.label')} value={filter} onChange={restart(setFilter)} items={FILTERS.map(f => [f, t(`chg.filter.${f}`), countOf(all, f)])} />
        <TextField select size="small" value={kind} onChange={e => restart(setKind)(e.target.value)} SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': t('chg.kind.label') }} sx={{ minWidth: 190 }}>
          <MenuItem value="">{t('chg.kind.all')}</MenuItem>
          {kindsOf(all).map(k => (
            <MenuItem key={k} value={k}>
              {kindName(k)}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" type="search" value={text} onChange={e => restart(setText)(e.target.value)} placeholder={t('chg.search')} inputProps={{ 'aria-label': t('chg.search') }} sx={{ flex: '1 1 260px', maxWidth: 380 }} />
      </Box>

      <Card title={t(`chg.list.${scope}`, { cluster })} sub={t('chg.list.sub', { repos: data.repos.map(r => r.repo.split('/').pop()).join(' · ') })}>
        <Box>
          <Button variant="outlined" size="small" disabled={!rows.length} onClick={() => download(`changes-${scope}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows))}>
            {t('chg.export')}
          </Button>
        </Box>
        {rows.length === 0 ? (
          <Typography color="text.secondary">{t(all.length ? 'chg.list.none' : 'chg.list.empty')}</Typography>
        ) : (
          <>
            <Box sx={{ overflowX: 'auto' }}>
              <Table label={t(`chg.list.${scope}`, { cluster })} head={[t('chg.col.asked'), t('chg.col.change'), t('chg.col.kind'), t('chg.col.affects'), t('chg.col.askedBy'), t('chg.col.approvedBy'), t('chg.col.state')]}>
                {paged.map(c => {
                  const on = sel?.id === c.id;
                  return (
                    <Box
                      component="tr"
                      key={c.id}
                      tabIndex={0}
                      aria-selected={on}
                      onClick={() => setPicked(c.id)}
                      onKeyDown={(e: { key: string }) => e.key === 'Enter' && setPicked(c.id)}
                      sx={{ cursor: 'pointer', '& td': { bgcolor: on ? rq.active : undefined }, '& td:first-of-type': { boxShadow: on ? `inset 3px 0 0 ${rq.data}` : undefined }, '&:hover td': { bgcolor: on ? rq.active : rq.raised }, '&:focus-visible': { outline: `2px solid ${rq.data}`, outlineOffset: -2 } }}
                    >
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {day(c.asked)}
                        <Sub>{time(c.asked)}</Sub>
                      </td>
                      <td style={{ minWidth: 220 }}>
                        <Box sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{c.title}</Box>
                        <Sub>
                          <Id>{refOf(c)}</Id>
                        </Sub>
                      </td>
                      <td>
                        <Box sx={{ display: 'grid', gap: 0.5, justifyItems: 'start' }}>
                          {kindName(c.kind)}
                          <Pill tone={TYPE_TONE[c.type]}>{t(`chg.type.${c.type}`)}</Pill>
                        </Box>
                      </td>
                      <td style={{ overflowWrap: 'anywhere' }}>{c.affects.length ? names(c.affects) : '—'}</td>
                      <td>
                        <Box sx={{ fontWeight: 500 }}>{c.askedBy}</Box>
                        <Sub>{viaName(c)}</Sub>
                      </td>
                      <td>{approver(c)}</td>
                      <td>
                        {state(c)}
                        {note(c) && <Sub>{note(c)}</Sub>}
                      </td>
                    </Box>
                  );
                })}
              </Table>
            </Box>
            <TablePagination
              component="div"
              count={rows.length}
              page={first / size}
              rowsPerPage={size}
              rowsPerPageOptions={PAGE_SIZES}
              labelRowsPerPage={t('chg.rows')}
              sx={{ '& .MuiTablePagination-actions': { display: 'flex', flexShrink: 0 } }}
              onPageChange={(_e, p) => setPage(p)}
              onRowsPerPageChange={e => {
                setSize(Number(e.target.value));
                setPage(0);
              }}
            />
          </>
        )}
      </Card>

      {sel && (
        <Card title={sel.title} sub={`${refOf(sel)}${sel.affects.length ? ` · ${names(sel.affects)}` : ''}`}>
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
            <Pill tone={TYPE_TONE[sel.type]}>{t(`chg.type.${sel.type}`)}</Pill>
            {state(sel)}
          </Box>
          {warning(sel) && (
            <Box sx={{ bgcolor: rq.warn.bg, color: rq.warn.fg, borderRadius: '8px', px: 1.5, py: 1.25 }}>
              <b style={{ fontWeight: 600 }}>{t(warning(sel)![0])}</b> {t(warning(sel)![1])}
            </Box>
          )}
          <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', border: `1px solid ${rq.border}`, borderRadius: '8px', overflow: 'hidden' }}>
            {stepsOf(sel).map((s, i) => {
              const look = stepLook[s.state];
              const [main, why] = stepText(sel, s);
              return (
                <Box component="li" key={s.id} sx={{ px: 1.75, py: 1.25, display: 'grid', gap: 0.25, alignContent: 'start', borderTop: `3px solid ${look.top}`, borderLeft: `1px solid ${rq.border}`, ml: '-1px', bgcolor: look.bg, color: look.fg, minWidth: 0 }}>
                  <Typography variant="caption" color="text.secondary">
                    {i + 1} · {t(`chg.step.${s.id}`)}
                  </Typography>
                  <Box sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{main}</Box>
                  {why && <Sub>{why}</Sub>}
                </Box>
              );
            })}
          </Box>
          <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' } }}>
            <Facts
              items={[
                [t('chg.fact.kind'), kindName(sel.kind)],
                [t('chg.fact.type'), <span key="t">{t(`chg.type.${sel.type}`)} · <Box component="span" sx={{ color: 'text.secondary' }}>{t(`chg.type.${sel.type}.what`)}</Box></span>],
                [t('chg.fact.affects'), sel.affects.length ? sel.affects.join(', ') : '—'],
                [t('chg.fact.via'), viaName(sel)],
                [t('chg.fact.repo'), sel.repo],
                [t(sel.number ? 'chg.fact.pull' : 'chg.fact.commit'), <Link key="l" to={sel.url}>{sel.number ? t('chg.fact.open', { n: sel.number }) : t('chg.fact.openCommit', { sha: (sel.sha ?? '').slice(0, 7) })}</Link>],
              ]}
            />
            <Box sx={{ display: 'grid', gap: 0.75, alignContent: 'start', minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">
                {t('chg.files')} · {t('chg.files.count', { n: sel.changedFiles })} · +{sel.additions} −{sel.deletions}
              </Typography>
              {sel.files.slice(0, 12).map(f => (
                <Box key={f.path} sx={{ display: 'flex', gap: 1, alignItems: 'baseline', minWidth: 0 }}>
                  <Id>{f.path}</Id>
                  <Box component="span" sx={{ whiteSpace: 'nowrap', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                    <Box component="span" sx={{ color: rq.positive }}>+{f.additions}</Box> <Box component="span" sx={{ color: rq.negative }}>−{f.deletions}</Box>
                  </Box>
                </Box>
              ))}
              {sel.changedFiles > Math.min(sel.files.length, 12) && sel.files.length > 0 && <Sub>{t('chg.files.more', { n: sel.changedFiles - Math.min(sel.files.length, 12) })}</Sub>}
            </Box>
          </Box>
        </Card>
      )}

      <Card title={t('chg.others.title')} sub={t('chg.others.sub')}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))' }}>
          {(['platform', 'cluster', 'portal'] as Scope[]).map(s => (
            <Box key={s} sx={{ border: `1px solid ${s === scope ? rq.data : rq.border}`, boxShadow: s === scope ? `0 0 0 1px ${rq.data}` : undefined, borderRadius: '8px', p: 2, display: 'grid', gap: 0.75, alignContent: 'start' }}>
              <Typography variant="h6" component="h3">
                {t(`chg.others.${s}`)}
              </Typography>
              <Box>{t(`chg.others.${s}What`)}</Box>
              {s === scope ? <Sub>{t('chg.others.here')}</Sub> : <Link to={PATHS[s]}>{t('chg.others.open')}</Link>}
            </Box>
          ))}
        </Box>
      </Card>
    </Box>
  );
};
