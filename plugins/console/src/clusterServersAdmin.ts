import { type HandStep, handSteps, serverPull, serverStep } from './servers';
import type { ClusterServer, ConsolePull, InfraView, ReconcileStep, ServerDisk, ServerFile } from './zone';

/**
 * What the page of the servers of one cluster says of each one (design 2026-12-31, 5b): a cluster may have none of
 * them, and what is not known is never told as "not created" nor as working.
 */
export const ADMIN_KINDS = ['jump', 'backup', 'core'] as const;
export type AdminKind = (typeof ADMIN_KINDS)[number];
export type Situation = 'unknown' | 'absent' | 'asked' | 'creating' | 'failed' | 'deleted-kept' | 'off' | 'changing' | 'starting' | 'running';
export type AdminServer = {
  kind: AdminKind;
  situation: Situation;
  /** as the host last had it, also when that is old (unknown) */
  server?: ClusterServer;
  pull?: ConsolePull;
  /** what the host says of a server it does not create */
  detail?: string;
  openSteps: HandStep[];
  keptDisks: ServerDisk[];
  /** it runs and git has no file of it */
  byHand: boolean;
};
type Git = { servers?: ServerFile[]; pulls: ConsolePull[]; serversKnown?: boolean };

/** The host publishes every 5 minutes: after this long, what it said is old. */
export const STALE_MIN = 15;
const isStale = (generated: string | undefined, now: Date) => !(now.getTime() - Date.parse(generated ?? '') <= STALE_MIN * 60_000);

export const fileOf = (files: ServerFile[] | undefined, zone: string, program: string, kind: string) => files?.find(f => f.zone === zone && f.program === program && f.kind === kind);

/** The host says nothing usable of this cluster: it does not publish servers, does not know the cluster, could not read OpenNebula, or stopped publishing. */
export const hostSilent = (view: InfraView | undefined, zone: string, program: string, now: Date): boolean =>
  !view?.servers?.policy || view.opennebula === false || !view.zones.find(z => z.name === zone)?.programs.some(p => p.name === program) || isStale(view.generated, now);

/** The jump, backup and core server of a cluster, always the three. */
export function adminServers(view: InfraView | undefined, infra: Git | undefined, zone: string, program: string, now: Date): AdminServer[] {
  const p = view?.zones.find(z => z.name === zone)?.programs.find(x => x.name === program);
  const blind = hostSilent(view, zone, program, now);
  const git = infra && infra.serversKnown !== false ? infra : undefined;
  return ADMIN_KINDS.map(kind => {
    const server = p?.servers?.[kind];
    const file = fileOf(git?.servers, zone, program, kind);
    const step = view && serverStep(view, zone, program, kind);
    const openSteps = server ? handSteps(kind, server).filter(s => s.state === 'open') : [];
    const keptDisks = (p?.keptDisks ?? []).filter(d => !d.server || d.server === kind);
    const base = { kind, server, openSteps, keptDisks, byHand: !!server && !!git && !file };
    if (blind) return { ...base, situation: 'unknown' as const };
    if (server) {
      // OpenNebula starting or stopping it: "ACTIVE (LCM 1)", or not placed yet
      if (/^(ACTIVE|PENDING|INIT)/i.test(server.state)) return { ...base, situation: 'changing' as const };
      if (!/RUNNING/i.test(server.state)) return { ...base, situation: 'off' as const };
      return { ...base, situation: openSteps.length ? ('starting' as const) : ('running' as const) };
    }
    if (!git) return { ...base, situation: 'unknown' as const };
    if (file && !file.delete) {
      const failed = step?.state === 'failed' || step?.state === 'refused';
      return { ...base, situation: failed ? ('failed' as const) : ('creating' as const), detail: step?.detail };
    }
    const pull = serverPull(git.pulls, zone, program, kind);
    if (pull) return { ...base, situation: 'asked' as const, pull };
    return { ...base, situation: keptDisks.length ? ('deleted-kept' as const) : ('absent' as const) };
  });
}

/** delivered: the host sent the server what git says (not that the server applied it: its image does not report that yet). */
export type Delivery = 'delivered' | 'pending' | 'failed' | 'unverifiable';
/** A network as the host publishes it: 192.168.10.77/24 is 192.168.10.0/24, and an address alone is a /32. */
export function canonical(cidr: string): string {
  const [ip, n = '32'] = cidr.split('/');
  const parts = ip.split('.').map(Number);
  const size = 2 ** (32 - Number(n));
  if (parts.length !== 4 || parts.some(x => !(x >= 0 && x <= 255)) || !(size >= 1)) return cidr;
  const net = Math.floor(parts.reduce((a, x) => a * 256 + x, 0) / size) * size;
  return `${[24, 16, 8, 0].map(s => Math.floor(net / 2 ** s) % 256).join('.')}/${n}`;
}
const same = (a: string[], b: string[]) => {
  const [x, y] = [new Set(a), new Set(b)];
  return x.size === y.size && [...x].every(v => y.has(v));
};

/** Where the lists of git are for a jump server; undefined without a file or a server. */
export function jumpDelivery(file: ServerFile | undefined, server: ClusterServer | undefined, step?: ReconcileStep): Delivery | undefined {
  if (!file || !server) return undefined;
  const asked = file.operators ?? [];
  const keys = server.operatorKeys;
  const lists = same((file.admin_cidrs ?? []).map(canonical), (server.adminCidrs ?? []).map(canonical)) && same(asked.map(o => o.name), server.operators ?? []);
  const sameKeys = !keys || asked.every(o => !!o.fingerprint && keys.some(k => k.name === o.name && k.fingerprint === o.fingerprint));
  if (lists && sameKeys) return keys ? 'delivered' : 'unverifiable';
  return step?.state === 'failed' || step?.state === 'refused' ? 'failed' : 'pending';
}

/** Whether the lists of a server may be changed from here: it runs, this portal writes, and the person may ask. */
export function canChange(s: AdminServer, infra: { allowed: boolean; writable?: boolean } | undefined): 'yes' | 'here-not' | 'not-you' | 'no-server' {
  if (s.situation !== 'running' && s.situation !== 'starting') return 'no-server';
  if (!infra?.writable) return 'here-not';
  return infra.allowed ? 'yes' : 'not-you';
}

/** The open pull request that changes the lists of the jump server of exactly that cluster (a programme name may hold "-"). */
export function jumpChangePull(pulls: ConsolePull[], zone: string, program: string): ConsolePull | undefined {
  const prefix = `console/serverset-${zone}-${program}-jump-`;
  return pulls.find(p => !p.merged && p.branch.startsWith(prefix) && /^[0-9a-z]+$/.test(p.branch.slice(prefix.length)));
}
