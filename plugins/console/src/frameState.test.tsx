import { storageApiRef } from '@backstage/core-plugin-api';
import { MockStorageApi, TestApiProvider } from '@backstage/test-utils';
import { act, render, screen } from '@testing-library/react';
import { useFrameState } from './frameState';
import { DEFAULT_FAVOURITES } from './services';

let state: ReturnType<typeof useFrameState>;
const Probe = ({ known }: { known: string[] }) => {
  state = useFrameState(known);
  return <p>{state.favourites.join(' ')}</p>;
};
const KNOWN = [...DEFAULT_FAVOURITES, 'images', ...Array.from({ length: 20 }, (_, i) => `s${i}`)];
const show = (api: any, known = KNOWN) =>
  render(
    <TestApiProvider apis={[[storageApiRef, api]]}>
      <Probe known={known} />
    </TestApiProvider>,
  );

describe('what the frame remembers of a person', () => {
  it('starts with the default favourites and keeps the first change', async () => {
    const api = MockStorageApi.create();
    show(api);
    expect(state.favourites).toEqual(DEFAULT_FAVOURITES);
    await act(async () => state.toggle('images'));
    expect(state.favourites).toEqual([...DEFAULT_FAVOURITES, 'images']);
    await act(async () => state.toggle('vms'));
    expect(state.favourites).not.toContain('vms');
    expect(screen.getByText(/images/)).toBeInTheDocument();
  });

  it('ignores a service that is not there, and does not forget it', async () => {
    const api = MockStorageApi.create();
    await api.forBucket('console-frame').set('favourites', ['gone', 'images']);
    show(api);
    expect(state.favourites).toEqual(['images']);
    await act(async () => state.toggle('s1'));
    expect(api.forBucket('console-frame').snapshot('favourites').value).toEqual(['gone', 'images', 's1']);
  });

  it('keeps the last 12 services, the newest first, each once', async () => {
    show(MockStorageApi.create());
    const visit = (id: string) => act(async () => state.visit(id));
    for (let i = 0; i < 14; i++) await visit(`s${i}`);
    await act(async () => state.visit('s5'));
    expect(state.recents).toHaveLength(12);
    expect(state.recents.slice(0, 3)).toEqual(['s5', 's13', 's12']);
    expect(state.recents.filter(x => x === 's5')).toHaveLength(1);
  });

  it('waits for the settings to be read before writing: the first visit does not wipe the list', async () => {
    let next: (s: unknown) => void = () => undefined;
    const set = jest.fn(async () => undefined);
    const bucket = (key?: string) => ({
      snapshot: () => ({ key, presence: 'unknown', value: undefined }),
      observe$: (k: string) => ({ subscribe: (o: { next: (s: unknown) => void }) => { if (k === 'recents') next = o.next; return { unsubscribe() {} }; } }),
      set,
    });
    show({ forBucket: () => bucket() });
    await act(async () => state.visit('images'));
    expect(state.recents).toEqual(['images']);
    expect(set).not.toHaveBeenCalled();
    await act(async () => next({ key: 'recents', presence: 'present', value: ['vms', 'images', 'zones'] }));
    expect(state.recents).toEqual(['images', 'vms', 'zones']);
    expect(set).toHaveBeenCalledWith('recents', ['images', 'vms', 'zones']);
  });

  it('works with the defaults when the storage fails or holds something else', async () => {
    const bucket = { snapshot: () => ({ key: 'x', presence: 'present', value: 'not a list' }), observe$: () => ({ subscribe: () => ({ unsubscribe() {} }) }), set: async () => { throw new Error('down'); } };
    show({ forBucket: () => bucket });
    expect(state.favourites).toEqual(DEFAULT_FAVOURITES);
    expect(state.recents).toEqual([]);
    await act(async () => state.toggle('images'));
    expect(state.favourites).toContain('images');
  });
});
