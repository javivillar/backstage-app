/**
 * The files of the APISIX + Coraza gateways (opennebula configuration/gateways/<zone>-<segregation>-<traffic>/<part>.json,
 * design 2026-12-29): what a proposal changes in them, whether it lowers the protection, and the text of its pull
 * request. All of it comes from comparing the files of git with the proposed ones, whatever the way they were edited.
 */
import { isDeepStrictEqual } from 'util';
import { parseDocument } from 'yaml';

export const TRAFFICS = ['u2m', 'm2m'] as const;
export type Traffic = (typeof TRAFFICS)[number];
export type WafMode = 'DetectionOnly' | 'On';
export type WafException = { rule: number; target?: string; reason?: string; until?: string };
export type GatewayRoute = {
  id: string; name?: string; hosts?: string[]; uri?: string; uris?: string[]; upstream_id?: string; plugins?: Record<string, unknown>;
  refresquito?: { waf?: { mode?: WafMode; exceptions?: WafException[] } & Record<string, unknown>; clamav?: boolean; no_auth_reason?: string };
} & Record<string, unknown>;
export type GatewaySource = { name?: string; origin?: string; cidr?: string; sftp?: boolean };
export type GatewayFile = {
  zone: string; program: string; traffic: Traffic; part: string;
  sources?: GatewaySource[]; waf?: { mode?: WafMode; paranoia?: number; body_kb?: number; max_args?: number }; routes?: GatewayRoute[];
} & Record<string, unknown>;
export type GatewayFiles = Record<string, GatewayFile>;

export const gatewayId = (zone: string, program: string, traffic: string) => `${zone}-${program}-${traffic}`;
/** the slug of its branch: console/gateway-<zone>-<segregation>-<traffic>-<time> */
export const gatewaySlug = (id: string) => `gateway-${id}`;

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter(x => !!x && typeof x === 'object') : []);
const routesOf = (f?: GatewayFile) => list<GatewayRoute>(f?.routes);
const exceptionsOf = (r?: GatewayRoute) => list<WafException>(r?.refresquito?.waf?.exceptions);
const key = (e: WafException) => `${e.rule} ${e.target ?? ''}`;
/** a route takes what it does not say from the file of its programme, and that from zone.json */
const policyOf = (files: GatewayFiles, part: string) => ({ mode: 'DetectionOnly' as WafMode, paranoia: 1, ...files.zone?.waf, ...files[part]?.waf });
export const effectiveMode = (files: GatewayFiles, part: string, r: GatewayRoute): WafMode => r.refresquito?.waf?.mode ?? policyOf(files, part).mode;

export type Weakening = { kind: 'mode' | 'paranoia' | 'clamav' | 'exception'; part: string; route?: string; rule?: number };

/** What the proposal protects less than git does. A new route weakens nothing; its exceptions do. */
export function weakened(before: GatewayFiles, after: GatewayFiles): Weakening[] {
  const out: Weakening[] = [];
  for (const part of Object.keys(after)) {
    if (before[part] && policyOf(after, part).paranoia < policyOf(before, part).paranoia) out.push({ kind: 'paranoia', part });
    for (const r of routesOf(after[part])) {
      const old = routesOf(before[part]).find(x => x.id === r.id);
      if (old && effectiveMode(before, part, old) === 'On' && effectiveMode(after, part, r) !== 'On') out.push({ kind: 'mode', part, route: r.id });
      if (old?.refresquito?.clamav && !r.refresquito?.clamav) out.push({ kind: 'clamav', part, route: r.id });
      const had = new Set(exceptionsOf(old).map(key));
      for (const e of exceptionsOf(r)) if (!had.has(key(e))) out.push({ kind: 'exception', part, route: r.id, rule: e.rule });
    }
  }
  return out;
}

