import Cancel from '@mui/icons-material/Cancel';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RadioButtonUnchecked from '@mui/icons-material/RadioButtonUnchecked';
import Warning from '@mui/icons-material/Warning';
import Box from '@mui/material/Box';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Check, type FormProblem, type Line, sizeText } from '../../mailboxForms';
import { useRq } from '../../theme/consoleTheme';
import { Id } from '../ui';

const HIDDEN = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;

/** The theme of the app paints a main button with a gradient also when it is disabled, and its text cannot be read. */
export const OFF = { '&.Mui-disabled': { backgroundImage: 'none' } };
/**
 * The focus goes to what opens, and back to where it was when it closes: to the same button, to the one with its id if the
 * page drew it again, or to the title of the page.
 */
export function useFocusHere(take = true) {
  const ref = useRef<HTMLDivElement>(null);
  // read while drawing: the button may leave the page when this enters
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (!take) return undefined;
    ref.current?.focus();
    return () => {
      // somebody took the focus already
      if (document.activeElement && document.activeElement !== document.body) return;
      const back = from?.isConnected && from !== document.body ? from : (from?.id && document.getElementById(from.id)) || document.querySelector('h1');
      if (!back) return;
      if (back.tagName === 'H1') back.setAttribute('tabindex', '-1');
      back.focus();
    };
  }, [from, take]);
  return ref;
}

/** The form or the review at the left, and what comes out of it at the right; one under the other on a narrow screen. */
export const TwoColumns = ({ children }: { children: ReactNode }) => (
  <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, alignItems: 'start', '& section': { mb: 0 } }}>{children}</Box>
);

/** Something to know. stops: a screen reader says it at once. */
export const Say = ({ tone, title, children, stops }: { tone: 'neg' | 'warn' | 'info' | 'pos'; title?: ReactNode; children?: ReactNode; stops?: boolean }) => {
  const rq = useRq();
  return (
    <Box role={stops ? 'alert' : undefined} sx={{ bgcolor: rq[tone].bg, color: rq[tone].fg, borderRadius: '8px', px: 2, py: 1.25, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5, justifyItems: 'start', overflowWrap: 'anywhere' }}>
      {title && <Box component="b" sx={{ fontWeight: 600 }}>{title}</Box>}
      {children}
    </Box>
  );
};

/** The sizes of a problem are in MB. */
const SIZES: Record<string, string[]> = { 'limits.over': ['total', 'limit'], 'quota.tooSmall': ['least'], 'outbox.tooSmall': ['least'], 'form.needs': ['least'] };
export function useProblemText() {
  const { t } = useI18n();
  return (p: FormProblem) => t(`mbf.p.${p.key}`, { ...p.vars, ...Object.fromEntries((SIZES[p.key] ?? []).map(v => [v, sizeText(Number(p.vars?.[v]))])) });
}

/** The problems that are not of a field, with the place in the file when they have one. */
export const Problems = ({ list }: { list: FormProblem[] }) => {
  const text = useProblemText();
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {list.map((p, i) => (
        <li key={i}>
          {p.vars?.part !== undefined && p.key !== 'file.wrongPart' && `${p.vars.part}: `}
          {text(p)}
          {p.vars?.where !== undefined && p.vars.where !== '' && <> <Id>({p.vars.where})</Id></>}
        </li>
      ))}
    </Box>
  );
};

const LINE_TONE = { '+': 'pos', '-': 'neg', '~': 'info', '!': 'warn' } as const;
/** What changes, one line each, with its sign. */
export const Lines = ({ lines }: { lines: Line[] }) => {
  const { t } = useI18n();
  const rq = useRq();
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', borderRadius: '8px', overflow: 'hidden' }}>
      {lines.map((l, i) => (
        <Box component="li" key={i} sx={{ position: 'relative', display: 'flex', gap: 1, px: 1.25, py: 0.75, bgcolor: rq[LINE_TONE[l.sign]].bg, color: rq[LINE_TONE[l.sign]].fg }}>
          <Box component="span" aria-hidden sx={{ width: 10, flex: 'none', fontWeight: 600 }}>{l.sign}</Box>
          <Box component="span" sx={HIDDEN}>{t(`mbf.l.is.${l.sign}`)}: </Box>
          <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{t(`mbf.l.${l.key}`, l.vars)}</Box>
        </Box>
      ))}
    </Box>
  );
};

const ICON = { ok: CheckCircle, bad: Cancel, warn: Warning, todo: RadioButtonUnchecked };
export const Checks = ({ list }: { list: Check[] }) => {
  const { t } = useI18n();
  const rq = useRq();
  const color = { ok: rq.positive, bad: rq.negative, warn: rq.warning, todo: rq.control };
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {list.map((c, i) => {
        const Icon = ICON[c.state];
        return (
          <Box component="li" key={c.key} sx={{ position: 'relative', display: 'flex', gap: 1.25, py: 1, borderTop: i ? `1px solid ${rq.rule}` : 0 }}>
            <Icon aria-hidden sx={{ fontSize: 18, color: color[c.state], flex: 'none', mt: '1px' }} />
            <Box component="span" sx={HIDDEN}>{t(`mbf.c.is.${c.state}`)}: </Box>
            <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{t(`mbf.c.${c.key}`, c.vars)}</Box>
          </Box>
        );
      })}
    </Box>
  );
};

/** The title of the pull request, as the backend writes it (always in English), what its marks mean, and the file that it changes. */
export const PullTitle = ({ title, marks, path }: { title: string; marks: string[]; path: string }) => {
  const { t } = useI18n();
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5 }}>
      <Box component="b" lang="en" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</Box>
      <Id>{path}</Id>
      {marks.length > 0 && <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{marks.map(m => <li key={m}>{t(`mbf.m.${m}`)}</li>)}</Box>}
    </Box>
  );
};
export const filePath = (zone: string, program: string, part: string) => `configuration/mailboxes/${zone}-${program}/${part}.json`;
