import type { Form } from '../../paas';
import { count, fullest, namespaceOf } from '../../paas';
import { type Draft, draftOf, emptyDraft, formOfDraft, problemsOf, stepOf, STEPS, toggleStage } from './paasFormModel';

const hosts = ['gitlab.x'];
const good: Draft = { ...emptyDraft('logistics-team'), name: 'inventory', title: 'Inventory', description: 'Stock', system: 'logistics', repository: 'https://gitlab.x/apps/inventory', plan: 'standard' };

describe('the form of a managed namespace', () => {
  it('has no problem when it is good, in any step', () => {
    for (const s of STEPS) expect(problemsOf(s, good, hosts)).toEqual({});
  });
  it('starts asking for what nobody can guess: no plan is chosen for the team', () => {
    expect(Object.keys(problemsOf('app', emptyDraft(), hosts))).toEqual(['name', 'title', 'description', 'owner', 'system']);
    expect(problemsOf('data', emptyDraft(), hosts)).toEqual({ plan: 'choose' });
  });
  it.each([
    ['where', { repository: 'https://me@gitlab.x/a' }, { repository: 'repository' }],
    ['where', { repository: 'https://github.com/a/b' }, { repository: 'host' }],
    ['where', { path: '../x' }, { path: 'path' }],
    ['where', { stages: [] }, { stages: 'stages' }],
    ['network', { port: '0' }, { 'web.port': 'port' }],
    ['network', { port: '80a' }, { 'web.port': 'port' }],
    ['network', { service: '' }, { 'web.service': 'service' }],
    ['network', { web: false, service: '', port: '' }, {}],
    ['data', { plan: 'none' }, { reason: 'reason' }],
  ] as const)('in %s with %j says %j', (step, over, want) => {
    expect(problemsOf(step, { ...good, ...over } as Draft, hosts)).toEqual(want);
  });
  it('sends the address and the reason only when they apply, and reads them back', () => {
    const f: Form = formOfDraft({ ...good, port: '8080' });
    expect(f).toMatchObject({ web: { service: 'web', port: 8080 } });
    expect(f).not.toHaveProperty('reason');
    expect(formOfDraft({ ...good, web: false })).not.toHaveProperty('web');
    expect(formOfDraft(draftOf(f))).toEqual(f);
  });
  it('goes to the step of what the backend refuses', () => {
    expect(stepOf({ 'web.port': 'x' })).toBe(2);
    expect(stepOf({ repository: 'x', name: 'y' })).toBe(0);
    expect(stepOf({})).toBe(-1);
  });
  it('keeps the stages in order', () => {
    expect(toggleStage(['pro'], 'dev')).toEqual(['dev', 'pro']);
    expect(toggleStage(['dev', 'pro'], 'dev')).toEqual(['pro']);
  });
});

describe('the figures', () => {
  it('do not count as good what is not known', () => {
    expect(count([true, false, undefined])).toEqual({ yes: 1, known: 2, unknown: 1 });
    expect(fullest({ stage: 'dev', entity: '', namespace: '' })).toBeUndefined();
  });
  it('take the fullest of cpu, memory and disk', () => {
    expect(fullest({ stage: 'dev', entity: '', namespace: '', quota: { cpu: { used: 1, hard: 4 }, disk: { used: 19, hard: 20 } } })).toBe(95);
  });
  it('name the namespace as the platform does', () => {
    expect([namespaceOf('a-b', 'x', 'pro'), namespaceOf('a-b', 'x', 'dev')]).toEqual(['a-b-x-oneke', 'a-b-x-dev-oneke']);
  });
});
