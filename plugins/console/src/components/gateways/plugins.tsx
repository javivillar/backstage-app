import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { authOf, clientsOf, type Edit, entersIn, globalRules, type GwRoute, hostsOf, listOf, partId, pathsOf, pluginOf, pluginsOf, routesOf, suffixOf } from '../../gateways';
import { addressOf, type Conf, corsRefused, formOf, LIMIT_KEYS, partsOfText, PLUGIN_FORMS, type Values, WINDOWS } from '../../gatewayPlugins';
import { useI18n } from '../../i18n';
import { Table } from '../NetworkPage';
import { EmptyState, Id, Section } from '../ui';
import { enter, Field, Gone, jsonObject, leave, Tick, useCandidate } from './forms';
import { type Check, FormFrame, partText, pluginName } from './parts';
import { NewPill } from './tabs';
import type { Gw } from './useGateway';

type P = { gw: Gw };
type T = (k: string, v?: Record<string, string | number>) => string;
/** they say who enters: each has its own place to be changed */
const isIdentity = (plugin: string) => /-auth$/.test(plugin) || plugin === 'consumer-restriction';

/** The configuration in words, or as it is when the form of the plugin cannot show it. */
function valueText(plugin: string, conf: Conf, t: T): ReactNode {
  if (plugin === 'jwt-auth') return t('gw.p.token');
  if (plugin === 'consumer-restriction') return listOf([conf]).flatMap(c => (Array.isArray(c.whitelist) ? c.whitelist : [])).join(', ') || t('gw.cl.nowhere');
  const v = formOf(plugin, conf);
  switch (v && plugin) {
    case 'limit-count':
      return t('gw.p.limit', { n: String(v!.count), every: t(`gw.p.every.${v!.win}`), by: t(`gw.p.by.${v!.key}`) });
    case 'cors':
      return String(v!.org);
    case 'redirect':
      return v!.how === 'https' ? t('gw.p.https') : String(v!.uri);
    case 'response-rewrite':
      return `${v!.hn}: ${v!.hv}`;
    case 'ua-restriction':
    case 'uri-blocker':
      return String(v!.ls);
    case 'gzip':
      return t('gw.yes');
    default:
      return <Id>{JSON.stringify(conf)}</Id>;
  }
}

const Name = ({ plugin, fresh }: { plugin: string; fresh: boolean }) => {
  const { t } = useI18n();
  const name = pluginName(plugin, t);
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}><b>{name}</b>{fresh && <NewPill />}</Box>
      {name !== plugin && <Typography variant="caption" color="text.secondary">{plugin}</Typography>}
    </Box>
  );
};

/** id: the route; without it, the whole gateway */
const Actions = ({ gw, part, id, plugin }: P & { part: string; id?: string; plugin: string }) => {
  const { t } = useI18n();
  const about = { what: pluginName(plugin, t), at: id ?? t('gw.p.whole') };
  const edit = () => {
    if (plugin === 'consumer-restriction') gw.go({ tab: 'clients' });
    else if (isIdentity(plugin)) gw.go({ do: 'route', of: part, id });
    else gw.go({ do: 'plugin', of: part, id, rule: plugin });
  };
  return (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
      <Button size="small" aria-label={t('gw.p.editOf', about)} onClick={edit}>{t('gw.r.edit')}</Button>
      {!isIdentity(plugin) && <Button size="small" color="error" aria-label={t('gw.p.removeOf', about)} onClick={() => gw.add({ k: 'plugin-del', part, rev: gw.rev(part), id, plugin })}>{t('gw.r.remove')}</Button>}
    </Box>
  );
};

/** The clients a limit of a route does not reach: APISIX puts the one of the client in its place. */
const withOwnLimit = (gw: Gw, part: string, id: string | undefined, plugin: string) => {
  if (!id || !/^limit-/.test(plugin)) return [];
  return clientsOf(gw.next[part]).filter(c => plugin in pluginsOf(c) && entersIn(gw.next[part], c.username).includes(id)).map(c => c.username);
};

