import { Entity } from '@backstage/catalog-model';
import {
  applicationFacts,
  compareLines,
  frameworkLines,
  isApplication,
  managedFacts,
  lineEntityOf,
  normalizeLine,
  supplyChainFactRetriever,
  weeklyFactRetriever,
  weeklyFacts,
} from './techInsights';
import type { QualityReport } from './quality';
import type { SbomSummary } from './cyclonedx';
import type { ImageScan } from './vulnerabilities';

const component = (name: string, annotations: Record<string, string> = {}, tags: string[] = []): Entity => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name, annotations, tags },
  spec: { type: 'service', owner: 'group:default/team', lifecycle: 'production' },
});

const line = (l: string) => component(`python-framework-${l.replace('.', '-')}`, { 'refresquito.io/framework-line': l }, ['framework', 'framework-line']);

const app = component('petstore-oneke', {
  'refresquito.io/framework-line': '3.1',
  'refresquito.io/sbom-images': 'ghcr.io/o/petstore-api:abc,ghcr.io/o/petstore-web:abc',
});

const sbom = (frameworks: Array<[string, string]>): SbomSummary => ({
  total: 1,
  ecosystems: {},
  licenses: {},
  components: [],
  frameworks: frameworks.map(([name, version]) => ({ name, version, ecosystem: 'pypi', licenses: [] })),
});

const scan = (vulns: ImageScan['vulns']): { configured: boolean; scan: ImageScan } => ({
  configured: true,
  scan: { digest: 'sha256:1', status: 'scanned', counts: {}, vulns },
});

describe('framework lines', () => {
  it('orders the lines by number', () => {
    expect(compareLines('3.10', '3.9')).toBeGreaterThan(0);
    expect(frameworkLines([line('3.1'), line('2.0'), line('3.0'), app])).toEqual(['2.0', '3.0', '3.1']);
  });

  it('reads a line written as its component too', () => {
    expect(normalizeLine('3.1')).toBe('3.1');
    expect(normalizeLine('python-framework-3-1')).toBe('3.1');
    expect(normalizeLine('')).toBe('');
    const old = component('a', { 'refresquito.io/framework-line': 'python-framework-3-1' });
    expect(applicationFacts(old, ['3.0', '3.1'], [])).toMatchObject({ frameworkLine: '3.1', onLatestFrameworkLine: true });
  });

  it('tells an application from a line of the framework', () => {
    expect(isApplication(app)).toBe(true);
    expect(isApplication(line('3.1'))).toBe(false);
    expect(isApplication(component('keycloak-oneke'))).toBe(false);
  });
});

describe('facts of an application', () => {
  const lines = ['2.0', '3.0', '3.1'];

  it('on the latest line, with SBOMs and a scan', () => {
    const facts = applicationFacts(app, lines, [
      {
        ref: 'api',
        sbom: sbom([['refresquito-fastapi', '3.1.0']]),
        scan: scan([{ id: 'CVE-1', sev: 'HIGH' }]),
      },
      {
        ref: 'web',
        sbom: sbom([['refresquito-angular', '3.1.0']]),
        scan: scan([
          { id: 'CVE-2', sev: 'CRITICAL', fix: '1.2' },
          { id: 'CVE-3', sev: 'CRITICAL' },
          { id: 'CVE-4', sev: 'HIGH', fix: '2.0' },
        ]),
      },
    ]);
    expect(facts).toMatchObject({
      imageCount: 2,
      sbomOnEveryImage: true,
      imagesScanned: true,
      critical: 2,
      criticalWithFix: 1,
      high: 2,
      highWithFix: 1,
      frameworkLine: '3.1',
      latestFrameworkLine: '3.1',
      onLatestFrameworkLine: true,
      frameworkLineMaintained: true,
      imagesMatchFrameworkLine: true,
      frameworkInImages: 'refresquito-angular 3.1.0, refresquito-fastapi 3.1.0',
    });
  });

  it('an image without SBOM or scan, on an old line its images do not match', () => {
    const old = component('orders-oneke', { 'refresquito.io/framework-line': '3.0', 'refresquito.io/sbom-images': 'a,b' });
    const facts = applicationFacts(old, lines, [
      { ref: 'a', sbom: sbom([['refresquito-fastapi', '3.1.0']]), scan: { configured: true, scan: null } },
      { ref: 'b', sbom: null, scan: { configured: false, scan: null } },
    ]);
    expect(facts).toMatchObject({
      sbomOnEveryImage: false,
      imagesScanned: false,
      onLatestFrameworkLine: false,
      frameworkLineMaintained: true,
      imagesMatchFrameworkLine: false,
    });
  });

  it('a line that left the catalog is no longer maintained', () => {
    const legacy = component('legacy-oneke', { 'refresquito.io/framework-line': '0.1' });
    expect(applicationFacts(legacy, lines, [])).toMatchObject({
      imageCount: 0,
      sbomOnEveryImage: false,
      frameworkLineMaintained: false,
      onLatestFrameworkLine: false,
    });
  });
});

