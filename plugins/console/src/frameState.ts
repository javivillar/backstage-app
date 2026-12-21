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

/**
 * One kept value. The database answers after the first draw: until then a change is shown and waits, and is applied
 * over what was stored when it arrives (writing before that would replace it).
 */
function useKept<T>(storage: StorageApi | undefined, key: string, is: (v: unknown) => v is T): [T | undefined, (change: (v: T | undefined) => T) => void] {
  const [value, setValue] = useState<T | undefined>(() => {
    const v = storage?.snapshot(key).value;
    return is(v) ? v : undefined;
  });
  const current = useRef(value);
  const read = useRef(!storage || storage.snapshot(key).presence !== 'unknown');
  const waiting = useRef<Array<(v: T | undefined) => T>>([]);
  const put = useCallback(
    (v: T) => {
      current.current = v;
      setValue(v);
      if (read.current) storage?.set(key, v as any).catch(() => undefined);
    },
    [storage, key],
  );
  useEffect(() => {
    if (!storage) return undefined;
    const sub = storage.observe$(key).subscribe({
      next: s => {
        const first = !read.current;
        read.current = true;
        if (is(s.value)) {
          current.current = s.value;
          setValue(s.value);
        } else if (first) current.current = undefined;
        const changes = first ? waiting.current.splice(0) : [];
        if (changes.length) put(changes.reduce<T | undefined>((v, change) => change(v), current.current) as T);
      },
      error: () => undefined,
    });
    return () => sub.unsubscribe();
  }, [storage, key, is, put]);
  const update = useCallback(
    (change: (v: T | undefined) => T) => {
      if (!read.current) waiting.current.push(change);
      put(change(current.current));
    },
    [put],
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
  const visit = useCallback((id: string) => changeRecents(kept => [id, ...(kept ?? []).filter(x => x !== id)].slice(0, MAX_RECENTS)), [changeRecents]);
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