export const PluginsTab = ({ gw }: P) => {
  const { t } = useI18n();
  const routes = routesOf(gw.next, gw.parts);
  const rows = routes.flatMap(r => Object.entries(pluginsOf(r.route)).map(([plugin, conf]) => ({ part: r.part, id: r.route.id, plugin, conf: (conf ?? {}) as Conf })));
  const whole = globalRules(gw.next.zone).flatMap(r => Object.entries(pluginsOf(r)).map(([plugin, conf]) => ({ plugin, conf: (conf ?? {}) as Conf })));
  const fresh = (part: string, id: string | undefined, plugin: string, conf: Conf) => JSON.stringify(pluginOf(gw.live[part], id, plugin)) !== JSON.stringify(conf);
  const actions = gw.can ? [t('gw.r.actions')] : [];
  return (
    <>
      <Section
        title={t('gw.p.each')}
        action={gw.can && routes.length > 0 && <Button size="small" variant="contained" onClick={() => gw.go({ do: 'plugin', of: routes[0].part })}>{t('gw.p.addRoute')}</Button>}
      >
        {!rows.length && <EmptyState title={t('gw.p.none')} />}
        {rows.length > 0 && (
          <Table
            head={[t('gw.p.what'), t('gw.r.route'), t('gw.programme'), t('gw.p.value'), ...actions]}
            rows={rows.map(r => [
              <Name key="n" plugin={r.plugin} fresh={fresh(r.part, r.id, r.plugin, r.conf)} />, r.id, r.part === 'zone' ? t('gw.zone') : partId(gw.g, r.part),
              <Box key="v" sx={{ overflowWrap: 'anywhere' }}>
                {valueText(r.plugin, r.conf, t)}
                {withOwnLimit(gw, r.part, r.id, r.plugin).length > 0 && <Typography variant="caption" color="text.secondary" component="div">{t('gw.k.ownLimit', { names: withOwnLimit(gw, r.part, r.id, r.plugin).join(', ') })}</Typography>}
              </Box>,
              ...(gw.can ? [<Actions key="a" gw={gw} {...r} />] : []),
            ])}
          />
        )}
      </Section>
      {gw.parts.includes('zone') && (
        <Section
          title={t('gw.p.all')}
          action={gw.can && <Button size="small" variant="outlined" onClick={() => gw.go({ do: 'plugin', of: 'zone', target: 'whole' })}>{t('gw.p.addAll')}</Button>}
        >
          {!whole.length && <Typography color="text.secondary">{t('gw.p.noneAll')}</Typography>}
          {whole.length > 0 && (
            <Table
              head={[t('gw.p.what'), t('gw.p.value'), ...actions]}
              rows={whole.map(r => [
                <Name key="n" plugin={r.plugin} fresh={fresh('zone', undefined, r.plugin, r.conf)} />,
                <Box key="v" sx={{ overflowWrap: 'anywhere' }}>{valueText(r.plugin, r.conf, t)}</Box>,
                ...(gw.can ? [<Actions key="a" gw={gw} part="zone" plugin={r.plugin} />] : []),
              ])}
            />
          )}
        </Section>
      )}
      <Typography variant="caption" color="text.secondary" component="p">{t('gw.p.fixed')}</Typography>
    </>
  );
};

const OTHER = 'other';
const SITE = /^(\*|https:\/\/[a-z0-9.-]+(:\d+)?)$/;
const METHODS = /^(\*{1,2}|[A-Z]+(,[A-Z]+)*)$/;
/** the ones that break the answer or the connection, or belong to the application */
const FIXED_HEADER = /^(content-|transfer-|connection$|set-cookie$|upgrade$)/i;
const NOT_GLOBAL = ['traffic-split', 'proxy-cache', 'graphql-proxy-cache'];