describe('context of the vulnerabilities (Wazuh)', () => {
  const withContext = (vulns: ImageScan['vulns'], context: ImageScan['context']) => ({
    configured: true,
    scan: { digest: 'sha256:1', status: 'scanned' as const, counts: {}, vulns, context },
  });

  it('known exploited CVEs once across images, the maximum of the ages and of EPSS', () => {
    const facts = applicationFacts(app, ['3.1'], [
      {
        ref: 'api',
        scan: withContext(
          [
            { id: 'CVE-2023-44487', sev: 'HIGH', fix: '1.1', kev: true, epss: 0.99, age_days: 12 },
            { id: 'CVE-1', sev: 'CRITICAL', fix: '2', kev: false, age_days: 3 },
          ],
          { kev: 1, epss_max: 0.99, critical_fix_max_days: 3, high_fix_max_days: 12 },
        ),
      },
      {
        ref: 'web',
        scan: withContext(
          [
            { id: 'CVE-2023-44487', sev: 'LOW', kev: true, kev_ransomware: true },
            { id: 'CVE-2', sev: 'CRITICAL', fix: '3', kev: false, age_days: 9 },
          ],
          { kev: 1, epss_max: 0.5, critical_fix_max_days: 9, high_fix_max_days: -1 },
        ),
      },
    ]);
    expect(facts).toMatchObject({
      vulnContext: true,
      knownExploited: 1,
      knownExploitedRansomware: 1,
      knownExploitedIds: 'CVE-2023-44487',
      epssMax: 0.99,
      criticalFixMaxDays: 9,
      highFixMaxDays: 12,
    });
  });

  it('in use and exposure: the short SLA only for what is in use (or unknown), the most exposed image', () => {
    const facts = applicationFacts(app, ['3.1'], [
      {
        ref: 'api',
        scan: {
          configured: true,
          scan: {
            digest: 'sha256:1', status: 'scanned', counts: {},
            vulns: [
              { id: 'CVE-1', sev: 'CRITICAL', fix: '2', kev: false, in_use: 'no', age_days: 40 },
              { id: 'CVE-2', sev: 'CRITICAL', fix: '2', kev: true, in_use: 'yes', age_days: 3, av: 'N' },
            ],
            context: { kev: 1, critical_fix_max_days: 40, high_fix_max_days: -1, critical_fix_inuse_max_days: 3,
                       high_fix_inuse_max_days: -1, critical_network_exposed: 1 },
            exposure: { level: 'external', via: ['ingress a/b'] },
          },
        },
      },
      { ref: 'web', scan: withContext([{ id: 'CVE-3', sev: 'CRITICAL', kev: false, in_use: 'no' }], { kev: 0, critical_fix_max_days: -1, exposure: 'internal' }) },
    ]);
    expect(facts).toMatchObject({
      criticalFixMaxDays: 40,
      criticalFixInUseMaxDays: 3,
      knownExploitedInUse: 1,
      criticalNotInUse: 2,
      criticalNetworkExposed: 1,
      exposure: 'external',
    });
  });

  it('nothing open: no KEV and -1 days', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', scan: withContext([], { kev: 0, epss_max: null, critical_fix_max_days: -1, high_fix_max_days: -1 }) },
    ]);
    expect(facts).toMatchObject({ vulnContext: true, knownExploited: 0, epssMax: -1, criticalFixMaxDays: -1 });
  });

  it('unknown when the KEV feed was missing, a scan has no context or an image is not scanned', () => {
    const missing = applicationFacts(app, ['3.1'], [{ ref: 'api', scan: withContext([], { kev: null }) }]);
    const old = applicationFacts(app, ['3.1'], [{ ref: 'api', scan: scan([{ id: 'CVE-1', sev: 'HIGH' }]) }]);
    const notScanned = applicationFacts(app, ['3.1'], [
      { ref: 'api', scan: withContext([], { kev: 0 }) },
      { ref: 'web', scan: { configured: true, scan: null } },
    ]);
    for (const facts of [missing, old, notScanned]) {
      expect(facts).toMatchObject({ vulnContext: false, knownExploited: -1, criticalFixMaxDays: -1 });
    }
  });
});

