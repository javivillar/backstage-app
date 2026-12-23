import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useRef } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Layer, LAYER_HOME, LAYERS } from '../../layers';
import type { Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';
import { ConsoleTag } from './consoles';

/** One line that opens a service. */
export const ServiceRow = ({ s, onClick }: { s: Service; onClick?: () => void }) => {
  const rq = useRq();
  return (
    <Box component={RouterLink} to={s.entries[0].to} onClick={onClick} sx={{ display: 'flex', gap: 1.25, alignItems: 'center', minHeight: 36, px: 1.25, borderRadius: '6px', color: `${rq.ink} !important`, textDecoration: 'none', '&:hover': { bgcolor: rq.active } }}>
      <s.icon aria-hidden sx={{ fontSize: 18, color: 'var(--rq-accent)' }} />
      {s.label}
    </Box>
  );
};

/** Every service of the current console, by category, with its star; on the left what one visited last. */
export const ServicesPanel = ({ layer, services, recents, favourites, onStar, onClose, embedded }: {
  layer: Layer; services: Service[]; recents: Service[]; favourites: string[]; onStar: (id: string) => void; onClose: () => void; embedded: boolean;
}) => {
  const { t } = useI18n();
  const rq = useRq();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const own = services.filter(s => s.console === layer);
  const categories = [...new Set(own.map(s => s.category))];
  const title = (text: ReactNode) => <Typography component="h2" sx={{ fontSize: 14, fontWeight: 600, px: 1.25, pb: 0.75 }}>{text}</Typography>;
  const last = recents.filter(s => s.console === layer).slice(0, 5);
  return (
    <Box
      ref={box}
      role="dialog"
      aria-label={t('frame.servicesOf', { console: t(`frame.name.${layer}`) })}
      tabIndex={-1}
      id="rq-services"
      sx={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 2, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '224px minmax(0, 1fr)' }, maxHeight: 'calc(100vh - 72px)', overflow: 'auto', bgcolor: rq.sheet, color: rq.ink, borderBottom: `1px solid ${rq.border}`, boxShadow: rq.shadow, outline: 'none' }}
    >
      <Box sx={{ bgcolor: rq.raised, p: 2, display: 'grid', gap: 2, alignContent: 'start', order: { xs: 2, md: 0 } }}>
        <Box component="section">
          {title(t('frame.recent'))}
          {last.map(s => <ServiceRow key={s.id} s={s} onClick={onClose} />)}
          {!last.length && <Typography color="text.secondary" sx={{ px: 1.25 }}>{t('frame.noRecent')}</Typography>}
        </Box>
        <Box component="section">
          {title(t('frame.otherConsoles'))}
          {LAYERS.filter(l => l !== layer && (!embedded || l !== 'infra')).map(l => (
            <Box key={l} component={RouterLink} to={LAYER_HOME[l]} onClick={onClose} sx={{ display: 'flex', alignItems: 'center', minHeight: 36, px: 1.25, borderRadius: '6px', textDecoration: 'none', '&:hover': { bgcolor: rq.active } }}>
              <ConsoleTag layer={l} />
            </Box>
          ))}
        </Box>
      </Box>
      <Box sx={{ p: 2, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(270px, 100%), 1fr))', gap: '12px 20px', alignContent: 'start' }}>
        {categories.map(c => (
          <Box component="section" key={c}>
            {title(c)}
            {own.filter(s => s.category === c).map(s => {
              const on = favourites.includes(s.id);
              return (
                <Box key={s.id}>
                <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
                  <Box component={RouterLink} to={s.entries[0].to} onClick={onClose} sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 1.25, p: 1.125, borderRadius: '8px', textDecoration: 'none', color: `${rq.ink} !important`, '&:hover': { bgcolor: rq.raised } }}>
                    <Box component="span" aria-hidden sx={{ width: 34, height: 34, flex: 'none', borderRadius: '7px', display: 'grid', placeItems: 'center', bgcolor: 'var(--rq-soft)', color: 'var(--rq-accent)' }}>
                      <s.icon sx={{ fontSize: 20 }} />
                    </Box>
                    <Box component="span" sx={{ display: 'grid', minWidth: 0 }}>
                      <Box component="span" sx={{ fontWeight: 600 }}>{s.label}</Box>
                      <Box component="span" sx={{ color: rq.muted }}>{s.what}</Box>
                    </Box>
                  </Box>
                  <IconButton size="small" onClick={() => onStar(s.id)} aria-pressed={on} aria-label={t('frame.star', { service: s.label })} sx={{ mt: 1, color: on ? 'var(--rq-accent)' : rq.control }}>
                    {on ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
                  </IconButton>
                </Box>
                {s.entries.length > 1 && (
                  <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, pl: '53px', pb: 1, display: 'flex', flexWrap: 'wrap', columnGap: 2 }}>
                    {s.entries.filter((e, i) => i > 0 || e.label !== s.label).map(e => (
                      <li key={e.to}>
                        <Box component={RouterLink} to={e.to} onClick={onClose} sx={{ display: 'block', py: 0.5, color: 'var(--rq-accent) !important', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{e.label}</Box>
                      </li>
                    ))}
                  </Box>
                )}
                </Box>
              );
            })}
          </Box>
        ))}
      </Box>
    </Box>
  );
};
