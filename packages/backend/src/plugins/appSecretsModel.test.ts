import { GitHubFiles, PLATFORM_READ_ONLY } from './clusterVms';
import {
  declareChange,
  deleteValueFirst,
  declaredBranchPrefix,
  externalOf,
  instanceOf,
  maySetValue,
  readDeclarations,
  readDeclare,
  readSetValue,
  readShow,
  removalOf,
  restartPatch,
  SecretError,
  secretOf,
  secretsView,
  undeclareChange,
  usesOf,
  valueOf,
  valuePatch,
  valueSecret,
} from './appSecretsModel';

const NOW = new Date('2026-11-29T12:00:00Z');
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const secret = (name: string, data: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  metadata: { name, creationTimestamp: '2026-08-02T10:00:00Z', labels: { 'app.kubernetes.io/instance': 'petstore' }, ...((extra.metadata as object) ?? {}) },
  type: (extra.type as string) ?? 'Opaque',
  data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, b64(v)])),
});
const deployment = (name: string, spec: object) => ({ metadata: { name }, spec: { template: { spec } } });

describe('a secret of the API', () => {
  it('keeps the names of its values and never the values', () => {
    const s = secretOf(secret('petstore', { DB_PASSWORD: 'hunter2', DB_USERNAME: 'petstore' }))!;
    expect(s.keys).toEqual(['DB_PASSWORD', 'DB_USERNAME']);
    expect(JSON.stringify(s)).not.toContain('hunter2');
    expect(JSON.stringify(s)).not.toContain(b64('hunter2'));
  });
  it('is not shown when it is machinery of the cluster', () => {
    expect(secretOf(secret('sh.helm.release.v1.petstore.v3', { release: 'x' }, { type: 'helm.sh/release.v1' }))).toBeUndefined();
    expect(secretOf(secret('default-token', { token: 'x' }, { type: 'kubernetes.io/service-account-token' }))).toBeUndefined();
  });
  it('changed when its data was last written, not when a label was', () => {
    const s = secretOf(
      secret('petstore', { A: '1' }, {
        metadata: {
          managedFields: [
            { time: '2026-09-01T00:00:00Z', fieldsV1: { 'f:data': {} } },
            { time: '2026-10-01T00:00:00Z', fieldsV1: { 'f:metadata': {} } },
          ],
        },
      }),
    )!;
    expect(s.changed).toBe('2026-09-01T00:00:00.000Z');
    expect(secretOf(secret('other', { A: '1' }))!.changed).toBe('2026-08-02T10:00:00.000Z');
  });
});