/** The changes in words, for the title and the body of the pull request. */
export function describe(zone: string, before: GatewayFiles, after: GatewayFiles): string[] {
  const out: string[] = [];
  for (const part of Object.keys(after)) {
    const [a, b] = [before[part], after[part]];
    if (isDeepStrictEqual(a, b)) continue;
    const at = part === 'zone' ? `the whole zone ${zone}` : `${zone}/${part}`;
    const start = out.length;
    const [ra, rb] = [routesOf(a), routesOf(b)];
    for (const r of rb) {
      const old = ra.find(x => x.id === r.id);
      if (!old) out.push(`add the route ${r.id} of ${at}`);
      else if (!isDeepStrictEqual(old, r)) {
        const [was, is] = [effectiveMode(before, part, old), effectiveMode(after, part, r)];
        out.push(was === is ? `change the route ${r.id} of ${at}` : `Coraza ${is === 'On' ? 'blocks' : 'only detects'} on the route ${r.id} of ${at}`);
      }
    }
    for (const r of ra) if (!rb.some(x => x.id === r.id)) out.push(`remove the route ${r.id} of ${at}`);
    const [sa, sb] = [list<GatewaySource>(a?.sources), list<GatewaySource>(b?.sources)];
    for (const s of sb) if (!sa.some(x => isDeepStrictEqual(x, s))) out.push(`let ${s.cidr} in to ${at}`);
    for (const s of sa) if (!sb.some(x => x.cidr === s.cidr)) out.push(`stop admitting ${s.cidr} to ${at}`);
    if (a && !isDeepStrictEqual(a.waf, b.waf)) out.push(`Coraza policy of ${at}`);
    const rest = ({ routes: _r, sources: _s, waf: _w, upstreams: _u, ...x }: GatewayFile) => x;
    if (out.length === start || (a && !isDeepStrictEqual(rest(a), rest(b)))) out.push(`${a ? 'edit' : 'create'} the file of ${at}`);
  }
  return out;
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/[\p{C}\s]+/gu, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function gatewayTitle(g: { zone: string; program: string; traffic: Traffic }, changes: string[], weak: Weakening[]): string {
  const more = changes.length > 1 ? ` and ${changes.length - 1} more` : '';
  return `gateways: ${g.zone}/${g.program} ${g.traffic.toUpperCase()}: ${oneLine(changes[0] ?? 'no change', 110)}${more}${weak.length ? ' [lowers the protection]' : ''}`;
}

const weakText = (zone: string, w: Weakening): string => {
  const at = w.part === 'zone' ? 'the whole zone' : `${zone}/${w.part}`;
  if (w.kind === 'paranoia') return `less paranoia in ${at}`;
  if (w.kind === 'mode') return `the route ${w.route} of ${at} stops blocking`;
  if (w.kind === 'clamav') return `the route ${w.route} of ${at} stops scanning files`;
  return `exception to rule ${w.rule} on the route ${w.route} of ${at}`;
};

/** user text goes in a fenced block: no mention, link or heading of it is GitHub's */
const quoted = (text: string) => `\`\`\`text\n${text.replace(/`{3,}/g, "'''").replace(/[^\P{C}\n]/gu, ' ').trim()}\n\`\`\``;

export function gatewayBody(g: { zone: string; program: string; traffic: Traffic }, changes: string[], weak: Weakening[], why: string, user: string): string {
  return [
    `Asked from the Refresquito console by \`${user}\`.`,
    '',
    ...changes.map(c => `- ${oneLine(c, 200).replace(/@/g, '@\u200b')}`),
    '',
    ...(weak.length ? ['**It lowers the protection:**', '', ...weak.map(w => `- ${weakText(g.zone, w)}`), ''] : []),
    'Reason:',
    '',
    quoted(why),
    '',
    `Once merged, the host checks and publishes the files within 5 minutes, and the ${g.traffic.toUpperCase()} gateway of ${g.zone}/${g.program} takes them within 5 more, without closing connections. A file that is refused leaves the gateway as it was.`,
    '',
  ].join('\n');
}

/**
 * The file of an application of the app-of-apps with `url` among platform.sso.extraRedirectUris, changing only that
 * line; undefined when it cannot be done safely (no sso block, or a list written in another way). The same text when it is there already.
 */
export function withRedirect(text: string, url: string): string | undefined {
  const read = (t: string) => {
    const doc = parseDocument(t);
    return doc.errors.length ? undefined : (doc.toJS() as { platform?: { sso?: { enabled?: boolean; extraRedirectUris?: unknown } } } | null) ?? undefined;
  };
  const before = read(text);
  const sso = before?.platform?.sso;
  if (!before || !sso?.enabled) return undefined;
  const uris = sso.extraRedirectUris ?? [];
  if (!Array.isArray(uris)) return undefined;
  if (uris.includes(url)) return text;
  const lines = text.split('\n');
  const from = lines.findIndex(l => /^platform:\s*(#.*)?$/.test(l));
  const at = lines.findIndex((l, i) => i > from && /^ {2}sso:\s*(#.*)?$/.test(l));
  if (from < 0 || at < 0) return undefined;
  let end = lines.findIndex((l, i) => i > at && /^ {0,2}[^\s#]/.test(l));
  if (end < 0) end = lines.length;
  const own = lines.findIndex((l, i) => i > at && i < end && /^ {4}extraRedirectUris:/.test(l));
  if (own >= 0) {
    const m = lines[own].match(/^( {4}extraRedirectUris:\s*\[)([^\]#]*)(\].*)$/);
    if (!m) return undefined;
    lines[own] = `${m[1]}${m[2].trim() ? `${m[2].trimEnd()}, ` : ''}${JSON.stringify(url)}${m[3]}`;
  } else {
    const on = lines.findIndex((l, i) => i > at && i < end && /^ {4}enabled:/.test(l));
    if (on < 0) return undefined;
    lines.splice(on + 1, 0, `    extraRedirectUris: [${JSON.stringify(url)}]`);
  }
  const out = lines.join('\n');
  // nothing else changed
  const wanted = JSON.parse(JSON.stringify(before));
  wanted.platform.sso.extraRedirectUris = [...uris, url];
  return isDeepStrictEqual(JSON.parse(JSON.stringify(read(out) ?? null)), wanted) ? out : undefined;
}
