/**
 * /infra/gateways of the cluster plugin: the APISIX + Coraza gateways of the zones (design 2026-12-29), read from git
 * and from what the host publishes, and changed by pull request. One pull request changes the files of ONE gateway;
 * the host checks them again before it serves them (opennebula configuration/gateways.py): it is the gate, not this.
 */
import express, { Router } from 'express';
import { kindOf } from './clusterInfra';
import type { FileChange, GitHubFiles } from './clusterVms';
import { ReadOnlyError } from './clusterVms';
import type { GatewayState, ZoneView } from './clusterZone';
import type { DetectionReader, Detections } from './gatewayDetections';
import { describe as describeChanges, gatewayBody, gatewayId, gatewaySlug, gatewayTitle, type GatewayFile, type GatewayFiles, type Traffic, TRAFFICS, weakened, type Weakening, withRedirect } from './gatewaysModel';
import { keyReader } from './gatewayKeys';
import { checkFile, clashes, type Facts, type GatewayPolicy, type Rules } from './gatewayRules';

export type GatewayView = {
  id: string; zone: string; program: string; traffic: Traffic;
  /** its programmes; target: the address its routes go to (none: it has no cluster) */
  programmes: Array<{ name: string; target?: string }>;
  components: string[];
  vms: Array<{ name: string; state: string; ip?: string }>;
  /** the files in git: rev is the sha of the blob, asked back when it is changed */
  parts: Record<string, { rev: string; text: string }>;
  state?: GatewayState;
  /** the last change in git; null: it could not be read */
  latest?: Version | null;
};
export type Version = { sha: string; title: string; at: string; pull?: { number: number; url: string } };

export type GatewaysOptions = {
  infra: GitHubFiles;
  /** the repository of the applications (bootstrap/app-of-apps/apps) */
  services: GitHubFiles;
  dir: string;
  writable: boolean;
  groups: string[];
  readZone: () => Promise<ZoneView | undefined>;
  /** who asks; throws without a session */
  who: (req: express.Request) => Promise<{ user: string; admin: boolean }>;
  detections?: DetectionReader;
  /** to ask the realms for their public keys */
  fetch?: typeof globalThis.fetch;
  record?: (user: string, target: string, pull: number) => void;
};

const PART = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{40}$/;
const RULES_MS = 600_000;
const READ_MS = 15_000;
/** a gateway holds 1 MB at most in all its files (host gateways.py) */
const BODY = '3mb';

class Refused extends Error {
  constructor(readonly status: number, message: string, readonly problems?: Record<string, string[]>) {
    super(message);
  }
}
const objectOf = (text: string): GatewayFile | undefined => {
  try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined;
  } catch {
    return undefined;
  }
};
const unreadableOf = (texts: Record<string, string>) => Object.keys(texts).filter(p => !objectOf(texts[p]));
/** The files that can be read, by part: one that is not JSON counts as missing. */
const parsed = (texts: Record<string, string>): GatewayFiles => Object.fromEntries(Object.entries(texts).flatMap(([p, t]) => { const o = objectOf(t); return o ? [[p, o]] : []; }));
const hostsOf = (files: GatewayFiles): string[] =>
  Object.values(files).flatMap(f => (Array.isArray(f.routes) ? f.routes : []).flatMap(r => (Array.isArray(r?.hosts) ? r.hosts : [])).filter(h => typeof h === 'string'));

