import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { timeOf, visible } from '../../mailboxEvidence';
import { MONO, useRq } from '../../theme/consoleTheme';
import { choose } from '../ui';
import { useFormat } from './parts';

/** Text of a file or of a person: with its own direction, with what it hides, and broken anywhere, so it does not move what is beside it. */
export const Said = ({ children }: { children: string }) => <Box component="bdi" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{visible(children)}</Box>;

/** Commands for a person. */
export const Shell = ({ children }: { children: string }) => {
  const rq = useRq();
  return <Box component="pre" sx={{ m: 0, p: 1.25, border: `1px solid ${rq.border}`, borderRadius: '6px', bgcolor: rq.raised, color: rq.ink, fontFamily: MONO, fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{children}</Box>;
};

/** One of a list; '' is all of them. */
export const Select = ({ label, all, options, value, onPick }: { label: string; all: string; options: Array<[string, string]>; value: string; onPick: (v: string) => void }) => (
  <TextField select size="small" label={label} value={value} onChange={e => onPick(e.target.value)} SelectProps={{ native: true }} InputLabelProps={{ shrink: true, htmlFor: `mbx-${label}` }} inputProps={{ id: `mbx-${label}` }} sx={{ minWidth: 190 }}>
    <option value="">{all}</option>
    {options.map(([v, text]) => (
      <option key={v} value={v}>
        {text}
      </option>
    ))}
  </TextField>
);

/** The times and the sizes of these pages. */
export function useEvidence(now: Date) {
  const { t, lang } = useI18n();
  const f = useFormat();
  return {
    ago: (iso?: string | null): ReactNode => f.known(timeOf(iso), at => f.ago(at, now)),
    date: (iso?: string | null) => f.known(timeOf(iso), f.date),
    /** A day without its hour, that is the same everywhere. */
    day: (iso: string) => f.known(timeOf(iso), at => new Date(at).toLocaleDateString(lang, { dateStyle: 'long', timeZone: 'UTC' })),
    bytes: (n: number) => {
      if (n < 1000) return n === 1 ? t('mbx.r.byte') : t('mbx.r.bytes', { n });
      const [size, unit] = choose([[n < 1e6, [n / 1e3, 'kB']], [n < 1e9, [n / 1e6, 'MB']]], [n / 1e9, 'GB']) as [number, string];
      return `${size.toLocaleString(lang, { maximumFractionDigits: 1 })} ${unit}`;
    },
  };
}