describe('OS support and licenses', () => {
  const policy = (denied: string[], unknown: string[]) => ({
    checked: 10,
    policy: { denied: ['GPL-*'], ecosystems: ['pypi'], ignore: [] },
    denied: denied.map(name => ({ name, version: '1', ecosystem: 'pypi', licenses: ['GPL-3.0-only'], denied: ['GPL-3.0-only'] })),
    unknown: unknown.map(name => ({ name, version: '1', ecosystem: 'pypi', licenses: [] })),
  });
  const withPolicy = (denied: string[], unknown: string[]) => ({ ...sbom([]), licensePolicy: policy(denied, unknown) });
  const eolScan = (os_eol: boolean | undefined) => ({ configured: true, scan: { digest: 'sha256:1', status: 'scanned' as const, counts: {}, vulns: [], os_eol } });

  it('counts distinct packages with a denied or no license across the images, and images out of support', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', sbom: withPolicy(['gpl-lib'], ['mystery']), scan: eolScan(true) },
      { ref: 'web', sbom: withPolicy(['gpl-lib'], []), scan: eolScan(false) },
    ]);
    expect(facts).toMatchObject({ deniedLicenses: 1, unknownLicenses: 1, deniedLicenseIds: 'gpl-lib 1 (GPL-3.0-only)', osEndOfLife: 1 });
  });

  it('unknown (-1) when an image has no SBOM or its scan does not say the OS support', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', sbom: withPolicy([], []), scan: eolScan(undefined) },
      { ref: 'web', sbom: null, scan: eolScan(false) },
    ]);
    expect(facts).toMatchObject({ deniedLicenses: -1, unknownLicenses: -1, osEndOfLife: -1 });
  });
});

describe('quality report', () => {
  const report: QualityReport = {
    schema: 'refresquito.quality/v1',
    revision: 'abc',
    backend: {
      tests: { total: 28, failures: 0, errors: 0, skipped: 0 },
      coverage: { lines: 96.9 },
      ruff: { issues: 0 },
      mypy: { errors: 2 },
    },
    frontend: {
      tests: { total: 27, failures: 1, errors: 0, skipped: 0 },
      coverage: { lines: 75, branches: 80 },
      eslint: { errors: 3, warnings: 1 },
    },
  };

  it('counts when every image has it', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', quality: report },
      { ref: 'web', quality: report },
    ]);
    expect(facts).toMatchObject({
      qualityReport: true,
      testsFailed: 1,
      backendCoverage: 96.9,
      frontendCoverage: 75,
      lintIssues: 3,
      typeErrors: 2,
      qualityRevision: 'abc',
    });
  });

  it('an image without it: no report, and every number fails its check', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', quality: report },
      { ref: 'web', quality: null },
    ]);
    expect(facts).toMatchObject({ qualityReport: false, testsFailed: -1, backendCoverage: -1, frontendCoverage: -1, lintIssues: -1, typeErrors: -1 });
  });

  it('a platform image it also runs (refresquito-postgres) needs no report: only the images of its repository', () => {
    const shelter = component('animalshelter-oneke', {
      'refresquito.io/repository': 'javivillar/animalshelter',
      'refresquito.io/framework-line': '3.1',
    });
    const images = [
      { ref: 'ghcr.io/javivillar/animalshelter-api:abc', quality: report },
      { ref: 'ghcr.io/javivillar/animalshelter-web:abc', quality: report },
      { ref: 'ghcr.io/javivillar/refresquito-postgres:3.2.0', quality: null },
    ];
    expect(applicationFacts(shelter, ['3.1'], images)).toMatchObject({ qualityReport: true, backendCoverage: 96.9, qualityRevision: 'abc' });
    // one of its own images without it: no report
    const missing = [images[0], { ...images[1], quality: null }, images[2]];
    expect(applicationFacts(shelter, ['3.1'], missing)).toMatchObject({ qualityReport: false, backendCoverage: -1 });
    // without a repository, the application names its images; a digest instead of a tag
    const byApp = component('animalshelter-oneke', { 'refresquito.io/application': 'animalshelter' });
    expect(applicationFacts(byApp, ['3.1'], [
      { ref: 'ghcr.io/javivillar/animalshelter-api@sha256:1', quality: report },
      images[2],
    ])).toMatchObject({ qualityReport: true });
  });

  it('code findings: operations without authentication, static analysis, secrets', () => {
    const findings: QualityReport = {
      ...report,
      backend: { ...report.backend, endpoints: { total: 23, unauthenticated: 1, public: 1, custom: 0, with_roles: 20, flow: 1 }, bandit: { high: 2, medium: 1, low: 2 } },
      frontend: { ...report.frontend, security: { errors: 2 } },
      secrets: { repo: 1, images: 2 },
    };
    expect(applicationFacts(app, ['3.1'], [{ ref: 'api', quality: findings }])).toMatchObject({
      unauthenticatedEndpoints: 1,
      sastIssues: 5,
      secretsFound: 3,
    });
    // a report made before them, or images not scanned for secrets: -1, and their checks fail
    expect(applicationFacts(app, ['3.1'], [{ ref: 'api', quality: report }])).toMatchObject({
      unauthenticatedEndpoints: -1,
      sastIssues: -1,
      secretsFound: -1,
    });
    const noImages: QualityReport = { ...findings, secrets: { repo: 0 } };
    expect(applicationFacts(app, ['3.1'], [{ ref: 'api', quality: noImages }])).toMatchObject({ secretsFound: -1 });
  });

  it('a report without the numbers of a tool says -1 for them', () => {
    const facts = applicationFacts(app, ['3.1'], [
      { ref: 'api', quality: { schema: 'refresquito.quality/v1', backend: { coverage: { lines: 90 } } } },
    ]);
    expect(facts).toMatchObject({ qualityReport: true, testsFailed: -1, backendCoverage: 90, frontendCoverage: 100, lintIssues: -1, typeErrors: -1 });
  });
});