describe('where a secret comes from', () => {
  const generated = externalOf({
    metadata: { name: 'petstore-s3' },
    spec: { refreshInterval: '0', target: { name: 'petstore-s3' }, dataFrom: [{ sourceRef: { generatorRef: { kind: 'Password', name: 'petstore-s3' } } }] },
    status: { conditions: [{ type: 'Ready', status: 'True' }] },
  })!;
  const stored = externalOf({
    metadata: { name: 'petstore-pull' },
    spec: { refreshInterval: '1h', secretStoreRef: { kind: 'ClusterSecretStore', name: 'refresquito-store' }, data: [{ secretKey: 'config', remoteRef: { key: 'ghcr', property: 'pull' } }] },
    status: { conditions: [{ type: 'Ready', status: 'False', message: 'could not get secret data from provider' }] },
  })!;
  const raw = [
    secretOf(secret('petstore-s3', { AWS_SECRET_ACCESS_KEY: 'x' }))!,
    secretOf(secret('petstore-pull', { '.dockerconfigjson': '{}' }, { type: 'kubernetes.io/dockerconfigjson' }))!,
    secretOf(secret('petstore-tls', { 'tls.key': 'k' }, { type: 'kubernetes.io/tls', metadata: { annotations: { 'cert-manager.io/certificate-name': 'petstore', 'cert-manager.io/issuer-name': 'step-ca' } } }))!,
    secretOf(secret('petstore', { DB_PASSWORD: 'x' }, { metadata: { labels: { 'app.kubernetes.io/instance': 'petstore', 'app.kubernetes.io/managed-by': 'Helm', 'helm.sh/chart': 'python-app-oneke-0.29.1' } } }))!,
    secretOf(secret('petstore-alerts', { SMTP_PASSWORD: 'x' }, { metadata: { creationTimestamp: '2025-10-13T00:00:00Z', labels: {} } }))!,
  ];
  const uses = [
    ...usesOf('Deployment', deployment('petstore-api', {
      containers: [{ env: [{ name: 'S3_SECRET', valueFrom: { secretKeyRef: { name: 'petstore-s3', key: 'AWS_SECRET_ACCESS_KEY' } } }], envFrom: [{ secretRef: { name: 'petstore' } }, { secretRef: { name: 'petstore-alerts' } }] }],
      imagePullSecrets: [{ name: 'petstore-pull' }],
    })),
    ...usesOf('CronJob', { metadata: { name: 'petstore-provisioner' }, spec: { jobTemplate: { spec: { template: { spec: { containers: [{ envFrom: [{ secretRef: { name: 'petstore-s3' } }] }] } } } } } }),
    ...usesOf('Job', { metadata: { name: 'petstore-provisioner-1', ownerReferences: [{ kind: 'CronJob' }] }, spec: { template: { spec: { containers: [{ envFrom: [{ secretRef: { name: 'petstore-s3' } }] }] } } } }),
  ];
  const view = secretsView(raw, [generated, stored], uses, NOW);
  const of = (name: string) => view.find(s => s.name === name)!;

  it('tells a generator, the store, a certificate, the chart and a person apart', () => {
    expect(of('petstore-s3')).toMatchObject({ origin: 'generated', source: 'Password petstore-s3', external: 'petstore-s3', role: 's3' });
    expect(of('petstore-pull')).toMatchObject({ origin: 'store', source: 'refresquito-store · ghcr.pull', refresh: '1h', role: 'pull' });
    expect(of('petstore-tls')).toMatchObject({ origin: 'certificate', source: 'step-ca · petstore' });
    expect(of('petstore')).toMatchObject({ origin: 'chart', source: 'python-app-oneke-0.29.1', role: '' });
    expect(of('petstore-alerts')).toMatchObject({ origin: 'hand', role: undefined });
  });
  it('knows what a secret is for from the release, which the namespace names', () => {
    const bare = (name: string, labels: Record<string, string> = {}) => secretOf(secret(name, { A: 'x' }, { metadata: { labels } }))!;
    const roles = (names: string[], ns: string, labels = {}) => secretsView(names.map(n => bare(n, labels)), [], [], NOW, ns).map(s => [s.name, s.role]);
    // the app-of-apps: release <app>-oneke in <zone>-<program>-<app>-oneke, label instance <app>
    expect(roles(['petstore-oneke', 'petstore-oneke-s3', 'other'], 'nato-sirtap-petstore-oneke', { 'app.kubernetes.io/instance': 'petstore' })).toEqual([['other', undefined], ['petstore-oneke', ''], ['petstore-oneke-s3', 's3']]);
    expect(roles(['petstore-dev-oneke-pull'], 'nato-sirtap-petstore-dev-oneke')).toEqual([['petstore-dev-oneke-pull', 'pull']]);
    // by hand: release <app> in any namespace
    expect(roles(['petstore', 'petstore-dms'], 'apps', { 'app.kubernetes.io/instance': 'petstore' })).toEqual([['petstore', ''], ['petstore-dms', 'dms']]);
    expect(roles(['petstore-dev-s3'], 'nato-sirtap-petstore-dev-oneke')).toEqual([['petstore-dev-s3', 's3']]);
  });
  it('counts the keys of the store when a secret is made of many', () => {
    const many = externalOf({ metadata: { name: 'p' }, spec: { secretStoreRef: { name: 'refresquito-store' }, data: ['a', 'b', 'c'].map(k => ({ remoteRef: { key: 'iam', property: k } })) } })!;
    expect(secretsView([secretOf(secret('p', { A: 'x' }))!], [many], [], NOW)[0].source).toBe('refresquito-store · 3 keys');
  });
  it('says who reads each secret and each value, and how', () => {
    expect(of('petstore-s3').usedBy).toEqual([{ workload: 'petstore-api', kind: 'Deployment' }, { workload: 'petstore-provisioner', kind: 'CronJob' }]);
    expect(of('petstore-s3').keys[0].uses).toEqual([{ workload: 'petstore-api', kind: 'Deployment', how: 'env', as: 'S3_SECRET' }, { workload: 'petstore-provisioner', kind: 'CronJob', how: 'env' }]);
    expect(of('petstore-pull').keys[0].uses).toEqual([{ workload: 'petstore-api', kind: 'Deployment', how: 'pull' }]);
  });
  it('puts first what needs attention: not synchronised, old, not used', () => {
    expect(view.map(s => [s.name, s.state])).toEqual([
      ['petstore-pull', 'unsynced'],
      ['petstore-alerts', 'old'],
      ['petstore-tls', 'unused'],
      ['petstore', 'ok'],
      ['petstore-s3', 'ok'],
    ]);
    expect(of('petstore-pull').message).toBe('could not get secret data from provider');
    expect(of('petstore-alerts').days).toBe(412);
  });
  it('keeps what comes from the store of the zone for the administrators of the portal', () => {
    expect(view.map(s => [s.name, s.shows])).toEqual([
      ['petstore-pull', 'admins'],
      ['petstore-alerts', 'owners'],
      ['petstore-tls', 'owners'],
      ['petstore', 'owners'],
      ['petstore-s3', 'owners'],
    ]);
  });
  it('carries no value', () => {
    expect(JSON.stringify(view)).not.toContain(b64('x'));
  });
});

