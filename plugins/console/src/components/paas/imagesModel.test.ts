import type { ImageVersion } from '../../paas';
import { stage } from './fixture';
import { changeOf, isVersion, linesOf, partsOf, shown } from './imagesModel';

const WEB = 'harbor.x:8443/app-inventory/web';
const v = (n: string, tags = [n]): ImageVersion => ({ digest: `sha256:${n}`, tags, state: 'ready', sbom: true });
const all = [v('3'), v('2'), v('1')];
const at = (dev: string | undefined, pro?: string) => [
  stage('inventory', 'dev', { images: dev === undefined ? undefined : [`${WEB}@sha256:${dev}`] }),
  stage('inventory', 'pro', { images: pro ? [`${WEB}@sha256:${pro}`] : [] }),
];

it('reads an image with a port, a tag and a digest', () => {
  expect(partsOf(`${WEB}:1.0@sha256:1`)).toEqual({ repository: WEB, tag: '1.0', digest: 'sha256:1' });
  expect(partsOf(WEB)).toEqual({ repository: WEB, tag: undefined, digest: undefined });
});
it('the digest decides over the tag', () => {
  expect(isVersion(`${WEB}:2@sha256:1`, WEB, v('2'))).toBe(false);
  expect(isVersion(`${WEB}:2`, WEB, v('2'))).toBe(true);
  expect(isVersion(`${WEB}2@sha256:2`, WEB, v('2'))).toBe(false);
});
it('leaves out what has no tag, except when it runs', () => {
  const versions = [v('3', []), v('2', []), v('1')];
  expect(shown({ name: 'web', versions, more: false }, WEB, at('2')).map(x => x.digest)).toEqual(['sha256:2', 'sha256:1']);
});
it.each([
  ['same', at('2', '2'), '2'], ['forward', at('3', '1'), '3'], ['back', at('3', '3'), '1'], ['untried', at('1', '1'), '3'], ['first', at('3'), '3'],
])('%s', (kind, stages, to) => {
  expect(changeOf(stages, 'pro', WEB, all, v(to)).kind).toBe(kind);
});
it('does not guess when a stage could not be read, or runs one that is gone from Harbor', () => {
  expect(changeOf(at(undefined, '1'), 'dev', WEB, all, v('3')).kind).toBe('unknown');
  expect(changeOf(at(undefined, '1'), 'pro', WEB, all, v('3')).kind).toBe('forward');
  expect(changeOf(at('9'), 'dev', WEB, all, v('3')).kind).toBe('unknown');
});
it('writes the lines of each format', () => {
  expect(linesOf('kustomize', 'deploy/', 'dev', WEB, 'sha256:1')).toEqual({ file: 'deploy/dev/kustomization.yaml', text: `images:\n  - name: web\n    newName: ${WEB}\n    digest: sha256:1` });
  expect(linesOf('helm', 'deploy', 'pro', WEB, 'sha256:1')).toEqual({ file: 'deploy/pro/values.yaml', text: `web:\n  image: ${WEB}@sha256:1` });
  expect(linesOf('yaml', 'deploy', 'pro', WEB, 'sha256:1').text).toContain(`image: ${WEB}@sha256:1`);
});
