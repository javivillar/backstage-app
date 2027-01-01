import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useId } from 'react';
import { useI18n } from '../../i18n';
import type { ChannelRow } from '../../mailbox';
import { useRq } from '../../theme/consoleTheme';
import { EmptyState, Kpis, Section } from '../ui';
import { type Actions, Arrow, NoFile, type ProgrammeProps, useFormat } from './parts';

const Members = ({ title, names, programme, channel, side, actions }: { title: string; names: string[]; programme: string; channel: string; side: 'send' | 'take'; actions?: Actions }) => {
  const { t } = useI18n();
  const rq = useRq();
  const id = useId();
  return (
    <Box sx={{ flex: '1 1 0', minWidth: 0 }}>
      <Typography id={id} component="h3" variant="caption" sx={{ fontWeight: 600, display: 'block', mb: 0.5 }}>
        {title}
      </Typography>
      <Box component="ul" aria-labelledby={id} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5 }}>
        {names.map(user => (
          <Box component="li" key={user} sx={{ border: `1px solid ${rq.border}`, borderRadius: '6px', px: actions ? 0.75 : 1, py: actions ? 0.25 : 0.5, display: 'flex', gap: actions ? 0.5 : 1, justifyContent: 'space-between', alignItems: 'center', overflowWrap: 'anywhere' }}>
            {actions?.({ at: 'member', programme, channel, user, side }) ?? (
              <Box component="span" sx={{ minWidth: 0 }}>
                {user}
              </Box>
            )}
          </Box>
        ))}
        {!names.length && (
          <Box component="li" sx={{ color: 'text.secondary' }}>
            {t('mbx.ch.nobody')}
          </Box>
        )}
      </Box>
    </Box>
  );
};

/** A channel: who sends → the folder → who takes. */
const ChannelCard = ({ c, programme, actions }: { c: ChannelRow; programme: string; actions?: Actions }) => {
  const { t } = useI18n();
  const f = useFormat();
  const rq = useRq();
  const people = { programme, channel: c.name, actions };
  return (
    <Section title={<Box component="span" sx={{ overflowWrap: 'anywhere' }}>{c.name}</Box>} action={actions?.({ at: 'channel', programme, channel: c.name })}>
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, gap: 1, alignItems: { xs: 'stretch', lg: 'center' } }}>
        <Members title={t('mbx.ch.send')} side="send" names={c.send} {...people} />
        <Arrow />
        <Box sx={{ flex: '1 1 0', minWidth: 0, bgcolor: rq.primary, color: rq.onPrimary, borderRadius: '8px', p: 1.25, display: 'grid', gap: 0.25 }}>
          <b>{f.known(c.quota, f.size)}</b>
          <Typography variant="caption">{t('mbx.ch.file', { size: f.size(c.maxFile) })}</Typography>
          <Typography variant="caption">{f.many('mbx.ch.hours', c.keepHours)}</Typography>
        </Box>
        <Arrow />
        <Members title={t('mbx.ch.take')} side="take" names={c.take} {...people} />
      </Box>
      {actions && <Box sx={{ mt: 1.25 }}>{actions({ at: 'members', programme, channel: c.name })}</Box>}
    </Section>
  );
};

export const Channels = ({ state, p, actions }: ProgrammeProps) => {
  const { t } = useI18n();
  const f = useFormat();
  // "none" only when the file of the zone was read and does not have it
  const none = p.limit === undefined && (state.zoneFile === 'ok' || state.zoneFile === 'missing');
  return (
    <>
      <Kpis
        items={[
          { label: t('mbx.k.space', { p: p.name }), value: none ? t('mbx.k.none') : f.known(p.limit, f.size) },
          { label: t('mbx.k.channels'), value: f.known(p.given.channels, f.size) },
          { label: t('mbx.k.outbox'), value: p.git === 'ok' && !p.kept ? t('mbx.k.noArchive') : f.known(p.given.outbox, f.size) },
          { label: t('mbx.k.free'), value: f.known(p.room?.free, f.size), tone: p.room && p.room.free < 0 ? 'bad' : undefined },
        ]}
      />
      <NoFile p={p} />
      {p.git === 'ok' && !p.channels.length && (
        <Section>
          <EmptyState title={t('mbx.ch.none', { p: p.name })} />
        </Section>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(380px, 100%), 1fr))', gap: 2, '& > section': { mb: 0 } }}>
        {p.channels.map(c => (
          <ChannelCard key={c.name} c={c} programme={p.name} actions={actions} />
        ))}
      </Box>
    </>
  );
};