describe('asking to see a value', () => {
  const ask = { entity: 'component:default/petstore-oneke', secret: 'petstore', key: 'DB_PASSWORD', reason: 'Incident INC-0431' };
  it('takes names of Kubernetes and a reason', () => {
    expect(readShow({ ...ask, reason: '  Incident \n INC-0431 ' })).toEqual(ask);
  });
  it('is refused without a reason, or with names that are not names', () => {
    expect(() => readShow({ ...ask, reason: 'x' })).toThrow(SecretError);
    expect(() => readShow({ ...ask, reason: 'x'.repeat(201) })).toThrow(SecretError);
    expect(() => readShow({ ...ask, secret: '../other' })).toThrow(SecretError);
    expect(() => readShow({ ...ask, key: 'a/b' })).toThrow(SecretError);
    expect(() => readShow({ ...ask, entity: '' })).toThrow(SecretError);
    expect(() => readShow(undefined)).toThrow(SecretError);
  });
  it('gives text as text and anything else as base64', () => {
    expect(valueOf(b64('pässword\n'))).toEqual({ value: 'pässword\n', binary: false });
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0x01]).toString('base64');
    expect(valueOf(bytes)).toEqual({ value: bytes, binary: true });
  });
});

// ============================================================================ secrets declared by the application

const RELEASE = 'petstore-oneke';
const MAP = JSON.stringify({
  secrets: [
    { name: 'payments', secret: 'petstore-oneke-payments', description: 'Payment gateway of the shop', keys: ['PAYMENTS_API_KEY', 'PAYMENTS_WEBHOOK_SECRET'], workloads: [{ role: 'api', kind: 'Deployment', name: 'petstore-oneke-api' }] },
    { name: 'geocoder', secret: 'petstore-oneke-geocoder', description: 'Address lookup', keys: ['GEOCODER_TOKEN'], workloads: [{ role: 'api', kind: 'Deployment', name: 'petstore-oneke-api' }] },
  ],
  reserved: ['pull', 's3', 'dms'],
  workloads: ['api', 'web'],
  defaultWorkloads: ['api'],
  reservedKeyPrefixes: ['RQ_', 'DB_', 'SERVER_PORT'],
});
const fails = (f: () => unknown): SecretError => {
  try {
    f();
  } catch (e) {
    return e as SecretError;
  }
  throw new Error('it did not fail');
};

describe('the instance an entity is', () => {
  const ann = (stage?: string) => ({ 'refresquito.io/application': 'petstore', ...(stage ? { 'refresquito.io/stage': stage } : {}) });
  it('is the release of its application and stage, which its namespace ends with', () => {
    expect(instanceOf('nato-sirtap-petstore-oneke', ann('pro'))).toEqual({ app: 'petstore', stage: 'pro', release: 'petstore-oneke' });
    expect(instanceOf('nato-sirtap-petstore-oneke', ann())).toEqual({ app: 'petstore', stage: 'pro', release: 'petstore-oneke' });
    expect(instanceOf('nato-sirtap-petstore-dev-oneke', ann('dev'))).toEqual({ app: 'petstore', stage: 'dev', release: 'petstore-dev-oneke' });
    expect(instanceOf('nato-sirtap-petstore-pre-oneke', ann('pre'))?.release).toBe('petstore-pre-oneke');
  });
  it('is none when the entity does not say, or says another namespace', () => {
    expect(instanceOf('nato-sirtap-petstore-oneke', {})).toBeUndefined();
    expect(instanceOf('nato-sirtap-petstore-oneke', undefined)).toBeUndefined();
    // an entity that calls itself dev over the namespace of pro gets nothing of it
    expect(instanceOf('nato-sirtap-petstore-oneke', ann('dev'))).toBeUndefined();
    expect(instanceOf('nato-sirtap-petstore-dev-oneke', ann('pro'))).toBeUndefined();
    expect(instanceOf('nato-sirtap-xpetstore-oneke', ann('pro'))).toBeUndefined();
    expect(instanceOf('nato-sirtap-petstore-oneke', { 'refresquito.io/application': '../x' })).toBeUndefined();
  });
});

