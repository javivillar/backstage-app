import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { Fragment, type ReactNode } from 'react';
import { type Detections, type Edit, type Gateway, lineDiff, partId, type RouteRow, type Step, type Sync, type Weakening } from '../../gateways';
import { useI18n } from '../../i18n';
import { MONO, useRq } from '../../theme/consoleTheme';
import { choose, Section } from '../ui';
import type { Verdict } from './useGateway';

type T = (k: string, v?: Record<string, string | number>) => string;

/** A long name may be cut after its dots. */
const dotted = (text: ReactNode) => (typeof text === 'string' ? text.split(/(?<=\.)/).map((s, i) => <Fragment key={i}>{i > 0 && <wbr />}{s}</Fragment>) : text);

/** A route or the state as boxes in a row, one after another; one under another on a narrow screen. */
export type FlowNode = { title: ReactNode; text?: ReactNode; tone?: 'bad' | 'warn' | 'good' | 'off' | 'end' };
export const Flow = ({ nodes, label }: { nodes: FlowNode[]; label: string }) => {
  const rq = useRq();
  return (
    <Box component="ol" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: { xs: 1.75, md: 2.75 } }}>
      {nodes.map((n, i) => {
        const line = choose([[n.tone === 'bad', rq.negative], [n.tone === 'warn', rq.warning], [n.tone === 'good', rq.positive]], rq.border);
        return (
          <Box
            component="li"
            key={i}
            sx={{
              flex: '1 1 0', minWidth: 0, position: 'relative', px: 1.25, py: 1, borderRadius: '6px', border: `1px solid ${line}`, borderStyle: n.tone === 'off' ? 'dashed' : 'solid', bgcolor: n.tone === 'end' ? rq.active : rq.sheet,
              '&:not(:last-of-type)::after': { content: { xs: '"↓"', md: '"→"' }, position: 'absolute', color: rq.muted, lineHeight: 1, right: { md: -18 }, top: { xs: 'auto', md: 'calc(50% - 7px)' }, bottom: { xs: -14, md: 'auto' }, left: { xs: '50%', md: 'auto' } },
            }}
          >
            <Box sx={{ fontWeight: 500, overflowWrap: 'anywhere', color: n.tone === 'off' ? rq.muted : rq.ink }}>{n.title}</Box>
            {n.text && <Box sx={{ fontSize: 12, lineHeight: '16px', color: rq.muted, overflowWrap: 'anywhere' }}>{dotted(n.text)}</Box>}
          </Box>
        );
      })}
    </Box>
  );
};

/** One of a few values, as joined buttons. */
export const Choice = ({ label, options, value, onPick }: { label: string; options: Array<[string, ReactNode]>; value: string; onPick: (v: string) => void }) => {
  const rq = useRq();
  return (
    <Box role="group" aria-label={label} sx={{ display: 'inline-flex', flexWrap: 'wrap', border: `1px solid ${rq.control}`, borderRadius: '6px', overflow: 'hidden' }}>
      {options.map(([v, text], i) => (
        <Button key={v} size="small" aria-pressed={v === value} onClick={() => onPick(v)} sx={{ borderRadius: 0, minWidth: 0, px: 1.5, borderLeft: i ? `1px solid ${rq.control}` : 0, bgcolor: v === value ? rq.active : 'transparent', fontWeight: v === value ? 600 : 400 }}>
          {text}
        </Button>
      ))}
    </Box>
  );
};

export const Banner = ({ tone = 'info', children, alert }: { tone?: 'info' | 'warn' | 'neg'; children: ReactNode; alert?: boolean }) => {
  const c = useRq()[tone];
  return (
    <Box role={alert ? 'alert' : undefined} sx={{ bgcolor: c.bg, color: c.fg, borderRadius: '8px', px: 2, py: 1.25, mb: 2, overflowWrap: 'anywhere' }}>
      {children}
    </Box>
  );
};

/** true: right; false: wrong, it stops the form; null: something to know. */
export type Check = [state: boolean | null, text: ReactNode];
export const Checks = ({ list }: { list: Check[] }) => {
  const rq = useRq();
  const { t } = useI18n();
  return (
    <Box component="ul" aria-label={t('gw.checks')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.75 }}>
      {list.map(([ok, text], i) => (
        <Box component="li" key={i} data-check={String(ok)} sx={{ display: 'flex', gap: 1, overflowWrap: 'anywhere', color: ok === false ? rq.negative : rq.ink }}>
          <Box component="span" aria-hidden sx={{ flex: 'none', width: 14, textAlign: 'center', fontWeight: 600, color: choose([[ok === null, rq.warning], [ok, rq.positive]], rq.negative) }}>
            {choose([[ok === null, '!'], [ok, '✓']], '✕')}
          </Box>
          <Box component="span" sx={{ minWidth: 0 }}>{text}</Box>
        </Box>
      ))}
    </Box>
  );
};

