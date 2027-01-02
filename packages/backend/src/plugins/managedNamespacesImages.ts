/**
 * The images of the project of Harbor of a managed namespace (app-<name>), for the team to choose which one a stage runs.
 * Read with the API of Harbor and the robot of the cluster (the credential the SBOM tab uses, sbom.harborDockerConfig).
 * The robot has to be able to list the project, not only to pull it: `install-harbor.sh app <name> --cluster <zone>-<program>`
 * gives it both.
 *
 * The state follows the gate that signs (opennebula harbor/app_gate.py): SBOM, then scan, then nothing critical, then
 * the signature. Harbor says that an image has a signature, not whose it is.
 */
import { credentialsFromDockerConfig } from '@internal/backstage-plugin-sbom-backend';

export type ImageState = 'ready' | 'checking' | 'unsigned' | 'critical' | 'excepted' | 'failed';
export type ImageVersion = { digest: string; tags: string[]; pushed?: string; size?: number; state: ImageState; sbom: boolean; critical?: number; high?: number; medium?: number };
export type ImageRepository = { name: string; versions: ImageVersion[]; more: boolean };
export type ProjectImages = { available: boolean; reason?: string; url?: string; repositories: ImageRepository[] };

const PAGE = 100;
const FAILED = ['Error', 'Stopped'];
type Overview = { scan_status?: string; summary?: { summary?: Record<string, number> } };
export type HarborImage = {
  type?: string; digest: string; size?: number; push_time?: string; project_id?: number; tags?: Array<{ name: string }> | null;
  scan_overview?: Record<string, Overview> | null; sbom_overview?: { scan_status?: string } | null; accessories?: Array<{ type?: string }> | null;
};

export function versionOf(a: HarborImage): ImageVersion {
  const scan = Object.values(a.scan_overview ?? {})[0];
  const scanned = scan?.scan_status === 'Success';
  const sbom = a.sbom_overview?.scan_status === 'Success';
  const found = scan?.summary?.summary ?? {};
  const critical = found.Critical ?? 0;
  const signed = (a.accessories ?? []).some(x => x.type?.startsWith('signature.'));
  let state: ImageState = 'ready';
  if (FAILED.includes(scan?.scan_status ?? '') || FAILED.includes(a.sbom_overview?.scan_status ?? '')) state = 'failed';
  else if (!scanned || !sbom) state = 'checking';
  else if (critical) state = signed ? 'excepted' : 'critical';
  else if (!signed) state = 'unsigned';
  return {
    digest: a.digest, tags: (a.tags ?? []).map(t => t.name), pushed: a.push_time, size: a.size, state, sbom,
    ...(scanned ? { critical, high: found.High ?? 0, medium: found.Medium ?? 0 } : {}),
  };
}

export class ProjectReader {
  private readonly kept = new Map<string, { at: number; images: ProjectImages }>();

  constructor(private readonly host: string, private readonly dockerConfig: string | undefined, private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  private headers() {
    let creds: ReturnType<typeof credentialsFromDockerConfig>;
    try {
      creds = credentialsFromDockerConfig(this.dockerConfig, this.host);
    } catch {
      creds = undefined; // not a Docker config: Harbor answers that it needs one
    }
    return { Accept: 'application/json', ...(creds ? { Authorization: `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}` } : {}) };
  }

  /** A page of the API; the reason, in words for the page, when Harbor does not give it. */
  private async get<T>(path: string, project: string): Promise<T> {
    const res = await this.fetchImpl(`https://${this.host}/api/v2.0/projects/${project}${path}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) }).catch(e => {
      throw new Error(`Harbor does not answer (${(e as Error).message})`);
    });
    if ([401, 403].includes(res.status)) throw new Error(`This portal may not list the project ${project} of Harbor (${res.status}). The platform team gives it with install-harbor.sh app ${project.slice(4)} --cluster <zone>-<program>`);
    if (res.status === 404) throw new Error(`There is no project ${project} in Harbor yet: the platform team makes it`);
    if (!res.ok) throw new Error(`Harbor answered ${res.status}`);
    return (await res.json()) as T;
  }

  /** What the project of the application has, the newest first. Kept for 15 seconds; an error is not kept. */
  async images(app: string): Promise<ProjectImages> {
    if (!this.host) return { available: false, reason: 'This portal does not say which Harbor the teams use (paas.harborHost).', repositories: [] };
    const hit = this.kept.get(app);
    if (hit && Date.now() - hit.at < 15_000) return hit.images;
    const project = `app-${app}`;
    try {
      const names = ((await this.get<Array<{ name: string }> | null>(`/repositories?page_size=${PAGE}`, project)) ?? []).map(r => r.name.slice(project.length + 1)).sort();
      const read = async (name: string) => {
        // a name with a slash has to be encoded twice (the API of Harbor)
        const all = (await this.get<HarborImage[] | null>(`/repositories/${encodeURIComponent(encodeURIComponent(name))}/artifacts?with_tag=true&with_scan_overview=true&with_sbom_overview=true&with_accessory=true&sort=-push_time&page_size=${PAGE}`, project)) ?? [];
        return { id: all[0]?.project_id, repository: { name, more: all.length === PAGE, versions: all.filter(a => (a.type ?? 'IMAGE') === 'IMAGE').map(versionOf) } };
      };
      const found: Array<Awaited<ReturnType<typeof read>>> = [];
      // a few at a time: Harbor runs on one host
      for (let i = 0; i < names.length; i += 5) found.push(...(await Promise.all(names.slice(i, i + 5).map(read))));
      const id = found.find(f => f.id)?.id;
      const images = { available: true, url: `https://${this.host}/harbor/projects${id ? `/${id}/repositories` : ''}`, repositories: found.map(f => f.repository) };
      this.kept.set(app, { at: Date.now(), images });
      return images;
    } catch (e) {
      return { available: false, reason: (e as Error).message, repositories: [] };
    }
  }
}
