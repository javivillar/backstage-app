import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useRef } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import type { Layer } from '../../layers';
import type { Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';
import { CONSOLE_NAME } from './consoles';

/**
 * Help on the service in sight (or the home of a console): what it is, how to do the usual, what the words mean.
 * over: drawn over the page, so it takes the focus. Escape closes it from inside.
 */
export const HelpPanel = ({ layer, service, assistants, onClose, over }: { layer: Layer; service?: Service; assistants?: Service; onClose: () => void; over: boolean }) => {
  const { t, has } = useI18n();
  const rq = useRq();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (over) box.current?.focus();
  }, [over]);
  const id = service ? service.id : `home-${layer}`;
  const lines = (part: 'how' | 'word') => [1, 2, 3, 4].map(n => `help.${id}.${part}${n}`).filter(has);
  const title = service ? service.label : t('help.console', { console: t(CONSOLE_NAME[layer]) });
  const part = (head: string, body: ReactNode) => (
    <Box component="section" sx={{ borderTop: `1px solid ${rq.border}`, py: 1.75, display: 'grid', gap: 1 }}>
      <Typography component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>{head}</Typography>
      {body}
    </Box>
  );
  const link = (to: string, text: string) => <Box component={RouterLink} to={to} sx={{ color: `${rq.data} !important`, fontWeight: 500 }}>{text}</Box>;
  return (
    <Box
      ref={box}
      component="aside"
      tabIndex={-1}
      onKeyDown={(e: React.KeyboardEvent) => e.key === 'Escape' && onClose()}
      id="rq-help"
      aria-label={t('help.title')}
      sx={{
        outline: 'none', bgcolor: rq.sheet, color: rq.ink, borderLeft: { xs: `1px solid ${rq.border}`, lg: 0 }, p: 2, overflow: 'auto', boxSizing: 'border-box',
        position: { xs: 'fixed', lg: 'sticky' }, top: { xs: 0, lg: 'var(--rq-top)' }, right: 0, bottom: { xs: 0, lg: 'auto' }, zIndex: { xs: 1250, lg: 'auto' }, width: { xs: 'min(340px, 92vw)', lg: 310 },
        alignSelf: { xs: 'stretch', lg: 'start' }, maxHeight: { lg: 'calc(100vh - var(--rq-top))' }, minHeight: { lg: 'calc(100vh - var(--rq-frame))' }, boxShadow: { xs: rq.shadow, lg: 'none' },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Typography component="h2" sx={{ fontSize: 16, fontWeight: 600 }}>{title}</Typography>
        <IconButton size="small" aria-label={t('help.close')} onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
      </Box>
      <Typography sx={{ py: 1.5 }}>{has(`help.${id}.what`) ? t(`help.${id}.what`) : service?.what}</Typography>
      {lines('how').length > 0 && part(t('help.how'), <Box component="ul" sx={{ m: 0, pl: 2.25, display: 'grid', gap: 1 }}>{lines('how').map(k => <li key={k}>{t(k)}</li>)}</Box>)}
      {lines('word').length > 0 && part(t('help.words'), lines('word').map(k => {
        const [word, ...rest] = t(k).split(': ');
        return <Typography key={k}><Box component="b" sx={{ fontWeight: 600 }}>{word}</Box>: {rest.join(': ')}</Typography>;
      }))}
      {part(t('help.more'), <>{link('/console/docs', t('help.docs'))}{assistants && link(assistants.entries[0].to, t('help.ask'))}</>)}
    </Box>
  );
};
