import { Progress, WarningPanel } from '@backstage/core-components';
import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type AdminServer, adminServers, canChange, fileOf, hostSilent } from '../../clusterServersAdmin';
import { useConsoleConfig } from '../../config';
import { useI18n } from '../../i18n';
import { serverProgrammes, serverStep } from '../../servers';
import { useRq } from '../../theme/consoleTheme';
import { type InfraView, useInfra, useZone } from '../../zone';
import { PendingChanges } from '../PendingChanges';
import { EmptyState, Section, TitleRow } from '../ui';
import { BackupPanel } from './BackupPanel';
import { CertificatesPanel } from './CertificatesPanel';
import { JumpForm } from './JumpForm';
import { KeycloakPanel } from './KeycloakPanel';
import { OpenBaoPanel } from './OpenBaoPanel';
import { ServerSection, SituationPill } from './ServerSection';

/** What each server is in one line: the figures it has, "—" for the ones nobody knows. */
const ServerCard = ({ s }: { s: AdminServer }) => {
  const { t } = useI18n();
  const rq = useRq();
  const { server } = s;
  const address = server?.addresses.public ?? server?.addresses.common ?? server?.addresses.admin ?? '—';
  return (
    <Box data-testid={`sad-card-${s.kind}`} sx={{ border: `1px ${server ? 'solid' : 'dashed'} ${rq.border}`, borderRadius: '8px', p: 2, display: 'grid', gap: 0.75, alignContent: 'start', bgcolor: server ? rq.sheet : 'transparent' }}>
      <Box sx={{ display: 'flex', gap: 1, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <Box component="a" href={`#server-${s.kind}`} sx={{ fontWeight: 600, color: 'inherit' }}>
          {t(`srv.kind.${s.kind}`)}
        </Box>
        <SituationPill s={s} />
      </Box>
      <Box sx={{ color: 'text.secondary' }}>
        {t('sad.f.address')}: {address}
      </Box>
      {s.kind === 'jump' && (
        <Box sx={{ color: 'text.secondary' }}>
          {t('sad.f.operators')}: {server?.operators?.length ? server.operators.join(', ') : '—'}
        </Box>
      )}
      {s.kind !== 'jump' && <Box sx={{ color: 'text.secondary' }}>{t(`srv.products.${s.kind}`)}</Box>}
    </Box>
  );
};

/** Why the host cannot be believed about these servers. */
function silentWhy(view: InfraView | undefined, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (!view?.generated || !view.servers) return t('sad.noViewWhy');
  const time = new Date(view.generated).toLocaleString();
  return t(view.opennebula === false ? 'sad.oneDown' : 'sad.staleWhy', { time });
}

/** The three servers of one cluster and the changes on their way. */
const Servers = ({ zone, program, view, zoneError }: { zone: string; program: string; view?: InfraView; zoneError?: string }) => {
  const { t } = useI18n();
  const infra = useInfra();
  const { cluster } = useConsoleConfig();
  // each change asked here, so the card of the pull requests is read again
  const [asked, setAsked] = useState(0);
  if (infra.loading && !infra.data) return <Progress />;
  const now = new Date();
  const servers = adminServers(view, infra.data, zone, program, now);
  const gitUnread = !infra.data || infra.data.serversKnown === false;
  const configOf = (component: 'backup' | 'ca') => infra.data?.serverConfigs?.find(c => c.zone === zone && c.program === program && c.component === component);
  const editable = (s: AdminServer) => !gitUnread && !!infra.data?.serverConfigs && canChange(s, infra.data) === 'yes';
  const fqdn = view?.zones.find(z => z.name === zone)?.programs.find(p => p.name === program)?.fqdn;
  const done = () => {
    setAsked(n => n + 1);
    infra.reload();
  };
  return (
    <>
      {zoneError && <WarningPanel defaultExpanded title={t('infra.unreadable')} message={zoneError} />}
      {gitUnread && <WarningPanel defaultExpanded severity="warning" title={t('sad.gitUnread')} message={t('sad.gitUnreadWhy')} />}
      {!zoneError && hostSilent(view, zone, program, now) && (
        <WarningPanel defaultExpanded severity="warning" title={t('sad.stale')} message={silentWhy(view, t)} />
      )}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
        {servers.map(s => (
          <ServerCard key={s.kind} s={s} />
        ))}
      </Box>
      <Box>
        {servers.map(s => (
          <ServerSection key={s.kind} s={s} zone={zone} program={program} who={infra.data} file={fileOf(infra.data?.servers, zone, program, s.kind)} step={view && serverStep(view, zone, program, s.kind)}>
            {s.kind === 'jump' && s.server && !gitUnread && (
              <JumpForm zone={zone} program={program} file={fileOf(infra.data?.servers, zone, program, 'jump')} server={s.server} pulls={infra.data?.pulls ?? []} onDone={done} />
            )}
            {s.kind === 'core' && s.server && (
              <>
                <KeycloakPanel own={zone === cluster.zone && program === cluster.program} numbers={s.server.keycloak} />
                <CertificatesPanel zone={zone} program={program} fqdn={fqdn} state={s.server.ca} file={configOf('ca')} pulls={infra.data?.pulls ?? []} editable={editable(s)} onDone={done} />
                <OpenBaoPanel state={s.server.openbao} />
              </>
            )}
            {s.kind === 'backup' && s.server && (
              <BackupPanel zone={zone} program={program} config={s.server.config} file={configOf('backup')} pulls={infra.data?.pulls ?? []} editable={editable(s)} onDone={done} />
            )}
          </ServerSection>
        ))}
      </Box>
      <PendingChanges plugin="cluster" path="/pulls?repo=infra" match={`console/serverset-${zone}-${program}-jump-`} refresh={asked} applies={t('sad.applies')} always={!!infra.data?.writable && servers.some(s => s.kind === 'jump' && s.server)} onCancelled={infra.reload} />
      <PendingChanges plugin="cluster" path="/pulls?repo=infra" match={`console/servercfg-${zone}-${program}-backup-`} refresh={asked} applies={t('sad.bk.applies')} onCancelled={infra.reload} />
      <PendingChanges plugin="cluster" path="/pulls?repo=infra" match={`console/servercfg-${zone}-${program}-ca-`} refresh={asked} applies={t('sad.bk.applies')} onCancelled={infra.reload} />
    </>
  );
};

/**
 * The servers of a cluster outside Kubernetes (design 2026-12-31): their state, and the changes of the jump server by
 * pull request. Cluster › Servers shows the ones of the cluster of this portal; Platform › Servers administration
 * chooses the cluster, and keeps it in the address.
 */
export const ServersAdminPage = ({ platform }: { platform?: boolean }) => {
  const { t } = useI18n();
  const { cluster } = useConsoleConfig();
  const [params, setParams] = useSearchParams();
  const { data, loading, error } = useZone();
  const view = data as InfraView | undefined;
  const choices = view ? serverProgrammes(view).filter(p => p.cluster || Object.values(p.servers).some(Boolean)) : [];
  const wanted = platform ? { zone: params.get('zone') ?? '', program: params.get('programme') ?? '' } : { zone: cluster.zone ?? '', program: cluster.program ?? '' };
  const chosen = `${wanted.zone}/${wanted.program}`;
  const known = platform ? choices.some(c => c.id === chosen) : !!wanted.zone && !!wanted.program;
  const title = t(platform ? 'nav.serversAdmin' : 'nav.clusterOwnServers');
  return (
    <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
      <TitleRow
        crumbs={[platform ? [t('nav.platform'), '/console/infrastructure/platform'] : [cluster.id, '/console/cluster'], [title]]}
        title={title}
        sub={known ? t('sad.sub', { id: chosen }) : t('sad.sub.none')}
        actions={
          platform && choices.length > 0 ? (
            <TextField
              select
              size="small"
              label={t('sad.choose')}
              value={known ? chosen : ''}
              onChange={e => {
                const [zone, programme] = e.target.value.split('/');
                setParams({ zone, programme });
              }}
              sx={{ minWidth: 200 }}
            >
              {choices.map(c => (
                <MenuItem key={c.id} value={c.id}>
                  {c.id}
                </MenuItem>
              ))}
            </TextField>
          ) : undefined
        }
      />
      {loading && !view && <Progress />}
      {!known && platform && error && <WarningPanel defaultExpanded title={t('infra.unreadable')} message={error} />}
      {!known && platform && view && (
        <Section>
          <EmptyState title={t('sad.chooseWhy')} />
        </Section>
      )}
      {!known && !platform && (
        <Section>
          <EmptyState title={t('sad.noCluster')}>{t('sad.noClusterWhy')}</EmptyState>
        </Section>
      )}
      {known && (view || !loading) && <Servers key={chosen} zone={wanted.zone} program={wanted.program} view={view} zoneError={error} />}
    </Box>
  );
};
