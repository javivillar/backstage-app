import { Link, Progress } from '@backstage/core-components';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { Card } from './NamespaceSections';
import { PendingChanges } from './PendingChanges';
import { Id, Pill } from './ui';

type Version = { sha: string; title: string };
/** What GET /api/deploy-dev/<application> answers (backend deployDev.ts). */
type DeployState =
  | { stage: false }
  | {
      stage: true;
      canWrite: boolean;
      readOnly: boolean;
      merges: boolean;
      environments: string[];
      dev: Version;
      main: Version & { pull?: { number: number; url: string } };
      same: boolean;
      blockers: string[];
      database: boolean;
      commits: Version[];
      live?: boolean;
      /** its deployment under way, and why the console did not merge it the last time */
      open?: { number: number; why?: string; detail?: string };
    };

const PLUGIN = 'deploy-dev';
/** how often it looks again while a deployment is under way; after a quarter of an hour, more slowly: a tab may stay open for days */
const AGAIN_MS = 30_000;
const SLOW_MS = 300_000;
const QUICK_TIMES = 30;
const short = (sha: string) => sha.slice(0, 7);

/** The commits that go in, what cannot be undone, and the question. */
const Confirm = ({ commits, database, busy, onYes, onNo }: { commits: Version[]; database: boolean; busy: boolean; onYes: () => void; onNo: () => void }) => {
  const { t } = useI18n();
  return (
    <Box role="alertdialog" aria-label={t('ide.deploy.button')} sx={{ display: 'grid', gap: 1, justifyItems: 'start', minWidth: 0 }}>
      <Typography variant="body2" color="text.primary">
        {t('ide.deploy.ask')}
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5, maxHeight: 220, overflowY: 'auto', typography: 'body2', color: 'text.primary' }}>
        {commits.map(c => (
          <li key={c.sha}>
            <Id>{short(c.sha)}</Id> <span>{c.title}</span>
          </li>
        ))}
      </Box>
      {database && (
        <Typography variant="body2" color="error">
          {t('ide.deploy.database')}
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="contained" disabled={busy} onClick={onYes}>
          {t(busy ? 'ide.deploy.busy' : 'ide.deploy.yes')}
        </Button>
        <Button disabled={busy} onClick={onNo}>
          {t('ide.deploy.no')}
        </Button>
      </Box>
    </Box>
  );
};

