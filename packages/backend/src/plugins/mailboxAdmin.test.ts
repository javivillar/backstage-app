import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { createHash } from 'node:crypto';
import request from 'supertest';
import cluster from './cluster';
import { classify, hostAppliedOf, type RawPull } from './changesModel';

/** The topology the host publishes, as the ConfigMap of this Backstage holds it; each test sets its own. */
const mockHost = { topology: '' };
jest.mock('@kubernetes/client-node', () => ({
  ...jest.requireActual('@kubernetes/client-node'),
  KubeConfig: class {
    loadFromCluster() {}
    makeApiClient() {
      return { readNamespacedConfigMap: async () => ({ data: { 'topology.json': mockHost.topology } }) };
    }
  },
}));

// ---- keys with the shape of real ones, made of a letter: nobody has their other half
const field = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
const blobOf = (letter: string) => Buffer.concat([field(Buffer.from('ssh-ed25519')), field(Buffer.alloc(32, letter))]).toString('base64');
const keyOf = (letter: string, comment = 'somebody@laptop') => `ssh-ed25519 ${blobOf(letter)} ${comment}`;
const printOf = (letter: string) => `SHA256:${createHash('sha256').update(Buffer.from(blobOf(letter), 'base64')).digest('base64').replace(/=+$/, '')}`;
const PGP = '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nexample\n-----END PGP PUBLIC KEY BLOCK-----';

const BOX = 'configuration/mailboxes/nato-landing';
const id = { zone: 'nato', program: 'landing', name: 'sftpgo-0' };
const text = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
const zoneFile = (limits: Record<string, number> = { sirtap: 40000, cistest: 20000 }) => ({ part: 'zone', ...id, limits_mb: limits });
const sirtap = () => ({
  part: 'sirtap', ...id,
  users: { jperez: { keys: [keyOf('a')] }, orders: { keys: [keyOf('b')] } } as Record<string, { keys: string[] }>,
  channels: { invoices: { quota_mb: 10000, members: { jperez: 'w', orders: 'r' } } } as Record<string, any>,
  archive: { public_key: PGP, collector_key: keyOf('c'), outbox_mb: 5000, limit_gb: 100 },
});
/** One file over the 256 KB that the host takes; é takes 6 bytes where the host writes it. */
const over = () => {
  const f = sirtap();
  f.users.jperez.keys.push(keyOf('d', 'é'.repeat(60_000)));
  return f;
};
const TOO_LARGE = { key: 'file.tooLarge', vars: { most: '256 KB' } };
type Files = Record<string, string | Buffer>;
const base = (): Files => ({ [`${BOX}/zone.json`]: text(zoneFile()), [`${BOX}/sirtap.json`]: text(sirtap()), 'configuration/mailboxes/README.md': '# mailboxes' });
const shaOf = (raw: string | Buffer) => createHash('sha1').update(raw).digest('hex');
/** Of the host: enough for files with ASCII names that are not numbers. */
const digestOf = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const commitOf = (n: number) => String(n).padStart(40, '0');

const pageOf = (url: URL) => {
  const [page, size] = [Number(url.searchParams.get('page') ?? 1), Number(url.searchParams.get('per_page'))];
  return [(page - 1) * size, page * size];
};
/** What GitHub says of a commit besides its files: its pull request, and a file that has a new name (new: old). */
type Merged = { number: number; title: string; body?: string; merged_at: string | null; head?: { ref: string }; base?: { ref: string } };
type About = { title?: string; at?: string; pull?: Merged | Merged[]; renamed?: Record<string, string> };
/** GitHub with a history: the last commit of `main` is what git has now. */
class Hub {
  main: Array<{ sha: string; files: Files } & About> = [];
  open: string[] = [];
  written: Array<{ path: string; text: string; branch: string; sha?: string }> = [];
  pulls: Array<{ title: string; head: string; body: string }> = [];
  branches: string[] = [];
  asked: string[] = [];
  /** a path, or a method and a path, that GitHub answers with `status` */
  fails = '';
  status = 500;
  deleted: string[] = [];
  /** the wait before the open pull requests are given (ms) */
  slow = 0;
  vms: Files = {};
  /** what happens between the check and the write */
  meanwhile?: () => void;

  commit(change: Record<string, string | Buffer | null>, about: About = {}) {
    const files = { ...(this.main.at(-1)?.files ?? {}) };
    for (const [path, raw] of Object.entries(change)) {
      if (raw === null) delete files[path];
      else files[path] = raw;
    }
    this.main.push({ sha: commitOf(this.main.length + 1), files, ...about });
    return commitOf(this.main.length);
  }

  fetch = async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const infra = url.pathname.startsWith('/repos/o/infra/');
    const path = url.pathname.replace(/^\/repos\/o\/(infra|vms)\//, '');
    this.asked.push(`${init?.method ?? 'GET'} ${path}${url.search}`);
    if (this.fails && (path.startsWith(this.fails) || `${init?.method ?? 'GET'} ${path}`.startsWith(this.fails))) return answer({}, this.status);
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path.startsWith('contents/')) {
      const file = path.slice('contents/'.length);
      if (init?.method === 'PUT') {
        this.written.push({ path: file, text: Buffer.from(sent.content, 'base64').toString(), branch: sent.branch, sha: sent.sha });
        return answer({});
      }
      const ref = url.searchParams.get('ref');
      const at = this.main.find(c => c.sha === ref) ?? this.main.at(-1)!;
      const files = infra ? at.files : this.vms;
      if (file in files) {
        const raw = Buffer.from(files[file]);
        // as GitHub: over 1 MB the content does not come
        return answer({ size: raw.length, content: raw.length > 1024 * 1024 ? '' : raw.toString('base64'), sha: shaOf(files[file]) });
      }
      const inside = Object.keys(files).filter(f => f.startsWith(`${file}/`)).map(f => f.slice(file.length + 1));
      if (!inside.length) return answer({}, 404);
      return answer([...new Set(inside.map(f => f.split('/')[0]))].map(name => {
        const own = `${file}/${name}`;
        return own in files ? { name, path: own, sha: shaOf(files[own]), type: 'file' } : { name, path: own, sha: 'd', type: 'dir' };
      }));
    }
    if (path === 'commits') {
      const file = url.searchParams.get('path')!;
      const under = (files: Files = {}) => JSON.stringify(Object.entries(files).filter(([f]) => f === file || f.startsWith(`${file}/`)).map(([f, raw]) => [f, shaOf(raw)]).sort());
      const touched = this.main.filter((c, i) => under(c.files) !== under(this.main[i - 1]?.files));
      return answer(touched.reverse().slice(...pageOf(url)).map(c => ({ sha: c.sha, commit: { message: `${c.title ?? 'a commit'}\n\nmore`, committer: { date: c.at ?? '2026-12-01T10:00:00Z' } } })));
    }
    const one = /^commits\/([0-9a-f]{40})(\/pulls)?$/.exec(path);
    if (one) {
      const i = this.main.findIndex(c => c.sha === one[1]);
      const { files, pull, renamed = {} } = this.main[i];
      if (one[2]) return answer([pull ?? []].flat().map(p => ({ head: { ref: 'console/mailbox-nato-landing-sirtap-abc123' }, base: { ref: 'main' }, ...p, html_url: `https://github.com/o/infra/pull/${p.number}`, merge_commit_sha: 'e'.repeat(40) })));
      const was = this.main[i - 1]?.files ?? {};
      const old = Object.values(renamed);
      const names = [...new Set([...Object.keys(was), ...Object.keys(files)])].filter(f => String(was[f]) !== String(files[f]) && !old.includes(f)).sort();
      return answer({ sha: one[1], files: names.map(f => {
        if (renamed[f]) return { filename: f, status: 'renamed', previous_filename: renamed[f], sha: shaOf(files[f]) };
        // as GitHub: a file that is not there any more has the sha it had
        return f in files ? { filename: f, status: f in was ? 'modified' : 'added', sha: shaOf(files[f]) } : { filename: f, status: 'removed', sha: shaOf(was[f]) };
      }).slice(...pageOf(url)) });
    }
    if (path === 'git/ref/heads/main') {
      this.meanwhile?.();
      return answer({ object: { sha: this.main.at(-1)!.sha } });
    }
    if (init?.method === 'DELETE') {
      this.deleted.push(path);
      return answer({});
    }
    if (path === 'git/refs') {
      this.branches.push(sent.ref);
      return answer({});
    }
    if (path === 'pulls' && init?.method === 'POST') {
      this.pulls.push(sent);
      return answer({ number: 7, html_url: 'https://github.com/o/infra/pull/7' });
    }
    if (this.slow) await new Promise(done => setTimeout(done, this.slow));
    if (path === 'pulls') return answer(this.open.map((ref, i) => ({ number: i + 1, title: ref, html_url: 'u', created_at: 'c', state: 'open', head: { ref, sha: 's' } })).slice(...pageOf(url)));
    return answer({}, 404);
  };
}

const topology = () => JSON.stringify({
  zones: [{ name: 'nato', status: 'active', enabled: true, programs: [
    { name: 'landing', id: 'nato-landing', kind: 'landing', networks: [], vms: [] },
    ...['sirtap', 'cistest', 'nuevo'].map(name => ({ name, id: `nato-${name}`, kind: 'programme', networks: [], vms: [] })),
  ] }],
  warnings: [],
});

