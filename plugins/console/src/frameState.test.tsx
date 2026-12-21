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

  /** Like the storage of Backstage: the read and the answers of the writes arrive later, and a failed read says "absent". */
  const slow = (reads: Array<{ presence: string; value?: unknown }>, ms = 300) => {
    const subs = new Set<(s: any) => void>();
    const written: unknown[] = [];
    const bucket = {
      snapshot: () => ({ presence: 'unknown', value: undefined }),
      observe$: (k: string) => ({
        subscribe: (o: { next: (s: any) => void }) => {
          if (k !== 'favourites') return { unsubscribe() {} };
          subs.add(o.next);
          const answer = reads.length > 1 ? reads.shift()! : reads[0];
          setTimeout(() => subs.has(o.next) && o.next(answer), 10);
          return { unsubscribe: () => subs.delete(o.next) };
        },
      }),
      set: (_k: string, value: unknown) =>
        new Promise<void>(done => {
          setTimeout(() => {
            written.push(value);
            subs.forEach(n => n({ presence: 'present', value }));
            done();
          }, ms);
        }),
    };
    return { api: { forBucket: () => bucket }, written };
  };
  const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

  describe('with a slow storage', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('keeps every star of someone who clicks fast', async () => {
      const { api, written } = slow([{ presence: 'present', value: ['vms'] }]);
      show(api);
      await wait(20);
      const star = (id: string) => act(() => state.toggle(id));
      for (const [id, ms] of [['s1', 200], ['s2', 250], ['s3', 5000]] as const) {
        star(id);
        await wait(ms);
      }
      expect(state.favourites).toEqual(['vms', 's1', 's2', 's3']);
      expect(written[written.length - 1]).toEqual(['vms', 's1', 's2', 's3']);
    });

    it('does not write over what is stored when the first read fails', async () => {
      const { api, written } = slow([{ presence: 'absent' }, { presence: 'present', value: ['vms', 'zones'] }]);
      show(api);
      await wait(20);
      act(() => state.toggle('images'));
      await wait(6000);
      expect(written).toEqual([['vms', 'zones', 'images']]);
      expect(state.favourites).toEqual(['vms', 'zones', 'images']);
    });

    it('keeps the first change of someone who has nothing stored', async () => {
      const { api, written } = slow([{ presence: 'absent' }]);
      show(api);
      await wait(20);
      act(() => state.toggle('images'));
      await wait(6000);
      expect(written).toEqual([[...DEFAULT_FAVOURITES, 'images']]);
    });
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
