import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import {
  authOf, changedTexts, type Detections, type Edit, exceptionsOf, type GwRoute, type GwSource, type GwUpstream, hostsOf, listOf, modeOf, pathsOf, placeOf, play, policyOf, prefixOf, type RouteRow, routesOf, suffixOf, textOf, validHost, validTarget, type WafMode,
} from '../../gateways';
import { useI18n } from '../../i18n';
import { useClusterGet } from '../../namespace';
import { MONO } from '../../theme/consoleTheme';
import { Table } from '../NetworkPage';
import { EmptyState, Id, Section } from '../ui';
import { Banner, type Check, FormFrame, partText, verdictChecks } from './parts';
import { Rule } from './tabs';
import { type Gw, useCheck } from './useGateway';

type P = { gw: Gw };

export const Field = ({ label, hint, value, onChange, options, wide, code, disabled, type }: { label: string; hint?: ReactNode; value: string; onChange: (v: string) => void; options?: Array<[string, string]>; wide?: boolean; code?: boolean; disabled?: boolean; type?: string }) => (
  <TextField
    className={wide || code ? 'wide' : undefined}
    size="small"
    fullWidth
    select={!!options}
    multiline={code}
    minRows={code ? 4 : undefined}
    type={type}
    label={label}
    helperText={hint}
    value={value}
    disabled={disabled}
    onChange={e => onChange(e.target.value)}
    autoComplete="off"
    InputLabelProps={type === 'date' ? { shrink: true } : undefined}
    inputProps={{ spellCheck: false, ...(code ? { style: { fontFamily: MONO, fontSize: 12, lineHeight: '18px' } } : {}) }}
  >
    {options?.map(([v, text]) => (
      <MenuItem key={v} value={v}>
        {text}
      </MenuItem>
    ))}
  </TextField>
);
export const Tick = ({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) => (
  <Box className="wide">
    <FormControlLabel control={<Checkbox size="small" checked={value} onChange={e => onChange(e.target.checked)} />} label={label} />
    <Typography variant="caption" color="text.secondary" component="div" sx={{ pl: 3.75, mt: -0.5 }}>
      {hint}
    </Typography>
  </Box>
);

/** The change a form would add: what it does to the files, and what the rules say of it. */
export function useCandidate(gw: Gw, edit: Edit | undefined, local: Check[]) {
  const { t } = useI18n();
  // the form shows the files as they were when it was opened: over another version it would undo what changed
  const [opened] = useState(() => gw.g.parts);
  const moved = [...new Set([...Object.keys(opened), ...Object.keys(gw.g.parts)])].some(p => opened[p]?.rev !== gw.g.parts[p]?.rev);
  const stops: Check[] = [
    ...(moved ? [[false, t('gw.k.moved')] as Check] : []),
    // over an outdated edit, a new one would carry its old values as if they were of today
    ...(gw.old.length ? [[false, t('gw.k.old')] as Check] : []),
    ...(edit && gw.broken.includes(edit.part) ? [[false, t('gw.k.broken')] as Check] : []),
  ];
  const ok = !!edit && !stops.length && local.every(c => c[0] !== false);
  const after = ok ? play(gw.g, gw.next, [edit]) : gw.next;
  const changed = changedTexts(gw.next, after);
  const verdict = useCheck(gw.g.id, ok ? changedTexts(gw.live, after) : {});
  // an edit that only takes back an earlier one leaves nothing to check
  const fine = verdict.state === 'none' || (verdict.state === 'done' && !Object.keys(verdict.answer?.problems ?? {}).length);
  return {
    checks: [...stops, ...local, ...verdictChecks(verdict, t)],
    before: Object.fromEntries(Object.keys(changed).map(p => [p, gw.next[p] ? textOf(gw.next[p]) : ''])),
    after: changed,
    ready: ok && fine && Object.keys(changed).length > 0,
  };
}
export const leave = (gw: Gw) => () => gw.go({});
export const enter = (gw: Gw, e: Edit | undefined) => () => {
  if (e) gw.add(e);
  gw.go({});
};
const modes = (t: (k: string) => string): Array<[string, string]> => [['DetectionOnly', t('gw.detects')], ['On', t('gw.blocks')]];
export const jsonObject = (text: string): Record<string, unknown> | undefined => {
  try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined;
  } catch {
    return undefined;
  }
};
export const Gone = ({ gw }: P) => {
  const { t } = useI18n();
  return (
    <Section>
      <EmptyState title={t('gw.gone')} action={<Button variant="outlined" onClick={leave(gw)}>{t('gw.back')}</Button>}>
        {t('gw.goneWhy')}
      </EmptyState>
    </Section>
  );
};
export const rowOf = (gw: Gw): RouteRow | undefined => routesOf(gw.next, gw.of ? [gw.of] : []).find(r => r.route.id === gw.id);

