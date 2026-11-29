import { externalOf, readShow, SecretError, secretOf, secretsView, usesOf, valueOf } from './appSecretsModel';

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