const realFetch = global.fetch;
const host = process.env.KUBERNETES_SERVICE_HOST;
let hub: Hub;
beforeAll(() => {
  process.env.KUBERNETES_SERVICE_HOST = 'test';
});
afterAll(() => {
  if (host === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
  else process.env.KUBERNETES_SERVICE_HOST = host;
});
beforeEach(() => {
  hub = new Hub();
  hub.commit(base());
  mockHost.topology = topology();
  global.fetch = hub.fetch as unknown as typeof fetch;
});
afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = realFetch;
});

async function start({ admin = true, readOnly = false } = {}) {
  const { server } = await startTestBackend({
    features: [
      cluster,
      mockServices.rootConfig.factory({ data: { console: {
        zone: { namespace: 'cnoe' }, infra: { repo: 'o/infra' }, vms: { repo: 'o/vms' }, platformRepoReadOnly: readOnly,
        actions: { groups: [admin ? 'user:default/mock' : 'group:default/backstage-admin'] },
      } } }),
    ],
  });
  const api = '/api/cluster/infra/mailboxes';
  const rev = (part: string) => {
    const raw = hub.main.at(-1)!.files[`${BOX}/${part}.json`];
    return raw === undefined ? '' : shaOf(raw);
  };
  const send = (path: string) => (part: string, more: object) => request(server).post(`${api}${path}`).send({ zone: 'nato', program: 'landing', part, base: rev(part), ...more });
  return { server, history: (path = '', where = 'nato/landing') => request(server).get(`${api}/${where}/history${path}`), get: () => request(server).get(api), change: (part: string, edits: unknown, more = {}) => send('')(part, { edits, ...more }), restore: (part: string, commit: unknown, more = {}) => send('/restore')(part, { commit, ...more }) };
}
const quota = (quota_mb: unknown) => [{ kind: 'channel.change', name: 'invoices', quota_mb }];
/** The clock of the backend goes on. */
const wait = (ms: number) => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now + ms);
};
const nothingWritten = () => expect([hub.written, hub.pulls, hub.branches]).toEqual([[], [], []]);

describe('GET /api/cluster/infra/mailboxes', () => {
  it('gives the files with the sha of git and the fingerprint of each key', async () => {
    hub.open = ['console/mailbox-nato-landing-sirtap-abc123', 'console/seg-nato-x-abc123'];
    const { get } = await start();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ known: true, writable: true, allowed: true, pullsKnown: true });
    expect(res.body.pulls.map((p: { branch: string }) => p.branch)).toEqual(['console/mailbox-nato-landing-sirtap-abc123']);
    expect(res.body.mailboxes).toEqual([{
      dir: 'nato-landing', ...id,
      parts: {
        sirtap: { file: sirtap(), rev: shaOf(text(sirtap())), digest: digestOf(sirtap()), fingerprints: { users: { jperez: [printOf('a')], orders: [printOf('b')] }, collector: printOf('c') } },
        zone: { file: zoneFile(), rev: shaOf(text(zoneFile())), digest: digestOf(zoneFile()) },
      },
    }]);
  });

  it.each([true, false])('gives the digest that the host makes of the file, to everybody (administrator: %s)', async admin => {
    // names of digits only, letters that are not ASCII and spaces; the digest was made by _digest of configuration/mailboxes.py
    const raw = `{ "part": "sirtap", "zone": "nato", "program": "landing", "name": "sftpgo-0",\n  "users": { "beta": { "keys": ["${keyOf('a', 'josé@casa')}"] }, "7": { "keys": ["${keyOf('b', 'x')}"] } } }\n`;
    hub.commit({ [`${BOX}/sirtap.json`]: raw, [`${BOX}/cistest.json`]: '{' });
    const { get } = await start({ admin });
    const { parts } = (await get()).body.mailboxes[0];
    expect(parts.sirtap.digest).toBe('6169b934665d8413d1132125dc48e0955bf4c172ffb1091bfd98ad2ee40d7217');
    expect(parts.cistest).not.toHaveProperty('digest');
  });

  it('is kept by nobody on its way', async () => expect((await (await start()).get()).headers['cache-control']).toBe('no-store'));

  it('gives a reader the fingerprints and no key', async () => {
    const { get } = await start({ admin: false });
    const { body } = await get();
    expect(body.allowed).toBe(false);
    const { file } = body.mailboxes[0].parts.sirtap;
    expect(file.users.jperez.keys).toEqual([printOf('a')]);
    expect(file.archive).toEqual({ public_key: '(…)', collector_key: printOf('c'), outbox_mb: 5000, limit_gb: 100 });
    expect(file.channels).toEqual(sirtap().channels);
    expect(JSON.stringify(body)).not.toMatch(/ssh-ed25519|somebody@laptop|BEGIN PGP/);
  });

  it('asks who is not signed in to do it', async () => {
    const { server } = await start();
    const res = await request(server).get('/api/cluster/infra/mailboxes').set('Authorization', mockCredentials.none.header());
    expect(res.status).toBe(401);
  });

  it.each<[string, string | Buffer, string]>([
    ['a field twice', text(sirtap()).replace('"part": "sirtap",', '"part": "cistest", "part": "sirtap",'), 'file.notJson'],
    ['a number with a point', text(sirtap()).replace('10000', '10000.0'), 'quota.notWhole'],
    ['bytes that are not UTF-8', Buffer.concat([Buffer.from(text(sirtap())), Buffer.from([0xff])]), 'file.notJson'],
    ['nothing', '', 'file.notJson'],
    ['the name of another part', text({ ...sirtap(), part: 'cistest' }), 'file.wrongPart'],
    ['another zone', text({ ...sirtap(), zone: 'occar' }), 'identity.differs'],
  ])('a file with %s is not read, says why, and cannot be edited', async (_what, raw, key) => {
    hub.commit({ [`${BOX}/sirtap.json`]: raw });
    const { get, change } = await start();
    const part = (await get()).body.mailboxes[0].parts.sirtap;
    expect(part).toMatchObject({ unread: true, rev: shaOf(raw) });
    expect(part).not.toHaveProperty('file');
    expect(part.problems.map((p: { key: string }) => p.key)).toContain(key);
    expect((await change('sirtap', quota(9000))).body.code).toBe('unread');
    nothingWritten();
  });

  it('gives a good file that does not fit with the others, with its problems', async () => {
    hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 12000, cistest: 20000 })) });
    const { get } = await start();
    const part = (await get()).body.mailboxes[0].parts.sirtap;
    expect(part.file).toBeDefined();
    expect(part.problems).toEqual([{ key: 'limits.over', vars: { programme: 'sirtap', total: 15000, limit: 12000 } }]);
  });

  it('says that git is not known, and not that there are no mailboxes', async () => {
    hub.fails = 'contents/configuration/mailboxes';
    const { get } = await start();
    expect((await get()).body).toMatchObject({ mailboxes: [], known: false });
  });

  it('is not writable in a portal that only reads', async () => {
    const { get, change } = await start({ readOnly: true });
    expect((await get()).body.writable).toBe(false);
    expect((await change('sirtap', quota(9000))).status).toBe(403);
    nothingWritten();
  });

  it('does not read again a file that has not changed', async () => {
    const { get } = await start();
    await get();
    expect(hub.asked.some(a => a.includes('.json'))).toBe(true);
    hub.asked = [];
    wait(61_000);
    await get();
    expect(hub.asked.length).toBeGreaterThan(0);
    expect(hub.asked.filter(a => a.includes('.json'))).toEqual([]);
  });

  it('takes a 404 of the whole folder for a repository that cannot be seen', async () => {
    hub.fails = 'contents/configuration';
    hub.status = 404;
    const { get } = await start();
    expect((await get()).body).toMatchObject({ mailboxes: [], known: false });
  });

  it('knows that there are no mailboxes when the rest of the repository is there', async () => {
    hub.main = [];
    hub.commit({ 'configuration/network.toml': 'x' });
    const { get } = await start();
    expect((await get()).body).toMatchObject({ mailboxes: [], known: true });
  });

  it('looks at all the open pull requests, and says when they are not known', async () => {
    hub.open = [...Array.from({ length: 50 }, (_, i) => `console/seg-nato-x${i}-abc123`), 'console/mailbox-nato-landing-sirtap-abc123'];
    const one = await start();
    expect((await one.get()).body).toMatchObject({ pulls: [{ number: 51 }], pullsKnown: true });
    hub.fails = 'pulls';
    const two = await start();
    expect((await two.get()).body).toMatchObject({ known: true, pulls: [], pullsKnown: false });
  });

  it('keeps the lists a minute for all, and a change empties them', async () => {
    const { get, change } = await start();
    await Promise.all([get(), get()]);
    expect(hub.asked.filter(a => a.startsWith('GET contents/configuration/mailboxes?'))).toHaveLength(1);
    hub.commit({ [`${BOX}/sirtap.json`]: '{' });
    expect((await get()).body.mailboxes[0].parts.sirtap.unread).toBeUndefined();
    // a change never looks at what was kept, and after it, also when it is refused, nobody does
    expect((await change('sirtap', quota(9000))).body.code).toBe('unread');
    expect((await get()).body.mailboxes[0].parts.sirtap.unread).toBe(true);
    hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) });
    expect((await change('zone', [{ kind: 'space.set', limits_mb: { sirtap: 41000, cistest: 20000 } }])).status).toBe(200);
    expect((await get()).body.mailboxes[0].parts.sirtap.unread).toBeUndefined();
  });

  it.each(['change', 'restore'] as const)('gives the file of now after a %s refused because it changed, and then it passes', async kind => {
    const server = await start();
    const send = (rev: string) => (kind === 'change' ? server.change('sirtap', quota(9000), { base: rev }) : server.restore('sirtap', commitOf(1), { base: rev }));
    const revOf = async () => (await server.get()).body.mailboxes[0].parts.sirtap.rev;
    const old = await revOf();
    const other = sirtap();
    other.channels.invoices.quota_mb = 9500;
    hub.commit({ [`${BOX}/sirtap.json`]: text(other) });
    const refused = await send(old);
    expect([refused.status, refused.body.code]).toEqual([409, 'changed']);
    const now = await revOf();
    expect(now).toBe(shaOf(text(other)));
    expect((await send(now)).status).toBe(200);
  });

  it('gives the pull request that a change was refused for, and asks again after an error of GitHub', async () => {
    const { get, change } = await start();
    expect((await get()).body.pulls).toEqual([]);
    hub.open = ['console/mailbox-nato-landing-sirtap-abc123'];
    expect((await change('sirtap', quota(9000))).body.code).toBe('pending');
    expect((await get()).body.pulls).toHaveLength(1);
    hub.open = [];
    hub.fails = 'POST pulls';
    expect((await change('cistest', [{ kind: 'user.add', name: 'eva', keys: [keyOf('d')] }])).status).toBe(502);
    expect((await get()).body.pulls).toEqual([]);
  });

  it('does not keep an answer that was on its way when a change emptied the lists', async () => {
    const old = shaOf(text(sirtap()));
    let go = () => {};
    const gate = new Promise<void>(done => {
      go = done;
    });
    let held = () => {};
    const reading = new Promise<void>(done => {
      held = done;
    });
    // the first reader has the old list, and its file takes long
    let slow = true;
    global.fetch = (async (input: unknown, init?: RequestInit) => {
      const res = await hub.fetch(input, init);
      if (slow && String(input).includes('sirtap.json')) {
        slow = false;
        held();
        await gate;
      }
      return res;
    }) as unknown as typeof fetch;
    const { get, change } = await start();
    const first = get().then(res => res);
    await reading;
    const other = sirtap();
    other.channels.invoices.quota_mb = 9500;
    hub.commit({ [`${BOX}/sirtap.json`]: text(other) });
    expect((await change('sirtap', quota(9000), { base: old })).body.code).toBe('changed');
    go();
    expect((await first).body.mailboxes[0].parts.sirtap.rev).toBe(old);
    expect((await get()).body.mailboxes[0].parts.sirtap.rev).toBe(shaOf(text(other)));
  });

  it('forgets them when a pull request is cancelled', async () => {
    hub.open = ['console/mailbox-nato-landing-sirtap-abc123'];
    const { get, server } = await start();
    expect((await get()).body.pulls).toHaveLength(1);
    hub.open = [];
    await request(server).post('/api/cluster/pulls/1/cancel?repo=infra');
    expect((await get()).body.pulls).toEqual([]);
  });

  it('does not keep an answer that failed', async () => {
    hub.fails = 'contents/configuration/mailboxes';
    const { get } = await start();
    await get();
    hub.fails = '';
    expect((await get()).body.known).toBe(true);
  });

  it('says that a file is too large, which is not that it is not JSON', async () => {
    const large = sirtap();
    large.users.jperez.keys = [keyOf('a', 'x'.repeat(1024 * 1024))];
    hub.commit({ [`${BOX}/sirtap.json`]: text(large) });
    const { get } = await start();
    expect((await get()).body.mailboxes[0].parts.sirtap).toMatchObject({ unread: true, problems: [{ key: 'file.tooLarge', vars: { most: '1 MB' } }] });
  });

  it('does not give as good a file that the host refuses for its size', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: text(over()) });
    const { get } = await start();
    const { parts } = (await get()).body.mailboxes[0];
    expect(parts.sirtap.problems).toEqual([TOO_LARGE]);
    expect(parts.sirtap.file).toBeDefined();
    expect(parts.zone).not.toHaveProperty('problems');
  });
});

