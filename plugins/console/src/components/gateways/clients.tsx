import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { aloneIn, asksWho, clientsOf, type Edit, entersIn, GATEWAYS, type GwClient, hostsOf, isKeycloak, partId, partsOf, pathsOf } from '../../gateways';
import { keyKind, tidyKey } from '../../gatewayPlugins';
import { useI18n } from '../../i18n';
import { useClusterGet } from '../../namespace';
import { useRq } from '../../theme/consoleTheme';
import { Table } from '../NetworkPage';
import { EmptyState, Facts, Id, Pill, Section } from '../ui';
import { enter, Field, Gone, leave, Tick, useCandidate } from './forms';
import { type Check, FormFrame, partText } from './parts';
import { NewPill } from './tabs';
import type { Gw } from './useGateway';

type P = { gw: Gw };
type RealmKey = { issuer: string; key?: string; why?: 'unreachable' | 'invalid' };
type Jwt = { key?: string; algorithm?: string; public_key?: string };
type Limit = { count?: unknown; time_window?: unknown };

const jwtOf = (c: GwClient) => c.plugins?.['jwt-auth'] as Jwt | undefined;
const limitOf = (c: GwClient) => c.plugins?.['limit-count'] as Limit | undefined;
/** The limit as requests per minute; '' without one, undefined when it is another kind of limit. */
const perMinute = (c?: GwClient): string | undefined => {
  const l = c && limitOf(c);
  if (!l) return '';
  return l.time_window === 60 && typeof l.count === 'number' ? String(l.count) : undefined;
};
const bare = (pem?: unknown) => String(pem ?? '').replace(/\s/g, '');
const useKeys = (gw: Gw) => useClusterGet<{ keys: Record<string, RealmKey> }>(gw.g.traffic === 'm2m' ? `/infra/gateways/${encodeURIComponent(gw.g.id)}/keys` : undefined, 300_000);

const ClientsCard = ({ gw, part }: P & { part: string }) => {
  const { t } = useI18n();
  const file = gw.next[part];
  const clients = clientsOf(file);
  const routes = asksWho(file).length;
  const live = clientsOf(gw.live[part]);
  const where = (c: GwClient) => {
    const ids = entersIn(file, c.username);
    if (!ids.length) return <Pill tone="warn">{t('gw.cl.nowhere')}</Pill>;
    return ids.length === routes ? t('gw.cl.every') : ids.join(', ');
  };
  const how = (c: GwClient) => {
    if (isKeycloak(c)) return t('gw.cl.keycloak', { part: partId(gw.g, part) });
    const jwt = jwtOf(c);
    return jwt ? `${t('gw.cl.own')} · ${jwt.algorithm ?? ''}` : t('gw.cl.other');
  };
  const limit = (c: GwClient) => {
    const n = perMinute(c);
    if (n === undefined) return t('gw.cl.otherLimit');
    return n ? t('gw.cl.perMinute', { n }) : t('gw.cl.noLimit');
  };
  const actions = (c: GwClient) => {
    const only = aloneIn(file, c.username, []);
    return (
      <Box key="a" sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
        {jwtOf(c) && <Button size="small" aria-label={t('gw.r.editId', { id: c.username })} onClick={() => gw.go({ do: 'client', of: part, id: c.username })}>{t('gw.r.edit')}</Button>}
        <Button size="small" color="error" disabled={only.length > 0} aria-label={t('gw.r.removeId', { id: c.username })} onClick={() => gw.add({ k: 'client-del', part, rev: gw.rev(part), name: c.username })}>
          {t('gw.r.remove')}
        </Button>
        {only.length > 0 && <Typography variant="caption" color="text.secondary">{t('gw.cl.only', { routes: only.join(', ') })}</Typography>}
      </Box>
    );
  };
  return (
    <Section
      title={partText(gw.g, part, t)}
      action={gw.can && part !== 'zone' && (
        <Button size="small" variant="contained" aria-label={`${t('gw.cl.add')}: ${partId(gw.g, part)}`} onClick={() => gw.go({ do: 'client', of: part })}>{t('gw.cl.add')}</Button>
      )}
    >
      {!clients.length && <EmptyState title={t('gw.cl.none')}>{t('gw.cl.noneWhy')}</EmptyState>}
      {clients.length > 0 && (
        <Table
          head={[t('gw.cl.client'), t('gw.cl.how'), t('gw.cl.enters'), t('gw.cl.limit'), ...(gw.can ? [t('gw.r.actions')] : [])]}
          rows={clients.map(c => [
            <Box key="n" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}><b>{c.username}</b>{!live.some(x => JSON.stringify(x) === JSON.stringify(c)) && <NewPill />}</Box>,
            how(c), where(c), limit(c),
            ...(gw.can ? [actions(c)] : []),
          ])}
        />
      )}
    </Section>
  );
};