describe('vulnerabilities by layer (framework or own)', () => {
  const petstore = component('petstore-oneke', {
    'refresquito.io/framework-line': '3.3',
    'refresquito.io/application': 'petstore',
  });

  it('platform images, OS packages and framework libraries are the framework layer; the rest is own', () => {
    const facts = applicationFacts(
      petstore,
      ['3.3'],
      [
        {
          ref: 'ghcr.io/o/petstore-api:abc',
          scan: scan([
            { id: 'CVE-1', sev: 'CRITICAL', cls: 'os', pkg: 'openssl', ver: '3.0' },
            { id: 'CVE-2', sev: 'HIGH', cls: 'lang', pkg: 'starlette', ver: '0.47.1' },
            { id: 'CVE-3', sev: 'HIGH', cls: 'lang', pkg: 'requests', ver: '2.0' },
            { id: 'CVE-4', sev: 'CRITICAL', cls: 'lang', pkg: 'kernel', ver: '1', not_applicable: 'kernel' },
          ]),
        },
        { ref: 'ghcr.io/o/refresquito-postgres:3.3.0', scan: scan([{ id: 'CVE-5', sev: 'HIGH', cls: 'lang', pkg: 'x', ver: '1' }]) },
      ],
      new Set(['starlette']),
    );
    expect(facts).toMatchObject({ frameworkLayerCritical: 1, frameworkLayerHigh: 2, ownLayerCritical: 0, ownLayerHigh: 1 });
  });

  it('finds the line entity of an application by name or by line, tag or spec.type', () => {
    const typed: Entity = { ...component('spring-framework-1-0', { 'refresquito.io/framework-line': '1.0' }), spec: { type: 'framework-line' } };
    const entities = [line('3.2'), line('3.3'), typed, petstore];
    expect(lineEntityOf(petstore, entities)?.metadata.name).toBe('python-framework-3-3');
    const byName = component('a', { 'refresquito.io/framework-line': 'python-framework-3-2' });
    expect(lineEntityOf(byName, entities)?.metadata.name).toBe('python-framework-3-2');
    const spring = component('petshop', { 'refresquito.io/framework-line': '1.0' });
    expect(lineEntityOf(spring, entities)?.metadata.name).toBe('spring-framework-1-0');
    expect(lineEntityOf(component('none'), entities)).toBeUndefined();
  });

  it('-1 when an image is not scanned', () => {
    const facts = applicationFacts(petstore, ['3.3'], [{ ref: 'ghcr.io/o/petstore-api:abc' }]);
    expect(facts).toMatchObject({ frameworkLayerCritical: -1, frameworkLayerHigh: -1, ownLayerCritical: -1, ownLayerHigh: -1 });
    expect(applicationFacts(petstore, ['3.3'], [])).toMatchObject({ frameworkLayerCritical: -1 });
  });
});

