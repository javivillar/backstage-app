import { Link, Progress } from '@backstage/core-components';
import type { HostGroup, HostRequest, SignInPolicy } from '@internal/backstage-plugin-portal-access-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { MAX_CHANGE_REASON, PROGRESS_TONE, productTitle } from '../../accessAdmin';
import { useI18n } from '../../i18n';
import { byProduct, canAsk, differences, type KcSituation, kcSituation, type KeycloakServer, openRequest, POLICY_FIELDS, useKeycloakAsk, useKeycloakServer } from '../../keycloakAdmin';
import { when } from '../../protection';
import type { KeycloakNumbers } from '../../zone';
import { Table } from '../NetworkPage';
import { EmptyState, Facts, Id, Pill, type Tone } from '../ui';
import { SignInForm } from './SignInForm';

const TONE: Record<KcSituation, Tone> = { noKey: 'neu', noAnswer: 'warn', noReport: 'neu', old: 'neu', noAccount: 'neu', noFiles: 'info', held: 'warn', git: 'pos' };
type T = ReturnType<typeof useI18n>['t'];
/** A figure nobody said is not a zero. */
const figure = (n?: number) => (n === undefined ? '—' : String(n));
const Head = ({ children }: { children: ReactNode }) => (
  <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
    {children}
  </Typography>
);
const policyText = (p: SignInPolicy | undefined, t: T) => POLICY_FIELDS.filter(k => p?.[k] !== undefined).map(k => `${t(`sad.kc.p.${k}`)}: ${p![k]}`).join(' · ') || '—';

/** What every cluster may know of it: no names. */
const Numbers = ({ n, why }: { n: KeycloakNumbers; why: string }) => {
  const { t, lang } = useI18n();
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Typography color="text.secondary">{t(why)}</Typography>
      <Facts
        labelWidth={190}
        items={[
          [t('sad.kc.f.state'), <Pill key="s" tone={n.takenOver ? 'pos' : 'neu'}>{t(n.takenOver ? 'sad.kc.st.git' : 'sad.kc.st.noFiles')}</Pill>],
          ...(n.heldUntil ? ([[t('sad.kc.st.held'), when(n.heldUntil, t, lang)]] as Array<[ReactNode, ReactNode]>) : []),
          [t('sad.kc.f.managed'), figure(n.groups)],
          [t('sad.kc.f.diff'), figure(n.differences)],
          [t('sad.kc.f.locked'), figure(n.locked)],
          [t('sad.kc.f.failed'), figure(n.failedSignIns)],
          [t('sad.kc.f.report'), when(n.at, t, lang)],
        ]}
      />
      {n.detail && <Typography color="text.secondary">{t('sad.kc.d.state', { detail: n.detail })}</Typography>}
    </Box>
  );
};

const people = (g: HostGroup, t: T) => [g.members.join(', '), g.hub ? t('sad.kc.hub', { n: g.hub }) : ''].filter(Boolean).join(' ') || t('sad.kc.nobody');

/** The groups of each product, closed: a platform has more than a hundred. */
const Groups = ({ d }: { d: KeycloakServer }) => {
  const { t } = useI18n();
  return (
    <Box sx={{ display: 'grid', gap: 0.5 }}>
      <Head>{t('sad.kc.groups')}</Head>
      <Typography color="text.secondary">{t('sad.kc.groups.meta')}</Typography>
      {byProduct(d.report).map(([component, groups]) => (
        <Box key={component} component="details" sx={{ '& > summary': { cursor: 'pointer', py: 0.5 } }}>
          <summary>{t('sad.kc.product', { product: component ? productTitle(component) : t('sad.kc.noProduct'), n: groups.length, people: new Set(groups.flatMap(g => g.members)).size })}</summary>
          <Facts labelWidth={260} items={groups.map(g => [<span key={g.name}><Id>{g.name}</Id>{!d.files[g.name] && d.mode === 'git' && <> <Pill plain>{t('sad.kc.unmanaged')}</Pill></>}</span>, people(g, t)])} />
        </Box>
      ))}
    </Box>
  );
};