// ---- a route

type RouteForm = { part: string; app: string; node: string; host: string; uri: string; mode: 'inherit' | WafMode; auth: string; noAuth: string; clamav: boolean; login: boolean; name: string; id: string; plugins: string };
const LABEL = /^[a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?$/;
const isAuth = (p: string) => /-auth$/.test(p);

/** What a new route takes from its application: nobody has to write them, everybody can. */
function derived(gw: Gw, part: string, app: string): Pick<RouteForm, 'host' | 'id' | 'name'> {
  if (!app) return { host: '', id: '', name: '' };
  const api = gw.g.traffic === 'm2m' ? '-api' : '';
  const suffix = suffixOf(gw.g, gw.answer.domain);
  const used = routesOf(gw.next, Object.keys(gw.next)).flatMap(r => hostsOf(r.route));
  const plain = `${app}${api}.${suffix}`;
  return { id: `${app}${api}`, host: used.includes(plain) ? `${app}-${part}${api}.${suffix}` : plain, name: `${app[0].toUpperCase()}${app.slice(1)}${api ? ' API' : ''} of ${gw.g.zone}/${part === 'zone' ? gw.g.program : part}` };
}

export const RouteFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const m2m = g.traffic === 'm2m';
  const old = gw.id ? rowOf(gw) : undefined;
  const oldAuth = Object.fromEntries(Object.entries(old?.route.plugins ?? {}).filter(([p]) => m2m && isAuth(p)));
  const [f, setF] = useState<RouteForm>(() => {
    if (old) {
      const { route: r } = old;
      const rest = Object.fromEntries(Object.entries(r.plugins ?? {}).filter(([p]) => !(p in oldAuth)));
      return { part: old.part, app: '', node: '', host: hostsOf(r).join(', '), uri: pathsOf(r).join(', '), mode: r.refresquito?.waf?.mode ?? 'inherit', auth: authOf(r) ?? 'none', noAuth: r.refresquito?.no_auth_reason ?? '', clamav: !!r.refresquito?.clamav, login: false, name: r.name ?? '', id: r.id, plugins: JSON.stringify(rest, null, 2) };
    }
    return { part: gw.of || (g.programmes[0]?.name ?? 'zone'), app: '', node: '', host: '', uri: m2m ? '/api/*' : '/*', mode: 'DetectionOnly', auth: 'jwt-auth', noAuth: '', clamav: false, login: !m2m, name: '', id: '', plugins: m2m ? '{}' : JSON.stringify({ redirect: { http_to_https: true } }, null, 2) };
  });
  const set = (more: Partial<RouteForm>) => setF(x => ({ ...x, ...more }));
  const pick = (more: { part?: string; app?: string }) => setF(x => {
    const n = { ...x, ...more };
    return { ...n, ...derived(gw, n.part, n.app.trim()) };
  });
  const zone = f.part === 'zone';
  const app = f.app.trim();
  const suffix = suffixOf(g, gw.answer.domain);
  const oldHosts = old ? hostsOf(old.route) : [];
  const oldPaths = old ? pathsOf(old.route) : [];
  const [manyHosts, manyPaths] = [oldHosts.length > 1, oldPaths.length > 1];
  const hosts = manyHosts ? oldHosts : [f.host.trim()];
  const uri = f.uri.trim();
  const others = routesOf(gw.next, Object.keys(gw.next)).filter(r => !(old && r.part === old.part && r.route.id === old.route.id));
  // two routes of a file may share an address and a path when the method or the priority tells them apart
  const apart = (r: GwRoute) => {
    const [a, b] = [old?.route.methods, r.methods];
    return (Number(old?.route.priority) || 0) !== (Number(r.priority) || 0) || (Array.isArray(a) && Array.isArray(b) && !a.some(m => b.includes(m)));
  };
  const taken = others.some(r => hostsOf(r.route).some(h => hosts.includes(h)) && (r.part !== f.part || (pathsOf(r.route).includes(uri) && !apart(r.route))));
  const plugins = jsonObject(f.plugins);
  const target = g.programmes.find(p => p.name === f.part)?.target;
  const file = gw.next[f.part];
  const policy = policyOf(gw.next, f.part);
  const blocks = (f.mode === 'inherit' ? policy.mode : f.mode) === 'On';

  /** the destination of a new route: one of the file that goes to the same place, or its own under a free name */
  const destinationOf = (): GwUpstream => {
    const place = zone ? { pass_host: 'pass', nodes: { [f.node.trim()]: 1 } } : { pass_host: 'rewrite', upstream_host: `${app}.platform.${g.zone}.${f.part}.${gw.answer.domain ?? ''}`, nodes: { [`${target}:443`]: 1 } };
    const own: GwUpstream = { id: app, type: 'roundrobin', scheme: 'https', ...place };
    const has = listOf(file?.upstreams);
    for (let n = 2; has.some(u => u.id === own.id && placeOf(u) !== placeOf(own)); n++) own.id = `${app}-${n}`;
    return own;
  };
  const edit = (): Edit => {
    const upstream = old ? undefined : destinationOf();
    const own = { ...old?.route.refresquito };
    const waf = { ...own.waf };
    if (f.mode === 'inherit') delete waf.mode;
    else waf.mode = f.mode;
    if (Object.keys(waf).length) own.waf = waf;
    else delete own.waf;
    if (f.clamav) own.clamav = true;
    else delete own.clamav;
    if (m2m && f.auth === 'none') own.no_auth_reason = f.noAuth.trim();
    else delete own.no_auth_reason;
    const identity = f.auth in oldAuth ? oldAuth : { [f.auth]: {} };
    // what the form does not know of the route stays as it is
    const route: GwRoute = { ...old?.route, id: f.id.trim(), name: f.name.trim(), hosts, uri, upstream_id: old ? old.route.upstream_id : upstream?.id, plugins: { ...plugins, ...(m2m && f.auth !== 'none' ? identity : {}) } };
    if (!route.name) delete route.name;
    if (!route.upstream_id) delete route.upstream_id;
    if (manyPaths) {
      delete route.uri;
      if (old?.route.uri) route.uri = old.route.uri;
    } else delete route.uris;
    if (Object.keys(own).length) route.refresquito = own;
    else delete route.refresquito;
    return { k: 'route', part: f.part, rev: gw.rev(f.part), old: old?.route.id, route, upstream, ...(f.login && !old && !m2m && !zone ? { login: app } : {}) };
  };
  const checks: Check[] = [
    ...(old ? [] : [[LABEL.test(app) && (!zone || /^[0-9a-fA-F:.[\]]+:\d{1,5}$/.test(f.node.trim())), t('gw.k.app')] as Check]),
    ...(old || zone ? [] : [[!!target, t('gw.k.target', { part: partText(g, f.part, t) })] as Check]),
    [hosts.every(h => validHost(h, suffix)), t('gw.k.host', { suffix })],
    [!taken, t(taken ? 'gw.k.taken' : 'gw.k.free')],
    ...(manyPaths ? [] : [[/^\/\S*$/.test(uri), t('gw.k.uri')] as Check]),
    [/^[a-zA-Z0-9-]{1,50}$/.test(f.id.trim()) && !others.some(r => r.part === f.part && r.route.id === f.id.trim()), t('gw.k.id')],
    [!!plugins, t('gw.k.plugins')],
    ...(m2m && f.auth === 'none' ? [[f.noAuth.trim().length > 3, t('gw.k.noAuth')] as Check] : []),
    ...(m2m && f.auth !== 'none' && !listOf(file?.consumers as object[] | undefined).length ? [[null, t('gw.k.noClient')] as Check] : []),
    ...(listOf(file?.sources).length ? [] : [[null, t('gw.k.noNetwork')] as Check]),
    ...(blocks ? [[null, t('gw.k.large', { kb: policy.body_kb })] as Check] : []),
    ...(blocks && old && modeOf(gw.next, old.part, old.route) !== 'On' ? [[null, t('gw.k.unseen')] as Check] : []),
  ];
  const e = edit();
  const c = useCandidate(gw, e, checks);
  if (gw.id && !old) return <Gone gw={gw} />;
  const inherited: [string, string] = ['inherit', t('gw.fr.inherit', { mode: t(policy.mode === 'On' ? 'gw.blocks' : 'gw.detects').toLowerCase() })];
  const auths = [...new Set([...Object.keys(oldAuth), 'jwt-auth', 'key-auth'])];
  return (
    <FormFrame g={g} title={old ? t('gw.fr.titleEdit', { id: old.route.id }) : t('gw.fr.title')} sub={t(`gw.fr.${g.traffic}`)} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      {!old && <Field label={t('gw.programme')} hint={t('gw.fr.partHint')} value={f.part} onChange={part => pick({ part })} options={[...g.programmes.map((p): [string, string] => [p.name, `${g.zone}/${p.name}`]), ['zone', t('gw.wholeZone')]]} />}
      {!old && <Field label={t(zone ? 'gw.fr.component' : 'gw.fr.app')} hint={t(zone ? 'gw.fr.componentHint' : 'gw.fr.appHint')} value={f.app} onChange={v => pick({ app: v })} />}
      {!old && zone && <Field wide label={t('gw.fr.node')} hint={t('gw.fr.nodeHint', { nets: g.components.join(', ') || '—' })} value={f.node} onChange={node => set({ node })} />}
      <Field wide label={t('gw.r.address')} hint={t(manyHosts ? 'gw.fr.many' : 'gw.fr.hostHint')} disabled={manyHosts} value={f.host} onChange={host => set({ host })} />
      <Field label={t('gw.fr.uri')} hint={t(manyPaths ? 'gw.fr.many' : 'gw.fr.uriHint')} disabled={manyPaths} value={f.uri} onChange={v => set({ uri: v })} />
      <Field label="Coraza" hint={t('gw.fr.modeHint')} value={f.mode} onChange={v => set({ mode: v as RouteForm['mode'] })} options={[...modes(t), inherited]} />
      {m2m && <Field label={t('gw.fr.auth')} hint={t('gw.fr.authHint')} value={f.auth} onChange={auth => set({ auth })} options={[...auths.map((a): [string, string] => [a, a === 'jwt-auth' ? t('gw.n.jwt') : a]), ['none', t('gw.n.noAuth')]]} />}
      {m2m && f.auth === 'none' && <Field label={t('gw.fr.noAuth')} hint={t('gw.fr.noAuthHint')} value={f.noAuth} onChange={noAuth => set({ noAuth })} />}
      <Tick label={t('gw.fr.clamav')} hint={t('gw.fr.clamavHint')} value={f.clamav} onChange={clamav => set({ clamav })} />
      {!old && !m2m && !zone && <Tick label={t('gw.fr.login')} hint={t('gw.fr.loginHint')} value={f.login} onChange={login => set({ login })} />}
      <Typography className="wide" variant="h6" component="h3">{t('gw.advanced')}</Typography>
      <Field label={t('gw.fr.name')} hint={t('gw.fr.nameHint')} value={f.name} onChange={name => set({ name })} />
      <Field label={t('gw.fr.id')} hint={t('gw.fr.idHint')} value={f.id} onChange={id => set({ id })} />
      <Field code label={t('gw.fr.plugins')} hint={t('gw.fr.pluginsHint', { example: '{"limit-count": {"count": 100, "time_window": 60, "key": "remote_addr"}}' })} value={f.plugins} onChange={v => set({ plugins: v })} />
    </FormFrame>
  );
};

