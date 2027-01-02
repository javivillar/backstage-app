import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ChangeEvent, useState } from 'react';
import { authOf, destination, type Detection, type Detections, exceptionsOf, type GwFile, hostsOf, listOf, modeOf, parseFile, partId, pathsOf, policyOf, type RouteRow, routesOf, textOf, type Version } from '../../gateways';
import { useI18n } from '../../i18n';
import { useClusterGet } from '../../namespace';
import { MONO, useRq } from '../../theme/consoleTheme';
import { Table } from '../NetworkPage';
import { EmptyState, Facts, Id, Pill, Row, Section } from '../ui';
import { type Check, Checks, Choice, dayText, Diff, Flow, type FlowNode, partText, Split, verdictChecks } from './parts';
import { type Gw, useCheck, useGatewaysApi } from './useGateway';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type P = { gw: Gw };
type Seen = P & { day?: Detections };

const isNew = (gw: Gw, r: RouteRow) => !same(listOf(gw.live[r.part]?.routes).find(x => x.id === r.route.id), r.route);
export const NewPill = () => {
  const { t } = useI18n();
  return <Pill tone="info">{t('gw.new')}</Pill>;
};
const ModePill = ({ gw, r }: P & { r: RouteRow }) => {
  const { t } = useI18n();
  const on = modeOf(gw.next, r.part, r.route) === 'On';
  return <Pill tone={on ? 'pos' : 'warn'}>{t(on ? 'gw.blocks' : 'gw.detects')}</Pill>;
};

const RouteActions = ({ gw, r }: P & { r: RouteRow }) => {
  const { t } = useI18n();
  const { id } = r.route;
  if (!gw.can) return null;
  return (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
      <Button size="small" aria-label={t('gw.r.editId', { id })} onClick={() => gw.go({ do: 'route', of: r.part, id })}>
        {t('gw.r.edit')}
      </Button>
      <Button size="small" color="error" aria-label={t('gw.r.removeId', { id })} onClick={() => gw.add({ k: 'route-del', part: r.part, rev: gw.rev(r.part), id })}>
        {t('gw.r.remove')}
      </Button>
    </Box>
  );
};

/** One route as the path a request follows: who enters, address, identity (M2M), Coraza, ClamAV, destination. */
const RouteFlow = ({ gw, r, day }: Seen & { r: RouteRow }) => {
  const { t } = useI18n();
  const rq = useRq();
  const { g } = gw;
  const { route, file, part } = r;
  const sources = listOf(file.sources);
  const on = modeOf(gw.next, part, route) === 'On';
  const auth = authOf(route);
  const exceptions = exceptionsOf(route).length;
  const nodes: FlowNode[] = [
    { title: t('gw.n.who'), text: sources.length ? sources.map(s => s.name).join(', ') : t('gw.n.nobody'), tone: sources.length ? undefined : 'bad' },
    { title: pathsOf(route).join(' · ') || '—', text: hostsOf(route).join(', ') },
    ...(g.traffic === 'm2m' ? [{ title: t('gw.n.identity'), text: auth === 'jwt-auth' ? t('gw.n.jwt') : auth ?? t('gw.n.noAuth'), tone: auth ? undefined : 'off' } as FlowNode] : []),
    { title: t(on ? 'gw.n.blocks' : 'gw.n.detects'), text: [dayText(day, r, t), exceptions ? t('gw.n.exceptions', { n: exceptions }) : ''].filter(Boolean).join(' · '), tone: on ? 'good' : 'warn' },
    { title: 'ClamAV', text: t(route.refresquito?.clamav ? 'gw.n.scans' : 'gw.n.noScan'), tone: route.refresquito?.clamav ? undefined : 'off' },
    { title: partId(g, part === 'zone' ? g.program : part), text: destination(file, route) ?? '—', tone: 'end' },
  ];
  return (
    <Box component="article" aria-label={route.id} sx={{ py: 2, '& + &': { borderTop: `1px solid ${rq.rule}` } }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1.25 }}>
        <Typography component="h3" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{route.id}</Typography>
        <Pill>{part === 'zone' ? t('gw.zone') : partId(g, part)}</Pill>
        {isNew(gw, r) && <NewPill />}
        <Box sx={{ ml: 'auto' }}>
          <RouteActions gw={gw} r={r} />
        </Box>
      </Box>
      <Flow nodes={nodes} label={route.id} />
    </Box>
  );
};