/** The public key of each Keycloak, against the one the gateway has. */
const KeysCard = ({ gw, parts }: P & { parts: string[] }) => {
  const { t } = useI18n();
  const { data, error } = useKeys(gw);
  const state = (part: string) => {
    const mine = clientsOf(gw.next[part]).filter(isKeycloak);
    if (!mine.length) return t('gw.cl.key.none');
    const realm = data?.keys[part];
    if (!data && !error) return t('gw.cl.key.asking');
    if (!realm?.key) return <Pill tone="warn">{t(realm?.why === 'invalid' ? 'gw.cl.key.invalid' : 'gw.cl.key.unread')}</Pill>;
    if (mine.every(c => bare(jwtOf(c)?.public_key) === bare(realm.key))) return <Pill tone="pos">{t('gw.cl.key.same')}</Pill>;
    return (
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Pill tone="neg">{t('gw.cl.key.differs')}</Pill>
        {gw.can && (
          <Button size="small" variant="outlined" aria-label={t('gw.cl.setKeyOf', { part: partId(gw.g, part) })} onClick={() => gw.add({ k: 'client-key', part, rev: gw.rev(part), key: realm.key! })}>
            {t('gw.cl.setKey')}
          </Button>
        )}
      </Box>
    );
  };
  return (
    <Section title={t('gw.cl.keys')}>
      <Table
        head={[t('gw.programme'), 'Keycloak', t('gw.cl.key')]}
        rows={parts.map(part => [<b key="p">{partId(gw.g, part)}</b>, <Id key="i">{`iam.${gw.g.zone}.${part}.${gw.answer.domain ?? ''}`}</Id>, <span key="s">{state(part)}</span>])}
      />
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>{t('gw.cl.keysWhy')}</Typography>
    </Section>
  );
};

export const ClientsTab = ({ gw }: P) => {
  const { t } = useI18n();
  const navigate = useNavigate();
  if (gw.g.traffic === 'u2m') {
    return (
      <Section>
        <EmptyState title={t('gw.cl.people')} action={<Button variant="outlined" onClick={() => navigate(`${GATEWAYS}/${gw.g.zone}-${gw.g.program}-m2m?tab=clients`)}>{t('gw.cl.toM2m')}</Button>}>
          {t('gw.cl.peopleWhy')}
        </EmptyState>
      </Section>
    );
  }
  const programmes = gw.parts.filter(p => p !== 'zone');
  // clients written by hand in the file of the zone are shown too
  const parts = gw.parts.filter(p => p !== 'zone' || clientsOf(gw.next.zone).length);
  if (!parts.length) return <Section><EmptyState title={t('gw.cl.zone')}>{t('gw.cl.zoneWhy')}</EmptyState></Section>;
  return (
    <>
      {parts.map(part => <ClientsCard key={part} gw={gw} part={part} />)}
      {programmes.length > 0 && <KeysCard gw={gw} parts={programmes} />}
    </>
  );
};

