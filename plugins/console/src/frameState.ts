import { type StorageApi, storageApiRef, useApiHolder } from '@backstage/core-plugin-api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_FAVOURITES } from './services';

/**
 * What the frame remembers of each person: favourite services, the last ones visited and whether the help is open. In the
 * settings of the user (Backstage's storage, the database in this portal), so they follow the person to any browser.
 * Without a storage, or when it fails, it holds for the visit.
 */
const BUCKET = 'console-frame';
const MAX_RECENTS = 12;

const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/** The storage forgets a read after 2 seconds; before that, asking again gives the same answer. */
const READ_AGAIN_MS = 2500;

/**
 * One kept value. The database answers after the first draw: until then a change is shown and waits, and is applied over
 * what was stored when it arrives. A read that fails looks like "nothing stored", so that answer is asked for twice
 * before anything is written over it. Writes go one after another, and their own echoes are not taken for news.
 */
function useKept<T>(storage: StorageApi | undefined, key: string, is: (v: unknown) => v is T): [T | undefined, (change: (v: T | undefined) => T) => void] {
  const [value, setValue] = useState<T | undefined>(() => {
    const v = storage?.snapshot(key).value;
    return is(v) ? v : undefined;
  });
  const current = useRef(value);
  const read = useRef(!storage || storage.snapshot(key).presence !== 'unknown');
  const waiting = useRef<Array<(v: T | undefined) => T>>([]);
  const writes = useRef({ pending: 0, last: Promise.resolve() });
  const show = useCallback((v: T) => {
    current.current = v;
    setValue(v);
  }, []);
  const write = useCallback(
    (v: T) => {
      if (!storage) return;
      const w = writes.current;
      w.pending += 1;
      w.last = w.last
        .then(() => storage.set(key, v as any))
        .catch(() => undefined)
        .then(() => {
          w.pending -= 1;
        });
    },
    [storage, key],
  );
  useEffect(() => {
    if (!storage) return undefined;
    let doubted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sub: { unsubscribe: () => void } | undefined;
    const listen = () => {
      sub?.unsubscribe();
      sub = storage.observe$(key).subscribe({
        next: s => {
          if (writes.current.pending > 0 || s.presence === 'unknown') return;
          if (!read.current && s.presence === 'absent' && !doubted) {
            doubted = true;
            timer = setTimeout(listen, READ_AGAIN_MS);
            return;
          }
          const first = !read.current;
          read.current = true;
          const stored = is(s.value) ? s.value : undefined;
          if (!first) {
            if (stored !== undefined) show(stored);
            return;
          }
          const next = waiting.current.splice(0).reduce<T | undefined>((v, change) => change(v), stored);
          if (next === undefined) return;
          show(next);
          if (next !== stored) write(next);
        },
        error: () => undefined,
      });
    };
    listen();
    return () => {
      clearTimeout(timer);
      sub?.unsubscribe();
    };
  }, [storage, key, is, show, write]);
  const update = useCallback(
    (change: (v: T | undefined) => T) => {
      const next = change(current.current);
      if (!read.current) waiting.current.push(change);
      else if (next !== current.current) write(next);
      show(next);
    },
    [show, write],
  );
  return [value, update];
}

export type FrameState = {
  favourites: string[];
  toggle: (id: string) => void;
  recents: string[];
  visit: (id: string) => void;
  help: boolean;
  setHelp: (on: boolean) => void;
};

/** known: the ids of the services this person can use; others are kept, not shown. */
export function useFrameState(known: string[]): FrameState {
  const api = useApiHolder().get(storageApiRef);
  const storage = useMemo(() => api?.forBucket(BUCKET), [api]);
  const [favourites, changeFavourites] = useKept(storage, 'favourites', isList);
  const [recents, changeRecents] = useKept(storage, 'recents', isList);
  const [help, changeHelp] = useKept(storage, 'help', isBool);
  const toggle = useCallback(
    (id: string) =>
      changeFavourites(kept => {
        const now = kept ?? DEFAULT_FAVOURITES;
        return now.includes(id) ? now.filter(x => x !== id) : [...now, id];
      }),
    [changeFavourites],
  );
  const visit = useCallback((id: string) => changeRecents(kept => (kept?.[0] === id ? kept : [id, ...(kept ?? []).filter(x => x !== id)].slice(0, MAX_RECENTS))), [changeRecents]);
  const setHelp = useCallback((on: boolean) => changeHelp(() => on), [changeHelp]);
  return {
    favourites: (favourites ?? DEFAULT_FAVOURITES).filter(x => known.includes(x)),
    toggle,
    recents: (recents ?? []).filter(x => known.includes(x)),
    visit,
    help: help ?? false,
    setHelp,
  };
}
