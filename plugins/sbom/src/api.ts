import { useCallback, useEffect, useState } from 'react';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';

export interface Component {
  name: string;
  group?: string;
  version?: string;
  ecosystem: string;
  purl?: string;
  licenses: string[];
}

/** The license policy on the dependencies of the application (sbom-backend licenses.ts) */
export interface LicenseFinding {
  name: string;
  version?: string;
  ecosystem: string;
  licenses: string[];
  denied?: string[];
}

export interface LicenseReport {
  checked: number;
  denied: LicenseFinding[];
  unknown: LicenseFinding[];
  policy: { denied: string[]; ecosystems: string[]; ignore: string[] };
}

export interface SbomSummary {
  /** without it, CycloneDX */
  format?: 'SPDX';
  specVersion?: string;
  generatedAt?: string;
  generator?: string;
  subject?: string;
  total: number;
  ecosystems: Record<string, number>;
  licenses: Record<string, number>;
  licensePolicy?: LicenseReport;
  frameworks: Component[];
  components: Component[];
}

export interface ImageSbom {
  /** the image, or for a release owner/repo@tag */
  image: string;
  kind: 'image' | 'release';
  /** a release: its page on GitHub and the name of its SBOM file */
  url?: string;
  asset?: string;
  digest?: string;
  sbomDigest?: string;
  created?: string;
  revision?: string;
  /** null: the image has no SBOM attached (built before the CI made them) */
  summary: SbomSummary | null;
}

async function errorText(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return body.error ?? `${res.status} ${res.statusText}`;
}