// ---- a network

export const SourceFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const part = gw.of || (g.programmes[0]?.name ?? 'zone');
  const [f, setF] = useState<GwSource>({ name: '', cidr: '', origin: 'local', sftp: false });
  const set = (more: Partial<GwSource>) => setF(x => ({ ...x, ...more }));
  const cidr = f.cidr.trim();
  const net = prefixOf(cidr);
  const least = net?.v6 ? 16 : 8;
  const checks: Check[] = [
    [/^[A-Za-z0-9 ._-]{1,60}$/.test(f.name.trim()) && !!f.name.trim(), t('gw.k.name')],
    [!!net, t('gw.k.cidr')],
    [!net || net.bits >= least, t('gw.k.wide', { n: least })],
    [!listOf(gw.next[part]?.sources).some(s => s.cidr === cidr), t('gw.k.repeated')],
    ...(net && !net.v6 && net.bits < 24 && net.bits >= 8 ? [[null, t('gw.k.many', { n: 2 ** (32 - net.bits) })] as Check] : []),
    ...(f.origin === 'tunnel' ? [[null, t('gw.k.tunnel')] as Check] : []),
  ];
  const e: Edit = { k: 'source-add', part, rev: gw.rev(part), source: { name: f.name.trim(), origin: f.origin, cidr, ...(f.sftp ? { sftp: true } : {}) } };
  const c = useCandidate(gw, e, checks);
  return (
    <FormFrame g={g} title={t('gw.fs.title', { part: partText(g, part, t) })} sub={t('gw.fs.sub')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      <Field label={t('gw.fs.name')} hint={t('gw.fs.nameHint')} value={f.name} onChange={name => set({ name })} />
      <Field label={t('gw.a.addresses')} hint={t('gw.fs.cidrHint')} value={f.cidr} onChange={v => set({ cidr: v })} />
      <Field label={t('gw.a.by')} value={f.origin} onChange={v => set({ origin: v as GwSource['origin'] })} options={[['local', t('gw.a.local')], ['tunnel', t('gw.a.tunnel')]]} />
      {g.traffic === 'm2m' && <Tick label={t('gw.fs.sftp')} hint={t('gw.fs.sftpHint')} value={!!f.sftp} onChange={sftp => set({ sftp })} />}
    </FormFrame>
  );
};