describe('weekly history (heatmap)', () => {
  it('weeklyFacts keeps only the weekly keys', () => {
    const full = applicationFacts(app, ['3.1'], [{ ref: 'api', sbom: sbom([['refresquito-fastapi', '3.1.0']]), scan: scan([]) }]);
    expect(Object.keys(weeklyFacts(full)).sort()).toEqual(
      [
        'critical',
        'high',
        'frameworkLayerCritical',
        'frameworkLayerHigh',
        'ownLayerCritical',
        'ownLayerHigh',
        'testsFailed',
        'backendCoverage',
        'frontendCoverage',
        'frameworkLine',
        'latestFrameworkLine',
      ].sort(),
    );
    expect(weeklyFacts(full)).toMatchObject({ critical: 0, frameworkLine: '3.1' });
  });

  it('the weekly retriever has its own id and a schema of exactly those keys', () => {
    expect(weeklyFactRetriever.id).toBe('refresquitoWeeklyFactRetriever');
    expect(Object.keys(weeklyFactRetriever.schema)).toHaveLength(11);
    expect(weeklyFactRetriever.entityFilter).toEqual([{ kind: 'component' }]);
  });
});

describe('a managed namespace', () => {
  const entity = { apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'inventory-oneke', annotations: { 'refresquito.io/delivery': 'managed-namespace' } }, spec: {} } as Entity;

  it('is an application of the scorecard', () => {
    expect(isApplication(entity)).toBe(true);
  });

  it('has the facts of its images and none of a framework or of a quality report', () => {
    const facts = managedFacts(entity, [{ ref: 'harbor.x/app-inventory/web@sha256:1', sbom: null }]);
    expect(facts).toMatchObject({ imageCount: 1, sbomOnEveryImage: false, imagesScanned: false });
    // one that could not be read: nobody knows
    expect(managedFacts(entity, [{ ref: 'harbor.x/app-inventory/web@sha256:1' }])).not.toHaveProperty('sbomOnEveryImage');
    // a check whose facts are missing is not run: these would fail for ever
    for (const k of ['onLatestFrameworkLine', 'frameworkLineMaintained', 'imagesMatchFrameworkLine', 'qualityReport', 'testsFailed', 'secretsFound', 'securityExceptions']) expect(facts).not.toHaveProperty(k);
  });
});

describe('the facts of the managed namespaces of the catalog', () => {
  const real = global.fetch;
  afterEach(() => {
    global.fetch = real;
  });
  const run = async (images: object, status = 200) => {
    const warn = jest.fn();
    global.fetch = (async (input: any) => {
      const url = String(input?.url ?? input);
      const answer = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code, headers: { 'content-type': 'application/json' } });
      if (url.includes('/entities')) {
        return answer([{ apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'inventory-oneke', namespace: 'default', annotations: { 'refresquito.io/delivery': 'managed-namespace' } }, spec: {} }]);
      }
      if (url.includes('managed-namespaces/images')) return answer(images, status);
      if (url.includes('/image?')) return answer({ summary: { total: 1, components: [], frameworks: [], ecosystems: {}, licenses: {} } });
      return answer({ configured: false, scan: null });
    }) as typeof fetch;
    const facts = await supplyChainFactRetriever.handler({
      discovery: { getBaseUrl: async (id: string) => `http://b/${id}` },
      auth: { getOwnServiceCredentials: async () => ({}), getPluginRequestToken: async () => ({ token: 't' }) },
      logger: { warn, debug: jest.fn(), info: jest.fn(), error: jest.fn() },
    } as never);
    return { facts, warn };
  };

  it('come from what its namespace runs', async () => {
    const { facts } = await run({ available: true, images: ['harbor.x/app-inventory/web@sha256:1'] });
    expect(facts).toHaveLength(1);
    expect(facts[0].facts).toMatchObject({ imageCount: 1, sbomOnEveryImage: true });
  });

  it.each([
    ['nothing is deployed', { available: true, images: [] }, 200, 0],
    ['the cluster cannot be read', { available: false, images: [], reason: 'workloads (403)' }, 200, 1],
    ['the plugin fails', {}, 502, 1],
  ])('are none when %s, instead of a failure', async (_what, images, status, warnings) => {
    const { facts, warn } = await run(images, status);
    expect(facts).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(warnings);
  });
});