describe('who may set a value', () => {
  it('in dev the owners, in pre and pro only the administrators of the portal', () => {
    const owner = { admin: false, owner: true };
    const admin = { admin: true, owner: false };
    const reader = { admin: false, owner: false };
    expect(['dev', 'pre', 'pro'].map(s => maySetValue(owner, s))).toEqual([true, false, false]);
    expect(['dev', 'pre', 'pro'].map(s => maySetValue(admin, s))).toEqual([true, true, true]);
    expect(['dev', 'pre', 'pro'].map(s => maySetValue(reader, s))).toEqual([false, false, false]);
  });
  it('fails closed for a stage it does not know, or none', () => {
    expect(maySetValue({ admin: false, owner: true }, 'test')).toBe(false);
    expect(maySetValue({ admin: false, owner: true }, undefined)).toBe(false);
    expect(maySetValue({ admin: undefined as never, owner: 'yes' as never }, 'dev')).toBe(false);
  });
});

describe('what the chart says is declared', () => {
  it('is read from its ConfigMap', () => {
    const d = readDeclarations(MAP, RELEASE)!;
    expect(d.secrets.map(s => [s.name, s.secret, s.keys.length])).toEqual([['payments', 'petstore-oneke-payments', 2], ['geocoder', 'petstore-oneke-geocoder', 1]]);
    expect(d.reserved).toEqual(['pull', 's3', 'dms']);
    expect(d.workloads).toEqual(['api', 'web']);
    expect(d.defaultWorkloads).toEqual(['api']);
    expect(d.reservedKeyPrefixes).toEqual(['RQ_', 'DB_', 'SERVER_PORT']);
    expect(d.secrets[0].workloads).toEqual([{ role: 'api', kind: 'Deployment', name: 'petstore-oneke-api' }]);
  });
  it('is nothing when it is not JSON, and an empty list when it declares nothing', () => {
    expect(readDeclarations(undefined, RELEASE)).toBeUndefined();
    expect(readDeclarations('not json', RELEASE)).toBeUndefined();
    expect(readDeclarations('[]', RELEASE)).toBeUndefined();
    expect(readDeclarations('{}', RELEASE)).toEqual({ secrets: [], reserved: [], workloads: [], defaultWorkloads: [], reservedKeyPrefixes: [] });
  });
  it('drops a secret that is not of this release, or is not well formed', () => {
    const odd = JSON.stringify({
      secrets: [
        { name: 'maps', secret: 'iam-oneke-admin', keys: ['A'] },
        { name: 'Bad Name', keys: ['A'] },
        { name: 'nokeys', keys: [] },
        { name: 'lower', keys: ['lower_case'] },
        { name: 'fine', keys: ['A', 'A', 'b'], workloads: [{ role: 'api', kind: 'Deployment', name: '../x' }, 'api'] },
      ],
    });
    expect(readDeclarations(odd, RELEASE)!.secrets).toEqual([{ name: 'fine', secret: 'petstore-oneke-fine', description: '', keys: ['A'], workloads: [] }]);
  });
});