export const RoutesTab = ({ gw, day }: Seen) => {
  const { t } = useI18n();
  const [view, setView] = useState('path');
  const rows = routesOf(gw.next, gw.parts);
  const none = gw.part === 'all' ? t('gw.r.noneAll') : t('gw.r.none', { part: partText(gw.g, gw.part, t) });
  return (
    <Section
      title={t('gw.tab.routes')}
      action={
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Choice label={t('gw.view')} options={[['path', t('gw.path')], ['table', t('gw.table')]]} value={view} onPick={setView} />
          {gw.can && (
            <Button variant="contained" size="small" onClick={() => gw.go({ do: 'route', of: gw.part === 'all' ? '' : gw.part })}>
              {t('gw.r.add')}
            </Button>
          )}
        </Box>
      }
    >
      {!rows.length && <EmptyState title={none}>{t(gw.part === 'zone' ? 'gw.r.noneZone' : 'gw.r.noneWhy')}</EmptyState>}
      {view === 'path' && rows.map(r => <RouteFlow key={`${r.part}/${r.route.id}`} gw={gw} r={r} day={day} />)}
      {view === 'table' && rows.length > 0 && (
        <Table
          head={[t('gw.r.route'), t('gw.programme'), t('gw.r.address'), 'Coraza', 'ClamAV', t('gw.r.day'), t('gw.r.destination'), t('gw.r.actions')]}
          rows={rows.map(r => [
            <Box key="r" sx={{ display: 'grid', gap: 0.5, justifyItems: 'start' }}><b>{r.route.id}</b>{isNew(gw, r) && <NewPill />}</Box>,
            r.part === 'zone' ? t('gw.zone') : r.part,
            <Id key="h">{`${hostsOf(r.route).join(', ')} ${pathsOf(r.route).join(' · ')}`}</Id>,
            <ModePill key="m" gw={gw} r={r} />,
            t(r.route.refresquito?.clamav ? 'gw.yes' : 'gw.no'),
            dayText(day, r, t),
            <Id key="d">{destination(r.file, r.route) ?? '—'}</Id>,
            <RouteActions key="a" gw={gw} r={r} />,
          ])}
        />
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>
        {t('gw.r.fixed')}
      </Typography>
    </Section>
  );
};

export const AccessTab = ({ gw }: P) => {
  const { t } = useI18n();
  const m2m = gw.g.traffic === 'm2m';
  // the zone has networks of its own only when it is asked for, or it has some
  const parts = gw.parts.filter(p => p !== 'zone' || gw.part === 'zone' || listOf(gw.next.zone?.sources).length);
  return (
    <>
      {parts.map(part => {
        const sources = listOf(gw.next[part]?.sources);
        const live = listOf(gw.live[part]?.sources);
        return (
          <Section
            key={part}
            title={partText(gw.g, part, t)}
            action={gw.can && (
              <Button size="small" variant="outlined" aria-label={t('gw.a.addTo', { part: partText(gw.g, part, t) })} onClick={() => gw.go({ do: 'source', of: part })}>
                {t('gw.a.add')}
              </Button>
            )}
          >
            {!sources.length && <EmptyState title={t('gw.a.nobody')}>{t('gw.a.nobodyWhy')}</EmptyState>}
            {sources.length > 0 && (
              <Table
                head={[t('gw.a.network'), t('gw.a.addresses'), t('gw.a.by'), ...(m2m ? ['SFTP'] : []), ...(gw.can ? [t('gw.r.actions')] : [])]}
                rows={sources.map(s => [
                  <Box key="n" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}><b>{s.name}</b>{!live.some(x => same(x, s)) && <NewPill />}</Box>,
                  <Id key="c">{s.cidr}</Id>,
                  t(s.origin === 'tunnel' ? 'gw.a.tunnel' : 'gw.a.local'),
                  ...(m2m ? [t(s.sftp ? 'gw.yes' : 'gw.no')] : []),
                  ...(gw.can
                    ? [
                        <Button key="d" size="small" color="error" aria-label={t('gw.r.removeId', { id: s.name })} onClick={() => gw.add({ k: 'source-del', part, rev: gw.rev(part), cidr: s.cidr })}>
                          {t('gw.r.remove')}
                        </Button>,
                      ]
                    : []),
                ])}
              />
            )}
          </Section>
        );
      })}
      <Typography variant="caption" color="text.secondary" component="p">
        {t('gw.a.why')}
      </Typography>
    </>
  );
};

/** A detection: the rule in its own words, with its number. */
export const Rule = ({ d }: { d: Pick<Detection, 'rule' | 'message'> }) => (
  <span>
    <span lang="en">{d.message || d.rule}</span>
    <Typography variant="caption" color="text.secondary" component="div">{d.rule}</Typography>
  </span>
);

const DetectionsCard = ({ gw, day }: Seen) => {
  const { t } = useI18n();
  const rq = useRq();
  const rows = routesOf(gw.next, gw.parts);
  const list = day?.known ? day.rows.flatMap(d => rows.filter(r => r.part === d.part && r.route.id === d.route).map(r => ({ d, r }))).sort((a, b) => b.d.count - a.d.count) : [];
  const most = Math.max(1, ...list.map(x => x.d.count));
  return (
    <Section title={t('gw.c.detections')} meta={day?.known ? t('gw.c.fromWazuh') : undefined}>
      {!day?.known && <EmptyState title={t('gw.c.noData')}>{day && t(`gw.c.noData.${day.why}`)}</EmptyState>}
      {day?.known && !list.length && !day.atLeast && <Typography color="text.secondary">{t('gw.c.noDetections')}</Typography>}
      {day?.known && day.atLeast && <Typography color="text.secondary" sx={{ mb: 1 }}>{t('gw.c.atLeast')}</Typography>}
      {list.length > 0 && (
        <Table
          head={[t('gw.c.rule'), t('gw.r.route'), t('gw.c.where'), t('gw.c.requests'), ...(gw.can ? [t('gw.r.actions')] : [])]}
          rows={list.map(({ d, r }) => [
            <Rule key="r" d={d} />,
            d.route,
            <Id key="w">{d.target || '—'}</Id>,
            <Box key="n" sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Box aria-hidden sx={{ width: 80, height: 6, borderRadius: 3, bgcolor: rq.rule }}><Box sx={{ width: `${(d.count / most) * 100}%`, height: '100%', borderRadius: 3, bgcolor: rq.data }} /></Box>
              {d.count}
            </Box>,
            ...(gw.can
              ? [
                  exceptionsOf(r.route).some(e => e.rule === d.rule && (!e.target || e.target === d.target)) ? (
                    <Pill key="e">{t('gw.c.hasException')}</Pill>
                  ) : (
                    <Button key="e" size="small" onClick={() => gw.go({ do: 'exception', of: r.part, id: d.route, rule: String(d.rule), target: d.target })}>
                      {t('gw.c.makeException')}
                    </Button>
                  ),
                ]
              : []),
          ])}
        />
      )}
    </Section>
  );
};

export const CorazaTab = ({ gw, day }: Seen) => {
  const { t, lang } = useI18n();
  const rows = routesOf(gw.next, gw.parts);
  const exceptions = rows.flatMap(r => exceptionsOf(r.route).map(e => ({ r, e })));
  const today = new Date().toISOString().slice(0, 10);
  const until = (d?: string) => {
    if (!d) return '—';
    const date = new Date(`${d}T12:00:00Z`).toLocaleDateString(lang);
    return d <= today ? <Pill tone="neg">{t('gw.c.overdue', { date })}</Pill> : date;
  };
  return (
    <>
      <Section title={t('gw.c.byRoute')}>
        {!rows.length && <Typography color="text.secondary">{t('gw.c.noRoutes')}</Typography>}
        {rows.length > 0 && (
          <Table
            head={[t('gw.r.route'), t('gw.programme'), t('gw.c.now'), t('gw.r.day'), ...(gw.can ? [t('gw.r.actions')] : [])]}
            rows={rows.map(r => {
              const on = modeOf(gw.next, r.part, r.route) === 'On';
              const { id } = r.route;
              return [
                <b key="r">{id}</b>,
                r.part === 'zone' ? t('gw.zone') : r.part,
                <Box key="m" sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                  <ModePill gw={gw} r={r} />
                  {!r.route.refresquito?.waf?.mode && <Typography variant="caption" color="text.secondary">{t('gw.c.inherited')}</Typography>}
                </Box>,
                dayText(day, r, t),
                ...(gw.can
                  ? [
                      on ? (
                        <Button key="a" size="small" aria-label={t('gw.c.detectId', { id })} onClick={() => gw.add({ k: 'mode', part: r.part, rev: gw.rev(r.part), id, mode: 'DetectionOnly' })}>
                          {t('gw.c.detect')}
                        </Button>
                      ) : (
                        <Button key="a" size="small" variant="outlined" aria-label={t('gw.c.blockId', { id })} onClick={() => gw.go({ do: 'block', of: r.part, id })}>
                          {t('gw.c.block')}
                        </Button>
                      ),
                    ]
                  : []),
              ];
            })}
          />
        )}
      </Section>
      <DetectionsCard gw={gw} day={day} />
      <Section
        title={t('gw.c.exceptions')}
        action={gw.can && rows.length > 0 && (
          <Button size="small" variant="outlined" onClick={() => gw.go({ do: 'exception', of: rows[0].part, id: rows[0].route.id })}>
            {t('gw.c.newException')}
          </Button>
        )}
      >
        {!exceptions.length && <Typography color="text.secondary">{t('gw.c.noExceptions')}</Typography>}
        {exceptions.length > 0 && (
          <Table
            head={[t('gw.c.rule'), t('gw.r.route'), t('gw.c.where'), t('gw.c.reason'), t('gw.c.until'), ...(gw.can ? [t('gw.r.actions')] : [])]}
            rows={exceptions.map(({ r, e }) => [
              <b key="r">{e.rule}</b>,
              r.route.id,
              e.target ? <Id key="w">{e.target}</Id> : t('gw.c.whole'),
              <Box key="y" sx={{ overflowWrap: 'anywhere' }}>{e.reason}</Box>,
              until(e.until),
              ...(gw.can
                ? [
                    <Button key="d" size="small" color="error" aria-label={t('gw.r.removeId', { id: `${e.rule} ${e.target ?? ''}`.trim() })} onClick={() => gw.add({ k: 'exception-del', part: r.part, rev: gw.rev(r.part), id: r.route.id, rule: e.rule, target: e.target })}>
                      {t('gw.r.remove')}
                    </Button>,
                  ]
                : []),
            ])}
          />
        )}
      </Section>
      <Row spans={[6, 6]}>
        {gw.parts.filter(p => gw.next[p]).map(part => {
          const w = policyOf(gw.next, part);
          return (
            <Section
              key={part}
              title={t('gw.c.policy', { part: partText(gw.g, part, t) })}
              meta={part !== 'zone' && !gw.next[part].waf ? t('gw.c.fromZone') : undefined}
              action={gw.can && (
                <Button size="small" aria-label={t('gw.c.changeOf', { part: partText(gw.g, part, t) })} onClick={() => gw.go({ do: 'waf', of: part })}>
                  {t('gw.c.change')}
                </Button>
              )}
            >
              <Facts items={[[t('gw.c.default'), t(w.mode === 'On' ? 'gw.blocks' : 'gw.detects')], [t('gw.c.paranoia'), t('gw.f.ofN', { n: w.paranoia, total: 4 })], [t('gw.c.body'), `${w.body_kb} KB`], [t('gw.c.args'), w.max_args]]} />
            </Section>
          );
        })}
      </Row>
    </>
  );
};

/** The text of one file, to edit it whole; base: what it starts from. */
const FileEditor = ({ gw, part, base }: P & { part: string; base: string }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [text, setText] = useState(base);
  const file = parseFile(text);
  const changed = file ? !same(file, parseFile(base)) : text !== base;
  // the text itself is checked: a repeated key would be lost in what JavaScript reads
  const verdict = useCheck(gw.g.id, changed && file ? { ...gw.texts, [part]: text } : {});
  const checks: Check[] = [...(gw.old.length ? [[false, t('gw.k.old')] as Check] : []), [!!file, t('gw.file.json')], ...verdictChecks(verdict, t)];
  const ready = !gw.old.length && !!file && changed && verdict.state === 'done' && !Object.keys(verdict.answer?.problems ?? {}).length;
  return (
    <Split
      side={
        <>
          <Section title={t('gw.checks')}>
            <Checks list={checks} />
            {gw.can && (
              <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
                <Button variant="contained" disabled={!ready} onClick={() => gw.add({ k: 'file', part, rev: gw.rev(part), file: file as GwFile })}>
                  {t('gw.add')}
                </Button>
                <Button variant="outlined" disabled={text === base} onClick={() => setText(base)}>
                  {t('gw.file.reset')}
                </Button>
              </Box>
            )}
            {!changed && <Typography variant="caption" color="text.secondary" component="p">{t('gw.file.same')}</Typography>}
          </Section>
          {file && changed && (
            <Section title={t('gw.preview')}>
              <Diff before={base} after={textOf(file)} />
            </Section>
          )}
        </>
      }
    >
      <Section title={partText(gw.g, part, t)} meta={<Id>{`${gw.g.id}/${part}.json`}</Id>}>
        <Typography component="label" htmlFor="gw-file" sx={{ fontWeight: 500, display: 'block' }}>{t('gw.file.label')}</Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0 }}>{t('gw.file.why')}</Typography>
        <Box
          component="textarea"
          id="gw-file"
          value={text}
          readOnly={!gw.can}
          spellCheck={false}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)}
          sx={{ width: '100%', minHeight: 520, p: 1.5, fontFamily: MONO, fontSize: 12, lineHeight: '18px', color: rq.ink, bgcolor: rq.sheet, border: `1px solid ${rq.control}`, borderRadius: '6px', resize: 'vertical', whiteSpace: 'pre', '&:focus-visible': { outline: `2px solid ${rq.data}` } }}
        />
      </Section>
    </Split>
  );
};