export function gatewaysRouter(o: GatewaysOptions): Router {
  const router = Router();
  const folder = (id: string) => `${o.dir}/gateways/${id}`;
  let rules: { at: number; value: Rules } | undefined;
  const read = new Map<string, { at: number; parts: GatewayView['parts'] }>();
  const versions = new Map<string, Version>();
  const keyOf = keyReader(o.fetch);

  /** The rules of the image in use, from the repository of the host: the console never keeps a copy of its own. */
  const readRules = async (): Promise<Rules> => {
    if (!rules || Date.now() - rules.at > RULES_MS) {
      const schemas = (await o.infra.list(o.dir)).map(f => f.name).filter(n => /^apisix-schema-[\d.]+\.json$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      const last = schemas[schemas.length - 1];
      if (!last) throw new Error('The repository of the host has no schema of APISIX.');
      const [policy, schema] = await Promise.all([o.infra.get(`${o.dir}/gateway-policy.json`), o.infra.get(`${o.dir}/${last}`)]);
      rules = { at: Date.now(), value: { policy: JSON.parse(policy.text) as GatewayPolicy, schema: JSON.parse(schema.text) } };
    }
    return rules.value;
  };

  /** at: a commit, to read it as it is there and not what was kept */
  const readParts = async (id: string, at?: string): Promise<GatewayView['parts']> => {
    const hit = read.get(id);
    if (hit && !at && Date.now() - hit.at < READ_MS) return hit.parts;
    const repo = at ? o.infra.at(at) : o.infra;
    const files = (await repo.list(folder(id))).filter(f => f.name.endsWith('.json') && PART.test(f.name.slice(0, -5)));
    const parts = Object.fromEntries(await Promise.all(files.map(async f => {
      const { text, sha } = await repo.get(f.path);
      return [f.name.slice(0, -5), { rev: sha, text }] as const;
    })));
    read.set(id, { at: Date.now(), parts });
    return parts;
  };

  /**
   * A commit as the version it left: the one of its pull request, once merged. The commits of a branch lack what was
   * merged beside them, and their order is not the one of the merges. That never changes, so it is asked once;
   * when GitHub does not answer there is no version, not the wrong one.
   */
  const versionOf = async (c: { sha: string; title: string; at: string }): Promise<Version> => {
    const hit = versions.get(c.sha);
    if (hit) return hit;
    const pull = await o.infra.pullOfCommit(c.sha);
    const v: Version = pull ? { sha: pull.commit ?? c.sha, title: pull.title, at: pull.merged, pull: { number: pull.number, url: pull.url } } : c;
    if (pull) versions.set(c.sha, v);
    return v;
  };

  /** The versions of the files of a gateway, the one in git first. */
  const versionsOf = async (id: string, limit: number): Promise<Version[]> => {
    const all = await Promise.all((await o.infra.commits(folder(id), limit)).map(versionOf));
    const when = (v: Version) => Date.parse(v.at) || 0;
    return all.filter((v, i) => all.findIndex(x => x.sha === v.sha || (!!v.pull && x.pull?.number === v.pull.number)) === i).sort((a, b) => when(b) - when(a));
  };

  /** Two for each landing or integration segregation, and nothing else: its files may not be there yet. */
  /** The topology also keeps what was deleted: a segregation neither in network.toml nor in OpenNebula has no gateways. */
  const gone = (view: ZoneView, zone: string, p: ZoneView['zones'][number]['programs'][number]) =>
    p.ok === false && !p.vms.length && view.catalog?.find(c => c.name === zone)?.programs.find(x => x.name === p.name)?.declared === false;
  const listGateways = (view: ZoneView): Array<Omit<GatewayView, 'parts' | 'latest'>> =>
    view.zones.map(z => ({ ...z, programs: z.programs.filter(p => !gone(view, z.name, p)) })).flatMap(z =>
      z.programs
        .filter(p => ['landing', 'integration'].includes(kindOf(p.name, p.kind)))
        .flatMap(p =>
          TRAFFICS.map(traffic => ({
            id: gatewayId(z.name, p.name, traffic), zone: z.name, program: p.name, traffic,
            programmes: z.programs.filter(x => kindOf(x.name, x.kind) === 'programme').map(x => ({ name: x.name, ...(x.cluster?.vip ? { target: x.cluster.vip } : {}) })),
            components: p.networks.filter(n => /^pub/.test(n.role ?? '') || /-pub$/.test(n.name)).map(n => n.cidr).filter(Boolean),
            vms: p.vms.filter(v => v.component === 'apisix' && v.traffic === traffic || v.name.startsWith(`vm-${z.name}-${p.name}-apisix-${traffic}-`)).map(v => ({ name: v.name, state: v.state, ...(v.ips[0] ? { ip: v.ips[0] } : {}) })),
            state: view.gateways?.find(g => g.zone === z.name && g.program === p.name && g.traffic === traffic),
          })),
        ),
    );
  const zoneView = async (): Promise<ZoneView> => {
    const view = await o.readZone();
    if (!view) throw new Refused(503, 'The host has not published the topology yet.');
    return view;
  };
  const find = async (id: unknown) => {
    const view = await zoneView();
    const g = listGateways(view).find(x => x.id === id);
    if (!g) throw new Refused(404, 'There is no such gateway.');
    const facts: Facts | undefined = view.domain
      ? { domain: view.domain, targets: Object.fromEntries(g.programmes.flatMap(p => (p.target ? [[`${g.zone}/${p.name}`, p.target]] : []))), components: g.components }
      : undefined;
    return { g, facts };
  };

  /** What is wrong and what is weaker in a proposal: files is part → text, only the changed ones. */
  const judge = async (id: unknown, files: unknown, at?: string) => {
    const { g, facts } = await find(id);
    if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.keys(files).length) throw new Refused(400, 'files must say the text of each changed file.');
    const texts = files as Record<string, string>;
    const known = ['zone', ...g.programmes.map(p => p.name)];
    for (const [part, text] of Object.entries(texts)) {
      if (!known.includes(part)) throw new Refused(400, 'A file is of the zone or of one of its programmes.');
      if (typeof text !== 'string') throw new Refused(400, 'files must say the text of each changed file.');
    }
    const other = gatewayId(g.zone, g.program, g.traffic === 'u2m' ? 'm2m' : 'u2m');
    const [r, now, otherParts] = await Promise.all([readRules(), readParts(g.id, at), readParts(other, at)]);
    const problems: Record<string, string[]> = {};
    for (const [part, text] of Object.entries(texts)) {
      const list = checkFile(text, r, facts);
      const doc = objectOf(text);
      if (doc && (doc.zone !== g.zone || doc.program !== g.program || doc.traffic !== g.traffic || doc.part !== part)) list.unshift('zone, program, traffic and part must be the ones of this gateway and this file');
      if (list.length) problems[part] = list;
    }
    const live = Object.fromEntries(Object.entries(now).map(([p, x]) => [p, x.text]));
    const before = parsed(live);
    const unreadable = unreadableOf(live).filter(p => p in texts);
    const after = { ...before, ...parsed(texts) };
    if (!Object.keys(problems).length) {
      const elsewhere = new Set(hostsOf(parsed(Object.fromEntries(Object.entries(otherParts).map(([p, x]) => [p, x.text])))));
      const note = (part: string, text: string) => {
        const to = part in texts ? part : Object.keys(texts)[0];
        const said = part === to ? text : `${part}: ${text}`;
        if (!problems[to]?.includes(said)) (problems[to] ??= []).push(said);
      };
      // a file of git that is already refused does not stop the change of another one
      const sound = Object.fromEntries(Object.entries(after).filter(([p]) => p in texts || !checkFile(now[p].text, r, facts).length));
      for (const c of clashes(sound, r.policy.max_routes)) {
        const cut = c.indexOf(': ');
        note(c.slice(0, cut), c.slice(cut + 2));
      }
      for (const [part, f] of Object.entries(parsed(texts))) {
        for (const h of hostsOf({ [part]: f })) if (elsewhere.has(h)) note(part, `the host ${h} is already of ${other.replace(/-(u2m|m2m)$/, ' $1')}`);
      }
    }
    return { g, now, before, after, problems, weak: weakened(before, after, unreadable), changes: describeChanges(g.zone, before, after, unreadable) };
  };

  const answer = (f: (req: express.Request, who: { user: string; admin: boolean }) => Promise<unknown>): express.RequestHandler => async (req, res) => {
    let who: { user: string; admin: boolean };
    try {
      who = await o.who(req);
    } catch {
      res.status(401).json({ error: 'Sign in' });
      return;
    }
    try {
      res.json(await f(req, who));
    } catch (e) {
      const status = e instanceof Refused || e instanceof ReadOnlyError ? e.status : 502;
      res.status(status).json({ error: (e as Error).message, ...(e instanceof Refused && e.problems ? { problems: e.problems } : {}) });
    }
  };

  /**
   * The address of a new route in the login of its application: another pull request, in the repository of the
   * applications. The one of the gateway is already open: what fails here is told, to be done by hand.
   */
  const askLogins = async (logins: unknown, hosts: string[], gatewayPull: string, user: string): Promise<Array<{ app: string; pull?: { number: number; url: string }; why?: string }>> => {
    const out: Array<{ app: string; pull?: { number: number; url: string }; why?: string }> = [];
    // one pull request for each application, with all its addresses
    const wanted = new Map<string, string[]>();
    for (const l of (Array.isArray(logins) ? logins : []).slice(0, 10) as Array<{ app?: unknown; host?: unknown }>) {
      if (typeof l?.app !== 'string' || !PART.test(l.app) || typeof l.host !== 'string' || !hosts.includes(l.host)) continue;
      wanted.set(l.app, [...new Set([...(wanted.get(l.app) ?? []), l.host])]);
    }
    for (const [app, names] of wanted) {
      const path = `bootstrap/app-of-apps/apps/${app}.yaml`;
      try {
        const { text } = await o.services.get(path);
        const next = names.reduce<string | undefined>((t, h) => (t === undefined ? t : withRedirect(t, `https://${h}/*`)), text);
        if (next === undefined) out.push({ app, why: 'manual' });
        else if (next === text) out.push({ app, why: 'already' });
        else {
          const title = `${app}: Keycloak admits ${names.join(' and ')}`;
          out.push({ app, pull: await o.services.pullRequest(`gateway-login-${app}`, title, `Asked from the Refresquito console by \`${user}\`.\n\nThe application gets a new public name (${gatewayPull}). Without its address here, signing in through it ends in "Invalid parameter: redirect_uri".\n`, [{ path, text: next }]) });
        }
      } catch (e) {
        out.push({ app, why: (e as Error).message });
      }
    }
    return out;
  };

  router.use(express.json({ limit: BODY }));

  router.get('/', answer(async (_req, who) => {
    const view = await zoneView();
    const gateways = await Promise.all(listGateways(view).map(async (g): Promise<GatewayView> => {
      const [parts, last] = await Promise.all([readParts(g.id), versionsOf(g.id, 5).catch(() => null)]);
      return { ...g, parts, ...(last ? last[0] && { latest: last[0] } : { latest: null }) };
    }));
    // without the rules the page still shows the files: only the forms of plugins need the list
    const plugins = await readRules().then(r => r.policy.allowed_plugins ?? [], () => []);
    return { plugins, allowed: who.admin, writable: o.writable, domain: view.domain, generated: view.generated, hostRun: view.reconcile?.started, gateways };
  }));

  router.post('/check', answer(async req => {
    const { g, problems, weak, changes } = await judge(req.body?.id, req.body?.files);
    return { problems, weak, title: gatewayTitle(g, changes, weak) } satisfies { problems: Record<string, string[]>; weak: Weakening[]; title: string };
  }));

  router.post('/', answer(async (req, who) => {
    if (!who.admin) throw new Refused(403, `Only ${o.groups.join(', ')} can change the gateways.`);
    o.infra.assertWritable();
    const { id, files, base, why, logins } = (req.body ?? {}) as { id?: unknown; files?: Record<string, string>; base?: Record<string, string>; why?: unknown; logins?: unknown };
    if (typeof why !== 'string' || why.trim().length < 4 || why.length > 1000) throw new Refused(400, 'Say the reason of the change (4 to 1000 characters).');
    // read and written over the same commit: what is merged meanwhile is never undone
    const head = await o.infra.head();
    const { g, now, before, after, problems, weak, changes } = await judge(id, files, head);
    for (const part of Object.keys(files!)) {
      if ((now[part]?.rev ?? '') !== (base?.[part] ?? '')) throw new Refused(409, `The file of ${part} changed in git while you were editing: load the page again.`);
    }
    if (Object.keys(problems).length) throw new Refused(400, 'The files do not follow the rules of the gateway.', problems);
    if (!changes.length) throw new Refused(400, 'Nothing changes.');
    const title = gatewayTitle(g, changes, weak);
    const slug = gatewaySlug(g.id);
    const pull = await o.infra.pullRequestInOneCommit(`console/${slug}-${Date.now().toString(36)}`, title, gatewayBody(g, changes, weak, why, who.user),
      Object.keys(files!).filter(p => JSON.stringify(before[p]) !== JSON.stringify(after[p])).map((p): FileChange => ({ path: `${folder(g.id)}/${p}.json`, text: `${JSON.stringify(after[p], null, 2)}\n` })), head);
    read.delete(g.id);
    o.record?.(who.user, title, pull.number);
    return { ok: true, message: title, pull: { number: pull.number, url: pull.url }, logins: await askLogins(logins, hostsOf(after), pull.url, who.user) };
  }));

  router.get('/:id/history', answer(async req => {
    const { g } = await find(req.params.id);
    return { versions: await versionsOf(g.id, 20) };
  }));

  router.get('/:id/history/:sha', answer(async req => {
    const { g } = await find(req.params.id);
    // only a version of this list: the console is no reader of any commit of the repository
    if (!SHA.test(req.params.sha) || !(await versionsOf(g.id, 20)).some(v => v.sha === req.params.sha)) throw new Refused(404, 'There is no such version.');
    const past = o.infra.at(req.params.sha);
    const files = (await past.list(folder(g.id))).filter(f => f.name.endsWith('.json') && PART.test(f.name.slice(0, -5)));
    return { files: Object.fromEntries(await Promise.all(files.map(async f => [f.name.slice(0, -5), (await past.get(f.path)).text] as const))) };
  }));

  router.get('/:id/keys', answer(async req => {
    const { g, facts } = await find(req.params.id);
    // people are no clients of the gateway: nothing to check with a key
    const programmes = g.traffic === 'm2m' && facts ? g.programmes : [];
    return { keys: Object.fromEntries(await Promise.all(programmes.map(async p => [p.name, await keyOf(g.zone, p.name, facts!.domain)] as const))) };
  }));

  router.get('/:id/detections', answer(async req => {
    const { g } = await find(req.params.id);
    if (!o.detections) return { known: false, why: 'not-configured' } satisfies Detections;
    const files = parsed(Object.fromEntries(Object.entries(await readParts(g.id)).map(([p, x]) => [p, x.text])));
    return o.detections(g, req.query.days === '7' ? 7 : 1, files).catch((): Detections => ({ known: false, why: 'unreachable' }));
  }));

  return router;
}