// ---- the policy of a file

const between = (v: string, a: number, b: number) => /^\d{1,6}$/.test(v) && Number(v) >= a && Number(v) <= b;
export const PolicyFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const part = gw.of || 'zone';
  const [now] = useState(() => policyOf(gw.next, part));
  const [f, setF] = useState({ mode: now.mode as string, paranoia: String(now.paranoia), body: String(now.body_kb), args: String(now.max_args) });
  const set = (more: Partial<typeof f>) => setF(x => ({ ...x, ...more }));
  const checks: Check[] = [
    [between(f.body, 1, 25600), t('gw.k.body')],
    [between(f.args, 1, 10000), t('gw.k.args')],
    ...(f.mode === 'On' ? [[null, t('gw.k.large', { kb: f.body })] as Check] : []),
    ...(f.mode === 'On' && now.mode !== 'On' ? [[null, t('gw.k.unseen')] as Check] : []),
    ...(Number(f.body) > 4096 ? [[null, t('gw.k.memory')] as Check] : []),
  ];
  // only what changes here is written: the rest goes on as the zone says
  const said = { mode: f.mode as WafMode, paranoia: Number(f.paranoia), body_kb: Number(f.body), max_args: Number(f.args) };
  const changes = Object.entries(said).filter(([k, v]) => v !== now[k as keyof typeof now]);
  const e: Edit | undefined = changes.length ? { k: 'waf', part, rev: gw.rev(part), waf: { ...gw.next[part]?.waf, ...Object.fromEntries(changes) } } : undefined;
  const c = useCandidate(gw, e, checks);
  return (
    <FormFrame g={g} title={t('gw.c.policy', { part: partText(g, part, t) })} sub={t(part === 'zone' ? 'gw.fw.subZone' : 'gw.fw.sub')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      <Field label={t('gw.c.default')} value={f.mode} onChange={mode => set({ mode })} options={modes(t)} />
      <Field label={t('gw.c.paranoia')} hint={t('gw.fw.paranoiaHint')} value={f.paranoia} onChange={paranoia => set({ paranoia })} options={['1', '2', '3', '4'].map(n => [n, n])} />
      <Field label={t('gw.fw.body')} hint={t('gw.fw.range', { a: 1, b: 25600 })} value={f.body} onChange={body => set({ body })} />
      <Field label={t('gw.fw.args')} hint={t('gw.fw.range', { a: 1, b: 10000 })} value={f.args} onChange={args => set({ args })} />
    </FormFrame>
  );
};