const KindCard = ({ title, why, on, onPick }: { title: string; why: string; on: boolean; onPick: () => void }) => {
  const rq = useRq();
  return (
    <Box
      component="button"
      type="button"
      aria-pressed={on}
      onClick={onPick}
      sx={{ textAlign: 'left', font: 'inherit', color: rq.ink, cursor: 'pointer', p: 1.5, borderRadius: '6px', border: `1px solid ${on ? rq.data : rq.control}`, boxShadow: on ? `inset 0 0 0 1px ${rq.data}` : 'none', bgcolor: on ? rq.raised : rq.sheet, '&:focus-visible': { outline: `2px solid ${rq.data}`, outlineOffset: 2 } }}
    >
      <Box sx={{ fontWeight: 600 }}>{title}</Box>
      <Box sx={{ fontSize: 12, lineHeight: '16px', color: rq.muted }}>{why}</Box>
    </Box>
  );
};

const LABEL = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ALGORITHMS = ['ES256', 'RS256', 'EdDSA'];
export const ClientFormPage = ({ gw }: P) => {
  const { t } = useI18n();
  const { g } = gw;
  const old = gw.id ? clientsOf(gw.next[gw.of]).find(c => c.username === gw.id) : undefined;
  const { data, error } = useKeys(gw);
  const [f, setF] = useState(() => ({
    part: gw.of || (g.programmes[0]?.name ?? ''), kind: !old || isKeycloak(old) ? 'kc' : 'own', name: '',
    alg: (old && jwtOf(old)?.algorithm) || 'ES256', pk: old && !isKeycloak(old) ? String(jwtOf(old)?.public_key ?? '').trim() : '', limit: old ? perMinute(old) ?? '' : '600',
    // the routes it does not enter: a new client enters all of them
    out: old ? asksWho(gw.next[gw.of]).map(r => r.id).filter(id => !entersIn(gw.next[gw.of], old.username).includes(id)) : [] as string[],
  }));
  const set = (more: Partial<typeof f>) => setF(x => ({ ...x, ...more }));
  const { part } = f;
  const file = gw.next[part];
  const kc = f.kind === 'kc';
  const name = old?.username ?? `${part}-${f.name.trim()}`;
  const limit = f.limit.trim();
  const otherLimit = old ? perMinute(old) === undefined : false;
  const routes = asksWho(file);
  const enters = routes.map(r => r.id).filter(id => !f.out.includes(id));
  const before = old ? entersIn(file, old.username) : [];
  const alone = aloneIn(file, name, enters);
  const realm = data?.keys[part];
  const wasKc = !!old && isKeycloak(old);
  // one of Keycloak keeps the key it has: the new one is set for all of them at once, in the tab
  const realmKey = wasKc ? jwtOf(old!)?.public_key : realm?.key;
  const kind = keyKind(f.pk);
  const names = partsOf(g).flatMap(p => clientsOf(gw.next[p]).map(c => c.username));

  const secret = /PRIVATE KEY/.test(f.pk);
  const realmText = () => {
    if (realmKey) return t('gw.k.realm');
    if (!data && !error) return t('gw.cl.key.asking');
    return t(realm?.why === 'invalid' ? 'gw.cl.key.invalid' : 'gw.cl.key.unread');
  };
  const checks: Check[] = [
    ...(old ? [] : [[LABEL.test(f.name.trim()) && name.length <= 50, t('gw.k.client')] as Check, [!names.includes(name), t('gw.k.clientFree')] as Check]),
    ...(kc
      ? [[!!realmKey, realmText()] as Check]
      : [
          [!secret && !!kind, t(secret ? 'gw.k.private' : 'gw.k.public')] as Check,
          ...(kind && ALGORITHMS.includes(f.alg) ? [[kind === f.alg, t('gw.k.keyKind')] as Check] : []),
          [null, t('gw.k.expiry')] as Check,
        ]),
    [otherLimit || /^([1-9]\d{0,6})?$/.test(limit), t('gw.k.number')],
    ...(alone.length ? [[false, t('gw.k.alone', { routes: alone.join(', ') })] as Check] : []),
    ...(enters.length ? [] : [[null, t('gw.k.nowhere')] as Check]),
  ];

  const edit = (): Edit => {
    const { 'limit-count': had, ...plugins } = old?.plugins ?? {};
    const jwt = { ...(plugins['jwt-auth'] as Jwt | undefined), key: old ? jwtOf(old)?.key ?? name : name, algorithm: kc ? (wasKc && jwtOf(old!)?.algorithm) || 'RS256' : f.alg, public_key: kc ? realmKey ?? '' : tidyKey(f.pk) };
    const count = otherLimit || !limit ? undefined : { rejected_code: 429, key: 'consumer_name', ...(had as object | undefined), count: Number(limit), time_window: 60 };
    const { desc, ...rest } = old ?? { username: name };
    const said = kc ? `keycloak of ${partId(g, part)}` : desc;
    return {
      k: 'client', part, rev: gw.rev(part), ...(old ? { old: true } : {}),
      // only what changes: the rest stays as it is, also what this form did not show
      enters: enters.filter(id => !before.includes(id)), leaves: old ? f.out.filter(id => before.includes(id)) : f.out,
      client: { ...rest, username: name, ...(said && (kc || !wasKc) ? { desc: said } : {}), plugins: { ...plugins, 'jwt-auth': jwt, ...(otherLimit ? { 'limit-count': had } : {}), ...(count ? { 'limit-count': count } : {}) } },
    };
  };
  const e = edit();
  const c = useCandidate(gw, e, checks);
  if (gw.id && (!old || !jwtOf(old))) return <Gone gw={gw} />;
  return (
    <FormFrame g={g} title={old ? t('gw.fc.titleEdit', { name }) : t('gw.fc.title')} sub={t('gw.fc.sub')} {...c} onAdd={enter(gw, e)} onLeave={leave(gw)}>
      <Box className="wide" role="group" aria-label={t('gw.cl.how')} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <KindCard title={t('gw.fc.kc', { part: partId(g, part) })} why={t('gw.fc.kcWhy')} on={kc} onPick={() => set({ kind: 'kc' })} />
        <KindCard title={t('gw.fc.own')} why={t('gw.fc.ownWhy')} on={!kc} onPick={() => set({ kind: 'own' })} />
      </Box>
      {!old && <Field label={t('gw.programme')} hint={t('gw.fc.partHint')} value={part} onChange={v => set({ part: v, out: [] })} options={g.programmes.map(p => [p.name, partId(g, p.name)])} />}
      {!old && <Field label={t('gw.fs.name')} hint={t('gw.fc.nameHint', { name: `${part}-${f.name.trim() || '…'}` })} value={f.name} onChange={v => set({ name: v })} />}
      {!kc && <Field label={t('gw.fc.alg')} hint={t('gw.fc.algHint')} value={f.alg} onChange={alg => set({ alg })} options={[...new Set([...ALGORITHMS, f.alg])].map(a => [a, a])} />}
      <Field label={t('gw.fc.limit')} hint={t(otherLimit ? 'gw.cl.otherLimit' : 'gw.fc.limitHint')} disabled={otherLimit} value={f.limit} onChange={v => set({ limit: v })} />
      {!kc && <Field code label={t('gw.fc.pk')} hint={t('gw.fc.pkHint')} value={f.pk} onChange={pk => set({ pk })} />}
      {routes.map(r => (
        <Tick key={r.id} label={t('gw.fc.route', { id: r.id })} hint={`${hostsOf(r).join(', ')}${pathsOf(r).join(' · ')}`} value={!f.out.includes(r.id)} onChange={on => set({ out: on ? f.out.filter(x => x !== r.id) : [...f.out, r.id] })} />
      ))}
      {kc && (
        <Box className="wide">
          <Typography variant="h6" component="h3" sx={{ mb: 1 }}>{t('gw.fc.todo')}</Typography>
          <Facts items={[[t('gw.fc.where'), <Id key="w">{`iam.${g.zone}.${part}.${gw.answer.domain ?? ''}`}</Id>], [t('gw.fc.kind'), t('gw.fc.kindWhat')], [t('gw.fc.claim'), <Id key="c">{`key = ${old ? jwtOf(old)?.key : name}`}</Id>]]} />
          <Typography variant="caption" color="text.secondary" component="p">{t('gw.fc.secret')}</Typography>
        </Box>
      )}
      <Typography className="wide" variant="body2" component="p">{t(kc ? 'gw.fc.trust' : 'gw.fc.trustOwn')}</Typography>
    </FormFrame>
  );
};