describe('POST /api/cluster/infra/mailboxes', () => {
  it('opens a pull request with the file, its fields in their order', async () => {
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.key.add', name: 'jperez', key: keyOf('d') }, { kind: 'user.key.remove', name: 'jperez', index: 0, key: keyOf('a') }]);
    expect(res.body).toEqual({ ok: true, message: '[new key] nato/landing sirtap: 2 changes', pull: { number: 7, url: 'https://github.com/o/infra/pull/7' } });
    const wanted = sirtap();
    wanted.users.jperez.keys = [keyOf('d')];
    expect(hub.written).toEqual([{ path: `${BOX}/sirtap.json`, text: text(wanted), branch: hub.pulls[0].head, sha: shaOf(text(sirtap())) }]);
    expect(hub.pulls[0].head).toMatch(/^console\/mailbox-nato-landing-sirtap-[0-9a-z]+$/);
    expect(hub.pulls[0].body).toContain('by `user:default/mock`');
    // who can enter now, that the title does not say; and never the text of a key
    expect(hub.pulls[0].body).toContain(`- Key of \`jperez\` added: ${printOf('d')}`);
    expect(hub.pulls[0].body).toContain(`- Key of \`jperez\` removed: ${printOf('a')}`);
    expect(JSON.stringify(hub.pulls)).not.toMatch(/ssh-ed25519|laptop/);
  });

  it('says in the title who is new and who may send', async () => {
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.add', name: 'ana', keys: [keyOf('d')], channels: { invoices: 'w' } }]);
    expect(res.body.message).toBe('[new user] [can send] nato/landing sirtap: Add ana: sends in invoices');
    expect(hub.pulls[0].title).toBe(res.body.message);
    expect(hub.pulls[0].body).toContain(`- New user \`ana\`: ${printOf('d')}`);
    expect(hub.pulls[0].body).toContain('- `ana` sends in `invoices`');
  });

  it('is only for administrators', async () => {
    const { change, restore } = await start({ admin: false });
    expect((await change('sirtap', quota(9000))).status).toBe(403);
    expect((await restore('sirtap', commitOf(1))).status).toBe(403);
    expect(hub.asked).toEqual([]);
  });

  it('refuses edits of the wrong shape, before anything is asked to git', async () => {
    const { change } = await start();
    const cases: Array<[string, unknown]> = [
      ['no list', { kind: 'user.remove', name: 'jperez' }],
      ['an empty list', []],
      ['too many', Array(101).fill(quota(9000)[0])],
      ['no object', [null]],
      ['a kind of the language', [{ kind: 'constructor' }]],
      ['a kind that is a list', [{ kind: ['user.remove'], name: 'jperez' }]],
      ['a field that is not known', [{ kind: 'user.remove', name: 'jperez', part: 'zone' }]],
      ['a name that is a number', [{ kind: 'user.remove', name: 5 }]],
      ['a name too long', [{ kind: 'user.remove', name: 'a'.repeat(65) }]],
      ['no members', [{ kind: 'channel.add', name: 'x', quota_mb: 1 }]],
      ['members that are a list', [{ kind: 'channel.add', name: 'x', quota_mb: 1, members: ['r'] }]],
      ['a permission of the language', [{ kind: 'member.set', channel: 'invoices', name: 'orders', permission: 'constructor' }]],
      ['a permission in a new user', [{ kind: 'user.add', name: 'ana', keys: [keyOf('d')], channels: { invoices: 'x' } }]],
      ['keys that are not a list', [{ kind: 'user.add', name: 'ana', keys: keyOf('d') }]],
      ['a list with a key that is not text', [{ kind: 'user.add', name: 'ana', keys: [{}] }]],
      ['a key too long', [{ kind: 'user.key.add', name: 'jperez', key: 'x'.repeat(9000) }]],
      ['a key removed without its text', [{ kind: 'user.key.remove', name: 'jperez', index: 0 }]],
      ['an index of the language', [{ kind: 'user.key.remove', name: 'jperez', index: 'length', key: keyOf('a') }]],
      ['an index below zero', [{ kind: 'user.key.remove', name: 'jperez', index: -1, key: keyOf('a') }]],
      ['a number as text', quota('9000')],
      ['a number that is null', quota(null)],
      ['a space without limits', [{ kind: 'space.set' }]],
      ['objects that break when they are made text', [{ toString: 1, valueOf: 1 }]],
    ];
    for (const [what, edits] of cases) {
      const res = await change('sirtap', edits);
      expect([what, res.status, res.body.code]).toEqual([what, 400, 'request']);
    }
    // as text: an object literal would set the prototype
    const proto = await change('sirtap', JSON.parse('[{"kind":"user.remove","name":"jperez","__proto__":{"x":1}}]'));
    expect(proto.body.code).toBe('request');
    expect(hub.asked).toEqual([]);
  });

  it.each<[string, object]>([
    ['a path as the programme', { program: '../landing' }],
    ['a path as the part', { part: '../../network' }],
    ['a zone that is a list', { zone: ['nato'] }],
    ['a base that is not a sha', { base: 'main' }],
  ])('refuses %s', async (_what, more) => {
    const { change } = await start();
    expect((await change('sirtap', quota(9000), more)).body.code).toBe('request');
    expect(hub.asked).toEqual([]);
  });

  it('has a limit for the body, and an OpenPGP key of 64 KiB fits in it', async () => {
    const { change } = await start();
    const large = PGP.replace('example', 'x'.repeat(64 * 1024 - PGP.length + 7));
    expect((await change('sirtap', [{ kind: 'archive.set', public_key: large }])).status).toBe(200);
    expect((await change('sirtap', [{ kind: 'archive.set', public_key: 'x'.repeat(200_000) }])).status).toBe(413);
  });

  it('says which edit cannot be done, and why', async () => {
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.remove', name: 'jperez' }, { kind: 'user.key.add', name: 'jperez', key: keyOf('d') }]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'edit', index: 1, problem: { key: 'edit.noUser', vars: { name: 'jperez' } } });
    const other = await change('sirtap', [{ kind: 'user.key.remove', name: 'jperez', index: 0, key: keyOf('b') }]);
    expect(other.body.problem.key).toBe('edit.noKey');
    nothingWritten();
  });

  it('refuses a result that breaks the rules, without the text of a key', async () => {
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.add', name: 'ana', keys: [keyOf('a')] }]);
    expect(res.body).toMatchObject({ code: 'problems', problems: { sirtap: [{ key: 'key.repeated' }] } });
    expect(JSON.stringify(res.body)).not.toMatch(/ssh-ed25519|laptop/);
    const bad = await change('sirtap', [{ kind: 'user.add', name: '__proto__', keys: [keyOf('d')] }]);
    expect(bad.body.problems.sirtap[0].key).toBe('user.badName');
    nothingWritten();
  });

  it('looks at the files of the others: a key of another programme', async () => {
    hub.commit({ [`${BOX}/cistest.json`]: text({ part: 'cistest', ...id, users: { eva: { keys: [keyOf('e')] } } }) });
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.key.add', name: 'jperez', key: keyOf('e') }]);
    expect(Object.keys(res.body.problems).sort()).toEqual(['cistest', 'sirtap']);
    nothingWritten();
  });

  it('does not stop a programme for the file of another that was bad already', async () => {
    hub.commit({ [`${BOX}/cistest.json`]: text({ part: 'cistest', ...id, users: { eva: { keys: [] } } }) });
    const { change } = await start();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
    hub.commit({ [`${BOX}/cistest.json`]: '{' });
    expect((await change('sirtap', quota(9000))).status).toBe(200);
  });

  it('refuses a file that changed since the page was opened', async () => {
    const { change } = await start();
    const old = shaOf(text(sirtap()));
    const mine = sirtap();
    mine.channels.invoices.quota_mb = 8000;
    hub.commit({ [`${BOX}/sirtap.json`]: text(mine) });
    const res = await change('sirtap', quota(9000), { base: old });
    expect([res.status, res.body.code]).toEqual([409, 'changed']);
    expect((await change('sirtap', quota(9000), { base: '' })).body.code).toBe('changed');
    nothingWritten();
  });

  it.each(['sirtap', 'zone'])('refuses when the file of %s moves between the check and the write', async part => {
    hub.meanwhile = () => {
      hub.meanwhile = undefined;
      const moved = part === 'zone' ? zoneFile({ sirtap: 5000, cistest: 20000 }) : { ...sirtap(), channels: {} };
      hub.commit({ [`${BOX}/${part}.json`]: text(moved) });
    };
    const { change } = await start();
    const res = await change('sirtap', quota(9000));
    expect([res.status, res.body.code]).toEqual([409, 'changed']);
    nothingWritten();
  });

  it('takes one open pull request for each part', async () => {
    hub.open = ['console/mailbox-nato-landing-sirtap-abc123'];
    const { change, restore } = await start();
    const res = await change('sirtap', quota(9000));
    expect([res.status, res.body.code]).toEqual([409, 'pending']);
    expect((await restore('sirtap', commitOf(1))).body.code).toBe('pending');
    nothingWritten();
    expect((await change('zone', [{ kind: 'space.set', limits_mb: { sirtap: 41000, cistest: 20000 } }])).status).toBe(200);
  });

  it('takes the part of a longer name for another one', async () => {
    hub.open = ['console/mailbox-nato-landing-sirtap-two-abc123'];
    const { change } = await start();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
  });

  it('opens nothing when it cannot be known whether one is open', async () => {
    hub.fails = 'pulls';
    const { change } = await start();
    expect((await change('sirtap', quota(9000))).status).toBe(502);
    nothingWritten();
  });

  it('takes one of two requests that come together, and the file is free again after it', async () => {
    hub.slow = 300;
    const { change } = await start();
    const both = await Promise.all([change('sirtap', quota(9000)), change('sirtap', quota(9500))]);
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
    expect(hub.pulls).toHaveLength(1);
    expect((await change('sirtap', quota(9000))).status).toBe(200);
  });

  it('refuses a change that changes nothing', async () => {
    const { change } = await start();
    expect((await change('sirtap', quota(10000))).body.code).toBe('same');
    nothingWritten();
  });
});