// ---- an exception

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
export const ExceptionFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const rows = routesOf(gw.next, Object.keys(gw.next));
  const [f, setF] = useState({ route: `${gw.of}/${gw.id}`, rule: gw.rule, target: gw.target, until: inDays(90), reason: '' });
  const set = (more: Partial<typeof f>) => setF(x => ({ ...x, ...more }));
  const row = rows.find(r => `${r.part}/${r.route.id}` === f.route);
  const [rule, target, reason] = [f.rule.trim(), f.target.trim(), f.reason.trim()];
  const checks: Check[] = [
    [/^9\d{5}$/.test(rule), t('gw.k.rule')],
    [validTarget(target), t('gw.k.place')],
    [reason.length > 3 && reason.length <= 200, t('gw.k.reason')],
    [/^\d{4}-\d\d-\d\d$/.test(f.until) && f.until > inDays(0), t('gw.k.date')],
    [!row || !exceptionsOf(row.route).some(x => x.rule === Number(rule) && (x.target ?? '') === target), t('gw.k.newException')],
    [null, t('gw.k.lowers')],
  ];
  const e: Edit | undefined = row && { k: 'exception-add', part: row.part, rev: gw.rev(row.part), id: row.route.id, exception: { rule: Number(rule), target, reason, until: f.until } };
  const c = useCandidate(gw, e, checks);
  if (!row) return <Gone gw={gw} />;
  return (
    <FormFrame g={g} title={t('gw.c.newException')} sub={t('gw.fx.sub')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      <Field wide label={t('gw.r.route')} value={f.route} onChange={route => set({ route })} options={rows.map(r => [`${r.part}/${r.route.id}`, `${r.route.id} (${partText(g, r.part, t)})`])} />
      <Field label={t('gw.c.rule')} hint={t('gw.fx.ruleHint')} value={f.rule} onChange={v => set({ rule: v })} />
      <Field label={t('gw.c.where')} hint={t('gw.fx.targetHint')} value={f.target} onChange={v => set({ target: v })} />
      <Field label={t('gw.c.until')} hint={t('gw.fx.untilHint')} type="date" value={f.until} onChange={until => set({ until })} />
      <Field wide label={t('gw.c.reason')} hint={t('gw.fx.reasonHint')} value={f.reason} onChange={v => set({ reason: v })} />
    </FormFrame>
  );
};

