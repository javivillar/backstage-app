import type { ImageRepository, ImageVersion, Stage, StageState } from '../../paas';

/** What the page of the images of a managed namespace decides, without React. */
export type Running = { stage: Stage; image: string };

/** harbor.x/app-a/web:1.0@sha256:… → its repository, and the tag and the digest it names */
export function partsOf(image: string): { repository: string; tag?: string; digest?: string } {
  const [named, digest] = image.split('@');
  const colon = named.lastIndexOf(':');
  return colon > named.lastIndexOf('/') ? { repository: named.slice(0, colon), tag: named.slice(colon + 1), digest } : { repository: named, digest };
}
export const nameOf = (v: ImageVersion) => v.tags.join(', ') || `${v.digest.slice(0, 19)}…`;

/** Whether an image that a stage names is this version. By the digest; the tag only when it names no digest. */
export function isVersion(image: string, repository: string, v: ImageVersion): boolean {
  const p = partsOf(image);
  if (p.repository !== repository) return false;
  return p.digest ? p.digest === v.digest : v.tags.includes(p.tag ?? 'latest');
}
export const stagesOf = (stages: StageState[], repository: string, v: ImageVersion): Stage[] => stages.filter(s => s.images?.some(i => isVersion(i, repository, v))).map(s => s.stage);

/** The versions to show: with a tag, or that a stage runs. The rest are leftovers of a tag that moved. */
export const shown = (r: ImageRepository, repository: string, stages: StageState[]) => r.versions.filter(v => v.tags.length || stagesOf(stages, repository, v).length);

export const canUse = (v: ImageVersion) => v.state === 'ready' || v.state === 'excepted';

export type Change = { kind: 'same' | 'first' | 'forward' | 'back' | 'untried' | 'unknown'; from?: string };
/** What it means to put this version in the stage. The versions come with the newest first. */
export function changeOf(stages: StageState[], stage: Stage, repository: string, versions: ImageVersion[], v: ImageVersion): Change {
  const at = stages.find(s => s.stage === stage);
  if (!at?.images) return { kind: 'unknown' };
  if (at.images.some(i => isVersion(i, repository, v))) return { kind: 'same' };
  const running = at.images.filter(i => partsOf(i).repository === repository);
  const old = versions.find(x => running.some(i => isVersion(i, repository, x)));
  const place = (x: ImageVersion) => versions.findIndex(y => y.digest === x.digest);
  if (old && place(v) > place(old)) return { kind: 'back', from: nameOf(old) };
  const before = stages.filter(s => s.stage !== stage);
  if (stage === 'pro' && before.length && before.every(s => s.images) && !before.some(s => stagesOf([s], repository, v).length)) return { kind: 'untried' };
  if (!running.length) return { kind: 'first' };
  return old ? { kind: 'forward', from: nameOf(old) } : { kind: 'unknown' };
}

/** The file of the stage and the lines for it, by the format of the repository of the team. */
export function linesOf(format: string, path: string, stage: Stage, repository: string, digest: string): { file: string; text: string } {
  const folder = `${path.replace(/\/+$/, '')}/${stage}`;
  const name = repository.split('/').pop()!;
  if (format === 'kustomize') return { file: `${folder}/kustomization.yaml`, text: `images:\n  - name: ${name}\n    newName: ${repository}\n    digest: ${digest}` };
  if (format === 'helm') return { file: `${folder}/values.yaml`, text: `${/^[a-z][a-z0-9]*$/.test(name) ? name : `"${name}"`}:\n  image: ${repository}@${digest}` };
  return { file: `${folder}/`, text: `containers:\n  - name: ${name.replace(/[._]/g, '-')}\n    image: ${repository}@${digest}` };
}