describe('the pull request', () => {
  it('names the others of the same mailbox', async () => {
    hub.open = ['console/mailbox-nato-landing-cistest-abc123', 'console/mailbox-nato-landing-zone-abc123', 'console/seg-nato-x-abc123', 'console/mailbox-occar-landing-a400m-abc123'];
    const { change } = await start();
    await change('sirtap', quota(9000));
    expect(hub.pulls[0].body).toContain('Other changes of this mailbox are open: #1 (cistest), #2 (zone). Each one is good alone, and together the host may refuse them.');
  });

  it('is refused when a file of another part came between the check and the write', async () => {
    hub.meanwhile = () => {
      hub.meanwhile = undefined;
      hub.commit({ [`${BOX}/cistest.json`]: text({ part: 'cistest', ...id, users: { eva: { keys: [keyOf('d')] } } }) });
    };
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'user.key.add', name: 'jperez', key: keyOf('d') }]);
    expect([res.status, res.body.code]).toEqual([409, 'changed']);
    nothingWritten();
  });

  it('does not mind a file of the folder that is of no part', async () => {
    hub.commit({ [`${BOX}/README.md`]: '# x' });
    const { change } = await start();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
  });

  it('cuts a long list of changes, the keys and the users first', async () => {
    // a version with many channels comes back
    const many = sirtap();
    for (let i = 0; i < 99; i++) many.channels[`${'c'.repeat(50)}${i}`] = { quota_mb: 1, members: Object.fromEntries(['jperez', 'orders'].map(u => [u, 'rw'])) };
    for (let i = 0; i < 700; i++) many.users[`${'u'.repeat(50)}${i}`] = { keys: [`${keyOf('z').split(' ')[0]} ${Buffer.concat([field(Buffer.from('ssh-ed25519')), field(createHash('sha256').update(String(i)).digest())]).toString('base64')}`] };
    const long = hub.commit({ [`${BOX}/sirtap.json`]: text(many) });
    hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) });
    const { restore } = await start();
    expect((await restore('sirtap', long)).status).toBe(200);
    const { body } = hub.pulls[0];
    expect(body.length).toBeLessThan(60_000);
    expect(body).toMatch(/This list is cut: \d+ more changes are in the file of this pull request\./);
    expect(body).toContain('- New user `');
    expect(body).not.toContain('- New channel `');
    expect(body).toContain('Once merged,');
  });

  it('deletes its own branch when a later step fails, and tells that failure', async () => {
    hub.fails = 'POST pulls';
    const { change } = await start();
    const res = await change('sirtap', quota(9000));
    expect([res.status, res.body.error]).toEqual([502, 'GitHub answered 500 for o/infra/pull request']);
    expect(hub.branches).toHaveLength(1);
    expect(hub.deleted).toEqual([`git/${hub.branches[0]}`]);
  });

  it('is refused when its file would be over what the host takes of one', async () => {
    const large = sirtap();
    large.users.jperez.keys.push(keyOf('d', 'x'.repeat(200_000)));
    hub.commit({ [`${BOX}/sirtap.json`]: text(large) });
    const { change } = await start();
    const res = await change('sirtap', [{ kind: 'archive.set', public_key: PGP.replace('example', 'x'.repeat(62_000)) }]);
    expect(res.body).toMatchObject({ code: 'problems', problems: { sirtap: [TOO_LARGE] } });
    nothingWritten();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
    expect(hub.pulls[0].body).not.toContain('256 KB');
  });

  it('is refused when the files would not fit together in what the host serves', async () => {
    const part = (name: string, letter: string, size: number) => ({ [`${BOX}/${name}.json`]: text({ part: name, ...id, users: { eva: { keys: [keyOf(letter, 'x'.repeat(size))] } } }) });
    hub.commit({ ...part('cistest', 'e', 250_000), ...part('two', 'f', 250_000), ...part('three', 'g', 250_000), ...part('four', 'h', 170_000) });
    const { change } = await start();
    const large = PGP.replace('example', 'x'.repeat(64_000));
    const res = await change('sirtap', [{ kind: 'archive.set', public_key: large }]);
    expect([res.status, res.body.code]).toEqual([400, 'tooLarge']);
    nothingWritten();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
  });

  it('is not stopped by the file of another that the host does not take', async () => {
    hub.commit({ [`${BOX}/cistest.json`]: text({ part: 'cistest', ...id, users: { eva: { keys: [keyOf('e', 'x'.repeat(950_000))] } } }) });
    const { change } = await start();
    expect((await change('sirtap', [{ kind: 'archive.set', public_key: PGP.replace('example', 'x'.repeat(60_000)) }])).status).toBe(200);
  });

  it('can make smaller a file that is too large, and says while the host still refuses it', async () => {
    const huge = over();
    hub.commit({ [`${BOX}/sirtap.json`]: text(huge) });
    const { change } = await start();
    const still = 'The file is still over 256 KB as the host writes it, so the host will refuse it';
    expect((await change('sirtap', [{ kind: 'user.key.add', name: 'jperez', key: keyOf('f') }])).body).toMatchObject({ code: 'problems', problems: { sirtap: [TOO_LARGE] } });
    nothingWritten();
    // smaller, and still too large
    expect((await change('sirtap', [{ kind: 'user.remove', name: 'orders' }])).status).toBe(200);
    expect(hub.pulls[0].body).toContain(still);
    expect((await change('sirtap', [{ kind: 'user.remove', name: 'jperez' }])).status).toBe(200);
    expect(hub.pulls[1].body).not.toContain(still);
  });

  it('does not go back to a version that the host would refuse for its size', async () => {
    const old = hub.commit({ [`${BOX}/sirtap.json`]: text(over()) });
    hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) });
    const { restore, history } = await start();
    expect((await restore('sirtap', old)).body).toMatchObject({ code: 'problems', problems: { sirtap: [TOO_LARGE] } });
    expect((await history(`/${old}?part=sirtap`)).body).toMatchObject({ code: 'problems', problems: { sirtap: [TOO_LARGE] } });
    // over it too, but less than the one of now
    const more = over();
    more.users.jperez.keys.push(keyOf('g', 'x'.repeat(1000)));
    hub.commit({ [`${BOX}/sirtap.json`]: text(more) });
    expect((await history(`/${old}?part=sirtap`)).body.changes[0]).toContain('still over 256 KB');
    nothingWritten();
  });

  it('gives the SHA256 of an OpenPGP key that changes, and marks the keys of the archive', async () => {
    const { change } = await start();
    const other = PGP.replace('example', 'another');
    const sha = (t: string) => createHash('sha256').update(t).digest('hex');
    const res = await change('sirtap', [{ kind: 'archive.set', public_key: other }]);
    expect(res.body.message).toBe('[archive key] nato/landing sirtap: Change the archive');
    expect(hub.pulls[0].body).toContain(`- Archive, SHA256 of the text of the OpenPGP key: ${sha(PGP)} → ${sha(other)}`);
    expect((await change('sirtap', [{ kind: 'archive.set', public_key: PGP, outbox_mb: 6000 }])).body.message).toBe('nato/landing sirtap: Change the archive');
  });
});