const Requests = ({ requests }: { requests: HostRequest[] }) => {
  const { t, lang } = useI18n();
  if (!requests.length) return <Typography color="text.secondary">{t('sad.kc.requests.none')}</Typography>;
  const what = (r: HostRequest) => t(`sad.kc.a.${r.action}`, { user: r.username ?? '', group: r.group ?? '', policy: policyText(r.sign_in, t) });
  return (
    <Table
      head={['what', 'by', 'when', 'state', 'pull'].map(k => t(`sad.kc.c.${k}`))}
      rows={requests
        .slice()
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50)
        .map(r => [
          <span key="w">{what(r)} {r.urgent && <Pill tone="warn" plain>{t('sad.kc.urgent')}</Pill>}</span>,
          r.asked_by,
          when(r.at, t, lang),
          <Box key="s" sx={{ overflowWrap: 'anywhere' }}><Pill tone={PROGRESS_TONE[r.state]}>{t(`acc.pr.${r.state}`)}</Pill>{r.detail ? ` ${r.detail}` : ''}</Box>,
          r.pull ? `#${r.pull}` : '—',
        ])}
    />
  );
};

/** The groups that are not as in git, each with its way out. */
const Differences = ({ d, busy, onSettle }: { d: KeycloakServer; busy: boolean; onSettle?: (group: string, reason: string) => void }) => {
  const { t } = useI18n();
  const [group, setGroup] = useState<string>();
  const [reason, setReason] = useState('');
  const list = differences(d.report);
  if (!list.length) return <Typography color="text.secondary">{t('sad.kc.diffs.none')}</Typography>;
  return (
    <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.5 }}>
      {list.map(g => (
        <Box component="li" key={g.name} data-testid={`kc-diff-${g.name}`} sx={{ display: 'grid', gap: 0.5, overflowWrap: 'anywhere' }}>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Id>{g.name}</Id>
            {onSettle && group !== g.name && !openRequest(d.requests, 'settle', g.name) && g.state !== 'missing' && (
              <Button size="small" variant="outlined" aria-label={t('sad.kc.settleOf', { group: g.name })} onClick={() => { setGroup(g.name); setReason(''); }}>
                {t('sad.kc.settle')}
              </Button>
            )}
          </Box>
          {(['missing', 'extra', 'unknown'] as const).filter(k => g[k].length).map(k => <div key={k}>{t(`sad.kc.d.${k}`, { names: g[k].join(', ') })}</div>)}
          {g.detail && <Typography color="text.secondary">{t('sad.kc.d.state', { detail: g.detail })}</Typography>}
          {onSettle && group === g.name && (
            <Box component="form" onSubmit={e => { e.preventDefault(); if (reason.trim()) onSettle(g.name, reason.trim()); setGroup(undefined); }} sx={{ display: 'grid', gap: 1, maxWidth: 560 }}>
              <Typography>{t('sad.kc.settle.why')}</Typography>
              <TextField size="small" label={t('sad.kc.reason')} value={reason} onChange={e => setReason(e.target.value)} inputProps={{ maxLength: MAX_CHANGE_REASON }} />
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button type="submit" size="small" variant="contained" disabled={busy || !reason.trim()}>{t('sad.kc.send')}</Button>
                <Button size="small" onClick={() => setGroup(undefined)}>{t('sad.kc.cancel')}</Button>
              </Box>
            </Box>
          )}
        </Box>
      ))}
    </Box>
  );
};