/** The verdict of the backend over the files, as checks. */
export function verdictChecks(v: Verdict, t: T): Check[] {
  if (v.state === 'none') return [];
  if (v.state === 'checking') return [[null, t('gw.checking')]];
  if (v.state === 'failed') return [[false, t('gw.rulesUnread', { why: v.error ?? '' })]];
  const problems = Object.entries(v.answer?.problems ?? {}).flatMap(([part, l]) => l.map(p => `${part}: ${p}`));
  if (!problems.length) return [[true, t('gw.rulesOk')]];
  return [[false, t('gw.rulesBad')], ...problems.slice(0, 8).map((p): Check => [false, <span key={p} lang="en">{p}</span>])];
}

export const Diff = ({ before, after }: { before: string; after: string }) => {
  const rq = useRq();
  return (
    <Box component="pre" tabIndex={0} sx={{ m: 0, p: 1, fontFamily: MONO, fontSize: 12, lineHeight: '18px', bgcolor: rq.raised, borderRadius: '6px', overflow: 'auto', maxHeight: 520 }}>
      {lineDiff(before, after).map((l, i) => (
        <Box component="span" key={i} sx={{ display: 'block', whiteSpace: 'pre', width: 'max-content', minWidth: '100%', ...choose([[l.sign === '+', { bgcolor: rq.pos.bg, color: rq.pos.fg }], [l.sign === '-', { bgcolor: rq.neg.bg, color: rq.neg.fg }]], { color: rq.muted }) }}>
          {`${l.sign} ${l.text}`}
        </Box>
      ))}
    </Box>
  );
};
/** What changes in each file, with its path in git. */
export const Diffs = ({ g, before, after }: { g: Gateway; before: Record<string, string>; after: Record<string, string> }) => (
  <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
    {Object.entries(after).map(([part, text]) => (
      <Box key={part} sx={{ minWidth: 0 }}>
        <Typography variant="caption" sx={{ fontFamily: MONO, overflowWrap: 'anywhere' }}>{`configuration/gateways/${g.id}/${part}.json`}</Typography>
        <Diff before={before[part] ?? ''} after={text} />
      </Box>
    ))}
  </Box>
);

/** The form or the text on the left and what is said of it on the right; one under the other when it does not fit. */
export const Split = ({ children, side }: { children: ReactNode; side: ReactNode }) => (
  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 7fr) minmax(0, 5fr)' }, gap: { xs: 0, lg: 3 }, alignItems: 'start' }}>
    <Box sx={{ minWidth: 0 }}>{children}</Box>
    <Box sx={{ minWidth: 0 }}>{side}</Box>
  </Box>
);

export const partText = (g: Pick<Gateway, 'zone'>, part: string, t: T) => (part === 'zone' ? t('gw.wholeZone') : partId(g, part));

/** The plugins that have a name in words. */
const NAMED = ['limit-count', 'cors', 'redirect', 'response-rewrite', 'ua-restriction', 'uri-blocker', 'gzip', 'request-id', 'jwt-auth', 'consumer-restriction'];
export const pluginName = (plugin: string, t: T) => (NAMED.includes(plugin) ? t(`gw.p.n.${plugin}`) : plugin);

export function editText(g: Gateway, e: Edit, t: T): string {
  const part = partText(g, e.part, t);
  switch (e.k) {
    case 'route':
      return t(e.old ? 'gw.e.route-edit' : 'gw.e.route', { id: e.route.id, part });
    case 'route-del':
      return t('gw.e.route-del', { id: e.id, part });
    case 'source-add':
      return t('gw.e.source-add', { name: e.source.name, cidr: e.source.cidr, part });
    case 'source-del':
      return t('gw.e.source-del', { cidr: e.cidr, part });
    case 'mode':
      return t(`gw.e.mode-${e.mode}`, { id: e.id, part });
    case 'exception-add':
      return t('gw.e.exception-add', { rule: e.exception.rule, id: e.id, part });
    case 'exception-del':
      return t('gw.e.exception-del', { rule: e.rule, id: e.id, part });
    case 'client':
      return t(e.old ? 'gw.e.client-edit' : 'gw.e.client', { name: e.client.username, part });
    case 'client-del':
      return t('gw.e.client-del', { name: e.name, part });
    case 'plugin':
      return t(e.was ? 'gw.e.plugin-edit' : 'gw.e.plugin', { what: pluginName(e.plugin, t), at: e.id ? `${e.id} · ${part}` : t('gw.p.whole') });
    case 'plugin-del':
      return t('gw.e.plugin-del', { what: pluginName(e.plugin, t), at: e.id ? `${e.id} · ${part}` : t('gw.p.whole') });
    case 'restore':
      return t('gw.e.restore', { label: e.label });
    default:
      return t(`gw.e.${e.k}`, { part });
  }
}
export function weakText(g: Gateway, w: Weakening, t: T): string {
  const part = partText(g, w.part, t);
  if (w.kind === 'guard') return t('gw.weak.guard', { at: w.route ?? part, what: pluginName(w.plugin ?? '', t) });
  if (w.kind === 'looser') return t('gw.weak.looser', { at: w.client ?? w.route ?? part, what: pluginName(w.plugin ?? '', t) });
  return t(w.kind === 'paranoia' && w.route ? 'gw.weak.paranoiaRoute' : `gw.weak.${w.kind}`, { route: w.route ?? '', rule: w.rule ?? '', client: w.client ?? '', part });
}

