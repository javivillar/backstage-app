import CheckCircle from '@mui/icons-material/CheckCircle';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { QUOTA_HIGH, fullest, type StageState } from '../../paas';
import { useRq } from '../../theme/consoleTheme';
import { Pill, type Tone } from '../ui';

export type Choice = { id: string; title: ReactNode; text?: ReactNode; disabled?: boolean };
/** Choices as cards: one (radio) or several (checkbox), with the keyboard of the native control. */
export const Choices = ({ label, name, items, value, onPick, many, error, help }: {
  label: string; name: string; items: Choice[]; value: string[]; onPick: (id: string) => void; many?: boolean; error?: string; help?: ReactNode;
}) => {
  const rq = useRq();
  const note = error ?? help;
  return (
    <Box component="fieldset" aria-describedby={note ? `${name}-note` : undefined} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
      <Box component="legend" sx={{ p: 0, mb: 0.75, fontWeight: 500 }}>
        {label}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 1 }}>
        {items.map(c => {
          const on = value.includes(c.id);
          return (
            <Box
              component="label"
              key={c.id}
              sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', p: 1.25, borderRadius: '8px', border: `1px solid ${on ? rq.data : rq.border}`, boxShadow: on ? `inset 0 0 0 1px ${rq.data}` : 'none', bgcolor: on ? rq.raised : rq.sheet, cursor: c.disabled ? 'default' : 'pointer', '&:focus-within': { outline: `2px solid ${rq.data}`, outlineOffset: 2 } }}
            >
              <input type={many ? 'checkbox' : 'radio'} name={name} checked={on} disabled={c.disabled} onChange={() => onPick(c.id)} style={{ accentColor: rq.data, margin: '3px 0 0', flex: 'none' }} />
              <Box component="span" sx={{ display: 'grid', minWidth: 0 }}>
                <Box component="span" sx={{ fontWeight: 500 }}>{c.title}</Box>
                {c.text && (
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {c.text}
                  </Typography>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
      {note && (
        <Typography id={`${name}-note`} component="div" variant="caption" color={error ? 'error' : 'text.secondary'} sx={{ mt: 0.75 }}>
          {note}
        </Typography>
      )}
    </Box>
  );
};

/** What every managed namespace has, as a list with a check. */
export const Checks = ({ items }: { items: Array<[title: string, text: string]> }) => {
  const rq = useRq();
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, columnGap: 3 }}>
      {items.map(([title, text]) => (
        <Box component="li" key={title} sx={{ display: 'flex', gap: 1.25, py: 1.25, borderBottom: `1px solid ${rq.rule}` }}>
          <CheckCircle fontSize="small" aria-hidden sx={{ color: rq.positive }} />
          <Box sx={{ display: 'grid', minWidth: 0 }}>
            <span>{title}</span>
            <Typography variant="caption" color="text.secondary">
              {text}
            </Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
};

/** The path of a change, or of an application: boxes with an arrow between them, that wrap on a narrow screen. */
export const Path = ({ items, label }: { items: Array<{ over: string; title: string; text: string }>; label: string }) => {
  const rq = useRq();
  return (
    <Box component="ol" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
      {items.map((n, i) => (
        <Box component="li" key={n.over} sx={{ display: 'flex', gap: 1, alignItems: 'center', flex: '1 1 140px', minWidth: 0 }}>
          {i > 0 && (
            <Box component="span" aria-hidden sx={{ color: rq.muted }}>
              →
            </Box>
          )}
          <Box sx={{ flex: 1, minWidth: 0, border: `1px solid ${rq.control}`, borderRadius: '8px', px: 1.5, py: 1, display: 'grid' }}>
            <Typography variant="caption" color="text.secondary">{n.over}</Typography>
            <Box component="b" sx={{ fontWeight: 600 }}>{n.title}</Box>
            <Typography variant="caption" color="text.secondary">{n.text}</Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
};

/** The workloads of a stage in one pill; a dash when the application has not that stage. */
export const StagePill = ({ s }: { s?: StageState }) => {
  const { t } = useI18n();
  if (!s) return <>—</>;
  let tone: Tone = 'neu';
  let text = t('paas.notRead');
  if (s.exists === false) text = t('paas.st.missing');
  else if (s.workloads && s.workloads.total === 0) text = t('paas.st.none');
  else if (s.workloads) {
    tone = s.workloads.ready === s.workloads.total ? 'pos' : 'neg';
    text = t('paas.of', { n: s.workloads.ready, m: s.workloads.total });
  }
  return (
    <Pill tone={tone} title={t('paas.stage.title')}>
      {text}
    </Pill>
  );
};

/** What to know first of an application: the worst thing, by the order in which it matters. */
export function verdict(stages: StageState[], sboms: Record<string, boolean>, t: (k: string, v?: Record<string, string | number>) => string): { tone: Tone; text: string } {
  if (stages.some(s => s.closed === false)) return { tone: 'neg', text: t('paas.st.open') };
  const without = new Set(stages.flatMap(s => s.images ?? []).filter(i => sboms[i] === false)).size;
  if (without) return { tone: 'neg', text: t('paas.st.sbom', { n: without }) };
  const work = stages.reduce((a, s) => ({ ready: a.ready + (s.workloads?.ready ?? 0), total: a.total + (s.workloads?.total ?? 0) }), { ready: 0, total: 0 });
  if (work.ready < work.total) return { tone: 'neg', text: t('paas.st.bad', { n: work.ready, m: work.total }) };
  const quota = Math.max(0, ...stages.map(s => fullest(s) ?? 0));
  if (quota > QUOTA_HIGH) return { tone: 'warn', text: t('paas.st.quota', { n: Math.round(quota) }) };
  if (stages.some(s => s.exists === false)) return { tone: 'info', text: t('paas.st.missing') };
  const unread = (s: StageState) => s.exists === undefined || s.closed === undefined || !s.workloads || !s.images || !s.quota || s.images.some(i => sboms[i] === undefined);
  if (stages.some(unread)) return { tone: 'neu', text: t('paas.notRead') };
  if (!work.total) return { tone: 'neu', text: t('paas.st.none') };
  return { tone: 'pos', text: t('paas.st.ok') };
}