// ---- start blocking: what would have been refused, first

export const BlockFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const row = rowOf(gw);
  const { data, loading } = useClusterGet<Detections>(`/infra/gateways/${encodeURIComponent(gw.g.id)}/detections?days=7`, 0);
  const [seen, setSeen] = useState(false);
  const policy = policyOf(gw.next, gw.of);
  const e: Edit | undefined = row && { k: 'mode', part: row.part, rev: gw.rev(row.part), id: row.route.id, mode: 'On' };
  const checks: Check[] = [[seen, t('gw.fb.ok')], [null, t('gw.k.large', { kb: policy.body_kb })]];
  const c = useCandidate(gw, e, checks);
  if (!row || modeOf(gw.next, row.part, row.route) === 'On') return <Gone gw={gw} />;
  const { id } = row.route;
  const found = data?.known ? data.rows.filter(d => d.part === row.part && d.route === id && !exceptionsOf(row.route).some(x => x.rule === d.rule && (!x.target || x.target === d.target))) : [];
  // one request may be in several rules: never more than the ones of the route
  const all = data?.known ? data.totals.find(x => x.part === row.part && x.route === id)?.requests ?? 0 : 0;
  const would = Math.min(all, found.reduce((n, d) => n + d.count, 0));
  const why = data?.known === false ? t(`gw.c.noData.${data.why}`) : t('gw.fb.quiet');
  return (
    <FormFrame g={gw.g} title={t('gw.c.blockId', { id })} sub={t('gw.fb.sub')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      <Box className="wide">
        {found.length > 0 && (
          <>
            <Typography variant="h6" component="h3">{t('gw.fb.would', { n: would })}</Typography>
            <Table
              head={[t('gw.c.rule'), t('gw.c.where'), t('gw.c.requests'), t('gw.r.actions')]}
              rows={found.map(d => [
                <Rule key="r" d={d} />,
                <Id key="w">{d.target || '—'}</Id>,
                d.count,
                <Button key="a" size="small" onClick={() => gw.go({ do: 'exception', of: row.part, id, rule: String(d.rule), target: d.target })}>
                  {t('gw.c.makeException')}
                </Button>,
              ])}
            />
          </>
        )}
        {data?.known && data.atLeast && <Typography color="text.secondary" sx={{ my: 1 }}>{t('gw.c.atLeast')}</Typography>}
        {!loading && !found.length && <Banner tone="warn"><b>{t('gw.fb.unknown')}.</b> {why}</Banner>}
      </Box>
      <Tick label={t('gw.fb.ok')} hint={t('gw.fb.okHint')} value={seen} onChange={setSeen} />
    </FormFrame>
  );
};