/** Deploy to dev: the last merged version of an application, to its development, by a change that the console merges. */
export const DeployToDev = ({ app }: { app: string }) => {
  const { t } = useI18n();
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [round, setRound] = useState(0);
  const [read, setRead] = useState<{ state?: DeployState; error?: string }>({});
  const [times, setTimes] = useState(0);
  /** what was on the screen when it was asked: that is what is deployed, also if it changes meanwhile */
  const [asking, setAsking] = useState<{ sha: string; commits: Version[]; database: boolean }>();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string>();
  const path = `/pulls?app=${encodeURIComponent(app)}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(`${await discovery.getBaseUrl(PLUGIN)}/${encodeURIComponent(app)}`);
      // the platform does not know it: there is nothing to deploy
      if (res.status === 404) return { stage: false } as DeployState;
      const body = (await res.json().catch(() => ({}))) as DeployState & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `${res.status} ${res.statusText}`);
      return body;
    })().then(
      state => alive && setRead({ state }),
      e => alive && setRead(was => ({ state: was.state, error: (e as Error).message })),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, app, round]);

  const { state, error } = read;
  const open = state?.stage ? state.open : undefined;
  const waits = !!error || !!open || (!!state?.stage && state.live === false);
  useEffect(() => {
    if (!waits) {
      setTimes(0);
      return undefined;
    }
    const timer = setTimeout(
      () => {
        setTimes(n => n + 1);
        setRound(n => n + 1);
      },
      times < QUICK_TIMES ? AGAIN_MS : SLOW_MS,
    );
    return () => clearTimeout(timer);
  }, [waits, times]);

  const unread = error && (
    <Typography role="alert" variant="body2" color="error">
      {t('ide.deploy.error', { why: error })}
    </Typography>
  );
  if (unread && !state?.stage) return <Card title={t('ide.deploy.title')}>{unread}</Card>;
  if (!state) return <Progress />;
  if (!state.stage) return null;

  const deploy = async (sha: string) => {
    setBusy(true);
    setTimes(0);
    setRefused(undefined);
    try {
      const res = await fetch(`${await discovery.getBaseUrl(PLUGIN)}/${encodeURIComponent(app)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `${res.status} ${res.statusText}`);
    } catch (e) {
      setRefused((e as Error).message);
    } finally {
      setBusy(false);
      setAsking(undefined);
      setRound(n => n + 1);
    }
  };

  const everywhere = state.environments.includes('*') ? t('ide.deploy.everywhere') : state.environments.join(', ');
  const row = (label: string, children: ReactNode) => (
    <>
      <Typography component="dt" variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Box component="dd" sx={{ m: 0, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center', typography: 'body2', color: 'text.primary' }}>
        {children}
      </Box>
    </>
  );
  const blocker = (b: string) => t(`ide.deploy.blocker.${b}`);
  /** why the one under way is not merged: a list of blockers of its version, or a sentence with what GitHub said */
  const held = (o: { why?: string; detail?: string }) => {
    if (!o.why || o.why === 'checksRunning') return [t('ide.deploy.open')];
    if (o.why === 'version') return (o.detail ?? '').split(', ').filter(Boolean).map(blocker);
    return [t(`ide.deploy.held.${o.why}`, { what: o.detail ?? '' })];
  };
  const notes = [
    ...(open ? held(open) : state.blockers.map(blocker)),
    state.same && t('ide.deploy.same'),
    !state.same && state.readOnly && t('ide.deploy.readOnly'),
    !state.same && !state.readOnly && !state.canWrite && t('ide.deploy.who'),
    !state.same && !state.readOnly && state.canWrite && !open && !state.merges && t('ide.deploy.byHand'),
  ].filter((n): n is string => !!n);
  const offers = !state.same && state.canWrite && !state.readOnly;

  return (
    <>
      <Card title={t('ide.deploy.title')} sub={t('ide.deploy.sub')}>
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '8px 20px', alignItems: 'baseline' }}>
          {row(
            t('ide.deploy.dev'),
            <>
              <Id>{short(state.dev.sha)}</Id>
              <span>{state.dev.title}</span>
              {state.live !== undefined && <Pill tone={state.live ? 'pos' : 'info'}>{t(state.live ? 'ide.deploy.live' : 'ide.deploy.notLive')}</Pill>}
            </>,
          )}
          {!state.same &&
            row(
              t('ide.deploy.main'),
              <>
                <Id>{short(state.main.sha)}</Id>
                <span>{state.main.title}</span>
                {state.main.pull && <Link to={state.main.pull.url}>{t('ide.deploy.pull', { n: state.main.pull.number })}</Link>}
              </>,
            )}
          {row(t('ide.deploy.where'), <span>{everywhere}</span>)}
        </Box>
        {notes.map(n => (
          <Typography key={n} role="status" variant="body2" color="text.primary">
            {n}
          </Typography>
        ))}
        {unread}
        {refused && (
          <Typography role="alert" variant="body2" color="error">
            {refused}
          </Typography>
        )}
        {offers && !asking && (
          <Box>
            <Button variant="contained" disabled={!!open || state.blockers.length > 0} onClick={() => setAsking({ sha: state.main.sha, commits: state.commits, database: state.database })}>
              {t('ide.deploy.button')}
            </Button>
          </Box>
        )}
        {offers && asking && <Confirm commits={asking.commits} database={asking.database} busy={busy} onYes={() => deploy(asking.sha)} onNo={() => setAsking(undefined)} />}
      </Card>
      <PendingChanges plugin={PLUGIN} path={path} refresh={round} applies={state.merges ? t('ide.deploy.applies') : undefined} onCancelled={() => setRound(n => n + 1)} />
    </>
  );
};
