import { Link } from '@backstage/core-components';
import type { SvgIconComponent } from '@mui/icons-material';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import BackupIcon from '@mui/icons-material/Backup';
import CloudIcon from '@mui/icons-material/Cloud';
import CodeIcon from '@mui/icons-material/Code';
import ComputerIcon from '@mui/icons-material/Computer';
import DnsIcon from '@mui/icons-material/Dns';
import FolderIcon from '@mui/icons-material/Folder';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafety';
import HubIcon from '@mui/icons-material/Hub';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import LanIcon from '@mui/icons-material/Lan';
import MemoryIcon from '@mui/icons-material/Memory';
import RadarIcon from '@mui/icons-material/Radar';
import RouterIcon from '@mui/icons-material/Router';
import ShieldIcon from '@mui/icons-material/Shield';
import StorageIcon from '@mui/icons-material/Storage';
import SyncIcon from '@mui/icons-material/Sync';
import TerminalIcon from '@mui/icons-material/Terminal';
import VpnLockIcon from '@mui/icons-material/VpnLock';
import Box from '@mui/material/Box';
import { alpha, useTheme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { componentTitle, type InterZone, type Seg, type SiteRole, type SlotState } from '../interconnection';
import { type Addressing, NET_PICTURE_ORDER, type NetRole, NODE_IFACES, nodeInterfaces, type ProgrammeNet, programmeNetworks } from '../programmeNetworks';
import { MONO, type RqTokens, useRq } from '../theme/consoleTheme';
import type { CatalogZone, ClusterServer as ClusterServerLive, InfraView, ServerKind, Zone, ZoneProgram } from '../zone';
import { choose } from './ui';

/**
 * Platform › Overview › Architecture: the site as the host publishes it, drawn. The host and what it serves, one lane
 * per classification zone with its router and its segregations (the cluster of each programme, the components of the
 * landing or integration zone, common), and the other site of the interconnection as a placeholder: it is another
 * OpenNebula this console does not read. Every colour comes from the theme of the console (day and night); dashed is
 * planned or missing; the lines that move are the routes of a router that exists (still with prefers-reduced-motion).
 *
 * A programme shows its five networks (public, private, backup, admin, common), each in its colour: the ones with a leg
 * on the zone router move with it, the private one with the cluster VNF, the backup one is isolated and never moves,
 * and one the host has not created yet is dashed. Under its cluster, the three interfaces of every node, and the
 * cluster servers: planned (dashed) until the host reports them, then hung from their own network (backup on backup,
 * jump on admin, core on common) with their state and address there. A network sensor is never planned: it is drawn
 * when the host reports it, beside the public network and joined to it by a copy of its traffic.
 */

/** One hue per zone, in the order of the catalog; lighter on the night theme. */
const ZONE_HUES = { light: ['#1f6fd0', '#1d8a4a', '#6b55a8', '#b7791f', '#0e7c86', '#b0447a'], dark: ['#6aa6f0', '#4cc488', '#a996e6', '#f0b35a', '#5ccfd9', '#f08cc0'] };
const REMOTE_HUE = { light: '#c8751a', dark: '#f0b35a' };
/** One hue per network of a programme, the ones of the design picture; lighter on the night theme. */
const NET_HUES: Record<'light' | 'dark', Record<NetRole, string>> = {
  light: { public: '#0c4595', private: '#0f763c', backup: '#8a5a00', admin: '#a3264b', common: '#5b3fa8' },
  dark: { public: '#6ea8ff', private: '#5fd08a', backup: '#e0b04a', admin: '#ff8fae', common: '#b79cff' },
};

export type ArchColours = { dark: boolean; rq: RqTokens; hue: (i: number) => string; net: (role: NetRole) => string; remote: string; wash: (c: string) => string; line: (c: string) => string };

/** The colours of the architecture diagrams, from the mode of the console theme. */
export function useArchColours(): ArchColours {
  const dark = useTheme().palette.mode === 'dark';
  const rq = useRq();
  const hues = dark ? ZONE_HUES.dark : ZONE_HUES.light;
  return {
    dark,
    rq,
    hue: i => hues[i % hues.length],
    net: role => (dark ? NET_HUES.dark : NET_HUES.light)[role],
    remote: dark ? REMOTE_HUE.dark : REMOTE_HUE.light,
    wash: c => alpha(c, dark ? 0.12 : 0.07),
    line: c => alpha(c, dark ? 0.55 : 0.45),
  };
}

type Dot = 'ok' | 'warn' | 'bad' | 'off';
const dotColour = (rq: RqTokens, d: Dot) => ({ ok: rq.positive, warn: rq.warning, bad: rq.negative, off: rq.control })[d];
const SLOT_DOT: Record<SlotState, Dot> = { running: 'ok', creating: 'warn', git: 'warn', waiting: 'warn', stopped: 'warn', failed: 'bad', missing: 'off' };
const vmDot = (state?: string): Dot => {
  if (!state) return 'off';
  if (/RUNNING|ACTIVE/.test(state)) return 'ok';
  return /FAIL|ERROR|UNKNOWN/.test(state) ? 'bad' : 'warn';
};

/** A moving dashed line: a route in use. Horizontal or vertical; still when the user asks for less motion. */
const FlowLine = ({ colour, vertical, length, moving = true }: { colour: string; vertical?: boolean; length?: number | string; moving?: boolean }) => (
  <Box
    aria-hidden
    data-flow={moving ? 'moving' : 'still'}
    sx={{
      flex: 'none',
      alignSelf: vertical ? 'center' : 'stretch',
      width: vertical ? 2 : length ?? '100%',
      height: vertical ? length ?? 16 : 2,
      backgroundImage: `linear-gradient(${vertical ? '180deg' : '90deg'}, ${colour} 55%, transparent 55%)`,
      backgroundSize: vertical ? '2px 10px' : '10px 2px',
      opacity: moving ? 1 : 0.6,
      animation: moving ? `${vertical ? 'rqFlowY' : 'rqFlowX'} 0.9s linear infinite` : 'none',
      '@keyframes rqFlowX': { to: { backgroundPosition: '10px 0' } },
      '@keyframes rqFlowY': { to: { backgroundPosition: '0 10px' } },
      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}
  />
);

/** A piece of the diagram: icon, name, state dot and a line under it; dashed when it does not exist yet. */
const Tile = ({ icon: Icon, title, sub, dot, colour, dashed, strong }: { icon?: SvgIconComponent; title: ReactNode; sub?: ReactNode; dot?: Dot; colour: string; dashed?: boolean; strong?: boolean }) => {
  const c = useArchColours();
  return (
    <Box
      data-dashed={dashed ? 'true' : undefined}
      sx={{ border: `1px ${dashed ? 'dashed' : 'solid'} ${dashed ? c.rq.control : c.line(colour)}`, borderRadius: '10px', bgcolor: choose([[dashed, 'transparent'], [strong, c.wash(colour)]], c.rq.sheet), px: 1.25, py: 1, display: 'flex', gap: 1, alignItems: 'center', minWidth: 0, color: dashed ? c.rq.muted : c.rq.ink }}
    >
      {Icon && <Icon sx={{ fontSize: 18, color: dashed ? c.rq.control : colour, flex: 'none' }} />}
      <Box sx={{ minWidth: 0, display: 'grid' }}>
        <Box component="span" sx={{ fontSize: 13, fontWeight: 600, display: 'flex', gap: 0.75, alignItems: 'center', overflowWrap: 'anywhere' }}>
          {title}
          {dot && <Box component="span" aria-hidden data-dot={dot} sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: dotColour(c.rq, dot), flex: 'none' }} />}
        </Box>
        {sub && (
          <Box component="span" sx={{ fontSize: 11, lineHeight: '15px', color: c.rq.muted, overflowWrap: 'anywhere' }}>
            {sub}
          </Box>
        )}
      </Box>
    </Box>
  );
};