/** Whether a redirect ends in the same route, or for the whole gateway in any of its addresses: it would never end. */
function loops(uri: string, route: GwRoute | undefined, suffix: string): boolean {
  const m = /^https?:\/\/([^/:?#]+)(?::\d+)?([^?#]*)/.exec(uri);
  const [host, path] = m ? [m[1].toLowerCase(), m[2] || '/'] : ['', uri.replace(/[?#].*$/, '')];
  if (!route) return !host || host.endsWith(`.${suffix}`);
  if (host && !hostsOf(route).includes(host)) return false;
  return pathsOf(route).some(p => (p.endsWith('*') ? path.startsWith(p.slice(0, -1)) : p === path));
}

function checksOf(plugin: string, v: Values, where: { route?: GwRoute; suffix: string }, t: T): Check[] {
  const s = (k: string) => String(v[k] ?? '').trim();
  switch (plugin) {
    case 'limit-count':
      return [[/^[1-9]\d{0,6}$/.test(s('count')), t('gw.k.count')]];
    case 'cors':
      return [
        [partsOfText(v.org).every(x => SITE.test(x)), t('gw.k.sites')],
        [METHODS.test(partsOfText(v.met).join(',')), t('gw.k.methods')],
        [!(v.cred && (/\*/.test(s('org')) || s('met') === '*')), t('gw.k.openSession')],
      ];
    case 'redirect': {
      if (v.how === 'https') return [];
      const good = /^(\/(?!\/)|https:\/\/[^\s/])\S*$/.test(s('uri'));
      return [[good, t('gw.k.destination')], ...(good ? [[!loops(s('uri'), where.route, where.suffix), t('gw.k.loop')] as Check] : [])];
    }
    case 'response-rewrite':
      return [[/^[A-Za-z0-9-]{1,64}$/.test(s('hn')) && !FIXED_HEADER.test(s('hn')), t('gw.k.header')], [!!s('hv'), t('gw.k.headerValue')]];
    case 'ua-restriction':
      return [[partsOfText(v.ls).every(Boolean), t('gw.k.agents')], [null, t('gw.k.agentsWeak')]];
    case 'uri-blocker':
      return [[partsOfText(v.ls).every(x => /^\/[^\s/*][^\s*]*$/.test(addressOf(x))), t('gw.k.paths')]];
    default:
      return [];
  }
}

const PluginFields = ({ plugin, v, set, clients }: { plugin: string; v: Values; set: (more: Values) => void; clients: boolean }) => {
  const { t } = useI18n();
  const text = (k: string, label: string, hint?: string, wide?: boolean) => <Field wide={wide} label={t(label)} hint={hint && t(hint)} value={String(v[k] ?? '')} onChange={x => set({ [k]: x })} />;
  switch (plugin) {
    case 'limit-count':
      return (
        <>
          {text('count', 'gw.fp.count', 'gw.fp.countHint')}
          <Field label={t('gw.fp.window')} value={String(v.win)} onChange={win => set({ win })} options={WINDOWS.map(w => [w, t(`gw.fp.w.${w}`)])} />
          <Field label={t('gw.fp.by')} hint={t('gw.fp.byHint')} value={String(v.key)} onChange={key => set({ key })} options={LIMIT_KEYS.filter(k => k === 'remote_addr' || clients || k === v.key).map(k => [k, t(`gw.fp.by.${k}`)])} />
        </>
      );
    case 'cors':
      return (
        <>
          {text('org', 'gw.fp.sites', 'gw.fp.sitesHint', true)}
          {text('met', 'gw.fp.methods', 'gw.fp.methodsHint')}
          <Tick label={t('gw.fp.session')} hint={t('gw.fp.sessionHint')} value={v.cred === true} onChange={cred => set({ cred })} />
        </>
      );
    case 'redirect':
      return (
        <>
          <Field label={t('gw.fp.redirect')} value={String(v.how)} onChange={how => set({ how })} options={[['https', t('gw.p.https')], ['uri', t('gw.fp.toUri')]]} />
          {v.how === 'uri' && text('uri', 'gw.fp.uri', 'gw.fp.uriHint')}
        </>
      );
    case 'response-rewrite':
      return <>{text('hn', 'gw.fp.header', 'gw.fp.headerHint')}{text('hv', 'gw.fp.headerValue')}</>;
    case 'ua-restriction':
      return text('ls', 'gw.fp.agents', 'gw.fp.agentsHint', true);
    case 'uri-blocker':
      return text('ls', 'gw.fp.paths', 'gw.fp.pathsHint', true);
    default:
      return <Typography className="wide" color="text.secondary">{t('gw.fp.gzip')}</Typography>;
  }
};

/** A plugin of a route (of + id, rule: the plugin) or of the whole gateway (of zone without a route). */
export const PluginFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const whole = gw.of === 'zone' && !gw.id && (gw.target === 'whole' || !!gw.rule);
  const editing = gw.rule;
  const routes = routesOf(gw.next, gw.parts);
  const was = editing ? pluginOf(gw.next[gw.of], whole ? undefined : gw.id, editing) : undefined;
  const others = (gw.answer.plugins ?? []).filter(p => !PLUGIN_FORMS[p] && !isIdentity(p) && !(whole && NOT_GLOBAL.includes(p)));
  const [f, setF] = useState(() => {
    const shown = was && formOf(editing, was);
    const json = was && !shown;
    const first = (gw.id && `${gw.of}/${gw.id}`) || (routes[0] && `${routes[0].part}/${routes[0].route.id}`) || '';
    return { what: json ? OTHER : editing || 'limit-count', route: first, other: json ? editing : others.find(p => p === 'request-id') ?? others[0] ?? '', text: json ? JSON.stringify(was, null, 2) : '{}', values: shown ?? PLUGIN_FORMS['limit-count'].start };
  });
  const row = whole ? undefined : routes.find(r => `${r.part}/${r.route.id}` === f.route);
  const inJson = f.what === OTHER;
  const plugin = inJson ? f.other : f.what;
  const part = whole ? 'zone' : row?.part ?? '';
  const id = whole ? undefined : row?.route.id;
  const json = jsonObject(f.text);
  const taken = !editing && !!pluginOf(gw.next[part], id, plugin);
  const conf = inJson ? json : PLUGIN_FORMS[plugin]?.write(f.values, was);
  const own = withOwnLimit(gw, part, id, plugin);
  const checks: Check[] = [
    ...(inJson ? [[!!json && !!plugin, t('gw.k.json')] as Check] : checksOf(plugin, f.values, { route: row?.route, suffix: suffixOf(g, gw.answer.domain) }, t)),
    ...(plugin === 'cors' && conf && corsRefused(conf) ? [[false, t('gw.k.corsJson')] as Check] : []),
    ...(own.length ? [[null, t('gw.k.ownLimit', { names: own.join(', ') })] as Check] : []),
    ...(editing ? [] : [[!taken, t('gw.k.already')] as Check]),
    ...(whole ? [[null, t('gw.k.everyProgramme')] as Check] : []),
  ];
  const e: Edit | undefined = conf && (whole || row) ? { k: 'plugin', part, rev: gw.rev(part), id, plugin, conf, ...(editing ? { was: true } : {}) } : undefined;
  const c = useCandidate(gw, e, checks);
  if ((editing && !was) || (!whole && !row)) return <Gone gw={gw} />;
  const title = t(whole ? 'gw.p.addAll' : 'gw.p.addRoute');
  return (
    <FormFrame g={g} title={editing ? t('gw.fp.edit', { what: pluginName(editing, t) }) : title} sub={t(whole ? 'gw.fp.subAll' : 'gw.fp.subRoute')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      {!editing && (
        <Field
          label={t('gw.p.what')}
          hint={inJson ? undefined : plugin}
          value={f.what}
          onChange={what => setF(x => ({ ...x, what, values: PLUGIN_FORMS[what]?.start ?? {} }))}
          options={[...Object.keys(PLUGIN_FORMS).map((p): [string, string] => [p, pluginName(p, t)]), ...(others.length ? [[OTHER, t('gw.fp.other')] as [string, string]] : [])]}
        />
      )}
      {!editing && !whole && <Field label={t('gw.r.route')} value={f.route} onChange={route => setF(x => ({ ...x, route }))} options={routes.map(r => [`${r.part}/${r.route.id}`, `${r.route.id} (${partText(g, r.part, t)})`])} />}
      {inJson && !editing && <Field label="Plugin" hint={t('gw.fp.pluginHint')} value={f.other} onChange={other => setF(x => ({ ...x, other }))} options={others.map(p => [p, p])} />}
      {inJson && <Field code label={t('gw.fp.json')} hint={t('gw.fp.jsonHint')} value={f.text} onChange={v => setF(x => ({ ...x, text: v }))} />}
      {!inJson && <PluginFields plugin={plugin} v={f.values} set={more => setF(x => ({ ...x, values: { ...x.values, ...more } }))} clients={!whole && !!row && !!authOf(row.route)} />}
    </FormFrame>
  );
};