describe('the first file of a programme', () => {
  const first = [{ kind: 'user.add', name: 'eva', keys: [keyOf('e')] }];
  it('is made from its edits, with the names of zone.json', async () => {
    const { change } = await start();
    const res = await change('cistest', first);
    expect(res.body.message).toBe('[new user] nato/landing cistest: Add eva');
    expect(hub.written).toEqual([{ path: `${BOX}/cistest.json`, text: text({ part: 'cistest', ...id, users: { eva: { keys: [keyOf('e')] } } }), branch: hub.pulls[0].head, sha: undefined }]);
  });
  it('waits until the programme has space', async () => {
    const { change } = await start();
    const res = await change('nuevo', first);
    expect(res.body).toEqual({ code: 'noSpace', error: 'nuevo has no space in the mailbox of nato/landing yet: change the space of the programmes first.' });
    nothingWritten();
  });
});

describe('the space of the programmes', () => {
  const space = (limits_mb: Record<string, number>) => [{ kind: 'space.set', limits_mb }];
  it('goes to zone.json, with a new programme of the zone', async () => {
    const { change } = await start();
    const res = await change('zone', space({ sirtap: 40000, cistest: 20000, nuevo: 1000 }));
    expect(res.body.message).toBe('[new programme] nato/landing zone: Change the space of the programmes');
    expect(hub.written[0]).toMatchObject({ path: `${BOX}/zone.json`, text: text(zoneFile({ sirtap: 40000, cistest: 20000, nuevo: 1000 })) });
    expect(hub.pulls[0].body).toContain('- Space of `nuevo`: 1000 MB (new)');
  });
  it('refuses one that is not a programme of the zone', async () => {
    const { change } = await start();
    expect((await change('zone', space({ sirtap: 40000, cistest: 20000, landing: 1000 }))).body.code).toBe('noProgramme');
    expect((await change('zone', space({ sirtap: 40000, cistest: 20000, other: 1000 }))).body.code).toBe('noProgramme');
    nothingWritten();
  });
  it('never leaves out a programme of today, nor less than it uses', async () => {
    const { change } = await start();
    const out = await change('zone', space({ sirtap: 40000 }));
    expect(out.body).toMatchObject({ code: 'edit', problem: { key: 'edit.programmeMissing' } });
    const under = await change('zone', space({ sirtap: 14999, cistest: 20000 }));
    expect(under.body).toMatchObject({ code: 'problems', problems: { sirtap: [{ key: 'limits.over' }] } });
    nothingWritten();
  });
  it('is not taken from a programme whose file cannot be read', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: '{' });
    const { change } = await start();
    expect((await change('zone', space({ sirtap: 30000, cistest: 20000 }))).body.code).toBe('unread');
    nothingWritten();
    expect((await change('zone', space({ sirtap: 50000, cistest: 20000 }))).status).toBe(200);
  });
  it('and the rest of a mailbox do not mix', async () => {
    const { change } = await start();
    expect((await change('sirtap', space({ sirtap: 1, cistest: 1 }))).body.problem.key).toBe('edit.wrongFile');
    expect((await change('zone', quota(9000))).body.problem.key).toBe('edit.wrongFile');
    nothingWritten();
  });

  describe('of a mailbox without files', () => {
    const vm = (name: string, component?: string) => ({ [`charts/console-vms-oneke/vms/nato-landing-${name}.json`]: text({ zone: 'nato', program: 'landing', name, ...(component ? { component } : {}) }) });
    beforeEach(() => {
      hub.main = [];
      hub.commit({ 'configuration/mailboxes/README.md': '#' });
      hub.vms = { 'charts/console-vms-oneke/policy.json': '{}' };
    });
    it('makes zone.json with the name of the VM that was asked in the console', async () => {
      hub.vms = { ...hub.vms, ...vm('sftpgo-1', 'sftpgo'), ...vm('tools') };
      const { change } = await start();
      const res = await change('zone', space({ sirtap: 40000 }));
      expect(res.status).toBe(200);
      expect(hub.written[0]).toMatchObject({ path: `${BOX}/zone.json`, text: text({ part: 'zone', zone: 'nato', program: 'landing', name: 'sftpgo-1', limits_mb: { sirtap: 40000 } }) });
    });
    it('or of the VM that the host sees', async () => {
      const seen = JSON.parse(topology());
      seen.zones[0].programs[0].vms = [{ id: '9', name: 'vm-nato-landing-sftpgo-0', component: 'sftpgo' }];
      mockHost.topology = JSON.stringify(seen);
      const { change } = await start();
      expect((await change('zone', space({ sirtap: 40000 }))).status).toBe(200);
      expect(JSON.parse(hub.written[0].text).name).toBe('sftpgo-0');
    });
    it('is refused with another name than the one of the host, while it has files of it published', async () => {
      const seen = JSON.parse(topology());
      seen.mailboxes = [{ zone: 'nato', program: 'landing', name: 'sftpgo-0', parts: { sirtap: { git: null, published: 'a'.repeat(64), problems: [] } } }];
      mockHost.topology = JSON.stringify(seen);
      hub.vms = { ...hub.vms, ...vm('sftpgo-1', 'sftpgo') };
      const { change } = await start();
      const res = await change('zone', space({ sirtap: 40000 }));
      expect(res.body).toMatchObject({ code: 'problems', problems: { zone: [{ key: 'identity.nameFixed', vars: { name: 'sftpgo-0' } }] } });
      nothingWritten();
      // never published: nothing is fixed
      seen.mailboxes[0].name = null;
      mockHost.topology = JSON.stringify(seen);
      expect((await (await start()).change('zone', space({ sirtap: 40000 }))).status).toBe(200);
    });
    it.each([['no part', {}], ['no published part', { zone: { git: 'b'.repeat(64), published: null, problems: ['x'] } }]])('takes another name when the host has %s: the way out of a wrong one', async (_what, parts) => {
      const old = hub.commit({ [`${BOX}/zone.json`]: text({ ...zoneFile(), name: 'sftpgo-1' }) });
      hub.commit({ [`${BOX}/zone.json`]: null });
      const seen = JSON.parse(topology());
      seen.mailboxes = [{ zone: 'nato', program: 'landing', name: 'sftpgo-0', parts }];
      mockHost.topology = JSON.stringify(seen);
      hub.vms = { ...hub.vms, ...vm('sftpgo-1', 'sftpgo') };
      expect((await (await start()).change('zone', space({ sirtap: 40000 }))).status).toBe(200);
      expect(JSON.parse(hub.written[0].text).name).toBe('sftpgo-1');
      hub.open = [];
      expect((await (await start()).restore('zone', old)).status).toBe(200);
    });
    it('a zone.json of another name does not come back', async () => {
      const good = hub.commit({ [`${BOX}/zone.json`]: text(zoneFile()) });
      const old = hub.commit({ [`${BOX}/zone.json`]: text({ ...zoneFile(), name: 'sftpgo-9' }) });
      hub.commit({ [`${BOX}/zone.json`]: null });
      const seen = JSON.parse(topology());
      seen.mailboxes = [{ zone: 'nato', program: 'landing', name: 'sftpgo-0', parts: { sirtap: { git: null, published: 'a'.repeat(64), problems: [] } } }];
      mockHost.topology = JSON.stringify(seen);
      const { restore } = await start();
      expect((await restore('zone', old)).body).toMatchObject({ code: 'problems', problems: { zone: [{ key: 'identity.nameFixed' }] } });
      expect((await restore('zone', good)).status).toBe(200);
    });
    it('does not say that there is none while one of the two cannot be asked', async () => {
      const { change } = await start();
      hub.fails = 'contents/charts';
      const res = await change('zone', space({ sirtap: 40000 }));
      expect([res.status, res.body.error]).toEqual([502, 'It cannot be known now which VM is the mailbox of nato/landing: try again later.']);
      const seen = JSON.parse(topology());
      seen.zones[0].programs[0].vms = [{ id: '9', name: 'vm-nato-landing-sftpgo-0', component: 'sftpgo' }];
      mockHost.topology = JSON.stringify(seen);
      expect((await (await start()).change('zone', space({ sirtap: 40000 }))).status).toBe(200);
    });
    it('nor while the host, or its OpenNebula, does not answer', async () => {
      for (const silent of ['', JSON.stringify({ ...JSON.parse(topology()), opennebula: false })]) {
        mockHost.topology = silent;
        expect((await (await start()).change('zone', space({ sirtap: 40000 }))).status).toBe(502);
      }
      hub.vms = { ...hub.vms, ...vm('sftpgo-0', 'sftpgo') };
      expect((await (await start()).change('zone', space({ sirtap: 40000 }))).status).toBe(200);
    });
    it('is refused without that VM, or with two', async () => {
      const { change } = await start();
      expect((await change('zone', space({ sirtap: 40000 }))).body.code).toBe('noMailbox');
      hub.vms = { ...hub.vms, ...vm('sftpgo-0', 'sftpgo'), ...vm('sftpgo-1', 'sftpgo') };
      expect((await change('zone', space({ sirtap: 40000 }))).body.code).toBe('noMailbox');
      expect((await change('sirtap', quota(1))).body.code).toBe('noSpace');
      nothingWritten();
    });
  });
});