/** The small upper-case heading of a container. */
const Cap = ({ children, colour }: { children: ReactNode; colour: string }) => (
  <Box component="span" sx={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: colour, overflowWrap: 'anywhere' }}>
    {children}
  </Box>
);

/** A small round mark in the colour of a network. */
const NetDot = ({ net: role }: { net: NetRole }) => {
  const c = useArchColours();
  return <Box component="span" aria-hidden data-net-dot={role} sx={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', bgcolor: c.net(role), flex: 'none' }} />;
};

/** The line of a network: moving when its router or VNF runs, solid when isolated, dashed while the host has not created it. */
const Rail = ({ net, moving }: { net: ProgrammeNet; moving: boolean }) => {
  const c = useArchColours();
  if (net.state !== 'created') return <Box aria-hidden sx={{ height: 0, borderTop: `2px dashed ${c.rq.control}` }} />;
  if (net.role === 'backup') return <Box aria-hidden sx={{ height: 2, bgcolor: c.net(net.role) }} />;
  return <FlowLine colour={c.net(net.role)} moving={moving} />;
};

/**
 * The cluster servers of a programme (core, backup, jump), on its own networks. One the host reports (topology.json,
 * servers of the programme) is drawn with its state and its addresses; one that does not exist yet is drawn dashed,
 * as planned, with the networks it would go on.
 */
type ServerSpec = { kind: ServerKind; label: string; icon: SvgIconComponent; home: NetRole; nets: NetRole[] };
const SERVERS: ServerSpec[] = [
  { kind: 'core', label: 'net.arch.coreServer', icon: VpnLockIcon, home: 'common', nets: ['common', 'backup', 'admin'] },
  { kind: 'backup', label: 'net.arch.backupServer', icon: BackupIcon, home: 'backup', nets: ['backup', 'common', 'admin'] },
  { kind: 'jump', label: 'net.arch.jump', icon: TerminalIcon, home: 'admin', nets: ['public', 'admin'] },
];
/** The network sensor: its address is on common, and it is drawn beside the public network, whose traffic it gets a copy of. */
const SENSOR: ServerSpec = { kind: 'ids', label: 'net.arch.sensor', icon: RadarIcon, home: 'common', nets: ['common', 'admin'] };

/** A cluster server hung from its own network (backup on backup, jump on admin, core on common): its state and its address there. */
const ServerOnNet = ({ p, live, colour }: { p: ServerSpec; live?: ClusterServerLive; colour: string }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const Icon = p.icon;
  const ip = live?.addresses[p.home as keyof ClusterServerLive['addresses']];
  return (
    <Box
      data-server={p.kind}
      data-state={live ? live.state : 'planned'}
      data-dashed={live ? undefined : 'true'}
      title={live ? `${live.name} · ${live.state}` : t('net.arch.on', { nets: p.nets.map(role => t(`net.role.${role}`)).join(' + ') })}
      sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', justifySelf: 'start', border: `1px ${live ? 'solid' : 'dashed'} ${live ? c.line(colour) : c.rq.control}`, borderRadius: '6px', px: 0.75, py: 0.25, fontSize: 10.5, lineHeight: '15px', color: live ? c.rq.ink : c.rq.muted }}
    >
      <Icon sx={{ fontSize: 13 }} />
      <span>{t(p.label)}</span>
      <Box component="span" sx={{ fontFamily: MONO, color: c.rq.muted }}>{live ? ip ?? live.state : t('net.arch.plannedShort')}</Box>
      {live && <Box component="span" aria-hidden data-dot={vmDot(live.state)} sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: dotColour(c.rq, vmDot(live.state)), flex: 'none' }} />}
    </Box>
  );
};

