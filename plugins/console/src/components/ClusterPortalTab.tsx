import { Link } from '@backstage/core-components';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { productTitle } from '../accessAdmin';
import { useI18n } from '../i18n';
import { useClusterPost } from '../post';
import { type ServerProgramme, serverProgrammes, type Why } from '../servers';
import { useRq } from '../theme/consoleTheme';
import { type ConsolePull, type InfraView, type PortalInfo, type PortalsAnswer, type PortalState, type useInfra, usePortals } from '../zone';
import { Card } from './NamespaceSections';
import { PendingChanges } from './PendingChanges';
import { ResultNote, useChange } from './Requests';
import { EmptyState, Facts, Id, Pill, type Tone } from './ui';

const TONE: Record<PortalState, Tone> = { none: 'neu', waiting: 'warn', installing: 'info', installed: 'pos', failed: 'neg' };
const PROTECTION = 'protection-oneke';
const STORE = 'seaweedfs-oneke';
const WAZUH = 'wazuh-oneke';
/** Without one of these no list is made (PORTAL_BASE of the backend, clusterPortal.ts). */
const BASE = ['nodes-oneke', 'pki-oneke', 'iam-oneke', 'segments-oneke', 'headlamp-oneke'];
const names = (list: string[]) => list.map(productTitle).join(', ');

type Target = ServerProgramme & { portal?: PortalInfo };
/** The programmes with a cluster where a portal can go: never an admin one. */
function portalTargets(view: InfraView, admins: string[]): Target[] {
  return serverProgrammes(view)
    .filter(p => p.cluster && !admins.includes(p.id))
    .map(p => ({ ...p, portal: view.zones.find(z => z.name === p.zone)?.programs.find(x => x.name === p.program)?.portal }));
}

/** The open pull request of exactly that cluster: nato-a is also the start of the branch of nato-a-b. */
const portalPull = (pulls: ConsolePull[], p: Target) => {
  const prefix = `console/portal-${p.zone}-${p.program}-`;
  return pulls.find(x => x.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(x.branch.slice(prefix.length)));
};