describe('declaring a secret', () => {
  const allowed = { reserved: ['pull', 's3'], workloads: ['api', 'web'], reservedKeyPrefixes: ['RQ_', 'DB_', 'SERVER_PORT'] };
  const ask = { name: 'maps', description: 'Map tiles of the shelter finder', keys: ['MAPS_API_KEY'], workloads: ['api'] };
  it('takes a name, what it is for, the names of its values and who reads it', () => {
    expect(readDeclare({ ...ask, description: '  Map tiles \n of the shelter finder ' }, allowed)).toEqual(ask);
    // nothing said: left to the chart, which knows the default workload (a Spring application has no api)
    expect(readDeclare({ ...ask, workloads: undefined }, allowed)).toEqual({ name: 'maps', description: ask.description, keys: ['MAPS_API_KEY'] });
    expect(readDeclare({ ...ask, workloads: ['orders'] }, { ...allowed, workloads: ['orders', 'web'] }).workloads).toEqual(['orders']);
    expect(readDeclare({ ...ask, keys: ['A', 'B_2'], workloads: ['api', 'web', 'api'] }, allowed)).toMatchObject({ keys: ['A', 'B_2'], workloads: ['api', 'web'] });
  });
  it('is refused with a name that is not one, or that the platform uses', () => {
    for (const name of ['', 'm', 'Maps', '1maps', 'maps_x', 'maps-', 'x'.repeat(32), undefined]) expect(() => readDeclare({ ...ask, name }, allowed)).toThrow(SecretError);
    expect(fails(() => readDeclare({ ...ask, name: 's3' }, allowed)).message).toContain('taken by the platform');
    expect(readDeclare({ ...ask, name: `m${'x'.repeat(30)}` }, allowed).name).toHaveLength(31);
  });
  it('is refused without value names, with one that is not an environment variable, or twice the same', () => {
    for (const keys of [[], ['maps_key'], ['1A'], ['A-B'], ['A', 'A'], ['A'.repeat(64)], 'A', undefined, Array.from({ length: 21 }, (_, i) => `K${i}`)]) expect(() => readDeclare({ ...ask, keys }, allowed)).toThrow(SecretError);
  });
  it('is refused with a value name that starts like a variable of the platform', () => {
    const e = fails(() => readDeclare({ ...ask, keys: ['MAPS_API_KEY', 'DB_PASSWORD', 'SERVER_PORT'] }, allowed));
    expect(e.message).toContain('DB_PASSWORD, SERVER_PORT: a value name may not start with RQ_, DB_, SERVER_PORT');
    expect(readDeclare({ ...ask, keys: ['MY_DB_PASSWORD', 'RQ'] }, allowed).keys).toEqual(['MY_DB_PASSWORD', 'RQ']);
  });
  it('is refused for a workload the application does not have, for none, and without saying what it is for', () => {
    expect(() => readDeclare({ ...ask, workloads: ['worker'] }, allowed)).toThrow(SecretError);
    expect(() => readDeclare({ ...ask, workloads: [] }, allowed)).toThrow(SecretError);
    expect(() => readDeclare({ ...ask, description: ' ' }, allowed)).toThrow(SecretError);
    expect(() => readDeclare({ ...ask, description: 'x'.repeat(201) }, allowed)).toThrow(SecretError);
    expect(() => readDeclare(undefined, allowed)).toThrow(SecretError);
  });
  it('says every fault at once', () => {
    const e = fails(() => readDeclare({ name: 'X', keys: [] }, allowed));
    expect(e.status).toBe(400);
    expect(e.message).toContain('Name:');
    expect(e.message).toContain('what the secret is for');
    expect(e.message).toContain('at least one value name');
  });
});