/** The network sensor beside the public network, joined by a copy of its traffic: the line moves while the host says that the copy arrives, and the words say it too. */
const SensorOnCopy = ({ live, colour }: { live: ClusterServerLive; colour: string }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const arrives = live.checks.find(x => x.id === 'copy')?.ok;
  const state = choose([[arrives === true, 'srv.check.ids.ok'], [arrives === false, 'srv.check.ids.bad']], 'srv.check.unknown');
  // not known has no colour of its own: it must not look like a copy that arrives
  const line = choose([[arrives === true, c.net('public')], [arrives === false, c.rq.negative]], c.rq.control);
  return (
    <Box data-copy={choose([[arrives === true, 'arriving'], [arrives === false, 'stopped']], 'unknown')} title={t('srv.desc.ids')} sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
      <Box component="span" sx={{ display: 'grid', alignContent: 'center' }}>
        <FlowLine colour={line} length={18} moving={arrives === true} />
      </Box>
      <Box component="span" sx={{ fontSize: 10.5, lineHeight: '15px', color: c.rq.muted }}>
        {t('net.arch.copy', { state: t(state) })}
      </Box>
      <ServerOnNet p={SENSOR} live={live} colour={colour} />
    </Box>
  );
};

/** The networks of a programme as a small bus: one line per network, in the order of the design picture. */
const NetRails = ({ nets, routerUp, vnfUp, servers, colour }: { nets: ProgrammeNet[]; routerUp: boolean; vnfUp: boolean; servers?: ZoneProgram['servers']; colour?: string }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const pending = nets.filter(x => x.state === 'pending').length;
  return (
    <Box data-nets sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
      <Cap colour={c.rq.muted}>{t('net.arch.networks')}</Cap>
      {NET_PICTURE_ORDER.flatMap(role => nets.filter(x => x.role === role)).map(x => {
        const made = x.state === 'created';
        const moving = made && (x.onRouter ? routerUp : x.role === 'private' && vnfUp);
        return (
          <Box
            key={x.role}
            data-net={x.role}
            data-state={x.state}
            title={`${x.name}${x.vlan !== undefined && x.vlan !== '' ? ` · VLAN ${x.vlan}` : ''} · ${t(`net.state.${x.state}`)}`}
            sx={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', columnGap: 0.75, alignItems: 'center' }}
          >
            <Box sx={{ display: 'grid', alignContent: 'center', height: 12 }}>
              <Rail net={x} moving={moving} />
            </Box>
            <Box sx={{ display: 'flex', columnGap: 0.75, alignItems: 'baseline', flexWrap: 'wrap', minWidth: 0 }}>
              <Box component="span" sx={{ fontSize: 11, fontWeight: 600, color: made ? c.net(x.role) : c.rq.muted }}>
                {t(`net.role.${x.role}`)}
              </Box>
              {x.cidr && (
                <Box component="span" sx={{ fontFamily: MONO, fontSize: 10.5, color: c.rq.muted, overflowWrap: 'anywhere' }}>
                  {x.cidr}
                </Box>
              )}
            </Box>
            {colour &&
              SERVERS.filter(p => p.home === x.role && servers?.[p.kind]).map(p => (
                <Box key={p.kind} sx={{ gridColumn: 2, display: 'grid', mt: 0.25 }}>
                  <ServerOnNet p={p} live={servers?.[p.kind]} colour={colour} />
                </Box>
              ))}
            {colour && x.role === 'public' && servers?.ids && (
              <Box sx={{ gridColumn: 2, display: 'grid', mt: 0.25 }}>
                <SensorOnCopy live={servers.ids} colour={colour} />
              </Box>
            )}
          </Box>
        );
      })}
      {pending > 0 && (
        <Box component="span" sx={{ fontSize: 10.5, lineHeight: '14px', color: c.rq.muted }}>
          {t('net.arch.pending', { n: pending })}
        </Box>
      )}
    </Box>
  );
};

/** The interfaces of every node of a cluster: solid the ones its nodes have, dashed the ones they get when recreated. */
const NodeIfaces = ({ seg }: { seg: Seg }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const ifaces = nodeInterfaces(seg.live?.vms ?? [], seg.live?.networks ?? []);
  // eth0 is the interface a node always had; the other two only count when the host publishes them
  const has = (role: 'private' | 'backup' | 'admin') => (ifaces.known ? ifaces.has[role] : role === 'private');
  const state = choose<'three' | 'one' | 'design'>([[!ifaces.known, 'design'], [ifaces.three, 'three']], 'one');
  return (
    <Box data-ifaces={state} sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
        {NODE_IFACES.map(i => (
          <Box
            key={i.eth}
            component="span"
            data-iface={i.eth}
            data-dashed={has(i.role) ? undefined : 'true'}
            sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', border: `1px ${has(i.role) ? 'solid' : 'dashed'} ${has(i.role) ? c.line(c.net(i.role)) : c.rq.control}`, borderRadius: '6px', px: 0.75, py: 0.25, fontSize: 10.5, lineHeight: '15px', color: has(i.role) ? c.rq.ink : c.rq.muted }}
          >
            <NetDot net={i.role} />
            <Box component="span" sx={{ fontFamily: MONO }}>{i.eth}</Box>
            {t(`net.iface.${i.role}`)}
          </Box>
        ))}
      </Box>
      <Box component="span" sx={{ fontSize: 10.5, lineHeight: '14px', color: c.rq.muted }}>
        {t(`net.arch.ifaces.${state}`)}
      </Box>
    </Box>
  );
};

const PlannedServers = ({ colour, servers, all }: { colour: string; servers?: ZoneProgram['servers']; all: boolean }) => {
  const c = useArchColours();
  const { t } = useI18n();
  // a server the host reports leaves this list and hangs from its network (unless there are no networks drawn)
  const shown = [...SERVERS.filter(p => all || !servers?.[p.kind]), ...(all && servers?.ids ? [SENSOR] : [])];
  if (!shown.length) return null;
  return (
    <Box data-planned sx={{ display: 'grid', gap: 0.75, minWidth: 0 }}>
      <Cap colour={c.rq.muted}>{t('net.arch.planned')}</Cap>
      {shown.map(p => {
        const live = servers?.[p.kind];
        return (
          <Tile
            key={p.kind}
            icon={p.icon}
            title={t(p.label)}
            sub={
              <Box component="span" data-server={p.kind} data-state={live ? live.state : 'planned'} sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
                {live ? (
                  live.addresses[p.home as keyof ClusterServerLive['addresses']] ?? live.state
                ) : (
                  <>
                    {p.nets.map(role => (
                      <NetDot key={role} net={role} />
                    ))}
                    {t('net.arch.on', { nets: p.nets.map(role => t(`net.role.${role}`)).join(' + ') })}
                  </>
                )}
              </Box>
            }
            dot={live ? vmDot(live.state) : undefined}
            colour={colour}
            dashed={!live}
          />
        );
      })}
    </Box>
  );
};

const COMPONENT_ICON: Record<string, SvgIconComponent> = { apisix: ShieldIcon, sftpgo: FolderIcon, kafka: HubIcon, forge: CodeIcon };

/** A segregation inside its zone lane: the cluster of a programme, the pieces of a landing or integration zone, common. */
const SegBox = ({ seg, colour, inter, at, routerUp }: { seg: Seg; colour: string; inter?: InterZone; at: Addressing; routerUp: boolean }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const cluster = seg.live?.cluster;
  const roles = cluster?.roles ?? {};
  const count = (r: string) => Number(roles[r] ?? 0);
  const box = { border: `1px solid ${c.line(colour)}`, borderRadius: '12px', bgcolor: c.rq.sheet, p: 1.25, display: 'grid', gap: 1, alignContent: 'start', minWidth: 0 };
  const head = (
    <Link to={`/console/infrastructure/platform/${seg.zone}/${seg.name}`} style={{ textDecoration: 'none' }}>
      <Cap colour={colour}>
        {seg.id}
        {cluster ? ` · ${t('shell.cluster')}` : ''}
      </Cap>
    </Link>
  );
  if (seg.kind === 'common') {
    return (
      <Box data-seg={seg.id} data-kind="common" sx={box}>
        {head}
        <Tile icon={HealthAndSafetyIcon} title="ClamAV" sub={seg.vms ? t('ic.arch.clamav') : t('ic.arch.clamavPlanned')} dot={seg.vms ? 'ok' : undefined} colour={colour} dashed={!seg.vms} />
      </Box>
    );
  }
  if (seg.kind === 'landing' || seg.kind === 'integration') {
    return (
      <Box data-seg={seg.id} data-kind={seg.kind} sx={{ ...box, borderWidth: 1.5, borderColor: colour }}>
        {head}
        {(inter?.slots ?? []).map(s => (
          <Tile
            key={s.key}
            icon={COMPONENT_ICON[s.component]}
            title={componentTitle(s.component, s.traffic)}
            sub={s.state === 'missing' ? t('ic.state.missing') : `${s.rows[0]?.address ?? t(`ic.state.${s.state}`)}`}
            dot={s.state === 'missing' ? undefined : SLOT_DOT[s.state]}
            colour={colour}
            dashed={s.state === 'missing'}
          />
        ))}
      </Box>
    );
  }
  // nothing to derive the networks of a programme that is in OpenNebula and not in network.toml
  const nets = seg.declared || seg.live?.networks.length ? programmeNetworks(seg.zone, seg.name, 'programme', seg.live?.networks ?? [], { n: seg.n, ...at }) : [];
  return (
    <Box data-seg={seg.id} data-kind="programme" sx={box}>
      {head}
      {nets.length > 0 && <NetRails nets={nets} routerUp={routerUp} vnfUp={!!cluster && /RUNNING/.test(cluster.state)} servers={seg.live?.servers} colour={colour} />}
      {cluster ? (
        <>
          <Tile icon={LanIcon} title={<>VNF · VIP <NetDot net="public" /><NetDot net="private" /></>} sub={`${cluster.vip ?? '—'} · ${cluster.name}`} dot={vmDot(cluster.state)} colour={colour} strong />
          <FlowLine colour={colour} vertical length={10} moving={/RUNNING/.test(cluster.state)} />
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <Tile icon={AccountTreeIcon} title={t('ic.arch.masters', { n: count('master') })} colour={colour} />
            <Tile icon={MemoryIcon} title={t('ic.arch.workers', { n: count('worker') })} colour={colour} />
          </Box>
          <Tile icon={StorageIcon} title={count('storage') ? t('ic.arch.storage', { n: count('storage') }) : t('ic.arch.noStorage')} colour={colour} dashed={!count('storage')} />
          <NodeIfaces seg={seg} />
        </>
      ) : (
        <Tile title={t('ic.zones.noCluster')} sub={<Link to="/console/infrastructure/marketplace?tab=clusters">{t('ic.arch.add')}</Link>} colour={colour} dashed />
      )}
      <PlannedServers colour={colour} servers={seg.live?.servers} all={nets.length === 0} />
    </Box>
  );
};

/** One lane per classification zone: its router on top, the routes down to each segregation. */
const ZoneLane = ({ z, live, segs, inter, colour }: { z: CatalogZone; live?: Zone; segs: Seg[]; inter: InterZone[]; colour: string }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const router = live?.router;
  const routerVm = router?.vms[0];
  const routerUp = !!router?.exists && vmDot(routerVm?.state) === 'ok';
  const clusters = segs.filter(s => s.cluster).length;
  const order: Record<string, number> = { programme: 0, landing: 1, integration: 1, common: 2 };
  const sorted = [...segs].sort((a, b) => order[a.kind] - order[b.kind] || (a.n ?? 0) - (b.n ?? 0));
  const empty = segs.length === 0;
  return (
    <Box
      data-zone={z.name}
      sx={{ flex: `${Math.max(1, segs.length)} 0 ${empty ? 170 : segs.length * 190}px`, minWidth: 0, border: `1px ${empty ? 'dashed' : 'solid'} ${c.line(colour)}`, borderRadius: '16px', bgcolor: c.wash(colour), p: 1.5, display: 'flex', flexDirection: 'column', gap: 0 }}
    >
      <Cap colour={colour}>
        {z.label ?? z.name}
        {z.block ? ` ${z.block}` : ''}
        {empty ? '' : ` · ${t('ic.arch.segs', { n: segs.length })} · ${t('ic.arch.clusters', { n: clusters })}`}
      </Cap>
      <Box sx={{ alignSelf: 'center', width: 'min(100%, 230px)', mt: 1.25 }}>
        <Tile
          icon={RouterIcon}
          title={router?.name ?? `vr-${z.name}`}
          sub={router?.exists ? `${t('ic.arch.router')} · ${routerVm?.ips[0] ?? live?.transit?.routerIp ?? routerVm?.state ?? ''}` : t('ic.arch.planned')}
          dot={router?.exists ? vmDot(routerVm?.state) : undefined}
          colour={colour}
          dashed={!router?.exists}
          strong
        />
      </Box>
      {empty ? (
        <Box sx={{ mt: 1.5, fontSize: 12, color: c.rq.muted }}>{z.enabled ? t('ic.zones.empty') : t('ic.zones.reservedSub')}</Box>
      ) : (
        <>
          <FlowLine colour={colour} vertical length={14} moving={routerUp} />
          <Box sx={{ px: `calc(50% / ${sorted.length})` }}>
            <FlowLine colour={colour} moving={routerUp} />
          </Box>
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: `repeat(${sorted.length}, minmax(0, 1fr))`, alignItems: 'start' }}>
            {sorted.map(s => (
              <Box key={s.id} sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <FlowLine colour={colour} vertical length={14} moving={routerUp} />
                <SegBox seg={s} colour={colour} inter={inter.find(i => i.seg.id === s.id)} at={{ block: z.block ?? live?.block, vlanBase: z.vlanBase }} routerUp={routerUp} />
              </Box>
            ))}
          </Box>
        </>
      )}
    </Box>
  );
};