/** A text to run or to look for on a machine, with a button that copies it. */
const CopyText = ({ text }: { text: string }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [result, setResult] = useState<'copied' | 'failed'>();
  const copy = async () => {
    try {
      // without https a browser has no clipboard at all
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', pl: 1.25, pr: 0.5, py: 0.25 }}>
      <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
        <Id>{text}</Id>
        {result === 'failed' && (
          <Typography variant="caption" color="error" component="div" role="status">
            {t('prt.copy.failed')}
          </Typography>
        )}
      </Box>
      <Button size="small" onClick={copy} aria-label={t('prt.copy.what', { text })}>
        {t(result === 'copied' ? 'prt.copied' : 'prt.copy')}
      </Button>
    </Box>
  );
};

/** What a person does for a prerequisite: the commands are the ones of the guide of the host (network-kubernetes-operation.md). */
function stepsOf(id: string, p: Target): Array<{ key?: string; text: string }> {
  const folder = `/etc/one-red/portal/${p.zone}-${p.program}`;
  if (id === 'openbao') {
    return [
      { key: 'prt.do.openbao.ssh', text: `ssh refresquito@${p.servers.core?.addresses.common ?? 'CORE_ADDRESS'}` },
      { key: 'prt.do.openbao.init', text: 'bao operator init -key-shares=5 -key-threshold=3' },
      { key: 'prt.do.openbao.unseal', text: 'bao operator unseal' },
      { key: 'prt.do.openbao.status', text: 'bao status' },
    ];
  }
  if (id === 'core-secrets') return [{ text: `sudo ./configuration.py core-secrets ${p.zone} ${p.program} --out-dir ${folder}` }];
  return id === 'github-token' || id === 'ghcr-token' ? [{ text: `${folder}/${id}` }] : [];
}

const Muted = ({ children }: { children: ReactNode }) => (
  <Typography variant="body2" color="text.secondary">
    {children}
  </Typography>
);

/** Where the portal is: its state, its address and, when something is wrong, what can be done. */
const StateCard = ({ p, portal, missing }: { p: Target; portal: PortalInfo; missing: string }) => {
  const { t, lang } = useI18n();
  const { state, detail, apps, url } = portal;
  const at = (iso: string) => new Date(iso).toLocaleString(lang);
  const facts: Array<[ReactNode, ReactNode]> = [[t('prt.state'), <Pill key="s" tone={TONE[state]}>{t(`prt.state.${state}`)}</Pill>]];
  if (url) facts.push(apps.length ? [t('prt.address'), <Link key="u" to={url}>{url}</Link>] : [t('prt.address.later'), <Id key="u">{url}</Id>]);
  if (portal.phase && state !== 'installed') facts.push([t('prt.phase'), <Id key="p">{portal.phase}</Id>]);
  if (portal.started) facts.push([t('prt.started'), at(portal.started)]);
  if (portal.finished) facts.push([t('prt.finished'), at(portal.finished)]);
  if (portal.log && state === 'failed') facts.push([t('prt.log'), <Id key="l">{portal.log}</Id>]);
  const why = detail && t('prt.why', { detail });
  return (
    <Box data-testid="portal-state" sx={{ display: 'grid' }}>
      <Card title={t('prt.state.title', { id: p.id })}>
        <Facts labelWidth={220} items={facts} />
        {why && state === 'installed' && <Alert severity="warning">{why}</Alert>}
        {why && state === 'failed' && <Alert severity="error">{why}</Alert>}
        {why && state !== 'installed' && state !== 'failed' && <Muted>{why}</Muted>}
        {state === 'waiting' && missing && <Muted>{t('prt.missing', { what: missing })}</Muted>}
        {state === 'installing' && <Muted>{t('prt.installing.what')}</Muted>}
        {(state === 'waiting' || state === 'failed') && apps.length > 0 && <Muted>{t('prt.stillThere')}</Muted>}
        {state === 'failed' && (
          <>
            <Muted>{t('prt.failed.what')}</Muted>
            <CopyText text={`sudo ./configuration.py portal-install ${p.zone} ${p.program}`} />
          </>
        )}
      </Card>
    </Box>
  );
};

/** What the host needs before it installs; for what is missing, who does it and how. */
const ChecksCard = ({ p, checks }: { p: Target; checks: PortalInfo['prerequisites'] }) => {
  const { t, has } = useI18n();
  const rq = useRq();
  return (
    <Card title={t('prt.checks.title')} sub={t('prt.checks.sub')}>
      {!checks.length && <Muted>{t('prt.checks.none')}</Muted>}
      {checks.map((c, i) => (
        <Box key={c.id} data-testid={`portal-check-${c.id}`} sx={{ display: 'grid', gap: 0.75, pt: i ? 1.25 : 0, borderTop: i ? `1px solid ${rq.rule}` : 0 }}>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Pill tone={c.ok ? 'pos' : 'neg'}>{t(c.ok ? 'prt.check.ok' : 'prt.check.missing')}</Pill>
            <Box component="span" sx={{ fontWeight: 500 }}>
              {has(`prt.check.${c.id}`) ? t(`prt.check.${c.id}`) : c.id}
            </Box>
          </Box>
          {!c.ok && (
            <>
              {has(`prt.do.${c.id}`) && <Typography variant="body2">{t(`prt.do.${c.id}`)}</Typography>}
              {stepsOf(c.id, p).map(s => (
                <Box key={s.text} sx={{ display: 'grid', gap: 0.25 }}>
                  {s.key && <Muted>{t(s.key)}</Muted>}
                  <CopyText text={s.text} />
                </Box>
              ))}
              {c.detail && (
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {t('prt.why', { detail: c.detail })}
                </Typography>
              )}
            </>
          )}
        </Box>
      ))}
    </Card>
  );
};

/** The services of the portal: the ones it has are fixed; the chosen ones bring what they need. */
const ServicesCard = ({ p, portal, data, missing, allowed, onDone }: { p: Target; portal: PortalInfo; data: PortalsAnswer; missing: string; allowed: boolean; onDone: () => void }) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [chosen, setChosen] = useState<string[]>([]);
  const inGit = data.files[`${p.zone}-${p.program}`];
  const current = [...new Set([...portal.apps, ...(inGit ?? [])])];
  const base = data.services.filter(s => s.mode === 'base' || BASE.includes(s.name)).map(s => s.name);
  const fixed = new Set([...base, ...current]);
  const needsOf = (name: string) => data.services.find(s => s.name === name)?.needs ?? [];
  const free = data.services.filter(s => !fixed.has(s.name));
  // a refresh may take a service out of the ones offered, or fix it: it leaves the selection for good
  const picked = chosen.filter(n => free.some(s => s.name === n));
  if (picked.length !== chosen.length) setChosen(picked);
  // the backend makes the same list again; a Set also visits what is added while it is walked
  const list = new Set([...fixed, ...picked]);
  for (const name of list) needsOf(name).forEach(n => list.add(n));
  const neededBy = (name: string) => [...list].filter(n => needsOf(n).includes(name));
  const unreadable = !!inGit && !inGit.length;
  // what the portal has and its list in git does not: a pull request puts it back, with nothing chosen too
  const lost = unreadable ? [] : portal.apps.filter(n => !inGit?.includes(n));
  let mode: 'install' | 'restore' | 'add' = 'add';
  if (!current.length) mode = 'install';
  else if (lost.length && [...list].every(n => current.includes(n))) mode = 'restore';
  const lacking = BASE.filter(n => !base.includes(n));
  const pull = portalPull(data.pulls, p);

  const block = (): Why | undefined => {
    if (portal.state === 'installing') return { key: 'prt.block.installing' };
    if (!portal.prerequisites.length) return { key: 'prt.block.notChecked' };
    if (missing) return { key: 'prt.missing', vars: { what: missing } };
    if (pull) return { key: 'prt.block.pull', vars: { n: pull.number } };
    if (unreadable) return { key: 'prt.block.unreadable', vars: { file: `bootstrap/app-of-apps/clusters/${p.zone}-${p.program}.yaml` } };
    if (lacking.length) return { key: 'prt.block.base', vars: { names: names(lacking) } };
    if (list.has(PROTECTION) && !portal.backupServer && !list.has(STORE)) return { key: 'prt.block.protection' };
    if (inGit && [...list].every(n => inGit.includes(n))) return { key: 'prt.block.nothing' };
    return undefined;
  };
  const why = block();

  const hints = (name: string): string[] => {
    const adding = !current.includes(name);
    if (name === PROTECTION) return [...(adding ? ['prt.hint.protection'] : []), 'prt.hint.protectionLater'];
    return name === WAZUH ? ['prt.hint.wazuhGithub', ...(adding ? ['prt.hint.wazuhRestart'] : [])] : [];
  };
  const row = (name: string) => {
    const by = fixed.has(name) ? [] : neededBy(name);
    const mark = portal.apps.includes(name) ? 'prt.mark.installed' : 'prt.mark.asked';
    return (
      <Box key={name} data-testid={`portal-service-${name}`} sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
          <FormControlLabel
            label={productTitle(name)}
            control={<Checkbox size="small" checked={list.has(name)} disabled={!allowed || busy || fixed.has(name) || by.length > 0} onChange={(_, on) => setChosen(c => (on ? [...c, name] : c.filter(x => x !== name)))} />}
          />
          {current.includes(name) && (
            <Pill tone={portal.apps.includes(name) ? 'pos' : 'info'} plain>
              {t(mark)}
            </Pill>
          )}
        </Box>
        {[...(by.length ? [t('prt.needed', { names: names(by) })] : []), ...hints(name).map(k => t(k))].map(x => (
          <Typography key={x} variant="caption" color="text.secondary" component="div" sx={{ pl: 3.5 }}>
            {x}
          </Typography>
        ))}
      </Box>
    );
  };
  const group = (title: string, services: string[]) =>
    services.length > 0 && (
      <Box sx={{ display: 'grid', gap: 0.5 }}>
        <Typography variant="h6" component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>
          {t(title)}
        </Typography>
        <Box sx={{ display: 'grid', columnGap: 2, rowGap: 0.5, gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', alignItems: 'start' }}>{services.map(row)}</Box>
      </Box>
    );
  return (
    <Card title={t('prt.services.title')} sub={t('prt.services.sub')}>
      <Box
        component="form"
        onSubmit={e => {
          e.preventDefault();
          if (why || !allowed) return;
          run(() => post('/infra/portal', { zone: p.zone, program: p.program, apps: picked.join(' ') }), a => t(`prt.opened.${mode}`, { n: a.pull?.number ?? '', id: p.id })).then(ok => ok && setChosen([]));
        }}
        sx={{ display: 'grid', gap: 2 }}
      >
        {lost.length > 0 && (
          <Alert severity="warning" data-testid="portal-lost">
            {t('prt.lost', { names: names(lost) })}
          </Alert>
        )}
        {group('prt.services.base', base)}
        {group('prt.services.has', current.filter(n => !base.includes(n)))}
        {group('prt.services.choose', free.map(s => s.name))}
        {!free.length && <Muted>{t('prt.services.all')}</Muted>}
        {allowed ? (
          <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button type="submit" variant="contained" disabled={busy || !!why}>
              {t(`prt.${mode}`)}
            </Button>
            {why ? (
              <Typography variant="body2" color="text.secondary" data-testid="portal-block" sx={{ flex: '1 1 320px' }}>
                {t(why.key, why.vars)}
              </Typography>
            ) : (
              <Muted>{t('prt.opens')}</Muted>
            )}
          </Box>
        ) : (
          <Muted>{t('prt.onlyAdmin')}</Muted>
        )}
      </Box>
      <ResultNote note={note} />
    </Card>
  );
};

/**
 * Marketplace › Portal: the portal of a cluster (Backstage, Argo CD and the services chosen), asked by pull request and
 * installed by the OpenNebula host. It shows what is missing before it can start, how it goes and where it is; on an
 * installed one, services are added, never removed.
 */
export const ClusterPortalTab = ({ view, infra, wanted, onDone, onClusters }: { view: InfraView; infra: ReturnType<typeof useInfra>; wanted: { zone?: string; programme?: string }; onDone: () => void; onClusters: () => void }) => {
  const { t, has } = useI18n();
  const portals = usePortals();
  const [asked, setAsked] = useState(0);
  const [target, setTarget] = useState(wanted.zone && wanted.programme ? `${wanted.zone}/${wanted.programme}` : '');
  // GET /infra says which programmes are admin ones: until it answers no cluster is offered
  if (!infra.data) {
    if (!infra.error) return <Muted>{t('prt.reading')}</Muted>;
    return (
      <Card title={t('ic.market.tab.portal')}>
        <EmptyState tone="neg" title={t('prt.services.unreadable')}>
          {infra.error}
        </EmptyState>
      </Card>
    );
  }
  if (!view.zones.some(z => z.programs.some(p => p.portal))) {
    return (
      <Card title={t('ic.market.tab.portal')}>
        <EmptyState title={t('prt.older')}>{t('prt.olderWhy')}</EmptyState>
      </Card>
    );
  }
  const targets = portalTargets(view, infra.data.admins ?? []);
  const p = targets.find(x => x.id === target) ?? targets[0];
  if (!p) {
    return (
      <Card title={t('ic.market.tab.portal')}>
        <EmptyState title={t('prt.noTarget')} action={<Button variant="outlined" onClick={onClusters}>{t('prt.createCluster')}</Button>}>
          {t('prt.noTargetWhy')}
        </EmptyState>
      </Card>
    );
  }
  // the one shown stays: a refresh may bring an earlier programme
  if (p.id !== target) setTarget(p.id);
  const { portal } = p;
  const missing = (portal?.prerequisites ?? []).filter(c => !c.ok).map(c => (has(`prt.check.${c.id}`) ? t(`prt.check.${c.id}`) : c.id)).join(', ');
  const done = () => {
    onDone();
    portals.reload();
    setAsked(n => n + 1);
  };
  return (
    <>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField select size="small" label={t('prt.for')} value={p.id} onChange={e => setTarget(e.target.value)} sx={{ minWidth: 280 }}>
          {targets.map(x => (
            <MenuItem key={x.id} value={x.id}>
              {[x.id, x.test ? t('prog.test') : '', x.portal ? t(`prt.state.${x.portal.state}`) : ''].filter(Boolean).join(' · ')}
            </MenuItem>
          ))}
        </TextField>
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 320px' }}>
          {t('prt.intro')}
        </Typography>
      </Box>
      {!portal && (
        <Card title={t('prt.state.title', { id: p.id })}>
          <EmptyState title={t('prt.off', { id: p.id })}>{t('prt.offWhy')}</EmptyState>
        </Card>
      )}
      {portal && (
        <>
          <StateCard p={p} portal={portal} missing={missing} />
          <ChecksCard p={p} checks={portal.prerequisites} />
          <Box data-testid="portal-notes" sx={{ display: 'grid' }}>
            <Card title={t('prt.notes.title')}>
              <Box component="ul" sx={{ m: 0, pl: 2.25, display: 'grid', gap: 0.5 }}>
                {!portal.backupServer && <li>{t('prt.notes.noBackup', { id: p.id })}</li>}
                <li>{t('prt.notes.readOnly')}</li>
              </Box>
            </Card>
          </Box>
          {portals.data && <ServicesCard key={p.id} p={p} portal={portal} data={portals.data} missing={missing} allowed={infra.data.allowed} onDone={done} />}
          {!portals.data && (
            <Card title={t('prt.services.title')}>
              {portals.error ? (
                <EmptyState tone="neg" title={t('prt.services.unreadable')}>
                  {portals.error}
                </EmptyState>
              ) : (
                <Muted>{t('prt.reading')}</Muted>
              )}
            </Card>
          )}
        </>
      )}
      <PendingChanges plugin="cluster" path="/pulls?repo=portal" refresh={asked} applies={t('prt.pr.applies')} always />
    </>
  );
};
