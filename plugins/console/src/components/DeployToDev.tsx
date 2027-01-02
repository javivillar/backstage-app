import { Link, Progress } from '@backstage/core-components';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { isPending, usePulls } from '../pulls';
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
    };

const PLUGIN = 'deploy-dev';
/** how often it looks again while a deployment is under way */
const AGAIN_MS = 30_000;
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
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string>();
  const path = `/pulls?app=${encodeURIComponent(app)}`;
  const { pulls } = usePulls(PLUGIN, path, round);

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
      e => alive && setRead({ error: (e as Error).message }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, app, round]);

  const { state, error } = read;
  const open = pulls.some(isPending);
  const waits = open || (!!state?.stage && state.live === false);
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setInterval(() => setRound(n => n + 1), AGAIN_MS);
    return () => clearInterval(timer);
  }, [waits]);

  if (error) {
    return (
      <Card title={t('ide.deploy.title')}>
        <Typography role="alert" variant="body2" color="error">
          {t('ide.deploy.error', { why: error })}
        </Typography>
      </Card>
    );
  }
  if (!state) return <Progress />;
  if (!state.stage) return null;

  const deploy = async () => {
    setBusy(true);
    setRefused(undefined);
    try {
      const res = await fetch(`${await discovery.getBaseUrl(PLUGIN)}/${encodeURIComponent(app)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: state.main.sha }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `${res.status} ${res.statusText}`);
    } catch (e) {
      setRefused((e as Error).message);
    } finally {
      setBusy(false);
      setAsking(false);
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
  const notes = [
    ...state.blockers.map(b => t(`ide.deploy.blocker.${b}`)),
    state.same && t('ide.deploy.same'),
    !state.same && open && t('ide.deploy.open'),
    !state.same && state.readOnly && t('ide.deploy.readOnly'),
    !state.same && !state.readOnly && !state.canWrite && t('ide.deploy.who'),
    !state.same && !state.readOnly && state.canWrite && !state.merges && t('ide.deploy.byHand'),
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
        {refused && (
          <Typography role="alert" variant="body2" color="error">
            {refused}
          </Typography>
        )}
        {offers && !asking && (
          <Box>
            <Button variant="contained" disabled={open || state.blockers.length > 0} onClick={() => setAsking(true)}>
              {t('ide.deploy.button')}
            </Button>
          </Box>
        )}
        {offers && asking && <Confirm commits={state.commits} database={state.database} busy={busy} onYes={deploy} onNo={() => setAsking(false)} />}
      </Card>
      <PendingChanges plugin={PLUGIN} path={path} refresh={round} applies={state.merges ? t('ide.deploy.applies') : undefined} onCancelled={() => setRound(n => n + 1)} />
    </>
  );
};