export const PlatformArchitecture = ({ view, segs, inter, role }: { view: InfraView; segs: Seg[]; inter: InterZone[]; role: SiteRole }) => {
  const c = useArchColours();
  const { t } = useI18n();
  const catalog: CatalogZone[] = view.catalog ?? view.zones.map(z => ({ name: z.name, label: z.label, status: z.status, enabled: true, block: z.block, programs: [] }));
  // the zones in use first; the hue of a zone stays the one of its place in the catalog
  const lanes = catalog.map((z, i) => ({ z, i, mine: segs.filter(s => s.zone === z.name) })).sort((a, b) => Number(b.mine.length > 0) - Number(a.mine.length > 0));
  const width = lanes.reduce((w, l) => w + (l.mine.length ? l.mine.length * 190 : 170) + 44, 0);
  const host = view.host;
  const inv = view.inventory;
  const rec = view.reconcile;
  const neutral = c.rq.control;
  const remote = role === 'core' ? 'edge' : 'core';
  return (
    <Box role="group" aria-label={t('ic.arch.label')} sx={{ overflowX: 'auto', pb: 1 }}>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: c.rq.muted, mb: 1.5 }}>
        {lanes.filter(l => l.mine.length).map(l => (
          <Box component="span" key={l.z.name} sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center' }}>
            <Box component="span" aria-hidden sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: c.hue(l.i) }} />
            {l.z.label ?? l.z.name}
          </Box>
        ))}
        <Box component="span" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center' }}>
          <FlowLine colour={c.rq.ink} length={28} /> {t('ic.arch.legend.route')}
        </Box>
        <Box component="span" data-legend="networks" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center', flexWrap: 'wrap' }}>
          {t('net.arch.legend')}:
          {NET_PICTURE_ORDER.map(net => (
            <Box component="span" key={net} sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center' }}>
              <NetDot net={net} />
              {t(`net.role.${net}`)}
            </Box>
          ))}
        </Box>
        <Box component="span" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center' }}>
          <Box component="span" aria-hidden sx={{ width: 22, height: 12, border: `1px dashed ${c.rq.control}`, borderRadius: '4px' }} /> {t('ic.arch.legend.dashed')}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', gap: 0, alignItems: 'stretch', minWidth: Math.max(860, width + 330) }}>
        <Box data-site={role} sx={{ flex: '1 1 auto', minWidth: 0, border: `1px solid ${c.rq.border}`, borderRadius: '20px', bgcolor: c.rq.raised, p: 2, display: 'grid', gap: 1.5, alignContent: 'start' }}>
          <Box sx={{ justifySelf: 'start', display: 'inline-flex', gap: 0.75, alignItems: 'center', border: `1px solid ${c.rq.border}`, bgcolor: c.rq.sheet, borderRadius: 999, px: 1.5, py: 0.25 }}>
            <Box component="span" aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: c.rq.positive }} />
            <Cap colour={c.rq.ink}>
              {t(`ic.site.${role}`)} · {host?.name ?? 'OpenNebula'}
              {host?.cpus !== undefined ? ` · ${host.cpus} vCPU` : ''}
              {host?.memoryGiB !== undefined ? ` · ${host.memoryGiB} GiB` : ''}
            </Cap>
          </Box>
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <Tile icon={ComputerIcon} title={t('ic.arch.host')} sub={[host?.supernet, view.capacity?.freeMemoryMb !== undefined ? t('ic.arch.free', { gb: Math.round(view.capacity.freeMemoryMb / 1024) }) : ''].filter(Boolean).join(' · ') || '—'} colour={neutral} />
            <Tile icon={DnsIcon} title={t('ic.arch.dns')} sub={view.domain ?? t('ic.arch.unknown')} colour={neutral} dashed={!view.domain} />
            <Tile icon={Inventory2Icon} title={t('ic.arch.images')} sub={inv ? t('ic.arch.imagesSub', { images: inv.images.length, ds: inv.datastores.length }) : t('ic.arch.unknown')} colour={neutral} dashed={!inv} />
            <Tile icon={SyncIcon} title={t('ic.arch.reconcile')} sub={rec?.finished ? new Date(rec.finished).toLocaleString() : t('ic.arch.unknown')} dot={choose<Dot | undefined>([[!rec, undefined], [rec?.error, 'bad']], 'ok')} colour={neutral} dashed={!rec} />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'stretch' }}>
            {lanes.map(l => (
              <ZoneLane key={l.z.name} z={l.z} live={view.zones.find(x => x.name === l.z.name)} segs={l.mine} inter={inter} colour={c.hue(l.i)} />
            ))}
          </Box>
        </Box>
        {/* the other site of the interconnection: another OpenNebula, nothing of it is read here */}
        <Box sx={{ flex: 'none', width: 70, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0.75 }}>
          <VpnLockIcon sx={{ fontSize: 20, color: c.rq.control }} />
          <FlowLine colour={c.rq.control} moving={false} />
          <Box component="span" sx={{ fontSize: 11, color: c.rq.muted, textAlign: 'center' }}>
            {t('ic.arch.tunnel')}
          </Box>
        </Box>
        <Box data-site="remote" sx={{ flex: 'none', width: 250, border: `1.5px dashed ${c.line(c.remote)}`, borderRadius: '20px', bgcolor: 'transparent', p: 2, display: 'grid', gap: 1.25, alignContent: 'start', color: c.rq.muted }}>
          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
            <CloudIcon sx={{ fontSize: 18, color: c.remote }} />
            <Cap colour={c.remote}>{t(`ic.site.${remote}`)}</Cap>
          </Box>
          <Box sx={{ fontSize: 13, fontWeight: 600, color: c.rq.ink }}>{t(`ic.page.noRemote.${role}`)}</Box>
          <Box sx={{ fontSize: 12, lineHeight: '17px' }}>{t(`ic.page.remoteWhy.${role}`)}</Box>
          <Tile icon={ShieldIcon} title={componentTitle('apisix', 'u2m')} sub={t(`ic.kind.${remote === 'edge' ? 'integration' : 'landing'}`)} colour={c.remote} dashed />
          <Tile icon={ShieldIcon} title={componentTitle('apisix', 'm2m')} sub={t(`ic.kind.${remote === 'edge' ? 'integration' : 'landing'}`)} colour={c.remote} dashed />
          <Box sx={{ fontFamily: MONO, fontSize: 11 }}>{t('ic.arch.remoteNote')}</Box>
        </Box>
      </Box>
    </Box>
  );
};
