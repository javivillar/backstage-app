import type { Stage } from './managedNamespacesModel';
import { checkRepository } from './managedNamespacesRepository';

const file = (name: string) => ({ name, type: 'file' });
const DEPLOY = { 'deploy/dev': [file('kustomization.yaml')], 'deploy/pro': [file('kustomization.yaml')] };
const github = (folders: Record<string, unknown>, status = 200) => {
  const asked: Array<{ url: string; auth?: string }> = [];
  const fetchImpl = (async (url: any, init: any) => {
    asked.push({ url: String(url), auth: init.headers.Authorization });
    const path = String(url).split('/contents/')[1];
    if (path === undefined) return new Response('{}', { status });
    return path in folders ? new Response(JSON.stringify(folders[path])) : new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { asked, fetchImpl };
};
const ask = (more: object = {}) => ({ repository: 'https://github.com/o/r.git', path: 'deploy', format: 'kustomize', stages: ['dev', 'pro'] as Stage[], ...more });

describe('the repository of a team', () => {
  it('has the folder of each stage', async () => {
    const { asked, fetchImpl } = github(DEPLOY);
    expect(await checkRepository(ask(), 't', fetchImpl)).toEqual({ checked: true, stages: { dev: 'ok', pro: 'ok' }, others: [] });
    expect(asked[0]).toEqual({ url: 'https://api.github.com/repos/o/r', auth: 'Bearer t' });
  });

  it('lacks a stage, and says which other one it has', async () => {
    expect(await checkRepository(ask({ stages: ['dev', 'pre'] }), 't', github(DEPLOY).fetchImpl)).toEqual({ checked: true, stages: { dev: 'ok', pre: 'missing' }, others: ['pro'] });
  });

  it('lacks the folder', async () => {
    expect(await checkRepository(ask({ path: 'other' }), 't', github(DEPLOY).fetchImpl)).toEqual({ checked: true, stages: { dev: 'missing', pro: 'missing' }, others: [] });
  });

  it.each([
    ['helm', [file('values.yaml')], 'empty'], ['helm', [file('Chart.yaml')], 'ok'],
    ['kustomize', [file('web.yaml')], 'empty'], ['yaml', [file('README.md')], 'empty'],
    ['yaml', [file('web.yml')], 'ok'], ['yaml', [{ name: 'web', type: 'dir' }], 'ok'], ['yaml', file('dev'), 'missing'],
  ])('%s with %j is %s', async (format, items, state) => {
    expect(await checkRepository(ask({ format, stages: ['dev'] }), 't', github({ 'deploy/dev': items }).fetchImpl)).toEqual({ checked: true, stages: { dev: state }, others: [] });
  });

  it('does not call missing what could not be looked at', async () => {
    expect(await checkRepository(ask({ repository: 'https://gitlab.x/o/r' }), 't', github({}).fetchImpl)).toEqual({ checked: false, why: 'host' });
    expect(await checkRepository(ask({ repository: 'https://github.com/o' }), 't', github({}).fetchImpl)).toEqual({ checked: false, why: 'unreadable' });
    expect(await checkRepository(ask(), 't', github({}, 404).fetchImpl)).toEqual({ checked: false, why: 'unreadable' });
    expect(await checkRepository(ask(), 't', github({}, 500).fetchImpl)).toEqual({ checked: false, why: 'failed' });
    expect(await checkRepository(ask(), undefined, (async () => { throw new Error('no network'); }) as typeof fetch)).toEqual({ checked: false, why: 'failed' });
  });
});