describe('the application file', () => {
  const FILE = `# Petstore — the example application
name: petstore
repository: javivillar/petstore   # where its code lives
# what it uses of the platform
platform:
  s3:
    enabled: true
    buckets: [files]
`;
  const maps = { name: 'maps', description: 'Map tiles of the shelter finder', keys: ['MAPS_API_KEY'], workloads: ['api'] };
  const by = 'user:default/javi';
  const text = (c: { files: Array<{ path: string; text: string | null }> }) => c.files[0].text as string;

  it('gets secrets: when it has none, and nothing else of it changes', () => {
    const c = declareChange(FILE, 'petstore', maps, by);
    expect(c.files.map(f => f.path)).toEqual(['bootstrap/app-of-apps/apps/petstore.yaml']);
    expect(text(c)).toBe(`${FILE}secrets:\n  - { name: maps, description: Map tiles of the shelter finder, keys: [MAPS_API_KEY], workloads: [api] }\n`);
    expect(c.title).toBe('Declare the secret maps of petstore (MAPS_API_KEY)');
    // without workloads the key is left out: the chart applies its default
    expect(text(declareChange(FILE, 'petstore', { ...maps, workloads: undefined }, by))).toBe(`${FILE}secrets:\n  - { name: maps, description: Map tiles of the shelter finder, keys: [MAPS_API_KEY] }\n`);
    // who asked, the way the card Changes asked for reads it
    expect(c.body).toContain('by user:default/javi.');
  });
  it('gets it too when it does not end with a new line, or has secrets: with nothing', () => {
    expect(text(declareChange(FILE.trimEnd(), 'petstore', maps, by))).toBe(`${FILE}secrets:\n  - { name: maps, description: Map tiles of the shelter finder, keys: [MAPS_API_KEY], workloads: [api] }\n`);
    const empty = text(declareChange(`${FILE}secrets: []\n`, 'petstore', maps, by));
    expect(empty).toBe(`${FILE}secrets: [{ name: maps, description: Map tiles of the shelter finder, keys: [MAPS_API_KEY], workloads: [api] }]\n`);
    const bare = text(declareChange(`name: petstore\nsecrets:\n# the end\n`, 'petstore', maps, by));
    expect(bare).toContain('name: petstore\n');
    expect(bare).toContain('# the end\n');
    expect(bare).toContain('secrets:\n  - { name: maps,');
  });
  it('appends to the secrets it has, which keep their text and their comments', () => {
    const WITH = `${FILE}# secrets of its own: names only
secrets:
  - name: payments                  # the gateway of the shop
    description: "Payment gateway: live"
    keys: [PAYMENTS_API_KEY, PAYMENTS_WEBHOOK_SECRET]
    workloads: [api]
gateway:
  team: shop   # after the secrets
`;
    const out = text(declareChange(WITH, 'petstore', { ...maps, description: 'Tiles: the "shelter" finder' }, by));
    expect(out).toBe(
      WITH.replace('    workloads: [api]\n', '    workloads: [api]\n  - { name: maps, description: "Tiles: the \\"shelter\\" finder", keys: [MAPS_API_KEY], workloads: [api] }\n'),
    );
  });
  it('refuses a name declared already, and a value name of another secret', () => {
    const once = text(declareChange(FILE, 'petstore', maps, by));
    expect(fails(() => declareChange(once, 'petstore', maps, by)).status).toBe(409);
    const clash = fails(() => declareChange(once, 'petstore', { ...maps, name: 'tiles', keys: ['TILES_KEY', 'MAPS_API_KEY'] }, by));
    expect(clash.status).toBe(422);
    expect(clash.message).toContain('MAPS_API_KEY is already of the secret maps');
    expect(fails(() => declareChange('', 'petstore', maps, by)).status).toBe(422);
    expect(fails(() => declareChange('name: [unclosed', 'petstore', maps, by)).status).toBe(422);
    expect(fails(() => declareChange('secrets: yes\n', 'petstore', maps, by)).status).toBe(422);
  });
  it('loses one secret and keeps the others as they were', () => {
    const two = text(declareChange(text(declareChange(FILE, 'petstore', maps, by)), 'petstore', { ...maps, name: 'tiles', keys: ['TILES_KEY'] }, by));
    const c = undeclareChange(two, 'petstore', 'maps', by);
    expect(text(c)).toBe(`${FILE}secrets:\n  - { name: tiles, description: Map tiles of the shelter finder, keys: [TILES_KEY], workloads: [api] }\n`);
    expect(c.title).toBe('Remove the secret maps of petstore');
    expect(c.body).toContain('by user:default/javi.');
  });
  it('loses secrets: with its last secret, and is then as before it', () => {
    expect(text(undeclareChange(text(declareChange(FILE, 'petstore', maps, by)), 'petstore', 'maps', by))).toBe(FILE);
    const block = `${FILE}secrets:\n  - name: maps\n    keys: [MAPS_API_KEY]\ngateway:\n  team: shop\n`;
    expect(text(undeclareChange(block, 'petstore', 'maps', by))).toBe(`${FILE}gateway:\n  team: shop\n`);
  });
  it('refuses to remove what is not declared', () => {
    expect(fails(() => undeclareChange(FILE, 'petstore', 'maps', by)).status).toBe(404);
    expect(fails(() => undeclareChange(text(declareChange(FILE, 'petstore', maps, by)), 'petstore', 'tiles', by)).status).toBe(404);
    expect(fails(() => undeclareChange('', 'petstore', 'maps', by)).status).toBe(404);
  });
  it('names its pull requests by application', () => {
    expect(declaredBranchPrefix('petstore')).toBe('console/appsecret-petstore--');
    // petstore is not found among the ones of petstore-shop
    expect('console/appsecret-petstore-shop--abc'.startsWith(declaredBranchPrefix('petstore'))).toBe(false);
  });
});