const Own = ({ d, reload }: { d: KeycloakServer; reload: () => void }) => {
  const { t, lang } = useI18n();
  const ask = useKeycloakAsk();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const [editing, setEditing] = useState(false);
  const s = kcSituation(d, new Date());
  const { report } = d;
  const send = (path: 'first' | 'settle' | 'sign-in', body: object, done: string) => {
    setBusy(true);
    setNote(undefined);
    ask(path, body)
      .then(
        () => {
          setNote({ ok: true, text: done });
          setEditing(false);
          reload();
        },
        e => setNote({ ok: false, text: (e as Error).message }),
      )
      .finally(() => setBusy(false));
  };
  const can = canAsk(s);
  const managed = Object.keys(d.files).length;
  return (
    <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Typography>{t(`sad.kc.why.${s}`, { error: d.error ?? '', when: when(s === 'held' ? report?.held_until : report?.at, t, lang), detail: report?.detail || '—' })}</Typography>
      <Facts
        labelWidth={190}
        items={[
          [t('sad.kc.f.state'), <Pill key="s" tone={TONE[s]}>{t(`sad.kc.st.${s}`)}</Pill>],
          [t('sad.kc.f.managed'), report ? t('sad.kc.f.managedN', { files: managed, all: report.groups.length }) : '—'],
          [t('sad.kc.f.locked'), figure(report?.locked)],
          [t('sad.kc.f.failed'), figure(report?.failed_sign_ins)],
          [t('sad.kc.f.policy'), policyText(report?.sign_in, t)],
          [t('sad.kc.f.report'), when(report?.at, t, lang)],
        ]}
      />
      {note && <Box role={note.ok ? 'status' : 'alert'}><Pill tone={note.ok ? 'pos' : 'neg'}>{note.text}</Pill></Box>}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {s === 'noFiles' && !openRequest(d.requests, 'first') && (
          <Button variant="contained" disabled={busy} onClick={() => send('first', {}, t('sad.kc.first.sent'))}>{t('sad.kc.first')}</Button>
        )}
        {can && !editing && !openRequest(d.requests, 'sign-in') && (
          <Button variant="outlined" disabled={busy} onClick={() => setEditing(true)}>{t('sad.kc.p.edit')}</Button>
        )}
        <Button component={Link as any} to="/console/access-administration">{t('sad.kc.go.access')}</Button>
        <Button component={Link as any} to="/console/manage/keycloak">{t('sad.kc.go.iam')}</Button>
      </Box>
      {openRequest(d.requests, 'sign-in') && <Typography color="text.secondary">{t('sad.kc.p.waiting')}</Typography>}
      {editing && can && <SignInForm now={report?.sign_in ?? {}} busy={busy} onSend={(policy, reason) => send('sign-in', { sign_in: policy, reason }, t('sad.kc.p.sent'))} onCancel={() => setEditing(false)} />}
      {report && d.mode === 'git' && (
        <Box sx={{ display: 'grid', gap: 1 }}>
          <Head>{t('sad.kc.diffs')}</Head>
          <Differences d={d} busy={busy} onSettle={can ? (group, reason) => send('settle', { group, reason }, t('sad.kc.settle.sent', { group })) : undefined} />
        </Box>
      )}
      {d.host && !d.error && (
        <Box sx={{ display: 'grid', gap: 1 }}>
          <Head>{t('sad.kc.requests')}</Head>
          <Requests requests={d.requests} />
        </Box>
      )}
      {!!report?.groups.length && <Groups d={d} />}
    </Box>
  );
};

/**
 * The Keycloak of the core server: who is in each group, how it is against git, and the sign-in policy (design
 * 2027-01-02). own: it is the one of the cluster of this portal; of another cluster there are only figures.
 */
export const KeycloakPanel = ({ own, numbers }: { own: boolean; numbers?: KeycloakNumbers }) => {
  const { t } = useI18n();
  const { data, loading, error, reload } = useKeycloakServer(own);
  const figures = (why: string) => (numbers ? <Numbers n={numbers} why={why} /> : <Typography color="text.secondary">{t('sad.kc.older')}</Typography>);
  const body = () => {
    if (!own) return figures('sad.kc.other');
    if (data) return <Own d={data} reload={reload} />;
    if (loading) return <Progress />;
    return /administrators of the portal/.test(error ?? '') ? figures('sad.kc.adminsOnly') : <EmptyState tone="neg" title={t('acc.error')}>{error}</EmptyState>;
  };
  return (
    <Box data-testid="sad-keycloak" sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
      <Head>{t('sad.kc.title')}</Head>
      {body()}
    </Box>
  );
};
