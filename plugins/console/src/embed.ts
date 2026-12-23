import type { Lang } from './i18n';

/**
 * A console shown in the frame of another one (/console/clusters/<id>). The outer console asks for it with embed=1 and
 * passes its language and its mode, applied to that frame only: they are never saved over the person's own.
 */
export type Embed = { embedded: boolean; lang?: Lang; mode?: 'light' | 'dark' };

export function embedParams(search: string): Embed {
  const q = new URLSearchParams(search);
  const embedded = q.get('embed') === '1';
  const lang = q.get('rq-lang');
  const mode = q.get('rq-theme');
  return {
    embedded,
    lang: embedded && (lang === 'en' || lang === 'es') ? lang : undefined,
    mode: embedded && (mode === 'light' || mode === 'dark') ? mode : undefined,
  };
}

/** /console/cluster exists in every version of the console, so a cluster not upgraded yet opens too. */
export const clusterFrameUrl = (base: string, lang: Lang, mode: 'light' | 'dark') => `${base}/console/cluster?embed=1&rq-lang=${lang}&rq-theme=${mode}`;

const KEY = 'rq-console-embedded';

const inFrame = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/**
 * The embedding of this console: from the address, then remembered for the session of the frame (its links lose the
 * query). Only inside a frame: the tab around it can share this storage, and there the console is always whole.
 */
export function readEmbed(search: string, framed = inFrame()): Embed {
  const asked = embedParams(search);
  try {
    if (!framed) sessionStorage.removeItem(KEY);
    else if (asked.embedded) sessionStorage.setItem(KEY, JSON.stringify(asked));
    else {
      const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Embed | null;
      if (kept && typeof kept === 'object') return kept;
      // a session of the version before this one kept a plain 1
      if (kept) return { embedded: true };
    }
  } catch {
    /* no storage: only what the address says */
  }
  return asked;
}