describe('the declared secrets in the list', () => {
  const declared = readDeclarations(MAP, RELEASE)!.secrets;
  const api = usesOf(
    'Deployment',
    deployment('petstore-oneke-api', {
      containers: [
        {
          env: [
            { name: 'PAYMENTS_API_KEY', valueFrom: { secretKeyRef: { name: 'petstore-oneke-payments', key: 'PAYMENTS_API_KEY', optional: true } } },
            { name: 'PAYMENTS_WEBHOOK_SECRET', valueFrom: { secretKeyRef: { name: 'petstore-oneke-payments', key: 'PAYMENTS_WEBHOOK_SECRET', optional: true } } },
            { name: 'GEOCODER_TOKEN', valueFrom: { secretKeyRef: { name: 'petstore-oneke-geocoder', key: 'GEOCODER_TOKEN', optional: true } } },
          ],
          envFrom: [{ secretRef: { name: 'petstore-oneke' } }],
        },
      ],
    }),
  );
  const own = (name: string, data: Record<string, string>) => secretOf(secret(name, data, { metadata: { labels: { 'refresquito.io/declared-secret': 'true' } } }))!;
  const db = secretOf(secret('petstore-oneke', { DB_PASSWORD: 'x' }))!;
  const list = (secrets: Array<ReturnType<typeof secretOf>>, uses = api) => secretsView(secrets as never, [], uses, NOW, 'nato-sirtap-petstore-oneke', declared);
  const of = (view: ReturnType<typeof list>, name: string) => view.find(s => s.name === name)!;

  it('wait for a value while they have no Secret', () => {
    const view = list([db]);
    expect(view.map(s => [s.name, s.origin, s.state])).toEqual([
      ['petstore-oneke-geocoder', 'declared', 'waiting'],
      ['petstore-oneke-payments', 'declared', 'waiting'],
      ['petstore-oneke', 'hand', 'ok'],
    ]);
    const geo = of(view, 'petstore-oneke-geocoder');
    expect(geo.keys).toEqual([{ name: 'GEOCODER_TOKEN', set: false, uses: [{ workload: 'petstore-oneke-api', kind: 'Deployment', how: 'env', as: 'GEOCODER_TOKEN' }] }]);
    expect(geo.declared).toEqual({ name: 'geocoder', description: 'Address lookup', workloads: [{ role: 'api', kind: 'Deployment', name: 'petstore-oneke-api' }] });
    expect(geo.usedBy).toEqual([{ workload: 'petstore-oneke-api', kind: 'Deployment' }]);
    expect(geo.changed).toBeUndefined();
    expect(geo.shows).toBe('owners');
  });
  it('wait while one of their values is missing, and are in use once all are there', () => {
    const half = of(list([db, own('petstore-oneke-payments', { PAYMENTS_API_KEY: 'k' })]), 'petstore-oneke-payments');
    expect(half.state).toBe('waiting');
    expect(half.keys.map(k => [k.name, k.set])).toEqual([['PAYMENTS_API_KEY', true], ['PAYMENTS_WEBHOOK_SECRET', false]]);
    const whole = of(list([db, own('petstore-oneke-payments', { PAYMENTS_WEBHOOK_SECRET: 'w', PAYMENTS_API_KEY: 'k', LEFT_OVER: 'z' })]), 'petstore-oneke-payments');
    expect(whole).toMatchObject({ origin: 'declared', state: 'ok', role: undefined, source: undefined });
    // in the order of the declaration, then what else the Secret holds (shown, never set from the tab)
    expect(whole.keys.map(k => [k.name, k.set])).toEqual([['PAYMENTS_API_KEY', true], ['PAYMENTS_WEBHOOK_SECRET', true], ['LEFT_OVER', undefined]]);
  });
  it('are read by the workloads of the declaration even when the workloads could not be listed', () => {
    const blind = of(list([db], []), 'petstore-oneke-geocoder');
    expect(blind.usedBy).toEqual([{ workload: 'petstore-oneke-api', kind: 'Deployment' }]);
    expect(blind.keys[0].uses).toEqual([]);
  });
  it('leave the list as it was when nothing is declared, and carry no value', () => {
    const secrets = [db, own('petstore-oneke-payments', { PAYMENTS_API_KEY: 'hunter2' })];
    expect(secretsView(secrets, [], api, NOW, 'nato-sirtap-petstore-oneke', [])).toEqual(secretsView(secrets, [], api, NOW, 'nato-sirtap-petstore-oneke'));
    expect(secretsView(secrets, [], api, NOW, 'nato-sirtap-petstore-oneke')[0].keys[0]).not.toHaveProperty('set');
    expect(JSON.stringify(list(secrets))).not.toContain(b64('hunter2'));
  });
  it('stay for the administrators when an ExternalSecret copies them from the store', () => {
    const ext = externalOf({ metadata: { name: 'x' }, spec: { target: { name: 'petstore-oneke-geocoder' }, secretStoreRef: { name: 'refresquito-store' }, data: [{ remoteRef: { key: 'geo' } }] } })!;
    const v = secretsView([own('petstore-oneke-geocoder', { GEOCODER_TOKEN: 'x' })], [ext], api, NOW, 'nato-sirtap-petstore-oneke', declared);
    expect(v.find(s => s.name === 'petstore-oneke-geocoder')).toMatchObject({ origin: 'declared', shows: 'admins' });
  });
});

