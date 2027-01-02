import type { Records, SeenActivity, ServerArchive } from './mailboxEvidence';
import answers from './mailboxEvidence.json';

/**
 * Answers of the backend (mailboxActivity.ts and mailboxArchive.ts, run on alerts, on a status of the backup server and on a
 * Secret made for this), for the tests and the captures. Their times are moved, so that they were given at `now`.
 */
function moved<T>(x: unknown, now: number): T {
  const by = now - Date.parse(answers.now);
  return JSON.parse(JSON.stringify(x), (_, v) => {
    if (typeof v !== 'string') return v;
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v)) return new Date(Date.parse(v) + by).toISOString();
    return /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(Date.parse(v) + by).toISOString().slice(0, 10) : v;
  });
}

export function activity(now: number, name: keyof typeof answers.activity = 'good'): SeenActivity {
  const a = moved<SeenActivity>(answers.activity[name], now);
  // the backend gave 200 lines, the same but for their time
  return name === 'many' ? { ...a, events: Array.from({ length: 200 }, () => a.events![0]) } : a;
}
export const serverArchive = (now: number, name: keyof typeof answers.server = 'good') => moved<ServerArchive>(answers.server[name], now);
/** What who only reads gets. */
export const readerArchive = (now: number, name: keyof typeof answers.reader) => moved<ServerArchive>(answers.reader[name], now);
export const records = (now: number, name: keyof typeof answers.records = 'good') => moved<Extract<Records, { known: true }>>(answers.records[name], now);