export const FileTab = ({ gw }: P) => {
  const { t } = useI18n();
  const all = [...gw.g.programmes.map(p => p.name), 'zone'];
  const part = gw.part === 'all' ? all.find(p => p in gw.g.parts) ?? all[0] : gw.part;
  const now = gw.next[part];
  // a file that is not JSON is shown as it is; one that is not there, empty
  const base = now ? textOf(now) : gw.g.parts[part]?.text ?? textOf({ zone: gw.g.zone, program: gw.g.program, traffic: gw.g.traffic, part, sources: [] });
  return (
    <>
      {gw.part === 'all' && (
        <Box sx={{ mb: 2 }}>
          <Choice label={t('gw.tab.file')} options={all.map(p => [p, p === 'zone' ? t('gw.zone') : p])} value={part} onPick={p => gw.go({ part: p })} />
        </Box>
      )}
      <FileEditor key={`${part} ${base}`} gw={gw} part={part} base={base} />
    </>
  );
};

export const HistoryTab = ({ gw }: P) => {
  const { t, lang } = useI18n();
  const ask = useGatewaysApi();
  const { data, error, loading } = useClusterGet<{ versions: Version[] }>(`/infra/gateways/${encodeURIComponent(gw.g.id)}/history`, 0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const label = (v: Version) => (v.pull ? `#${v.pull.number}` : v.sha.slice(0, 7));
  const back = async (v: Version) => {
    setBusy(true);
    setFailed(undefined);
    try {
      const { files } = await ask<{ files: Record<string, string> }>(`/${encodeURIComponent(gw.g.id)}/history/${v.sha}`);
      const read = Object.entries(files).map(([p, text]) => [p, parseFile(text)] as const);
      const bad = read.find(([, f]) => !f);
      if (bad) throw new Error(`${bad[0]}.json`);
      gw.add({ k: 'restore', part: 'zone', rev: gw.rev('zone'), files: Object.fromEntries(read) as Record<string, GwFile>, label: label(v), revs: Object.fromEntries(Object.entries(gw.g.parts).map(([p, x]) => [p, x.rev])) });
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const versions = data?.versions ?? [];
  return (
    <Section title={t('gw.h.title')}>
      {error && <Typography color="error" role="alert">{error}</Typography>}
      {failed && <Typography color="error" role="alert">{t('gw.h.failed', { why: failed })}</Typography>}
      {!loading && !error && !versions.length && <Typography color="text.secondary">{t('gw.h.none')}</Typography>}
      {versions.length > 0 && (
        <Table
          head={[t('gw.h.change'), t('gw.h.what'), t('gw.h.when'), t('gw.r.actions')]}
          rows={versions.map((v, i) => [
            v.pull ? <Link key="n" to={v.pull.url}>{label(v)}</Link> : <Id key="n">{label(v)}</Id>,
            <Box key="t" lang="en" sx={{ overflowWrap: 'anywhere' }}>{v.title}</Box>,
            v.at ? new Date(v.at).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }) : '—',
            i === 0 ? <Pill key="a" tone="pos">{t('gw.h.inUse')}</Pill> : gw.can && (
              <Button key="a" size="small" disabled={busy} aria-label={t('gw.h.backTo', { label: label(v) })} onClick={() => back(v)}>
                {t('gw.h.back')}
              </Button>
            ),
          ])}
        />
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0 }}>{t('gw.h.why')}</Typography>
    </Section>
  );
};
