import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import { useClusterPost } from '../post';
import { createBlock, deleteBlock, gib, handSteps, hasServers, openSteps, SERVER_IFACES, SERVER_KINDS, serverIfaces, type ServerProgramme, serverProgrammes, serversAttention, serverStep, serverVmName, showsSensor, type StepState } from '../servers';
import { useRq } from '../theme/consoleTheme';
import { type ClusterFile, type ClusterServer, type ConsolePull, type InfraView, type ServerFile, type ServerKind, useInfra } from '../zone';
import { InfraFrame } from './InfraPages';
import { TypeToConfirm } from './InterParts';
import { PendingChanges } from './PendingChanges';
import { ResultNote, useChange } from './Requests';
import { Attention, EmptyState, Facts, Id, Pill, Section, type Tone } from './ui';

const MARKET = '/console/infrastructure/marketplace?tab=servers';
const STEP_TONE: Record<Exclude<StepState, 'plain'>, Tone> = { open: 'warn', done: 'pos', unknown: 'neu' };
const ATTENTION_LABEL: Record<string, string> = { 'srv.att.check': 'srv.att.failing', 'srv.att.noBackup': 'srv.att.missing' };

/** The checks of a network sensor, with their names in the two languages (messages/servers.ts); the others are named by the host. */
const SENSOR_CHECKS = ['suricata', 'copy', 'rules', 'wazuh'];
const checkKey = (kind: unknown, id: unknown) => (kind === 'ids' && SENSOR_CHECKS.includes(String(id)) ? `srv.check.ids.${id}` : undefined);

type Target = { p: ServerProgramme; kind: ServerKind; server: ClusterServer };
type Git = { files: ServerFile[]; clusters: ClusterFile[]; pulls: ConsolePull[]; allowed: boolean; known: boolean };