describe('POST /api/cluster/infra/mailboxes/restore', () => {
  const later = (change: (f: ReturnType<typeof sirtap>) => void) => {
    const f = sirtap();
    change(f);
    return hub.commit({ [`${BOX}/sirtap.json`]: text(f) });
  };
  it('puts back the file of a commit, and says what comes back', async () => {
    later(f => {
      delete f.users.jperez;
      f.channels.invoices.members = { orders: 'r' };
    });
    const { restore } = await start();
    const res = await restore('sirtap', commitOf(1));
    expect(res.body.message).toBe('[new user] [can send] nato/landing sirtap: Restore the file of 0000000');
    expect(hub.written[0].text).toBe(text(sirtap()));
    expect(hub.pulls[0].body).toContain(`- New user \`jperez\`: ${printOf('a')}`);
    expect(hub.pulls[0].body).toContain(commitOf(1));
  });
  it('marks a key that comes back to a user who stays, and one of the archive', async () => {
    later(f => {
      f.users.jperez.keys = [keyOf('d')];
      f.archive.collector_key = keyOf('e');
    });
    const { restore } = await start();
    // with none of the keys of now: whoever has the old one can send again
    expect((await restore('sirtap', commitOf(1))).body.message).toBe('[new key] [can send] [archive key] nato/landing sirtap: Restore the file of 0000000');
  });
  it('finds a commit that is not in the first page', async () => {
    for (let i = 0; i < 120; i++) later(f => {
      f.channels.invoices.quota_mb = 1000 + i;
    });
    const { restore } = await start();
    expect((await restore('sirtap', commitOf(1))).status).toBe(200);
    expect(hub.asked.filter(a => a.startsWith('GET commits'))).toHaveLength(2);
  });
  it('cures a file that cannot be read', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: '{' });
    const { restore } = await start();
    expect((await restore('sirtap', commitOf(1))).status).toBe(200);
  });
  it('refuses a commit that is not of main, or did not touch the file', async () => {
    const other = hub.commit({ 'configuration/network.toml': 'x' });
    later(f => {
      f.channels.invoices.quota_mb = 1000;
    });
    const { restore } = await start();
    expect((await restore('sirtap', other)).body.code).toBe('noCommit');
    expect((await restore('sirtap', 'f'.repeat(40))).body.code).toBe('noCommit');
    expect((await restore('sirtap', 'main')).body.code).toBe('request');
    nothingWritten();
  });
  it('refuses a commit that deleted the file, a file that is the one of now, and one that changed', async () => {
    const gone = hub.commit({ [`${BOX}/sirtap.json`]: null });
    const back = hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) });
    const { restore } = await start();
    expect((await restore('sirtap', gone)).body.code).toBe('noCommit');
    expect((await restore('sirtap', back)).body.code).toBe('same');
    expect((await restore('sirtap', gone, { base: commitOf(9) })).body.code).toBe('changed');
    nothingWritten();
  });
  it('refuses a version that breaks the rules of now', async () => {
    later(f => {
      f.channels.invoices.quota_mb = 1000;
    });
    hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 6000, cistest: 20000 })) });
    const { restore } = await start();
    const res = await restore('sirtap', commitOf(1));
    expect(res.body).toMatchObject({ code: 'problems', problems: { sirtap: [{ key: 'limits.over' }] } });
    nothingWritten();
  });
  it('refuses a zone.json without a programme of today', async () => {
    hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 40000, cistest: 20000, nuevo: 1000 })) });
    const { restore } = await start();
    const res = await restore('zone', commitOf(1));
    expect(res.body).toMatchObject({ code: 'problems', problems: { zone: [{ key: 'edit.programmeMissing', vars: { name: 'nuevo' } }] } });
    nothingWritten();
  });
});