describe('setting a value', () => {
  const ask = { value: ' s3cr3t \n', reason: '  Token of the new contract,\n REQ-0198 ', restart: true };
  it('takes the value as typed, a reason and whether to restart', () => {
    expect(readSetValue(ask, 'GEOCODER_TOKEN')).toEqual({ key: 'GEOCODER_TOKEN', value: ' s3cr3t \n', reason: 'Token of the new contract, REQ-0198', restart: true });
    expect(readSetValue({ ...ask, restart: false }, 'A').restart).toBe(false);
    // restarts unless told not to
    expect(readSetValue({ ...ask, restart: undefined }, 'A').restart).toBe(true);
    expect(readSetValue({ ...ask, value: 'x'.repeat(65536) }, 'A').value).toHaveLength(65536);
  });
  it('is refused without a value, with one too long, without a reason or for a name that is not one', () => {
    expect(() => readSetValue({ ...ask, value: '' }, 'A')).toThrow(SecretError);
    expect(() => readSetValue({ ...ask, value: 42 }, 'A')).toThrow(SecretError);
    expect(() => readSetValue({ ...ask, value: 'x'.repeat(65537) }, 'A')).toThrow(SecretError);
    // bytes, not characters
    expect(() => readSetValue({ ...ask, value: 'ñ'.repeat(40000) }, 'A')).toThrow(SecretError);
    expect(() => readSetValue({ ...ask, reason: 'x' }, 'A')).toThrow(SecretError);
    expect(() => readSetValue({ ...ask, reason: 'x'.repeat(201) }, 'A')).toThrow(SecretError);
    expect(() => readSetValue(ask, 'a/b')).toThrow(SecretError);
    expect(() => readSetValue(ask, undefined)).toThrow(SecretError);
    expect(() => readSetValue(undefined, 'A')).toThrow(SecretError);
  });
  it('never says the value in what it refuses', () => {
    expect(fails(() => readSetValue({ ...ask, value: 'hunter2', reason: '' }, 'A')).message).not.toContain('hunter2');
  });
  it('touches one value of the Secret and nothing else of it', () => {
    expect(valuePatch('GEOCODER_TOKEN', 'pässword')).toEqual({ metadata: { labels: { 'refresquito.io/declared-secret': 'true' } }, data: { GEOCODER_TOKEN: b64('pässword') } });
    expect(valueSecret('petstore-oneke-geocoder', 'GEOCODER_TOKEN', 'x')).toEqual({
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'Opaque',
      metadata: { name: 'petstore-oneke-geocoder', labels: { 'refresquito.io/declared-secret': 'true' } },
      data: { GEOCODER_TOKEN: b64('x') },
    });
  });
  it('restarts a Deployment the way kubectl does', () => {
    expect(restartPatch(NOW)).toEqual({ spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': '2026-11-29T12:00:00.000Z' } } } } });
  });
});

describe('removing a declared secret', () => {
  it('removes the declaration only when no other stage holds a value', () => {
    expect(removalOf([])).toEqual({ holding: [], unchecked: [], removes: true });
    expect(removalOf([{ stage: 'dev', namespace: 'a', holds: false }, { stage: 'pre', namespace: 'b', holds: undefined }])).toEqual({ holding: [], unchecked: ['pre'], removes: true });
    expect(removalOf([{ stage: 'dev', namespace: 'a', holds: true }, { stage: 'pre', namespace: 'b', holds: false }])).toEqual({ holding: ['dev'], unchecked: [], removes: false });
  });
});

describe('the removal of a declared secret, whose value is deleted before the pull request', () => {
  const repo = (refusal?: string) => new GitHubFiles('javivillar/refresquito-services', 'main', 't', fetch, refusal);

  it('is refused before the live value is deleted when the pull request cannot be opened', async () => {
    const deleteValue = jest.fn(async () => 'deleted');
    await expect(deleteValueFirst(repo(PLATFORM_READ_ONLY), true, deleteValue)).rejects.toThrow(PLATFORM_READ_ONLY);
    expect(deleteValue).not.toHaveBeenCalled();
  });

  it('deletes the value when no pull request follows, or one can be opened', async () => {
    await expect(deleteValueFirst(repo(PLATFORM_READ_ONLY), false, async () => 'deleted')).resolves.toBe('deleted');
    await expect(deleteValueFirst(repo(), true, async () => 'deleted')).resolves.toBe('deleted');
  });
});
