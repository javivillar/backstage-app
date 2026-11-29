import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { SegKind } from '../interconnection';
import { type Addressing, ifacesKey, type NodeIfaces, plannedNetworks, type PlannedNet, type ProgrammeNet, purposeKey, routerKey } from '../programmeNetworks';
import { Badge } from './Badge';
import { TONES } from './Flow';
import { Table } from './NetworkPage';
import { Id } from './ui';

/**
 * The pieces every page uses to show the networks of a segregation: the state of a network (created, not in
 * OpenNebula, or created at the next apply of the host), what the pull request of a new segregation creates, and what
 * the interfaces of the nodes of a cluster are.
 */

/** Created / Not in OpenNebula / At the next apply of the host. */
export const NetStateBadge = ({ net }: { net: ProgrammeNet }) => {
  const { t } = useI18n();
  if (net.state === 'pending') return <Badge label={t('net.state.pending')} {...TONES.info} />;
  if (net.state === 'missing') return <Badge label={t('net.state.missing')} {...TONES.bad} />;
  const drift = net.live?.drift ?? [];
  return <Badge label={drift.length ? drift.join('; ') : t('net.state.created')} {...TONES[drift.length ? 'warn' : 'ok']} />;
};

/** The rows of a table of planned networks: name, subnet, VLAN, leg on the zone router, what it is for. */
function planRows(nets: PlannedNet[], kind: SegKind, t: (k: string) => string): ReactNode[][] {
  return nets.map(x => [<Id>{x.name}</Id>, x.cidr ? <Id>{x.cidr}</Id> : '—', String(x.vlan ?? '—'), t(routerKey(kind, x.role)), t(purposeKey(kind, x.role))]);
}

/**
 * Marketplace › Segregations: the networks the pull request creates, before it is opened. Five for a programme, two
 * for a landing or integration zone, and the two of <zone>/common when it is the first segregation of the zone.
 */
export const NetworksPreview = ({ zone, name, kind, n, commonN, at, max }: { zone: string; name: string; kind: SegKind; n?: number; commonN?: number; at: Addressing; max: number }) => {
  const { t } = useI18n();
  const id = `${zone}/${name || '…'}`;
  const mine = plannedNetworks(zone, name || '…', n, kind, at);
  const common = commonN === undefined ? [] : plannedNetworks(zone, 'common', commonN, 'common', at);
  return (
    <Box data-testid="networks-preview" sx={{ display: 'grid', gap: 1 }}>
      <Typography component="h4" sx={{ fontSize: 14, fontWeight: 600, m: 0 }}>
        {t('net.preview.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {kind === 'programme' ? t('net.preview.programme', { id, n: n ?? '?' }) : t('net.preview.other', { id })}
        {common.length > 0 && ` ${t('net.preview.common', { id: `${zone}/common` })}`}
      </Typography>
      <Table head={[t('zone.network'), t('net.col.subnet'), 'VLAN', t('net.col.router'), t('net.col.purpose')]} rows={[...planRows(mine, kind, t), ...planRows(common, 'common', t)]} />
      <Typography variant="body2" color="text.secondary">
        {kind === 'programme' && `${t('net.preview.vms')} `}
        {t('net.preview.limit', { max })}
      </Typography>
    </Box>
  );
};

/** What the interfaces of the nodes of a cluster are today, in a sentence. */
export const NodeIfacesNote = ({ ifaces }: { ifaces: NodeIfaces }) => {
  const { t } = useI18n();
  return (
    <Typography data-testid="node-ifaces" variant="body2" color="text.secondary">
      {t(ifacesKey(ifaces))}
    </Typography>
  );
};