describe('GET /api/cluster/infra/mailboxes/:zone/:program/history', () => {
  const quotaOf = (quota_mb: number) => {
    const f = sirtap();
    f.channels.invoices.quota_mb = quota_mb;
    return text(f);
  };
  const pullOf = (number: number, merged_at: string | null = '2026-12-20T09:00:00Z', body = 'Asked from the Refresquito console by `user:default/ana`.') => ({ number, title: `Pull ${number}`, body, merged_at });
  const perCommit = () => hub.asked.filter(a => /^GET commits\//.test(a));

  it('gives the commits, newest first, with their pull request, their files and which are the ones of now', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(9000) }, { title: 'a commit of the branch', at: '2026-12-19T09:00:00Z', pull: pullOf(5) });
    hub.commit({ 'configuration/network.toml': 'x' });
    hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()), [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 41000, cistest: 20000 })) }, { title: 'by hand', at: '2026-12-21T09:00:00Z' });
    const { history } = await start({ admin: false });
    const res = await history();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ known: true, versions: [
      { sha: commitOf(4), at: '2026-12-21T09:00:00Z', title: 'by hand', parts: ['sirtap', 'zone'], now: ['sirtap', 'zone'] },
      // the commit that touched the file, not the merge: it is the one that a restore takes
      { sha: commitOf(2), at: '2026-12-20T09:00:00Z', title: 'Pull 5', by: 'ana', pull: { number: 5, url: 'https://github.com/o/infra/pull/5' }, parts: ['sirtap'], now: [] },
      { sha: commitOf(1), at: '2026-12-01T10:00:00Z', title: 'a commit', parts: ['sirtap', 'zone'], now: ['sirtap'] },
    ] });
    expect(JSON.stringify(res.body)).not.toMatch(/ssh-ed25519|somebody@laptop|PGP/);
  });

  it('orders them by when they were merged', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { pull: pullOf(5, '2026-12-22T09:00:00Z') });
    hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 41000, cistest: 20000 })) }, { pull: pullOf(6, '2026-12-20T09:00:00Z') });
    const { body } = await (await start()).history();
    expect(body.versions.map((v: { title: string }) => v.title)).toEqual(['Pull 5', 'Pull 6', 'a commit']);
  });

  it('takes a pull request that was not merged for none, and a text that names nobody', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { pull: pullOf(5, null) });
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(2) }, { pull: pullOf(6, undefined, 'by hand') });
    const { body } = await (await start()).history();
    expect(body.versions.map((v: { pull?: { number: number } }) => v.pull?.number)).toEqual([6, undefined, undefined]);
    expect(body.versions.some((v: object) => 'by' in v)).toBe(false);
  });

  it.each([['console/mailbox-nato-landing-sirtap-abc123', 'ana'], ['console/seg-nato-x-abc123', undefined], ['my-branch', undefined], ['console/mailbox', undefined]])('of the branch %s, who asked is %s', async (ref, by) => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { pull: { ...pullOf(5), head: { ref } } });
    const [last] = (await (await start()).history()).body.versions;
    expect([last.pull.number, last.by]).toEqual([5, by]);
  });

  it('takes the pull request into main before one into another branch, and that one when it is alone', async () => {
    const aside = { ...pullOf(5), base: { ref: 'my-branch' } };
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { pull: [aside, { ...pullOf(7, null) }, pullOf(6)] });
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(2) }, { pull: aside });
    const { body } = await (await start()).history();
    const numberOf = (n: number) => body.versions.find((v: { sha: string }) => v.sha === commitOf(n)).pull?.number;
    expect([numberOf(2), numberOf(3)]).toEqual([6, 5]);
  });

  it('knows a file that was deleted, and one with another name', async () => {
    hub.commit({ [`${BOX}/old.json`]: text({ part: 'old', ...id }) });
    hub.commit({ [`${BOX}/old.json`]: null, [`${BOX}/cistest.json`]: text({ part: 'old', ...id }) }, { at: '2026-12-02T10:00:00Z', renamed: { [`${BOX}/cistest.json`]: `${BOX}/old.json` } });
    hub.commit({ [`${BOX}/sirtap.json`]: null }, { at: '2026-12-03T10:00:00Z' });
    const { body } = await (await start()).history();
    expect(body.versions.slice(0, 2)).toMatchObject([{ parts: ['sirtap'], now: [], gone: ['sirtap'] }, { parts: ['cistest', 'old'], now: ['cistest'], gone: ['old'] }]);
    expect(body.versions[2]).not.toHaveProperty('gone');
    // the same content came back later: the commit that deleted it is not the one of now
    hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) }, { at: '2026-12-04T10:00:00Z' });
    wait(61_000);
    expect((await (await start()).history()).body.versions.slice(0, 2)).toMatchObject([{ now: ['sirtap'] }, { parts: ['sirtap'], now: [] }]);
  });

  it('leaves out what is not a file of a part, and another mailbox', async () => {
    hub.commit({ [`${BOX}/README.md`]: 'x' });
    hub.commit({ [`${BOX}/more/sirtap.json`]: 'x' });
    hub.commit({ 'configuration/mailboxes/acme-landing/zone.json': 'x', [`${BOX}/sirtap.json`]: quotaOf(1) }, { at: '2026-12-05T10:00:00Z' });
    const { body } = await (await start()).history();
    expect(body.versions.map((v: { sha: string; parts: string[] }) => [v.sha, v.parts])).toEqual([[commitOf(4), ['sirtap']], [commitOf(1), ['sirtap', 'zone']]]);
  });

  it('finds the file in a commit of many', async () => {
    hub.commit({ ...Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`a/${i}`, 'x'])), [`${BOX}/sirtap.json`]: quotaOf(1) }, { at: '2026-12-05T10:00:00Z' });
    expect((await (await start()).history()).body.versions[0]).toMatchObject({ sha: commitOf(2), parts: ['sirtap'] });
  });

  it.each([[29, 30, undefined], [30, 30, true]])('with %d more commits it gives %d; cut: %s', async (more, given, cut) => {
    for (let i = 1; i <= more; i++) hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(i) });
    const { body } = await (await start()).history();
    expect([body.versions.length, body.cut]).toEqual([given, cut]);
  });

  it.each(['commits?', `commits/${commitOf(1)}/pulls`, `commits/${commitOf(1)}`, `contents/${BOX}`, 'contents/configuration/mailboxes'])('says that it is not known when GitHub fails in %s, and asks again', async what => {
    const { history } = await start();
    hub.fails = what === 'commits?' ? 'commits' : what;
    const res = await history();
    expect([res.status, res.body]).toEqual([200, { known: false }]);
    hub.fails = '';
    expect((await history()).body.known).toBe(true);
  });

  it('is shared for a minute, and what a merged commit was is not asked again', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { pull: pullOf(5) });
    const { history } = await start();
    await Promise.all([history(), history()]);
    const [all, each] = [hub.asked.length, perCommit().length];
    expect(each).toBe(4);
    await history();
    expect(hub.asked).toHaveLength(all);
    wait(61_000);
    expect((await history()).body.versions).toHaveLength(2);
    expect(hub.asked.length).toBeGreaterThan(all);
    expect(perCommit()).toHaveLength(each);
  });

  it('asks again for the pull request of a commit of a moment ago', async () => {
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(1) }, { at: new Date().toISOString() });
    const { history } = await start();
    expect((await history()).body.versions[0]).not.toHaveProperty('pull');
    hub.main[1].pull = pullOf(5, new Date().toISOString());
    wait(61_000);
    expect((await history()).body.versions[0].pull.number).toBe(5);
  });

  it('is asked again after a change', async () => {
    const { history, change } = await start();
    await history();
    expect((await change('sirtap', quota(9000))).status).toBe(200);
    hub.commit({ [`${BOX}/sirtap.json`]: quotaOf(9000) });
    expect((await history()).body.versions).toHaveLength(2);
  });

  it('is of a mailbox that is there, and for who is signed in', async () => {
    const { server, history } = await start();
    expect((await history('', 'occar/landing')).status).toBe(404);
    expect((await history('', 'nato/sirtap')).status).toBe(400);
    expect(hub.asked.some(a => a.startsWith('GET commits'))).toBe(false);
    expect((await request(server).get('/api/cluster/infra/mailboxes/nato/landing/history').set('Authorization', mockCredentials.none.header())).status).toBe(401);
  });

  it('is there when all its files were deleted, and they come back one by one', async () => {
    hub.commit({ [`${BOX}/zone.json`]: null, [`${BOX}/sirtap.json`]: null }, { title: 'Take the mailbox out' });
    const { history, restore } = await start();
    const { status, body } = await history();
    expect([status, body.known, body.versions[0].gone.sort()]).toEqual([200, true, ['sirtap', 'zone']]);
    expect(body.versions[1]).toMatchObject({ sha: commitOf(1), now: [] });
    expect((await restore('sirtap', commitOf(1))).body.code).toBe('noSpace');
    expect((await restore('zone', commitOf(1))).status).toBe(200);
    hub.commit({ [`${BOX}/zone.json`]: hub.written[0].text });
    hub.open = [];
    expect((await restore('sirtap', commitOf(1))).body.message).toMatch(/^\[new user\] .*Restore the file of/);
  });
  it('while the host does not say its zones, is only of a mailbox that git knows', async () => {
    hub.commit({ [`${BOX}/zone.json`]: null, [`${BOX}/sirtap.json`]: null });
    mockHost.topology = '';
    const { history } = await start();
    expect((await history()).body.versions).toHaveLength(2);
    expect((await history('', 'occar/landing')).status).toBe(404);
  });

  describe('/:sha: what a restore would do', () => {
    const before = () => {
      const f = sirtap();
      delete f.users.jperez;
      f.channels.invoices.members = { orders: 'r' };
      return hub.commit({ [`${BOX}/sirtap.json`]: text(f) });
    };
    const of = (sha: string, part = 'sirtap') => `/${sha}?part=${part}`;

    it('gives the title and the lines of the pull request that the restore then opens', async () => {
      before();
      const { history, restore } = await start();
      const { status, headers, body } = await history(of(commitOf(1)));
      expect([status, headers['cache-control']]).toEqual([200, 'no-store']);
      expect(body).toEqual({
        title: '[new user] [can send] nato/landing sirtap: Restore the file of 0000000', marks: ['new user', 'can send'],
        changes: [`- New user \`jperez\`: ${printOf('a')}`, '- `jperez` sends in `invoices`'], base: shaOf(hub.main[1].files[`${BOX}/sirtap.json`]),
      });
      nothingWritten();
      expect(hub.asked.filter(a => !a.startsWith('GET '))).toEqual([]);
      expect((await restore('sirtap', commitOf(1), { base: body.base })).body.message).toBe(body.title);
      expect(hub.pulls[0].body).toContain(`\n${body.changes.join('\n')}\n`);
    });

    it('says that the file of now cannot be read, as the pull request', async () => {
      hub.commit({ [`${BOX}/sirtap.json`]: '{' });
      const { history, restore } = await start();
      const { changes } = (await history(of(commitOf(1)))).body;
      expect(changes[0]).toBe('The file of now cannot be read, so all of the new one is listed.');
      await restore('sirtap', commitOf(1));
      for (const line of changes) expect(hub.pulls[0].body).toContain(`${line}\n`);
    });

    it('takes one of two files of a commit, and one that is not there now', async () => {
      hub.commit({ [`${BOX}/sirtap.json`]: null, [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 41000, cistest: 20000 })) });
      const { history } = await start();
      expect((await history(of(commitOf(1), 'zone'))).body).toMatchObject({ changes: ['- Space of `sirtap`: 41000 MB → 40000 MB'], marks: [] });
      expect((await history(of(commitOf(1)))).body).toMatchObject({ base: '', marks: ['new user', 'can send', 'can take', 'archive key'] });
    });

    it('marks who can take again, also when it could send all the time', async () => {
      const less = sirtap();
      less.channels.invoices.members.jperez = 'w';
      const more = sirtap();
      more.channels.invoices.members.jperez = 'rw';
      const old = hub.commit({ [`${BOX}/sirtap.json`]: text(more) });
      hub.commit({ [`${BOX}/sirtap.json`]: text(less) });
      const { history, restore } = await start();
      expect((await history(of(old))).body.marks).toEqual(['can take']);
      expect((await restore('sirtap', old)).body.message).toMatch(/^\[can take\] nato\/landing sirtap: Restore/);
    });

    it('marks what a user can do when the name comes back with other keys: it may be another person', async () => {
      const other = sirtap();
      other.users.jperez.keys = [keyOf('d')];
      other.channels.invoices.members.jperez = 'rw';
      const same = sirtap();
      same.channels.invoices.members.jperez = 'rw';
      const old = hub.commit({ [`${BOX}/sirtap.json`]: text(other) });
      hub.commit({ [`${BOX}/sirtap.json`]: text(same) });
      const { history } = await start();
      expect((await history(of(old))).body.marks).toEqual(['new key', 'can send', 'can take']);
    });

    it('marks a programme that gets its space back, because its users can sign in again', async () => {
      const old = hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 41000, cistest: 20000, nuevo: 1000 })) });
      hub.commit({ [`${BOX}/zone.json`]: text(zoneFile()) });
      const { history } = await start();
      expect((await history(of(old, 'zone'))).body.marks).toEqual(['new programme']);
    });

    it('refuses as the restore does', async () => {
      const other = hub.commit({ 'configuration/network.toml': 'x' });
      const gone = hub.commit({ [`${BOX}/sirtap.json`]: null });
      hub.commit({ [`${BOX}/sirtap.json`]: text(sirtap()) });
      const { history } = await start();
      for (const [path, status, code] of [
        [of(other), 400, 'noCommit'], [of('f'.repeat(40)), 400, 'noCommit'], [of(gone), 400, 'noCommit'], [of(commitOf(1)), 400, 'same'],
        [of(commitOf(1), 'nuevo'), 400, 'noSpace'], [of('main'), 400, 'request'], [of(commitOf(1).slice(1)), 400, 'request'],
        [`/${commitOf(1)}`, 400, 'request'], [of(commitOf(1), '..%2Fx'), 400, 'request'], [`${of(commitOf(1))}&part=zone`, 400, 'request'],
      ] as const) {
        const res = await history(path);
        expect([path, res.status, res.body.code]).toEqual([path, status, code]);
        expect(typeof res.body.error).toBe('string');
      }
      expect((await history(of(commitOf(1)), 'nato/sirtap')).body.code).toBe('request');
      hub.commit({ [`${BOX}/zone.json`]: text(zoneFile({ sirtap: 6000, cistest: 20000 })), [`${BOX}/sirtap.json`]: quotaOf(1) });
      expect((await history(of(commitOf(1)))).body).toMatchObject({ code: 'problems', problems: { sirtap: [{ key: 'limits.over' }] } });
      nothingWritten();
    });

    it('says that a change is waiting', async () => {
      before();
      hub.open = ['console/mailbox-nato-landing-sirtap-abc123'];
      const res = await (await start()).history(of(commitOf(1)));
      expect([res.status, res.body.code]).toEqual([409, 'pending']);
    });

    it('sees at once that the pull request is merged', async () => {
      before();
      hub.open = ['console/mailbox-nato-landing-sirtap-abc123'];
      const { get, history } = await start();
      await get();
      hub.open = [];
      expect((await history(of(commitOf(1)))).status).toBe(200);
    });

    const turned = (f: ReturnType<typeof sirtap>) => ({ ...f, users: Object.fromEntries(Object.entries(f.users).reverse()) });
    const twoKeys = (...keys: string[]) => {
      const f = sirtap();
      f.users.jperez.keys = keys;
      return f;
    };
    const ORDER = 'Only the order of the file changes.';
    const OTHER = 'The file differs in something that is not listed here.';
    it.each<[string, string, unknown, unknown, string[]]>([
      ['the order of the users', 'sirtap', turned(sirtap()), sirtap(), [ORDER]],
      ['the order of the keys', 'sirtap', twoKeys(keyOf('a'), keyOf('d')), twoKeys(keyOf('d'), keyOf('a')), [ORDER]],
      ['an empty list that is not there', 'sirtap', { part: 'sirtap', ...id, users: {}, channels: {} }, { part: 'sirtap', ...id, channels: {} }, [OTHER]],
      ['the order and a number', 'sirtap', turned(sirtap()), JSON.parse(quotaOf(9000)), ['- Channel `invoices`, space (MB): 9000 → 10000']],
      ['the name of the VM', 'zone', { ...zoneFile(), name: 'sftpgo-1' }, zoneFile(), ['- Name of the VM: `sftpgo-0` → `sftpgo-1`']],
    ])('when it differs in %s it says so, as the pull request', async (_what, part, was, now, lines) => {
      const old = hub.commit({ [`${BOX}/${part}.json`]: text(was), ...(part === 'zone' ? { [`${BOX}/sirtap.json`]: null } : {}) });
      hub.commit({ [`${BOX}/${part}.json`]: text(now) });
      const { history, restore } = await start();
      expect((await history(of(old, part))).body.changes).toEqual(lines);
      expect((await restore(part, old)).status).toBe(200);
      expect(hub.pulls[0].body).toContain(`\n${lines.join('\n')}\n`);
    });

    it('stops no restore, and empties nothing that is kept', async () => {
      before();
      const { get, history, restore } = await start();
      await Promise.all([get(), history()]);
      const lists = () => hub.asked.filter(a => /^GET (contents\/configuration\/mailboxes\?|commits\?.*per_page=31)/.test(a)).length;
      const n = lists();
      await history(of(commitOf(1)));
      await Promise.all([get(), history()]);
      expect(lists()).toBe(n);
      hub.slow = 200;
      const [seen, done] = await Promise.all([history(of(commitOf(1))), restore('sirtap', commitOf(1))]);
      expect([200, 409]).toContain(seen.status);
      expect(done.status).toBe(200);
    });

    it('is only for administrators, and where the repository can be changed', async () => {
      before();
      const reader = await start({ admin: false });
      expect((await reader.history(of(commitOf(1)))).status).toBe(403);
      expect(hub.asked).toEqual([]);
      expect((await request(reader.server).get(`/api/cluster/infra/mailboxes/nato/landing/history/${commitOf(1)}?part=sirtap`).set('Authorization', mockCredentials.none.header())).status).toBe(401);
      const { history, restore } = await start({ readOnly: true });
      const [seen, done] = [await history(of(commitOf(1))), await restore('sirtap', commitOf(1))];
      expect([seen.status, seen.body]).toEqual([done.status, done.body]);
      expect(seen.status).toBeGreaterThanOrEqual(400);
    });

    it('is an error, and no refusal, when GitHub fails', async () => {
      before();
      hub.fails = 'commits';
      const res = await (await start()).history(of(commitOf(1)));
      expect([res.status, res.body.code]).toEqual([502, undefined]);
    });
  });
});

