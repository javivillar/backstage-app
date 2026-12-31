/**
 * Platform as a Service: whether the repository of a team has what Argo CD will look for, `<path>/<stage>` with something
 * of its format in it. The form warns with this and never stops: a team may ask before its repository is ready, and
 * there are repositories this portal cannot read.
 *
 * Only GitHub, in its default branch, with the token of the portal, which may read more than who asks: so the answer says
 * nothing but whether the folders of the stages are there. No file name and no content.
 */
import { type Stage, STAGES } from './managedNamespacesModel';

/** ok; missing: no such folder; empty: the folder has nothing of that format */
export type FolderState = 'ok' | 'missing' | 'empty';
export type RepositoryCheck =
  | { checked: true; stages: Partial<Record<Stage, FolderState>>; /** stages that were not asked for and are there */ others: Stage[] }
  | { checked: false; /** host: not GitHub; unreadable: private for this portal, or no such repository; failed: GitHub did not answer well */ why: 'host' | 'unreadable' | 'failed' };

type Item = { name: string; type: string };
const MANIFEST = /\.(ya?ml|json)$/i;
/** What Argo CD needs in the folder. A subfolder is enough for yaml: it is read whole. */
const HAS: Record<string, (i: Item) => boolean> = {
  helm: i => i.name === 'Chart.yaml',
  kustomize: i => ['kustomization.yaml', 'kustomization.yml', 'Kustomization'].includes(i.name),
  yaml: i => i.type === 'dir' || MANIFEST.test(i.name),
};

export async function checkRepository(asked: { repository: string; path: string; format: string; stages: Stage[] }, token: string | undefined, fetchImpl: typeof fetch = fetch): Promise<RepositoryCheck> {
  const url = new URL(asked.repository);
  if (url.host.toLowerCase() !== 'github.com') return { checked: false, why: 'host' };
  const [owner, name, ...rest] = url.pathname.replace(/\/+$/, '').replace(/\.git$/, '').split('/').slice(1);
  if (!owner || !name || rest.length) return { checked: false, why: 'unreadable' };
  const api = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const read = (path: string) =>
    fetchImpl(`${api}${path}`, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(10_000) });
  try {
    // first the repository: a folder that is not there and a repository that cannot be read are both a 404
    const repository = await read('');
    if ([401, 403, 404].includes(repository.status)) return { checked: false, why: 'unreadable' };
    if (!repository.ok) return { checked: false, why: 'failed' };
    const folder = asked.path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    const states = await Promise.all(
      STAGES.map(async (stage): Promise<[Stage, FolderState]> => {
        const res = await read(`/contents/${folder}/${stage}`);
        if (res.status === 404) return [stage, 'missing'];
        if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
        const items = (await res.json()) as Item[] | Item;
        if (!Array.isArray(items)) return [stage, 'missing']; // a file with that name
        return [stage, items.some(HAS[asked.format] ?? (() => true)) ? 'ok' : 'empty'];
      }),
    );
    return {
      checked: true,
      stages: Object.fromEntries(states.filter(([s]) => asked.stages.includes(s))),
      others: states.filter(([s, state]) => !asked.stages.includes(s) && state !== 'missing').map(([s]) => s),
    };
  } catch {
    return { checked: false, why: 'failed' };
  }
}
