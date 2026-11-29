import { type AppSecret, figures, filterSecrets, groupUses, person } from './appSecrets';

const secret = (name: string, over: Partial<AppSecret> = {}): AppSecret => ({ name, type: 'Opaque', origin: 'generated', keys: [{ name: 'PASSWORD', uses: [] }], usedBy: [{ workload: 'petstore-api', kind: 'Deployment' }], days: 10, state: 'ok', shows: 'owners', ...over });
const SECRETS = [
  secret('petstore', { keys: [{ name: 'DB_PASSWORD', uses: [] }, { name: 'DB_USERNAME', uses: [] }] }),
  secret('petstore-pull', { origin: 'store', usedBy: [{ workload: 'petstore-web', kind: 'Deployment' }], days: 0 }),
  secret('petstore-alerts', { origin: 'hand', state: 'old', days: 412 }),
  secret('petstore-superset', { origin: 'store', state: 'unused', usedBy: [] }),
];

describe('the secrets shown', () => {
  it('are filtered by what needs attention and by where they come from', () => {
    expect(filterSecrets(SECRETS, 'all', '').length).toBe(4);
    expect(filterSecrets(SECRETS, 'bad', '').map(s => s.name)).toEqual(['petstore-alerts', 'petstore-superset']);
    expect(filterSecrets(SECRETS, 'store', '').map(s => s.name)).toEqual(['petstore-pull', 'petstore-superset']);
    expect(filterSecrets(SECRETS, 'hand', '').map(s => s.name)).toEqual(['petstore-alerts']);
  });
  it('are searched by secret, value or workload', () => {
    expect(filterSecrets(SECRETS, 'all', 'db_pass').map(s => s.name)).toEqual(['petstore']);
    expect(filterSecrets(SECRETS, 'all', ' WEB ').map(s => s.name)).toEqual(['petstore-pull']);
    expect(filterSecrets(SECRETS, 'store', 'alerts')).toEqual([]);
  });
});

describe('the figures', () => {
  it('count secrets, values, the ones in use and the ones that need attention', () => {
    const views = [{ result: 'shown' }, { result: 'refused' }, { result: 'shown' }].map(v => ({ at: '', user: '', namespace: '', secret: '', key: '', reason: '', ...v })) as never;
    const f = figures({ secrets: SECRETS, views });
    expect(f).toMatchObject({ secrets: 4, values: 5, used: 3, bad: 2, generated: 1, shown: 2 });
    expect(f.oldest?.name).toBe('petstore-alerts');
    expect(figures({ secrets: [], views: [] }).oldest).toBeUndefined();
  });
});

describe('the uses of a value', () => {
  it('say once what several workloads do alike', () => {
    expect(
      groupUses([
        { workload: 'api', kind: 'Deployment', how: 'env', as: 'DB_PASSWORD' },
        { workload: 'worker', kind: 'Deployment', how: 'env', as: 'DB_PASSWORD' },
        { workload: 'api', kind: 'Deployment', how: 'file' },
      ]),
    ).toEqual([
      { how: 'env', as: 'DB_PASSWORD', workloads: ['api', 'worker'] },
      { how: 'file', as: undefined, workloads: ['api'] },
    ]);
  });
  it('names a person without the ref', () => {
    expect(person('user:default/javi')).toBe('javi');
  });
});