/** One server of a programme: what the host has (state, size, addresses, disks, names, checks, steps) or that it is not created. */
const ServerCard = ({ view, p, kind, git, busy, onDelete }: { view: InfraView; p: ServerProgramme; kind: ServerKind; git: Git; busy: boolean; onDelete: (t: Target) => void }) => {
  const { t } = useI18n();
  const rq = useRq();
  const server = p.servers[kind];
  const title = t(`srv.kind.${kind}`);
  const frame = { border: `1px solid ${rq.border}`, borderRadius: '8px', p: 2, display: 'grid', gap: 1.25, alignContent: 'start', minWidth: 0 };
  const host = serverStep(view, p.zone, p.program, kind);
  const hostSays = host && (host.state === 'failed' || host.state === 'refused') ? t('srv.card.host', { state: host.state, detail: (host.detail ?? '').split('\n').slice(-2).join(' ') }) : undefined;
  if (!server) {
    const why = createBlock(view, p, kind, git.files, git.pulls);
    const asked = why?.key === 'srv.block.inGit' || why?.key === 'srv.block.pull';
    // a network sensor has no data disk to keep
    const kept = kind === 'ids' ? [] : p.keptDisks.filter(d => !d.server || d.server === kind);
    return (
      <Box data-testid={`server-${p.id}-${kind}`} sx={frame}>
        <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {title}
        </Typography>
        <Typography color="text.secondary">
          {t('srv.card.notCreated')} {t(`srv.desc.${kind}`)}
        </Typography>
        {kept.map(d => (
          <Typography key={d.name} variant="body2">
            {t('srv.card.kept', { name: d.name, gb: d.gb })}
          </Typography>
        ))}
        {hostSays && (
          <Typography variant="body2" color="error">
            {hostSays}
          </Typography>
        )}
        {asked && (
          <Typography variant="body2" color="text.secondary">
            {t('srv.card.asked')}
          </Typography>
        )}
        {why && !asked && (
          <Typography variant="caption" color="text.secondary">
            {t(why.key, why.vars)}
          </Typography>
        )}
        {!why && (
          <Box>
            <Button size="small" variant="outlined" component={Link as any} to={`${MARKET}&zone=${encodeURIComponent(p.zone)}&programme=${encodeURIComponent(p.program)}`}>
              {t('ic.createInMarket')}
            </Button>
          </Box>
        )}
      </Box>
    );
  }
  const steps = handSteps(kind, server);
  const open = openSteps(steps);
  const sensor = kind === 'ids';
  // a network sensor has only the disk of the system, which goes with it
  const diskGb = server.disks.find(d => d.kind === (sensor ? 'system' : 'data'))?.gb;
  const blocked = deleteBlock(p, kind, git.files, git.clusters, git.pulls);
  const deleting = blocked?.key === 'srv.del.asked' || blocked?.key === 'srv.del.pull';
  // why Delete is not offered: its own reason first, then who may ask
  let why = blocked ? t(blocked.key, blocked.vars) : undefined;
  if (!why && git.known && !git.allowed) why = t('srv.del.onlyAdmin');
  const running = /RUNNING/i.test(server.state);
  const disksText = server.disks.length ? server.disks.map(d => `${d.name} (${d.gb} GB)`).join(' · ') : '—';
  const checkName = (c: ClusterServer['checks'][number]) => {
    const key = checkKey(kind, c.id);
    return key ? t(key) : c.label;
  };
  const checkPill = (ok: boolean | null) => {
    if (ok === true) return <Pill tone="pos">{t(sensor ? 'srv.check.ids.ok' : 'srv.check.ok')}</Pill>;
    return ok === false ? <Pill tone="neg">{t(sensor ? 'srv.check.ids.bad' : 'srv.check.bad')}</Pill> : <Pill plain>{t('srv.check.unknown')}</Pill>;
  };
  return (
    <Box data-testid={`server-${p.id}-${kind}`} sx={frame}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {title}
        </Typography>
        {deleting && <Pill tone="info">{t('srv.state.deleting')}</Pill>}
        {!deleting && <Pill tone={running ? 'pos' : 'warn'}>{running ? t('srv.state.running') : server.state}</Pill>}
        {open > 0 && <Pill tone="warn">{t('srv.stepsOpen', { n: open })}</Pill>}
      </Box>
      <Id>{server.name}</Id>
      <Facts
        labelWidth={110}
        items={[
          [t('img.image'), <Id key="i">{server.image ?? '—'}</Id>],
          [t('srv.size'), `${t(sensor ? 'srv.card.sizeSystem' : 'srv.card.size', { cpu: server.cpu ?? '—', mem: gib(server.memoryMb), gb: diskGb ?? '—' })}${server.disks.some(d => d.kind === 'vault') ? t('srv.card.vault') : ''}`],
          ...serverIfaces(kind).map(
            i =>
              [
                `${i.eth} ${t(`net.role.${i.role}`)}`,
                <span key={i.eth}>
                  {i.role === 'span' ? t('srv.span.noAddress') : <Id>{server.addresses[i.role] ?? '—'}</Id>}
                  {kind === 'backup' && i.role === 'common' ? ` · ${t('srv.card.outbound')}` : ''}
                </span>,
              ] as [ReactNode, ReactNode],
          ),
          [t('srv.disks'), sensor && server.disks.length ? t('srv.card.lost', { disk: disksText }) : disksText],
          [t('srv.dns'), server.aliases.length ? <Id key="d">{server.aliases.join(' · ')}</Id> : '—'],
          // a jump server: its two lists as the host has them (operators by name only) and its key towards the cluster
          ...(kind === 'jump'
            ? ([
                [t('srv.card.adminCidrs'), server.adminCidrs?.length ? <Id key="c">{server.adminCidrs.join(' · ')}</Id> : '—'],
                [t('srv.card.operators'), server.operators?.length ? server.operators.join(' · ') : '—'],
                [t('srv.card.keyFp'), server.keyFingerprint ? <Id key="k">{server.keyFingerprint}</Id> : '—'],
              ] as Array<[ReactNode, ReactNode]>)
            : []),
        ]}
      />
      <Box sx={{ display: 'grid', gap: 0.5 }}>
        <Typography variant="caption" color="text.secondary">
          {t('srv.card.checks')}
        </Typography>
        {server.checks.length === 0 && <Typography variant="body2">{t('srv.card.noChecks')}</Typography>}
        {server.checks.map(c => (
          <Box key={c.id} data-testid={`check-${p.id}-${kind}-${c.id}`} sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', py: 0.5, borderTop: `1px solid ${rq.rule}` }}>
            <Box component="span" sx={{ fontWeight: 500, flex: '0 0 auto' }}>
              {checkName(c)}
            </Box>
            {/* the date of the rules is information, not a verdict */}
            {!(sensor && c.id === 'rules' && c.ok) && checkPill(c.ok)}
            {c.detail && (
              <Typography variant="caption" color="text.secondary" sx={{ flex: '1 1 160px', minWidth: 0 }}>
                {c.detail}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
      <Box sx={{ display: 'grid', gap: 0.5 }}>
        <Typography variant="caption" color="text.secondary">
          {t('srv.card.steps')}
        </Typography>
        <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5 }}>
          {steps.map(s => (
            <li key={s.key} data-testid={`step-${p.id}-${kind}-${s.check ?? 'plain'}`}>
              {t(s.key, { zone: p.zone, program: p.program, address: server.addresses.public ?? '—' })} {s.state !== 'plain' && <Pill tone={STEP_TONE[s.state]} plain={s.state === 'unknown'}>{t(`srv.step.state.${s.state}`)}</Pill>}
            </li>
          ))}
        </Box>
      </Box>
      {hostSays && (
        <Typography variant="body2" color="error">
          {hostSays}
        </Typography>
      )}
      <Box sx={{ display: 'grid', gap: 0.5, justifyItems: 'start' }}>
        <Button size="small" variant="outlined" color="error" disabled={!!why || busy} onClick={() => onDelete({ p, kind, server })} aria-label={t('srv.deleteId', { name: server.name })}>
          {t('srv.delete')}
        </Button>
        {why && (
          <Typography variant="caption" color="text.secondary">
            {why}
          </Typography>
        )}
      </Box>
    </Box>
  );
};

/**
 * Platform › Cluster servers: the core, backup and jump servers and the network sensor of each programme as the host has
 * them, what needs attention, and Delete, which asks the name of the VM and opens a pull request (the data disk is kept,
 * except for a network sensor, which has none; a core server stays while its programme has a Kubernetes cluster). New
 * ones: the Marketplace.
 */
export const ClusterServersPage = () => {
  const { t } = useI18n();
  const infra = useInfra();
  const post = useClusterPost();
  const { note, busy, run } = useChange(infra.reload);
  const [target, setTarget] = useState<Target | undefined>();
  const git: Git = { files: infra.data?.servers ?? [], clusters: infra.data?.clusters ?? [], pulls: infra.data?.pulls ?? [], allowed: !!infra.data?.allowed, known: !!infra.data };
  const go = (x: Target) => {
    setTarget(undefined);
    run(() => post('/infra/servers/delete', { zone: x.p.zone, program: x.p.program, kind: x.kind }), a => t(x.kind === 'ids' ? 'srv.del.openedIds' : 'srv.del.opened', { n: a.pull?.number ?? '', name: x.server.name }));
  };
  return (
    <InfraFrame
      title={t('nav.clusterServers')}
      crumb={t('nav.clusterServers')}
      sub={t('srv.page.sub')}
      actions={
        <Button variant="contained" component={Link as any} to={MARKET}>
          {t('ic.createInMarket')}
        </Button>
      }
    >
      {view => {
        if (!hasServers(view)) {
          return (
            <Section>
              <EmptyState title={t('srv.older')}>{t('srv.olderWhy')}</EmptyState>
            </Section>
          );
        }
        const programmes = serverProgrammes(view);
        const attention = serversAttention(view, programmes);
        const cidr = (p: ServerProgramme, role: string) => p.nets.find(n => n.role === role)?.cidr ?? '—';
        return (
          <Box>
            {target && (
              <TypeToConfirm
                title={t('srv.del.title', { name: target.server.name })}
                text={t(target.kind === 'ids' ? 'srv.del.textIds' : 'srv.del.text', { file: `${target.p.zone}-${target.p.program}-${target.kind}.json`, disk: target.server.disks.find(d => d.kind === 'data')?.name ?? `${serverVmName(target.p.zone, target.p.program, target.kind)}-data`, gb: target.server.disks.find(d => d.kind === 'system')?.gb ?? '—' })}
                name={target.server.name}
                busy={busy}
                onYes={() => go(target)}
                onNo={() => setTarget(undefined)}
              />
            )}
            <Box sx={{ mb: note ? 3 : 0 }}>
              <ResultNote note={note} />
            </Box>
            {attention.length > 0 && (
              <Section title={t('srv.page.attention')} id="servers-attention">
                <Attention
                  items={attention.map(a => ({
                    tone: a.tone,
                    label: t(ATTENTION_LABEL[a.key] ?? 'srv.att.host'),
                    what: t(a.key, { ...a.vars, server: a.vars.kind ? t(`srv.kind.${a.vars.kind}`) : '', ...(checkKey(a.vars.kind, a.vars.check) ? { label: t(checkKey(a.vars.kind, a.vars.check)!) } : {}) }).replace(/ — $/, ''),
                    why: a.why ? t(a.why.key, a.why.vars) : undefined,
                  }))}
                />
              </Section>
            )}
            {programmes.length === 0 && (
              <Section>
                <EmptyState title={t('srv.page.none')}>{t('srv.page.noneWhy')}</EmptyState>
              </Section>
            )}
            {programmes.map(p => (
              <Section
                key={p.id}
                id={`servers-${p.zone}-${p.program}`}
                title={
                  <>
                    {p.id} {p.test && <Pill plain>{t('prog.test')}</Pill>}
                  </>
                }
                meta={[p.cluster ? t('srv.page.cluster', { cluster: p.cluster }) : t('srv.page.noCluster'), ...SERVER_IFACES.map(i => `${t(`net.role.${i.role}`)} ${cidr(p, i.role)}`)].join(' · ')}
              >
                <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))' }}>
                  {SERVER_KINDS.filter(kind => kind !== 'ids' || showsSensor(view, p)).map(kind => (
                    <ServerCard key={kind} view={view} p={p} kind={kind} git={git} busy={busy} onDelete={setTarget} />
                  ))}
                </Box>
              </Section>
            ))}
            <PendingChanges plugin="cluster" path="/pulls?repo=infra" match="console/server" refresh={note} applies={t('srv.pr.applies')} always />
          </Box>
        );
      }}
    </InfraFrame>
  );
};