export function useSbom(kind: 'image' | 'release', ref: string) {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; error?: string; data?: ImageSbom }>({ loading: true });
  useEffect(() => {
    let alive = true;
    setState({ loading: true });
    (async () => {
      const base = await discovery.getBaseUrl('sbom');
      const res = await fetch(`${base}/${kind}?ref=${encodeURIComponent(ref)}`);
      if (!res.ok) throw new Error(await errorText(res));
      const body = await res.json();
      return { ...body, kind, image: body.image ?? body.release } as ImageSbom;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState({ loading: false, error: (e as Error).message }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, kind, ref]);
  return state;
}

export interface Vulnerability {
  id: string;
  sev: string;
  pkg?: string;
  ver?: string;
  fix?: string;
  title?: string;
  /** context added by Wazuh (wazuh-oneke 0.20.0): EPSS, CISA KEV (absent = unknown), days in its image repository */
  epss?: number;
  epss_pct?: number;
  kev?: boolean;
  kev_added?: string;
  kev_due?: string;
  kev_ransomware?: boolean;
  first_seen?: string;
  age_days?: number;
  /** a kernel package of the image: does not apply to a container (wazuh-oneke 0.22.0) */
  not_applicable?: string;
  /** wazuh-oneke 0.20.0, USE-CASES.md I7: os (distribution package) | lang; CVSS attack vector; loaded or not */
  cls?: 'os' | 'lang';
  av?: 'N' | 'A' | 'L' | 'P' | '';
  in_use?: 'yes' | 'no' | 'unknown';
}

export interface ScanContext {
  /** null: the KEV feed was not available */
  kev: number | null;
  kev_ids?: string[];
  kev_ransomware?: number | null;
  epss_max?: number | null;
  epss_max_id?: string | null;
  critical_fix_max_days?: number;
  high_fix_max_days?: number;
  kev_max_days?: number | null;
  /** in use (unknown counts as in use) and exposure */
  in_use_known?: boolean;
  critical_in_use?: number;
  critical_not_in_use?: number;
  critical_fix_inuse_max_days?: number;
  high_fix_inuse_max_days?: number;
  kev_in_use?: number | null;
  exposure?: Exposure['level'] | null;
  critical_network_exposed?: number;
}

/** what can reach the pods of the image (Ingress / IngressRoute / NodePort / LoadBalancer, hostNetwork, a Service) */
export interface Exposure {
  level: 'external' | 'host' | 'internal' | 'none';
  via?: string[];
  segment?: string | null;
}

export interface Feed {
  status: 'fresh' | 'cached' | 'missing' | 'disabled';
  version?: string;
  model?: string;
  date?: string;
  age_days?: number;
  error?: string;
}

/** The last scan of an image by Wazuh's daily image scan (Trivy), through the security exporter of wazuh-oneke. */
/** A runtime or server of an image and its end of life (wazuh-oneke 0.23.0, endoflife.date). */
export interface ImageComponent {
  product: string;
  label?: string;
  version: string;
  release?: string | null;
  eol_date?: string | null;
  latest?: string | null;
  status: 'eol' | 'soon' | 'supported' | 'unknown';
  source: 'env' | 'label' | 'image' | 'go';
}

export interface ImageScan {
  digest: string;
  namespace?: string;
  run?: string;
  db?: string;
  status: 'scanned' | 'scan_error';
  message?: string | null;
  counts: Record<string, number>;
  os?: string | null;
  /** CRITICAL and HIGH, plus any severity that is in CISA KEV */
  vulns: Vulnerability[];
  context?: ScanContext | null;
  /** the OS of the image is out of support (wazuh-oneke 0.21.0) */
  os_eol?: boolean | null;
  /** its runtimes and servers (wazuh-oneke 0.23.0); null/undefined: not said */
  components?: ImageComponent[] | null;
  feeds?: { kev?: Feed; epss?: Feed; inuse?: Feed; tracking_since?: string } | null;
  exposure?: Exposure | null;
}

export interface ImageVulnerabilities {
  image: string;
  /** false: this Backstage has no sbom.vulnerabilitiesUrl */
  configured: boolean;
  digest?: string;
  /** null: the last scan did not see this image (deployed after it, or not running) */
  scan: ImageScan | null;
}

export function useVulnerabilities(ref: string) {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; error?: string; data?: ImageVulnerabilities }>({ loading: true });
  useEffect(() => {
    let alive = true;
    setState({ loading: true });
    (async () => {
      const base = await discovery.getBaseUrl('sbom');
      const res = await fetch(`${base}/vulnerabilities?ref=${encodeURIComponent(ref)}`);
      if (!res.ok) throw new Error(await errorText(res));
      return (await res.json()) as ImageVulnerabilities;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState({ loading: false, error: (e as Error).message }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, ref]);
  return state;
}

/** Downloads the CycloneDX document of the image (the request carries the Backstage token, so not a plain link). */
export function useDownload() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  return useCallback(
    async (kind: 'image' | 'release', image: string, format?: 'SPDX') => {
      const base = await discovery.getBaseUrl('sbom');
      const res = await fetch(`${base}/${kind}/raw?ref=${encodeURIComponent(image)}`);
      if (!res.ok) throw new Error(await errorText(res));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${image.split('/').pop()!.replace(/[:@]/g, '-')}.${format ? 'spdx' : 'cdx'}.json`;
      a.click();
      URL.revokeObjectURL(url);
    },
    [discovery, fetch],
  );
}

/** The images a managed namespace runs now; undefined ref: nothing is asked. */
export function useRunningImages(ref: string | undefined) {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; error?: string; images: string[] }>({ loading: Boolean(ref), images: [] });
  useEffect(() => {
    let alive = true;
    if (!ref) return undefined;
    setState({ loading: true, images: [] });
    (async () => {
      const res = await fetch(`${await discovery.getBaseUrl('managed-namespaces')}/images?entity=${encodeURIComponent(ref)}`);
      if (!res.ok) throw new Error(await errorText(res));
      const body = (await res.json()) as { available: boolean; images: string[]; reason?: string };
      if (!body.available) throw new Error(body.reason ?? 'not available');
      return body.images;
    })().then(
      images => alive && setState({ loading: false, images }),
      e => alive && setState({ loading: false, error: (e as Error).message, images: [] }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, ref]);
  return state;
}

/** The quality report of an application (quality.json its CI attaches to its images; the same on each of them). */
export interface TestCase {
  name: string;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  time: number;
  message?: string;
}

export interface FileCoverage {
  file: string;
  lines: number;
  branches?: number;
  statements?: number;
  missing?: string;
}

/** Who can call an operation (detail.endpoints, .github/endpoints.py of the application). */
export interface Endpoint {
  method: string;
  path: string;
  /** none: no authentication and not declared public, the finding */
  auth: 'roles' | 'user' | 'flow' | 'custom' | 'public' | 'none';
  owner: 'app' | 'framework';
  operation?: string;
  roles?: string[];
  /** why it is public (openapi_extra x-refresquito-public) */
  reason?: string;
}

/** A finding of a tool on the code (detail.findings): Bandit, eslint (security), gitleaks, Trivy. Never the secret. */
export interface CodeFinding {
  tool: 'bandit' | 'eslint' | 'gitleaks' | 'trivy' | string;
  rule?: string;
  severity?: string;
  confidence?: string;
  file?: string;
  line?: number;
  message?: string;
  /** secrets: repository, or image <name>; and the commit for the history */
  where?: string;
  commit?: string;
}

export interface EndpointCounts {
  total: number;
  unauthenticated: number;
  public: number;
  custom: number;
  with_roles: number;
  flow?: number;
}

export interface QualityPart {
  tests?: { total: number; failures: number; errors: number; skipped: number };
  coverage?: { lines?: number; branches?: number; statements?: number; functions?: number };
  ruff?: { issues: number };
  mypy?: { errors: number };
  eslint?: { errors: number; warnings: number };
  endpoints?: EndpointCounts;
  bandit?: { high: number; medium: number; low: number };
  security?: { errors: number };
  detail?: { tests?: TestCase[]; coverage?: FileCoverage[]; endpoints?: Endpoint[]; findings?: CodeFinding[] };
}

/** platform/security-exceptions.yaml of the application, as its CI validated it (part exceptions) */
export interface SecurityException {
  check: 'vulnerability' | 'endpoint' | 'sast' | 'secret' | 'license' | 'os-eol';
  id: string;
  file?: string;
  image?: string;
  reason?: string;
  approvedBy?: string;
  expires?: string;
}

export interface ExceptionsPart {
  active: SecurityException[];
  expired: SecurityException[];
  invalid: Array<Partial<SecurityException> & { entry?: number; why: string }>;
  file?: boolean;
}

export interface SecretsPart {
  repo?: number;
  images?: number;
  detail?: { findings?: CodeFinding[] };
}

export interface QualityReport {
  schema: string;
  revision?: string;
  generated?: string;
  backend?: QualityPart;
  frontend?: QualityPart;
  secrets?: SecretsPart;
  exceptions?: ExceptionsPart;
}

export interface ImageQuality {
  image: string;
  attached: { digest: string; created?: string; revision?: string } | null;
  /** null: the image has no quality report attached (built before its CI made them) */
  report: QualityReport | null;
}

export function useQuality(ref: string | undefined) {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [state, setState] = useState<{ loading: boolean; error?: string; data?: ImageQuality }>({ loading: !!ref });
  useEffect(() => {
    if (!ref) return undefined;
    let alive = true;
    setState({ loading: true });
    (async () => {
      const base = await discovery.getBaseUrl('sbom');
      const res = await fetch(`${base}/quality?ref=${encodeURIComponent(ref)}`);
      if (!res.ok) throw new Error(await errorText(res));
      return (await res.json()) as ImageQuality;
    })().then(
      data => alive && setState({ loading: false, data }),
      e => alive && setState({ loading: false, error: (e as Error).message }),
    );
    return () => {
      alive = false;
    };
  }, [discovery, fetch, ref]);
  return state;
}