describe('the register of changes', () => {
  const pull = (headRefName: string, more = {}) => ({ number: 1, title: 't', url: 'u', createdAt: '2026-12-31T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', state: 'OPEN', headRefName, files: { nodes: [{ path: `${BOX}/sirtap.json`, additions: 1, deletions: 0 }] }, changedFiles: 1, ...more }) as RawPull;
  it('knows a change of a mailbox, asked in the console or by hand', () => {
    expect(classify('infra', pull('console/mailbox-nato-landing-sirtap-abc123'))).toEqual({ scopes: ['platform'], kind: 'vm', via: 'console', affects: ['nato/landing'] });
    expect(classify('infra', pull('my-branch'))).toEqual({ scopes: ['platform'], kind: 'vm', via: undefined, affects: ['nato/landing'] });
  });
  it('does not say that it is applied: only the mailbox knows', () => {
    const done = pull('console/mailbox-nato-landing-sirtap-abc123', { state: 'MERGED', mergedAt: '2026-12-31T10:00:00Z', mergeCommit: { oid: 'abc' } });
    expect(hostAppliedOf(done, { commit: 'abc', clusters: [] })).toBeUndefined();
    expect(hostAppliedOf(done, { commit: 'old', clusters: [] })?.state).toBe('pending');
    // a failure of what goes with it is still told, and other files of the folder are as any other
    const of = (...paths: string[]) => ({ ...done, files: { nodes: paths.map(path => ({ path, additions: 1, deletions: 0 })) } }) as RawPull;
    expect(hostAppliedOf(of(`${BOX}/zone.json`, 'configuration/network.toml'), { commit: 'abc', clusters: [], segregation: { state: 'failed' } })).toMatchObject({ state: 'unapplied', reason: 'segregation' });
    expect(hostAppliedOf(of('configuration/mailboxes/README.md'), { commit: 'abc', clusters: [] })?.state).toBe('applied');
  });
});

describe('GET /api/cluster/zone', () => {
  const zoneFor = async (getUserInfo: () => Promise<any>) => {
    const seen = JSON.parse(topology());
    seen.zones[0].programs[1].servers = { backup: { name: 'backup-0', kind: 'backup', archive: { at: '2026-12-31T10:00:00Z', seq: 7, alerts: ['something of 10.0.0.9'] } } };
    mockHost.topology = JSON.stringify(seen);
    const { server } = await startTestBackend({ features: [
      cluster, mockServices.userInfo.mock({ getUserInfo }).factory,
      mockServices.rootConfig.factory({ data: { console: { zone: { namespace: 'cnoe' }, infra: { repo: 'o/infra' }, vms: { repo: 'o/vms' }, actions: { groups: ['user:default/mock'] } } } }),
    ] });
    return (credentials = mockCredentials.user.header()) => request(server).get('/api/cluster/zone').set('Authorization', credentials);
  };
  it('answers as to a reader when it cannot be known who asks, and to nobody who is not signed in', async () => {
    const admin = await (await zoneFor(async () => ({ userEntityRef: 'user:default/mock', ownershipEntityRefs: ['user:default/mock'] })))();
    const reader = await (await zoneFor(async () => ({ userEntityRef: 'user:default/x', ownershipEntityRefs: ['user:default/x'] })))();
    const get = await zoneFor(async () => { throw new Error('the catalogue does not answer'); });
    const unknown = await get();
    expect([admin.status, reader.status, unknown.status]).toEqual([200, 200, 200]);
    expect(unknown.body).toEqual(reader.body);
    expect([admin, unknown].map(x => JSON.stringify(x.body).includes('10.0.0.9'))).toEqual([true, false]);
    expect((await get(mockCredentials.none.header())).status).toBe(401);
  });
});