/** The detections of a route in words: without data it says so, never "none". */
export function dayText(d: Detections | undefined, r: Pick<RouteRow, 'part' | 'route'>, t: T): string {
  if (!d?.known) return t('gw.d.none');
  const mine = d.totals.find(x => x.part === r.part && x.route === r.route.id);
  if (!mine?.requests) return t(d.atLeast ? 'gw.d.none' : 'gw.d.zero');
  return mine.blocked ? t('gw.d.blocked', { n: mine.blocked }) : t('gw.d.detected', { n: mine.requests });
}

const STEP: Record<Step, FlowNode['tone']> = { ok: 'good', wait: undefined, bad: 'bad', unknown: 'off' };
/** In git → published by the host → applied on the VM. */
export const SyncFlow = ({ g, s }: { g: Gateway; s: Sync }) => {
  const { t, lang } = useI18n();
  const at = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }) : '');
  const v = g.latest;
  const vm = s.report?.vm ?? g.vms[0]?.name;
  const bad = s.report?.waf === 'missing' ? t('gw.sync.vm.badWaf') : [t('gw.sync.vm.bad'), s.report?.detail].filter(Boolean).join(': ');
  return (
    <Box sx={{ mb: 2.5 }}>
      <Flow
        label={t('gw.applies')}
        nodes={[
          { title: t('gw.sync.git'), text: v ? <>{v.pull && <><Link to={v.pull.url}>#{v.pull.number}</Link> · </>}{at(v.at)}</> : t(v === null ? 'gw.sync.gitUnread' : 'gw.sync.noGit') },
          { title: t('gw.sync.host'), text: t(`gw.sync.host.${s.published}`), tone: STEP[s.published] },
          { title: vm ? t('gw.sync.vm', { vm }) : t('gw.sync.vmNone'), text: s.applied === 'bad' ? bad : t(`gw.sync.vm.${s.applied}`, { time: at(s.report?.at) }), tone: STEP[s.applied] },
        ]}
      />
    </Box>
  );
};

/** The frame of a form: its fields, what is checked, the change in the file, and Add. */
export const FormFrame = ({ title, sub, children, checks, before, after, g, ready, onAdd, onLeave }: { title: string; sub: string; children: ReactNode; checks: Check[]; g: Gateway; before: Record<string, string>; after: Record<string, string>; ready: boolean; onAdd: () => void; onLeave: () => void }) => {
  const { t } = useI18n();
  return (
    <Box component="form" noValidate aria-label={title} onSubmit={e => { e.preventDefault(); if (ready) onAdd(); }}>
      <Split
        side={
          <>
            <Section title={t('gw.checks')}>
              <Checks list={checks} />
              <Box sx={{ display: 'flex', gap: 1, mt: 2, mb: 1, flexWrap: 'wrap' }}>
                <Button type="submit" variant="contained" disabled={!ready}>
                  {t('gw.add')}
                </Button>
                <Button variant="outlined" onClick={onLeave}>
                  {t('gw.leave')}
                </Button>
              </Box>
              <Typography variant="caption" color="text.secondary">
                {t(ready ? 'gw.addWhy' : 'gw.fixWhy')}
              </Typography>
            </Section>
            {Object.keys(after).length > 0 && (
              <Section title={t('gw.preview')}>
                <Diffs g={g} before={before} after={after} />
              </Section>
            )}
          </>
        }
      >
        <Section title={title}>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {sub}
          </Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, alignItems: 'start', '& > .wide': { gridColumn: '1 / -1' } }}>{children}</Box>
        </Section>
      </Split>
    </Box>
  );
};
